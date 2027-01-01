// The official snapshot (roadmap § Official base words): read-only readings from the official
// dictionaries, kept under their own licences in official/<hh>.jsonl, one JSON line per reading.
// Used by the importer and CI; compile, the Worker and the site follow (roadmap O2–O4), so it uses
// WebCrypto and TextEncoder only.

import { TAG_NAMES, withoutCoveredGroups } from '../site/tags.js';
import { checkJsonl } from './jsonl.js';
import { ACCENT_OTHER, ACCENTS, checkText, entryKey, exampleIssues, hash16, isHeadwordId, issue, issueText, readingIssues } from './entry.js';
import { EQUIVALENT_LANGS, EQUIVALENT_LIMIT } from './equivalents.js';
import { originIssues } from './etymologies.js';

export const OFFICIAL_DIR = 'official';

const BY_ND_3_TW = 'https://creativecommons.org/licenses/by-nd/3.0/tw/';

// Sources in priority order: a reading two sources share takes the first one's headword. `id`: the
// upstream ID's shape — 教典's 詞目id, 台語新詞's scrape id, 學科術語's 序號-<word number in its row>,
// 工藝詞庫's entriesBaseId (A1001; B1015-2 for the second of a cell's synonyms).
// `short`: the two-character name word cards show (maintainer 2026-12-02); `name` the full one.
// `page(id)`: where one reading is published (教典 has a page per 詞目id; the others, their site).
// Licences: TaigiKeyboard dictionary/docs/SOURCES.md; stti (2026-11-30) and kungge (CC BY-NC, maintainer
// 2026-12-04, replacing BY-ND of 2026-12-01) per the maintainer. Kept as
// the record of each source's terms; the site links them once, from the homepage footer.
export const OFFICIAL_SOURCES = Object.freeze({
  kautian: {
    name: '教典',
    short: '教典',
    licence: 'CC BY-ND 3.0 TW',
    licenceUrl: BY_ND_3_TW,
    id: /^[1-9]\d{0,8}$/,
    page: (id) => `https://sutian.moe.edu.tw/zh-hant/su/${id}/`,
  },
  taigitv: {
    name: '台語新詞辭庫',
    short: '新詞',
    licence: 'CC BY 4.0',
    licenceUrl: 'https://creativecommons.org/licenses/by/4.0/',
    id: /^[1-9]\d{0,8}$/,
    page: () => 'https://www.taigitv.org.tw/taigi-words',
  },
  stti: {
    name: '學科術語辭典',
    short: '術語',
    licence: 'CC BY-ND 3.0 TW',
    licenceUrl: BY_ND_3_TW,
    id: /^[1-9]\d{0,8}-[1-9]\d?$/,
    page: () => 'https://terms.naer.edu.tw/',
  },
  kungge: {
    name: '工藝詞庫',
    short: '工藝',
    licence: 'CC BY-NC 4.0',
    licenceUrl: 'https://creativecommons.org/licenses/by-nc/4.0/',
    id: /^[A-Z]\d{4}(-[1-9])?$/,
    page: () => 'https://kanggesu.ntcri.gov.tw/NTCRI_TaigiWebSite',
  },
});
export const SOURCE_ORDER = Object.freeze(Object.keys(OFFICIAL_SOURCES));

// The ten accents of 教典's 語音差異 sheet (其他 is the community's free-text choice).
export const OFFICIAL_ACCENTS = Object.freeze(ACCENTS.filter((a) => a !== ACCENT_OTHER));

// 教典's sheets of a 詞目's colloquial and contracted readings (roadmap § 俗唸作, 合音唸作 and 例句).
export const OFFICIAL_VARIANTS = Object.freeze(['俗唸作', '合音唸作']);

