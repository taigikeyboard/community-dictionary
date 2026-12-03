#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { checkText, entryKey } from '../lib/entry.js';
import { EQUIVALENT_LIMIT, equivalentPath, ITAIGI_SOURCE } from '../lib/equivalents.js';
import { unpackOfficialRow } from '../lib/official.js';
import { headwordOf } from '../site/logic.js';
import { readEquivalents, writeEquivalents } from './equivalents.js';

// One-off (roadmap § Equivalents, E3; delete once pushed): puts the 華語 of each crowdsourced
// itaigi.tw export row on the card its reading sits on today. A row's reading is rebuilt as the
// files were made: the snapshot's cleaning and the recovered rows (1f993fd21
// scripts/migrate-itaigi.js), the "/" split with its HAND and KEEP lists (1868b36de
// scripts/migrate-accent-variants.js), then every fold of docs/accent-variants/fixes.tsv and
// docs/audit/fixes.tsv; its key's compiled row (dist/, run `npm run compile` first) gives the card.
//
//   node scripts/itaigi-equivalents.js --export <itaigi export .json> [--write] [--unmatched <file>]

const root = fileURLToPath(new URL('..', import.meta.url));
const ITAIGI_URL = encodeURI('https://itaigi.tw/匯出資料');
// measured on the 2026-12-03 export: a different result means the inputs or the rules changed
// the 8 on no card are the rows migrate-itaigi.js left out (U+FFFD in Tâi-lô, private-use Hanji)
const EXPECTED = { rows: 20309, unmatched: 8 };

const IMPORTED_SOURCES = ['台文華文線頂辭典', '臺灣閩南語常用詞辭典'];
const LATIN = /\p{Script=Latin}/u;
const HAN_OR_KANA = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const fixText = (text) => text.replaceAll('ı', 'i').replaceAll('‑', '-').replaceAll('ⁿ', 'nn').replaceAll('​', '');
const cleanTl = (text) => text.replaceAll('　', ' ').replace(/ {2,}/g, ' ').trim().normalize('NFC');

