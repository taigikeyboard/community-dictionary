#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { checkText, cleanText, entryKey, issueText, readingIssues } from '../lib/entry.js';
import { EQUIVALENT_LIMIT } from '../lib/equivalents.js';
import { DEFINITIONS_PATH, EXAMPLES_PATH, OFFICIAL_ACCENTS, OFFICIAL_DIR, OFFICIAL_EQUIVALENTS_PATH, OFFICIAL_ETYMOLOGIES_PATH, OFFICIAL_SOURCES, OFFICIAL_VARIANTS, officialEquivalentOrder, officialHeadword, RELATIONS_PATH, serializeDefinitions, serializeExamples, serializeOfficialEquivalent, serializeOfficialEtymology, serializeReading, serializeRelations, shardPath, SOURCE_ORDER } from '../lib/official.js';
import { parseCsv } from './import-batch.js';
import { inTagOrder, kautianTags, kunggeTags, taigitvTags, withWordChild } from './official-tags.js';

// Writes the official snapshot (roadmap § Official base words) from the raw sources, laid out as
// <source>/<file> (TaigiKeyboard's dictionary/sources/official without its data/raw levels):
// official/<hh>.jsonl, official/examples.jsonl (教典 例句 by headword), official/equivalents.jsonl
// (each word's Mandarin by headword), official/etymologies.jsonl and official/relations.jsonl (教典's
// origins, and 近義 / 反義, by headword), official/definitions.jsonl (教典's 解說 by headword), official/sources.json
// (input blob SHAs and row counts, read by the weekly import's fingerprint check) and
// official/dropped.tsv.
//
//   node scripts/import-official.js [<sources dir>] [--force]
//
// <sources dir> defaults to this repository's copy, sources/ (maintainer 2026-12-01).
// --force accepts sheet row counts more than COUNT_TOLERANCE away from the last import's.

// Inputs, relative to the sources directory: each source's raw file as published (maintainer
// 2026-12-01: TaigiKeyboard's cleaned CSVs drop long words and rewrite spellings). The taigitv and
// kungge scrapes are named by their capture time, so they are found by pattern.
export function scrapePath(dir, source) {
  const scrapes = readdirSync(join(dir, source)).filter((name) => /^scrape-.*\.json$/.test(name));
  if (scrapes.length !== 1) throw new Error(`${source}: expected one scrape-*.json, found ${scrapes.length}`);
  return `${source}/${scrapes[0]}`;
}
function inputPaths(dir) {
  return { kautian: 'kautian/kautian.ods', taigitv: scrapePath(dir, 'taigitv'), stti: 'stti/stti.csv', kungge: scrapePath(dir, 'kungge') };
}
const COUNT_TOLERANCE = 0.1;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, OFFICIAL_DIR);

// The git blob SHA of a file's bytes, as the GitHub contents API reports it.
export const gitBlobSha = (bytes) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (text) => text.replace(/&(amp|lt|gt|quot|apos);/g, (_, name) => ENTITIES[name]);

// Markup dropped until none is left: one pass over <a<b>> would leave a tag's remains behind.
function withoutTags(text) {
  let previous;
  do {
    previous = text;
    text = text.replace(/<[^>]+>/g, '');
  } while (text !== previous);
  return text;
}

// A cell's text: paragraphs joined by newlines, <text:s/> as spaces, other markup dropped.
function cellText(inner) {
  return inner
    .split(/<\/text:p>/)
    .filter((p) => p.includes('<text:p'))
    .map((p) => decode(withoutTags(p.replace(/<text:s(?: text:c="(\d+)")?\/>/g, (_, n) => ' '.repeat(Number(n ?? 1))))))
    .join('\n');
}

// content.xml → { sheet name: rows of cell strings }, header row included. A float cell gives its
// office:value (教典's 詞目id has no text); repeated cells are expanded, except a row's last cell
// when empty (an export repeats it to the sheet's width).
export function readOdsSheets(xml, names) {
  const sheets = {};
  for (const name of names) {
    const start = xml.indexOf(`<table:table table:name="${name}"`);
    if (start === -1) throw new Error(`ODS: sheet ${name} is missing; the export layout changed`);
    const body = xml.slice(start, xml.indexOf('</table:table>', start));
    sheets[name] = [...body.matchAll(/<table:table-row[^>]*>(.*?)<\/table:table-row>/gs)].map(([, row]) => {
      const runs = [...row.matchAll(/<table:table-cell([^>]*?)(?:\/>|>(.*?)<\/table:table-cell>)/gs)].map(([, attrs, inner = '']) => ({
        value: /office:value="([^"]*)"/.exec(attrs)?.[1] ?? cellText(inner),
        repeat: Number(/table:number-columns-repeated="(\d+)"/.exec(attrs)?.[1] ?? 1),
      }));
      const last = runs.at(-1);
      if (last?.value === '') last.repeat = 1;
      return runs.flatMap(({ value, repeat }) => Array(repeat).fill(value));
    });
  }
  return sheets;
}

