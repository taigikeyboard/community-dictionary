import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { checkEquivalentsFile, equivalentChanges, equivalentLines, prepareEquivalents, serializeEquivalent, splitEquivalents } from '../lib/equivalents.js';
import { checkEquivalents } from '../scripts/check-tree.js';
import { equivalentFiles, moveCardLines } from '../scripts/equivalents.js';

// Checks of equivalents/<lang>/<hh>.jsonl and the files the maintainer's scripts write.

const line = (headword, value, source = 'octocat') => serializeEquivalent({ headword, value, source });
const errorsOf = async (path, lines) => (await checkEquivalentsFile(path, `${lines.join('\n')}\n`)).errors;

test('checkEquivalentsFile accepts sorted lines and gives each its language', async () => {
  const { lines, errors } = await checkEquivalentsFile('equivalents/zh/aa.jsonl', `${line('aaaaaaaaaaaaaaaa', '八', 'itaigi.tw')}\n${line('aaaaaaaaaaaaaaaa', '捌')}\n`);
  assert.deepEqual(errors, []);
  assert.deepEqual(lines.map((l) => [l.lang, l.value, l.source]), [['zh', '八', 'itaigi.tw'], ['zh', '捌', 'octocat']]);
});

test('checkEquivalentsFile: path, shard, order, value, source, shape', async () => {
  assert.deepEqual(await errorsOf('equivalents/fr/aa.jsonl', []), ['equivalents/fr/aa.jsonl: not of the form equivalents/<zh|en|ja>/<hh>.jsonl']);
  const path = 'equivalents/en/aa.jsonl';
  assert.deepEqual(await errorsOf(path, [line('bbbbbbbbbbbbbbbb', 'eight')]), [`${path}:1: headword: belongs in equivalents/en/bb.jsonl`]);
  // a card's values stay in the order given
  assert.deepEqual(await errorsOf(path, [line('aaaaaaaaaaaaaaaa', 'b'), line('aaaaaaaaaaaaaaaa', 'a')]), []);
  assert.deepEqual(await errorsOf(path, [line('aabbbbbbbbbbbbbb', 'a'), line('aaaaaaaaaaaaaaaa', 'a')]), [`${path}:2: line: sorted by headword, each (headword, value) once`]);
  assert.deepEqual(await errorsOf(path, [line('aaaaaaaaaaaaaaaa', 'a'), line('aaaaaaaaaaaaaaaa', 'b'), line('aaaaaaaaaaaaaaaa', 'a', 'mallory')]), [`${path}:3: line: sorted by headword, each (headword, value) once`]);
  assert.deepEqual(await errorsOf(path, [line('aaaaaaaaaaaaaaaa', 'a'), line('aaaaaaaaaaaaaaaa', 'a')]), [`${path}:2: line: sorted by headword, each (headword, value) once`]);
  assert.deepEqual(await errorsOf(path, [line('aaaaaaaaaaaaaaaa', 'x'.repeat(51))]), [`${path}:1: value: longer than 50 characters`]);
  assert.deepEqual(await errorsOf(path, [line('aaaaaaaaaaaaaaaa', ' a')]), [`${path}:1: value: not normalized (NFC, LF, trimmed, not empty)`]);
  assert.deepEqual(await errorsOf(path, [line('aaaaaaaaaaaaaaaa', 'a', 'not a login')]), [`${path}:1: source: must be a GitHub login or itaigi.tw`]);
  assert.deepEqual(await errorsOf(path, ['{"value":"a","headword":"aaaaaaaaaaaaaaaa","source":"o"}']), [`${path}:1: line: fields must be headword,value,source`]);
  assert.deepEqual(await errorsOf(path, ['{"headword":"aaaaaaaaaaaaaaaa", "value":"a","source":"o"}']), [`${path}:1: line: not in canonical form`]);
});

test('splitEquivalents: the form’s separators, cleaned, blanks and repeats dropped', () => {
  assert.deepEqual(splitEquivalents(' 嘴巴、口；嘴巴；; mouth , '), ['嘴巴', '口', 'mouth']);
  // a full-width comma is the sentence's own
  assert.deepEqual(splitEquivalents('開關門的雜音，亦指人意見多。、吵'), ['開關門的雜音，亦指人意見多。', '吵']);
  assert.deepEqual(splitEquivalents(''), []);
});

