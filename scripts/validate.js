#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { CORRECTIONS_DIR, correctedReadingIssues, correctionHeadword } from '../lib/corrections.js';
import { ENTRIES_DIR, isAccountId, issueText, nextEditors, NOREPLY_RE, parseEntryPath } from '../lib/entry.js';
import { EQUIVALENTS_DIR } from '../lib/equivalents.js';
import { ETYMOLOGIES_DIR } from '../lib/etymologies.js';
import { OFFICIAL_DIR } from '../lib/official.js';
import { spellingProblems } from './check-spelling.js';
import { checkCorrections, checkEquivalents, checkEtymologies, checkOfficial, checkTree } from './check-tree.js';
import { groupEntries } from './compile.js';
import { applyEdits, readReference } from './reference.js';

// CI gate: validates every entry file, official shard, correction, equivalents and etymologies file and, for a
// pull request, who may change entries/, official/, corrections/, equivalents/ and etymologies/.
//
//   node scripts/validate.js                          # whole tree (push, local)
//   node scripts/validate.js --base <sha> --head <sha> # pull request; mode from the PR_* env
//
// Run from the base revision's checkout with the head checkout as the working directory, so a
// pull request cannot change the code that judges it.

const TRUSTED_ASSOCIATIONS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
const ENTRIES_PREFIX = `${ENTRIES_DIR}/`;
const OFFICIAL_PREFIX = `${OFFICIAL_DIR}/`;
const EQUIVALENTS_PREFIX = `${EQUIVALENTS_DIR}/`;
const ETYMOLOGIES_PREFIX = `${ETYMOLOGIES_DIR}/`;
const CORRECTIONS_PREFIX = `${CORRECTIONS_DIR}/`;
const isCorrectionPath = (path) => path.startsWith(CORRECTIONS_PREFIX);
const isEquivalentPath = (path) => path.startsWith(EQUIVALENTS_PREFIX);
const isEtymologyPath = (path) => path.startsWith(ETYMOLOGIES_PREFIX);
// the shards of what a card holds beyond its readings (lib/card-lines.js)
const isCardLinesPath = (path) => isEquivalentPath(path) || isEtymologyPath(path);
// the branch the weekly official import pushes (roadmap § Official base words)
const IMPORT_BRANCH_PREFIX = 'official/';

// import: opened by the GitHub App from an official/* branch → may change official/ only.
// submission: opened by the GitHub App from any other branch of this repository → ownership checks
// and the spelling of the readings it adds (headSpellingErrors);
// corrections/ gains or changes one official reading a commit (commitCorrectionErrors), and
// etymologies/ only gains lines, equivalents/ also loses those of one card a commit (commitCardLineErrors).
// member: opened by someone with write access → whole-tree check only, the merge is the review.
// outside: anyone else → may not change entries/, official/, corrections/, equivalents/ or etymologies/; entries come through the form.
export function pullRequestMode({ author, appLogin, association, headRepo, repo, headRef }) {
  if (appLogin && author === appLogin && headRepo === repo) {
    if (headRef?.startsWith(IMPORT_BRANCH_PREFIX)) return 'import';
    return 'submission';
  }
  if (TRUSTED_ASSOCIATIONS.has(association)) return 'member';
  return 'outside';
}