// 教典 markers: 【替】 on Hanji (a substitute character), 【白】/【文】/【俗】 on Tâi-lô.
const MARKER_RE = /【[^】]*】/g;
// a 又唸作 reading that names another word, as 草山's `Iûnn-bîng-suann(陽明山)`: dropped, listed
const OTHER_WORD_RE = /[(（][^)）]*\p{Script=Han}[^)）]*[)）]$/u;
const clean = (text) => cleanText(text.replace(MARKER_RE, ''));
// a 教典 cell without its markers, for other 教典 readers
export { clean as cleanKautianCell };
// a Hanji cell listing forms split by 、 → its first
const firstForm = (hanji) => clean(hanji.split('、')[0]);

const KAUTIAN_SHEETS = ['詞目', '又唸作', ...OFFICIAL_VARIANTS, '語音差異', '詞彙比較'];
// a candidate's `sheet` is its index in KAUTIAN_SHEETS
const HEADWORD_SHEET = KAUTIAN_SHEETS.indexOf('詞目');
const ACCENT_SHEET = KAUTIAN_SHEETS.indexOf('語音差異');
const COMPARED = KAUTIAN_SHEETS.indexOf('詞彙比較');
// read besides the reading sheets (kautianExamples)
const EXAMPLE_SHEET = '例句';
// a 詞彙比較 concept's 第N筆 marker (生瘡（第2筆）); its other notes (父親(面稱)) are kept
const NTH_RE = /\s*[(（]第\d+筆[)）]/gu;
// A Mandarin cell → its distinct values: 新詞, 工藝 and 詞彙比較 list several split by 、 or ；
// (maintainer 2026-12-03: BY-ND cells may be split); 學科's 、 and / are part of one term, so it
// is read whole.
export const mandarinList = (cell) => [...new Set(cell.split(/[、；;]/).map(cleanText).filter(Boolean))];
// a 詞彙比較 cell's usage note, as 柴梳 `tshâ-se(大)` or `（透）中晝`: not part of the word
const NOTE_RE = /^\s*[(（][^)）]*[)）]|[(（][^)）]*[)）]\s*$/gu;
// the leading columns read by position; a changed layout stops the import
const KAUTIAN_HEADERS = {
  詞目: ['詞目id', '詞目類型', '漢字', '羅馬字', '分類'],
  又唸作: ['詞目id', '漢字', '羅馬字'],
  ...Object.fromEntries(OFFICIAL_VARIANTS.map((name) => [name, ['詞目id', '漢字', '羅馬字']])),
  語音差異: ['詞目id', '漢字', ...OFFICIAL_ACCENTS],
  詞彙比較: ['華語詞目id', '華語詞目', '腔', '漢字', '羅馬字'],
};

// 教典 sheets → candidate readings { source, id, hanji, tl, accents, tags }; every reading of a 詞目
// takes the site tags of the 詞目's 分類 (scripts/official-tags.js). 詞目, 又唸作, 俗唸作 and 合音唸作
// cells may list readings split by "/"; the first of a 詞目 cell's readings has `main`. A 語音差異
// accent cell lists them split by commas. A Hanji
// cell listing forms split by 、 keeps its first. `sheet` ranks a reading's claim on a key several
// 詞目id share: 詞目 before 又唸作 before 俗唸作 / 合音唸作 before 語音差異. A 詞彙比較 row (the
// word one accent uses for a Mandarin word, maintainer 2026-12-02) has no 詞目id: it takes the one 詞目 whose Hanji it shares, or none (id '',
// `unowned` says why); mergeReadings ranks it after every other candidate.
export function kautianReadings(sheets) {
  for (const [name, expected] of Object.entries(KAUTIAN_HEADERS)) {
    const header = sheets[name][0].slice(0, expected.length);
    if (header.join() !== expected.join()) throw new Error(`ODS: ${name} columns are ${header.join(', ')}, expected ${expected.join(', ')}`);
  }
  const readings = [];
  const dropped = [];
  const [, ...headwords] = sheets.詞目;
  const tagsOf = new Map(headwords.map(([id, , , , categories = '']) => [id, kautianTags(categories)]));
  const add = (sheet, id, hanji, tl, accents = [], extra = {}) => {
    const reading = { source: 'kautian', sheet, id, hanji: firstForm(hanji), tl: clean(tl), accents, tags: tagsOf.get(id) ?? [], ...extra };
    if (OTHER_WORD_RE.test(reading.tl)) dropped.push({ ...reading, reason: `${KAUTIAN_SHEETS[sheet]}: names another word` });
    else readings.push(reading);
  };
  // the first of a 詞目 cell's readings is its 主音讀 (ke/kue, tsi̍t-ke-hué-á/tsi̍t-ke-hé-á)
  for (const [id, , hanji = '', tl = ''] of headwords) tl.split('/').forEach((part, i) => add(HEADWORD_SHEET, id, hanji, part, [], i === 0 ? { main: true } : {}));
  // a 詞目's other readings: 又唸作, 俗唸作, 合音唸作
  for (const name of ['又唸作', ...OFFICIAL_VARIANTS]) {
    const [, ...rows] = sheets[name];
    for (const [id, hanji = '', tl = ''] of rows) for (const part of tl.split('/')) add(KAUTIAN_SHEETS.indexOf(name), id, hanji, part);
  }
  const [, ...accents] = sheets.語音差異;
  for (const [id, hanji = '', ...cells] of accents) {
    cells.slice(0, OFFICIAL_ACCENTS.length).forEach((cell, i) => {
      for (const part of cell.split(/[,，]/)) if (part.trim() !== '') add(ACCENT_SHEET, id, hanji, part, [OFFICIAL_ACCENTS[i]]);
    });
  }
  // only 詞目 with a reading: one without Tâi-lô (近反義詞不單列詞目者) has no line and no 教典 page
  const idsByHanji = new Map();
  for (const [id, , hanji = '', tl = ''] of headwords) if (tl.trim() !== '') idsByHanji.set(firstForm(hanji), [...(idsByHanji.get(firstForm(hanji)) ?? []), id]);
  const [, ...compared] = sheets.詞彙比較;
  for (const [, concept, accent, noted = '', notedTl = ''] of compared) {
    if (!OFFICIAL_ACCENTS.includes(accent)) throw new Error(`ODS: 詞彙比較 accent ${accent} is not one of the ten; the export layout changed`);
    const [hanji, tl] = [noted, notedTl].map((cell) => cell.replace(NOTE_RE, ''));
    const owners = idsByHanji.get(firstForm(hanji)) ?? [];
    const unowned = owners.length !== 1 && { unowned: owners.length === 0 ? 'no 教典 詞目 has this Hanji' : 'several 教典 詞目 have this Hanji' };
    add(COMPARED, owners.length === 1 ? owners[0] : '', hanji, tl, [accent], { concept, zh: mandarinList(concept.replace(NTH_RE, '')), ...unowned });
  }
  return { readings, dropped };
}

