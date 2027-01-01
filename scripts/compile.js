#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AUDIO_SOURCES, audioText, MANIFEST_PATH, parseManifest } from '../lib/audio.js';
import { cardsFile, credit, fromItaigi, pairText, splitPlaces } from '../lib/entry.js';
import { foldSearch, headwordGroups, LOANWORD_TAG, officialKey, pageReading, rowTags } from '../site/logic.js';
import { officialHeadword, packOfficialRow, RELATION_KINDS } from '../lib/official.js';
import { isReferenceReading, packReferenceRow, REFERENCE_FILE } from '../lib/reference.js';
import { EQUIVALENT_LANGS } from '../lib/equivalents.js';
import { CORRECTIONS_DIR, RESPELLED_FILE, respelledReadings } from '../lib/corrections.js';
import { checkCorrections, checkEquivalents, checkEtymologies, checkOfficial, checkTree } from './check-tree.js';
import { quotedExamples } from './quoted-examples.js';
import { applyEdits, buildReference, readReference, referenceSummary, writeReferenceShards } from './reference.js';

// Compiles entries/, official/, equivalents/ and etymologies/ into the site's rows, one per (Hanji, Tâi-lô) key listing every
// attesting contributor and the headword the row belongs to: dist/search.json (every row with an
// attestation), dist/official.json (official readings no one has attested) and dist/dictionary.csv
// (community data only, CC0); plus dist/reference.json, the reference dictionaries' readings none of
// those rows hold (scripts/reference.js, CC BY-SA 4.0), and dist/reference/, the same by key for the Worker.

