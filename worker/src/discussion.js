import { COMMENT_LIMIT, isHeadwordId, issue, prepareComment, prepareQuestion, QUESTION_NUMBER_RE } from '../../lib/entry.js';
import { GitHubError, graphql, installationToken } from './github.js';
import { checkReadingPath, readReading, Repo, safeLabel, SubmitError } from './submit.js';

// A headword's discussion (roadmap § Headwords, Discussion): one GitHub Discussion per headword in
// the category DISCUSSION_CATEGORY, created by the App (installation token) with the title
// `<word> · <headword ID>`; people comment with their own scoped user token, so GitHub shows them
// as the author. Only discussions the App's bot created in that category whose title ends in the
// ID count, so a hand-made discussion with a copied title is ignored. A 問問題 (H6) is the same kind of
// discussion in QUESTION_CATEGORY, titled by the asker, its question the asker's first comment.

// comments a read returns: a headword's newest, a question's oldest (its first comment asks it);
// the rest, and replies to comments, are a link away on GitHub
const COMMENTS_SHOWN = 30;
// newest questions the 問問題 page lists, picked from the newest QUESTIONS_READ discussions of the
// category (anyone may open a discussion there; theirs are skipped, so a few cannot empty the list)
const QUESTIONS_SHOWN = 30;
const QUESTIONS_READ = 100;
// words and questions commented on last that the homepage lists, looked for in the
// RECENT_DISCUSSIONS_READ discussions updated last (an edit, a reply or a hand-made discussion moves
// one up too, so more are read than shown)
const RECENT_COMMENTS_SHOWN = 4;
const RECENT_DISCUSSIONS_READ = 30;
// comments read of each, so a few hidden ones do not take the shown ones' places
const RECENT_COMMENTS_READ = 10;
// characters of a comment sent for the homepage's one-line preview (the page cuts it to the line's width)
const PREVIEW_LIMIT = 200;
// search results looked at: hand-made discussions with a copied title could push the App's out of
// a shorter page
const SEARCH_RESULTS = 20;

// what tells the App's discussion apart (belongs) and what the site links; comments are read
// separately, only for the discussions that belong, so hand-made search hits cost no payload
const discussionFields = 'id number url title author { __typename login } category { name }';
const commentFields = 'id body createdViaEmail createdAt url author { login }';

export const DISCUSSIONS_QUERY = `query Discussions($q: String!) {
  search(type: DISCUSSION, query: $q, first: ${SEARCH_RESULTS}) { nodes { ... on Discussion { ${discussionFields} } } }
}`;

const COMMENTS_QUERY = `query Comments($ids: [ID!]!) {
  nodes(ids: $ids) { ... on Discussion { comments(last: ${COMMENTS_SHOWN}) { nodes { ${commentFields} } } } }
}`;

const DISCUSSION_QUERY = `query Discussion($id: ID!) { node(id: $id) { ... on Discussion { ${discussionFields} } } }`;

// the cheapest call that proves a user token works, before the App spends anything for it
const VIEWER_QUERY = 'query Viewer { viewer { login } }';

// a question's own comments are read oldest first, so the question (its first comment) is always
// among them
export const QUESTION_QUERY = `query Question($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) { discussion(number: $number) {
    ${discussionFields} comments(first: ${COMMENTS_SHOWN}) { nodes { ${commentFields} } }
  } }
}`;

// a question to answer: what tells it apart, no comments
const QUESTION_TARGET_QUERY = `query QuestionTarget($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) { discussion(number: $number) { ${discussionFields} } }
}`;

// the asker is the first comment's author; answers are the rest
export const QUESTIONS_QUERY = `query Questions($owner: String!, $name: String!, $categoryId: ID!) {
  repository(owner: $owner, name: $name) {
    discussions(categoryId: $categoryId, first: ${QUESTIONS_READ}, orderBy: { field: CREATED_AT, direction: DESC }) {
      nodes { ${discussionFields} createdAt isAnswered comments(first: 1) { totalCount nodes { author { login } } } }
    }
  }
}`;

// a new comment moves its discussion up the UPDATED_AT order
export const RECENT_COMMENTS_QUERY = `query RecentComments($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    discussions(first: ${RECENT_DISCUSSIONS_READ}, orderBy: { field: UPDATED_AT, direction: DESC }) {
      nodes { ${discussionFields} comments(last: ${RECENT_COMMENTS_READ}) { nodes { ${commentFields} isMinimized author { ... on User { databaseId } } } } }
    }
  }
}`;

