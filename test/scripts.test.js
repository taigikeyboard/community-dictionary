import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { entryKey, NOREPLY_RE, serializeEntry } from '../lib/entry.js';
import { spellingProblems } from '../scripts/check-spelling.js';
import { checkTree } from '../scripts/check-tree.js';
import { cardEquivalents, cardEtymologies, cardRelations, communityEquivalents, groupEntries, onTheirCards, searchRow, toCsv, withAudio, withEquivalents, withEtymologies, withOfficial, withOtherHeadwords } from '../scripts/compile.js';
import { officialHeadword, packOfficialRow, unpackOfficialRow } from '../lib/official.js';
import { csvSource, parseCsv, rowsToEntries } from '../scripts/import-batch.js';
import { romanize } from '../scripts/romanize.js';
import { candidateLine, findCandidates, parseDecisions, planJoin, writeJoin } from '../scripts/accent-review.js';
import { parseFixes, pendingTypos, planFixes, typoLine, writeFixes } from '../scripts/typo-fix.js';
import { kautianRows } from '../scripts/audio-kautian.js';
import { addable, kunggeRecordings, taigitvRecordings } from '../scripts/audio-official.js';
import { audioKey, mergeManifest, parseManifest, serializeManifest, withSynthesized } from '../lib/audio.js';
import { modelCanSay, pendingSounds } from '../scripts/audio-tts.js';
import { communityRecordingRow, withCommunityRecording } from '../scripts/audio-community.js';
import { align, findingLine, judgedKeys, kautianEvidence, parseAuditFixes, parseKept, placeTone, planAuto, spellingFindings, syllablesOf, withRefused } from '../scripts/audit.js';
import { planFolds } from '../scripts/fold.js';
import { addedTimes, buildHome, TODAY_MOST_ACCENTS, TODAY_MOST_READINGS, TODAY_MOST_TAGS } from '../scripts/home.js';
import { HOME_RECENT } from '../site/logic.js';
import { pullRequestMode, validatePullRequest } from '../scripts/validate.js';
import { accentEntry, KEY } from './fixtures.js';

// Tests for the build-time scripts: the CI validator and compile (on throwaway git repositories),
// the batch import, romanization, the tag map and the statistics.

const OCTOCAT = { name: 'octocat', email: '583231+octocat@users.noreply.github.com' };
const MALLORY = { name: 'mallory', email: '999+mallory@users.noreply.github.com' };

function makeRepo(t) {
  const root = mkdtempSync(join(tmpdir(), 'community-dictionary-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (args, author = OCTOCAT) =>
    execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: author.name,
        GIT_AUTHOR_EMAIL: author.email,
        GIT_COMMITTER_NAME: 'app',
        GIT_COMMITTER_EMAIL: 'app@example.com',
      },
    }).trim();
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const commit = (author, message) => {
    git(['add', '-A']);
    git(['commit', '-q', '--allow-empty', '-m', message], author);
    return git(['rev-parse', 'HEAD']);
  };
  git(['init', '-q', '-b', 'main']);
  write('README.md', 'x\n');
  write(`entries/octocat/${KEY}.json`, serializeEntry(accentEntry()));
  const base = commit(OCTOCAT, 'base');
  return { root, git, write, commit, base };
}

// CI's error for a change only the entry's contributor may make
const ownerOnly = (sha, path, owner) => `${sha}: ${path} changes who contributed contributor ${owner}'s entry, when, or what only they may say`;

test('checkTree accepts a valid tree', async (t) => {
  const { root } = makeRepo(t);
  const { errors, count } = await checkTree(root);
  assert.deepEqual({ errors, count }, { errors: [], count: 1 });
});

test('checkTree: same contributor, same pair, two directories', async (t) => {
  const { root, write } = makeRepo(t);
  write(`entries/octocat-renamed/${KEY}.json`, serializeEntry({ ...accentEntry(), contributor: 'octocat-renamed' }));
  assert.deepEqual((await checkTree(root)).errors, [
    `entries/octocat/${KEY}.json: contributor 583231 already submitted this pair in entries/octocat-renamed/${KEY}.json`,
  ]);
});

test('checkTree: a second contributor attesting the same pair is fine', async (t) => {
  const { root, write } = makeRepo(t);
  write(`entries/mallory/${KEY}.json`, serializeEntry({ ...accentEntry(), contributor: 'mallory', contributor_id: 999 }));
  const { errors, count } = await checkTree(root);
  assert.deepEqual({ errors, count }, { errors: [], count: 2 });
});

test('checkTree: stray file and symlink', async (t) => {
  const { root, write } = makeRepo(t);
  write('entries/octocat/notes.txt', 'x');
  assert.deepEqual((await checkTree(root)).errors, ['entries/octocat/notes.txt: not of the form entries/<login>/<16 hex key>.json']);
  rmSync(join(root, 'entries/octocat/notes.txt'));
  symlinkSync('/etc/hosts', join(root, 'entries/octocat/link.json'));
  assert.deepEqual((await checkTree(root)).errors, ['entries/octocat/link.json: not a regular file']);
});

test('validatePullRequest (submission): owner edits and withdraws', async (t) => {
  const { root, write, commit, git, base } = makeRepo(t);
  git(['checkout', '-q', '-b', 'submit/583231/x']);
  write(`entries/octocat/${KEY}.json`, serializeEntry({ ...accentEntry(), note: 'edited' }));
  commit(OCTOCAT, 'edit');
  rmSync(join(root, `entries/octocat/${KEY}.json`));
  const head = commit(OCTOCAT, 'withdraw');
  assert.deepEqual(validatePullRequest(root, base, head, 'submission'), { errors: [], commits: 2 });
});

test('validatePullRequest (submission): another contributor edits, then moves the pair', async (t) => {
  const { root, write, commit, git, base } = makeRepo(t);
  git(['checkout', '-q', '-b', 'submit/999/x']);
  const edited = { ...accentEntry(), note: 'edited', editors: [{ login: 'mallory', id: 999 }] };
  write(`entries/octocat/${KEY}.json`, serializeEntry(edited));
  commit(MALLORY, 'edit');
  rmSync(join(root, `entries/octocat/${KEY}.json`));
  write('entries/octocat/e5a555f359c2404d.json', serializeEntry({ ...edited, hanji: '做khang-khuè', tl: 'tsò-khang-khuè' }));
  const head = commit(MALLORY, 'move');
  assert.deepEqual(validatePullRequest(root, base, head, 'submission'), { errors: [], commits: 2 });
});

test('validatePullRequest (submission): another contributor takes over, skips the editors or deletes', async (t) => {
  const { root, write, commit, git, base } = makeRepo(t);
  git(['checkout', '-q', '-b', 'submit/999/x']);
  write(`entries/octocat/${KEY}.json`, serializeEntry({ ...accentEntry(), contributor: 'mallory', contributor_id: 999 }));
  const takeover = commit(MALLORY, 'take over');
  git(['reset', '-q', '--hard', base]);
  write(`entries/octocat/${KEY}.json`, serializeEntry({ ...accentEntry(), note: 'x' }));
  const unlisted = commit(MALLORY, 'edit without editors');
  git(['reset', '-q', '--hard', base]);
  rmSync(join(root, `entries/octocat/${KEY}.json`));
  const remove = commit(MALLORY, 'delete');
  const errorsOf = (head) => validatePullRequest(root, base, head, 'submission').errors;
  assert.deepEqual(errorsOf(takeover), [ownerOnly(takeover, `entries/octocat/${KEY}.json`, 583231)]);
  assert.deepEqual(errorsOf(unlisted), [`${unlisted}: entries/octocat/${KEY}.json editors must be [{"login":"mallory","id":999}]`]);
  assert.deepEqual(errorsOf(remove), [`${remove}: entries/octocat/${KEY}.json belongs to contributor 583231; only they may delete it`]);
});

test('validatePullRequest (submission): a symlink round trip cannot take over a file', async (t) => {
  const { root, write, commit, git, base } = makeRepo(t);
  git(['checkout', '-q', '-b', 'submit/999/x']);
  const path = `entries/octocat/${KEY}.json`;
  rmSync(join(root, path));
  symlinkSync('{"contributor_id":999,"editors":[]}', join(root, path));
  const link = commit(MALLORY, 'to symlink');
  rmSync(join(root, path));
  write(path, serializeEntry({ ...accentEntry(), contributor: 'mallory', contributor_id: 999 }));
  const back = commit(MALLORY, 'back to file');
  assert.deepEqual(validatePullRequest(root, base, back, 'submission').errors, [
    ownerOnly(link, path, 583231),
    ownerOnly(back, path, 999),
  ]);
});

test('validatePullRequest (submission): no change answers to an unreadable previous version', async (t) => {
  const { root, write, commit, git, base } = makeRepo(t);
  git(['checkout', '-q', '-b', 'submit/999/x']);
  const path = `entries/octocat/${KEY}.json`;
  write(path, '{"editors":[]}');
  const broken = commit(MALLORY, 'break');
  write(path, 'not json');
  const after = commit(MALLORY, 'after');
  rmSync(join(root, path));
  write('entries/mallory/e5a555f359c2404d.json', '{"editors":[]}');
  const moved = commit(MALLORY, 'move without id');
  assert.deepEqual(validatePullRequest(root, base, moved, 'submission').errors, [
    ownerOnly(broken, path, 583231),
    `${after}: ${path} replaces a file that is not a readable entry`,
    `${moved}: entries/mallory/e5a555f359c2404d.json is not under the contributor's own directory entries/undefined/`,
    `${moved}: entries/mallory/e5a555f359c2404d.json belongs to contributor unknown, not commit author 999`,
    `${moved}: ${path} belongs to contributor unknown; only they may delete it`,
  ]);
});

test('validatePullRequest (submission): a new entry names its author as contributor', async (t) => {
  const { write, commit, git, base, root } = makeRepo(t);
  git(['checkout', '-q', '-b', 'submit/999/x']);
  write('entries/octocat/e5a555f359c2404d.json', serializeEntry({
    ...accentEntry(), hanji: '做khang-khuè', tl: 'tsò-khang-khuè', contributor_id: 999,
  }));
  const head = commit(MALLORY, 'pose as octocat');
  assert.deepEqual(validatePullRequest(root, base, head, 'submission').errors, [`${head}: entries/octocat/e5a555f359c2404d.json names contributor octocat, not commit author mallory`]);
});

test('validatePullRequest (submission): an added reading is spelled in Tâi-lô, an edit that keeps an older one passes', async (t) => {
  const { write, commit, git, root } = makeRepo(t);
  const add = async (tl, extra = {}) => {
    const path = `entries/octocat/${await entryKey(extra.hanji ?? '食', tl)}.json`;
    write(path, serializeEntry({ ...accentEntry(), hanji: '食', tl, ...extra }));
    return path;
  };
  await add('chia̍h');
  const base = commit(OCTOCAT, 'an older file');
  await add('chia̍h', { note: '改說明' });
  const edited = commit(OCTOCAT, 'edit the note');
  assert.deepEqual(validatePullRequest(root, base, edited, 'submission').errors, []);
  git(['rm', '-q', `entries/octocat/${await entryKey('食', 'chia̍h')}.json`]);
  await add('chia̍h', { hanji: '食飯' });
  const moved = commit(OCTOCAT, 'change the Hanji only');
  assert.deepEqual(validatePullRequest(root, base, moved, 'submission').errors, []);
  const path = await add('tshén');
  const head = commit(OCTOCAT, 'misspelled');
  assert.deepEqual(validatePullRequest(root, base, head, 'submission').errors, [`${path}: tl: "tshén" is not a Tâi-lô syllable`]);
  assert.deepEqual(validatePullRequest(root, base, head, 'member').errors, []);
});