// The 例句 sheet → { examples: lines of official/examples.jsonl, dropped }. A 詞目's examples go to
// its headword, in 義項id then 例句順序 order, when some snapshot line has that headword (`headwords`,
// a Set); a 詞目 heading no line (no Tâi-lô, or every reading kept by a lower 詞目id) has no card to
// show them on, so each of its rows is dropped and listed. The 華語 and audio columns are left out.
export async function kautianExamples(rows, headwords) {
  const expected = ['詞目id', '義項id', '例句順序', '漢字', '羅馬字'];
  checkHeader(EXAMPLE_SHEET, rows, expected);
  const [, ...body] = rows;
  const ordered = body.toSorted((a, b) => ids.compare(a[0], b[0]) || ids.compare(a[1], b[1]) || ids.compare(a[2], b[2]));
  const examples = [];
  const dropped = [];
  const groups = [...Map.groupBy(ordered, (row) => row[0])];
  const headwordOf = await Promise.all(groups.map(([id]) => officialHeadword('kautian', id)));
  for (const [i, [id, group]] of groups.entries()) {
    const headword = headwordOf[i];
    const pairs = group.map(([, , , hanji = '', tl = '']) => ({ hanji: cleanText(hanji), tl: cleanText(tl) }));
    if (headwords.has(headword)) examples.push({ headword, source: 'kautian', id, examples: pairs });
    else dropped.push(...pairs.map((pair) => ({ source: 'kautian', id, ...pair, reason: `${EXAMPLE_SHEET}: no line has this 詞目's headword` })));
  }
  examples.sort(byHeadword);
  return { examples, dropped };
}

// The 義項 sheet: 詞目id, 義項id, 詞性, 解說.
const SENSE_SHEET = '義項';
const SENSE_HEADER = ['詞目id', '義項id', '詞性', '解說'];
// What a 解說 calls a language → its code (lib/etymologies.js ETYMOLOGY_LANGS).
const ORIGIN_LANGS = { 日語: 'ja', 英語: 'en', 華語: 'zh', 客語: 'hak', 荷蘭語: 'nl', 西班牙語: 'es', 葡萄牙語: 'pt', 法語: 'fr', 德語: 'de', 馬來語: 'ms', 印尼語: 'id', 梵語: 'sa' };
// 「借自日語「切手（きって）(kitte)」。」, 「借自英語salmon。」, 「源自日語。」; 麭 names a second language
// behind the first (「借自日語外來語「パン」，來源為葡萄牙語páo。」)
const ORIGIN_RE = new RegExp(`(?:借自|源自|來源為)(${Object.keys(ORIGIN_LANGS).join('|')})([^。，]*)`, 'gu');
// the original word: what 「」 quotes with a reading in brackets right after it, else the plain text
const QUOTED_RE = /「([^」]+)」([(（][^)）]*[)）])?/u;

// A 解說 → the origins it names, [{ lang, word }].
export const originsIn = (sense) =>
  [...sense.matchAll(ORIGIN_RE)].map(([, name, rest]) => {
    const quoted = QUOTED_RE.exec(rest);
    return { lang: ORIGIN_LANGS[name], word: cleanText(quoted ? `${quoted[1]}${quoted[2] ?? ''}` : rest) };
  });

