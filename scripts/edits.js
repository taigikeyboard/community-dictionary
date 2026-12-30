import { execFileSync } from 'node:child_process';
import { ACCENT_OTHER, editReasonOf, NOREPLY_RE, PROVENANCES, taiwanDate } from '../lib/entry.js';

// The word page's 編輯記錄 (roadmap § Edit history): every edit made with the site's form, read from git
// at build time. The Worker names such a commit `edit <word>`, one entry file each; the maintainer's
// own commits (tags, joins, schema changes) have other subjects and are left out.

// the newest edits a card's file carries: every reader of its words downloads them
export const MOST_EDITS = 20;
const EDIT_RE = /^edit /;
const ENTRY_RE = /^entries\/(.+)\.json$/;

// what an entry holds in `field`, as a list of texts
const listOf = {
  hanji: (entry) => [entry.hanji],
  tl: (entry) => [entry.tl],
  accents: (entry) => (entry.accents ?? []).map((accent) => (accent === ACCENT_OTHER ? entry.place : accent)),
  tags: (entry) => entry.tags ?? [],
  examples: (entry) => (entry.examples ?? []).map(({ hanji, tl }) => [hanji, tl].filter(Boolean).join(' ')),
  // a value the site has no words for is left out
  provenance: (entry) => [entry.provenance].filter((value) => PROVENANCES.includes(value)),
};

// What an edit changed, as the page shows it: [field, removed, added] per field, two lists of texts.
// The hidden `note` is left out, and a headword change has no texts (its ID says nothing to a reader).
export function entryChanges(before, after) {
  const changes = [];
  for (const [field, list] of Object.entries(listOf)) {
    const [old, now] = [before, after].map((entry) => list(entry).filter((text) => typeof text === 'string' && text !== ''));
    const removed = old.filter((text) => !now.includes(text));
    const added = now.filter((text) => !old.includes(text));
    if (removed.length + added.length > 0) changes.push([field, removed, added]);
  }
  if (before.headword !== after.headword) changes.push(['headword', [], []]);
  return changes;
}

// The texts of the git objects `ids` (blobs, commits), id → text, in one git process.
function objectTexts(git, ids) {
  const out = ids.length === 0 ? Buffer.alloc(0) : git(['cat-file', '--batch'], { input: `${ids.join('\n')}\n` });
  const texts = new Map();
  for (let at = 0; at < out.length; ) {
    const end = out.indexOf(10, at);
    const [id, , size] = out.toString('utf8', at, end).split(' ');
    if (size === undefined) throw new Error(`edits: git has no object ${id}`);
    texts.set(id, out.toString('utf8', end + 1, end + 1 + Number(size)));
    at = end + 1 + Number(size) + 1;
  }
  return texts;
}

const readEntry = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
// One entry under two names: git pairs any two entry files of a commit, as their JSON is much alike.
const isSameEntry = (a, b) => a !== null && b !== null && a.contributor_id === b.contributor_id && a.submitted === b.submitted;

// An edit commit as the page shows it, or null for one it cannot (not a readable entry before and
// after): merged history cannot be repaired, so it never stops the build.
function editOf({ time, login }, message, before, after) {
  try {
    const word = [after.hanji, after.tl];
    if (!word.every((text) => typeof text === 'string')) return null;
    const reason = editReasonOf(message);
    return { date: taiwanDate(time * 1000), login, word, changes: entryChanges(before, after), ...(reason && { reason }) };
  } catch {
    return null;
  }
}

// The commits touching entries/, oldest first: { id, time, login, steps }, `login` the editor's on a
// form edit only, `steps` its files as { status, before, after, path, renamed }.
function entryCommits(git) {
  // a commit's line starts with its id, a file's with ":<mode> <mode> <old id> <new id> <status>"
  const log = git(['log', '-M20%', '--topo-order', '--reverse', '--raw', '--no-abbrev', '--format=%H%x09%at%x09%ae%x09%s', '--', 'entries']).toString('utf8');
  const commits = [];
  for (const line of log.split('\n')) {
    if (line === '') continue;
    const [first, ...rest] = line.split('\t');
    if (first[0] !== ':') {
      const [time, email, subject = ''] = rest;
      commits.push({ id: first, time: Number(time), login: EDIT_RE.test(subject) ? NOREPLY_RE.exec(email)?.[2] : undefined, steps: [] });
      continue;
    }
    const [, , before, after, status] = first.split(' ');
    const [path, renamed] = rest.map((name) => ENTRY_RE.exec(name)?.[1]);
    commits.at(-1).steps.push({ status: status[0], before, after, path, renamed });
  }
  // an edit that changes most of a file is a removal and an addition to git
  for (const commit of commits) {
    if (commit.login === undefined || commit.steps.length !== 2) continue;
    const [gone, added] = ['D', 'A'].map((status) => commit.steps.find((step) => step.status === status));
    if (gone && added) commit.steps = [{ status: 'R', before: gone.before, after: added.after, path: gone.path, renamed: added.path }];
  }
  return commits;
}

// The edits of each entry file there is now, 'login/key' → [{ date, login, word: [hanji, tl], changes,
// reason? }], oldest first. A file's edits follow it when a later commit renames it (-M20%, as
// home.js addedTimes); one removed, or renamed among too many files for git to pair, loses them.
export function readEdits(root) {
  const git = (args, options = {}) => execFileSync('git', args, { cwd: root, maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'pipe'], ...options });
  const commits = entryCommits(git);
  const isEdit = ({ login, steps }) => login !== undefined && steps.length === 1 && ['M', 'R'].includes(steps[0].status);
  const needed = commits.flatMap((commit) => [
    ...(isEdit(commit) ? [commit.id] : []),
    ...commit.steps.filter(({ status }) => status === 'R' || isEdit(commit)).flatMap(({ before, after }) => [before, after]),
  ]);
  const texts = objectTexts(git, [...new Set(needed)]);
  const byFile = new Map();
  for (const commit of commits) {
    for (const { status, path, renamed, before, after } of commit.steps) {
      if (status !== 'R' && status !== 'D') continue;
      const edits = byFile.get(path);
      byFile.delete(path);
      if (edits && status === 'R' && isSameEntry(readEntry(texts.get(before)), readEntry(texts.get(after)))) byFile.set(renamed, edits);
    }
    if (!isEdit(commit)) continue;
    const [{ path, renamed, before, after }] = commit.steps;
    const edit = editOf(commit, texts.get(commit.id), readEntry(texts.get(before)), readEntry(texts.get(after)));
    if (edit) byFile.set(renamed ?? path, [...(byFile.get(renamed ?? path) ?? []), edit]);
    else console.log(`::warning::edits: commit ${commit.id} is not shown in 編輯記錄; it does not change a readable entry`);
  }
  return byFile;
}

// The edits on each card, headword → the newest MOST_EDITS edits, newest first, from the files its rows attest. An edit with
// nothing to show (it changed the hidden note alone) is left out.
export function cardEdits(rows, edits) {
  const byCard = new Map();
  for (const row of rows) {
    for (const { contributor } of row.attestations) {
      const own = (edits.get(`${contributor}/${row.key}`) ?? []).filter(({ changes, reason }) => changes.length > 0 || reason);
      if (own.length > 0) byCard.set(row.headword, [...(byCard.get(row.headword) ?? []), ...own]);
    }
  }
  for (const [headword, list] of byCard) byCard.set(headword, list.reverse().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).slice(0, MOST_EDITS));
  return byCard;
}
