import '../scripts/static-dom.js';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { applyCorrections, checkCorrectionFile, correctionPath, emptyCorrection, mergeExamples, prepareExampleChange, respelledReadings, serializeCorrection } from '../lib/corrections.js';
import { entryKey, serializeEntry } from '../lib/entry.js';
import { withOfficial } from '../scripts/compile.js';
import { applyEdits } from '../scripts/reference.js';
import { readCorrectionEdits } from '../scripts/edits.js';
import { pullRequestMode, validatePullRequest } from '../scripts/validate.js';
import { unpackCard } from '../site/data.js';
import { bylineOf, headwordOf, joinTarget, officialSources, rowAccents, wordRoute, wordsByContributor } from '../site/logic.js';
import { accentEntry, KEY } from './fixtures.js';

// Edits of official readings (roadmap § Editing official readings): the correction file, what it does to
// the imported data and the site's files, the pull request checks and the edit history.

const HEADWORD = 'aaaaaaaaaaaaaaaa';
const OTHER = 'bbbbbbbbbbbbbbbb';
const EDITOR = { login: 'octocat', id: 583231 };
const reading = async (hanji, tl, headword = HEADWORD, rest = {}) => ({ key: await entryKey(hanji, tl), hanji, tl, headword, sources: [{ source: 'kautian', id: '49' }], accents: ['鹿港偏泉腔'], tags: [], ...rest });
const example = (hanji, tl) => ({ hanji, tl });
const correct = (from, change = {}, rest = {}) => ({
  ...emptyCorrection(from.headword),
  readings: { [from.key]: { hanji: from.hanji, tl: from.tl, accents: from.accents, place: '', tags: from.tags, editors: [EDITOR], ...change } },
  ...rest,
});
const imported = (readings, rest = {}) => ({ readings, examples: [], equivalents: [], etymologies: [], relations: [], definitions: [], ...rest });

test('checkCorrectionFile: canonical, one card, readings held to an entry’s rules', async () => {
  const pueh = await reading('八', 'pueh');
  const errors = (correction, path = correctionPath(HEADWORD)) => checkCorrectionFile(path, typeof correction === 'string' ? correction : serializeCorrection(correction)).errors;
  const good = correct(pueh, { accents: ['其他'], place: '永靖' }, { examples: { removed: [example('八', 'pueh')], added: [] }, removedZh: ['捌'] });
  assert.deepEqual(errors(good), []);
  const at = `${correctionPath(HEADWORD)}: `;
  assert.deepEqual(errors(good, correctionPath(OTHER)), [`${correctionPath(OTHER)}: headword: must be the file's name`]);
  assert.deepEqual(errors(serializeCorrection(good).trimEnd()), [`${at}not in canonical format (field order, keys sorted, two-space indent, final newline)`]);
  assert.deepEqual(errors(emptyCorrection(HEADWORD)), [`${at}readings: must hold the readings edited, by key`]);
  assert.deepEqual(errors(correct(pueh, { editors: [] })), [`${at}readings.${pueh.key}.editors: must name who edited it`]);
  assert.equal(errors(correct(pueh, { tl: '' })).length, 1);
  assert.deepEqual(errors({ ...good, removedZh: ['捌', '捌'] }), [`${at}removedZh: each once`]);
});

test('mergeExamples: the later edit wins on each example', () => {
  const [one, two] = [example('一', 'tsi̍t'), example('二', 'nn̄g')];
  const none = { removed: [], added: [] };
  const taken = mergeExamples(none, { removed: [one], added: [two] });
  assert.deepEqual(taken, { removed: [one], added: [two] });
  assert.deepEqual(mergeExamples(taken, { removed: [two], added: [one] }), { removed: [two], added: [one] });
});

test('prepareExampleChange: a repeat is added once, and errors are numbered as typed', () => {
  const [one, long] = [example('甲', ''), example('八'.repeat(1001), '')];
  const { change, issues } = prepareExampleChange({ added: [one, one, long] });
  assert.equal(change.added.length, 2);
  assert.deepEqual(issues.map(({ field }) => field), ['examples[2].hanji']);
});