test('prepareEquivalents: cleaned values per language; one issue per kind and field', () => {
  assert.deepEqual(prepareEquivalents(undefined), { equivalents: {}, issues: [] });
  assert.deepEqual(prepareEquivalents({ zh: [' 八 ', '八'], en: [], ja: ['\u30cf\u309a'] }), { equivalents: { zh: ['八'], ja: ['パ'] }, issues: [] });
  const { issues } = prepareEquivalents({ zh: Array.from({ length: 11 }, (_, i) => 'x'.repeat(51 + i)), en: 'eight', fr: ['huit'] });
  assert.deepEqual(issues.map(({ field, code }) => [field, code]), [['zh', 'too_many'], ['zh', 'too_long'], ['en', 'not_string_list'], ['equivalents.fr', 'unknown_field']]);
  assert.deepEqual(prepareEquivalents([]).issues, [{ field: 'equivalents', code: 'not_object' }]);
});

test('equivalentLines.add: after the card’s own lines in the order given, the shard’s own line wins, null when nothing is new', () => {
  const a = 'aaaaaaaaaaaaaaaa';
  const shard = `${line(a, '八', 'itaigi.tw')}\n`;
  assert.equal(equivalentLines.add(shard, [{ headword: a, value: '捌', source: 'octocat' }, { headword: a, value: '八', source: 'octocat' }]), `${line(a, '八', 'itaigi.tw')}\n${line(a, '捌')}\n`);
  assert.equal(equivalentLines.add(shard, [{ headword: a, value: '八', source: 'octocat' }]), null);
  // 開 sorts after 亦 in code units: the order given stays
  const given = ['開', '亦'].map((value) => ({ headword: a, value, source: 'octocat' }));
  assert.equal(equivalentLines.add(`${line('aabbbbbbbbbbbbbb', '九')}\n`, given), `${line(a, '開')}\n${line(a, '亦')}\n${line('aabbbbbbbbbbbbbb', '九')}\n`);
  assert.equal(equivalentLines.add(null, [{ headword: a, value: '八', source: 'octocat' }]), `${line(a, '八')}\n`);
});

test('splitEquivalents: a field filled with a value holding a comma keeps its commas', () => {
  assert.deepEqual(splitEquivalents('一頭大,一頭細、落差', ['一頭大,一頭小']), ['一頭大,一頭細', '落差']);
});

test('equivalentChanges: what was typed beside what was shown, languages without a change left out', () => {
  assert.deepEqual(equivalentChanges({ zh: ['八', '捌'], en: ['eight'], ja: [] }, { zh: ['捌', '八 '.trim(), '玖'], ja: ['八'] }), { added: { zh: ['玖'], ja: ['八'] }, removed: { en: ['eight'] } });
});

test('equivalentLines.edit: the lines left keep place and source, new ones at the card’s end, null for no change', () => {
  const [a, b] = ['aaaaaaaaaaaaaaaa', 'aabbbbbbbbbbbbbb'];
  const of = (headword, value) => ({ headword, value, source: 'octocat' });
  const shard = `${line(a, '八', 'itaigi.tw')}\n${line(a, '捌', 'itaigi.tw')}\n${line(b, '八')}\n`;
  assert.equal(equivalentLines.edit(shard, { removed: [of(a, '八')], added: [of(a, '玖'), of(a, '捌')] }), `${line(a, '捌', 'itaigi.tw')}\n${line(a, '玖')}\n${line(b, '八')}\n`);
  assert.equal(equivalentLines.edit(shard, { removed: [of(a, '無')], added: [of(a, '八')] }), null);
  assert.equal(equivalentLines.edit(`${line(a, '八')}\n`, { removed: [of(a, '八')], added: [] }), '');
  assert.equal(equivalentLines.edit(null, { removed: [of(a, '八')], added: [] }), null);
});

test('equivalentFiles: sorted by headword, sharded, each pair once with its first source', () => {
  const files = equivalentFiles('zh', [
    { headword: 'bbbbbbbbbbbbbbbb', value: '九', source: 'octocat' },
    { headword: 'aaaaaaaaaaaaaaaa', value: '捌', source: 'octocat' },
    { headword: 'aaaaaaaaaaaaaaaa', value: '八', source: 'itaigi.tw' },
    { headword: 'aaaaaaaaaaaaaaaa', value: '八', source: 'mallory' },
  ]);
  assert.deepEqual([...files.keys()], ['equivalents/zh/aa.jsonl', 'equivalents/zh/bb.jsonl']);
  assert.equal(files.get('equivalents/zh/aa.jsonl'), `${line('aaaaaaaaaaaaaaaa', '捌')}\n${line('aaaaaaaaaaaaaaaa', '八', 'itaigi.tw')}\n`);
});

