import { COMMENT_LIMIT, isHeadwordId, issue, prepareComment } from '../../lib/entry.js';
import { GitHubError, graphql, installationToken } from './github.js';
import { entryLocation, readEntry, Repo, safeLabel, SubmitError } from './submit.js';

// A headword's discussion (roadmap § Headwords, Discussion): one GitHub Discussion per headword in
// the category DISCUSSION_CATEGORY, created by the App (installation token) with the title
// `<word> · <headword ID>`; people comment with their own scoped user token, so GitHub shows them
// as the author. Only discussions the App's bot created in that category whose title ends in the
// ID count, so a hand-made discussion with a copied title is ignored.

// newest comments a read returns; older ones, and replies to comments, are a link away on GitHub
const COMMENTS_SHOWN = 30;
// search results looked at: hand-made discussions with a copied title could push the App's out of
// a shorter page
const SEARCH_RESULTS = 20;

// what tells the App's discussion apart (belongs) and what the site links; comments are read
// separately, only for the discussions that belong, so hand-made search hits cost no payload
const discussionFields = 'id number url title author { __typename login } category { name }';
const commentFields = 'id body createdAt url author { login }';

export const DISCUSSIONS_QUERY = `query Discussions($q: String!) {
  search(type: DISCUSSION, query: $q, first: ${SEARCH_RESULTS}) { nodes { ... on Discussion { ${discussionFields} } } }
}`;

const COMMENTS_QUERY = `query Comments($ids: [ID!]!) {
  nodes(ids: $ids) { ... on Discussion { comments(last: ${COMMENTS_SHOWN}) { nodes { ${commentFields} } } } }
}`;

const DISCUSSION_QUERY = `query Discussion($id: ID!) { node(id: $id) { ... on Discussion { ${discussionFields} } } }`;

// the cheapest call that proves a user token works, before the App spends anything for it
const VIEWER_QUERY = 'query Viewer { viewer { login } }';

export const TARGET_QUERY = `query DiscussionTarget($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) { id discussionCategories(first: 25) { nodes { id name } } }
}`;

const CREATE_MUTATION = `mutation CreateDiscussion($repositoryId: ID!, $categoryId: ID!, $title: String!, $body: String!) {
  createDiscussion(input: { repositoryId: $repositoryId, categoryId: $categoryId, title: $title, body: $body }) {
    discussion { ${discussionFields} }
  }
}`;

const COMMENT_MUTATION = `mutation AddComment($discussionId: ID!, $body: String!) {
  addDiscussionComment(input: { discussionId: $discussionId, body: $body }) {
    comment { ${commentFields} }
  }
}`;

// The App's own discussion for `headword`: authored by a bot whose login (GraphQL: the slug; REST:
// `<slug>[bot]`) is DISCUSSION_BOT, in DISCUSSION_CATEGORY, its title ending in ` · <id>`.
const titleSuffix = (headword) => ` · ${headword}`;
const belongs = (env, headword, d) =>
  d?.author?.__typename === 'Bot' &&
  d.author.login.replace(/\[bot\]$/, '') === env.DISCUSSION_BOT &&
  d.category?.name === env.DISCUSSION_CATEGORY &&
  d.title.endsWith(titleSuffix(headword));

// comments written on github.com are not held to COMMENT_LIMIT: cut in code units first (cheap),
// then in characters
const cut = (text) => Array.from(text.slice(0, COMMENT_LIMIT * 2)).slice(0, COMMENT_LIMIT).join('');
const commentView = (c) => ({ author: c.author?.login ?? null, createdAt: c.createdAt, url: c.url, body: cut(c.body) });
const discussionView = (d) => ({ id: d.id, number: d.number, url: d.url });

function checkHeadword(headword) {
  if (!isHeadwordId(headword)) throw new SubmitError(400, 'invalid', { issues: [issue('headword', 'not_headword_id')] });
}

// The type of a GraphQL error GitHub answered (NOT_FOUND, FORBIDDEN, …), or null.
const graphqlErrorType = (err) => (err instanceof GitHubError ? err.errors?.[0]?.type ?? null : null);

// The headword's discussions, oldest first (two first comments inside GitHub's search lag can make
// two; every one is shown).
async function findDiscussions(env, token, headword) {
  const data = await graphql(token, 'Discussions', DISCUSSIONS_QUERY, { q: `repo:${env.GITHUB_REPO} in:title ${headword}` });
  return data.search.nodes.filter((d) => belongs(env, headword, d)).sort((a, b) => a.number - b.number);
}