function checkHeader(name, [header], expected) {
  if (header.slice(0, expected.length).join() !== expected.join()) throw new Error(`ODS: ${name} columns are ${header.join(', ')}, expected ${expected.join(', ')}`);
}

const byHeadword = (a, b) => (a.headword < b.headword ? -1 : 1);

// The 義項 sheet → lines of official/etymologies.jsonl, for each 詞目 heading some line (`headwords`, a
// Set) whose 解說 name an origin; an origin several 義項 give is listed once.
export async function kautianEtymologies(rows, headwords) {
  checkHeader(SENSE_SHEET, rows, SENSE_HEADER);
  const byId = new Map();
  for (const [id, , , sense = ''] of rows.slice(1)) {
    for (const origin of originsIn(sense)) byId.set(id, (byId.get(id) ?? new Map()).set(`${origin.lang}\n${origin.word}`, origin));
  }
  const lines = await Promise.all([...byId].map(async ([id, origins]) => ({ headword: await officialHeadword('kautian', id), source: 'kautian', id, origins: [...origins.values()] })));
  return lines.filter((line) => headwords.has(line.headword)).sort(byHeadword);
}

// The 義項 sheet → { definitions: lines of official/definitions.jsonl, dropped }, by 詞目 in 義項id order,
// the text as 教典 has it. A 詞目 heading no line (`headwords`, a Set) is spelled and read as another
// whose line it is (閣 koh 又、再、還 under 閣 koh 樓房): its 解說 go on that card (`cardOf`, 詞目id →
// headword), which would else give that spelling the other word's meaning alone. With no card either
// way, they are listed as dropped.
export async function kautianDefinitions(rows, headwords, cardOf) {
  checkHeader(SENSE_SHEET, rows, SENSE_HEADER);
  const written = rows.slice(1).filter(([, , , text = '']) => cleanText(text) !== '');
  const byId = Map.groupBy(written.toSorted((a, b) => ids.compare(a[1], b[1])), ([id]) => id);
  const definitions = [];
  const dropped = [];
  for (const [id, senses] of byId) {
    const own = await officialHeadword('kautian', id);
    const headword = headwords.has(own) ? own : cardOf.get(id);
    const list = senses.map(([, , pos, text]) => ({ pos: cleanText(pos), text: cleanText(text) }));
    if (headword) definitions.push({ headword, source: 'kautian', id, definitions: list });
    else dropped.push(...list.map(({ text }) => ({ source: 'kautian', id, hanji: text, tl: '', reason: `${SENSE_SHEET}: no card has this 詞目` })));
  }
  definitions.sort((a, b) => (officialEquivalentOrder(a) < officialEquivalentOrder(b) ? -1 : 1));
  return { definitions, dropped };
}

// The card each 詞目's own reading is on (`candidates`, kautianReadings; `readings`, the snapshot's
// lines): 詞目id → headword.
async function cardsOfWords(candidates, readings) {
  const headwordOf = new Map(readings.map(({ key, headword }) => [key, headword]));
  const own = candidates.filter((candidate) => candidate.main && readingIssues(candidate).length === 0);
  return new Map(await Promise.all(own.map(async ({ id, hanji, tl }) => [id, headwordOf.get(await entryKey(hanji, tl))])));
}

// 教典's sheets of 近義 and 反義, between 義項 or 詞目: each names a pair by 義項id or 詞目id.
const RELATION_SHEETS = [['近義', 'synonyms'], ['反義', 'antonyms']].flatMap(([name, kind]) => [
  { sheet: `義項tuì義項${name}`, kind, header: ['義項id', '詞目漢字', '解說', '對應義項id'], bySense: [true, true] },
  { sheet: `義項tuì詞目${name}`, kind, header: ['義項id', '詞目漢字', '解說', '對應詞目id'], bySense: [true, false] },
  { sheet: `詞目tuì詞目${name}`, kind, header: ['詞目id', '詞目漢字', '對應詞目id'], bySense: [false, false] },
]);

// 教典 sheets → lines of official/relations.jsonl. A card does not tell its word's 義項 apart, so a
// 義項's pairs go on its 詞目; a pair with a 詞目 heading no line (近反義詞不單列詞目者 have no
// Tâi-lô, so no card) or with itself is left out.
export async function kautianRelations(sheets, headwords) {
  const wordOf = new Map(sheets[SENSE_SHEET].slice(1).map(([id, sense]) => [sense, id]));
  const headwordOf = new Map(await Promise.all(sheets.詞目.slice(1).map(async ([id]) => [id, await officialHeadword('kautian', id)])));
  const hasCard = (id) => headwords.has(headwordOf.get(id));
  const byId = new Map();
  for (const { sheet, kind, header, bySense } of RELATION_SHEETS) {
    checkHeader(sheet, sheets[sheet], header);
    for (const row of sheets[sheet].slice(1)) {
      const [id, other] = [row[0], row[header.length - 1]].map((cell, i) => (bySense[i] ? wordOf.get(cell) : cell));
      if (id === other || !hasCard(id) || !hasCard(other)) continue;
      const word = byId.get(id) ?? { synonyms: new Set(), antonyms: new Set() };
      word[kind].add(other);
      byId.set(id, word);
    }
  }
  return [...byId]
    .map(([id, { synonyms, antonyms }]) => ({ headword: headwordOf.get(id), source: 'kautian', id, synonyms: [...synonyms], antonyms: [...antonyms] }))
    .sort(byHeadword);
}

