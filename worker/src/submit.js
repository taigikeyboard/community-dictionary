import { CARD_EXAMPLE_LIMIT, correctedReadingIssues, correctionHeadword, correctionPath, editableReading, emptyCorrection, exampleText, mergeExamples, READING_FIELDS, RESPELLED_FILE, serializeCorrection } from '../../lib/corrections.js';
import { cardsFile, cleanText, entryKey, exampleIssues, MAX_EXAMPLES, entryPath, isHeadwordId, issue, MAINTAINED_FILE, taiwanDate, MAX_WORDS, newHeadwordId, nextEditors, parseEntryPath, prepareEditReason, prepareEntry, serializeEntry } from '../../lib/entry.js';
import { EQUIVALENT_LANGS, equivalentLines, equivalentPath, prepareEquivalents } from '../../lib/equivalents.js';
import { etymologyLines, etymologyPath, isEtymologyPath, prepareEtymology } from '../../lib/etymologies.js';
import { findReading, readingKey, readingPath, shardPath, unpackStoredRow } from '../../lib/official.js';
import { api, GitHubError, graphql, installationToken } from './github.js';

// New and edit submissions (any entry may be edited, D11), and the contributor's own open ones:
// checks duplicates and caps against GitHub state (no database), then writes one commit on a
// `submit/<id>/<key>` branch and opens the pull request, which GitHub merges once CI passes when
// AUTO_MERGE is on, unless it is an edit that waits for the maintainer (ownEditWaits, D8).
// Every request makes a fixed handful of GitHub calls, whatever the number of entries or open
// submissions (Workers Free plan, roadmap § Worker budget).

const BRANCH_PREFIX = 'submit/';
// edits to one open submission land as commits on its branch; past this many it refuses more, so a
// signed-in account cannot keep writing to GitHub without limit (maintainer 2026-11-28)
const MAX_SUBMISSION_COMMITS = 20;
// open pull requests are read 100 to a GraphQL page; past this many pages (fork spam) the Worker
// refuses to work rather than miss a submission
const MAX_PULL_REQUEST_PAGES = 3;
const ENTRY_FIELDS = ['accents', 'tags', 'place', 'examples', 'note', 'provenance'];

// Every entry path a submission's commits have written or deleted, and the etymologies shard it adds
// to, kept in its pull request body
// (GitHub's file listing would cost a call per pull request, and reports a changed pair as a rename
// without the old path).
const MARKER_NAME = 'community-dictionary-files';
const MARKER_RE = new RegExp(`<!-- ${MARKER_NAME} (.*?) -->`, 'g');
const marker = (paths) => `<!-- ${MARKER_NAME} ${JSON.stringify(paths)} -->`;

// The open pull requests, newest first, 100 to a page, with the base branch's tip.
export const SUBMISSIONS_QUERY = `query Submissions($owner: String!, $name: String!, $base: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    base: ref(qualifiedName: $base) { target { ... on Commit { oid tree { oid } } } }
    pullRequests(states: OPEN, first: 100, after: $after, orderBy: { field: CREATED_AT, direction: DESC }) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number
        url
        body
        headRefName
        isCrossRepository
        commits { totalCount }
        headRef { target { ... on Commit { oid tree { oid } } } }
      }
    }
  }
}`;

// Files by `<commit>:<path>` expression (variables e0…), as their text or only their oid; a missing
// file is null.
export function blobsQuery(count, field) {
  const names = Array.from({ length: count }, (_, i) => `e${i}`);
  return `query Blobs($owner: String!, $name: String!, ${names.map((n) => `$${n}: String!`).join(', ')}) {
  repository(owner: $owner, name: $name) {
${names.map((n, i) => `    f${i}: object(expression: $${n}) { ... on Blob { ${field} } }`).join('\n')}
  }
}`;
}

// Merges the pull request once the checks the `require-pr` ruleset asks for pass; a merge commit, as
// a squash would lose the contributor's authorship (D7). Turned on with the App's token: a merge by
// a workflow's GITHUB_TOKEN starts no other workflow, so the site would not be deployed.
export const AUTO_MERGE_MUTATION = `mutation EnableAutoMerge($pullRequestId: ID!) {
  enablePullRequestAutoMerge(input: { pullRequestId: $pullRequestId, mergeMethod: MERGE }) { pullRequest { number } }
}`;

