import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardsFile, entryKey } from '../lib/entry.js';

// The word page's card loader (site/data.js loadCard), over a stubbed fetch.

const key = await entryKey('喙', 'tshuì');
const other = 'f'.repeat(16);
const FILES = {
  [cardsFile(key)]: {
    [key]: {
      // a community row as search.json holds it, then an official row packed as official.json does
      rows: [
        { key, hanji: '喙', tl: 'tshuì', attestations: [] },
        // [key, hanji, tl, headword, sources, accents, poj, tps, others, tags, variant, audio, main]
        [other, '嘴', 'tshuì', key, 'kautian:1', '', '', '', [], '', '', '', ''],
      ],
      examples: [['喙闊', 'tshuì khuah'], ['喙齒', 'tshuì-khí', '7', other, '齒']],
    },
  },
};
const fetched = [];
globalThis.fetch = async (path) => {
  fetched.push(path);
  return { ok: true, json: async () => FILES[path] ?? {} };
};

const { loadCard } = await import('../site/data.js');

test('loadCard: the key’s rows unpacked and indexed, its examples by headword', async () => {
  const { rows, examples } = await loadCard('喙', 'tshuì');
  assert.deepEqual(rows.map((row) => [row.key, row.headword ?? row.key, typeof row.pair]), [[key, key, 'string'], [other, key, 'string']]);
  assert.deepEqual(examples, new Map([[key, [{ hanji: '喙闊', tl: 'tshuì khuah' }, { hanji: '喙齒', tl: 'tshuì-khí', id: '7', key: other, word: '齒' }]]]));
});

test('loadCard: a link spelled with other spacing and case finds the same card, its file fetched once', async () => {
  fetched.length = 0;
  const { rows } = await loadCard(' 喙 ', 'TSHUÌ');
  assert.equal(rows[0].key, key);
  assert.deepEqual(fetched, []);
});

test('loadCard: a spelling no row has gives no rows', async () => {
  assert.deepEqual(await loadCard('無', 'bô'), { rows: [], examples: new Map(), relations: new Map() });
});