// new columns go last, so a reader that counts columns keeps working (headword, then the
// community's equivalents, roadmap § Equivalents, and origins, § Etymology); meaning left with § 解說 folds into 說明
const CSV_HEADER = `key,hanji,tl,accents,tags,place,examples,note,contributors,headword,${EQUIVALENT_LANGS.join(',')},etymology`;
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
// letter before those starting with punctuation or Hanji. An unattested reading someone corrected comes
// before the untouched ones, as search.json holds it (isUntouched).
const isUntouched = (row) => row.attestations.length === 0 && !row.official.editors;
function orderRows(rows) {
  const tier = (row) => (row.attestations.length === 0 ? (isUntouched(row) ? 3 : 2) : row.attestations.every(fromItaigi) ? 1 : 0);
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
// tags, variant?, main? }, and what an edit left (lib/corrections.js: editors?, place?, importedKey?); a reading no one attests becomes a row of its own with no attestations.
// `otherAccents` entries carry their headword (withOtherHeadwords), so the site can put them on that word's card.
// A row whose contributed spelling differs (case, spaces) keeps it in `spelled`, so 修改 starts from
// the entry as written (site/mine-page.js).
export function withOfficial(rows, readings) {
  const merged = rows.map((row) => ({ ...row }));
  const index = new Map(merged.map((row) => [row.key, row]));
  for (const { key, hanji, tl, headword, sources, accents, tags, otherAccents, variant, main, editors, place, importedKey } of readings) {
    const official = { sources, accents, tags, ...(otherAccents && { otherAccents }), ...(variant && { variant }), ...(main && { main }), ...(editors && { editors }), ...(place && { place }), ...(importedKey && { importedKey }) };
    const row = index.get(key);
    if (!row) {
      merged.push({ key, hanji, tl, headword, official, attestations: [] });
      continue;
    }
    const spelled = row.hanji === hanji && row.tl === tl ? {} : { spelled: { hanji: row.hanji, tl: row.tl } };
    Object.assign(row, { hanji, tl, headword, official, ...spelled });
  }
  // a word given at the spelling a respelled reading left stays on that reading's card: the card's page
  // is named by that key, and two cards would share it
  for (const { importedKey, headword } of readings) {
    const row = importedKey && index.get(importedKey);
    if (row) row.headword = headword;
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
// do a row's equivalents (`equivalents`: row key → { lang: [value] }, communityEquivalents) and its
// card's origins (`etymologies`: row key → [[lang, word]]), as "ja: 切手".
export function toCsv(rows, equivalents = new Map(), etymologies = new Map()) {
  const lines = [CSV_HEADER];
  for (const { key, headword, hanji, tl, attestations } of rows) {
    const pick = (field) => attestations.map((a) => a[field]);
    const cells = [
      key,
      hanji,
      tl,
      unique(pick('accents').flat()).join('; '),
      unique(pick('tags').flat()).join('; '),
      unique(pick('place').flatMap(splitPlaces)).join('\n'),
      // one line per example: Hanji / Tâi-lô
      unique(pick('examples').flat().map((e) => [e.hanji, e.tl].filter(Boolean).join(' / '))).join('\n'),
      unique(pick('note')).join('\n'),
      unique(attestations.flatMap(credit)).join('; '),
      headword,
      ...EQUIVALENT_LANGS.map((lang) => (equivalents.get(key)?.[lang] ?? []).join('\n')),
      (etymologies.get(key) ?? []).map(([lang, word]) => `${lang}: ${word}`).join('\n'),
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
// written (an empty one when no key has it), { key: { rows, examples?, synonyms?, antonyms?, officialZh?, definitions? } } for every row: `rows` its
// headword's rows and the rows lending that headword a reading (official.otherAccents), in load
// order and in their search.json / official.json form (`stored`, parallel to `rows`), so
// logic.js headwordGroups draws the card it draws from every row; `examples` the headword's
// (examplesByHeadword), `extras` its other fields by headword: `synonyms` and `antonyms`, its words'
// [hanji, tl, key] (cardRelations), `officialZh` (officialCounts) and `definitions`, 教典's 解說 as
// [詞性, 解說] (cardDefinitions), each left out when it has none.
export async function writeCards(outDir, rows, stored, examples, extras = new Map()) {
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
      payloads.set(headword, JSON.stringify({ rows: [...members.get(headword)].map((i) => stored[i]), ...(own?.length && { examples: own }), ...extras.get(headword) }));
    }
    return payloads.get(headword);
  };
  // a respelled official reading is found by its imported key too, which its page's address has
  const held = new Set(rows.map((row) => row.key));
  const named = rows.flatMap((row) => {
    const { importedKey } = row.official ?? {};
    return [{ key: row.key, headword: row.headword }, ...(importedKey && !held.has(importedKey) ? [{ key: importedKey, headword: row.headword }] : [])];
  });
  const byFile = Map.groupBy(named, ({ key }) => cardsFile(key));
  const files = Array.from({ length: 256 }, (_, n) => cardsFile(n.toString(16).padStart(2, '0')));
  await mkdir(join(outDir, 'cards'), { recursive: true });
  await Promise.all(files.map((file) => writeFile(join(outDir, file), `{${(byFile.get(file) ?? []).map((row) => `${JSON.stringify(row.key)}:${payload(row.headword)}`).join(',')}}`)));
}

// Equivalents or origins (`lines`) on the card their word is on. A word whose pair someone gave before
// keeps a headword of its own in its file (`checked`) while its card has the earliest attestation's
// (groupEntries), so a line on a headword no card holds follows the files carrying it to their card
// (`rows`, after official headwords apply); files on several cards leave it where it is, an orphan.
export function onTheirCards(lines, checked, rows) {
  const cards = new Set(rows.map((row) => row.headword));
  const cardOf = new Map(rows.map((row) => [row.key, row.headword]));
  const moved = new Map();
  for (const { key, entry } of checked) {
    if (!cards.has(entry.headword)) moved.set(entry.headword, (moved.get(entry.headword) ?? new Set()).add(cardOf.get(key)));
  }
  return lines.map((line) => {
    const [card, ...others] = moved.get(line.headword) ?? [];
    return card === undefined || others.length > 0 ? line : { ...line, headword: card };
  });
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

// How many of a card's 華語 are official, the first ones of its list (cardEquivalents), by headword as
// { officialZh }, for the card files: the 修改 form shows them apart, not to be changed.
export const officialCounts = (official) =>
  new Map([...Map.groupBy(official, (line) => line.headword)].map(([headword, lines]) => [headword, { officialZh: new Set(lines.flatMap((line) => line.values)).size }]));

// The rows, in the order the site loads them (search.json's, then official.json's), each card's
// equivalents (`cards`, cardEquivalents) on its first row as `equivalents`: the site's search and
// cards read them from there (site/logic.js searchEquivalents, site/cards.js).
export const withEquivalents = (rows, cards) => onFirstRow(rows, cards, 'equivalents');

function onFirstRow(rows, cards, field) {
  const placed = new Set();
  return rows.map((row) => {
    if (placed.has(row.headword) || !cards.has(row.headword)) return row;
    placed.add(row.headword);
    return { ...row, [field]: cards.get(row.headword) };
  });
}

const KANA_RE = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;

// Each card's origins (roadmap § Etymology) by headword, [[lang, word]]: 教典's (`official`,
// official/etymologies.jsonl), then the community's (`community`, etymologies/), each once; a
// language alone gives way to the same language with its word. A loanword card (tagged 外來語)
// written in kana (バター) leads with its own spelling as its Japanese origin, unless one is given.
export function cardEtymologies(rows, official, community) {
  const byHeadword = new Map();
  const add = (headword, { lang, word }) => byHeadword.set(headword, [...(byHeadword.get(headword) ?? []), [lang, word]]);
  for (const line of official) for (const origin of line.origins) add(line.headword, origin);
  for (const line of community) add(line.headword, line);
  for (const [headword, origins] of byHeadword) {
    const kept = origins.filter(([lang, word], i) =>
      word === '' ? !origins.some((other) => other[0] === lang && other[1] !== '') : origins.findIndex((other) => other[0] === lang && other[1] === word) === i,
    );
    byHeadword.set(headword, kept);
  }
  for (const [headword, card] of Map.groupBy(rows, (row) => row.headword)) {
    const kana = card.find((row) => KANA_RE.test(row.hanji));
    if (!kana || !card.some((row) => rowTags(row).includes(LOANWORD_TAG))) continue;
    const given = byHeadword.get(headword) ?? [];
    if (!given.some(([lang]) => lang === 'ja')) byHeadword.set(headword, [['ja', kana.hanji], ...given]);
  }
  return byHeadword;
}

// The rows with each card's origins on its first row as `etymology`, as withEquivalents places the
// equivalents: site/cards.js reads them from there.
export const withEtymologies = (rows, cards) => onFirstRow(rows, cards, 'etymology');

// 教典's 近義 / 反義 (official/relations.jsonl) by headword, for the card files: { synonyms?,
// antonyms? }, each a list of the words' [hanji, tl, key], the reading their own card's page is named
// by (site/logic.js pageReading), each once.
export async function cardRelations(rows, relations) {
  const ids = new Set(relations.flatMap((line) => RELATION_KINDS.flatMap((kind) => line[kind])));
  const headwordOf = new Map(await Promise.all([...ids].map(async (id) => [id, await officialHeadword('kautian', id)])));
  const wordOf = new Map(
    headwordGroups(rows, rows).map((group) => {
      const reading = pageReading(group);
      return [group[0].headword, [reading.hanji, reading.tl, officialKey(reading)]];
    }),
  );
  const words = (list) => [...new Map(list.map((id) => wordOf.get(headwordOf.get(id))).filter(Boolean).map((word) => [word.join('\n'), word])).values()];
  return new Map(
    relations.map((line) => [line.headword, Object.fromEntries(RELATION_KINDS.map((kind) => [kind, words(line[kind])]).filter(([, list]) => list.length > 0))]),
  );
}

// 教典's 解說 (official/definitions.jsonl) by headword, for the card files: { definitions: [[詞性, 解說]] },
// those of the lowest 詞目id, whose card it is, first, each once (女 lí and 女 lú have the same).
export const cardDefinitions = (lines) =>
  new Map(
    [...Map.groupBy(lines, (line) => line.headword)].map(([headword, words]) => [
      headword,
      { definitions: [...new Map(words.toSorted((a, b) => a.id - b.id).flatMap((line) => line.definitions.map(({ pos, text }) => [`${pos}\n${text}`, [pos, text]]))).values()] },
    ]),
  );

// Writes the dist/ files the header names, and dist/cards/; returns { checked, rows, imported } (the entries and
// the rows, for onTheirCards; official/'s readings and the edited reference words, as their sources have them, for the edit history), or false (after logging) on invalid entries, official readings, equivalents or etymologies.
// `romanize` (tl → { poj, tps }) adds display readings to search.json; build-site passes it; the
// command-line run (`npm run compile`) leaves it out and needs no vendor/ submodule.
export async function compile(root, { romanize } = {}) {
  const [{ checked, errors, count }, snapshot, equivalents, etymologies, readings] = await Promise.all([
    checkTree(root),
    checkOfficial(root),
    checkEquivalents(root),
    checkEtymologies(root),
    readReference(root),
  ]);
  const { corrections, errors: correctionErrors } = await checkCorrections(root);
  const problems = [...errors, ...snapshot.errors, ...correctionErrors, ...equivalents.errors, ...etymologies.errors];
  if (problems.length > 0) {
    for (const e of problems) console.error(e);
    console.error(`compile: ${problems.length} errors in entries/, official/, corrections/, equivalents/ or etymologies/; run npm run validate`);
    return false;
  }
  const community = groupEntries(checked);
  const { imported, official, skipped } = await applyEdits(snapshot, corrections, community, () => readings);
  for (const { headword, reason } of skipped) console.log(`::warning::${CORRECTIONS_DIR}/${headword}.json: ${reason}; the reading is shown as imported`);
  const manifest = await readFile(join(root, MANIFEST_PATH), 'utf8').catch((error) => {
    throw new Error(`compile: cannot read ${MANIFEST_PATH} (${error.code}); it is written by scripts/audio-kautian.js`);
  });
  const rows = withAudio(withOfficial(community, await withOtherHeadwords(official.readings)), manifest);
  const outDir = join(root, 'dist');
  await mkdir(outDir, { recursive: true });
  const { byKey, kept, orphans } = communityEquivalents(rows, onTheirCards(equivalents.lines, checked, rows));
  // a warning in the pull request's checks, never an error: a contributor's join may leave one
  for (const o of orphans) console.log(`::warning::equivalents/${o.lang}: ${o.headword} "${o.value}" names no card; move it to the card its words joined`);
  const headwords = new Set(rows.map((row) => row.headword));
  const originLines = onTheirCards(etymologies.lines, checked, rows);
  const origins = originLines.filter((line) => headwords.has(line.headword));
  for (const o of originLines) if (!headwords.has(o.headword)) console.log(`::warning::etymologies/: ${o.headword} "${o.lang} ${o.word}" names no card; move it to the card its words joined`);
  // community data only: neither 教典's origins nor those read off a kana spelling
  const givenOrigins = Map.groupBy(origins, (line) => line.headword);
  const originsByKey = new Map(rows.map((row) => [row.key, (givenOrigins.get(row.headword) ?? []).map(({ lang, word }) => [lang, word])]));
  await writeFile(join(outDir, 'dictionary.csv'), toCsv(community, byKey, originsByKey));
  await writeFile(join(outDir, RESPELLED_FILE), JSON.stringify(respelledReadings(official.readings)));
  // orderRows puts the untouched rows last, so `rows` is already the order the site loads them in
  const loadOrder = withEtymologies(withEquivalents(rows, cardEquivalents(official.equivalents, kept)), cardEtymologies(rows, official.etymologies, origins));
  const attested = loadOrder.filter((row) => !isUntouched(row)).map((row) => searchRow(row, romanize));
  // packed (lib/official.js); the site unpacks them (site/data.js)
  const unattested = loadOrder.filter(isUntouched).map((row) => packOfficialRow({ ...row, ...romanize?.(row.tl) }));
  await writeFile(join(outDir, 'search.json'), `${JSON.stringify(attested)}\n`);
  await writeFile(join(outDir, 'official.json'), `${JSON.stringify(unattested)}\n`);
  const quoted = quotedExamples(rows, official.quotable);
  // a card whose own examples all came from edits quotes none
  for (const { headword } of official.examples) quoted.delete(headword);
  const relations = await cardRelations(rows, official.relations);
  const counts = officialCounts(official.equivalents);
  const definitions = cardDefinitions(official.definitions);
  const extras = new Map([...new Set([relations, counts, definitions].flatMap((fields) => [...fields.keys()]))].map((headword) => [headword, { ...relations.get(headword), ...counts.get(headword), ...definitions.get(headword) }]));
  await writeCards(outDir, loadOrder, [...attested, ...unattested], examplesByHeadword(official.examples, quoted), extras);
  // an edited reference word is a row now, whatever it is respelled to
  const edited = new Set(official.readings.filter(isReferenceReading).map(({ headword }) => headword));
  const originals = imported.readings.filter(({ key }) => edited.has(key));
  const reference = buildReference(readings, new Set([...rows, ...originals].map((row) => pairText(row.hanji, row.tl))));
  await writeReferenceShards(outDir, [...reference.rows, ...originals.map(({ hanji, tl, sources: [{ source }] }) => ({ hanji, tl, source }))]);
  const packed = orderReference(reference.rows).map((row) => packReferenceRow({ ...row, ...romanize?.(row.tl) }));
  await writeFile(join(outDir, REFERENCE_FILE), `${JSON.stringify(packed)}\n`);
  console.log(`compile: ${referenceSummary(reference)}`);
  console.log(`compile: 教典 例句 quoted on ${quoted.size} cards without examples`);
  console.log(`compile: ${count} entry files + ${official.readings.length} official readings → ${attested.length} + ${unattested.length} rows in dist/`);
  return { checked, rows, imported: imported.readings };
}

if (import.meta.main && !(await compile(process.cwd()))) process.exitCode = 1;