// Every line has exactly these keys, in this order (`tags`: the site tags its source's categories map
// to, scripts/official-tags.js), then `otherAccents` when it has any: the
// accents another 教典 詞目's 語音差異 gives this same spelling, [{ source, id, accents }] (roadmap §
// Official base words, Import rules), then `variant` when its 教典 詞目 lists the reading as one of
// OFFICIAL_VARIANTS, then `main: true` when it is its 教典 詞目's own reading (the first 羅馬字 of
// the 詞目 sheet's cell, 教典's 主音讀), which word cards put first (maintainer 2026-12-03).
const LINE_FIELDS = Object.freeze(['key', 'hanji', 'tl', 'headword', 'sources', 'accents', 'tags']);
const OTHER_FIELD = 'otherAccents';
const VARIANT_FIELD = 'variant';
const MAIN_FIELD = 'main';
const OPTIONAL_FIELDS = Object.freeze([OTHER_FIELD, VARIANT_FIELD, MAIN_FIELD]);

// 教典's 例句 by headword (roadmap § 俗唸作, 合音唸作 and 例句): one line per headword,
// { headword, source, id, examples: [{ hanji, tl }] }, sorted by headword.
export const EXAMPLES_PATH = `${OFFICIAL_DIR}/examples.jsonl`;
const EXAMPLE_LINE_FIELDS = 'headword,source,id,examples';
// the longest 教典 例句 Tâi-lô is 451 characters (2026-12-02)
const OFFICIAL_EXAMPLE_LIMIT = 1000;
// The official dictionaries' Mandarin by headword (roadmap § Equivalents): one line per upstream word
// on a headword, { headword, source, id, values }, sorted by headword, source order, then id (code-unit order).
export const OFFICIAL_EQUIVALENTS_PATH = `${OFFICIAL_DIR}/equivalents.jsonl`;
const EQUIVALENT_LINE_FIELDS = 'headword,source,id,values';
export const serializeOfficialEquivalent = ({ headword, source, id, values }) => JSON.stringify({ headword, source, id, values });
// code-unit order of headword, source rank, id
export const officialEquivalentOrder = (line) => `${line.headword}\n${SOURCE_ORDER.indexOf(line.source)}\n${line.id}`;
// Where 教典's 解說 says a word was borrowed from (roadmap § Etymology), and its 近義 / 反義 (roadmap §
// Synonyms and antonyms): one line per 詞目, sorted by headword. An origin is { lang, word }, `word`
// empty where 教典 names the language alone; synonyms and antonyms are 詞目id, in 教典's order.
export const OFFICIAL_ETYMOLOGIES_PATH = `${OFFICIAL_DIR}/etymologies.jsonl`;
export const RELATIONS_PATH = `${OFFICIAL_DIR}/relations.jsonl`;
export const RELATION_KINDS = Object.freeze(['synonyms', 'antonyms']);
export const serializeOfficialEtymology = ({ headword, source, id, origins }) =>
  JSON.stringify({ headword, source, id, origins: origins.map(({ lang, word }) => ({ lang, word })) });
export const serializeRelations = ({ headword, source, id, synonyms, antonyms }) => JSON.stringify({ headword, source, id, synonyms, antonyms });
// 教典's 解說 (roadmap § 教典 definitions): one line per 詞目 on a headword, in officialEquivalentOrder, its
// 義項 in 教典's order as { pos, text }, `pos` (詞性) empty where 教典 gives none. A headword has several
// lines where another 詞目 is spelled and read the same (閣 koh 10906, 10907).
export const DEFINITIONS_PATH = `${OFFICIAL_DIR}/definitions.jsonl`;
// the longest 教典 解說 is 280 characters (2027-01-02)
const DEFINITION_LIMIT = 1000;
const DEFINITION_LINE_FIELDS = 'headword,source,id,definitions';
export const serializeDefinitions = ({ headword, source, id, definitions }) =>
  JSON.stringify({ headword, source, id, definitions: definitions.map(({ pos, text }) => ({ pos, text })) });
const KEY_RE = /^[0-9a-f]{16}$/;
const SHARD_RE = new RegExp(`^${OFFICIAL_DIR}/([0-9a-f]{2})\\.jsonl$`);