const tagsShaped = (tags) => tags === undefined || (Array.isArray(tags) && tags.every((tag) => typeof tag?.title === 'string'));

// 台語新詞's scrape [{ id, title, pn: [Tâi-lô], tags?: [{ title }] }] → candidate readings, spelled as
// published, with the site tags of the word's own tags.
export function taigitvReadings(words) {
  return words.flatMap((word) => {
    if (!Number.isSafeInteger(word?.id) || typeof word.title !== 'string' || !Array.isArray(word.pn) || !word.pn.every((tl) => typeof tl === 'string') || !tagsShaped(word.tags)) {
      throw new Error(`taigitv: unexpected word ${JSON.stringify(word).slice(0, 200)}; the scrape layout changed`);
    }
    const hanji = cleanText(word.title);
    const tags = taigitvTags(word.tags ?? []);
    const zh = mandarinList(typeof word.zh === 'string' ? word.zh : '');
    return word.pn.map((tl) => ({ source: 'taigitv', id: String(word.id), hanji, tl: cleanText(tl), accents: [], tags, zh }));
  });
}

// What one Tâi-lô syllable stands for in Hanji: a Han character or digit, or a run of letters (N極,
// 大gí仔); punctuation stands for none.
export const HANJI_UNIT_RE = /[\p{Script=Han}\d]|\p{Script=Latin}[\p{Script=Latin}\p{M}]*/gu;
export const hanjiUnits = (word) => word.match(HANJI_UNIT_RE)?.length ?? 0;
const syllables = (token) => token.split(/-+/).filter(Boolean).length;

// One stti row's Hanji words (space-separated synonyms, 上游 水頭 溪頭) paired with its Tâi-lô
// tokens: each word takes consecutive tokens whose syllables add up to its units, one or more
// readings per word, in order. Returns [[word index, Tâi-lô]] or null when no pairing fits.
export function pairWords(words, tokens) {
  const units = words.map(hanjiUnits);
  const solve = (word, start, hasReading) => {
    if (start === tokens.length) return word === words.length - 1 && hasReading ? [] : null;
    let sum = 0;
    for (let end = start; end < tokens.length && sum < units[word]; end++) {
      sum += syllables(tokens[end]);
      if (sum !== units[word]) continue;
      const reading = [word, tokens.slice(start, end + 1).join(' ')];
      const rest = (word + 1 < words.length && solve(word + 1, end + 1, false)) || solve(word, end + 1, true);
      return rest && [reading, ...rest];
    }
    return null;
  };
  return solve(0, 0, false);
}

// 學科術語's raw CSV (序號, 學科術語, 臺灣台語詞彙, 臺羅, …) → candidate readings, the term (Mandarin) as
// `zh`, one headword per Hanji word
// (id 序號-n). A cell whose words cannot be paired is one reading as written when it holds one
// word (110 → it it khòng), else dropped.
export function sttiReadings(rows) {
  const [header, ...body] = rows;
  const at = Object.fromEntries(['序號', '學科術語', '臺灣台語詞彙', '臺羅'].map((name) => [name, header.indexOf(name)]));
  const missing = Object.keys(at).filter((name) => at[name] === -1);
  if (missing.length > 0) throw new Error(`stti: CSV header lacks ${missing.join(', ')}; the layout changed`);
  const readings = [];
  const dropped = [];
  for (const row of body) {
    const number = row[at.序號].trim();
    const words = cleanText(row[at.臺灣台語詞彙]).split(/\s+/).filter(Boolean);
    const tokens = cleanText(row[at.臺羅]).split(/\s+/).filter(Boolean);
    const term = cleanText(row[at.學科術語]);
    const reading = (word, tl) => ({ source: 'stti', id: `${number}-${word + 1}`, hanji: words[word] ?? '', tl, accents: [], tags: [], zh: term ? [term] : [] });
    const pairs = pairWords(words, tokens) ?? (words.length <= 1 ? [[0, tokens.join(' ')]] : null);
    if (pairs) readings.push(...pairs.map(([word, tl]) => reading(word, tl)));
    else dropped.push({ source: 'stti', id: number, hanji: words.join(' '), tl: tokens.join(' '), reason: 'stti: Hanji words and Tâi-lô do not pair' });
  }
  return { readings, dropped };
}

// A Tâi-lô cell whose syllables offer alternatives (`siū-jī/lī`, 工藝詞庫) → one reading per
// alternative; several such syllables pair by position (the first with the first). An empty
// alternative (`siū-jī/`, `a / b`) or alternatives in unequal numbers → null.
export function slashReadings(tl) {
  const parts = tl.split(/([\s-]+)/);
  const choices = parts.map((part) => part.split('/'));
  const count = Math.max(...choices.map((c) => c.length));
  const malformed = (c) => (c.length !== 1 && c.length !== count) || (c.length > 1 && c.some((alternative) => alternative.trim() === ''));
  if (choices.some(malformed)) return null;
  return Array.from({ length: count }, (_, i) => choices.map((c) => c[c.length === 1 ? 0 : i]).join(''));
}

