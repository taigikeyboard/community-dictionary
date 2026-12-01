import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { entryKey, NOREPLY_RE, serializeEntry } from '../lib/entry.js';
import { checkTree } from '../scripts/check-tree.js';
import { groupEntries, searchRow, toCsv, withOfficial, withOtherHeadwords } from '../scripts/compile.js';
import { officialHeadword, packOfficialRow, unpackOfficialRow } from '../lib/official.js';
import { csvSource, parseCsv, rowsToEntries } from '../scripts/import-batch.js';
import { romanize } from '../scripts/romanize.js';
import { buildHome, COMMUNITY_EVERY, DAILY, DAILY_LONGEST } from '../scripts/home.js';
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

test('validatePullRequest (submission): iTaigi names stay with the entry', async (t) => {
  const { root, write, commit, git, base } = makeRepo(t);
  git(['checkout', '-q', '-b', 'submit/999/x']);
  const path = `entries/octocat/${KEY}.json`;
  write(path, serializeEntry({ ...accentEntry(), itaigi_contributors: ['Liz Lin'], editors: [{ login: 'mallory', id: 999 }] }));
  const rename = commit(MALLORY, 'add a name');
  git(['reset', '-q', '--hard', base]);
  write('entries/mallory/e5a555f359c2404d.json', serializeEntry({
    ...accentEntry(), hanji: '做khang-khuè', tl: 'tsò-khang-khuè', contributor: 'mallory', contributor_id: 999, itaigi_contributors: ['Liz Lin'],
  }));
  const added = commit(MALLORY, 'new with names');
  const errorsOf = (head) => validatePullRequest(root, base, head, 'submission').errors;
  assert.deepEqual(errorsOf(rename), [ownerOnly(rename, path, 583231)]);
  assert.deepEqual(errorsOf(added), [`${added}: entries/mallory/e5a555f359c2404d.json is a new entry, so it has no iTaigi contributors`]);
});

test('validatePullRequest (submission): only the contributor changes the display name', async (t) => {
  const { root, write, commit, git, base } = makeRepo(t);
  git(['checkout', '-q', '-b', 'submit/999/x']);
  const path = `entries/octocat/${KEY}.json`;
  write(path, serializeEntry({ ...accentEntry(), display_name: '冒名', editors: [{ login: 'mallory', id: 999 }] }));
  const foreign = commit(MALLORY, 'rename someone else');
  git(['reset', '-q', '--hard', base]);
  write(path, serializeEntry({ ...accentEntry(), display_name: '阿明' }));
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
    '.github/workflows/evil.yml: a submission may only change entries/',
    `${outside}: .github/workflows/evil.yml belongs to contributor unknown, not commit author 583231`,
    `${bot}: author someone@example.com is not a GitHub noreply address <id>+<login>@users.noreply.github.com`,
    `${merge}: a submission may not contain merge commits`,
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
    'key,hanji,tl,accents,tags,place,meaning,examples,note,contributors,headword\r\n' +
      `${KEY},八,pueh,三峽偏泉腔; 鹿港偏泉腔,食食; 𨑨迌,,,,"a, ""b""\n鹿港講 pueh。",mallory; octocat,${KEY}\r\n`,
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
  assert.match(toCsv([row]), /,mallory; octocat,aaaaaaaaaaaaaaaa\r\n$/);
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
  assert.ok(validatePullRequest(root, base, head, 'submission').errors.includes('official/0a.jsonl: a submission may only change entries/'));
});