const DELETE_MUTATION = `mutation DeleteDiscussion($id: ID!) { deleteDiscussion(input: { id: $id }) { discussion { id } } }`;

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
const byApp = (env, d) => d?.author?.__typename === 'Bot' && d.author.login.replace(/\[bot\]$/, '') === env.DISCUSSION_BOT;
const belongs = (env, headword, d) => byApp(env, d) && d.category?.name === env.DISCUSSION_CATEGORY && d.title.endsWith(titleSuffix(headword));
// the word a headword discussion's title names (safeLabel), without its ID; null for any other title
const titleLabel = (title) => /^(.+) · [0-9a-f]{16}$/.exec(title)?.[1] ?? null;
// a 問問題: the App's, in QUESTION_CATEGORY (its title is the asker's)
const isQuestion = (env, d) => byApp(env, d) && d.category?.name === env.QUESTION_CATEGORY;

// comments written on github.com are not held to COMMENT_LIMIT: cut in code units first (cheap),
// then in characters
const cut = (text) => Array.from(text.slice(0, COMMENT_LIMIT * 2)).slice(0, COMMENT_LIMIT).join('');
// A comment sent by replying to GitHub's notification email holds the whole email: keep what the
// person wrote. Everything goes from the first line that starts a signature (`--`), an Outlook
// quote (a separator, or From: above Sent: / Date:) or GitHub's own footer (it carries unsubscribe
// links); then the `>` lines and the "… wrote:" line above them, in which GitHub masks the address
// and which mail apps wrap over two lines. A signature with no `--` above it cannot be told apart.
const MASKED_ADDRESS = '***@***.***';
const EMAIL_TAIL = /^(?:--[ \u00a0]?|_{10,}|-{3,} ?(?:Original Message|原始郵件|原始邮件) ?-{3,})$/i;
const isEmailTail = (line, next = '') =>
  EMAIL_TAIL.test(line) ||
  (/^\*?(?:From|寄件者|寄件人|发件人)\*?[:：]/i.test(line) && /^\*?(?:Sent|Date|寄件日期|日期|发送时间)\*?[:：]/i.test(next)) ||
  (!line.startsWith('>') && (line.includes('Reply to this email directly') || line.includes('github.com/notifications/')));

function emailReply(text) {
  let lines = text.split(/\r?\n/);
  const tail = lines.findIndex((line, i) => isEmailTail(line, lines[i + 1]));
  if (tail !== -1) lines = lines.slice(0, tail);
  const quote = lines.findIndex((line) => line.startsWith('>'));
  if (quote !== -1) {
    let last = quote - 1;
    while (last >= 0 && lines[last].trim() === '') last--;
    let first = last + 1;
    if (last >= 0 && (lines[last].includes(MASKED_ADDRESS) || /(?:wrote|寫道|写道)[:：]\s*$/.test(lines[last].slice(-20)))) first = last;
    if (last >= 1 && lines[last - 1].includes(MASKED_ADDRESS)) first = last - 1;
    // wrapped before the address: the date and name are on the line above
    if (first >= 1 && first <= last && lines[first].startsWith(MASKED_ADDRESS)) first--;
    lines.splice(first, quote - first);
  }
  return lines.filter((line) => !line.startsWith('>')).join('\n').trim();
}
const commentView = (c) => ({ author: c.author?.login ?? null, createdAt: c.createdAt, url: c.url, body: cut(c.createdViaEmail ? emailReply(c.body) : c.body) });
const discussionView = (d) => ({ id: d.id, number: d.number, url: d.url });
const questionView = (d) => ({ ...discussionView(d), title: d.title });

function checkHeadword(headword) {
  if (!isHeadwordId(headword)) throw new SubmitError(400, 'invalid', { issues: [issue('headword', 'not_headword_id')] });
}

// The type of a GraphQL error GitHub answered (NOT_FOUND, FORBIDDEN, …), or null.
const graphqlErrorType = (err) => (err instanceof GitHubError ? err.errors?.[0]?.type ?? null : null);