test('spellingProblems: Tâi-lô passes, any other spelling is named with its Tâi-lô when there is one', () => {
  for (const tl of ['iû-tsî', 'Tâi-uân', 'tsia̍h-pá--ah', 'tn̂g, m̄ sī', 'tsit/tsi̍t', 'hiǎ', 'tsa̋ng', 'tserē', 'T-sut', 'ECMO', 'iû-tsî'.normalize('NFD')]) {
    assert.deepEqual(spellingProblems(tl), [], tl);
  }
  const notSyllable = (s) => `"${s}" is not a Tâi-lô syllable`;
  const badTone = (s) => `"${s}" has a tone its ending cannot take`;
  const written = (s, tl) => `"${s}" is written "${tl}" in Tâi-lô`;
  for (const [tl, problems] of [
    ['tshén', [notSyllable('tshén')]],
    ['tň̄g', [notSyllable('tň̄g')]],
    ['食pn̄g', [notSyllable('食pn̄g')]],
    ['puēh', [badTone('puēh')]],
    ['ta̍i', [badTone('ta̍i')]],
    ['Chia̍h-pn̄g', [written('Chia̍h', 'tsia̍h')]],
    ['o͘-pêng', [written('o͘', 'oo'), written('pêng', 'pîng')]],
    ['tai5-gi2', [written('tai5', 'tâi'), written('gi2', 'gí')]],
    ['tsíu-tsíu', [written('tsíu', 'tsiú')]],
  ]) assert.deepEqual(spellingProblems(tl), problems, tl);
});

test('validatePullRequest (submission): source never changes, credited names stay with the entry', async (t) => {
  const { root, write, commit, git, base } = makeRepo(t);
  git(['checkout', '-q', '-b', 'submit/999/x']);
  const path = `entries/octocat/${KEY}.json`;
  write(path, serializeEntry({ ...accentEntry(), source: 'itaigi', credits: ['Liz Lin'], editors: [{ login: 'mallory', id: 999 }] }));
  const rename = commit(MALLORY, 'add a name');
  git(['reset', '-q', '--hard', base]);
  write('entries/mallory/e5a555f359c2404d.json', serializeEntry({
    ...accentEntry(), hanji: '做khang-khuè', tl: 'tsò-khang-khuè', contributor: 'mallory', contributor_id: 999, source: 'itaigi', credits: ['Liz Lin'],
  }));
  const added = commit(MALLORY, 'new with names');
  git(['reset', '-q', '--hard', base]);
  write(path, serializeEntry({ ...accentEntry(), source: 'khpoo' }));
  const relabel = commit(OCTOCAT, 'call my own word imported');
  const errorsOf = (head) => validatePullRequest(root, base, head, 'submission').errors;
  assert.deepEqual(errorsOf(rename), [ownerOnly(rename, path, 583231)]);
  assert.deepEqual(errorsOf(added), [`${added}: entries/mallory/e5a555f359c2404d.json is a new entry, so it has no source or credited names`]);
  assert.deepEqual(errorsOf(relabel), [ownerOnly(relabel, path, 583231)]);
});

test('validatePullRequest (submission): only the contributor changes the credited names', async (t) => {
  const { root, write, commit, git, base } = makeRepo(t);
  git(['checkout', '-q', '-b', 'submit/999/x']);
  const path = `entries/octocat/${KEY}.json`;
  write(path, serializeEntry({ ...accentEntry(), credits: ['冒名'], editors: [{ login: 'mallory', id: 999 }] }));
  const foreign = commit(MALLORY, 'rename someone else');
  git(['reset', '-q', '--hard', base]);
  write(path, serializeEntry({ ...accentEntry(), credits: ['阿明'] }));
  const own = commit(OCTOCAT, 'rename myself');
  const errorsOf = (head) => validatePullRequest(root, base, head, 'submission').errors;
  assert.deepEqual(errorsOf(foreign), [ownerOnly(foreign, path, 583231)]);
  assert.deepEqual(errorsOf(own), []);
});

test('validatePullRequest (submission): only the contributor changes the provenance', async (t) => {
  const { root, write, commit, git, base } = makeRepo(t);
  git(['checkout', '-q', '-b', 'submit/999/x']);
  const path = `entries/octocat/${KEY}.json`;
  write(path, serializeEntry({ ...accentEntry(), provenance: 'coined', editors: [{ login: 'mallory', id: 999 }] }));
  const foreign = commit(MALLORY, 'relabel someone else');
  git(['reset', '-q', '--hard', base]);
  write(path, serializeEntry({ ...accentEntry(), provenance: 'heard' }));
  const own = commit(OCTOCAT, 'say where I heard it');
  // another editor may still join it to another headword
  git(['reset', '-q', '--hard', base]);
  write(path, serializeEntry({ ...accentEntry(), headword: 'aaaaaaaaaaaaaaaa', editors: [{ login: 'mallory', id: 999 }] }));
  const joined = commit(MALLORY, 'join a headword');
  const errorsOf = (head) => validatePullRequest(root, base, head, 'submission').errors;
  assert.deepEqual(errorsOf(foreign), [ownerOnly(foreign, path, 583231)]);
  assert.deepEqual(errorsOf(own), []);
  assert.deepEqual(errorsOf(joined), []);
});

test('validatePullRequest (submission): a new entry lists no editors', async (t) => {
  const { write, commit, git, base, root } = makeRepo(t);
  git(['checkout', '-q', '-b', 'submit/583231/x']);
  write('entries/octocat/e5a555f359c2404d.json', serializeEntry({
    ...accentEntry(), hanji: '做khang-khuè', tl: 'tsò-khang-khuè', editors: [{ login: 'mallory', id: 999 }],
  }));
  const head = commit(OCTOCAT, 'add');
  assert.deepEqual(validatePullRequest(root, base, head, 'submission').errors, [`${head}: entries/octocat/e5a555f359c2404d.json is a new entry, so it lists no editors`]);
});

test('validatePullRequest (submission): files outside entries/, foreign author, merge commit', async (t) => {
  const { root, write, commit, git } = makeRepo(t);
  git(['checkout', '-q', '-b', 'submit/583231/x']);
  write('.github/workflows/evil.yml', 'x');
  const outside = commit(OCTOCAT, 'outside');
  const bot = commit({ name: 'someone', email: 'someone@example.com' }, 'empty');
  git(['checkout', '-q', 'main']);
  write('other.txt', 'x');
  // CI passes the pull request's base = current main tip, so main's own commits are excluded
  const base = commit(OCTOCAT, 'main moves');
  git(['checkout', '-q', 'submit/583231/x']);
  git(['merge', '-q', '--no-edit', 'main']);
  const merge = git(['rev-parse', 'HEAD']);
  assert.deepEqual(validatePullRequest(root, base, merge, 'submission').errors, [
    '.github/workflows/evil.yml: a submission may only change entries/, corrections/ and equivalents/ and add to etymologies/',
    `${outside}: .github/workflows/evil.yml belongs to contributor unknown, not commit author 583231`,
    `${bot}: author someone@example.com is not a GitHub noreply address <id>+<login>@users.noreply.github.com`,
    `${merge}: a submission may not contain merge commits`,
  ]);
});

test('validatePullRequest (submission): equivalents gain the author’s lines and lose those of one card, never reordered', async (t) => {
  const { root, write, commit, git, base } = makeRepo(t);
  git(['checkout', '-q', '-b', 'submit/583231/x']);
  const shard = `equivalents/zh/${KEY.slice(0, 2)}.jsonl`;
  const line = (headword, value, source) => JSON.stringify({ headword, value, source });
  write(`entries/octocat/${KEY}.json`, serializeEntry({ ...accentEntry(), note: 'edited' }));
  write(shard, `${line(KEY, '八', 'octocat')}\n`);
  const added = commit(OCTOCAT, 'add');
  const headwords = new Set([KEY]);
  assert.deepEqual(validatePullRequest(root, base, added, 'submission', { headwords }), { errors: [], commits: 1 });

  // another login's credit, a headword no reading has
  const other = 'ffffffffffffffff';
  write(shard, `${line(KEY, '八', 'octocat')}\n${line(KEY, '捌', 'mallory')}\n`);
  write(`equivalents/zh/${other.slice(0, 2)}.jsonl`, `${line(other, '九', 'octocat')}\n`);
  const foreign = commit(OCTOCAT, 'foreign');
  assert.deepEqual(validatePullRequest(root, added, foreign, 'submission', { headwords }).errors, [
    `equivalents/zh/ff.jsonl line ${line(other, '九', 'octocat')} is not on the headword of any reading`,
    `${foreign}: ${shard} line ${line(KEY, '捌', 'mallory')} must name commit author octocat as its source`,
  ]);

  // a new word joined to a card, then moved off it before it is merged, strands its line
  git(['reset', '-q', '--hard', base]);
  const word = (headword) => write('entries/octocat/e5a555f359c2404d.json', serializeEntry({ ...accentEntry(), hanji: '做khang-khuè', tl: 'tsò-khang-khuè', headword }));
  word(KEY);
  write(shard, `${line(KEY, '八', 'octocat')}\n`);
  commit(OCTOCAT, 'add a word');
  word(other);
  const moved = commit(OCTOCAT, 'split');
  assert.deepEqual(validatePullRequest(root, base, moved, 'submission', { headwords: new Set([KEY, other]) }).errors, [
    `${shard} line ${line(KEY, '八', 'octocat')} is not on the headword of an entry this pull request writes`,
  ]);

  // another line of the card moved behind the new one
  git(['reset', '-q', '--hard', added]);
  write(shard, `${line(KEY, '八', 'octocat')}\n${line(KEY, '捌', 'octocat')}\n`);
  const two = commit(OCTOCAT, 'two');
  write(shard, `${line(KEY, '捌', 'octocat')}\n${line(KEY, '八', 'octocat')}\n`);
  const reordered = commit(OCTOCAT, 'reorder');
  assert.deepEqual(validatePullRequest(root, two, reordered, 'submission').errors, [`${reordered}: ${shard} must keep its other lines, in order, in a submission`]);

  // an edit of the values alone writes no entry file: one changed, then the shard emptied
  git(['reset', '-q', '--hard', added]);
  write(shard, `${line(KEY, '捌', 'octocat')}\n`);
  const changed = commit(OCTOCAT, 'change');
  rmSync(join(root, shard));
  const deleted = commit(OCTOCAT, 'delete');
  assert.deepEqual(validatePullRequest(root, added, changed, 'submission', { headwords }).errors, []);
  assert.deepEqual(validatePullRequest(root, added, deleted, 'submission', { headwords }).errors, []);

  // two cards in one commit
  git(['reset', '-q', '--hard', added]);
  write('equivalents/en/ff.jsonl', `${line(other, 'nine', 'octocat')}\n`);
  const both = commit(OCTOCAT, 'seed');
  rmSync(join(root, shard));
  rmSync(join(root, 'equivalents/en/ff.jsonl'));
  const wide = commit(OCTOCAT, 'wide');
  assert.deepEqual(validatePullRequest(root, both, wide, 'submission', { headwords }).errors, [
    `${wide}: a submission commit may take equivalents out of one card only, not ${other}, ${KEY}`,
  ]);
});

test('compile merges attestations of one pair into one row', async () => {
  const octocat = accentEntry();
  const mallory = { ...accentEntry(), contributor: 'mallory', contributor_id: 999, accents: ['三峽偏泉腔'], tags: ['食食', '𨑨迌'], note: 'a, "b"', submitted: '2026-11-19' };
  const rows = groupEntries([
    { key: KEY, entry: octocat },
    { key: KEY, entry: mallory },
  ]);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].attestations.map((a) => a.contributor), ['mallory', 'octocat']);
  assert.equal(
    toCsv(rows),
    'key,hanji,tl,accents,tags,place,examples,note,contributors,headword,zh,en,ja,etymology\r\n' +
      `${KEY},八,pueh,三峽偏泉腔; 鹿港偏泉腔,食食; 𨑨迌,,,"a, ""b""\n鹿港講 pueh。",mallory; octocat,${KEY},,,,\r\n`,
  );
});

test('compile: a row takes its earliest attestation’s headword; search.json writes it only when it is not the key', () => {
  const joined = { ...accentEntry(), headword: 'aaaaaaaaaaaaaaaa', submitted: '2026-11-19', contributor: 'mallory', contributor_id: 999 };
  const [row] = groupEntries([{ key: KEY, entry: accentEntry() }, { key: KEY, entry: joined }]);
  assert.equal(row.headword, 'aaaaaaaaaaaaaaaa');
  assert.ok(row.attestations.every((a) => !('headword' in a)));
  assert.equal(searchRow(row).headword, 'aaaaaaaaaaaaaaaa');
  const [own] = groupEntries([{ key: KEY, entry: accentEntry() }]);
  assert.ok(!('headword' in searchRow(own)));
  assert.match(toCsv([row]), /,mallory; octocat,aaaaaaaaaaaaaaaa,,,,\r\n$/);
});