export const shardPath = (key) => `${OFFICIAL_DIR}/${key.slice(0, 2)}.jsonl`;

// How a join or a discussion names an official reading (the site sends it, the Worker reads it):
// `official/<key>`; readingKey gives the key back, or null for anything else.
const READING_PATH_RE = new RegExp(`^${OFFICIAL_DIR}/([0-9a-f]{16})$`);
export const readingPath = (key) => `${OFFICIAL_DIR}/${key}`;
export const readingKey = (path) => (typeof path === 'string' ? READING_PATH_RE.exec(path)?.[1] ?? null : null);
// `official/<hh>.jsonl` → "hh", else null
export const shardOf = (path) => SHARD_RE.exec(path)?.[1] ?? null;

// A headword ID from its source and upstream ID, stable across refreshes.
export const officialHeadword = (source, id) => hash16(`${source}\n${id}`);

// One reading as its snapshot line (no newline).
export function serializeReading(reading) {
  const ordered = {};
  for (const field of LINE_FIELDS) ordered[field] = reading[field];
  if (reading[OTHER_FIELD]?.length > 0) ordered[OTHER_FIELD] = reading[OTHER_FIELD];
  if (reading[VARIANT_FIELD]) ordered[VARIANT_FIELD] = reading[VARIANT_FIELD];
  if (reading[MAIN_FIELD]) ordered[MAIN_FIELD] = reading[MAIN_FIELD];
  return JSON.stringify(ordered);
}

// One headword's examples as their examples.jsonl line (no newline).
export const serializeExamples = ({ headword, source, id, examples }) =>
  JSON.stringify({ headword, source, id, examples });

// The 教典 詞目id a reading's official sources name ([{ source, id }], lib/official.js lines).
export const kautianIds = (sources = []) => sources.filter((s) => s.source === 'kautian').map((s) => s.id);

const increasing = (ranks) => ranks.every((rank, i) => i === 0 || rank > ranks[i - 1]);
const sourceShaped = (s) => s !== null && typeof s === 'object' && Object.keys(s).join() === 'source,id' && typeof s.id === 'string' && OFFICIAL_SOURCES[s.source].id.test(s.id);

// `sources` errors, then the headword recomputed from the first source.
async function sourcesErrors(sources, headword) {
  if (!Array.isArray(sources) || sources.length === 0) return ['sources: must be a non-empty array'];
  const ranks = sources.map((s) => SOURCE_ORDER.indexOf(s?.source));
  if (ranks.includes(-1)) return [`sources: unknown source (known: ${SOURCE_ORDER.join(', ')})`];
  if (!sources.every(sourceShaped)) return ['sources: each must be { source, id } with an id of its source\'s shape'];
  if (!increasing(ranks)) return [`sources: distinct, in the order ${SOURCE_ORDER.join(', ')}`];
  if (!isHeadwordId(headword)) return [issueText(issue('headword', 'not_headword_id'))];
  return headword === (await officialHeadword(sources[0].source, sources[0].id)) ? [] : ['headword: must be the first source\'s headword ID'];
}

function accentsErrors(accents, field = 'accents') {
  if (!Array.isArray(accents) || !accents.every((a) => OFFICIAL_ACCENTS.includes(a))) return [`${field}: only ${OFFICIAL_ACCENTS.join(', ')}`];
  return increasing(accents.map((a) => OFFICIAL_ACCENTS.indexOf(a))) ? [] : [`${field}: distinct, in the dictionary's order`];
}

function tagsErrors(tags) {
  if (!Array.isArray(tags) || !tags.every((tag) => TAG_NAMES.includes(tag))) return ['tags: only the site\'s tags (site/tags.js)'];
  if (!increasing(tags.map((tag) => TAG_NAMES.indexOf(tag)))) return ['tags: distinct, in the site\'s order'];
  return withoutCoveredGroups(tags).length === tags.length ? [] : ['tags: no group beside its own child'];
}