test('validatePullRequest (outside): entries/ is off limits, other files are not', async (t) => {
  const { write, commit, git, root, base } = makeRepo(t);
  git(['checkout', '-q', '-b', 'fix-typo']);
  write('README.md', 'y\n');
  write(`entries/octocat/${KEY}.json`, serializeEntry({ ...accentEntry(), note: 'x' }));
  const head = commit(MALLORY, 'edit');
  assert.deepEqual(validatePullRequest(root, base, head, 'outside').errors, [
    `entries/octocat/${KEY}.json: entries can only be changed through the submission form`,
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

test('CSV neutralizes formula-like cells', () => {
  const rows = groupEntries([{ key: KEY, entry: { ...accentEntry(), note: '=HYPERLINK("x")' } }]);
  assert.match(toCsv(rows), new RegExp(`,"'=HYPERLINK\\(""x""\\)",octocat,${KEY}\r\n$`));
});

test('groupEntries: community words first, then case- and tone-free Tâi-lô, punctuation last', async () => {
  const itaigi = (hanji, tl) => ({ ...accentEntry(), hanji, tl, contributor: 'taigikeyboard', contributor_id: 241070258, itaigi_contributors: ['阿明'] });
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

test('entries/taigikeyboard: every iTaigi entry credits its iTaigi contributors', async () => {
  const dir = new URL('../entries/taigikeyboard/', import.meta.url);
  const files = await readdir(dir);
  assert.ok(files.length > 17000, `${files.length} files`);
  for (const file of files) {
    const entry = JSON.parse(await readFile(new URL(file, dir), 'utf8'));
    assert.ok(entry.contributor_id === 241070258 && entry.itaigi_contributors.length > 0, file);
  }
});

// A search.json row: community (GitHub login) or iTaigi (names), with its tags.
const communityRow = (hanji, tl, attestations) => ({ hanji, tl, attestations: attestations.map((a) => ({ itaigi_contributors: [], editors: [], ...a })) });
const itaigiRow = (hanji, tl, tags, names) => ({
  hanji, tl, attestations: [{ tags, contributor: 'taigikeyboard', contributor_id: 241070258, editors: [], itaigi_contributors: names }],
});

// a community attestation for the homepage tests: octocat's, tagged 食食, on `submitted`
const attest = (submitted, extra = {}) => ({ tags: ['食食'], meaning: '', contributor: 'octocat', contributor_id: 583231, display_name: '', submitted, ...extra });

test('home buildHome: newest community words first, one card per attestation', () => {
  const rows = [
    { key: 'k1', ...itaigiRow('米粉', 'bí-hún', ['食食'], ['阿明']) },
    { key: 'k4', ...communityRow('鹹粿', 'kiâm-kué', [attest('2026-11-20', { meaning: '鹹 ê 粿' })]) },
    { key: 'k5', ...communityRow('', 'kué-á', [attest('2026-11-28', { contributor: 'hubot', contributor_id: 480938, display_name: '阿雲' })]) },
  ];
  // trace: iTaigi left out; newest first; a display name gets the grey picture (id null)
  assert.deepEqual(buildHome(rows).recent, [
    { hanji: '', tl: 'kué-á', meaning: '', name: '阿雲', id: null, submitted: '2026-11-28' },
    { hanji: '鹹粿', tl: 'kiâm-kué', meaning: '鹹 ê 粿', name: 'octocat', id: 583231, submitted: '2026-11-20' },
  ]);
  // more than HOME_RECENT, all on one day: capped, and the same whatever order the rows come in
  const many = Array.from({ length: HOME_RECENT + 3 }, (_, i) => ({ key: `c${i}`, ...communityRow('粿', `kué${String(i).padStart(2, '0')}`, [attest('2026-11-10')]) }));
  const recent = buildHome(many).recent;
  assert.equal(recent.length, HOME_RECENT);
  assert.deepEqual(buildHome([...many].reverse()).recent, recent);
  // trace: same day → by Tâi-lô, kué00 … kué10
  assert.deepEqual(recent.map((word) => word.tl), Array.from({ length: HOME_RECENT }, (_, i) => `kué${String(i).padStart(2, '0')}`));
});

test('home buildHome: the word-of-the-day pool', () => {
  const itaigi = Array.from({ length: DAILY + 20 }, (_, i) => ({ key: `i${i}`, ...itaigiRow(`米${'粉'.repeat(1 + (i % 3))}`, `bí-hún${i}`, ['食食'], ['阿明']) }));
  const community = [
    { key: 'k1', ...communityRow('鹹粿', 'kiâm-kué', [attest('2026-11-20', { meaning: '鹹 ê 粿' })]) },
    // the same spelling with another reading: one word of the day per spelling
    { key: 'k2', ...communityRow('鹹粿', 'kiâm-ké', [attest('2026-11-20', { meaning: '鹹 ê 粿' })]) },
  ];
  const refused = [
    { key: 'x1', ...itaigiRow('一', 'it', [], ['匿名']) }, // no site tag
    { key: 'x2', ...itaigiRow('lam-á-khóng車', 'lam-á-khóng-tshia', ['交通'], ['阿明']) }, // not all Hanji
    { key: 'x3', ...itaigiRow('做惡做毒騎馬碌硞', 'tsò-ok-tsò-to̍k', ['俗語'], ['阿明']) }, // longer than DAILY_LONGEST
  ];
  const rows = [...itaigi, ...community, ...refused];
  const daily = buildHome(rows).daily;
  assert.equal(daily.length, DAILY);
  assert.ok(daily.every((word) => /^\p{Script=Han}+$/u.test(word.hanji) && [...word.hanji].length <= DAILY_LONGEST && word.tags.length > 0));
  // trace: one community spelling (鹹粿) on days 0, 7, 14, …; never on the other days
  daily.forEach((word, day) => assert.equal(word.hanji === '鹹粿', day % COMMUNITY_EVERY === 0, `day ${day}`));
  assert.equal(daily[0].meaning, '鹹 ê 粿');
  assert.deepEqual(buildHome([...rows].reverse()).daily, daily);
  // a new community word changes only the community days
  const more = buildHome([...rows, { key: 'k3', ...communityRow('粿', 'kué', [attest('2026-12-01', { meaning: '粿', contributor: 'hubot', contributor_id: 480938 })]) }]).daily;
  daily.forEach((word, day) => day % COMMUNITY_EVERY !== 0 && assert.deepEqual(more[day], word));
});

test('import-batch parses quoted CSV cells, CRLF and a BOM', () => {
  const rows = parseCsv('﻿hanji,tl\r\n"a, ""b""",x\r\n\r\n"two\nlines",y\n');
  assert.deepEqual(rows, [['hanji', 'tl'], ['a, "b"', 'x'], ['two\nlines', 'y']]);
});

test('import-batch turns the template CSV into entries credited to the contributor', async () => {
  const identity = { contributor: 'octocat', contributor_id: 583231, display_name: '', submitted: '2026-11-27', editors: [], itaigi_contributors: [] };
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
  const identity = { contributor: 'octocat', contributor_id: 583231, display_name: '', submitted: '2026-11-27', editors: [], itaigi_contributors: [] };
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