test('applyCorrections: a respelled reading keeps its card; examples and 華語 change, not what other cards quote', async () => {
  const [pueh, peh] = [await reading('八', 'pueh', HEADWORD, { main: true, otherAccents: [{ source: 'kautian', id: '7', accents: ['鹿港偏泉腔'] }] }), await reading('捌', 'peh', OTHER, { sources: [{ source: 'taigitv', id: '7' }] })];
  const official = imported([pueh, peh], {
    examples: [{ headword: HEADWORD, source: 'kautian', id: '49', examples: [example('一', 'tsi̍t'), example('二', 'nn̄g')] }],
    equivalents: [{ headword: HEADWORD, source: 'kautian', id: '49', values: ['八', '捌'] }],
  });
  const added = example('三', 'sann');
  const { official: after, skipped } = await applyCorrections(official, [
    correct(pueh, { tl: 'pueeh' }, { examples: { removed: [example('一', 'tsi̍t')], added: [added] }, removedZh: ['捌'] }),
    correct(peh, {}, { examples: { removed: [], added: [added] } }),
  ]);
  assert.deepEqual(skipped, []);
  const [first] = after.readings;
  const key = await entryKey('八', 'pueeh');
  assert.deepEqual([first.key, first.importedKey, first.headword, first.main, first.otherAccents], [key, pueh.key, HEADWORD, true, undefined]);
  assert.deepEqual(after.examples.map(({ headword, examples }) => [headword, examples]), [[HEADWORD, [example('二', 'nn̄g'), added]], [OTHER, [added]]]);
  assert.deepEqual(after.quotable.map(({ examples }) => examples), [[example('二', 'nn̄g')]]);
  assert.deepEqual(after.equivalents[0].values, ['八']);
  assert.deepEqual(respelledReadings(after.readings), [[key, pueh.key, HEADWORD]]);
});

test('applyCorrections: a reading an import dropped, or a spelling already taken, is left as imported', async () => {
  const [pueh, peh, gone] = [await reading('八', 'pueh'), await reading('八', 'peh', OTHER), await reading('八', 'puih')];
  const { official, skipped } = await applyCorrections(imported([pueh, peh]), [
    { ...correct(pueh, { tl: 'peh' }), readings: { ...correct(pueh, { tl: 'peh' }).readings, ...correct(gone).readings } },
  ]);
  assert.deepEqual(official.readings, [pueh, peh]);
  assert.deepEqual(skipped.map(({ headword, reason }) => [headword, reason.replace(/^\S+ /, '')]), [
    [HEADWORD, '八 peh: another official reading has this spelling'],
    [HEADWORD, '八 puih: not an official reading of this headword'],
  ]);
  // two corrections to one spelling: the first applies
  const both = await applyCorrections(imported([pueh, peh]), [correct(pueh, { tl: 'poeh' }), correct(peh, { tl: 'poeh' })]);
  assert.deepEqual(both.skipped.map(({ headword }) => headword), [OTHER]);
});

test('a word given at the spelling a respelled reading left stays on its card', async () => {
  const pueh = await reading('八', 'pueh', HEADWORD, { main: true });
  const { official } = await applyCorrections(imported([pueh]), [correct(pueh, { hanji: '捌' })]);
  const given = { key: pueh.key, hanji: '八', tl: 'pueh', headword: OTHER, attestations: [{ ...accentEntry(), source: '' }] };
  const rows = withOfficial([given], official.readings);
  assert.deepEqual(rows.map(({ hanji, headword }) => [hanji, headword]), [['八', HEADWORD], ['捌', HEADWORD]]);
});