test('checkEquivalents: every shard under equivalents/, a stray file, no directory at all', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'equivalents-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(await checkEquivalents(root), { lines: [], errors: [] });
  mkdirSync(join(root, 'equivalents/zh'), { recursive: true });
  writeFileSync(join(root, 'equivalents/zh/aa.jsonl'), `${line('aaaaaaaaaaaaaaaa', '八')}\n`);
  writeFileSync(join(root, 'equivalents/zh/notes.txt'), 'x');
  const { lines, errors } = await checkEquivalents(root);
  assert.deepEqual(lines.map((l) => [l.lang, l.value]), [['zh', '八']]);
  assert.deepEqual(errors, ['equivalents/zh/notes.txt: not of the form equivalents/<zh|en|ja>/<hh>.jsonl']);
});

test('moveCardLines: every language follows the card; the target keeps its own source; an emptied shard goes', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'equivalents-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const put = (path, lines) => {
    mkdirSync(join(base, dirname(path)), { recursive: true });
    writeFileSync(join(base, path), `${lines.join('\n')}\n`);
  };
  put('equivalents/zh/aa.jsonl', [line('aaaaaaaaaaaaaaaa', '八', 'itaigi.tw'), line('aaaaaaaaaaaaaaaa', '捌', 'itaigi.tw')]);
  put('equivalents/zh/bb.jsonl', [line('bbbbbbbbbbbbbbbb', '八', 'octocat')]);
  put('equivalents/en/aa.jsonl', [line('aaaaaaaaaaaaaaaa', 'eight')]);
  const changed = moveCardLines([{ from: 'aaaaaaaaaaaaaaaa', to: 'bbbbbbbbbbbbbbbb' }], base);
  assert.deepEqual(changed.sort(), ['equivalents/en/aa.jsonl', 'equivalents/en/bb.jsonl', 'equivalents/zh/aa.jsonl', 'equivalents/zh/bb.jsonl']);
  assert.equal(existsSync(join(base, 'equivalents/zh/aa.jsonl')), false);
  assert.equal(readFileSync(join(base, 'equivalents/zh/bb.jsonl'), 'utf8'), `${line('bbbbbbbbbbbbbbbb', '八', 'octocat')}\n${line('bbbbbbbbbbbbbbbb', '捌', 'itaigi.tw')}\n`);
  assert.equal(readFileSync(join(base, 'equivalents/en/bb.jsonl'), 'utf8'), `${line('bbbbbbbbbbbbbbbb', 'eight')}\n`);
  // the origins follow too
  const origin = (headword) => JSON.stringify({ headword, lang: 'ja', word: '八', source: 'octocat' });
  put('etymologies/aa.jsonl', [origin('aaaaaaaaaaaaaaaa')]);
  assert.deepEqual(moveCardLines([{ from: 'aaaaaaaaaaaaaaaa', to: 'bbbbbbbbbbbbbbbb' }], base), ['etymologies/aa.jsonl', 'etymologies/bb.jsonl']);
  assert.equal(readFileSync(join(base, 'etymologies/bb.jsonl'), 'utf8'), `${origin('bbbbbbbbbbbbbbbb')}\n`);
  // a rerun finds nothing to move
  assert.deepEqual(moveCardLines([{ from: 'aaaaaaaaaaaaaaaa', to: 'bbbbbbbbbbbbbbbb' }], base), []);
});

test('splitEquivalents: a shown value holding a separator stays whole until it is changed', () => {
  const shown = ['分號（；）', '沖、脫', '分號'];
  assert.deepEqual(splitEquivalents('分號（；）、沖、脫、分號、新', shown), ['分號（；）', '沖、脫', '分號', '新']);
  assert.deepEqual(splitEquivalents('沖、脫掉', shown), ['沖', '脫掉']);
  assert.deepEqual(splitEquivalents('a, b;c'), ['a', 'b', 'c']);
});