// 1868b36de's slash readings written out by hand (file key → readings), and those left whole
const HAND = {
  '00e84cc9f5a27da2': ['tsām ke-bah', 'tsām kue-bah'],
  '058c61fc4da4e3f4': ['tshê-ke-àn-lōo', 'tshuê-kue-àn-lōo'],
  '0aba020e4e9e765e': ['tshit-thô siat-si', 'thit-thô siat-si'],
  '12a71fa439205212': ['Bí-kî-tshí', 'Bí-kî-tshú'],
  '16a1c33bb460633c': ['háu-ke', 'háu-kue'],
  '2a4d6621dbc8f89f': ['phóo-kî-lia̍k-á', 'phóo-kî-lio̍k-á'],
  '2f7db4f9d045add8': ['Hái-ti-á', 'Hái-tu-á'],
  '3012dc205be1b2c7': ['kóng Tâi-gí', 'kóng Tâi-gú'],
  '3474bd772cef1f29': ['lâm-iûnn-á', 'lâm-iônn-á'],
  '39bdacbabc93e408': ['gia̍h kóo-á-sìnn khì hap pue-lâi-pue-khì ê hué-kim-koo', 'gia̍h kóo-á-sìnn khì hop pue-lâi-pue-khì ê hué-kim-koo'],
  '3eccf28fffa67367': ['bo̍k-tiûnn-bu̍t-gú', 'bo̍k-tiûnn-bu̍t-gí'],
  '415a46f7f8e3610b': ['tuè hái-íng tsiūnn-lo̍h', 'tè hái-íng tsiūnn-lo̍h'],
  '449603b181254eba': ['tsia̍h-pá--buē', 'tsia̍h-pá--bē'],
  '5379808d9c2f32de': ['kài-hué-tsháu', 'kài-hé-tsháu'],
  '54d5bdd8cf57a829': ['Guá teh-beh bē-hù--ah', 'Guá teh-bueh buē-hù--ah'],
  '5cea62cb97863be0': ['tshàu-tshènn-ku-á', 'tshàu-tshìnn-ku-á'],
  '62c8a1d0830caaa5': ['lo̍k-kôo-á-muâi', 'lo̍k-kôo-á-bê'],
  '62f55436ad159c6d': ['phàng-kiàn', 'phàng-kìnn', 'phah-m̄-kìnn'],
  '634662775710d2fa': ['bué tshia-phiò', 'bé tshia-phiò'],
  '708ec583b8d51fe5': ['tsiânn tsē', 'tsiânn tsuē'],
  '712f7818c36c4247': ['muê-á-ke', 'muê-á-kue'],
  '7eb4511255de30a3': ['bah-kin', 'bah-kun', 'bah-kirn'],
  '7fbc968c19841d53': ['guán ē-hiáu liām', 'gún ē-hiáu liām'],
  '9994228b4d41e7a0': ['tsin tsē', 'tsin tsuē'],
  'a35b4efd909cb290': ['guán-tau', 'gún-tau'],
  'b4b67709ae221c9a': ['hun-bué', 'hun-bé'],
  'b0bbd1167b456bbc': ['tsò gue̍h-lâi', 'tsuè-ge̍h-lāi'],
  'b91dc9c3fe025e75': ['kah king-kah-thâu pênn khuah', 'kah king-kah-thâu pînn khuah'],
  'bc0fa068eccd0c3a': ['lí beh khì toh', 'lí beh khì tah'],
  'be464d51c4fb74c2': ['liâu-khue', 'liâu-khe'],
  'bf66168fef6329ca': ['pau-bīn-phuê', 'pau-bīn-phê'],
  'bff562a8f9749fa4': ['tāi sòo-kì', 'tāi sòo-kù'],
  'c81015300d1bc912': ['pò niáu-tshí-á-uan', 'pò niáu-tshú-á-uan'],
  'd18721444b52291e': ['sué-kiat-tsing', 'sé-kiat-tsing'],
  'd27732be4f942ca2': ['bē-su-leh', 'buē-su-leh'],
  'd6aa5c029d0a839a': ['tē-thâu tshenn-soo', 'tē-thâu tshinn-soo'],
  'de2d67998f4aecea': ['tshut-lâi puânn-nuá tsá-bān lóng sī ài hîng--ê', 'tshut-lâi puânn-nuá tsá-bān lóng sī ài huân--ê'],
  'e24dd3f4ae00c319': ['sī siánn-lâng', 'sī siáng'],
  'e447ae2e67a788d9': ['gâu khǹg-huè', 'gâu khǹg-hè'],
  'e4bec522605791e8': ['pit-tshú', 'pit-tshí'],
  'e8405809ef471d9d': ['be-á-lìng-kuh', 'me-á-lìng-kuh'],
  'e91d9d93ccc6a09f': ['lâm-iûnn tāi-á', 'lâm-iônn tāi-á'],
  'eea640979dbc8208': ['khòng-han-tsî', 'khòng-han-tsû'],
  'f3db479536a2f150': ['ling-pân', 'ni-pân', 'lin-pân'],
  'ffea79c5d8c11936': ['siáu-kū-tàn', 'siáu-kī-tàn'],
};
const KEEP = new Set(['054d7e542979801a', '1031f68fbbc7d0b7', '9d42e926ad60baaa']);

// An export row → [hanji, tl] as the snapshot or the recovered rows read it, or null (no reading).
function rowPair(row) {
  let hanji = (row['漢字'] ?? '').trim().normalize('NFC');
  let tl = cleanTl(row['羅馬字'] ?? '');
  if (!/[A-Za-z]/.test(tl)) {
    if (tl === '') {
      const [head, ...rest] = hanji.split('　');
      if (rest.length === 0 || !LATIN.test(rest.join(' '))) return null;
      [hanji, tl] = [head.trim(), rest.join(' ').trim()];
    } else if (!LATIN.test(tl) && LATIN.test(hanji) && HAN_OR_KANA.test(tl)) {
      [hanji, tl] = [tl, hanji];
    }
  }
  return [fixText(hanji), fixText(tl)];
}

