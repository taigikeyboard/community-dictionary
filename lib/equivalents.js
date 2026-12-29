import { checkText, cleanText, isHeadwordId, issue, issueText, LOGIN_RE } from './entry.js';
import { checkJsonl } from './jsonl.js';

// The community's equivalents of a card (roadmap § Equivalents): equivalents/<lang>/<hh>.jsonl, one
// line per equivalent { headword, value, source }, keyed by the card's headword (official IDs
// included), sorted by headword, a card's values in the order they were given. Shared by CI, compile, the maintainer's scripts, the
// site's 新詞 form and the Worker.

export const EQUIVALENTS_DIR = 'equivalents';
// BCP 47 tags, as site/strings.js names the site's languages
export const EQUIVALENT_LANGS = Object.freeze(['zh', 'en', 'ja']);
// the longest iTaigi 華語 is 33 characters, the longest official one under 50 (2026-12-03)
export const EQUIVALENT_LIMIT = 50;
// iTaigi's values: a source no GitHub login can spell (a login has no dot)
const ITAIGI_SOURCE = 'itaigi.tw';

const LINE_FIELDS = 'headword,value,source';
const PATH_RE = new RegExp(`^${EQUIVALENTS_DIR}/(${EQUIVALENT_LANGS.join('|')})/([0-9a-f]{2})\\.jsonl$`);

export const equivalentPath = (lang, headword) => `${EQUIVALENTS_DIR}/${lang}/${headword.slice(0, 2)}.jsonl`;
// `equivalents/<lang>/<hh>.jsonl` → { lang, hh }, else null
function parseEquivalentPath(path) {
  const m = PATH_RE.exec(path);
  return m ? { lang: m[1], hh: m[2] } : null;
}

export const serializeEquivalent = ({ headword, value, source }) => JSON.stringify({ headword, value, source });

const pairOf = ({ headword, value }) => `${headword}\n${value}`;

// Lines in the files' order (headword in code-unit order; a card's values as given), each
// (headword, value) once: the first line given keeps its place and source.
export function canonicalEquivalents(lines) {
  const unique = new Map();
  for (const line of lines) {
    const id = pairOf(line);
    if (!unique.has(id)) unique.set(id, { headword: line.headword, value: line.value, source: line.source });
  }
  // the sort is stable, so a card's values keep their order
  return [...unique.values()].sort((a, b) => (a.headword < b.headword ? -1 : a.headword > b.headword ? 1 : 0));
}

// A shard's text (null or '': no such file) as its lines, and lines as a shard's text.
export const parseEquivalentLines = (text) => (text ?? '').split('\n').filter(Boolean).map((line) => JSON.parse(line));
export const equivalentShardText = (lines) => `${lines.map(serializeEquivalent).join('\n')}\n`;

// A shard's text (null: no such file) with `lines` added after their cards' own; a value its headword already has keeps
// the shard's line. → the new text, or null when every line was already there.
export function addEquivalentLines(text, lines) {
  const existing = parseEquivalentLines(text);
  const merged = canonicalEquivalents([...existing, ...lines]);
  return merged.length === existing.length ? null : equivalentShardText(merged);
}

// The 新詞 form (roadmap § Equivalents from the form): at most this many values per language, typed
// in one field and split on 、 , ; ； (a full-width ， belongs to the sentence it is in)
const MAX_FORM_EQUIVALENTS = 10;
const FORM_SEPARATOR_RE = /[、,;；]/;

// Values cleaned, blanks dropped, each once.
const cleanValues = (list) => [...new Set(list.map(cleanText).filter(Boolean))];

// One language's field → its values.
export const splitEquivalents = (text) => cleanValues(text.split(FORM_SEPARATOR_RE));

// A submission's `equivalents` ({ zh?, en?, ja? }, each a list of values; undefined: none) →
// { equivalents: each language's cleaned values, each once, languages with none left out;
// issues: on the fields zh / en / ja, one per kind }. The site and the Worker use this.
export function prepareEquivalents(input = {}) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return { equivalents: {}, issues: [issue('equivalents', 'not_object')] };
  const equivalents = {};
  const issues = [];
  for (const [lang, list] of Object.entries(input)) {
    if (!EQUIVALENT_LANGS.includes(lang)) {
      issues.push(issue(`equivalents.${lang}`, 'unknown_field'));
      continue;
    }
    if (!Array.isArray(list) || !list.every((value) => typeof value === 'string')) {
      issues.push(issue(lang, 'not_string_list'));
      continue;
    }
    const values = cleanValues(list);
    const found = [];
    if (values.length > MAX_FORM_EQUIVALENTS) found.push(issue(lang, 'too_many', { max: MAX_FORM_EQUIVALENTS }));
    for (const value of values) checkText(found, lang, value, { limit: EQUIVALENT_LIMIT });
    // a field with three over-long values says so once
    issues.push(...new Map(found.map((found) => [found.code, found])).values());
    if (values.length > 0) equivalents[lang] = values;
  }
  return { equivalents, issues };
}

// `source`: who wrote the line, for credit only (never permission): a GitHub login at write time or
// ITAIGI_SOURCE.
function lineErrors(line) {
  if (line === null || typeof line !== 'object' || Object.keys(line).join() !== LINE_FIELDS) return [`line: fields must be ${LINE_FIELDS}`];
  const issues = [];
  checkText(issues, 'value', line.value, { required: true, limit: EQUIVALENT_LIMIT });
  const errors = issues.map(issueText);
  if (!isHeadwordId(line.headword)) errors.push(issueText(issue('headword', 'not_headword_id')));
  if (line.source !== ITAIGI_SOURCE && !(typeof line.source === 'string' && LOGIN_RE.test(line.source))) {
    errors.push(`source: must be a GitHub login or ${ITAIGI_SOURCE}`);
  }
  return errors;
}

// One file's text → { lines (each with its lang), errors }: canonical lines sorted by headword,
// each (headword, value) once, each headword in its own shard.
export async function checkEquivalentsFile(path, text) {
  const location = parseEquivalentPath(path);
  if (!location) return { lines: [], errors: [`${path}: not of the form ${EQUIVALENTS_DIR}/<${EQUIVALENT_LANGS.join('|')}>/<hh>.jsonl`] };
  const { items, errors } = await checkJsonl(path, text, {
    lineErrors: (line) => {
      const found = lineErrors(line);
      return found.length === 0 && !line.headword.startsWith(location.hh) ? [`headword: belongs in ${equivalentPath(location.lang, line.headword)}`] : found;
    },
    serialize: serializeEquivalent,
    order: (line) => line.headword,
    unique: pairOf,
    orderMessage: 'line: sorted by headword, each (headword, value) once',
  });
  return { lines: items.map((line) => ({ lang: location.lang, ...line })), errors };
}