test('pullRequestMode', () => {
  const app = { appLogin: 'tk-submit[bot]', repo: 'o/r', headRepo: 'o/r' };
  assert.equal(pullRequestMode({ ...app, author: 'tk-submit[bot]', association: 'NONE' }), 'submission');
  // a fork cannot be a submission even when the author name matches
  assert.equal(pullRequestMode({ ...app, author: 'tk-submit[bot]', headRepo: 'x/r', association: 'NONE' }), 'outside');
  assert.equal(pullRequestMode({ ...app, author: 'owner', association: 'OWNER' }), 'member');
  assert.equal(pullRequestMode({ ...app, author: 'stranger', association: 'CONTRIBUTOR' }), 'outside');
  // until the App exists (SUBMIT_APP_LOGIN unset) nothing is a submission
  assert.equal(pullRequestMode({ ...app, appLogin: '', author: '', association: 'NONE' }), 'outside');
  // the App's official/* branch is the weekly import; anyone else's is not
  assert.equal(pullRequestMode({ ...app, author: 'tk-submit[bot]', association: 'NONE', headRef: 'official/2026-12-07' }), 'import');
  assert.equal(pullRequestMode({ ...app, author: 'tk-submit[bot]', association: 'NONE', headRef: 'submit/1/x' }), 'submission');
  assert.equal(pullRequestMode({ ...app, author: 'stranger', association: 'CONTRIBUTOR', headRef: 'official/x' }), 'outside');
});

test('validatePullRequest: official/ changes only through the import', async (t) => {
  const { write, commit, git, root, base } = makeRepo(t);
  git(['checkout', '-q', '-b', 'official/2026-12-07']);
  write('official/0a.jsonl', 'x\n');
  write('README.md', 'y\n');
  const head = commit(OCTOCAT, 'import');
  assert.deepEqual(validatePullRequest(root, base, head, 'import').errors, ['README.md: an official import may only change official/']);
  assert.deepEqual(validatePullRequest(root, base, head, 'outside').errors, ['official/0a.jsonl: official readings change only through the weekly import']);
  assert.ok(validatePullRequest(root, base, head, 'submission').errors.includes('official/0a.jsonl: a submission may only change entries/, corrections/ and equivalents/ and add to etymologies/'));
});

test('validatePullRequest (outside): entries/ is off limits, other files are not', async (t) => {
  const { write, commit, git, root, base } = makeRepo(t);
  git(['checkout', '-q', '-b', 'fix-typo']);
  write('README.md', 'y\n');
  write(`entries/octocat/${KEY}.json`, serializeEntry({ ...accentEntry(), note: 'x' }));
  write('equivalents/zh/aa.jsonl', '{"headword":"aaaaaaaaaaaaaaaa","value":"八","source":"mallory"}\n');
  const head = commit(MALLORY, 'edit');
  assert.deepEqual(validatePullRequest(root, base, head, 'outside').errors, [
    `entries/octocat/${KEY}.json: entries can only be changed through the submission form`,
    'equivalents/zh/aa.jsonl: equivalents change only through the maintainers and the submission form',
  ]);
  assert.deepEqual(validatePullRequest(root, base, head, 'member').errors, []);
});

test('validatePullRequest (submission): new file in another login directory', async (t) => {
  const { write, commit, git, root, base } = makeRepo(t);
  git(['checkout', '-q', '-b', 'submit/999/x']);
  write(`entries/octocat/e5a555f359c2404d.json`, serializeEntry({
    ...accentEntry(), hanji: '做khang-khuè', tl: 'tsò-khang-khuè', contributor: 'mallory', contributor_id: 999,
  }));
  const head = commit(MALLORY, 'squat');
  assert.deepEqual(validatePullRequest(root, base, head, 'submission').errors, [
    `${head}: entries/octocat/e5a555f359c2404d.json is not under the contributor's own directory entries/mallory/`,
  ]);
});

test('NOREPLY_RE rejects a zero-padded id', () => {
  assert.equal(NOREPLY_RE.exec('999+m@users.noreply.github.com')[1], '999');
  assert.equal(NOREPLY_RE.exec('0999+m@users.noreply.github.com'), null);
});

test('onTheirCards: a line on a file’s own headword goes to the card its pair is on; files on two cards leave it', () => {
  const [a, b, own, split] = ['a', 'b', 'c', 'd'].map((x) => x.repeat(16));
  const rows = [{ key: 'k1', headword: a }, { key: 'k2', headword: b }];
  const file = (key, headword) => ({ key, entry: { headword } });
  const checked = [file('k1', a), file('k1', own), file('k1', split), file('k2', split)];
  const line = (headword) => ({ headword, value: '八' });
  const moved = onTheirCards([a, own, split, 'e'.repeat(16)].map(line), checked, rows);
  assert.deepEqual(moved.map((l) => l.headword), [a, a, split, 'e'.repeat(16)]);
});

test('communityEquivalents: a row takes its card headword’s lines; a line no card holds is an orphan', () => {
  const [row] = groupEntries([{ key: KEY, entry: accentEntry() }]);
  const card = { ...row, headword: 'bbbbbbbbbbbbbbbb' };
  const lines = [
    { lang: 'zh', headword: 'bbbbbbbbbbbbbbbb', value: '八', source: 'itaigi.tw' },
    { lang: 'zh', headword: 'bbbbbbbbbbbbbbbb', value: '捌', source: 'octocat' },
    { lang: 'en', headword: 'bbbbbbbbbbbbbbbb', value: 'eight', source: 'octocat' },
    { lang: 'zh', headword: 'cccccccccccccccc', value: '九', source: 'octocat' },
  ];
  const { byKey, orphans } = communityEquivalents([card], lines);
  assert.deepEqual(byKey.get(KEY), { zh: ['八', '捌'], en: ['eight'], ja: [] });
  assert.deepEqual(orphans.map((o) => o.value), ['九']);
  // the CSV keeps the entry's own headword column but the card's equivalents
  assert.match(toCsv([row], byKey), new RegExp(`,octocat,${KEY},"八\n捌",eight,,\r\n$`));
});

test('validatePullRequest (submission): an origin goes on any reading’s headword, only added, credited to its author', (t) => {
  const { root, write, commit, git, base } = makeRepo(t);
  git(['checkout', '-q', '-b', 'submit/583231/x']);
  const known = 'aaaaaaaaaaaaaaaa';
  const line = (headword, word, source = 'octocat') => JSON.stringify({ headword, lang: 'ja', word, source });
  write('etymologies/aa.jsonl', `${line(known, '切手')}\n`);
  const added = commit(OCTOCAT, 'add');
  const headwords = new Set([known]);
  assert.deepEqual(validatePullRequest(root, base, added, 'submission', { headwords }), { errors: [], commits: 1 });
  assert.deepEqual(validatePullRequest(root, base, added, 'outside', { headwords }).errors, ['etymologies/aa.jsonl: etymologies change only through the maintainers and the submission form']);

  write('etymologies/aa.jsonl', `${line(known, '郵便', 'mallory')}\n`);
  write('etymologies/ff.jsonl', `${line('ffffffffffffffff', '切手')}\n`);
  const foreign = commit(OCTOCAT, 'foreign');
  assert.deepEqual(validatePullRequest(root, added, foreign, 'submission', { headwords }).errors, [
    `etymologies/ff.jsonl line ${line('ffffffffffffffff', '切手')} is not on the headword of any reading`,
    `${foreign}: etymologies/aa.jsonl must keep its other lines, in order, in a submission`,
    `${foreign}: etymologies/aa.jsonl line ${line(known, '郵便', 'mallory')} must name commit author octocat as its source`,
  ]);
});

test('cardEtymologies + withEtymologies: official, then community; a kana loanword is its own; official.json round-trips them', () => {
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((x) => x.repeat(16));
  const official = (tags) => ({ sources: [{ source: 'kautian', id: '49' }], accents: [], tags });
  const row = (headword, hanji, tags = []) => ({ key: headword, headword, hanji, tl: 'a', official: official(tags), attestations: [] });
  const rows = [row(a, '切手'), row(b, 'おもちゃ', ['外來語']), row(c, 'の', []), row(d, 'バター', ['外來語'])];
  const cards = cardEtymologies(
    rows,
    [{ headword: a, origins: [{ lang: 'ja', word: '' }, { lang: 'pt', word: '' }] }],
    [{ headword: a, lang: 'ja', word: '切手', source: 'octocat' }, { headword: d, lang: 'en', word: 'butter', source: 'octocat' }],
  );
  assert.deepEqual(Object.fromEntries(cards), { [a]: [['pt', ''], ['ja', '切手']], [b]: [['ja', 'おもちゃ']], [d]: [['ja', 'バター'], ['en', 'butter']] });
  const [placed] = withEtymologies(rows, cards);
  const packed = packOfficialRow({ ...placed, poj: '', tps: '' });
  assert.deepEqual(unpackOfficialRow(packed).etymology, [['pt', ''], ['ja', '切手']]);
  assert.ok(!('equivalents' in unpackOfficialRow(packed)));
  assert.ok(!('etymology' in unpackOfficialRow(packOfficialRow({ ...rows[2], poj: '', tps: '' }))));
  assert.match(toCsv(groupEntries([{ key: KEY, entry: accentEntry() }]), new Map(), new Map([[KEY, [['ja', '切手'], ['en', 'x']]]])), /,"ja: 切手\nen: x"\r\n$/);
});

test('cardRelations: each word as the reading its page is named by, once; a word with no card left out', async () => {
  const [fast, quick] = await Promise.all(['1', '2'].map((id) => officialHeadword('kautian', id)));
  const row = (key, headword, hanji, tl, main) => ({ key, headword, hanji, tl, official: { sources: [], accents: [], tags: [], ...(main && { main }) }, attestations: [] });
  const rows = [row('k1', fast, '緊', 'kín', true), row('k2', quick, '快', 'khuì', false), row('k3', quick, '快', 'khuài', true)];
  const relations = await cardRelations(rows, [{ headword: fast, id: '1', synonyms: ['2', '3'], antonyms: ['3'] }]);
  assert.deepEqual(Object.fromEntries(relations), { [fast]: { synonyms: [['快', 'khuài', 'k3']] } });
});

test('cardEquivalents + withEquivalents: official first, each value once, on the card\'s first row only; official.json round-trips them', () => {
  const [a, b] = ['a'.repeat(16), 'b'.repeat(16)];
  const cards = cardEquivalents(
    [{ headword: a, source: 'kautian', id: '49', values: ['醫院'] }],
    [
      { lang: 'zh', headword: a, value: '病院', source: 'itaigi.tw' },
      { lang: 'zh', headword: a, value: '醫院', source: 'octocat' },
      { lang: 'en', headword: a, value: 'hospital', source: 'octocat' },
      { lang: 'zh', headword: b, value: '八', source: 'itaigi.tw' },
    ],
  );
  assert.deepEqual(Object.fromEntries(cards), { [a]: { zh: ['醫院', '病院'], en: ['hospital'] }, [b]: { zh: ['八'] } });
  const official = { sources: [{ source: 'kautian', id: '49' }], accents: [], tags: [] };
  const rows = withEquivalents(
    [
      { key: 'c'.repeat(16), hanji: '病院', tl: 'pēnn-īnn', headword: a, official, attestations: [] },
      { key: 'd'.repeat(16), hanji: '病院', tl: 'pīnn-īnn', headword: a, official, attestations: [] },
      { key: 'e'.repeat(16), hanji: '九', tl: 'káu', headword: 'e'.repeat(16), official, attestations: [] },
    ],
    cards,
  );
  assert.deepEqual(rows.map((row) => row.equivalents), [{ zh: ['醫院', '病院'], en: ['hospital'] }, undefined, undefined]);
  // trace: tail = [others [], tags '', variant '', audio '', main '', zh "醫院\n病院", en "hospital", ja ''] → cut after en
  const packed = packOfficialRow({ ...rows[0], poj: '', tps: '' });
  assert.deepEqual(packed.slice(8), [[], '', '', '', '', '醫院\n病院', 'hospital']);
  assert.deepEqual(unpackOfficialRow(packed), { ...rows[0], poj: '', tps: '' });
  assert.ok(!('equivalents' in unpackOfficialRow(packOfficialRow({ ...rows[1], poj: '', tps: '' }))));
});