test('applyEdits: a reference word that is edited is a reading of its own card; the words are read only then', async () => {
  const word = { source: 'taihoa', hanji: '阿炮', tl: 'á-phàu' };
  const key = await entryKey(word.hanji, word.tl);
  const pueh = await reading('八', 'pueh');
  const edit = (change) => correct({ ...word, key, headword: key, accents: [], tags: [] }, change);
  const never = () => assert.fail('no correction is of a reference word');
  assert.deepEqual((await applyEdits(imported([pueh]), [correct(pueh, { tl: 'puih' })], [], never)).skipped, []);

  const { imported: extended, official, skipped } = await applyEdits(imported([pueh]), [edit({ tl: 'a-phàu' })], [], async () => [word]);
  assert.deepEqual(skipped, []);
  const now = await entryKey(word.hanji, 'a-phàu');
  assert.deepEqual(official.readings.slice(1).map((each) => [each.key, each.importedKey, each.headword, each.sources]), [[now, key, key, [{ source: 'taihoa', id: '' }]]]);
  assert.equal(extended.readings[1].tl, word.tl);
  // the Worker finds the card by either spelling
  assert.deepEqual(respelledReadings(official.readings), [[now, key, key], [key, key, key]]);
  assert.deepEqual(officialSources({ official: official.readings[1] }).map(({ short, href }) => [short, href.startsWith('http')]), [['台華', true]]);

  // one that does not apply stays a reference word; one an import has gained is that import's
  const taken = await applyEdits(imported([pueh]), [edit({ hanji: '八', tl: 'pueh' })], [], async () => [word]);
  assert.deepEqual([taken.official.readings, taken.skipped.length], [[pueh], 1]);
  const gained = await reading(word.hanji, word.tl, OTHER);
  const after = await applyEdits(imported([gained]), [edit({ tl: 'a-phàu' })], [], never);
  assert.deepEqual([after.official.readings, after.skipped.length], [[gained], 1]);

  // contributors' word stays on its card, at the old spelling or the new; on the edit's own card it is no conflict
  for (const given of [key, now]) {
    const onCard = (headword) => applyEdits(imported([pueh]), [edit({ tl: 'a-phàu' })], [{ key: given, headword }], async () => [word]);
    const refused = await onCard(OTHER);
    assert.deepEqual([refused.official.readings, refused.skipped.map(({ importedKey }) => importedKey)], [[pueh], [key]]);
    assert.deepEqual((await onCard(key)).skipped, []);
  }
});