// `otherAccents` errors: present only when non-empty; each another 教典 詞目 than the line's own,
// with accents, in 詞目id order.
const numeric = new Intl.Collator('en', { numeric: true });
function otherAccentsErrors(others, sources) {
  if (others === undefined) return [];
  const shaped = (o) => o !== null && typeof o === 'object' && Object.keys(o).join() === 'source,id,accents' && o.source === 'kautian' && typeof o.id === 'string' && OFFICIAL_SOURCES.kautian.id.test(o.id) && Array.isArray(o.accents);
  if (!Array.isArray(others) || others.length === 0 || !others.every(shaped)) return [`${OTHER_FIELD}: when present, a non-empty array of { source: "kautian", id, accents }`];
  const own = sources?.[0];
  if (own?.source !== 'kautian') return [`${OTHER_FIELD}: only on a line whose headword is a 教典 詞目`];
  if (others.some((o) => own?.source === o.source && own?.id === o.id)) return [`${OTHER_FIELD}: must name other words than the line's headword`];
  if (!others.every((o, i) => i === 0 || numeric.compare(o.id, others[i - 1].id) > 0)) return [`${OTHER_FIELD}: distinct, in 詞目id order`];
  return others.flatMap((o) => (o.accents.length === 0 ? [`${OTHER_FIELD}: accents must be non-empty`] : accentsErrors(o.accents, `${OTHER_FIELD}.accents`)));
}

const kautianOnlyErrors = (field, sources) => (sources?.[0]?.source === 'kautian' ? [] : [`${field}: only on a line whose headword is a 教典 詞目`]);

function variantErrors(variant, sources) {
  if (variant === undefined) return [];
  if (!OFFICIAL_VARIANTS.includes(variant)) return [`${VARIANT_FIELD}: when present, one of ${OFFICIAL_VARIANTS.join(', ')}`];
  return kautianOnlyErrors(VARIANT_FIELD, sources);
}

// a 詞目's own reading is no 俗唸作 / 合音唸作 of it (scripts/import-official.js mergeGroups)
function mainErrors(main, sources, variant) {
  if (main === undefined) return [];
  if (main !== true) return [`${MAIN_FIELD}: when present, true`];
  if (variant !== undefined) return [`${MAIN_FIELD}: not beside ${VARIANT_FIELD}`];
  return kautianOnlyErrors(MAIN_FIELD, sources);
}

// Issues of one parsed line, the key and headword recomputed; English lines, as CI prints them.
async function officialLineErrors(reading) {
  if (reading === null || typeof reading !== 'object' || Array.isArray(reading)) return ['line: must be a JSON object'];
  const fields = Object.keys(reading);
  if (fields.join() !== [...LINE_FIELDS, ...OPTIONAL_FIELDS.filter((f) => fields.includes(f))].join()) {
    return [`line: fields must be ${LINE_FIELDS.join(', ')} in that order (then ${OPTIONAL_FIELDS.join(', ')} when present)`];
  }
  const textErrors = readingIssues(reading).map(issueText);
  const keyOk = textErrors.length === 0 && KEY_RE.test(reading.key) && reading.key === (await entryKey(reading.hanji, reading.tl));
  return [
    ...textErrors,
    ...(await sourcesErrors(reading.sources, reading.headword)),
    ...accentsErrors(reading.accents),
    ...tagsErrors(reading.tags),
    ...otherAccentsErrors(reading[OTHER_FIELD], reading.sources),
    ...variantErrors(reading[VARIANT_FIELD], reading.sources),
    ...mainErrors(reading[MAIN_FIELD], reading.sources, reading[VARIANT_FIELD]),
    ...(keyOk || textErrors.length > 0 ? [] : ['key: must be the entry key of hanji and tl']),
  ];
}