// 工藝詞庫's scrape [{ entriesBaseId, taiwaneseCharacters, romanizationSystem, childTypeName, … }] →
// candidate readings, the Mandarin name as `zh` (every synonym takes the cell's whole list); the
// note, audio and pictures stay out.
export function kunggeReadings(words) {
  const readings = [];
  const dropped = [];
  for (const word of words) {
    const fields = [word?.entriesBaseId, word?.taiwaneseCharacters, word?.romanizationSystem, word?.childTypeName];
    if (!fields.every((field) => typeof field === 'string')) {
      throw new Error(`kungge: unexpected word ${JSON.stringify(word).slice(0, 200)}; the scrape layout changed`);
    }
    // a cell may list synonyms split by ；(熏吹；熏斗 / hun-tshue; hun-táu): each its own headword,
    // id <entriesBaseId>-<n> as 學科術語's
    const hanjis = word.taiwaneseCharacters.split(/[;；]/).map(cleanText);
    const tlCells = word.romanizationSystem.split(/[;；]/).map(cleanText);
    const zh = mandarinList(typeof word.chineseCharacters === 'string' ? word.chineseCharacters : '');
    const base = { source: 'kungge', id: word.entriesBaseId, hanji: cleanText(word.taiwaneseCharacters), accents: [], tags: kunggeTags(word), zh };
    if (hanjis.length !== tlCells.length) {
      dropped.push({ ...base, tl: word.romanizationSystem, reason: 'kungge: Hanji and Tâi-lô list different numbers of words' });
      continue;
    }
    hanjis.forEach((hanji, i) => {
      const synonym = { ...base, hanji, ...(hanjis.length > 1 && { id: `${word.entriesBaseId}-${i + 1}` }) };
      const tls = slashReadings(tlCells[i]);
      if (tls) readings.push(...tls.map((tl) => ({ ...synonym, tl })));
      else dropped.push({ ...synonym, tl: tlCells[i], reason: 'kungge: "/" alternatives do not pair' });
    });
  }
  return { readings, dropped };
}

// IDs compare by their numbers: 9 before 10, 100083-2 before 100083-10
export const ids = new Intl.Collator('en', { numeric: true });
// only 教典 candidates carry a `sheet` (its index in KAUTIAN_SHEETS)
const byRank = (a, b) =>
  SOURCE_ORDER.indexOf(a.source) - SOURCE_ORDER.indexOf(b.source)
  || (a.sheet ?? 0) - (b.sheet ?? 0)
  || ids.compare(a.id, b.id);
// one upstream word: a source and its ID
const sameWord = (a, b) => a.source === b.source && a.id === b.id;

// Candidates → { readings (snapshot lines, sorted by key), dropped [{ source, id, hanji, tl, reason }] }.
// Readings with one key merge: the best-ranked candidate (source priority, then 詞目 sheet before
// 又唸作 before 俗唸作 / 合音唸作 before 語音差異, then the lowest ID) gives the spelling and
// headword; sources are a union.
// `accents` are those its own headword's 語音差異 lists for it; a 語音差異 reading of another 詞目
// that is spelled the same keeps its accents apart in `otherAccents` [{ source, id, accents }], so
// they show on that 詞目's card, not on this one (毛 811 宜蘭 moo is not 毛 14664 moo).
async function mergeGroups(candidates, keys) {
  const groups = Map.groupBy(candidates.keys(), (i) => keys[i]);
  return Promise.all([...groups].map(async ([key, indexes]) => {
    const group = indexes.map((i) => candidates[i]).sort(byRank);
    const [best] = group;
    const sources = [];
    for (const { source, id } of group) if (!sources.some((s) => s.source === source)) sources.push({ source, id });
    const accentsOf = (owner) => OFFICIAL_ACCENTS.filter((a) => group.some((c) => sameWord(c, owner) && c.accents.includes(a)));
    const otherAccents = [];
    for (const c of group) {
      if (c.accents.length > 0 && !sameWord(c, best) && !otherAccents.some((o) => sameWord(o, c))) {
        otherAccents.push({ source: c.source, id: c.id, accents: accentsOf(c) });
      }
    }
    // the site tags of every word spelled so (中和 is a 詞目 twice: a district and a station), except
    // another 詞目 whose 語音差異 only happens to spell it so, then the child its Hanji names (WORD_CHILDREN)
    const tags = withWordChild(best.hanji, inTagOrder(group.filter((c) => c.sheet !== ACCENT_SHEET || sameWord(c, best)).flatMap((c) => c.tags)));
    // a 俗唸作 / 合音唸作 reading of the line's own 詞目, unless it is the 詞目's own reading too
    const variant = best.sheet === HEADWORD_SHEET ? undefined : OFFICIAL_VARIANTS.find((name) => group.some((c) => sameWord(c, best) && c.sheet === KAUTIAN_SHEETS.indexOf(name)));
    const reading = { key, hanji: best.hanji, tl: best.tl, headword: await officialHeadword(best.source, best.id), sources, accents: accentsOf(best), tags };
    return { ...reading, ...(otherAccents.length > 0 && { otherAccents }), ...(variant && { variant }), ...(best.main && { main: true }) };
  }));
}