function makeRepo(t) {
  const root = mkdtempSync(join(tmpdir(), 'community-dictionary-corrections-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (args, { login, id } = EDITOR) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: login, GIT_AUTHOR_EMAIL: `${id}+${login}@users.noreply.github.com`, GIT_COMMITTER_NAME: 'app', GIT_COMMITTER_EMAIL: 'app@example.com' } }).trim();
  const write = (path, text) => {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const commit = (message, author) => {
    git(['add', '-A']);
    git(['commit', '-q', '-m', message], author);
    return git(['rev-parse', 'HEAD']);
  };
  git(['init', '-q', '-b', 'main']);
  write('README.md', 'x\n');
  return { root, git, write, commit, base: commit('base') };
}

test('validatePullRequest: a submission edits one official reading a commit, under its author’s name', async (t) => {
  const { root, git, write, commit, base } = makeRepo(t);
  const [pueh, peh] = [await reading('八', 'pueh'), await reading('八', 'peh')];
  const official = { headwords: new Set([HEADWORD, OTHER]), imported: new Map([pueh, peh].map((each) => [each.key, each])) };
  const path = correctionPath(HEADWORD);
  const errors = (head, mode = 'submission', rest = {}) => validatePullRequest(root, base, head, mode, { ...official, ...rest }).errors;
  const attempt = (message, files, author) => {
    git(['reset', '-q', '--hard', base]);
    for (const [name, text] of Object.entries(files)) write(name, text);
    return commit(message, author);
  };
  const line = (headword) => `${JSON.stringify({ headword, value: '八', source: 'octocat' })}\n`;
  const good = attempt('edit', { [path]: serializeCorrection(correct(pueh, { tl: 'puih' })), 'equivalents/zh/aa.jsonl': line(HEADWORD) });
  assert.deepEqual(errors(good), []);
  assert.deepEqual(errors(good, 'outside').slice(0, 1), [`${path}: official readings are edited through the submission form`]);
  assert.equal(pullRequestMode({ association: 'NONE' }), 'outside');
  // a second edit, by the same author, of another reading
  write(path, serializeCorrection({ ...correct(pueh, { tl: 'puih' }), readings: { ...correct(pueh, { tl: 'puih' }).readings, ...correct(peh).readings } }));
  assert.deepEqual(errors(commit('edit')), []);
  rmSync(join(root, path));
  const removed = commit('edit');
  assert.ok(errors(removed).includes(`${removed}: ${path} may not be deleted by a submission`));

  const stolen = attempt('edit', { [path]: serializeCorrection(correct(pueh)) }, { login: 'mallory', id: 999 });
  assert.deepEqual(errors(stolen), [`${stolen}: ${path} reading ${pueh.key} editors must be [{"login":"mallory","id":999}]`]);
  const misspelled = attempt('edit', { [path]: serializeCorrection(correct(pueh, { tl: 'puxh' })) });
  assert.deepEqual(errors(misspelled), [`${path}: ${pueh.key} tl: "puxh" is not a Tâi-lô syllable`]);
  const twoCards = attempt('edit', { [path]: serializeCorrection(correct(pueh)), [correctionPath(OTHER)]: serializeCorrection(correct({ ...peh, headword: OTHER })) });
  assert.match(errors(twoCards)[0], /may edit one official card only/);
  const elsewhere = attempt('edit', { [path]: serializeCorrection(correct(pueh)), 'equivalents/zh/bb.jsonl': line(OTHER) });
  assert.match(errors(elsewhere)[0], /is not on the card/);
  const withEntry = attempt('edit', { [path]: serializeCorrection(correct(pueh)), [`entries/octocat/${KEY}.json`]: serializeEntry(accentEntry()) });
  assert.match(errors(withEntry).join(), /and an entry may not change in one commit/);
  // one that does not apply fails the pull request that writes it, no other
  const skipped = [{ headword: HEADWORD, importedKey: pueh.key, reason: 'taken' }, { headword: HEADWORD, importedKey: peh.key, reason: 'dropped' }];
  assert.deepEqual(errors(attempt('edit', { [path]: serializeCorrection(correct(pueh)) }), 'submission', { skipped }), [`${path}: ${pueh.key} taken`]);
  // more tags than an entry takes only where the import has them
  const six = attempt('edit', { [path]: serializeCorrection(correct(pueh, { tags: ['食食', '植物', '動物', '病症', '讀冊', '科技'] })) });
  assert.deepEqual(errors(six), [`${path}: ${pueh.key} tags: more than 5`]);
  assert.deepEqual(errors(six, 'submission', { imported: new Map([[pueh.key, { ...pueh, tags: Array(6).fill('') }]]) }), []);
});

test('readCorrectionEdits: each edit against the one before, the first against the imported reading', async (t) => {
  const { root, write, commit } = makeRepo(t);
  const pueh = await reading('八', 'pueh');
  const path = correctionPath(HEADWORD);
  const first = correct(pueh, { tl: 'puih' }, { examples: { removed: [example('一', 'tsi̍t')], added: [] }, removedZh: ['捌'] });
  write(path, serializeCorrection(first));
  commit('edit 八 pueh');
  write(path, serializeCorrection({ ...first, removedZh: [], examples: { removed: [], added: [example('二', 'nn̄g')] } }));
  commit('fix(data): back', { login: 'm', id: 3 });
  rmSync(join(root, path));
  commit('fix(data): as imported', { login: 'm', id: 3 });
  const list = readCorrectionEdits(root, [pueh]).get(HEADWORD).map(({ login, word, changes }) => [login, word, changes]);
  assert.deepEqual(list, [
    ['octocat', ['八', 'puih'], [['tl', ['pueh'], ['puih']], ['zh', ['捌'], []], ['examples', ['一 tsi̍t'], []]]],
    [null, [], [['zh', [], ['捌']], ['examples', [], ['二 nn̄g', '一 tsi̍t']]]],
    [null, ['八', 'pueh'], [['tl', ['puih'], ['pueh']], ['examples', ['二 nn̄g'], []]]],
  ]);
});

test('rows of a corrected reading: accents, byline, contributor page, address and joins', () => {
  const row = { key: 'c'.repeat(16), hanji: '八', tl: 'puih', headword: HEADWORD, attestations: [], official: { sources: [{ source: 'kautian', id: '49' }], accents: ['鹿港偏泉腔', '其他'], place: '永靖', tags: [], editors: [EDITOR], importedKey: KEY } };
  assert.deepEqual(rowAccents(row), ['鹿港偏泉腔', '永靖']);
  assert.deepEqual(bylineOf(row).editors, ['octocat']);
  assert.deepEqual(wordsByContributor([row], 'octocat'), [row]);
  assert.equal(joinTarget(row), `official/${KEY}`);
  assert.equal(wordRoute([row]), `word/puih-${KEY.slice(0, 8)}`);
  // its card is found by the key its address has
  const card = { rows: [{ ...row, equivalents: { zh: ['八'] } }], officialZh: 1 };
  assert.equal(headwordOf(unpackCard(card, KEY).group[0]), HEADWORD);
});