// One shard's text → { readings, errors }: canonical lines, sorted by key, each in its own shard.
export async function checkShard(path, text) {
  const hh = shardOf(path);
  if (hh === null) return { readings: [], errors: [`${path}: not of the form ${OFFICIAL_DIR}/<hh>.jsonl`] };
  const { items, errors } = await checkJsonl(path, text, {
    lineErrors: async (reading) => {
      const found = await officialLineErrors(reading);
      return found.length === 0 && !reading.key.startsWith(hh) ? [`key: belongs in ${shardPath(reading.key)}`] : found;
    },
    serialize: serializeReading,
    order: (reading) => reading.key,
    orderMessage: 'key: lines sorted by key, each key once',
  });
  return { readings: items, errors };
}

// examples.jsonl's text → { examples (parsed lines), errors }: canonical lines sorted by headword,
// each a headword some reading has (`headwords`, a Set) with its 教典 詞目 and examples.
export async function checkExamplesFile(text, headwords) {
  const { items, errors } = await checkJsonl(EXAMPLES_PATH, text, {
    lineErrors: (line) => examplesLineErrors(line, headwords),
    serialize: serializeExamples,
    order: (line) => line.headword,
    orderMessage: 'headword: lines sorted by headword, each headword once',
  });
  return { examples: items, errors };
}

function officialEquivalentErrors(line, headwords) {
  if (line === null || typeof line !== 'object' || Object.keys(line).join() !== EQUIVALENT_LINE_FIELDS) return [`line: fields must be ${EQUIVALENT_LINE_FIELDS}`];
  if (!SOURCE_ORDER.includes(line.source) || !sourceShaped({ source: line.source, id: line.id })) return ['source, id: must name an upstream word of a known source'];
  if (!headwords.has(line.headword)) return ['headword: no official reading has it'];
  const { values } = line;
  if (!Array.isArray(values) || values.length === 0) return ['values: must be a non-empty array'];
  const issues = [];
  values.forEach((value, i) => checkText(issues, `values[${i}]`, value, { required: true, limit: EQUIVALENT_LIMIT }));
  if (new Set(values).size !== values.length) issues.push(issue('values', 'duplicate'));
  return issues.map(issueText);
}

// official/equivalents.jsonl's text → { equivalents (parsed lines), errors }: canonical lines in
// officialEquivalentOrder, each on a headword some reading has (`headwords`, a Set).
export async function checkOfficialEquivalentsFile(text, headwords) {
  const { items, errors } = await checkJsonl(OFFICIAL_EQUIVALENTS_PATH, text, {
    lineErrors: (line) => officialEquivalentErrors(line, headwords),
    serialize: serializeOfficialEquivalent,
    order: officialEquivalentOrder,
    orderMessage: 'line: sorted by headword, source, id, each once',
  });
  return { equivalents: items, errors };
}

// A line's own errors when it is not { headword, source, id, …`fields` } of a 教典 詞目 heading some
// reading (`headwords`, a Set).
async function kautianLineErrors(line, fields, headwords) {
  if (line === null || typeof line !== 'object' || Object.keys(line).join() !== fields) return [`line: fields must be ${fields}`];
  const { headword, source, id } = line;
  if (source !== 'kautian' || typeof id !== 'string' || !OFFICIAL_SOURCES.kautian.id.test(id)) return ['source, id: must name a 教典 詞目'];
  if (headword !== (await officialHeadword(source, id))) return ['headword: must be the 詞目\'s headword ID'];
  return headwords.has(headword) ? [] : ['headword: no official reading has it'];
}

async function examplesLineErrors(line, headwords) {
  const found = await kautianLineErrors(line, EXAMPLE_LINE_FIELDS, headwords);
  if (found.length > 0) return found;
  const { examples } = line;
  if (!Array.isArray(examples) || examples.length === 0) return ['examples: must be a non-empty array'];
  return examples.flatMap((example, i) => exampleIssues(`examples[${i}]`, example, OFFICIAL_EXAMPLE_LIMIT).map(issueText));
}