// The folds of both ledgers in the order they were applied (the typo fixes, then the audit's, each
// by line): [key of (hanji, wrong), right]. A later line may undo an earlier one (暹羅).
async function loadFolds() {
  const folds = [];
  for (const [path, hanjiAt] of [['docs/accent-variants/fixes.tsv', 1], ['docs/audit/fixes.tsv', 2]]) {
    const [, ...lines] = readFileSync(join(root, path), 'utf8').split('\n').filter(Boolean);
    for (const line of lines) {
      const cells = line.split('\t');
      const [hanji, wrong, right] = cells.slice(hanjiAt, hanjiAt + 3);
      folds.push([await entryKey(hanji, wrong), right]);
    }
  }
  return folds;
}

async function readingKeys(hanji, tl, folds) {
  const key = await entryKey(hanji, tl);
  const parts = tl.includes('/') && !KEEP.has(key) ? (HAND[key] ?? tl.split('/').map((p) => p.trim()).filter(Boolean)) : [tl];
  return Promise.all(
    parts.map(async (part) => {
      let at = await entryKey(hanji, part);
      for (const [wrongKey, right] of folds) if (at === wrongKey) at = await entryKey(hanji, right);
      return at;
    }),
  );
}

const { values } = parseArgs({ options: { export: { type: 'string' }, write: { type: 'boolean' }, unmatched: { type: 'string' } } });
const exportJson = values.export
  ? readFileSync(values.export, 'utf8')
  : await fetch(ITAIGI_URL).then((res) => {
      if (!res.ok) throw new Error(`itaigi export: HTTP ${res.status} from ${ITAIGI_URL}; pass --export <file>`);
      return res.text();
    });
const dist = (name) => JSON.parse(readFileSync(join(root, 'dist', name), 'utf8'));
const cardOf = new Map([...dist('search.json'), ...dist('official.json').map(unpackOfficialRow)].map((row) => [row.key, headwordOf(row)]));
const folds = await loadFolds();

let rows = 0;
const lines = [];
const unmatched = [];
const skipped = [];
for (const row of JSON.parse(exportJson)['資料']) {
  if (IMPORTED_SOURCES.includes((row['來源'] ?? '').trim().normalize('NFC'))) continue;
  rows += 1;
  const value = (row['華語'] ?? '').trim().normalize('NFC');
  const pair = rowPair(row);
  if (value === '' || !pair) continue;
  const issues = [];
  checkText(issues, 'value', value, { limit: EQUIVALENT_LIMIT });
  if (issues.length > 0) {
    skipped.push(`${value}\t${pair.join('\t')}\t${issues.map((i) => i.code).join(',')}`);
    continue;
  }
  const keys = await readingKeys(...pair, folds);
  const cards = [...new Set(keys.map((key) => cardOf.get(key)).filter(Boolean))];
  if (cards.length === 0) unmatched.push(`${value}\t${pair.join('\t')}`);
  for (const headword of cards) lines.push({ headword, value, source: ITAIGI_SOURCE });
}

// the lines already there come first, so a value someone else gave keeps their source
const existing = new Set();
const before = [];
for (const headword of new Set(lines.map((line) => line.headword))) existing.add(equivalentPath('zh', headword));
for (const path of existing) before.push(...readEquivalents(path));
const cards = new Set(lines.map((line) => line.headword));
console.log(`itaigi-equivalents: ${rows} crowdsourced rows → ${lines.length} lines on ${cards.size} cards; ${unmatched.length} rows on no card, ${skipped.length} values skipped`);
for (const line of skipped) console.log(`  skipped: ${line}`);
if (values.unmatched) writeFileSync(values.unmatched, `${unmatched.join('\n')}\n`);
else for (const line of unmatched) console.log(`  no card: ${line}`);
if (rows !== EXPECTED.rows || unmatched.length !== EXPECTED.unmatched) {
  console.error(`itaigi-equivalents: expected ${EXPECTED.rows} rows and ${EXPECTED.unmatched} on no card; check the inputs before writing`);
  process.exitCode = 1;
} else if (values.write) {
  const changed = writeEquivalents('zh', [...before, ...lines], existing);
  console.log(`itaigi-equivalents: ${changed.length} shard(s) written`);
}