// Candidates → { readings (snapshot lines, sorted by key), dropped [{ source, id, hanji, tl, reason }] }.
// Every candidate but 詞彙比較's merges by key (mergeGroups). A 詞彙比較 row then only adds its
// accent (an accent says where the spelling is used): to the 教典 line holding its key, or, where no
// line holds it, to a new reading of its one 詞目. A row with no 詞目, or on a key only another
// source lists (an accent there would read as that source's), is dropped and listed.
export async function mergeReadings(candidates) {
  const checked = candidates.map((candidate) => ({ candidate, issues: readingIssues(candidate) }));
  const dropped = checked.filter((c) => c.issues.length > 0).map(({ candidate, issues }) => ({ ...candidate, reason: issues.map(issueText).join('; ') }));
  const valid = checked.filter((c) => c.issues.length === 0).map((c) => c.candidate);
  const keys = await Promise.all(valid.map((c) => entryKey(c.hanji, c.tl)));
  const isCompared = (i) => valid[i].sheet === COMPARED;
  const listed = [...valid.keys()].filter((i) => !isCompared(i));
  const readings = await mergeGroups(listed.map((i) => valid[i]), listed.map((i) => keys[i]));
  const lineOf = new Map(readings.map((reading) => [reading.key, reading]));
  const fresh = [];
  for (const i of valid.keys()) {
    if (!isCompared(i)) continue;
    const row = valid[i];
    const line = lineOf.get(keys[i]);
    const drop = (why) => dropped.push({ ...row, reason: `詞彙比較 ${row.concept} ${row.accents[0]}: ${why}` });
    if (line?.sources[0].source === 'kautian') line.accents = OFFICIAL_ACCENTS.filter((a) => line.accents.includes(a) || row.accents.includes(a));
    else if (line) drop(`only ${OFFICIAL_SOURCES[line.sources[0].source].name} lists the reading`);
    else if (row.unowned) drop(row.unowned);
    else fresh.push(i);
  }
  readings.push(...(await mergeGroups(fresh.map((i) => valid[i]), fresh.map((i) => keys[i]))));
  readings.sort((a, b) => (a.key < b.key ? -1 : 1));
  return { readings, dropped };
}