test('CSV neutralizes formula-like cells', () => {
  const rows = groupEntries([{ key: KEY, entry: { ...accentEntry(), note: '=HYPERLINK("x")' } }]);
  assert.match(toCsv(rows), new RegExp(`,"'=HYPERLINK\\(""x""\\)",octocat,${KEY},,,,\r\n$`));
});

test('groupEntries: community words first, then case- and tone-free Tâi-lô, punctuation last', async () => {
  const itaigi = (hanji, tl) => ({ ...accentEntry(), hanji, tl, contributor: 'taigikeyboard', contributor_id: 241070258, source: 'itaigi', credits: ['阿明'] });
  const entries = [itaigi('食', 'tsia̍h'), itaigi('遮', 'Tsia'), itaigi('87分', '--hannh'), itaigi('阿', 'a'), { ...accentEntry(), hanji: '鹹', tl: 'kiâm' }];
  const checked = await Promise.all(entries.map(async (entry) => ({ entry, key: await entryKey(entry.hanji, entry.tl) })));
  // trace: kiâm is the only community word; then folded a, tsia (Tsia), tsiah (tsia̍h); "--hannh" folds to "-hannh", no letter first
  assert.deepEqual(groupEntries(checked).map((row) => row.hanji), ['鹹', '阿', '遮', '食', '87分']);
});

test('romanize: POJ only where it differs from tl, TPS per "/" variant', () => {
  // trace: converter output for each reading, run 2026-11-21
  assert.deepEqual(romanize('siān-neh'), { poj: '', tps: 'ㄒㄧㄢ˫ ㄋㆤㆷ' });
  assert.deepEqual(romanize('tiám-lu-îng-bōo'), { poj: 'tiám-lu-êng-bō͘', tps: 'ㄉㄧㆰˋ ㄌㄨ ㄧㄥˊ ㆠㆦ˫' });
  assert.deepEqual(romanize('tshenn-hue/tshinn-hue'), { poj: 'chheⁿ-hoe/chhiⁿ-hoe', tps: 'ㄘㆥ ㄏㄨㆤ / ㄑㆪ ㄏㄨㆤ' });
  // trace: "thong,bān" gets a space so bān converts; "koo-chiáu" leaves "chiau2" unconverted → no tps;
  // "ti-kut / tu-kut" POJ equals the trimmed variants → no poj
  assert.deepEqual(romanize('it lí thong,bān lí thiat'), { poj: '', tps: 'ㄧㆵ ㄌㄧˋ ㄊㆲ，ㆠㄢ˫ ㄌㄧˋ ㄊㄧㄚㆵ' });
  assert.equal(romanize('koo-chiáu').tps, '');
  assert.equal(romanize('ti-kut / tu-kut').poj, '');
  // an iTaigi row with Hanji in its Tâi-lô field has no reading to convert
  assert.deepEqual(romanize('雞公仔'), { poj: '', tps: '' });
});

// The project account holds iTaigi's words and 實齋's 腔口差 list, each crediting its names.
test('entries/taigikeyboard: every entry comes from iTaigi or 實齋 ê list and credits names', async () => {
  const dir = new URL('../entries/taigikeyboard/', import.meta.url);
  const files = await readdir(dir);
  assert.ok(files.length > 17000, `${files.length} files`);
  for (const file of files) {
    const entry = JSON.parse(await readFile(new URL(file, dir), 'utf8'));
    assert.ok(entry.contributor_id === 241070258 && ['itaigi', 'khpoo'].includes(entry.source) && entry.credits.length > 0, file);
  }
});

// A search.json row: community (GitHub login) or iTaigi (names), with its tags.
const communityRow = (hanji, tl, attestations) => ({ hanji, tl, attestations: attestations.map((a) => ({ source: '', credits: [], editors: [], ...a })) });
const itaigiRow = (hanji, tl, tags, names) => ({
  hanji, tl, attestations: [{ tags, accents: [], contributor: 'taigikeyboard', contributor_id: 241070258, editors: [], source: 'itaigi', credits: names }],
});

// a community attestation for the homepage tests: octocat's, tagged 食食, on `submitted`
const attest = (submitted, extra = {}) => ({ tags: ['食食'], accents: [], contributor: 'octocat', contributor_id: 583231, submitted, ...extra });

test('home buildHome: newest community words first, one row per headword', () => {
  const rows = [
    { key: 'k1', ...itaigiRow('米粉', 'bí-hún', ['食食'], ['阿明']) },
    { key: 'k4', ...communityRow('鹹粿', 'kiâm-kué', [attest('2026-11-20')]) },
    { key: 'k5', ...communityRow('', 'kué-á', [attest('2026-11-28', { contributor: 'hubot', contributor_id: 480938, credits: ['阿雲'] })]) },
    // an imported list stays out, under the project's account or a contributor's own
    { key: 'k6', ...communityRow('書', 'sir', [attest('2026-12-03', { contributor: 'taigikeyboard', contributor_id: 241070258, source: 'khpoo', credits: ['實齋'] })]) },
    { key: 'k7', ...communityRow('行政區', 'hîng-tsìng-khu', [attest('2026-12-03', { contributor_id: 8628439, source: 'luke871016' })]) },
    // the same contributor's own words, and another's on the import day, still count
    { key: 'k8', ...communityRow('鵝卵石', 'gô-nn̄g-tsio̍h', [attest('2026-11-27', { contributor_id: 8628439 })]) },
    { key: 'k9', ...communityRow('粿', 'kué', [attest('2026-12-03')]), audio: 'kautian' },
    // another reading of 鹹粿's headword, newer: one row for both, its reading first
    { key: 'k6', headword: 'k4', ...communityRow('鹹粿', 'kiâm-ké', [attest('2026-11-22')]) },
  ];
  // trace: iTaigi, k6 and k7 (imported lists) left out; k8 (the list's account, own word) and k9
  // (another account, import day) kept; newest first; a credited name gets the grey picture (id null); k4 + k6 share
  // headword k4 → one row, newest (k6, 11-22) first
  assert.deepEqual(buildHome(rows, []).recent, [
    { hanji: '粿', readings: [{ tl: 'kué', audio: 'kautian' }], name: 'octocat', id: 583231, submitted: '2026-12-03', page: 'word/kue-k9' },
    { hanji: '', readings: [{ tl: 'kué-á' }], name: '阿雲', id: null, submitted: '2026-11-28', page: 'word/kue-a-k5' },
    { hanji: '鵝卵石', readings: [{ tl: 'gô-nn̄g-tsio̍h' }], name: 'octocat', id: 8628439, submitted: '2026-11-27', page: 'word/go-nng-tsioh-k8' },
    { hanji: '鹹粿', readings: [{ tl: 'kiâm-ké' }, { tl: 'kiâm-kué' }], name: 'octocat', id: 583231, submitted: '2026-11-22', page: 'word/kiam-kue-k4' },
  ]);
  // the newest reading has no Hanji, an older one does → the row shows the Hanji
  const noHanji = [{ key: 'n1', ...communityRow('粿', 'kué', [attest('2026-11-20')]) }, { key: 'n2', headword: 'n1', ...communityRow('', 'ké', [attest('2026-11-25')]) }];
  assert.deepEqual(buildHome(noHanji, []).recent.map((word) => [word.hanji, word.readings.map((reading) => reading.tl)]), [['粿', ['ké', 'kué']]]);
  // more than HOME_RECENT, all on one day: capped, and the same whatever order the rows come in
  const many = Array.from({ length: HOME_RECENT + 3 }, (_, i) => ({ key: `c${i}`, ...communityRow('粿', `kué${String(i).padStart(3, '0')}`, [attest('2026-11-10')]) }));
  const recent = buildHome(many, []).recent;
  assert.equal(recent.length, HOME_RECENT);
  assert.deepEqual(buildHome([...many].reverse(), []).recent, recent);
  // trace: same day → by Tâi-lô, kué000 … kué099 (three digits, so string order is number order)
  assert.deepEqual(recent.map((word) => word.readings[0].tl), Array.from({ length: HOME_RECENT }, (_, i) => `kué${String(i).padStart(3, '0')}`));
});

test('home buildHome: a day\'s words by when they were added, an edited one keeping its place', (t) => {
  const { root, git } = makeRepo(t);
  const file = (key) => join(root, 'entries', 'octocat', `${key}.json`);
  const text = (tl) => serializeEntry({ ...accentEntry(), tl });
  mkdirSync(dirname(file('a')), { recursive: true });
  const commit = (time) => {
    git(['add', '-A']);
    git(['commit', '-q', '-m', 'entry', `--date=@${time} +0000`]);
  };
  writeFileSync(file('k1'), text('kué'));
  commit(1000);
  writeFileSync(file('k2'), text('ké'));
  commit(2000);
  // an edit of the first word's Tâi-lô that adds examples too: its file is renamed, under half of it kept
  rmSync(file('k1'));
  const examples = ['一', '二', '三', '四'].map((n) => ({ hanji: `我${n}擺食粿攏會想著阿媽`, tl: `guá ${n} pái tsia̍h kér lóng ē siūnn-tio̍h a-má`, zh: '' }));
  writeFileSync(file('k3'), serializeEntry({ ...accentEntry(), tl: 'kér', examples }));
  commit(3000);
  const added = addedTimes(root);
  assert.equal(added.get('octocat/k3'), 1000);
  assert.equal(added.get('octocat/k2'), 2000);
  const rows = [['k3', 'a'], ['k2', 'b'], ['new', 'c']].map(([key, tl]) => ({ key, ...communityRow('', tl, [attest('2026-12-28')]) }));
  // the day still comes first: an older day's word stays under them
  rows.push({ key: 'k2-old', ...communityRow('', 'd', [attest('2026-12-27')]) });
  // trace: 'new' not committed → newest; k2 2000; k3 1000 (from k1)
  assert.deepEqual(buildHome(rows, [], added).recent.map((word) => word.readings[0].tl), ['c', 'b', 'a', 'd']);
  // the time shown is Taiwan's (UTC+8), and only one on the word's own date
  const at = (iso) => new Map([['octocat/k2', Date.parse(iso) / 1000]]);
  const timeOf = (iso) => buildHome([rows[1]], [], at(iso)).recent[0].time;
  assert.deepEqual(['2026-12-27T16:05:00Z', '2026-12-28T16:05:00Z'].map(timeOf), ['00:05', undefined]);
});

test('accent-review: candidates, decisions and the join plan', () => {
  const official = (key, hanji, tl, headword) => ({ key, hanji, tl, headword, official: { sources: [], accents: [], tags: [] }, attestations: [] });
  const rows = [
    // 紅麴: an official reading and an iTaigi reading on their own headword → a candidate
    official('o1', '紅麴', 'âng-khak', 'H1'),
    { key: 'i1', ...itaigiRow('紅麴', 'âng-kiok', ['食食'], ['阿明']) },
    // 鵝卵石: already one headword → not a candidate
    { key: 'c1', ...communityRow('鵝卵石', 'gô-nn̄g-tsio̍h', [attest('2026-11-27')]) },
    { key: 'c2', headword: 'c1', ...communityRow('鵝卵石', 'giâ-nn̄g-tsio̍h', [attest('2026-11-27')]) },
    // 被: two official headwords only → never joined, not a candidate
    official('o2', '被', 'phē', 'H2'),
    official('o3', '被', 'pī', 'H3'),
    // 上媠: two iTaigi readings → a candidate
    { key: 'i2', ...itaigiRow('上媠', 'siāng-suí', [], ['阿明']) },
    { key: 'i3', ...itaigiRow('上媠', 'siōng-suí', [], ['阿珠']) },
  ];
  assert.deepEqual(findCandidates(rows).map((group) => group.hanji), ['上媠', '紅麴']);
  // trace: the official headword is listed first
  assert.equal(candidateLine(findCandidates(rows)[1]), '紅麴 ‖ 官 âng-khak[官] ‖ âng-kiok (iTaigi)');
  const decisions = parseDecisions('date\thanji\tverdict\treadings\tnote\n2026-12-02\t紅麴\tjoin\tâng-khak / âng-kiok\t漳泉\n');
  assert.deepEqual(findCandidates(rows, decisions).map((group) => group.hanji), ['上媠']);
  assert.throws(() => parseDecisions('header\n2026-12-02\t紅麴\tmerge\tâng-khak\t\n'), /unknown verdict "merge"/);
  assert.throws(() => parseDecisions('header\n2026-12-02\t紅麴\tjoin\n'), /:2: needs date, hanji, verdict and readings/);
  assert.equal(parseDecisions('header\r\n2026-12-02\t紅麴\tjoin\tâng-khak\t漳泉\r\n')[0].note, '漳泉');
  // trace: the official reading's headword H1 wins; only the iTaigi file moves
  assert.deepEqual(planJoin(rows, decisions[0]), { hanji: '紅麴', target: 'H1', files: ['entries/taigikeyboard/i1.json'], equivalentMoves: [{ from: 'i1', to: 'H1' }] });
  // trace: no official reading, no dates → the first listed reading's headword; the other file moves
  assert.deepEqual(planJoin(rows, { hanji: '上媠', readings: ['siōng-suí', 'siāng-suí'] }), { hanji: '上媠', target: 'i3', files: ['entries/taigikeyboard/i2.json'], equivalentMoves: [{ from: 'i2', to: 'i3' }] });
  assert.throws(() => planJoin(rows, { hanji: '被', readings: ['phē', 'pī'] }), /two official headwords/);
  assert.throws(() => planJoin(rows, { hanji: '紅麴', readings: ['âng-kiak'] }), /not a reading/);
});