// What `read` resolves to, or null when GitHub answers NOT_FOUND (deleted, or never there).
async function orNotFound(read) {
  try {
    return await read;
  } catch (err) {
    if (graphqlErrorType(err) !== 'NOT_FOUND') throw err;
    return null;
  }
}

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
    const found = await orNotFound(graphql(token, 'Discussion', DISCUSSION_QUERY, { id }));
    // deleted, or never the App's discussion for this headword
    if (!belongs(env, headword, found?.node)) throw new SubmitError(404, 'not_found');
    return found.node;
  }
  const [oldest] = await findDiscussions(env, token, headword);
  if (oldest) return oldest;
  checkReadingPath(path, 'path');
  await proveUser();
  const repo = new Repo(env, token);
  const reading = await readReading(repo, repo.base, path);
  if (reading.headword !== headword) throw new SubmitError(400, 'invalid', { issues: [issue('path', 'not_headword_id')] });
  const label = safeLabel(reading);
  return createDiscussion(repo, env.DISCUSSION_CATEGORY, {
    title: `${label}${titleSuffix(headword)}`,
    // the word as inline code: Hanji and Tâi-lô take any text, none of it should become Markdown
    body: `\`${label.replaceAll('`', 'ˋ')}\` ê 討論。Discussion of this headword on the community dictionary.`,
  });
}

// The repository's ID and the ID of its category named `name` (a missing category is a setup
// error on GitHub, not the visitor's).
async function categoryTarget(repo, name) {
  const target = await repo.query('DiscussionTarget', TARGET_QUERY);
  const category = target.repository.discussionCategories.nodes.find((c) => c.name === name);
  if (!category) throw new Error(`discussion category ${name} not found`);
  return { repositoryId: target.repository.id, categoryId: category.id };
}

// A new discussion by the App in the category named `categoryName`.
async function createDiscussion(repo, categoryName, { title, body }) {
  const created = await graphql(repo.token, 'CreateDiscussion', CREATE_MUTATION, { ...(await categoryTarget(repo, categoryName)), title, body });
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

// The user's comment `text` on the discussion `discussionId`; a locked discussion or a user GitHub
// blocks from commenting answers `comment_refused`.
async function addComment(userToken, discussionId, text) {
  try {
    const added = await asUser(userToken, 'AddComment', COMMENT_MUTATION, { discussionId, body: text });
    return commentView(added.addDiscussionComment.comment);
  } catch (err) {
    if (graphqlErrorType(err) === 'FORBIDDEN') throw new SubmitError(403, 'comment_refused');
    throw err;
  }
}

const proveUser = (userToken) => asUser(userToken, 'Viewer', VIEWER_QUERY, {});

// The comment text of a POST body, or 400 `invalid`.
function commentText(body) {
  const { text, issues } = prepareComment(body.body);
  if (issues.length > 0) throw new SubmitError(400, 'invalid', { issues });
  return text;
}

// POST /comment { headword, body, discussion?, path? } with the commenter's scoped token
// (`userToken`): → { discussion: { id, number, url }, comment }.
export async function postComment(env, userToken, body) {
  checkHeadword(body.headword);
  const text = commentText(body);
  const token = await installationToken(env);
  const discussion = await targetDiscussion(env, token, body.headword, { id: body.discussion, path: body.path }, () => proveUser(userToken));
  return { discussion: discussionView(discussion), comment: await addComment(userToken, discussion.id, text) };
}

// The App's question number `number` (a QUESTION_NUMBER_RE match) read with `query`, or 404.
async function questionByNumber(env, repo, operationName, query, number) {
  const found = await orNotFound(repo.query(operationName, query, { number }));
  if (!isQuestion(env, found?.repository.discussion)) throw new SubmitError(404, 'not_found');
  return found.repository.discussion;
}

// POST /answer { question: <number>, body } with the answerer's scoped token: → { discussion:
// { id, number, url }, comment }.
export async function answerQuestion(env, userToken, body) {
  if (!Number.isInteger(body.question) || !QUESTION_NUMBER_RE.test(String(body.question))) throw new SubmitError(404, 'not_found');
  const text = commentText(body);
  const repo = new Repo(env, await installationToken(env));
  const question = await questionByNumber(env, repo, 'QuestionTarget', QUESTION_TARGET_QUERY, body.question);
  return { discussion: discussionView(question), comment: await addComment(userToken, question.id, text) };
}

// GET /questions: the newest QUESTIONS_SHOWN questions, newest first: [{ id, number, url, title,
// createdAt, asker, answers, answered }]. Anyone may read; the caller caches it.
export async function readQuestions(env) {
  const repo = new Repo(env, await installationToken(env));
  const { categoryId } = await categoryTarget(repo, env.QUESTION_CATEGORY);
  const data = await repo.query('Questions', QUESTIONS_QUERY, { categoryId });
  return {
    questions: data.repository.discussions.nodes
      .filter((d) => isQuestion(env, d))
      .slice(0, QUESTIONS_SHOWN)
      .map((d) => ({
        ...questionView(d),
        createdAt: d.createdAt,
        asker: d.comments.nodes[0]?.author?.login ?? null,
        answers: Math.max(0, d.comments.totalCount - 1),
        answered: d.isAnswered === true,
      })),
  };
}

// A comment's text on one line, cut at PREVIEW_LIMIT characters.
function previewOf(body) {
  const text = Array.from(body.trim().replace(/\s+/g, ' '));
  return text.length > PREVIEW_LIMIT ? `${text.slice(0, PREVIEW_LIMIT - 1).join('')}…` : text.join('');
}

// GET /comments: the RECENT_COMMENTS_SHOWN headwords and questions commented on last, each once with
// its newest comment, newest first: { comments: [{ author, authorId, createdAt, url, title, question, preview }] },
// `authorId` the author's GitHub user number (their picture; null for a deleted account or a bot),
// `title` the headword's label or the question's title, `question` its number (null on a headword),
// `preview` the comment's own words (previewOf).
// Comments hidden on GitHub or with no text are passed over. Anyone may read; the caller caches it.
export async function readRecentComments(env) {
  const repo = new Repo(env, await installationToken(env));
  const data = await repo.query('RecentComments', RECENT_COMMENTS_QUERY);
  const comments = data.repository.discussions.nodes.flatMap((d) => {
    const question = isQuestion(env, d);
    const title = question ? d.title : titleLabel(d.title);
    if (!question && !(byApp(env, d) && d.category?.name === env.DISCUSSION_CATEGORY && title)) return [];
    // the comments come oldest first
    const newest = d.comments.nodes.filter((c) => !c.isMinimized).map((c) => ({ ...commentView(c), authorId: c.author?.databaseId ?? null })).findLast((c) => c.body.trim() !== '');
    if (!newest) return [];
    const { author, authorId, createdAt, url, body } = newest;
    return [{ author, authorId, createdAt, url, title, question: question ? d.number : null, preview: previewOf(body) }];
  });
  return { comments: comments.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, RECENT_COMMENTS_SHOWN) };
}

