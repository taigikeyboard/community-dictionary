import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { MANIFEST_PATH } from '../lib/audio.js';
import { pairText, serializeEntry } from '../lib/entry.js';
import { packReferenceRow, unpackReferenceRow } from '../lib/reference.js';
import { compile, orderReference } from '../scripts/compile.js';
import { buildReference, readReference, REFERENCE_DIR, REFERENCE_INPUTS, referenceReadings } from '../scripts/reference.js';
import { accentEntry, KEY } from './fixtures.js';

// Tests for the reference dictionaries' build (roadmap § Reference dictionaries).

const [TAIHOA, SITBUT] = REFERENCE_INPUTS;
// a throwaway directory, removed after the test
function tempRoot(t) {
  const root = mkdtempSync(join(tmpdir(), 'community-dictionary-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

const TAIHOA_HEADER = ['DictWordID', 'PojUnicode', 'KipUnicode', 'KipUnicodeOthers', 'HanLoTaibunKip', 'HoaBun'];

test('referenceReadings: the other reading is a reading of its own; an empty one is none', () => {
  const rows = [TAIHOA_HEADER, ['1', 'a-bó', 'a-bó', 'a-bú', '阿母', '母親'], ['2', 'á-bô', ' á-bô ', '', 'á無', '不然']];
  assert.deepEqual(referenceReadings(rows, TAIHOA), [
    { source: 'taihoa', hanji: '阿母', tl: 'a-bó' },
    { source: 'taihoa', hanji: '阿母', tl: 'a-bú' },
    { source: 'taihoa', hanji: 'á無', tl: 'á-bô' },
  ]);
});

test('referenceReadings: Hanji repeating the Tâi-lô is no Hanji; an empty main Tâi-lô still comes in', () => {
  const rows = [TAIHOA_HEADER, ['1', '', 'ā-khú-lih', '', 'Ā-khú-lih', ''], ['2', '', '', '', '台灣', '']];
  assert.deepEqual(referenceReadings(rows, TAIHOA), [
    { source: 'taihoa', hanji: '', tl: 'ā-khú-lih' },
    { source: 'taihoa', hanji: '台灣', tl: '' },
  ]);
});

test('referenceReadings: Hanji repeating the row\'s other Tâi-lô cell is no Hanji on either reading', () => {
  const rows = [TAIHOA_HEADER, ['1', '', 'pat', 'bat', 'bat', '']];
  assert.deepEqual(referenceReadings(rows, TAIHOA), [
    { source: 'taihoa', hanji: '', tl: 'pat' },
    { source: 'taihoa', hanji: '', tl: 'bat' },
  ]);
});

test('referenceReadings: a missing column stops the build', () => {
  assert.throws(() => referenceReadings([['DictWordID', 'KipUnicode']], SITBUT), /no column HanLoTaibunPoj/);
});

test('buildReference: leaves out pairs the site holds, keeps the first source of a shared pair, counts drops', () => {
  const readings = [
    { source: 'taihoa', hanji: '阿母', tl: 'a-bó' },
    { source: 'taihoa', hanji: '紅', tl: 'âng-bû' },
    { source: 'taihoa', hanji: '台灣', tl: '' },
    { source: 'taihoa', hanji: '', tl: 'Kim-káu' },
    { source: 'sitbut', hanji: '', tl: 'kim-káu' },
    { source: 'taihoa', hanji: '', tl: '*kng-bîng' },
    { source: 'taihoa', hanji: '私\u{E03B}', tl: 'su' },
  ];
  const { rows, dropped, known: onSite } = buildReference(readings, new Set([pairText('紅', 'âng bû')]));
  assert.deepEqual(rows, [
    { source: 'taihoa', hanji: '阿母', tl: 'a-bó' },
    // case-only difference: one key, the first source's spelling
    { source: 'taihoa', hanji: '', tl: 'Kim-káu' },
    { source: 'taihoa', hanji: '', tl: '*kng-bîng' },
  ]);
  assert.deepEqual(dropped, { 'tl required': 1, 'hanji control_character': 1 });
  assert.equal(onSite, 1);
});

test('orderReference: by case- and tone-free Tâi-lô, letters first, then Hanji', () => {
  const rows = ['*kng-bîng', 'kah', 'Kim-káu', 'kā'].map((tl) => ({ source: 'taihoa', hanji: '', tl }));
  rows.splice(2, 0, { source: 'taihoa', hanji: '甲', tl: 'kah' });
  assert.deepEqual(
    orderReference(rows).map((r) => r.hanji + r.tl),
    ['kā', 'kah', '甲kah', 'Kim-káu', '*kng-bîng'],
  );
});

test('packReferenceRow cuts trailing empty fields; unpackReferenceRow restores them', () => {
  const row = { hanji: '阿給', tl: 'a-geh', source: 'taihoa', poj: '', tps: '' };
  assert.deepEqual(packReferenceRow(row), ['阿給', 'a-geh', 'taihoa']);
  assert.deepEqual(unpackReferenceRow(packReferenceRow(row)), row);
  const full = { hanji: '屈枕', tl: 'ut-tsím', source: 'taihoa', poj: 'ut-chím', tps: 'ㄨㆵ ㄐㄧㆬˋ' };
  assert.deepEqual(unpackReferenceRow(packReferenceRow(full)), full);
  assert.deepEqual(packReferenceRow({ ...full, poj: '' }), ['屈枕', 'ut-tsím', 'taihoa', '', 'ㄨㆵ ㄐㄧㆬˋ']);
});

test('readReference: a missing CSV stops the build', async (t) => {
  const root = tempRoot(t);
  await assert.rejects(readReference(root), { code: 'ENOENT' });
});

test('compile: reference.json holds only keys search.json and official.json do not', async (t) => {
  const root = tempRoot(t);
  const write = (path, text) => {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  write(`entries/octocat/${KEY}.json`, serializeEntry(accentEntry()));
  // compile reads the audio manifest too (scripts/audio-kautian.js); none recorded here
  write(MANIFEST_PATH, 'audioKey\ttl\tsource\tid\n');
  write(`${REFERENCE_DIR}/${TAIHOA.file}`, `${TAIHOA_HEADER.join(',')}\n1,,pueh,peh,八,\n`);
  write(`${REFERENCE_DIR}/${SITBUT.file}`, 'DictWordID,KipUnicode,HanLoTaibunPoj\n1,Bí-nâ-tsháu,\n');
  t.mock.method(console, 'log', () => {});
  assert.equal(await compile(root), true);
  const read = (file) => JSON.parse(readFileSync(join(root, 'dist', file), 'utf8'));
  assert.deepEqual(read('search.json').map((row) => [row.hanji, row.tl]), [['八', 'pueh']]);
  assert.deepEqual(read('official.json'), []);
  // 八 pueh is the community's; its other reading and the plant name are new; no romanize: 3 fields
  assert.deepEqual(read('reference.json'), [['', 'Bí-nâ-tsháu', 'sitbut'], ['八', 'peh', 'taihoa']]);
});
