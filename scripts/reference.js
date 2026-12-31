import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { applyCorrections } from '../lib/corrections.js';
import { cleanText, entryKey, pairText, readingIssues } from '../lib/entry.js';
import { isReferenceReading, REFERENCE_SOURCES, referenceReading, referenceShard } from '../lib/reference.js';
import { parseCsv } from './import-batch.js';

// Reads the reference dictionaries' raw CSVs (sources/chhoetaigi/, ChhoeTaigiDatabase as
// published) into the rows of dist/reference.json: every reading the site does not already hold
// (roadmap § Reference dictionaries). Called by compile.

export const REFERENCE_DIR = 'sources/chhoetaigi';

// One CSV per source: its Hanji column and its Tâi-lô columns, each a reading of its own
// (台華's KipUnicodeOthers gives one other reading of the row's word). The Mandarin column is not read.
export const REFERENCE_INPUTS = Object.freeze([
  { source: 'taihoa', file: 'ChhoeTaigi_TaihoaSoanntengTuichiautian.csv', hanji: 'HanLoTaibunKip', tl: ['KipUnicode', 'KipUnicodeOthers'] },
  { source: 'sitbut', file: 'ChhoeTaigi_TaioanSitbutMialui.csv', hanji: 'HanLoTaibunPoj', tl: ['KipUnicode'] },
]);

// One input's CSV rows (header first) → readings { source, hanji, tl }, cleaned, in row order.
// The main Tâi-lô column comes in even when empty (buildReference counts it as dropped); an empty
// other-reading cell is no reading. A Hanji cell that only repeats one of the row's Tâi-lô cells
// (ā-khú-lih; bat on a row read bat or pat) is no Hanji. A missing column stops the build: the export's layout changed.
export function referenceReadings(rows, { source, file, hanji: hanjiColumn, tl: tlColumns }) {
  const [header = [], ...body] = rows;
  const column = (name) => {
    const index = header.indexOf(name);
    if (index === -1) throw new Error(`${file}: no column ${name}; the ChhoeTaigiDatabase layout changed`);
    return index;
  };
  const hanjiAt = column(hanjiColumn);
  const tlAt = tlColumns.map(column);
  return body.flatMap((row) => {
    const written = cleanText(row[hanjiAt] ?? '');
    const readings = tlAt.map((at) => cleanText(row[at] ?? ''));
    const hanji = readings.some((tl) => tl !== '' && tl.toLowerCase() === written.toLowerCase()) ? '' : written;
    return readings.filter((tl, i) => i === 0 || tl !== '').map((tl) => ({ source, hanji, tl }));
  });
}


// Readings (in REFERENCE_INPUTS order) → { rows, dropped, known }: `rows` the readings whose pair
// text (lib/entry.js pairText, equal exactly when keys are) is in none of `knownPairs` (the site's
// community and official rows, so a key is in exactly one file), one per pair (the first
// source's), in reading order; `dropped` counts readings (one per source row and Tâi-lô cell)
// failing the entry text rules, by issue; `known` counts readings the site already holds.
export function buildReference(readings, knownPairs) {
  const dropped = {};
  let known = 0;
  const byPair = new Map();
  for (const reading of readings) {
    const [issue] = readingIssues(reading);
    const pair = pairText(reading.hanji, reading.tl);
    if (issue) {
      const reason = `${issue.field} ${issue.code}`;
      dropped[reason] = (dropped[reason] ?? 0) + 1;
    } else if (knownPairs.has(pair)) known++;
    else if (!byPair.has(pair)) byPair.set(pair, reading);
  }
  return { rows: [...byPair.values()], dropped, known };
}

// Every input's readings, read from `root`/REFERENCE_DIR; a missing file stops the build.
export async function readReference(root) {
  const perInput = await Promise.all(
    REFERENCE_INPUTS.map(async (input) => referenceReadings(parseCsv(await readFile(join(root, REFERENCE_DIR, input.file), 'utf8')), input)),
  );
  return perInput.flat();
}

// `corrections` applied to the imported readings (lib/corrections.js applyCorrections) and to the reference
// words they edit → { imported, official, skipped }, `imported` with those words as readings
// (referenceReading). `read()`: every reference reading (readReference), asked only when a correction is of one: its
// headword is then the word's key. A word an import has gained since is that import's, and one whose
// correction does not apply stays a reference word. So does one whose spelling, old or new, contributors
// gave on another card (`community`: their rows, scripts/compile.js groupEntries): an official reading outranks
// their headword, and would take their word off its card.
export async function applyEdits(imported, corrections, community, read) {
  const held = new Set(imported.readings.map(({ key }) => key));
  const ofReference = ({ headword, readings }) => Object.hasOwn(readings, headword) && !held.has(headword);
  const wanted = new Map(corrections.filter(ofReference).map((correction) => [correction.headword, correction.readings[correction.headword]]));
  if (wanted.size === 0) return { imported, ...(await applyCorrections(imported, corrections)) };
  const words = [];
  for (const row of buildReference(await read(), new Set()).rows) {
    const key = await entryKey(row.hanji, row.tl);
    if (wanted.has(key)) words.push(referenceReading(key, row));
  }
  const cardOf = new Map(community.map(({ key, headword }) => [key, headword]));
  const refused = [];
  for (const [headword, { hanji, tl }] of wanted) {
    const keys = [headword, await entryKey(hanji, tl)];
    if (keys.some((key) => (cardOf.get(key) ?? headword) !== headword)) refused.push({ headword, importedKey: headword, reason: `${headword} ${hanji} ${tl}: contributors gave this word on another card` });
  }
  const extended = { ...imported, readings: [...imported.readings, ...words] };
  const { official, skipped } = await applyCorrections(extended, corrections.filter(({ headword }) => !refused.some((each) => each.headword === headword)));
  return {
    imported: extended,
    official: { ...official, readings: official.readings.filter((reading) => !isReferenceReading(reading) || reading.editors) },
    skipped: [...skipped, ...refused],
  };
}

// The files the Worker looks a reference word up in (lib/reference.js referenceShard), all 256
// prefixes: `rows` { hanji, tl, source }, as its source spells them.
export async function writeReferenceShards(outDir, rows) {
  const keyed = await Promise.all(rows.map(async (row) => [await entryKey(row.hanji, row.tl), [row.hanji, row.tl, row.source]]));
  const byFile = Map.groupBy(keyed, ([key]) => referenceShard(key));
  await mkdir(join(outDir, 'reference'), { recursive: true });
  const files = Array.from({ length: 256 }, (_, n) => referenceShard(n.toString(16).padStart(2, '0')));
  await Promise.all(files.map((file) => writeFile(join(outDir, file), JSON.stringify(Object.fromEntries(byFile.get(file) ?? [])))));
}

// A build-log line: rows per source, what was left out and why.
export function referenceSummary({ rows, dropped, known }) {
  const perSource = Object.entries(REFERENCE_SOURCES).map(([source, { name }]) => `${name} ${rows.filter((r) => r.source === source).length}`);
  const reasons = Object.entries(dropped).map(([reason, count]) => `${reason} ${count}`);
  return `${rows.length} reference rows (${perSource.join(', ')}); readings already on the site ${known}; readings dropped: ${reasons.join(', ') || 'none'}`;
}