test('accent-review: the earliest reading leads, every file of a moving reading moves, nothing is left behind', (context) => {
  const rows = [
    // 鹹粿: kiâm-ké (11-25) and kiâm-kué (11-20, two givers) → kiâm-kué's headword, kiâm-ké's file moves
    { key: 'c1', ...communityRow('鹹粿', 'kiâm-ké', [attest('2026-11-25')]) },
    { key: 'c2', ...communityRow('鹹粿', 'kiâm-kué', [attest('2026-11-20'), attest('2026-11-26', { contributor: 'hubot', contributor_id: 480938 })]) },
    // 粿: kué-á (c3) and ké-á share c3's headword with another Hanji's reading (c5) → moving them would leave c5
    { key: 'c3', ...communityRow('粿', 'kué-á', [attest('2026-11-29')]) },
    { key: 'c4', ...communityRow('粿', 'ké-á', [attest('2026-11-20')]) },
    { key: 'c5', headword: 'c3', ...communityRow('粿仔', 'kué-á', [attest('2026-11-29')]) },
  ];
  // trace: kiâm-kué earliest (11-20) → target c2; kiâm-ké (c1, octocat) moves
  assert.deepEqual(planJoin(rows, { hanji: '鹹粿', readings: ['kiâm-ké', 'kiâm-kué'] }), { hanji: '鹹粿', target: 'c2', files: ['entries/octocat/c1.json'], equivalentMoves: [{ from: 'c1', to: 'c2' }] });
  // listed the other way round: the earliest reading (kiâm-kué) still leads
  assert.deepEqual(planJoin(rows, { hanji: '鹹粿', readings: ['kiâm-kué', 'kiâm-ké'] }).target, 'c2');
  // trace: ké-á earliest → target c4; kué-á moves off c3, which still holds 粿仔 kué-á → refused
  assert.throws(() => planJoin(rows, { hanji: '粿', readings: ['kué-á', 'ké-á'] }), /leaves 粿仔 kué-á behind on c3/);
  // a contributor's own file could move → flagged for the maintainer
  assert.match(candidateLine(findCandidates(rows).find((group) => group.hanji === '鹹粿')), /^\[社群\] 鹹粿 ‖ /);
  // writeJoin: only the headword changes, in canonical form; a file already on the target is left alone
  const base = mkdtempSync(join(tmpdir(), 'accent-review-'));
  context.after(() => rmSync(base, { recursive: true, force: true }));
  const entry = { hanji: '鹹粿', tl: 'kiâm-ké', headword: 'c1', accents: [], tags: [], place: '', examples: [], note: '', provenance: '', contributor: 'octocat', contributor_id: 583231, submitted: '2026-11-25', editors: [] };
  mkdirSync(join(base, 'entries', 'octocat'), { recursive: true });
  writeFileSync(join(base, 'entries', 'octocat', 'c1.json'), serializeEntry(entry));
  assert.deepEqual(writeJoin({ target: 'c2', files: ['entries/octocat/c1.json'] }, base), ['entries/octocat/c1.json']);
  assert.equal(readFileSync(join(base, 'entries', 'octocat', 'c1.json'), 'utf8'), serializeEntry({ ...entry, headword: 'c2' }));
  assert.deepEqual(writeJoin({ target: 'c2', files: ['entries/octocat/c1.json'] }, base), []);
});

test('home buildHome: the 隨機一个詞 pool, every reading with its accents', () => {
  // an official.json row (unpacked) of headword `headword`: no attestations, no contributor's tag
  const officialRow = (key, hanji, tl, headword, accents, extra = {}) => ({ key, hanji, tl, headword, official: { sources: [{ source: 'kautian', id: '1' }], accents, tags: ['人體'], ...extra }, attestations: [] });
  const rows = [
    // an attested official reading: the official accents, then the contributor's
    { key: 'k1', ...communityRow('身軀', 'sin-khu', [attest('2026-11-20', { tags: ['人體'], accents: ['三峽偏泉腔'] })]), official: { sources: [{ source: 'kautian', id: '1' }], accents: ['金門偏泉腔'], tags: [] } },
    { key: 'k2', ...communityRow('鹹粿', 'kiâm-kué', [attest('2026-11-21')]) }, // no accents anywhere
    { key: 'x1', ...communityRow('港口', 'káng-kháu', [attest('2026-11-22', { tags: [], accents: ['臺北偏泉腔'] })]) }, // no site tag
    { key: 'x2', ...communityRow('lam-á-khóng車', 'lam-á-khóng-tshia', [attest('2026-11-22', { accents: ['臺北偏泉腔'] })]) }, // not all Hanji
    { key: 'x3', ...communityRow('做惡做毒騎馬碌硞', 'tsò-ok-tsò-to̍k', [attest('2026-11-22', { accents: ['臺北偏泉腔'] })]) }, // longer than TODAY_LONGEST
    { key: 'x4', ...communityRow('走相逐', 'tsáu-sio-jiok', [attest('2026-11-22', { accents: ['臺北偏泉腔'] })]) },
    // more accents in all than the card holds
    { key: 'x5', ...communityRow('搝', 'khiú', [attest('2026-11-22', { accents: Array.from({ length: TODAY_MOST_ACCENTS + 1 }, (_, i) => `腔${i}`) })]) },
    // every tag of every reading, a group beside its own child once, at most TODAY_MOST_TAGS shown
    { key: 'k3', ...communityRow('葵扇', 'khuê-sìnn', [attest('2026-11-22', { tags: ['家私', '工具', '工業', '建築'], accents: ['臺北偏泉腔'] })]) },
  ];
  const official = [
    // 教典's 主音讀 leads; a reading no one attested still lists its accents
    { ...officialRow('o1', '身軀', 'sing-khu', 'k1', ['鹿港偏泉腔', '臺南混合腔'], { main: true }), audio: 'tts' },
    officialRow('o2', '身軀', 'hun-su', 'k1', ['宜蘭偏漳腔']),
    // more readings than the card holds
    ...Array.from({ length: TODAY_MOST_READINGS }, (_, i) => officialRow(`o${4 + i}`, '走相逐', `tsáu-sio-${'lip'.repeat(i + 1)}`, 'x4', ['鹿港偏泉腔'])),
    // official only: no contributor's tag, so not in the pool
    officialRow('o9', '頭殼', 'thâu-khak', 'o9', ['臺北偏泉腔']),
  ];
  const { today } = buildHome(rows, official);
  const fan = today.find((word) => word.hanji === '葵扇');
  assert.equal(fan.tags.length, TODAY_MOST_TAGS);
  assert.ok(!(fan.tags.includes('家私') && fan.tags.includes('工具')));
  assert.deepEqual(today.filter((word) => word !== fan), [
    {
      hanji: '身軀',
      page: 'word/sin-khu-k1',
      readings: [
        { tl: 'sing-khu', audio: 'tts', accents: ['鹿港偏泉腔', '臺南混合腔'] },
        { tl: 'sin-khu', accents: ['金門偏泉腔', '三峽偏泉腔'] },
        { tl: 'hun-su', accents: ['宜蘭偏漳腔'] },
      ],
      tags: ['人體'],
    },
  ]);
  // without official.json, only what search.json holds (走相逐's one reading then fits the card)
  assert.ok(buildHome(rows, []).today.some((word) => word.hanji === '走相逐'));
  assert.deepEqual(buildHome(rows, []).today.find((word) => word.hanji === '身軀').readings, [{ tl: 'sin-khu', accents: ['金門偏泉腔', '三峽偏泉腔'] }]);
});

test('import-batch parses quoted CSV cells, CRLF and a BOM', () => {
  const rows = parseCsv('﻿hanji,tl\r\n"a, ""b""",x\r\n\r\n"two\nlines",y\n');
  assert.deepEqual(rows, [['hanji', 'tl'], ['a, "b"', 'x'], ['two\nlines', 'y']]);
});

test('import-batch turns the template CSV into entries credited to the contributor', async () => {
  const identity = { contributor: 'octocat', contributor_id: 583231, submitted: '2026-11-27', editors: [], source: '', credits: [] };
  const text = await readFile(new URL('../site/batch-template.csv', import.meta.url), 'utf8');
  const { entries, errors } = await rowsToEntries(parseCsv(text), identity);
  assert.deepEqual(errors, []);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].entry.tl, 'kóng--tsi̍t-siann');
  assert.deepEqual(entries[0].entry.tags, ['動作']);
  assert.equal(entries[0].entry.examples[0].tl, 'khui-tshia khah sè-lī--leh, kàu-uī ài kóng--tsi̍t-siann.');
  assert.equal(entries[0].entry.contributor_id, 583231);
});

test('import-batch reports every bad row by line and splits lists on ;', async () => {
  const identity = { contributor: 'octocat', contributor_id: 583231, submitted: '2026-11-27', editors: [], source: '', credits: [] };
  const csv = 'tl,accents,tags\nsiann,臺南混合腔；高雄混合腔,a;b\n,,\nsiann,,\nkhi,火星腔,\n';
  const { entries, errors } = await rowsToEntries(parseCsv(csv), identity);
  assert.deepEqual(entries[0].entry.accents, ['臺南混合腔', '高雄混合腔']);
  assert.deepEqual(entries[0].entry.tags, ['a', 'b']);
  assert.deepEqual(errors, ['line 3: same word as line 2', 'line 4: accents: unknown choice "火星腔"']);
  const header = await rowsToEntries(parseCsv('word,tl\nx,y\n'), identity);
  assert.match(header.errors[0], /unknown column word/);
});

test('import-batch finds the CSV attached or pasted in the issue body', () => {
  const attached = '### CSV\n\n[w.csv](https://github.com/user-attachments/files/123/w.csv)\n\n### 授權 Licence\n\n- [X] ok';
  assert.deepEqual(csvSource(attached), { url: 'https://github.com/user-attachments/files/123/w.csv' });
  assert.deepEqual(csvSource('### CSV\n\n```csv\ntl\nsiann\n```\n\n### 授權 Licence\n'), { text: 'tl\nsiann' });
  assert.equal(csvSource('### CSV\n\n_No response_\n'), null);
});

