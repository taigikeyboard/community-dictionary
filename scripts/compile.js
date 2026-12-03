#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AUDIO_SOURCES, audioText, MANIFEST_PATH, parseManifest } from '../lib/audio.js';
import { cardsFile, credit, fromItaigi, pairText } from '../lib/entry.js';
import { foldSearch } from '../site/logic.js';
import { officialHeadword, packOfficialRow } from '../lib/official.js';
import { packReferenceRow, REFERENCE_FILE } from '../lib/reference.js';
import { EQUIVALENT_LANGS } from '../lib/equivalents.js';
import { checkEquivalents, checkOfficial, checkTree } from './check-tree.js';
import { quotedExamples } from './quoted-examples.js';
import { buildReference, readReference, referenceSummary } from './reference.js';

// Compiles entries/, official/ and equivalents/ into the site's rows, one per (Hanji, Tâi-lô) key listing every
// attesting contributor and the headword the row belongs to: dist/search.json (every row with an
// attestation), dist/official.json (official readings no one has attested) and dist/dictionary.csv
// (community data only, CC0); plus dist/reference.json, the reference dictionaries' readings none of
// those rows hold (scripts/reference.js, CC BY-SA 4.0).

// new columns go last, so a reader that counts columns keeps working (headword, then the
// community's equivalents, roadmap § Equivalents)
const CSV_HEADER = `key,hanji,tl,accents,tags,place,meaning,examples,note,contributors,headword,${EQUIVALENT_LANGS.join(',')}`;
const FORMULA_START_RE = /^[=+\-@\t\r]/;
const NEEDS_QUOTES_RE = /[",\n]/;

// Code-unit order, so the output is identical on every machine regardless of locale.
export function compare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

// Groups valid entries by key. Attestations are ordered by submission date, then login; the
// earliest one supplies the row's display spelling of hanji and tl and its headword (attestations
// of one pair may carry different headwords after a join; the row follows its first).
export function groupEntries(checked) {
  const byKey = Map.groupBy(checked, (c) => c.key);
  const rows = [];
  for (const [key, group] of byKey) {
    const entries = group.map((c) => c.entry);
    entries.sort((a, b) => compare(a.submitted, b.submitted) || compare(a.contributor, b.contributor));
    const attestations = entries.map(({ hanji, tl, headword, ...attestation }) => attestation);
    rows.push({ key, hanji: entries[0].hanji, tl: entries[0].tl, headword: entries[0].headword, attestations });
  }
  return orderRows(rows);
}

// Community words first (maintainer 2026-11-28: 「社群詞優先，再照台羅字母」), then iTaigi's, then
// official readings no one has attested; each by case- and tone-free Tâi-lô, words starting with a
// letter before those starting with punctuation or Hanji.
function orderRows(rows) {
  const tier = (row) => (row.attestations.length === 0 ? 2 : row.attestations.every(fromItaigi) ? 1 : 0);
  const order = new Map(rows.map((row) => [row, [tier(row), ...tlOrder(row.tl)]]));
  rows.sort((a, b) => {
    const [x, y] = [order.get(a), order.get(b)];
    return x[0] - y[0] || x[1] - y[1] || compare(x[2], y[2]) || compare(a.hanji, b.hanji) || compare(a.key, b.key);
  });
  return rows;
}

// A reading's place by Tâi-lô: [letter first ? 0 : 1, case- and tone-free Tâi-lô].
function tlOrder(tl) {
  const folded = foldSearch(tl);
  return [/^[a-z]/.test(folded) ? 0 : 1, folded];
}

// Reference rows (scripts/reference.js) in the same Tâi-lô order, then by Hanji.
export function orderReference(rows) {
  const order = new Map(rows.map((row) => [row, tlOrder(row.tl)]));
  return rows.toSorted((a, b) => {
    const [x, y] = [order.get(a), order.get(b)];
    return x[0] - y[0] || compare(x[1], y[1]) || compare(a.hanji, b.hanji);
  });
}

// Community rows plus the official readings (official/*.jsonl): a reading lends a row of its key
// its spelling, its headword (it outranks every attestation's) and `official` { sources, accents,
// tags, variant?, main? }; a reading no one attests becomes a row of its own with no attestations.
// `otherAccents` entries carry their headword (withOtherHeadwords), so the site can put them on that word's card.
// A row whose contributed spelling differs (case, spaces) keeps it in `spelled`, so 修改 starts from
// the entry as written (site/mine-page.js).
export function withOfficial(rows, readings) {
  const merged = rows.map((row) => ({ ...row }));
  const index = new Map(merged.map((row) => [row.key, row]));
  for (const { key, hanji, tl, headword, sources, accents, tags, otherAccents, variant, main } of readings) {
    const official = { sources, accents, tags, ...(otherAccents && { otherAccents }), ...(variant && { variant }), ...(main && { main }) };
    const row = index.get(key);
    if (!row) {
      merged.push({ key, hanji, tl, headword, official, attestations: [] });
      continue;
    }
    const spelled = row.hanji === hanji && row.tl === tl ? {} : { spelled: { hanji: row.hanji, tl: row.tl } };
    Object.assign(row, { hanji, tl, headword, official, ...spelled });
  }
  return orderRows(merged);
}

// Official readings with each `otherAccents` entry's headword ID added (lib/official.js).
export function withOtherHeadwords(readings) {
  return Promise.all(
    readings.map(async (reading) =>
      reading.otherAccents
        ? { ...reading, otherAccents: await Promise.all(reading.otherAccents.map(async (o) => ({ headword: await officialHeadword(o.source, o.id), ...o }))) }
        : reading,
    ),
  );
}

const unique = (values) => [...new Set(values.filter((v) => v !== ''))];

// A leading ' keeps spreadsheets from running contributor text that starts like a formula.
function csvCell(value) {
  const safe = FORMULA_START_RE.test(value) ? `'${value}` : value;
  return NEEDS_QUOTES_RE.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

// List-valued columns join with "; "; free-text columns join distinct values with a newline, as
// do a row's equivalents (`equivalents`: row key → { lang: [value] }, communityEquivalents).
export function toCsv(rows, equivalents = new Map()) {
  const lines = [CSV_HEADER];
  for (const { key, headword, hanji, tl, attestations } of rows) {
    const pick = (field) => attestations.map((a) => a[field]);
    const cells = [
      key,
      hanji,
      tl,
      unique(pick('accents').flat()).join('; '),
      unique(pick('tags').flat()).join('; '),
      unique(pick('place')).join('\n'),
      unique(pick('meaning')).join('\n'),
      // one line per example: Hanji / Tâi-lô
      unique(pick('examples').flat().map((e) => [e.hanji, e.tl].filter(Boolean).join(' / '))).join('\n'),
      unique(pick('note')).join('\n'),
      unique(attestations.flatMap(credit)).join('; '),
      headword,
      ...EQUIVALENT_LANGS.map((lang) => (equivalents.get(key)?.[lang] ?? []).join('\n')),
    ];
    lines.push(cells.map(csvCell).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

// A row as search.json stores it: `headword` only when it is not the row's own key (most rows;
// −72 KB gzip), plus display readings when `romanize` is given.
export function searchRow({ headword, ...row }, romanize) {
  return { ...row, ...(headword !== row.key && { headword }), ...romanize?.(row.tl) };
}

// The rows with `audio: <source>` added where audio/manifest.tsv has their sound (roadmap § Word
// audio); the site shows an audio button for those, marked by the source's kind (AUDIO_SOURCES).
// The manifest's tl column is already the spoken form (audioText), so no row is hashed here.
export function withAudio(rows, manifestText) {
  const sourceOf = new Map(
    parseManifest(manifestText).map((row) => {
      if (!Object.hasOwn(AUDIO_SOURCES, row.source)) throw new Error(`${MANIFEST_PATH}: ${row.tl} has source "${row.source}", not in AUDIO_SOURCES (lib/audio.js)`);
      return [row.tl, row.source];
    }),
  );
  return rows.map((row) => {
    const source = sourceOf.get(audioText(row.tl));
    return source ? { ...row, audio: source } : row;
  });
}

// Examples by headword, as the word page's card files carry them: a headword's own 教典 例句
// (official/examples.jsonl; roadmap § 俗唸作, 合音唸作 and 例句) as [hanji, tl], or, for a card with
// none of its own, the 教典 例句 quoted on it (`quoted`, scripts/quoted-examples.js) as
// [hanji, tl, 詞目id, row key, 詞目 Hanji].
const examplesByHeadword = (lines, quoted) => new Map([...lines.map((line) => [line.headword, line.examples.map((e) => [e.hanji, e.tl])]), ...quoted]);

// The word page's files (roadmap § Faster cold start C2): dist/<cardsFile(key)>, all 256 prefixes
// written (an empty one when no key has it), { key: { rows, examples? } } for every row: `rows` its
// headword's rows and the rows lending that headword a reading (official.otherAccents), in load
// order and in their search.json / official.json form (`stored`, parallel to `rows`), so
// logic.js headwordGroups draws the card it draws from every row; `examples` the headword's
// (examplesByHeadword), left out when it has none.
export async function writeCards(outDir, rows, stored, examples) {
  const members = new Map();
  const add = (headword, i) => members.set(headword, (members.get(headword) ?? new Set()).add(i));
  for (const [i, row] of rows.entries()) {
    add(row.headword, i);
    for (const { headword } of row.official?.otherAccents ?? []) add(headword, i);
  }
  // one JSON text per headword, shared by its keys; members were added in load order
  const payloads = new Map();
  const payload = (headword) => {
    if (!payloads.has(headword)) {
      const own = examples.get(headword);
      payloads.set(headword, JSON.stringify({ rows: [...members.get(headword)].map((i) => stored[i]), ...(own?.length && { examples: own }) }));
    }
    return payloads.get(headword);
  };
  const byFile = Map.groupBy(rows, (row) => cardsFile(row.key));
  const files = Array.from({ length: 256 }, (_, n) => cardsFile(n.toString(16).padStart(2, '0')));
  await mkdir(join(outDir, 'cards'), { recursive: true });
  await Promise.all(files.map((file) => writeFile(join(outDir, file), `{${(byFile.get(file) ?? []).map((row) => `${JSON.stringify(row.key)}:${payload(row.headword)}`).join(',')}}`)));
}

// The community's equivalents (equivalents/) by row key, each row taking its card's (`rows` after
// official headwords apply; a card's rows share them), the lines some card holds (`kept`), and the
// orphans: lines whose headword no card holds any more (a join or a re-import moved it), which
// compile skips and logs.
export function communityEquivalents(rows, lines) {
  const byHeadword = Map.groupBy(lines, (line) => line.headword);
  const byKey = new Map();
  const used = new Set();
  for (const row of rows) {
    const own = byHeadword.get(row.headword);
    if (!own) continue;
    used.add(row.headword);
    const byLang = Map.groupBy(own, (line) => line.lang);
    byKey.set(row.key, Object.fromEntries(EQUIVALENT_LANGS.map((lang) => [lang, (byLang.get(lang) ?? []).map((line) => line.value)])));
  }
  return { byKey, kept: lines.filter((line) => used.has(line.headword)), orphans: lines.filter((line) => !used.has(line.headword)) };
}

// Each card's equivalents by headword (roadmap § Equivalents, § Search by Mandarin): { lang: [value] },
// only the languages it has; the official values (official/equivalents.jsonl, Mandarin, under its
// source's licence) first, then the community's (equivalents/, its orphans already left out), each
// value once.
export function cardEquivalents(official, community) {
  const byHeadword = new Map();
  const add = (headword, lang, value) => {
    const card = byHeadword.get(headword) ?? {};
    const list = (card[lang] ??= []);
    if (!list.includes(value)) list.push(value);
    byHeadword.set(headword, card);
  };
  for (const line of official) for (const value of line.values) add(line.headword, 'zh', value);
  for (const line of community) add(line.headword, line.lang, line.value);
  return byHeadword;
}

// The rows, in the order the site loads them (search.json's, then official.json's), each card's
// equivalents (`cards`, cardEquivalents) on its first row as `equivalents`: the site's search and
// word page read them from there (site/logic.js searchEquivalents, site/cards.js).
export function withEquivalents(rows, cards) {
  const placed = new Set();
  return rows.map((row) => {
    if (placed.has(row.headword) || !cards.has(row.headword)) return row;
    placed.add(row.headword);
    return { ...row, equivalents: cards.get(row.headword) };
  });
}

// Writes the dist/ files the header names, and dist/cards/; returns false (after logging)
// on invalid entries, official readings or equivalents.
// `romanize` (tl → { poj, tps }) adds display readings to search.json; build-site passes it; the
// command-line run (`npm run compile`) leaves it out and needs no vendor/ submodule.
export async function compile(root, { romanize } = {}) {
  const [{ checked, errors, count }, official, equivalents, readings] = await Promise.all([
    checkTree(root),
    checkOfficial(root),
    checkEquivalents(root),
    readReference(root),
  ]);
  const problems = [...errors, ...official.errors, ...equivalents.errors];
  if (problems.length > 0) {
    for (const e of problems) console.error(e);
    console.error(`compile: ${problems.length} errors in entries/, official/ or equivalents/; run npm run validate`);
    return false;
  }
  const community = groupEntries(checked);
  const manifest = await readFile(join(root, MANIFEST_PATH), 'utf8').catch((error) => {
    throw new Error(`compile: cannot read ${MANIFEST_PATH} (${error.code}); it is written by scripts/audio-kautian.js`);
  });
  const rows = withAudio(withOfficial(community, await withOtherHeadwords(official.readings)), manifest);
  const outDir = join(root, 'dist');
  await mkdir(outDir, { recursive: true });
  const { byKey, kept, orphans } = communityEquivalents(rows, equivalents.lines);
  // a warning in the pull request's checks, never an error: a contributor's join may leave one
  for (const o of orphans) console.log(`::warning::equivalents/${o.lang}: ${o.headword} "${o.value}" names no card; move it to the card its words joined`);
  await writeFile(join(outDir, 'dictionary.csv'), toCsv(community, byKey));
  // orderRows puts the unattested rows last, so `rows` is already the order the site loads them in
  const loadOrder = withEquivalents(rows, cardEquivalents(official.equivalents, kept));
  const attested = loadOrder.filter((row) => row.attestations.length > 0).map((row) => searchRow(row, romanize));
  // packed (lib/official.js); the site unpacks them (site/data.js)
  const unattested = loadOrder.filter((row) => row.attestations.length === 0).map((row) => packOfficialRow({ ...row, ...romanize?.(row.tl) }));
  await writeFile(join(outDir, 'search.json'), `${JSON.stringify(attested)}\n`);
  await writeFile(join(outDir, 'official.json'), `${JSON.stringify(unattested)}\n`);
  const quoted = quotedExamples(rows, official.examples);
  await writeCards(outDir, loadOrder, [...attested, ...unattested], examplesByHeadword(official.examples, quoted));
  const reference = buildReference(readings, new Set(rows.map((row) => pairText(row.hanji, row.tl))));
  const packed = orderReference(reference.rows).map((row) => packReferenceRow({ ...row, ...romanize?.(row.tl) }));
  await writeFile(join(outDir, REFERENCE_FILE), `${JSON.stringify(packed)}\n`);
  console.log(`compile: ${referenceSummary(reference)}`);
  console.log(`compile: 教典 例句 quoted on ${quoted.size} cards without examples`);
  console.log(`compile: ${count} entry files + ${official.readings.length} official readings → ${attested.length} + ${unattested.length} rows in dist/`);
  return true;
}

if (import.meta.main && !(await compile(process.cwd()))) process.exitCode = 1;