// GET /question?number=<n>: { question: { id, number, url, title }, comments } — its first comment
// is the question, oldest first; not one of the App's questions → not_found.
export async function readQuestion(env, number) {
  const repo = new Repo(env, await installationToken(env));
  const discussion = await questionByNumber(env, repo, 'Question', QUESTION_QUERY, number);
  return { question: questionView(discussion), comments: discussion.comments.nodes.map(commentView) };
}

// POST /question { title, body } by `user` with their scoped token: the App opens the question
// (title as typed; the body names the asker, so the title stays traceable to them if their comment
// goes) and the asker's text goes in as their first comment, so the words are theirs and GitHub
// tells them of answers. A first comment that fails takes the empty question away again.
// → { question: { id, number, url, title }, comment }.
export async function askQuestion(env, userToken, body, user) {
  const { title, text, issues } = prepareQuestion(body.title, body.body);
  if (issues.length > 0) throw new SubmitError(400, 'invalid', { issues });
  const [, token] = await Promise.all([proveUser(userToken), installationToken(env)]);
  const repo = new Repo(env, token);
  const question = await createDiscussion(repo, env.QUESTION_CATEGORY, {
    title,
    // a login matches LOGIN_RE (the session is checked), so it carries no Markdown; no @, so no
    // extra notification
    body: `${user.login} 問 ê 問題，佇下面第一則留話。Asked by ${user.login} (GitHub user ${user.id}) on the community dictionary: the question is the first comment below.`,
  });
  try {
    return { question: questionView(question), comment: await addComment(userToken, question.id, text) };
  } catch (err) {
    await graphql(repo.token, 'DeleteDiscussion', DELETE_MUTATION, { id: question.id }).catch((cleanup) =>
      console.error(`worker: removing question #${question.number} after a failed first comment: ${cleanup.message}`),
    );
    throw err;
  }
}
