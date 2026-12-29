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
// two keys alike in their first 8 characters
const TWINS = ['0', '1'].map((end) => `aabbccdd${end.repeat(8)}`);
FILES[cardsFile(TWINS[0])] = Object.fromEntries(TWINS.map((twin) => [twin, { rows: [{ key: twin, hanji: '', tl: 'a', attestations: [] }] }]));
const fetched = [];
globalThis.fetch = async (path) => {
  fetched.push(path);
  return { ok: true, json: async () => FILES[path] ?? {} };
};

const { loadCard, loadCardByKey } = await import('../site/data.js');

test('loadCard: the key’s rows unpacked, a card in order, its examples by headword', async () => {
  const { group, examples } = await loadCard('喙', 'tshuì');
  assert.deepEqual(group.map((row) => [row.key, row.headword ?? row.key]), [[key, key], [other, key]]);
  assert.deepEqual(examples, new Map([[key, [{ hanji: '喙闊', tl: 'tshuì khuah' }, { hanji: '喙齒', tl: 'tshuì-khí', id: '7', key: other, word: '齒' }]]]));
});

test('loadCard: a link spelled with other spacing and case finds the same card, its file fetched once', async () => {
  fetched.length = 0;
  const { group } = await loadCard(' 喙 ', 'TSHUÌ');
  assert.equal(group[0].key, key);
  assert.deepEqual(fetched, []);
});

test('loadCard: a spelling no row has gives none', async () => {
  assert.equal(await loadCard('無', 'bô'), null);
});

test('loadCardByKey: the start of a key, as an address holds it, finds the card; none for a key no row has', async () => {
  assert.equal((await loadCardByKey(key.slice(0, 8))).group[0].key, key);
  assert.equal(await loadCardByKey(`${key.slice(0, 2)}zzzzzz`), null);
  // a start two keys share finds neither; the whole key still finds its own
  assert.equal(await loadCardByKey('aabbccdd'), null);
  assert.equal((await loadCardByKey(TWINS[1])).group[0].key, TWINS[1]);
});