function git(root, args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

// `git … --name-status -z` output → [{ status, path }], renames split into delete + add.
function nameStatus(root, args) {
  const fields = git(root, [...args, '--name-status', '--no-renames', '-z']).split('\0').filter(Boolean);
  const changes = [];
  for (let i = 0; i + 1 < fields.length; i += 2) changes.push({ status: fields[i][0], path: fields[i + 1] });
  return changes;
}

// A file's text at `rev`, or undefined when it is missing.
function fileAt(root, rev, path) {
  try {
    return git(root, ['show', `${rev}:${path}`]);
  } catch {
    return undefined;
  }
}

function entryAt(root, rev, path) {
  try {
    return JSON.parse(fileAt(root, rev, path));
  } catch {
    return undefined;
  }
}

// A file's lines at `rev` ([] when it is missing).
const linesAt = (root, rev, path) => (fileAt(root, rev, path) ?? '').split('\n').filter(Boolean);

// One submission commit by `author` ({ id, login }), against D11 (anyone may edit any entry,
// maintainer 2026-11-28). Every file the commit leaves behind is either new — then it is the
// author's own, under their directory, with no source, credited names or editors — or the next
// version of an entry: the same file modified, or a file it deletes in the same commit (a changed
// pair). A next version keeps the entry's source, contributor id, date, directory login, credited
// names and provenance (the owner may refile it under their current login and change their credited
// names and provenance), and its editors are the old list plus the author unless the author is the
// contributor or already listed. A file the commit only deletes must be the author's own.
function commitOwnershipErrors(root, sha, author, changes) {
  const errors = [];
  const at = (rev, path) => entryAt(root, rev, path);
  // enough of an entry to judge a change against (the full schema is checkTree's job)
  const readable = (entry) => isAccountId(entry?.contributor_id) && Array.isArray(entry.editors);
  const owner = (entry) => entry?.contributor_id ?? 'unknown';
  const deleted = changes.filter((c) => c.status === 'D').map((c) => ({ path: c.path, entry: at(`${sha}^`, c.path) }));
  for (const { status, path } of changes.filter((c) => c.status !== 'D')) {
    const entry = at(sha, path);
    // every status but an add (modify, type change, …) has a previous version to answer to
    let old = status === 'A' ? undefined : at(`${sha}^`, path);
    if (status !== 'A' && !readable(old)) {
      errors.push(`${sha}: ${path} replaces a file that is not a readable entry`);
      continue;
    }
    if (status === 'A') {
      const moved = deleted.findIndex((d) => readable(d.entry) && d.entry.contributor_id === entry?.contributor_id && d.entry.source === entry?.source);
      if (moved !== -1) old = deleted.splice(moved, 1)[0].entry;
      if (parseEntryPath(path)?.login !== entry?.contributor) {
        errors.push(`${sha}: ${path} is not under the contributor's own directory ${ENTRIES_PREFIX}${entry?.contributor}/`);
      }
    }
    if (!old) {
      if (owner(entry) !== author.id) errors.push(`${sha}: ${path} belongs to contributor ${owner(entry)}, not commit author ${author.id}`);
      else if (entry.contributor !== author.login) errors.push(`${sha}: ${path} names contributor ${entry.contributor}, not commit author ${author.login}`);
      else if (entry.editors?.length !== 0) errors.push(`${sha}: ${path} is a new entry, so it lists no editors`);
      else if (entry.source !== '' || entry.credits?.length !== 0) errors.push(`${sha}: ${path} is a new entry, so it has no source or credited names`);
      continue;
    }
    // the owner moving their entry files it under their current login
    const refiled = status === 'A' && old.contributor_id === author.id;
    const contributor = refiled ? author.login : old.contributor;
    // the credited names and the provenance (a first-person claim) change only by their contributor
    const sameCredit = old.contributor_id === author.id
      || (JSON.stringify(entry?.credits) === JSON.stringify(old.credits) && entry?.provenance === old.provenance);
    if (!entry || entry.source !== old.source || entry.contributor_id !== old.contributor_id || entry.submitted !== old.submitted || entry.contributor !== contributor || !sameCredit) {
      errors.push(`${sha}: ${path} changes who contributed contributor ${owner(old)}'s entry, when, or what only they may say`);
      continue;
    }
    const expected = nextEditors(old, author);
    if (JSON.stringify(entry.editors) !== JSON.stringify(expected)) {
      errors.push(`${sha}: ${path} editors must be ${JSON.stringify(expected)}`);
    }
  }
  for (const { path, entry } of deleted) {
    if (owner(entry) !== author.id) errors.push(`${sha}: ${path} belongs to contributor ${owner(entry)}; only they may delete it`);
  }
  return errors;
}


// The lines `changes` add to equivalents/ and etymologies/ between `from` and `to`, [{ path, text,
// line }], and those they take out of equivalents/ (`removed`, the same shape); a line that is not JSON
// is left to check-tree.js. `cut`: the shards that reordered a line, and the etymologies ones that lost one.
function cardLineChanges(root, from, to, changes) {
  const added = [];
  const removed = [];
  const cut = [];
  const lines = (path, texts) => [...texts].flatMap((text) => {
    try {
      return [{ path, text, line: JSON.parse(text) }];
    } catch {
      return [];
    }
  });
  for (const { status, path } of changes.filter((c) => isCardLinesPath(c.path))) {
    const isEditable = isEquivalentPath(path);
    if (status !== 'A' && status !== 'M' && !(isEditable && status === 'D')) {
      cut.push(path);
      continue;
    }
    // an added shard has no previous version (reading it would print git's error)
    const before = new Set(status === 'A' ? [] : linesAt(root, from, path));
    const after = new Set(status === 'D' ? [] : linesAt(root, to, path));
    const left = [...after].filter((text) => before.has(text));
    const stayed = isEditable ? [...before].filter((text) => after.has(text)) : [...before];
    if (left.join('\n') !== stayed.join('\n')) cut.push(path);
    added.push(...lines(path, after.difference(before)));
    if (isEditable) removed.push(...lines(path, before.difference(after)));
  }
  return { added, removed, cut };
}

// One submission commit's equivalents and etymologies (roadmap § Equivalents from the form, §
// Etymology): every new line is credited to the commit author, and no line moves. The 修改 form takes
// equivalents out of its entry's card (someone else's only with the maintainer's merge, which the
// Worker sees to: submitEdit), so one commit takes lines out of one card at most; an origin only the
// maintainers take out.
function commitCardLineErrors(sha, author, { added, removed, cut }) {
  const cards = new Set(removed.map(({ line }) => line?.headword));
  return [
    ...(cards.size > 1 ? [`${sha}: a submission commit may take equivalents out of one card only, not ${[...cards].join(', ')}`] : []),
    ...cut.map((path) => `${sha}: ${path} must keep its other lines, in order, in a submission`),
    ...added
      .filter(({ line }) => line?.source !== author.login)
      .map(({ path, text }) => `${sha}: ${path} line ${text} must name commit author ${author.login} as its source`),
  ];
}

// One submission commit's edit of an official reading (roadmap § Editing official readings): one
// correction, added or modified, of one reading, whose editors are the old list plus the author; every
// other reading stays, and equivalents change on the same card alone. A commit that changes the card's
// examples or 華語 only leaves the readings, one of which already names the author.
function commitCorrectionErrors(root, sha, author, changes, { added, removed }) {
  const [change, ...others] = changes.filter((c) => isCorrectionPath(c.path));
  if (!change) return [];
  const { status, path } = change;
  if (others.length > 0) return [`${sha}: a submission commit may edit one official card only, not ${[path, ...others.map((c) => c.path)].join(', ')}`];
  if (status !== 'A' && status !== 'M') return [`${sha}: ${path} may not be deleted by a submission`];
  if (changes.some((c) => c.path.startsWith(ENTRIES_PREFIX))) return [`${sha}: ${path} and an entry may not change in one commit`];
  const readings = (rev) => entryAt(root, rev, path)?.readings ?? {};
  const [before, after] = [status === 'A' ? {} : readings(`${sha}^`), readings(sha)];
  const errors = [];
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
  if (changed.length > 1) errors.push(`${sha}: ${path} may change one reading in a commit, not ${changed.join(', ')}`);
  for (const key of changed) {
    const expected = nextEditors({ contributor_id: null, editors: before[key]?.editors ?? [] }, author);
    if (!after[key]) errors.push(`${sha}: ${path} may not drop reading ${key}`);
    else if (JSON.stringify(after[key].editors) !== JSON.stringify(expected)) errors.push(`${sha}: ${path} reading ${key} editors must be ${JSON.stringify(expected)}`);
  }
  if (changed.length === 0 && !Object.values(after).some(({ editors }) => editors?.some(({ id }) => id === author.id))) {
    errors.push(`${sha}: ${path} must name commit author ${author.login} as an editor of a reading`);
  }
  for (const { path: shard, text, line } of [...added, ...removed]) {
    if (line?.headword !== correctionHeadword(path)) errors.push(`${sha}: ${shard} line ${text} is not on the card ${path} edits`);
  }
  return errors;
}

// The pull request as a whole: every line it adds sits on some reading's headword at the head
// (`headwords`, a Set). When it adds new words, an equivalent sits on the headword of an entry file it
// leaves written there: a later commit that moves the word to another headword strands the line. (An edit
// of the equivalents alone writes no entry file.)
function headCardLineErrors(root, base, head, changed, headwords) {
  if (!changed.some((c) => isCardLinesPath(c.path))) return [];
  // `changed` is the three-dot diff: against the merge base, not the base branch's tip
  const from = git(root, ['merge-base', base, head]).trim();
  const { added } = cardLineChanges(root, from, head, changed);
  if (added.length === 0) return [];
  const written = new Set(
    changed
      .filter((c) => c.status !== 'D' && c.path.startsWith(ENTRIES_PREFIX))
      .map((c) => entryAt(root, head, c.path)?.headword)
      .filter((headword) => headword !== undefined),
  );
  // a changed pair is one file added and one deleted
  const count = (status) => changed.filter((c) => c.status === status && c.path.startsWith(ENTRIES_PREFIX)).length;
  const isAdding = count('A') > count('D');
  const isWritten = (path) => isAdding && isEquivalentPath(path);
  return added
    .filter(({ path, line }) => !(isWritten(path) ? written : headwords).has(line?.headword))
    .map(({ path, text }) => `${path} line ${text} is not on the headword of ${isWritten(path) ? 'an entry this pull request writes' : 'any reading'}`);
}

// The official readings the pull request edits, at its head: a new Tâi-lô is spelled right, the tags are
// within an entry's limit unless the import had more, and the edit applies (`skipped`: a reading it leaves
// alone may have been stranded by an import, which is not its fault).
function headCorrectionErrors(root, base, head, changed, { imported, skipped }) {
  const files = changed.filter((c) => isCorrectionPath(c.path) && c.status !== 'D');
  if (files.length === 0) return [];
  const from = git(root, ['merge-base', base, head]).trim();
  return files.flatMap(({ status, path }) => {
    const headword = correctionHeadword(path);
    const before = status === 'A' ? {} : (entryAt(root, from, path)?.readings ?? {});
    return Object.entries(entryAt(root, head, path)?.readings ?? {}).flatMap(([key, after]) => {
      // a file of another shape is checkCorrections' to report
      if (JSON.stringify(before[key]) === JSON.stringify(after) || typeof after?.tl !== 'string' || !Array.isArray(after.tags)) return [];
      const { tl: oldTl, tags = [] } = before[key] ?? imported.get(key) ?? {};
      return [
        ...(after.tl === oldTl ? [] : spellingProblems(after.tl).map((problem) => `tl: ${problem}`)),
        ...correctedReadingIssues(after, headword, Math.max(tags.length, imported.get(key)?.tags.length ?? 0)).filter(({ code }) => code === 'too_many').map(issueText),
        ...skipped.filter((each) => each.headword === headword && each.importedKey === key).map(({ reason }) => reason),
      ].map((error) => `${path}: ${key} ${error}`);
    });
  });
}

// The spelling of every reading the pull request adds, at its head. A changed (Hanji, reading) pair
// is a deleted file and an added one; an edit that keeps the reading is not judged on it.
function headSpellingErrors(root, base, head, changed) {
  const entries = changed.filter((c) => c.path.startsWith(ENTRIES_PREFIX));
  const from = git(root, ['merge-base', base, head]).trim();
  const kept = new Set(entries.filter((c) => c.status === 'D').map((c) => entryAt(root, from, c.path)?.tl));
  return entries
    .filter((c) => c.status === 'A')
    .flatMap(({ path }) => {
      const tl = entryAt(root, head, path)?.tl;
      // a file with no readable reading is checkTree's to report
      return typeof tl === 'string' && !kept.has(tl) ? spellingProblems(tl).map((problem) => `${path}: tl: ${problem}`) : [];
    });
}

// Pull request checks against the commit range base..head, per mode; `headwords`: every reading's
// headword in the head checkout, `imported`: official/'s readings there by key, and `skipped`: the corrections
// that do not apply (lib/corrections.js applyCorrections).
export function validatePullRequest(root, base, head, mode, { headwords = new Set(), imported = new Map(), skipped = [] } = {}) {
  if (mode === 'member') return { errors: [], commits: 0 };
  const changed = nameStatus(root, ['diff', `${base}...${head}`]);

  // path checks only: outside may not touch the data directories, an import touches nothing else
  if (mode === 'outside' || mode === 'import') {
    const errors = changed.flatMap(({ path }) => {
      if (mode === 'import') return path.startsWith(OFFICIAL_PREFIX) ? [] : [`${path}: an official import may only change ${OFFICIAL_PREFIX}`];
      if (path.startsWith(ENTRIES_PREFIX)) return [`${path}: entries can only be changed through the submission form`];
      if (path.startsWith(OFFICIAL_PREFIX)) return [`${path}: official readings change only through the weekly import`];
      if (isCorrectionPath(path)) return [`${path}: official readings are edited through the submission form`];
      if (isEquivalentPath(path)) return [`${path}: equivalents change only through the maintainers and the submission form`];
      if (isEtymologyPath(path)) return [`${path}: etymologies change only through the maintainers and the submission form`];
      return [];
    });
    return { errors, commits: 0 };
  }

  const errors = changed
    .filter(({ path }) => !path.startsWith(ENTRIES_PREFIX) && !isCorrectionPath(path) && !isCardLinesPath(path))
    .map(({ path }) => `${path}: a submission may only change ${ENTRIES_PREFIX}, ${CORRECTIONS_PREFIX} and ${EQUIVALENTS_PREFIX} and add to ${ETYMOLOGIES_PREFIX}`);
  errors.push(...headCardLineErrors(root, base, head, changed, headwords), ...headSpellingErrors(root, base, head, changed), ...headCorrectionErrors(root, base, head, changed, { imported, skipped }));
  // One line per commit, oldest first: sha, parent shas, author email.
  const commits = git(root, ['log', '--reverse', '--format=%H%x00%P%x00%ae', `${base}..${head}`])
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\0'));
  for (const [sha, parents, email] of commits) {
    if (parents.includes(' ')) {
      errors.push(`${sha}: a submission may not contain merge commits`);
      continue;
    }
    const match = NOREPLY_RE.exec(email);
    if (!match) {
      errors.push(`${sha}: author ${email} is not a GitHub noreply address <id>+<login>@users.noreply.github.com`);
      continue;
    }
    const changes = nameStatus(root, ['diff-tree', '--no-commit-id', '-r', '--root', sha]);
    const author = { id: Number(match[1]), login: match[2] };
    const lines = cardLineChanges(root, `${sha}^`, sha, changes);
    errors.push(
      ...commitOwnershipErrors(root, sha, author, changes.filter((c) => !isCardLinesPath(c.path) && !isCorrectionPath(c.path))),
      ...commitCorrectionErrors(root, sha, author, changes, lines),
      ...commitCardLineErrors(sha, author, lines),
    );
  }
  return { errors, commits: commits.length };
}

async function main() {
  const { values } = parseArgs({ options: { base: { type: 'string' }, head: { type: 'string' } } });
  const root = process.cwd();
  const [tree, official, equivalents, etymologies] = await Promise.all([checkTree(root), checkOfficial(root), checkEquivalents(root), checkEtymologies(root)]);
  const { corrections, errors: correctionErrors } = await checkCorrections(root);
  const { imported, skipped } = await applyEdits(official, corrections, groupEntries(tree.checked), () => readReference(root));
  const errors = [...tree.errors, ...official.errors, ...correctionErrors, ...equivalents.errors, ...etymologies.errors];
  let summary = `${tree.count} entry files, ${official.readings.length} official readings, ${corrections.length} corrected cards, ${equivalents.lines.length} equivalents, ${etymologies.lines.length} etymologies`;

  if (values.base || values.head) {
    if (!values.base || !values.head) throw new Error('validate: --base and --head go together');
    const { env } = process;
    const mode = pullRequestMode({
      author: env.PR_AUTHOR,
      appLogin: env.SUBMIT_APP_LOGIN,
      association: env.PR_AUTHOR_ASSOCIATION,
      headRepo: env.PR_HEAD_REPO,
      repo: env.GITHUB_REPOSITORY,
      headRef: env.PR_HEAD_REF,
    });
    const pr = validatePullRequest(root, values.base, values.head, mode, {
      headwords: new Set([...tree.checked.map(({ entry }) => entry.headword), ...imported.readings.map((r) => r.headword)]),
      imported: new Map(imported.readings.map((reading) => [reading.key, reading])),
      skipped,
    });
    errors.push(...pr.errors);
    summary += `, ${mode} pull request, ${pr.commits} commits checked`;
  }

  for (const { headword, reason } of skipped) console.log(`::warning::${CORRECTIONS_PREFIX}${headword}.json: ${reason}`);
  for (const e of errors) console.error(`::error::${e}`);
  console.log(`${summary}: ${errors.length === 0 ? 'ok' : `${errors.length} errors`}`);
  process.exitCode = errors.length === 0 ? 0 : 1;
}

if (import.meta.main) await main();