// Candidates' Mandarin (`zh`) → official/equivalents.jsonl lines { headword, source, id, values } in
// officialEquivalentOrder: an upstream word's values go on the headword of the line holding its
// reading's key; a 詞彙比較 concept only where its row's one 詞目 heads that line (else it would name
// another word's card). Values over the limit or not one line are left out and returned as dropped.
export async function officialEquivalents(candidates, readings) {
  const lineOf = new Map(readings.map((reading) => [reading.key, reading]));
  const byWord = new Map();
  const dropped = [];
  for (const candidate of candidates) {
    if (!candidate.zh?.length || readingIssues(candidate).length > 0) continue;
    const line = lineOf.get(await entryKey(candidate.hanji, candidate.tl));
    if (!line) continue;
    if (candidate.sheet === COMPARED && (candidate.id === '' || line.headword !== (await officialHeadword('kautian', candidate.id)))) continue;
    const values = candidate.zh.filter((value) => {
      const issues = [];
      checkText(issues, 'value', value, { limit: EQUIVALENT_LIMIT });
      if (issues.length > 0) dropped.push({ ...candidate, reason: `華語 ${value}: ${issues.map(issueText).join('; ')}` });
      return issues.length === 0;
    });
    if (values.length === 0) continue;
    const wordOnHeadword = `${line.headword}\n${candidate.source}\n${candidate.id}`;
    const word = byWord.get(wordOnHeadword) ?? { headword: line.headword, source: candidate.source, id: candidate.id, values: [] };
    word.values = [...new Set([...word.values, ...values])];
    byWord.set(wordOnHeadword, word);
  }
  const sorted = [...byWord.values()].map((word) => [officialEquivalentOrder(word), word]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return { equivalents: sorted.map(([, word]) => word), dropped };
}

// Row counts per input, compared with the last import's so a changed export layout stops the run.
export function countErrors(previous, counts) {
  const errors = [];
  for (const [name, count] of Object.entries(counts)) {
    const before = previous?.[name];
    if (before && Math.abs(count - before) > before * COUNT_TOLERANCE) errors.push(`${name}: ${count} rows, last import had ${before}`);
  }
  return errors;
}

// read besides the reading sheets, for the files keyed by headword
const CARD_SHEETS = [EXAMPLE_SHEET, SENSE_SHEET, ...RELATION_SHEETS.map(({ sheet }) => sheet)];

export const tsvCell = (value) => String(value).replace(/[\t\n]/g, ' ');

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { force: { type: 'boolean' } } });
  const [dir = join(ROOT, 'sources')] = positionals;
  const inputs = inputPaths(dir);
  const bytes = Object.fromEntries(Object.entries(inputs).map(([source, path]) => [source, readFileSync(join(dir, path))]));

  const xml = execFileSync('unzip', ['-p', join(dir, inputs.kautian), 'content.xml'], { maxBuffer: 512 * 1024 * 1024 }).toString('utf8');
  const sheets = readOdsSheets(xml, [...KAUTIAN_SHEETS, ...CARD_SHEETS]);
  const taigitvWords = JSON.parse(bytes.taigitv.toString('utf8'));
  const sttiRows = parseCsv(bytes.stti.toString('utf8'));
  const kunggeWords = JSON.parse(bytes.kungge.toString('utf8'));
  const counts = {
    ...Object.fromEntries([...KAUTIAN_SHEETS, ...CARD_SHEETS].map((name) => [`kautian ${name}`, sheets[name].length - 1])),
    taigitv: taigitvWords.length,
    stti: sttiRows.length - 1,
    kungge: kunggeWords.length,
  };

  const statePath = join(OUT, 'sources.json');
  const previous = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : null;
  const countProblems = countErrors(previous?.counts, counts);
  if (countProblems.length > 0 && !values.force) {
    throw new Error(`row counts moved more than ${COUNT_TOLERANCE * 100}% (rerun with --force if the change is real):\n${countProblems.join('\n')}`);
  }

  const kautian = kautianReadings(sheets);
  const stti = sttiReadings(sttiRows);
  const kungge = kunggeReadings(kunggeWords);
  const candidates = [...kautian.readings, ...taigitvReadings(taigitvWords), ...stti.readings, ...kungge.readings];
  const merged = await mergeReadings(candidates);
  const { readings } = merged;
  const mandarin = await officialEquivalents(candidates, readings);
  const headwords = new Set(readings.map((r) => r.headword));
  const examples = await kautianExamples(sheets[EXAMPLE_SHEET], headwords);
  const etymologies = await kautianEtymologies(sheets[SENSE_SHEET], headwords);
  const relations = await kautianRelations(sheets, headwords);
  const definitions = await kautianDefinitions(sheets[SENSE_SHEET], headwords, await cardsOfWords(kautian.readings, readings));
  const dropped = [...kautian.dropped, ...stti.dropped, ...kungge.dropped, ...merged.dropped, ...examples.dropped, ...definitions.dropped, ...mandarin.dropped];

  for (const name of readdirSync(OUT)) if (name.endsWith('.jsonl')) rmSync(join(OUT, name));
  const shards = Map.groupBy(readings, (r) => shardPath(r.key));
  for (const [path, lines] of shards) writeFileSync(join(ROOT, path), lines.map((r) => `${serializeReading(r)}\n`).join(''));
  writeFileSync(join(ROOT, EXAMPLES_PATH), examples.examples.map((e) => `${serializeExamples(e)}\n`).join(''));
  writeFileSync(join(ROOT, OFFICIAL_EQUIVALENTS_PATH), mandarin.equivalents.map((e) => `${serializeOfficialEquivalent(e)}\n`).join(''));
  writeFileSync(join(ROOT, OFFICIAL_ETYMOLOGIES_PATH), etymologies.map((e) => `${serializeOfficialEtymology(e)}\n`).join(''));
  writeFileSync(join(ROOT, RELATIONS_PATH), relations.map((r) => `${serializeRelations(r)}\n`).join(''));
  writeFileSync(join(ROOT, DEFINITIONS_PATH), definitions.definitions.map((d) => `${serializeDefinitions(d)}\n`).join(''));

  const blobs = Object.fromEntries(Object.entries(inputs).map(([source, path]) => [source, { path, blob: gitBlobSha(bytes[source]) }]));
  writeFileSync(statePath, `${JSON.stringify({ inputs: blobs, counts }, null, 2)}\n`);
  const droppedLines = dropped
    .sort(byRank)
    .map((d) => [d.source, d.id, d.hanji, d.tl, d.reason].map(tsvCell).join('\t'));
  writeFileSync(join(OUT, 'dropped.tsv'), `${['source\tid\thanji\ttl\treason', ...droppedLines].join('\n')}\n`);

  const perSource = Object.fromEntries(SOURCE_ORDER.map((s) => [s, readings.filter((r) => r.sources[0].source === s).length]));
  console.log(`official: ${mandarin.equivalents.length} Mandarin lines on ${new Set(mandarin.equivalents.map((e) => e.headword)).size} headwords`);
  console.log(`official: ${etymologies.length} headwords with an origin, ${relations.length} with 近義 or 反義, ${new Set(definitions.definitions.map((d) => d.headword)).size} with 解說`);
  console.log(`official: ${readings.length} readings in ${shards.size} shards (${Object.entries(perSource).map(([s, n]) => `${s} ${n}`).join(', ')}), ${dropped.length} dropped`);
}

if (import.meta.main) await main();