async function etymologyLineErrors(line, headwords) {
  const found = await kautianLineErrors(line, 'headword,source,id,origins', headwords);
  if (found.length > 0) return found;
  const { origins } = line;
  if (!Array.isArray(origins) || origins.length === 0) return ['origins: must be a non-empty array'];
  if (!origins.every((origin) => origin !== null && typeof origin === 'object' && Object.keys(origin).join() === 'lang,word')) return ['origins: each must be { lang, word }'];
  if (new Set(origins.map(({ lang, word }) => `${lang}\n${word}`)).size !== origins.length) return ['origins: each once'];
  return origins.flatMap((origin) => originIssues(origin, { needsWord: false }).map(issueText));
}

async function relationsLineErrors(line, headwords) {
  const found = await kautianLineErrors(line, ['headword', 'source', 'id', ...RELATION_KINDS].join(), headwords);
  if (found.length > 0) return found;
  if (RELATION_KINDS.every((kind) => line[kind]?.length === 0)) return ['line: needs a synonym or an antonym'];
  const errors = [];
  for (const kind of RELATION_KINDS) {
    const list = line[kind];
    if (!Array.isArray(list) || !list.every((id) => typeof id === 'string' && OFFICIAL_SOURCES.kautian.id.test(id))) errors.push(`${kind}: must be an array of 詞目id`);
    else if (new Set(list).size !== list.length || list.includes(line.id)) errors.push(`${kind}: other 詞目, each once`);
    else for (const id of list) if (!headwords.has(await officialHeadword('kautian', id))) errors.push(`${kind}: no official reading has 詞目 ${id}`);
  }
  return errors;
}

function definitionsLineErrors(line, headwords) {
  if (line === null || typeof line !== 'object' || Object.keys(line).join() !== DEFINITION_LINE_FIELDS) return [`line: fields must be ${DEFINITION_LINE_FIELDS}`];
  const { headword, source, id, definitions } = line;
  if (source !== 'kautian' || !sourceShaped({ source, id })) return ['source, id: must name a 教典 詞目'];
  if (!headwords.has(headword)) return ['headword: no official reading has it'];
  if (!Array.isArray(definitions) || definitions.length === 0) return ['definitions: must be a non-empty array'];
  if (!definitions.every((definition) => definition !== null && typeof definition === 'object' && Object.keys(definition).join() === 'pos,text')) return ['definitions: each must be { pos, text }'];
  const issues = [];
  definitions.forEach(({ pos, text }, i) => {
    checkText(issues, `definitions[${i}].pos`, pos, { limit: DEFINITION_LIMIT });
    checkText(issues, `definitions[${i}].text`, text, { required: true, limit: DEFINITION_LIMIT });
  });
  return issues.map(issueText);
}

// etymologies.jsonl's and relations.jsonl's text → { items (parsed lines), errors }: canonical lines
// sorted by headword, each a headword some reading has (`headwords`, a Set).
const checkByHeadword = (path, lineErrors, serialize) => (text, headwords) =>
  checkJsonl(path, text, {
    lineErrors: (line) => lineErrors(line, headwords),
    serialize,
    order: (line) => line.headword,
    orderMessage: 'headword: lines sorted by headword, each headword once',
  });
export const checkOfficialEtymologiesFile = checkByHeadword(OFFICIAL_ETYMOLOGIES_PATH, etymologyLineErrors, serializeOfficialEtymology);
export const checkRelationsFile = checkByHeadword(RELATIONS_PATH, relationsLineErrors, serializeRelations);
// definitions.jsonl's, the same but for a headword with several 詞目
export const checkDefinitionsFile = (text, headwords) =>
  checkJsonl(DEFINITIONS_PATH, text, {
    lineErrors: (line) => definitionsLineErrors(line, headwords),
    serialize: serializeDefinitions,
    order: officialEquivalentOrder,
    orderMessage: 'line: sorted by headword, id, each once',
  });