test('withOfficial: an official reading lends a row its spelling and headword, or stands alone last', () => {
  const community = groupEntries([{ key: KEY, entry: { ...accentEntry(), tl: 'Pueh' } }]);
  const official = (key, tl) => ({ key, hanji: '八', tl, headword: 'f'.repeat(16), sources: [{ source: 'kautian', id: '49' }], accents: ['鹿港偏泉腔'], tags: ['形容'] });
  const rows = withOfficial(community, [official('a'.repeat(16), 'a'), official(KEY, 'pueh')]);
  assert.deepEqual(rows.map((r) => [r.key, r.tl, r.headword, r.attestations.length]), [[KEY, 'pueh', 'f'.repeat(16), 1], ['a'.repeat(16), 'a', 'f'.repeat(16), 0]]);
  assert.deepEqual(rows[0].official, { sources: [{ source: 'kautian', id: '49' }], accents: ['鹿港偏泉腔'], tags: ['形容'] });
  // the community rows stay as they were: dictionary.csv is built from them, spelled as contributed;
  // the merged row keeps that spelling for 修改
  assert.equal(community[0].tl, 'Pueh');
  assert.deepEqual(rows[0].spelled, { hanji: '八', tl: 'Pueh' });
  assert.ok(!('official' in community[0]));
  // official.json's packed row round-trips to a row the site reads like search.json's
  const packed = packOfficialRow({ ...rows[1], poj: '', tps: 'ㄚ' });
  assert.deepEqual(packed, ['a'.repeat(16), '八', 'a', 'f'.repeat(16), 'kautian:49', '鹿港偏泉腔', '', 'ㄚ', [], '形容']);
  assert.deepEqual(unpackOfficialRow(packed), { ...rows[1], poj: '', tps: 'ㄚ' });
});

test('withOfficial: a 俗唸作 reading keeps its variant through official.json, with or without tags', () => {
  const reading = { key: 'a'.repeat(16), hanji: '危險', tl: 'uî-hiám', headword: 'f'.repeat(16), sources: [{ source: 'kautian', id: '2253' }], accents: [], tags: [], variant: '俗唸作' };
  for (const tags of [[], ['形容']]) {
    const [row] = withOfficial([], [{ ...reading, tags }]);
    assert.equal(row.official.variant, '俗唸作');
    const packed = packOfficialRow({ ...row, poj: '', tps: '' });
    // trace: tail = [others [], tags, variant] → nothing cut, variant last
    assert.deepEqual(packed.slice(8), [[], tags.join(' '), '俗唸作']);
    assert.deepEqual(unpackOfficialRow(packed), { ...row, poj: '', tps: '' });
  }
});

test('withOfficial: a 詞目\'s main reading stays marked through official.json, after audio', () => {
  const reading = { key: 'a'.repeat(16), hanji: '雞', tl: 'ke', headword: 'f'.repeat(16), sources: [{ source: 'kautian', id: '12657' }], accents: [], tags: [], main: true };
  const [row] = withOfficial([], [reading]);
  assert.equal(row.official.main, true);
  const packed = packOfficialRow({ ...row, poj: '', tps: '' });
  // trace: tail = [others [], tags '', variant '', audio '', main '1'] → all five kept, main last
  assert.deepEqual(packed.slice(8), [[], '', '', '', '1']);
  assert.deepEqual(unpackOfficialRow(packed), { ...row, poj: '', tps: '' });
});

test('withOtherHeadwords: another word’s accents carry its headword through official.json', async () => {
  const reading = { key: 'a'.repeat(16), hanji: '毛', tl: 'moo', headword: 'f'.repeat(16), sources: [{ source: 'kautian', id: '14664' }], accents: [], tags: [], otherAccents: [{ source: 'kautian', id: '811', accents: ['宜蘭偏漳腔', '臺南混合腔'] }] };
  const [withHeadword] = await withOtherHeadwords([reading]);
  const other = { headword: await officialHeadword('kautian', '811'), source: 'kautian', id: '811', accents: ['宜蘭偏漳腔', '臺南混合腔'] };
  assert.deepEqual(withHeadword.otherAccents, [other]);
  const [row] = withOfficial([], [withHeadword]);
  assert.deepEqual(row.official.otherAccents, [other]);
  const packed = packOfficialRow({ ...row, poj: '', tps: '' });
  assert.deepEqual(packed.at(-1), [[other.headword, 'kautian:811', '宜蘭偏漳腔 臺南混合腔']]);
  assert.deepEqual(unpackOfficialRow(packed), { ...row, poj: '', tps: '' });
});

test('planFolds: a card whose readings fold into two cards keeps its equivalents, listed as stranded', async (context) => {
  const base = mkdtempSync(join(tmpdir(), 'fold-'));
  context.after(() => rmSync(base, { recursive: true, force: true }));
  mkdirSync(join(base, 'entries', 'taigikeyboard'), { recursive: true });
  const rows = [];
  const add = async (hanji, tl, headword) => {
    const entry = {
      hanji, tl, headword, accents: [], tags: [], place: '', examples: [], note: '', provenance: '',
      contributor: 'taigikeyboard', contributor_id: 241070258, submitted: '2026-11-28', editors: [], source: 'itaigi', credits: ['阿明'],
    };
    const key = await entryKey(hanji, tl);
    writeFileSync(join(base, `entries/taigikeyboard/${key}.json`), serializeEntry(entry));
    rows.push({ key, hanji, tl, headword, attestations: [entry] });
  };
  // 番's card gggg… holds huan-a and huān-a; each folds into another card's reading
  await add('番', 'huan-a', 'gggggggggggggggg'.replaceAll('g', '1'));
  await add('番', 'huān-a', 'gggggggggggggggg'.replaceAll('g', '1'));
  await add('番', 'huan', '2222222222222222');
  await add('番', 'huān', '3333333333333333');
  const plan = await planFolds(rows, [{ hanji: '番', wrong: 'huan-a', right: 'huan' }, { hanji: '番', wrong: 'huān-a', right: 'huān' }], { ledger: 'x.tsv' }, base);
  assert.deepEqual(plan.vanishing, ['番 1111111111111111']);
  assert.deepEqual(plan.equivalentMoves, []);
  assert.deepEqual(plan.stranded, ['番 1111111111111111']);
});

