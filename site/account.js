import { WORKER_URL } from './config.js';
import { describeIssues, listJoin, t } from './strings.js';

// The site's side of the submission Worker (worker/src/index.js): the sign-in session lives in an
// HttpOnly cookie on the Worker's host, so every call sends credentials and page scripts never see
// the session itself.

// A Worker reply that is not 2xx: `status` and the Worker's `error` code (plus its details).
export class WorkerError extends Error {
  constructor(status, data) {
    super(`worker: ${status} ${data?.error ?? ''}`);
    this.status = status;
    this.data = data ?? {};
  }
}

// `credentials`: false for a read anyone may make (discussions and questions), which sends no cookie.
async function call(method, path, body, { credentials = true } = {}) {
  const res = await fetch(`${WORKER_URL}${path}`, {
    method,
    credentials: credentials ? 'include' : 'omit',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new WorkerError(res.status, data);
  return data;
}

// { id, login } when signed in, else null. A network failure counts as signed out.
export async function currentUser() {
  try {
    return await call('GET', '/session');
  } catch {
    return null;
  }
}

// Leaves the page for GitHub's sign-in; the Worker sends the browser back to `hash` on this site.
export function signIn(hash) {
  location.assign(`${WORKER_URL}/login?return=${encodeURIComponent(hash)}`);
}

// Ends the session (the Worker clears its cookie); a failure leaves it to expire on its own.
export async function signOut() {
  await call('POST', '/logout').catch(() => {});
}

// The signed-in contributor's open submissions: [{ path, entry, pullRequest: { url, number } }].
export async function ownSubmissions() {
  return (await call('GET', '/mine')).submissions;
}

// The community's equivalents of the card the entry at `path` is on, for the 修改 form: { zh, en, ja },
// each [{ value, source }]; `reading`: the path naming its card (logic.js joinTarget), undefined for an
// entry not collected yet.
export async function cardEquivalents(path, reading) {
  const query = new URLSearchParams({ path, ...(reading !== undefined && { reading }) });
  return (await call('GET', `/equivalents?${query}`)).equivalents;
}

// What the 修改 form of the official reading `path` (logic.js joinTarget) starts from: { reading, examples:
// { removed, added }, removedZh, equivalents }, with one's own edit still in review.
export const officialEdit = (path) => call('GET', `/official-edit?${new URLSearchParams({ path })}`);

// → { url, number } of the pull request. A body with `path` edits that entry instead.
export async function submitWords(body) {
  return (await call('POST', '/submit', body)).pullRequest;
}

// 加詞源: { reading, etymology: { lang, word } } → the pull request, as submitWords.
export const submitEtymology = async (body) => (await call('POST', '/etymology', body)).pullRequest;

const publicRead = (path) => call('GET', path, undefined, { credentials: false });

// A headword's discussion: { discussions: [{ id, number, url }], comments: [{ author, createdAt,
// url, body }] }.
export const readDiscussion = (headword) => publicRead(`/discussion?headword=${encodeURIComponent(headword)}`);

// The words and questions commented on last, each with its newest comment:
// [{ author, authorId, createdAt, url, title, question, preview }],
// `title` the word's label or the question's title, `question` its number or null.
export const readRecentComments = async () => (await publicRead('/comments')).comments;

// The newest questions: [{ id, number, url, title, createdAt, asker, answers, answered }].
export const readQuestions = async () => (await publicRead('/questions')).questions;

// One question: { question: { id, number, url, title }, comments } (the first comment asks it).
export const readQuestion = (number) => publicRead(`/question?number=${encodeURIComponent(number)}`);

// → { discussion: { id, number, url }, comment }. A 401 (`signed_out`, or `reauth` when the
// commenting token is gone) asks for a sign-in.
export const postComment = (body) => call('POST', '/comment', body);

// { question: <number>, body } → { discussion, comment }; a 401 as postComment.
export const answerQuestion = (body) => call('POST', '/answer', body);

// { title, body } → { question: { id, number, url, title }, comment }; a 401 as postComment.
export const askQuestion = (body) => call('POST', '/question', body);

// What the form says for a failed submission; `labelOf(key)` names a word by its key.
export function submitErrorText(err, labelOf) {
  const code = err instanceof WorkerError ? err.data.error : null;
  if (code === 'already_submitted' || code === 'in_review') return t(`worker.${code}`, { words: listJoin((err.data.keys ?? []).map(labelOf)) });
  if (code === 'invalid') return t('worker.invalid', { details: listJoin(describeIssues(err.data.issues ?? []).map((found) => found.text)) });
  if (['cap_contributor', 'cap_total', 'too_large', 'unchanged', 'comment_refused'].includes(code)) return t(`worker.${code}`);
  if (code === 'not_found') return t('edit.notFound');
  return t('worker.try_later');
}