// An unattested official row as official.json stores it (roadmap § Official base words: 1.62 MB
// gzip against 1.71 MB as objects): [key, hanji, tl, headword, "source:id …", "accent …", poj, tps], then
// its other words' accents [[headword, "source:id", "accent …"]], its "tag …" and its variant, each
// only when needed, then its audio source ("kautian", "tts"; roadmap § Word audio) when it has audio, then "1" when it is its 詞目's
// own reading (`main`), then its card's equivalents when it carries them (scripts/compile.js
// withEquivalents) as one "value\nvalue" cell per EQUIVALENT_LANGS language, then its origins
// (withEtymologies) as one "lang word\nlang word" cell. Tags, the variant, audio,
// main, the equivalents, then the origins come last so a page still running older code reads the new file
// (2026-12-01, 2026-12-02, 2026-12-03); the audio cell's change from "1" to its source
// (2026-12-04) costs older code only its speaker buttons until reload.
const packSource = (s) => `${s.source}:${s.id}`;
function unpackSource(text) {
  const at = text.indexOf(':');
  return { source: text.slice(0, at), id: text.slice(at + 1) };
}
export function packOfficialRow({ key, hanji, tl, headword, official, poj = '', tps = '', audio = '', equivalents = {}, etymology = [] }) {
  const row = [key, hanji, tl, headword, official.sources.map(packSource).join(' '), official.accents.join(' '), poj, tps];
  const others = (official.otherAccents ?? []).map((o) => [o.headword, packSource(o), o.accents.join(' ')]);
  // the optional tail, cut after its last non-empty field
  const equivalentCells = EQUIVALENT_LANGS.map((lang) => (equivalents[lang] ?? []).join('\n'));
  const tail = [others, official.tags.join(' '), official.variant ?? '', audio, official.main ? '1' : '', ...equivalentCells, etymology.map(([lang, word]) => `${lang} ${word}`).join('\n')];
  const used = tail.findLastIndex((field) => field.length > 0) + 1;
  return [...row, ...tail.slice(0, used)];
}

// The row back, as search.json holds a row (no attestations: no one has attested it yet).
export function unpackOfficialRow([key, hanji, tl, headword, sources, accents, poj, tps, others = [], tags = '', variant = '', audio = '', main = '', ...cells]) {
  const equivalentCells = cells.slice(0, EQUIVALENT_LANGS.length);
  const etymology = cells[EQUIVALENT_LANGS.length]?.split('\n').map((origin) => [origin.slice(0, origin.indexOf(' ')), origin.slice(origin.indexOf(' ') + 1)]);
  const equivalents = equivalentCells.some(Boolean)
    ? Object.fromEntries(EQUIVALENT_LANGS.flatMap((lang, i) => (equivalentCells[i] ? [[lang, equivalentCells[i].split('\n')]] : [])))
    : null;
  const official = {
    sources: sources.split(' ').map(unpackSource),
    accents: accents === '' ? [] : accents.split(' '),
    tags: tags === '' ? [] : tags.split(' '),
    ...(others.length > 0 && { otherAccents: others.map(([other, source, list]) => ({ headword: other, ...unpackSource(source), accents: list.split(' ') })) }),
    ...(variant !== '' && { variant }),
    ...(main === '1' && { main: true }),
  };
  return { key, hanji, tl, headword, official, poj, tps, ...(audio !== '' && { audio }), ...(equivalents && { equivalents }), ...(etymology && { etymology }), attestations: [] };
}

// A row as a card file stores it (scripts/compile.js writeCards): search.json's object, or official.json's packed array.
export const unpackStoredRow = (row) => (Array.isArray(row) ? unpackOfficialRow(row) : row);

// The reading with `key` from its shard's text, or null: every line starts with its key
// (serializeReading, LINE_FIELDS; CI's checkShard refuses any other form).
export function findReading(text, key) {
  const prefix = `{"key":"${key}"`;
  const start = text.startsWith(prefix) ? 0 : text.indexOf(`\n${prefix}`) + 1;
  if (start === 0 && !text.startsWith(prefix)) return null;
  const end = text.indexOf('\n', start);
  return JSON.parse(text.slice(start, end === -1 ? undefined : end));
}