test('typo-fix: pending groups, the fold plan, its refusals and a rerun', async (context) => {
  const base = mkdtempSync(join(tmpdir(), 'typo-fix-'));
  context.after(() => rmSync(base, { recursive: true, force: true }));
  mkdirSync(join(base, 'entries', 'taigikeyboard'), { recursive: true });
  const itaigiFile = (hanji, tl, headword, tags, names, submitted, extra = {}) => ({
    hanji, tl, headword, accents: [], tags, place: '', examples: [], note: '', provenance: '',
    contributor: 'taigikeyboard', contributor_id: 241070258, submitted, editors: [], source: 'itaigi', credits: names, ...extra,
  });
  const files = new Map();
  const rows = [];
  const add = async (entry) => {
    const key = await entryKey(entry.hanji, entry.tl);
    const path = `entries/taigikeyboard/${key}.json`;
    files.set(`${entry.hanji} ${entry.tl}`, path);
    writeFileSync(join(base, path), serializeEntry(entry));
    rows.push({ key, hanji: entry.hanji, tl: entry.tl, headword: entry.headword, attestations: [entry] });
  };
  const official = async (hanji, tl, headword) => rows.push({ key: await entryKey(hanji, tl), hanji, tl, headword, official: { sources: [], accents: [], tags: [] }, attestations: [] });
  // 一百: tsi̍t-pà (its own card) folds into tsi̍t-pah's file
  await add(itaigiFile('一百', 'tsi̍t-pà', 'aaaaaaaaaaaaaaaa', ['數量'], ['阿明'], '2026-11-28'));
  await add(itaigiFile('一百', 'tsi̍t-pah', 'bbbbbbbbbbbbbbbb', ['數量', '時間'], ['阿珠'], '2026-11-27'));
  // 卉: Hùi and Húi both become hūi, a reading no file holds yet
  await add(itaigiFile('卉', 'Hùi', 'cccccccccccccccc', ['植物'], ['阿明'], '2026-11-28'));
  await add(itaigiFile('卉', 'Húi', 'dddddddddddddddd', ['自然'], ['阿珠'], '2026-11-26'));
  // 兜: tāu, untagged, under an official reading → a bare duplicate, deleted only
  await add(itaigiFile('兜', 'tāu', 'eeeeeeeeeeeeeeee', [], ['阿明'], '2026-11-28'));
  await official('兜', 'tau', 'ffffffffffffffff');
  // 甘: a note on the wrong file; 來: the wrong reading is official; 粿: only a contributor has the right one
  await add(itaigiFile('甘', 'kâm', '1111111111111111', [], ['阿明'], '2026-11-28', { note: '甜' }));
  await official('來', 'lâi', '2222222222222222');
  await add(itaigiFile('粿', 'kè', '3333333333333333', [], ['阿明'], '2026-11-28'));
  rows.push({ key: await entryKey('粿', 'ké'), hanji: '粿', tl: 'ké', headword: '4444444444444444', attestations: [{ ...accentEntry(), source: '', credits: [] }] });

  const fixes = parseFixes('date\thanji\twrong\tright\tnote\n2026-12-02\t一百\ttsi̍t-pà\ttsi̍t-pah\t台日\n2026-12-02\t卉\tHùi\thūi\t\n2026-12-02\t卉\tHúi\thūi\t\n2026-12-02\t兜\ttāu\ttau\t\n');
  assert.throws(() => parseFixes('header\n2026-12-02\t一百\ttsi̍t-pà\n'), /:2: needs date, hanji, wrong and right/);
  const decisions = parseDecisions(
    'h\n2026-12-02\t一百\ttypo\ttsi̍t-pà / tsi̍t-pah\t\n2026-12-02\t卉\ttypo\tHùi / Húi\t\n2026-12-02\t兜\ttypo\ttau / tāu\t\n' +
      '2026-12-02\t粿\ttypo\tkè / ké\t\n2026-12-02\t甘\ttypo\tkâm / kam\t\n2026-12-02\t來\ttypo\tlâi / lāi\t\n' +
      '2026-12-02\t甘\tunsure\tkâm / kam\tsecond look\n2026-12-02\t來\tapart\tlâ / lā\tother readings\n',
  );
  // trace: 一百 卉 兜 have fix lines; 甘's typo line is overridden by a later line sharing kâm;
  // 來's later apart line shares no reading → 粿 and 來 wait
  assert.deepEqual(pendingTypos(decisions, fixes).map((d) => d.hanji), ['粿', '來']);
  const rowsByKey = new Map(rows.map((row) => [row.key, row]));
  assert.equal(await typoLine(rowsByKey, { hanji: '兜', readings: ['tau', 'tāu', 'tàu'] }), '兜 ‖ tau[官] / tāu (iTaigi) / tàu{無}');

  const plan = await planFixes(rows, fixes, decisions, base);
  const hui = `entries/taigikeyboard/${await entryKey('卉', 'hūi')}.json`;
  // trace: 一百 → tsi̍t-pah's file, tags and names unioned, earliest date 11-27, its own headword;
  // 卉 → a new hūi file from Hùi (first line), Húi folded in (earliest 11-26); 兜 tāu bare → no file
  assert.deepEqual(plan.writes.map((w) => w.path), [files.get('一百 tsi̍t-pah'), hui]);
  assert.deepEqual(JSON.parse(plan.writes[0].text), itaigiFile('一百', 'tsi̍t-pah', 'bbbbbbbbbbbbbbbb', ['數量', '時間'], ['阿珠', '阿明'], '2026-11-27'));
  assert.deepEqual(JSON.parse(plan.writes[1].text), itaigiFile('卉', 'hūi', 'cccccccccccccccc', ['植物', '自然'], ['阿明', '阿珠'], '2026-11-26'));
  assert.deepEqual(plan.deletes, [files.get('一百 tsi̍t-pà'), files.get('卉 Hùi'), files.get('卉 Húi'), files.get('兜 tāu')]);
  // trace: tsi̍t-pà's card aaaa… and tāu's eeee… lose their only reading; Húi's dddd… too; cccc… lives on in hūi
  assert.deepEqual(plan.vanishing, ['一百 aaaaaaaaaaaaaaaa', '卉 dddddddddddddddd', '兜 eeeeeeeeeeeeeeee']);
  // each emptied card's equivalents go where its readings went (tau's official card is ffff…)
  assert.deepEqual(plan.equivalentMoves, [{ from: 'aaaaaaaaaaaaaaaa', to: 'bbbbbbbbbbbbbbbb' }, { from: 'dddddddddddddddd', to: 'cccccccccccccccc' }, { from: 'eeeeeeeeeeeeeeee', to: 'ffffffffffffffff' }]);
  assert.deepEqual(plan.stranded, []);
  assert.deepEqual(plan.steps, [
    '一百 tsi̍t-pà → tsi̍t-pah: folds into the existing file',
    '卉 Hùi → hūi: new reading',
    '卉 Húi → hūi: folds into the existing file',
    '兜 tāu → tau: new file under the official reading',
    '兜 tāu → tau: no tags, a bare duplicate of the official reading; not written',
  ]);

  const refuse = (line) => planFixes(rows, parseFixes(`h\n2026-12-02\t${line}\t\n`), decisions, base);
  await assert.rejects(refuse('甘\tkâm\tkam'), /carries note; fix it by hand/);
  await assert.rejects(refuse('來\tlâi\tlāi'), /wrong reading is official/);
  await assert.rejects(refuse('粿\tkè\tké'), /only a contributor's file holds the right reading/);
  await assert.rejects(refuse('卉\tHùi\thùi'), /share one key/);
  await assert.rejects(planFixes(rows, parseFixes('h\n2026-12-02\t卉\tHùi\tHúi\t\n2026-12-02\t卉\tHúi\thūi\t\n'), decisions, base), /another line's wrong one/);
  await assert.rejects(planFixes(rows, parseFixes('h\n2026-12-02\t卉\tHùi\thūi\t\n2026-12-02\t卉\tHùi\thui\t\n'), decisions, base), /wrong reading of two lines/);
  // a misspelt wrong reading (not in 一百's typo line) is refused, not taken as already applied
  await assert.rejects(refuse('一百\ttsi̍t-pá\ttsi̍t-pah'), /in no typo line of 一百/);
  await assert.rejects(refuse('粿\tké\tkè'), /contributor's own file holds the wrong reading/);

  // writeFixes, then the same lines against the stale rows: every line is already applied
  // tsi̍t-pà's card aaaa… has a 華語; it follows the reading onto bbbb… (its shard emptied, bb's written)
  mkdirSync(join(base, 'equivalents', 'zh'), { recursive: true });
  writeFileSync(join(base, 'equivalents/zh/aa.jsonl'), '{"headword":"aaaaaaaaaaaaaaaa","value":"一百","source":"itaigi.tw"}\n');
  assert.deepEqual(writeFixes(plan, base), { written: 2, deleted: 4, equivalents: 2 });
  assert.equal(existsSync(join(base, 'equivalents/zh/aa.jsonl')), false);
  assert.equal(readFileSync(join(base, 'equivalents/zh/bb.jsonl'), 'utf8'), '{"headword":"bbbbbbbbbbbbbbbb","value":"一百","source":"itaigi.tw"}\n');
  assert.equal(readFileSync(join(base, hui), 'utf8'), plan.writes[1].text);
  const again = await planFixes(rows, fixes, decisions, base);
  assert.deepEqual([again.writes, again.deletes], [[], []]);
  assert.ok(again.steps.length === 4 && again.steps.every((step) => step.endsWith(': already applied')));
});

test('audio-kautian gives each recorded 詞目\'s first reading one file per sound, lowest 詞目id first', async () => {
  const header = ['詞目id', '詞目類型', '漢字', '羅馬字', '分類', '羅馬字音檔檔名'];
  const sheet = [
    header,
    ['10', '主詞目', '食', 'Tsia̍h【白】', '', '10(1)'],
    ['9', '主詞目', '食', 'tsia̍h', '', '9(1)'], // same sound: 9 < 10 as numbers, not as strings
    ['2', '主詞目', '舅', 'kū/kīr', '', '2(1)'], // only the first reading is recorded
    ['3', '主詞目', '雨衣', 'hōo-i', '', '3(1)'],
    ['4', '主詞目', '予伊', 'hōo i', '', '4(1)'], // a space is not a hyphen: its own sound
    ['5', '主詞目', '□', '', '', '5(1)'], // no Tâi-lô
    ['6', '主詞目', '頭', 'thâu', '', ''], // no recording
    ['1234', '主詞目', '看', 'khuànn.', '', '1234(1)'], // trailing period dropped
  ];
  // trace: markers dropped, lowercased → 10's sound "tsia̍h" equals 9's, so 9 gives it
  const sounds = [['tsia̍h', '9'], ['kū', '2'], ['hōo-i', '3'], ['hōo i', '4'], ['khuànn', '1234']];
  const expected = await Promise.all(sounds.map(async ([tl, id]) => ({ audioKey: await audioKey(tl), tl, source: 'kautian', id })));
  assert.deepEqual(await kautianRows(sheet), expected);

  await assert.rejects(kautianRows([header.slice(0, 5), ...sheet.slice(1)]), /export layout changed/);
  await assert.rejects(kautianRows([header, ['7', '主詞目', '狗', 'káu', '', '8(1)']]), /names another 詞目/);
});

test('the audio manifest keeps synthesized rows only where no recording gives the sound', async () => {
  assert.equal(await audioKey('Khuànn  .'), await audioKey('khuànn'));
  const row = (tl, key, source, id) => ({ audioKey: key, tl, source, id });
  const kautian = [row('kū', 'bbbbbbbbbbbbbbbb', 'kautian', '2'), row('tsia̍h', 'aaaaaaaaaaaaaaaa', 'kautian', '9')];
  const existing = [
    row('kū', 'bbbbbbbbbbbbbbbb', 'tts', 'model-1'), // 教典 now records it: dropped
    row('thâu', 'ffffffffffffffff', 'tts', 'model-1'), // kept
    row('x', '0000000000000000', 'kautian', '7'), // an old 教典 row: replaced by the fresh set
  ];
  const merged = mergeManifest(existing, 'kautian', kautian);
  assert.deepEqual(merged, [kautian[1], kautian[0], existing[1]]);
  // a 台語新詞 recording replaces a synthesis but not a 教典 recording
  const pts = [row('thâu', 'ffffffffffffffff', 'taigitv', '5-1'), row('kū', 'bbbbbbbbbbbbbbbb', 'taigitv', '6-1')];
  assert.deepEqual(mergeManifest(merged, 'taigitv', pts), [kautian[1], kautian[0], pts[0]]);
  // a fresh 台語新詞 set drops its own earlier rows, and the synthesis is not brought back
  assert.deepEqual(mergeManifest(mergeManifest(merged, 'taigitv', pts), 'taigitv', []), [kautian[1], kautian[0]]);
  assert.deepEqual(parseManifest(serializeManifest(merged)), merged);
  assert.throws(() => parseManifest('key\ttl\n'), /header/);
});

test('台語新詞 and 工藝詞庫 recordings: one per reading with a file, recorded sounds stay', () => {
  const words = [{ id: 7, title: '盜本壘', pn: ['tō-pún-luí ', 'tō pún-luí', 'kué/ké-á'], voices: ['https://a/7.wav', null, 'https://a/7-3.wav'] }];
  assert.deepEqual(taigitvRecordings(words), [{ source: 'taigitv', id: '7-1', tl: 'tō-pún-luí', url: 'https://a/7.wav' }]);
  assert.throws(() => taigitvRecordings([{ id: 8, pn: ['a'] }]), /no voices/);
  const entry = (id, hanji, tl) => ({ entriesBaseId: id, chineseCharacters: '', taiwaneseCharacters: hanji, romanizationSystem: tl, childTypeName: '品名', mainTypeName: '漆藝', audioPath: `/NTCRI_TaigiWebSite/files/Audio/${id}.mp3` });
  // a cell of synonyms (；) or "/" alternatives shares one file: left out
  assert.deepEqual(kunggeRecordings([entry('A1', '漆碗', 'tshat-uánn'), entry('A2', '熏吹；熏斗', 'hun-tshue；hun-táu'), entry('A3', '鉋', 'khau/pâu')]), [
    { source: 'kungge', id: 'A1', tl: 'tshat-uánn', url: 'https://kanggesu.ntcri.gov.tw/NTCRI_TaigiWebSite/files/Audio/A1.mp3' },
  ]);
  const row = (key, source) => ({ audioKey: key, source });
  const existing = [row('k1', 'kautian'), row('t1', 'tts'), row('p0', 'taigitv')];
  // 教典's sound stays; a synthesis is replaced; 工藝詞庫 yields a sound 台語新詞 gives, in the manifest or not
  assert.deepEqual(addable(existing, { taigitv: [row('k1', 'taigitv'), row('t1', 'taigitv'), row('p1', 'taigitv')], kungge: [row('p1', 'kungge'), row('p0', 'kungge'), row('t2', 'kungge')] }), {
    taigitv: [row('t1', 'taigitv'), row('p1', 'taigitv')],
    kungge: [row('t2', 'kungge')],
  });
});

test('audit: tone placement, alignment and 教典 evidence', () => {
  // trace: the mark goes on a, else the first o of oo, else the last e of ere, else e/o, else the
  // second vowel of iu/ui, else i/u, else the n of ng, else m
  assert.equal(placeTone('tsúi'), 'tsuí');
  assert.equal(placeTone('lîu'), 'liû');
  assert.equal(placeTone('tshaì'), 'tshài');
  assert.equal(placeTone('sòo'), 'sòo');
  assert.equal(placeTone('sère'), 'serè');
  assert.equal(placeTone('ìri'), 'irì');
  assert.equal(placeTone('n̄ng'), 'nn̄g');
  assert.equal(placeTone('hm̀'), 'hm̀');
  assert.equal(placeTone('tsui'), null);
  assert.deepEqual(syllablesOf('Kóng --ah, hó-sè!'), ['kóng', 'ah', 'hó', 'sè']);
  assert.deepEqual(align('N極', 'N-ki̍k'), [['N', 'n'], ['極', 'ki̍k']]);
  assert.equal(align('出來', 'tshuaih'), null);

  const sheets = {
    羅馬字清單: [['羅馬字', '來源'], ['tsuí', '詞目'], ['1940', '例句'], ['ぁ', '名']],
    漢字羅馬字對應: [['漢字', '羅馬字', '來源'], ['夷', 'î', '詞目'], ['--一', '--tsi̍t', '例句'], ['a̍t', 'a̍t', '詞目'], ['1940', '1940', '例句']],
  };
  const { syllables, pairs } = kautianEvidence(sheets, [{ hanji: '來', tl: 'lâi' }, { hanji: '雷', tl: 'luî' }, { hanji: '雷', tl: 'lûi' }]);
  // trace: 羅馬字清單 keeps syllables only; 漢字羅馬字對應 gives 夷 î, 一 tsi̍t (-- dropped) and the
  // Hanji-less a̍t; the official lines 來 lâi, 雷 luî and lûi
  assert.deepEqual([...syllables].sort(), ['a̍t', 'lâi', 'luî', 'lûi', 'tsi̍t', 'tsuí', 'î'].sort());
  assert.deepEqual(Object.fromEntries([...pairs].map(([unit, set]) => [unit, [...set]])), { 夷: ['î'], 一: ['tsi̍t'], 來: ['lâi'], 雷: ['luî', 'lûi'] });
  assert.throws(() => kautianEvidence({ ...sheets, 羅馬字清單: [['拼音', '來源']] }, []), /羅馬字清單 columns are 拼音/);
});

test('audit: spelling findings, ledgers and the auto plan', async (context) => {
  const base = mkdtempSync(join(tmpdir(), 'audit-'));
  context.after(() => rmSync(base, { recursive: true, force: true }));
  mkdirSync(join(base, 'entries', 'taigikeyboard'), { recursive: true });
  const itaigi = (hanji, tl, extra = {}) => ({
    hanji, tl, headword: 'aaaaaaaaaaaaaaaa', accents: [], tags: [], place: '', examples: [], note: '', provenance: '',
    contributor: 'taigikeyboard', contributor_id: 241070258, submitted: '2026-11-28', editors: [], source: 'itaigi', credits: ['阿明'], ...extra,
  });
  const rows = [];
  const add = async (entry, onDisk = true) => {
    const key = await entryKey(entry.hanji, entry.tl);
    if (onDisk) writeFileSync(join(base, `entries/${entry.contributor}/${key}.json`), serializeEntry(entry));
    rows.push({ key, hanji: entry.hanji, tl: entry.tl, headword: entry.headword, attestations: [entry] });
  };
  await add(itaigi('水素', 'tsúi-sòo'));
  await add(itaigi('卉', 'Hùi'));
  await add({ ...accentEntry(), hanji: '媠', tl: 'súi' }, false);
  await add(itaigi('響雷', 'hiáng- luî'));
  await add(itaigi('一百', 'tsi̍t-pà'));
  await add(itaigi('夷', 'ì'));
  await add(itaigi('出來', 'tshuaih'));
  await add(itaigi('林濁水', 'Lîm Tso̍k-súi', { note: '人名' }));
  rows.push({ key: await entryKey('來', 'lâi'), hanji: '來', tl: 'lâi', headword: 'ffffffffffffffff', official: { sources: [], accents: [], tags: [] }, attestations: [] });
  const evidence = {
    syllables: new Set(['tsuí', 'sòo', 'huì', 'suí', 'hiáng', 'luî', 'tsi̍t', 'ì', 'î', 'lîm', 'tso̍k', 'lâi']),
    pairs: new Map([['夷', new Set(['î'])], ['一', new Set(['tsi̍t'])], ['雷', new Set(['luî'])]]),
  };
  const findings = spellingFindings(rows, evidence);
  // trace: syllable issues first (一百 pà, 出來 tshuaih + 2 units / 1 syllable), then tone (媠: a
  // contributor's own), pair (夷 ì, 官方 î), space; 水素, 卉 and 林濁水 are auto candidates (each
  // written syllable misplaced, its fix in the set); 來 is official
  assert.deepEqual(
    findings.map(({ row, auto, issues }) => [row.hanji, auto, issues.map((i) => `${i.kind}: ${i.detail}`)]),
    [
      ['一百', null, ['syllable: pà']],
      ['出來', null, ['syllable: tshuaih', 'count: 2 字 / 1 音節']],
      ['媠', null, ['tone: súi→suí']],
      ['夷', null, ['pair: 夷 ì（官方 î）']],
      ['響雷', null, ['space: → hiáng-luî']],
      ['水素', 'tsuí-sòo', []],
      ['卉', 'Huì', []],
      ['林濁水', 'Lîm Tso̍k-suí', []],
    ],
  );
  const of = (list, hanji) => list.find((f) => f.row.hanji === hanji);
  assert.equal(findingLine(of(findings, '媠'), 4), '#4 媠 súi (octocat) ‖ tone: súi→suí');
  assert.equal(findingLine(of(findings, '一百'), 1, '語料 0'), '#1 一百 tsi̍t-pà (iTaigi) ‖ syllable: pà ‖ 語料 0');

  // a reading judged before (kept, or a fix line's wrong reading) is not listed again
  const fixes = parseAuditFixes('h\n2026-12-02\tspelling\t一百\ttsi̍t-pà\ttsi̍t-pah\t台日\n');
  const kept = parseKept('h\n2026-12-02\tspelling\t夷\tì\t人名\n');
  assert.throws(() => parseAuditFixes('h\n2026-12-02\tspelling\t一百\ttsi̍t-pà\n'), /fixes.tsv:2: needs date, check, wrong, right/);
  assert.deepEqual(parseKept('h\n2026-12-02\tspelling\t\tkhām-phû-lián\t外來語\n')[0].hanji, '');
  assert.deepEqual(kept, [{ date: '2026-12-02', check: 'spelling', hanji: '夷', tl: 'ì', note: '人名' }]);
  const again = spellingFindings(rows, evidence, await judgedKeys(fixes, kept));
  assert.deepEqual(again.map((f) => f.row.hanji), ['出來', '媠', '響雷', '水素', '卉', '林濁水']);

  // trace: 卉 Hùi is named by an accent-review decision and 林濁水 carries a note, so the fold
  // refuses both and they turn into review lines; 水素 becomes a new reading
  const reviewed = new Set([await entryKey('卉', 'Hùi')]);
  const auto = await planAuto(rows, findings, '2026-12-02', reviewed, base);
  assert.deepEqual(auto.lines, [{ date: '2026-12-02', check: 'spelling-auto', hanji: '水素', wrong: 'tsúi-sòo', right: 'tsuí-sòo', note: '' }]);
  assert.deepEqual(auto.refused.map((r) => [r.fold.hanji, r.why.replace(/^.*: /, '')]), [['卉', 'an accent-review decision names this spelling'], ['林濁水', 'entries/taigikeyboard/' + (await entryKey('林濁水', 'Lîm Tso̍k-súi')) + '.json carries note; fix it by hand']]);
  assert.deepEqual(auto.steps, ['水素 tsúi-sòo → tsuí-sòo: new reading']);
  assert.deepEqual(auto.writes.map((w) => JSON.parse(w.text).tl), ['tsuí-sòo']);
  const reviewNow = withRefused(findings, auto.refused).filter((f) => f.issues.length > 0);
  assert.deepEqual(reviewNow.slice(-2).map((f) => [f.row.hanji, f.issues[0].kind]), [['卉', 'tone'], ['林濁水', 'tone']]);
  assert.match(of(reviewNow, '林濁水').issues[0].detail, /^→ Lîm Tso̍k-suí（自動修正被拒：.*carries note/);

  // skipRefused: a contributor's file and a second line on one wrong reading are refused and listed,
  // the other lines still planned; without it the first refusal stops the plan
  const lines = [...fixes, { hanji: '媠', wrong: 'súi', right: 'suí' }, { hanji: '一百', wrong: 'tsi̍t-pà', right: 'tsi̍t-pah' }];
  const batch = await planFolds(rows, lines, { ledger: 'x.tsv', skipRefused: true }, base);
  assert.deepEqual(batch.steps, ['一百 tsi̍t-pà → tsi̍t-pah: new reading']);
  assert.deepEqual(batch.refused.map((r) => [r.fold.hanji, r.why.replace(/^.*: /, '')]), [['媠', "a contributor's own file holds the wrong reading; leave it to them"], ['一百', 'the wrong reading of two lines']]);
  assert.equal(batch.refused[0].fold, lines[1]);
  await assert.rejects(planFolds(rows, lines, { ledger: 'x.tsv' }, base), /x.tsv: 一百 tsi̍t-pà is the wrong reading of two lines/);
});

test('withAudio marks the rows whose spoken form the manifest holds, through official.json too', async () => {
  const manifest = serializeManifest([{ audioKey: await audioKey('tsia̍h'), tl: 'tsia̍h', source: 'kautian', id: '9' }]);
  const official = { sources: [{ source: 'kautian', id: '9' }], accents: [], tags: [] };
  const rows = [
    { key: 'a'.repeat(16), hanji: '食', tl: 'Tsia̍h', headword: 'f'.repeat(16), official, attestations: [] }, // case folds
    { key: 'b'.repeat(16), hanji: '食', tl: 'tsia̍h-á', headword: 'f'.repeat(16), attestations: [] },
  ];
  const [recorded, silent] = withAudio(rows, manifest);
  assert.equal(recorded.audio, 'kautian');
  assert.ok(!('audio' in silent));
  // trace: tail = [others [], tags '', variant '', 'kautian'] → all four kept, audio last
  const packed = packOfficialRow(recorded);
  assert.deepEqual(packed.slice(8), [[], '', '', 'kautian']);
  assert.deepEqual(unpackOfficialRow(packed), { ...recorded, poj: '', tps: '' });
});

test('withAudio carries a synthesized source and refuses one AUDIO_SOURCES does not list', async () => {
  const row = { key: 'a'.repeat(16), hanji: '食', tl: 'tsia̍h', headword: 'a'.repeat(16), attestations: [] };
  const manifest = (source) => serializeManifest([{ audioKey: 'f'.repeat(16), tl: 'tsia̍h', source, id: 'omnivoice-taigi-suisiann' }]);
  assert.equal(withAudio([row], manifest('tts'))[0].audio, 'tts');
  assert.throws(() => withAudio([row], manifest('robot')), /tsia̍h has source "robot", not in AUDIO_SOURCES/);
});

test('audio-tts lists each sayable spoken form no manifest row or 教典 recording holds, once', async () => {
  const manifest = [{ audioKey: 'a'.repeat(16), tl: 'tsia̍h', source: 'kautian', id: '9' }];
  const tls = ['Tsia̍h', 'tsia̍h-á', 'Tsia̍h-á.', 'kū', 'kué/ké-á', 'kué／ké', '雞', 'gû-仔', 'tsi̍t 1 ê', 'thâu (頭)', 'khí-', 'hōo i'];
  // trace: Tsia̍h → manifest; tsia̍h-á twice (case, period) → once; kū → 教典 sound; slashes, Hanji
  // (alone or mixed), digits, a note, a cut-off word → unsayable; hōo i stays
  const pending = await pendingSounds(tls, manifest, ['kū']);
  assert.deepEqual(pending, [
    { audioKey: await audioKey('tsia̍h-á'), tl: 'tsia̍h-á' },
    { audioKey: await audioKey('hōo i'), tl: 'hōo i' },
  ]);
});

test('the model says plain Tâi-lô; tone 6 and 9 marks, ir/er finals and POJ letters are held back', () => {
  for (const tl of ['tsia̍h-á', 'Bûn-tshn̂g', 'hāng-lōo-kóng', "hit-má, sī 'bô'?"]) assert.equal(modelCanSay(tl), true, tl);
  for (const tl of ['ǎm', 'a̋', 'bér--á', 'àm-gír', 'pe̍h-ōe-jī o͘', 'saⁿ', 'uî-sing-sòo d']) assert.equal(modelCanSay(tl), false, tl);
});

test('withSynthesized adds a synthesized row only for a sound the manifest does not hold', () => {
  const manifest = [{ audioKey: 'a'.repeat(16), tl: 'tsia̍h', source: 'kautian', id: '9' }];
  const tts = (tl, key) => ({ audioKey: key, tl, source: 'tts', id: 'model-1' });
  assert.deepEqual(withSynthesized(manifest, [tts('tsia̍h', 'a'.repeat(16)), tts('thâu', 'f'.repeat(16))]), [manifest[0], tts('thâu', 'f'.repeat(16))]);
});

test('a community recording: 教典 and the other recordings come first, it replaces a synthesis or an earlier take', async () => {
  const row = (tl, source, id) => ({ tl, source, id });
  const keyed = async (r) => ({ audioKey: await audioKey(r.tl), ...r });
  const manifest = await Promise.all([row('tsia̍h', 'kautian', '9'), row('thâu', 'tts', 'model-1'), row('kū', 'community', 'a#1')].map(keyed));
  const readings = new Set(['tsia̍h', 'thâu', 'kū', 'kué']);
  const known = { readings, higher: manifest };
  // trace: 教典 rank 0 < community rank 3 → refused; tts rank 4 → replaced
  await assert.rejects(communityRecordingRow(known, { tl: 'Tsia̍h.', by: 'someone', issue: '5' }), /kautian recording, which comes first/);
  // a 台語新詞 file staged but not listed comes first too
  const stagedPts = { readings, higher: [...manifest, await keyed(row('kué', 'taigitv'))] };
  await assert.rejects(communityRecordingRow(stagedPts, { tl: 'kué', by: 'someone', issue: '5' }), /taigitv recording/);
  await assert.rejects(communityRecordingRow(known, { tl: 'kue2', by: 'someone', issue: '5' }), /no word reads "kue2"/);
  const thau = await communityRecordingRow(known, { tl: 'thâu', by: 'someone', issue: '5' });
  assert.deepEqual(thau, await keyed(row('thâu', 'community', 'someone#5')));
  const added = withCommunityRecording(manifest, thau);
  assert.deepEqual(new Set(added.map((r) => `${r.tl} ${r.source}`)), new Set(['tsia̍h kautian', 'thâu community', 'kū community']));
  // a new take of kū replaces the earlier one
  const retake = await communityRecordingRow({ readings, higher: added }, { tl: 'kū', by: 'other', issue: '6' });
  assert.deepEqual(withCommunityRecording(added, retake).filter((r) => r.tl === 'kū'), [retake]);
  // a later synthesis never takes a recorded sound back
  assert.deepEqual(withSynthesized(added, [{ ...thau, source: 'tts', id: 'model-1' }]), added);
  await assert.rejects(communityRecordingRow(known, { tl: ' ', by: 'someone', issue: '5' }), /--tl is empty/);
  await assert.rejects(communityRecordingRow(known, { tl: 'thâu', by: 'not a login', issue: '5' }), /not a GitHub login/);
  await assert.rejects(communityRecordingRow(known, { tl: 'thâu', by: 'someone', issue: '#5' }), /not an issue number/);
});