// A refusal the contributor sees; `code` is mapped to Taiwanese text by the site.
export class SubmitError extends Error {
  constructor(status, code, details) {
    super(code);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function author(user) {
  return { name: user.login, email: `${user.id}+${user.login}@users.noreply.github.com` };
}

function wordLabel(entry) {
  return [entry.hanji, entry.tl].filter(Boolean).join(' ');
}

// Words go into GitHub text, where "@login" notifies someone and "fixes #12" closes an issue; since
// Hanji and Tâi-lô take any text (2026-11-28), titles and commit messages get full-width ＠ and ＃
// and a cut at TITLE_WORD_LIMIT characters, and the pull request body shows words in a code block.
const TITLE_WORD_LIMIT = 60;
export function safeLabel(entry) {
  const label = Array.from(wordLabel(entry).replace(/@/g, '＠').replace(/#/g, '＃'));
  return label.length > TITLE_WORD_LIMIT ? `${label.slice(0, TITLE_WORD_LIMIT - 1).join('')}…` : label.join('');
}

// Lines as a fenced code block whose fence is longer than any backtick run inside, so no line can
// close it early; GitHub links neither mentions nor issue numbers inside.
function codeBlock(lines) {
  const longest = Math.max(0, ...lines.flatMap((line) => (line.match(/`+/g) ?? []).map((run) => run.length)));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return [fence, ...lines, fence];
}

// One word plus the form's shared fields (a field the word carries wins, as the site's checkBatch
// merges them: the 腔口差 form's readings carry their own accents, roadmap § Two submission forms);
// identity always comes from the session. A word's accents and place go as a pair, so a reading's
// 其他 never takes the body's place.
function draftEntry(body, word, identity) {
  const draft = { hanji: word?.hanji ?? '', tl: word?.tl ?? '' };
  for (const field of ENTRY_FIELDS) draft[field] = word?.[field] ?? body[field] ?? (['accents', 'tags', 'examples'].includes(field) ? [] : '');
  if (word?.accents !== undefined) draft.place = word.place ?? '';
  return prepareEntry({ ...draft, ...identity });
}

// The paths in a pull request body's last marker; a body without one (or a broken one) touches
// nothing, so a hand edit cannot block the site.
function markerPaths(body, number) {
  const found = [...(body ?? '').matchAll(MARKER_RE)].at(-1);
  if (!found) return [];
  try {
    const paths = JSON.parse(found[1]);
    if (Array.isArray(paths)) return paths.filter((path) => typeof path === 'string' && (parseEntryPath(path) || isEtymologyPath(path) || correctionHeadword(path)));
  } catch {
    // reported below
  }
  console.error(`worker: pull request #${number} has an unreadable ${MARKER_NAME} marker; treated as touching nothing`);
  return [];
}

const commitOf = (ref) => ref?.target && { oid: ref.target.oid, tree: ref.target.tree.oid };

export class Repo {
  constructor(env, token) {
    this.token = token;
    this.owner = env.GITHUB_REPO.split('/')[0];
    this.name = env.GITHUB_REPO.split('/')[1];
    this.base = env.BASE_BRANCH || 'main';
    this.autoMerge = env.AUTO_MERGE === 'on';
    this.env = env;
  }

  // The official readings respelled since their import, [[key now, key in official/, headword]], as the
  // site's build lists them, read once a request; none when the site cannot be read.
  respelled() {
    return (this.respelledReadings ??= siteFile(this.env, RESPELLED_FILE).catch((err) => {
      console.error(`worker: cannot tell which official readings are respelled: ${err.message}`);
      return [];
    }));
  }

  call(method, path, body) {
    return api(this.token, method, `/repos/${this.owner}/${this.name}${path}`, body);
  }

  query(operationName, query, variables = {}) {
    return graphql(this.token, operationName, query, { owner: this.owner, name: this.name, ...variables });
  }

  // The base branch's tip and the open submissions (pull requests from this repository's submit/
  // branches): [{ number, url, body, branch, commits, head: { oid, tree }, paths }].
  async snapshot() {
    const submissions = [];
    let base = null;
    let after = null;
    for (let page = 1; ; page++) {
      const { repository } = await this.query('Submissions', SUBMISSIONS_QUERY, { base: `refs/heads/${this.base}`, after });
      base ??= commitOf(repository.base);
      const { nodes, pageInfo } = repository.pullRequests;
      for (const pr of nodes) {
        const head = commitOf(pr.headRef);
        if (pr.isCrossRepository || !pr.headRefName.startsWith(BRANCH_PREFIX) || !head) continue;
        submissions.push({ number: pr.number, url: pr.url, body: pr.body, branch: pr.headRefName, commits: pr.commits.totalCount, head, paths: markerPaths(pr.body, pr.number) });
      }
      if (!pageInfo.hasNextPage) break;
      if (page === MAX_PULL_REQUEST_PAGES) throw new Error(`more than ${MAX_PULL_REQUEST_PAGES * 100} open pull requests; close some before submissions can resume`);
      after = pageInfo.endCursor;
    }
    if (!base) throw new Error(`base branch ${this.base} not found`);
    return { base, submissions };
  }

  // `expressions` (`<commit>:<path>`) → each file's `field` ("text" or "oid"), or null when missing;
  // one GraphQL call for all of them.
  async blobs(expressions, field) {
    if (expressions.length === 0) return [];
    const variables = Object.fromEntries(expressions.map((expression, i) => [`e${i}`, expression]));
    const { repository } = await this.query('Blobs', blobsQuery(expressions.length, field), variables);
    return expressions.map((_, i) => repository[`f${i}`]?.[field] ?? null);
  }

  // One commit carrying every change of a submission (Git Data API: tree, commit), on top of
  // `parent` ({ oid, tree }); `changes` maps a path to the file's text, or to null to delete it.
  async createCommit(parent, changes, message, user) {
    const items = [...changes].map(([path, text]) =>
      text === null
        ? { path, mode: '100644', type: 'blob', sha: null }
        : { path, mode: '100644', type: 'blob', content: text },
    );
    const tree = await this.call('POST', '/git/trees', { base_tree: parent.tree, tree: items });
    const commit = await this.call('POST', '/git/commits', { message, tree: tree.sha, parents: [parent.oid], author: author(user) });
    return commit.sha;
  }

  // Fast-forward only: a concurrent write to the same branch fails instead of being lost.
  moveBranch(branch, sha) {
    return this.call('PATCH', `/git/refs/heads/${branch}`, { sha, force: false });
  }

  // A new branch `name` (or `name-2`, … when an open submission already uses it) at `sha`; a
  // leftover branch of a closed pull request is reset.
  async createBranch(name, sha, submissions) {
    const used = new Set(submissions.map((s) => s.branch));
    let branch = name;
    for (let n = 2; used.has(branch); n++) branch = `${name}-${n}`;
    try {
      await this.call('POST', '/git/refs', { ref: `refs/heads/${branch}`, sha });
    } catch (err) {
      if (!(err instanceof GitHubError && err.status === 422)) throw err;
      await this.call('PATCH', `/git/refs/heads/${branch}`, { sha, force: true });
    }
    return branch;
  }

  // `byHand`: the maintainer merges this one whatever AUTO_MERGE says (D8).
  async openPullRequest(branch, title, body, { byHand = false } = {}) {
    const pr = await this.call('POST', '/pulls', { title, head: branch, base: this.base, body });
    if (this.autoMerge && !byHand) await this.enableAutoMerge(pr);
    return { url: pr.html_url, number: pr.number };
  }

  // The submission stands once its pull request is open: without auto-merge it waits for the
  // maintainer, while an error here would make the contributor send it again.
  async enableAutoMerge(pr) {
    try {
      await graphql(this.token, 'EnableAutoMerge', AUTO_MERGE_MUTATION, { pullRequestId: pr.node_id });
    } catch (err) {
      console.error(`worker: auto-merge not enabled on pull request #${pr.number}, merge it by hand: ${err.message}`);
    }
  }

  setBody(number, body) {
    return this.call('PATCH', `/pulls/${number}`, { body });
  }
}

// A missing or malformed cap is a deployment error: fail closed rather than run uncapped.
function capValue(env, name) {
  const value = Number(env[name]);
  if (!Number.isInteger(value) || value < 0) throw new Error(`${name} is not a whole number: ${env[name]}`);
  return value;
}

// a contributor's submission branches are submit/<id>/<key of the first word or the edited entry>,
// submit/<id>/edit-<key> for an edit that waits for the maintainer: their own word may have the same
// key, and two requests at once must not put that edit on a branch that merges by itself (D8)
const ownBranch = (user, key = '') => `${BRANCH_PREFIX}${user.id}/${key}`;
const WAITING = 'edit-';
const isOwn = (user) => (submission) => submission.branch.startsWith(ownBranch(user));

function checkCaps(env, user, submissions) {
  if (submissions.filter(isOwn(user)).length >= capValue(env, 'CAP_PER_CONTRIBUTOR')) throw new SubmitError(429, 'cap_contributor');
  if (submissions.length >= capValue(env, 'CAP_TOTAL')) throw new SubmitError(429, 'cap_total');
}

function prBody(user, lines, paths) {
  return [
    `Submitted by @${user.login} through the community dictionary form.`,
    '',
    ...lines,
    '',
    'Contributed under CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/).',
    '',
    marker(paths),
  ].join('\n');
}

// The reason for an edit of someone else's entry (D11), as pull request body lines: it is for the
// reviewer alone (maintainer 2026-12-30), so neither the entry nor its commit holds it.
const reasonLines = (reason) => ['Reason for the edit:', '', ...codeBlock(reason.split('\n'))];

const isTouched = (submissions, path, except = null) => submissions.some((s) => s !== except && s.paths.includes(path));

// One open pull request per entry file: an edit or a new word whose file another open submission
// (anyone's but `except`, the editor's own one being extended) already touches waits for that
// review, so two pull requests never fight over one file (maintainer 2026-11-28). Paths, not keys:
// the same contributor's key under an older login directory is not caught (needs an account
// rename; CI's duplicate-pair check on the pull request head reports it).
function refuseInReview(submissions, paths, except = null) {
  const busy = paths.filter((path) => isTouched(submissions, path, except));
  if (busy.length > 0) throw new SubmitError(409, 'in_review', { keys: [...new Set(busy.map((path) => parseEntryPath(path)?.key ?? correctionHeadword(path)))] });
}

// The etymologies shards among `shards` (cardLineShards), for the marker. Two pull requests adding to
// one shard would conflict on merge, so an origin waits while another open submission adds to the same
// one; `keys` name the words in the refusal.
function etymologyShards(submissions, shards, keys) {
  const paths = [...shards.keys()].filter(isEtymologyPath);
  if (paths.some((path) => isTouched(submissions, path))) throw new SubmitError(409, 'in_review', { keys });
  return paths;
}

// D10: the file `entries/<login>/<key>.json` exists on the base branch, or one of `own` (the
// contributor's open submissions) touched that path. Existence only, whoever's file it is; a key
// under an older login directory after an account rename is left to CI's duplicate-pair check.
async function refuseHeldKeys(repo, base, login, own, keys) {
  const paths = keys.map((key) => entryPath(login, key));
  const found = await repo.blobs(paths.map((path) => `${base.oid}:${path}`), 'oid');
  const held = keys.filter((key, i) => found[i] !== null || own.some((s) => s.paths.includes(paths[i])));
  if (held.length > 0) throw new SubmitError(409, 'already_submitted', { keys: held });
}

// `path` as { login, key }, or a 400 naming `field`.
export function entryLocation(path, field) {
  const location = typeof path === 'string' ? parseEntryPath(path) : null;
  if (!location) throw new SubmitError(400, 'invalid', { issues: [issue(field, 'not_entry_path')] });
  return location;
}

// The entry file at `path` in commit `oid`, or a 404.
export async function readEntry(repo, oid, path) {
  const [text] = await repo.blobs([`${oid}:${path}`], 'text');
  if (text === null) throw new SubmitError(404, 'not_found');
  return JSON.parse(text);
}

// A reading a join or a discussion names (roadmap § Official base words): an entry file, or an
// official reading (lib/official.js readingPath).
export function checkReadingPath(path, field) {
  if (readingKey(path) === null) entryLocation(path, field);
}

// The reading at `path` (checkReadingPath) in commit `oid`, or a 404: an official one from its
// shard, one Blobs call either way.
export async function readReading(repo, oid, path) {
  const key = readingKey(path);
  if (key === null) return readEntry(repo, oid, path);
  const [text] = await repo.blobs([`${oid}:${shardPath(key)}`], 'text');
  const reading = text === null ? null : findReading(text, key);
  if (!reading) throw new SubmitError(404, 'not_found');
  return reading;
}

// The form's headword choice, checked before GitHub is called: `join` names a reading (an entry
// file or an official reading) whose headword to take, `split` asks for a new one (a new word
// always gets one); never both.
function checkHeadwordChoice(body) {
  if (body.join === undefined) return;
  checkReadingPath(body.join, 'join');
  if (body.split === true) throw new SubmitError(400, 'invalid', { issues: [issue('join', 'join_and_split')] });
}

// The reading the form joins, read from the base branch (roadmap § Headwords): the form names a
// reading, never an ID, so the Worker reads its headword. One Blobs call, only when the form joins.
async function joinedReading(repo, base, join) {
  if (join === undefined) return null;
  const reading = await readReading(repo, base.oid, join);
  if (!isHeadwordId(reading.headword)) throw new SubmitError(400, 'invalid', { issues: [issue('join', 'not_headword_id')] });
  return reading;
}

// The official readings that have the `keys` now, key → { importedKey, headword }: those the site has
// respelled, else from their shards on the base branch (one Blobs call). The spelling a respelled reading
// left stays with its card (scripts/compile.js withOfficial).
async function officialReadings(repo, base, keys) {
  const paths = [...new Set(keys.map(shardPath))];
  const [respelled, texts] = await Promise.all([repo.respelled(), repo.blobs(paths.map((path) => `${base.oid}:${path}`), 'text')]);
  const respelledTo = new Map(respelled.map(([key, importedKey, headword]) => [key, { importedKey, headword }]));
  const textOf = new Map(paths.map((path, i) => [path, texts[i]]));
  const found = keys.map((key) => {
    const reading = findReading(textOf.get(shardPath(key)) ?? '', key);
    return [key, respelledTo.get(key) ?? (reading && { importedKey: key, headword: reading.headword })];
  });
  return new Map(found.filter(([, reading]) => reading));
}

// Their headwords, key → headword.
const officialHeadwords = async (repo, base, keys) => new Map([...(await officialReadings(repo, base, keys))].map(([key, { headword }]) => [key, headword]));

// The commit message line that tells the reviewer (D8) about a headword change, in words rather
// than an ID; per commit, so a later edit on the same pull request cannot leave it stale. `fresh`:
// 'split' (an edit leaving its headword) or 'shared' (new words founding one headword together).
function headwordNote(joined, fresh = null) {
  if (joined) return `\n\njoins the headword of ${safeLabel(joined)}`;
  if (fresh === 'split') return '\n\nsplits off into a headword of its own';
  return fresh === 'shared' ? '\n\nreadings of one new headword' : '';
}

// The shards a submission's equivalents (roadmap § Equivalents from the form) and origin (§
// Etymology; null: none) go into: each on every card of `headwords`, credited to `login`; a line a
// card already has stays as it is. One Blobs call, none with nothing to add. → Map of path → the
// shard's new text.
async function cardLineShards(repo, base, headwords, { equivalents = {}, etymology = null }, login) {
  const lines = headwords.flatMap((headword) => [
    ...Object.entries(equivalents).flatMap(([lang, values]) =>
      values.map((value) => ({ format: equivalentLines, path: equivalentPath(lang, headword), line: { headword, value, source: login } })),
    ),
    ...(etymology ? [{ format: etymologyLines, path: etymologyPath(headword), line: { headword, ...etymology, source: login } }] : []),
  ]);
  const byPath = Map.groupBy(lines, ({ path }) => path);
  const paths = [...byPath.keys()];
  const texts = await repo.blobs(paths.map((path) => `${base.oid}:${path}`), 'text');
  const shards = new Map();
  for (const [i, path] of paths.entries()) {
    const added = byPath.get(path);
    const text = added[0].format.add(texts[i], added.map(({ line }) => line));
    if (text !== null) shards.set(path, text);
  }
  return shards;
}

// The headword of the card an entry shows on (roadmap § Equivalents on the 修改 form): the official one of
// its pair, else that of `reading`, the one the site names for its card (site/logic.js joinTarget: the
// earliest attestation), else its own. An entry not on the base branch yet is on its own, whatever its
// pair: submitNew put its equivalents there, and CI wants a new word's on an entry the pull request
// writes. `commit`: where the entry was read.
async function cardHeadword(repo, base, commit, { path, entry, reading }) {
  const isMerged = commit.oid === base.oid || (await repo.blobs([`${base.oid}:${path}`], 'oid'))[0] !== null;
  if (!isMerged) return entry.headword;
  const { key } = parseEntryPath(path);
  const official = (await officialHeadwords(repo, base, [key])).get(key);
  if (official !== undefined || reading === undefined || reading === path) return official ?? entry.headword;
  // the official reading of another pair, which the site does not say was respelled to this one
  if (readingKey(reading) !== null && readingKey(reading) !== key) throw new SubmitError(400, 'invalid', { issues: [issue('reading', 'not_entry_path')] });
  return (await joinedReading(repo, commit, reading)).headword;
}

// `reading` names the card of the entry at `path`, so it is of the same (Hanji, reading) pair: any other
// would let an edit of one's own entry write on someone else's card. An official reading may have been
// respelled to it: cardHeadword, which knows, refuses the others.
function checkCardReading(reading, path) {
  if (reading === undefined) return;
  checkReadingPath(reading, 'reading');
  const { key } = entryLocation(path, 'path');
  if (readingKey(reading) === null && parseEntryPath(reading).key !== key) {
    throw new SubmitError(400, 'invalid', { issues: [issue('reading', 'not_entry_path')] });
  }
}

// The 修改 form's change to the equivalents, checked before GitHub is called: { added, removed }, each
// { lang: [value] }.
function prepareEquivalentChange(body) {
  const given = body.equivalents === undefined ? {} : body.equivalents;
  if (given === null || typeof given !== 'object' || Array.isArray(given)) return { change: { added: {}, removed: {} }, issues: [issue('equivalents', 'not_object')] };
  const { added, removed, ...unknown } = given;
  const [add, remove] = [prepareEquivalents(added), prepareEquivalents(removed)];
  const issues = [...Object.keys(unknown).map((name) => issue(`equivalents.${name}`, 'unknown_field')), ...add.issues, ...remove.issues];
  const change = { added: add.equivalents, removed: remove.equivalents };
  // which card they would be for is anyone's guess once the entry leaves its own
  if (hasChange(change) && (body.join !== undefined || body.split === true)) issues.push(issue('equivalents', 'equivalents_and_headword'));
  return { change, issues };
}
const hasChange = ({ added, removed }) => Object.keys(added).length + Object.keys(removed).length > 0;

// That change on the card `headword`, its shards read at `commit` → { shards: path → new text, null for
// one left empty; removed: the lines taken out, as { path, line }; note: what changed, a line each, for
// the pull request body }. A value already there stays as it is, one already gone is no change.
async function editedShards(repo, commit, headword, { added, removed }, login) {
  const langs = EQUIVALENT_LANGS.filter((lang) => added[lang] || removed[lang]);
  const paths = langs.map((lang) => equivalentPath(lang, headword));
  const texts = await repo.blobs(paths.map((path) => `${commit.oid}:${path}`), 'text');
  const shards = new Map();
  const taken = [];
  const note = [];
  for (const [i, lang] of langs.entries()) {
    const lines = (values = []) => values.map((value) => ({ headword, value, source: login }));
    const text = equivalentLines.edit(texts[i], { removed: lines(removed[lang]), added: lines(added[lang]) });
    if (text === null) continue;
    shards.set(paths[i], text || null);
    const own = equivalentLines.parse(texts[i]).filter((line) => line.headword === headword);
    const gone = own.filter((line) => removed[lang]?.includes(line.value));
    const fresh = (added[lang] ?? []).filter((value) => !own.some((line) => line.value === value && !gone.includes(line)));
    taken.push(...gone.map((line) => ({ path: paths[i], line })));
    note.push(...gone.map((line) => `- ${lang}: ${line.value} (${line.source})`), ...fresh.map((value) => `+ ${lang}: ${value}`));
  }
  return { shards, removed: taken, note };
}

// Whether the base branch has any of `removed` (editedShards).
async function isAnyMerged(repo, base, removed) {
  const paths = [...new Set(removed.map(({ path }) => path))];
  const texts = await repo.blobs(paths.map((path) => `${base.oid}:${path}`), 'text');
  return removed.some(({ path, line }) => equivalentLines.parse(texts[paths.indexOf(path)]).some((other) => other.headword === line.headword && other.value === line.value));
}

// The community's equivalents of the card the entry at `path` shows on, for the 修改 form:
// { lang: [{ value, source }] }, read where submitEdit will change them.
export async function readEquivalents(env, user, { path, reading }) {
  entryLocation(path, 'path');
  checkCardReading(reading, path);
  const repo = new Repo(env, await installationToken(env));
  const { base, submissions } = await repo.snapshot();
  const { entry, submission } = await editTarget(repo, base, submissions.filter(isOwn(user)), path);
  const commit = submission?.head ?? base;
  const headword = await cardHeadword(repo, base, commit, { path, entry, reading });
  return equivalentsOf(repo, commit, headword);
}

// The community's equivalents of the card `headword` at `commit`, { lang: [{ value, source }] }.
async function equivalentsOf(repo, commit, headword) {
  const texts = await repo.blobs(EQUIVALENT_LANGS.map((lang) => `${commit.oid}:${equivalentPath(lang, headword)}`), 'text');
  const linesOf = (text) => equivalentLines.parse(text).filter((line) => line.headword === headword).map(({ value, source }) => ({ value, source }));
  return Object.fromEntries(EQUIVALENT_LANGS.map((lang, i) => [lang, linesOf(texts[i])]));
}

// An origin as the pull request body names it.
const etymologyLabel = ({ lang, word }) => `etymology ${lang}: ${word}`;

export async function submitNew(env, user, body, now = Date.now()) {
  const words = body.words;
  if (!Array.isArray(words) || words.length === 0 || words.length > MAX_WORDS) {
    throw new SubmitError(400, 'invalid', { issues: [issue('words', 'word_count', { max: MAX_WORDS })] });
  }
  // a word given on the site comes from no import and credits its contributor's login
  const identity = { source: '', contributor: user.login, contributor_id: user.id, credits: [], submitted: taiwanDate(now), editors: [] };
  // checked before GitHub is called; the joined headword replaces the placeholder further down.
  // `sameHeadword` (the 腔口差 form): the words are readings of one new headword (one word is a
  // new headword anyway, and its commit needs no note)
  const shared = body.sameHeadword === true && words.length > 1 ? newHeadwordId() : null;
  const prepared = words.map((word) => draftEntry(body, word, { ...identity, headword: shared ?? newHeadwordId() }));
  const { equivalents, issues: equivalentIssues } = prepareEquivalents(body.equivalents);
  const { etymology, issues: etymologyIssues } = prepareEtymology(body.etymology);
  const issues = [...prepared.flatMap(({ issues: list }, i) => list.map((found) => ({ ...found, field: `words[${i}].${found.field}` }))), ...equivalentIssues, ...etymologyIssues];
  if (issues.length > 0) throw new SubmitError(400, 'invalid', { issues });

  let entries = prepared.map(({ entry }) => entry);
  const keys = await Promise.all(entries.map((e) => entryKey(e.hanji, e.tl)));
  if (new Set(keys).size !== keys.length) throw new SubmitError(400, 'invalid', { issues: [issue('words', 'repeated_word')] });
  checkHeadwordChoice(body);

  const repo = new Repo(env, await installationToken(env));
  const { base, submissions } = await repo.snapshot();
  checkCaps(env, user, submissions);
  // every word of a submission that joins a headword becomes one more reading of it
  const joined = await joinedReading(repo, base, body.join);
  const paths = keys.map((key) => entryPath(user.login, key));
  // one's own earlier word is "already submitted" before anyone's open submission is "in review"
  await refuseHeldKeys(repo, base, user.login, submissions.filter(isOwn(user)), keys);
  refuseInReview(submissions, paths);
  // a word an official dictionary has sits on the official card whatever its file says
  // (scripts/compile.js withOfficial), so its file, its equivalents and its origin take that headword
  const official = await officialHeadwords(repo, base, keys);
  entries = entries.map((entry, i) => ({ ...entry, headword: official.get(keys[i]) ?? joined?.headword ?? entry.headword }));
  const joins = joined && entries.some((entry) => entry.headword === joined.headword);
  const isShared = shared !== null && entries.every((entry) => entry.headword === shared);

  const title = entries.length === 1 ? `add ${safeLabel(entries[0])}` : `add ${entries.length} words`;
  const message = (entries.length === 1 ? title : `${title}\n\n${entries.map(safeLabel).join('\n')}`) + headwordNote(joins ? joined : null, isShared ? 'shared' : null);
  // the equivalents and the origin belong to each word's card: the official one, the joined one or its own new one
  const shards = await cardLineShards(repo, base, [...new Set(entries.map((entry) => entry.headword))], { equivalents, etymology }, user.login);
  const origins = etymologyShards(submissions, shards, keys);
  const sha = await repo.createCommit(base, new Map([...entries.map((entry, i) => [paths[i], serializeEntry(entry)]), ...shards]), message, user);
  const branch = await repo.createBranch(ownBranch(user, keys[0]), sha, submissions);
  // the pull request body names the equivalents and the origin too; its file marker leaves the equivalents' shards out
  const lines = codeBlock([...entries.map(wordLabel), ...Object.entries(equivalents).map(([lang, values]) => `${lang}: ${values.join('、')}`), ...(etymology ? [etymologyLabel(etymology)] : [])]);
  return repo.openPullRequest(branch, title, prBody(user, lines, [...paths, ...origins]));
}

// 加詞源 (roadmap § Etymology): `etymology` on the card of the reading `reading` names (an entry file
// or an official reading, as a join does; a word an official dictionary has takes the official
// headword, as in submitNew). It writes no entry file, so it blocks no one's edit; an origin the card already has is refused as unchanged.
export async function submitEtymology(env, user, body) {
  checkReadingPath(body.reading, 'reading');
  const { etymology, issues } = prepareEtymology(body.etymology);
  if (etymology === null && issues.length === 0) issues.push(issue('originWord', 'required'));
  if (issues.length > 0) throw new SubmitError(400, 'invalid', { issues });

  const repo = new Repo(env, await installationToken(env));
  const { base, submissions } = await repo.snapshot();
  checkCaps(env, user, submissions);
  const reading = await joinedReading(repo, base, body.reading);
  const officialKey = readingKey(body.reading);
  const key = officialKey ?? parseEntryPath(body.reading).key;
  const headword = (officialKey === null ? (await officialHeadwords(repo, base, [key])).get(key) : null) ?? reading.headword;
  const shards = await cardLineShards(repo, base, [headword], { etymology }, user.login);
  if (shards.size === 0) throw new SubmitError(400, 'unchanged');
  const origins = etymologyShards(submissions, shards, [key]);

  const title = `etymology of ${safeLabel(reading)}`;
  const sha = await repo.createCommit(base, shards, title, user);
  const branch = await repo.createBranch(ownBranch(user, key), sha, submissions);
  return repo.openPullRequest(branch, title, prBody(user, codeBlock([wordLabel(reading), etymologyLabel(etymology)]), origins));
}

// The entry at `path`, whoever contributed it (D11): read from the editor's own open submission
// that touched it (so a second edit lands as one more commit there; gone from it after the
// editor's own pair change) or else from the base branch.
async function editTarget(repo, base, own, path) {
  const location = entryLocation(path, 'path');
  const submission = own.find((s) => s.paths.includes(path)) ?? null;
  return { entry: await readEntry(repo, (submission?.head ?? base).oid, path), location, submission };
}

// Whether anyone but the contributor `id` has an entry or an edit among a card's `rows`, as a cards/ file
// stores them (an official reading no one has attested is packed, and is no one's contribution).
const isOthers = (id) => ({ contributor_id, editors }) => contributor_id !== id || editors.some((e) => e.id !== id);
export const hasOthers = (rows, id) => rows.map(unpackStoredRow).some((row) => row.attestations.some(isOthers(id)) || row.official?.editors?.some((e) => e.id !== id));

// Whether an edit of the user's own entry `old` waits for the maintainer (maintainer 2026-12-30), or
// owning one reading would be a way round the review. It does when
// - it moves the reading to another card, by a join, a split or a respelling an official dictionary
//   has (or its old one had): what others added to the card, an origin say, would be left without it;
// - anyone else contributed to the word, on its card or the one a new spelling (`newKey`) is on;
// - the maintainer changed the entry's text by a commit of their own, which its `editors` do not name.
// The site's build knows the cards (scripts/compile.js writeCards) and those commits (scripts/edits.js
// maintainedEntries), so both are read from it, past its caches. When it cannot be read the edit waits,
// and so it does when the entry has no card there yet (merged but not deployed), unless an open
// submission respelled it.
const SITE_TIMEOUT_MS = 5000;
async function siteFile(env, file) {
  const res = await fetch(`${env.SITE_URL}${file}?now=${Date.now()}`, { signal: AbortSignal.timeout(SITE_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  return res.json();
}
async function ownEditWaits(env, repo, base, user, { old, location, headword, newKey, isOpen }) {
  const { login, key } = location;
  if (headword !== old.headword || isOthers(user.id)(old)) return true;
  if (newKey !== key) {
    const official = await officialHeadwords(repo, base, [key, newKey]);
    if ((official.get(key) ?? headword) !== (official.get(newKey) ?? headword)) return true;
  }
  try {
    const cardFiles = [...new Set([key, newKey].map(cardsFile))];
    const [maintained, ...cards] = await Promise.all([MAINTAINED_FILE, ...cardFiles].map((file) => siteFile(env, file)));
    const cardOf = (each) => cards[cardFiles.indexOf(cardsFile(each))][each];
    if (maintained.includes(`${login}/${key}`) || (!cardOf(key) && !isOpen)) return true;
    return [key, newKey].some((each) => hasOthers(cardOf(each)?.rows ?? [], user.id));
  } catch (err) {
    console.error(`worker: cannot tell who worked on ${login}/${key}, its edit waits for the maintainer: ${err.message}`);
    return true;
  }
}

// Whether an open submission holds new words alone, none of its entries on the base branch yet.
async function isAllNew(repo, base, { paths }) {
  const found = await repo.blobs(paths.filter(parseEntryPath).map((path) => `${base.oid}:${path}`), 'oid');
  return found.every((oid) => oid === null);
}

export async function submitEdit(env, user, body) {
  if (readingKey(body.path) !== null) return submitOfficialEdit(env, user, body);
  checkHeadwordChoice(body);
  entryLocation(body.path, 'path');
  checkCardReading(body.reading, body.path);
  const { change, issues: equivalentIssues } = prepareEquivalentChange(body);
  if (equivalentIssues.length > 0) throw new SubmitError(400, 'invalid', { issues: equivalentIssues });
  const repo = new Repo(env, await installationToken(env));
  const { base, submissions } = await repo.snapshot();
  const own = submissions.filter(isOwn(user));
  const target = await editTarget(repo, base, own, body.path);
  const old = target.entry;
  const isOwner = old.contributor_id === user.id;

  // the headword stays unless the edit joins another reading's or splits off into a new one
  const joined = await joinedReading(repo, base, body.join);
  const headword = joined?.headword ?? (body.split === true ? newHeadwordId() : old.headword);
  // the stored entry keeps its source, contributor, credited names and date; the provenance is the
  // contributor's own claim, so only they change it (a form without the field keeps it); anyone
  // else who edits joins its editors
  const identity = {
    source: old.source,
    contributor: old.contributor,
    contributor_id: old.contributor_id,
    credits: old.credits,
    submitted: old.submitted,
    editors: old.editors,
    headword,
    provenance: isOwner && body.provenance !== undefined ? body.provenance : old.provenance,
    // the forms have no 說明 field (maintainer 2026-12-04: hidden for now), so an edit keeps the stored note
    note: body.note !== undefined ? body.note : old.note,
  };
  const draft = draftEntry(body, body, identity);
  const parent = target.submission?.head ?? base;
  const { shards, removed, note } = hasChange(change)
    ? await editedShards(repo, parent, await cardHeadword(repo, base, parent, { path: body.path, entry: old, reading: body.reading }), change, user.login)
    : { shards: new Map(), removed: [], note: [] };
  const takesOthers = removed.some(({ line }) => line.source !== user.login);
  // changing what someone else wrote takes a reason; one's own entry and equivalents need none
  const { reason, issues: reasonIssues } = isOwner && !takesOthers ? { reason: null, issues: [] } : prepareEditReason(body.reason);
  const issues = [...draft.issues, ...reasonIssues];
  if (issues.length > 0) throw new SubmitError(400, 'invalid', { issues });
  let entry = draft.entry;
  const newKey = await entryKey(entry.hanji, entry.tl);
  const pairChanged = newKey !== target.location.key;
  if (!pairChanged && shards.size === 0 && serializeEntry(entry) === serializeEntry(old)) throw new SubmitError(400, 'unchanged');
  // A changed pair is a new file in the contributor's directory: the owner's current login when
  // the owner edits, the stored one otherwise.
  entry = { ...entry, editors: nextEditors(old, user), contributor: isOwner && pairChanged ? user.login : old.contributor };
  const newPath = pairChanged ? entryPath(entry.contributor, newKey) : body.path;

  // the contributor's other open submissions count only when they are the editor
  if (pairChanged) await refuseHeldKeys(repo, base, entry.contributor, isOwner ? own : [], [newKey]);
  refuseInReview(submissions, [body.path, newPath], target.submission);
  if (!target.submission) checkCaps(env, user, submissions);
  else if (target.submission.commits >= MAX_SUBMISSION_COMMITS) throw new SubmitError(429, 'cap_contributor');

  // correcting one's new words before they are merged is still adding them, which merges by itself (D8);
  // any other edit the maintainer merges by hand never lands on a pull request that merges by itself:
  // the editor sends it again once that one is merged
  const { submission: open } = target;
  const isMergingItself = repo.autoMerge && open !== null && !open.branch.startsWith(ownBranch(user, WAITING));
  // taking out a merged equivalent is not adding, whoever its line names
  const isStillAdding = isMergingItself && (await isAllNew(repo, base, open));
  const waits = !isOwner || (repo.autoMerge && (takesOthers || (isStillAdding
    ? removed.length > 0 && (await isAnyMerged(repo, base, removed))
    : await ownEditWaits(env, repo, base, user, { old, location: target.location, headword, newKey, isOpen: open !== null }))));
  if (waits && isMergingItself) throw new SubmitError(409, 'in_review', { keys: [target.location.key] });

  const title = `edit ${safeLabel(old)}`;
  const message = title + headwordNote(joined, body.split === true ? 'split' : null);
  // A changed pair adds the new file and deletes the old one in the same commit.
  const changes = pairChanged ? new Map([[newPath, serializeEntry(entry)], [body.path, null]]) : new Map([[body.path, serializeEntry(entry)]]);
  // the file list names the entry even when only its card's equivalents change, so the next edit finds
  // this submission; the shards stay out of it, as in submitNew
  const paths = [...changes.keys()];
  const sections = [
    ...(shards.size === 0 ? [] : [['Equivalents of the card:', '', ...codeBlock(note)]]),
    ...(reason === null ? [] : [reasonLines(reason)]),
  ];
  return landEdit(repo, user, {
    submission: target.submission,
    submissions,
    parent,
    changes: new Map([...changes, ...shards]),
    paths,
    title,
    message,
    subject: codeBlock(pairChanged ? [`${wordLabel(old)} → ${wordLabel(entry)}`] : [body.path]),
    sections,
    key: target.location.key,
    waits,
  });
}

// An edit's one commit, on the open `submission` it adds to or in a new pull request, whose body says
// what is edited (`subject`) and holds the `sections` (lines each) every such commit adds; `waits`: the
// maintainer merges it, as an edit overwrites what is there.
async function landEdit(repo, user, { submission, submissions, parent, changes, paths, title, message, subject, sections, key, waits }) {
  const sha = await repo.createCommit(parent, changes, message, user);
  if (submission) {
    // the body's file list and reasons grow before the branch moves, so a request that dies in
    // between leaves the list too long, or a reason whose edit never landed (both harmless), rather
    // than a path missing; the submission was found through its list, so the body holds one, and
    // the new one stays last (markerPaths)
    const all = [...new Set([...submission.paths, ...paths])];
    if (sections.length > 0 || all.length !== submission.paths.length) {
      const text = submission.body.replace(MARKER_RE, '').trimEnd();
      await repo.setBody(submission.number, [text, '', ...sections.flatMap((lines) => [...lines, '']), marker(all)].join('\n'));
    }
    await repo.moveBranch(submission.branch, sha);
    return { url: submission.url, number: submission.number };
  }
  const branch = await repo.createBranch(ownBranch(user, `${waits ? WAITING : ''}${key}`), sha, submissions);
  return repo.openPullRequest(branch, title, prBody(user, [...subject, ...sections.flatMap((lines) => ['', ...lines])], paths), { byHand: waits });
}

// The official reading `path` names (`official/<key>`, its key as imported) with its card's correction
// (roadmap § Editing official readings), from the editor's open submission that changed the card, else
// the base branch: { reading, correction (null: none yet), file, submission, commit }.
async function officialTarget(repo, base, own, path) {
  const reading = await readReading(repo, base.oid, path);
  const file = correctionPath(reading.headword);
  const submission = own.find((s) => s.paths.includes(file)) ?? null;
  const commit = submission?.head ?? base;
  const [text] = await repo.blobs([`${commit.oid}:${file}`], 'text');
  return { reading, correction: text === null ? null : JSON.parse(text), file, submission, commit };
}

// What the 修改 form of an official reading starts from: the reading as it is, its card's changes to the
// imported examples and 華語, and the community's equivalents.
export async function readOfficialEdit(env, user, path) {
  if (readingKey(path) === null) throw new SubmitError(400, 'invalid', { issues: [issue('path', 'not_entry_path')] });
  const repo = new Repo(env, await installationToken(env));
  const { base, submissions } = await repo.snapshot();
  const { reading, correction, commit } = await officialTarget(repo, base, submissions.filter(isOwn(user)), path);
  const { examples, removedZh } = correction ?? emptyCorrection(reading.headword);
  return { reading: editableReading(correction, reading), examples, removedZh, equivalents: await equivalentsOf(repo, commit, reading.headword) };
}

// The form's { added, removed } examples, cleaned: an added one as an entry's, a removed one as it is stored.
function prepareExampleChange({ added = [], removed = [] } = {}) {
  if (!Array.isArray(added) || !Array.isArray(removed)) return { change: { added: [], removed: [] }, issues: [issue('examples', 'not_list')] };
  const clean = (example) => ({ hanji: cleanText(String(example?.hanji ?? '')), tl: cleanText(String(example?.tl ?? '')) });
  const eachOnce = (examples) => [...new Map(examples.map((example) => [exampleText(example), example])).values()];
  const change = { added: eachOnce(added.map(clean)), removed: eachOnce(removed.map((example) => ({ hanji: example?.hanji, tl: example?.tl }))) };
  const issues = [
    ...change.added.flatMap((example, i) => exampleIssues(`examples[${i}]`, example)),
    ...change.removed.flatMap((example) => exampleIssues('examples', example, CARD_EXAMPLE_LIMIT)),
  ];
  if (change.added.length > MAX_EXAMPLES) issues.push(issue('examples', 'too_many', { max: MAX_EXAMPLES }));
  return { change, issues };
}

const isSameSet = (a, b) => a.length === b.length && a.every((value) => b.includes(value));

// An edit of an official reading: the imported files stay, and its card's correction takes the whole
// reading as edited, what the edit took out of and added to the card's examples, and the official 華語 it
// took out; a new 華語 joins the community's. Someone else's words always: it needs a reason, and the
// maintainer merges it (D8, D11).
async function submitOfficialEdit(env, user, body) {
  const { change, issues: equivalentIssues } = prepareEquivalentChange(body);
  const { change: exampleChange, issues: exampleErrors } = prepareExampleChange(body.examples ?? {});
  const { equivalents: { zh: takenZh = [] }, issues: zhIssues } = prepareEquivalents({ zh: body.removedZh ?? [] });
  const { reason, issues: reasonIssues } = prepareEditReason(body.reason);
  const issues = [...equivalentIssues, ...exampleErrors, ...zhIssues, ...reasonIssues];
  if (issues.length > 0) throw new SubmitError(400, 'invalid', { issues });

  const repo = new Repo(env, await installationToken(env));
  const { base, submissions } = await repo.snapshot();
  const { reading, correction, file, submission, commit } = await officialTarget(repo, base, submissions.filter(isOwn(user)), body.path);
  const { key: importedKey, headword } = reading;
  const old = editableReading(correction, reading);
  const { entry } = draftEntry({ ...body, examples: [] }, body, {});
  const edited = Object.fromEntries(READING_FIELDS.map((name) => [name, entry[name]]));
  // the form lists them in its own order, which is no change
  for (const name of ['accents', 'tags']) if (Array.isArray(edited[name]) && isSameSet(old[name], edited[name])) edited[name] = old[name];
  const { editors } = correction?.readings[importedKey] ?? { editors: [] };
  const corrected = { ...edited, editors: nextEditors({ contributor_id: null, editors }, user) };
  const readingErrors = correctedReadingIssues(corrected, headword, reading.tags.length);
  if (readingErrors.length > 0) throw new SubmitError(400, 'invalid', { issues: readingErrors });

  const was = correction ?? emptyCorrection(headword);
  // an official 華語 given again is back in the import's list, not one more of the community's
  const backZh = (change.added.zh ?? []).filter((value) => was.removedZh.includes(value));
  const ownZh = (change.added.zh ?? []).filter((value) => !backZh.includes(value));
  const { zh: _, ...otherLangs } = change.added;
  const added = { ...otherLangs, ...(ownZh.length > 0 && { zh: ownZh }) };
  const next = {
    headword,
    readings: { ...was.readings, [importedKey]: corrected },
    examples: mergeExamples(was.examples, exampleChange),
    removedZh: [...new Set([...was.removedZh.filter((value) => !backZh.includes(value)), ...takenZh])],
  };
  const { shards, note } = await editedShards(repo, commit, headword, { added, removed: change.removed }, user.login);
  const cardPart = ({ examples, removedZh }) => JSON.stringify([examples, removedZh]);
  if (JSON.stringify(edited) === JSON.stringify(old) && cardPart(next) === cardPart(was) && shards.size === 0) throw new SubmitError(400, 'unchanged');

  const key = await entryKey(corrected.hanji, corrected.tl);
  if (key !== importedKey) {
    // each official reading has a spelling of its own: neither an imported one's nor a respelled one's
    const holder = (await officialReadings(repo, base, [key])).get(key);
    if (holder && holder.importedKey !== importedKey) throw new SubmitError(409, 'already_submitted', { keys: [key] });
  }
  const others = submissions.filter((s) => s !== submission);
  if (isTouched(others, file)) throw new SubmitError(409, 'in_review', { keys: [key] });
  if (!submission) checkCaps(env, user, submissions);
  else if (submission.commits >= MAX_SUBMISSION_COMMITS) throw new SubmitError(429, 'cap_contributor');

  const show = (value) => (Array.isArray(value) ? value.join('、') : value);
  const changes = [
    ...READING_FIELDS.filter((name) => JSON.stringify(old[name]) !== JSON.stringify(edited[name])).map((name) => `${name}: ${show(old[name])} → ${show(edited[name])}`),
    ...exampleChange.removed.map((example) => `- example: ${wordLabel(example)}`),
    ...exampleChange.added.map((example) => `+ example: ${wordLabel(example)}`),
    ...takenZh.map((value) => `- zh: ${value} (official)`),
    ...backZh.map((value) => `+ zh: ${value} (official)`),
    ...note,
  ];
  const lent = key !== importedKey && reading.otherAccents ? [`The old spelling also gave accents to 教典 詞目 ${reading.otherAccents.map(({ id }) => id).join(', ')}; that card loses them.`, ''] : [];
  const title = `edit ${safeLabel(old)}`;
  return landEdit(repo, user, {
    submission,
    submissions,
    parent: commit,
    changes: new Map([[file, serializeCorrection(next)], ...shards]),
    paths: [file],
    title,
    message: title,
    subject: codeBlock([`${wordLabel(old)} (${reading.sources.map(({ source, id }) => `${source} ${id}`).join(', ')})`]),
    sections: [[...lent, 'Changes:', '', ...codeBlock(changes)], reasonLines(reason)],
    key: importedKey,
    waits: true,
  });
}

// The signed-in contributor's open submissions, entry by entry: what `search.json` cannot show yet.
// Only their own branches (submit/<id>/) are read: their new words and their edits of anyone's;
// a path their own later edit moved away is gone from the branch and skipped.
export async function listOwn(env, user) {
  const repo = new Repo(env, await installationToken(env));
  const { submissions } = await repo.snapshot();
  const files = submissions.filter(isOwn(user)).flatMap((s) => s.paths.filter((path) => parseEntryPath(path) || correctionHeadword(path)).map((path) => ({ path, submission: s })));
  const texts = await repo.blobs(files.map(({ path, submission }) => `${submission.head.oid}:${path}`), 'text');
  return files.flatMap(({ path, submission }, i) => {
    if (texts[i] === null) return [];
    const stored = JSON.parse(texts[i]);
    const pullRequest = { url: submission.url, number: submission.number };
    if (parseEntryPath(path)) return [{ path, entry: stored, pullRequest }];
    // the card's readings this contributor edited, each under its own path
    return Object.entries(stored.readings).filter(([, { editors }]) => editors.some((e) => e.id === user.id)).map(([key, entry]) => ({ path: readingPath(key), entry, pullRequest }));
  });
}