// GET /discussion?headword=<id>: { discussions: [{ id, number, url }], comments: [...] }, the
// comments of every discussion oldest first. Anyone may read; the caller caches it.
export async function readDiscussion(env, headword) {
  checkHeadword(headword);
  const token = await installationToken(env);
  const found = await findDiscussions(env, token, headword);
  if (found.length === 0) return { discussions: [], comments: [] };
  const { nodes } = await graphql(token, 'Comments', COMMENTS_QUERY, { ids: found.map((d) => d.id) });
  const comments = nodes.flatMap((d) => d?.comments.nodes ?? []).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return { discussions: found.map(discussionView), comments: comments.map(commentView) };
}

// The discussion to comment on: the one the site names (`id`, from an earlier comment or read),
// else the oldest found, else a new one the App creates, titled from the reading at `path` (any
// reading of the headword on main), so the title never carries text the site made up. Before it
// creates one, `proveUser()` shows the commenter's token works, so a stale or revoked token never
// makes the App create a discussion (a later comment needs no proof: AddComment itself answers 401).
async function targetDiscussion(env, token, headword, { id, path }, proveUser) {
  if (id !== undefined) {
    if (typeof id !== 'string') throw new SubmitError(400, 'invalid', { issues: [issue('discussion', 'not_found')] });
    let node = null;
    try {
      ({ node } = await graphql(token, 'Discussion', DISCUSSION_QUERY, { id }));
    } catch (err) {
      if (graphqlErrorType(err) !== 'NOT_FOUND') throw err;
    }
    // deleted, or never the App's discussion for this headword
    if (!belongs(env, headword, node)) throw new SubmitError(404, 'not_found');
    return node;
  }
  const [oldest] = await findDiscussions(env, token, headword);
  if (oldest) return oldest;
  entryLocation(path, 'path');
  await proveUser();
  const repo = new Repo(env, token);
  const reading = await readEntry(repo, repo.base, path);
  if (reading.headword !== headword) throw new SubmitError(400, 'invalid', { issues: [issue('path', 'not_headword_id')] });
  const target = await repo.query('DiscussionTarget', TARGET_QUERY);
  const category = target.repository.discussionCategories.nodes.find((c) => c.name === env.DISCUSSION_CATEGORY);
  if (!category) throw new Error(`discussion category ${env.DISCUSSION_CATEGORY} not found`);
  const label = safeLabel(reading);
  const created = await graphql(token, 'CreateDiscussion', CREATE_MUTATION, {
    repositoryId: target.repository.id,
    categoryId: category.id,
    title: `${label}${titleSuffix(headword)}`,
    // the word as inline code: Hanji and Tâi-lô take any text, none of it should become Markdown
    body: `\`${label.replaceAll('`', 'ˋ')}\` ê 討論。Discussion of this headword on the community dictionary.`,
  });
  return created.createDiscussion.discussion;
}

// A user token's GraphQL call; GitHub refusing the token answers `reauth`, so the site signs the
// person in again.
async function asUser(userToken, ...call) {
  try {
    return await graphql(userToken, ...call);
  } catch (err) {
    if (err instanceof GitHubError && err.status === 401) throw new SubmitError(401, 'reauth');
    throw err;
  }
}

// POST /comment { headword, body, discussion?, path? } with the commenter's scoped token
// (`userToken`): → { discussion: { id, number, url }, comment }. A locked discussion or a user
// GitHub blocks from commenting answers `comment_refused`.
export async function postComment(env, userToken, body) {
  checkHeadword(body.headword);
  const { text, issues } = prepareComment(body.body);
  if (issues.length > 0) throw new SubmitError(400, 'invalid', { issues });
  const proveUser = () => asUser(userToken, 'Viewer', VIEWER_QUERY, {});
  const discussion = await targetDiscussion(env, await installationToken(env), body.headword, { id: body.discussion, path: body.path }, proveUser);
  let added;
  try {
    added = await asUser(userToken, 'AddComment', COMMENT_MUTATION, { discussionId: discussion.id, body: text });
  } catch (err) {
    if (graphqlErrorType(err) === 'FORBIDDEN') throw new SubmitError(403, 'comment_refused');
    throw err;
  }
  return { discussion: discussionView(discussion), comment: commentView(added.addDiscussionComment.comment) };
}
