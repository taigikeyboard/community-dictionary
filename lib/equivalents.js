import { cardLines } from './card-lines.js';
import { checkText, cleanText, isHeadwordId, issue, issueText, LOGIN_RE } from './entry.js';
import { checkJsonl } from './jsonl.js';

// The community's equivalents of a card (roadmap § Equivalents): equivalents/<lang>/<hh>.jsonl, one
// line per equivalent { headword, value, source }, keyed by the card's headword (official IDs
// included), sorted by headword, a card's values in the order they were given. Shared by CI, compile, the maintainer's scripts, the
// site's 新詞 and 修改 forms and the Worker.

export const EQUIVALENTS_DIR = 'equivalents';
// BCP 47 tags, as site/strings.js names the site's languages
export const EQUIVALENT_LANGS = Object.freeze(['zh', 'en', 'ja']);
// the longest iTaigi 華語 is 33 characters, the longest official one under 50 (2026-12-03)
export const EQUIVALENT_LIMIT = 50;
// iTaigi's values: a source no GitHub login can spell (a login has no dot)
const ITAIGI_SOURCE = 'itaigi.tw';

const LINE_FIELDS = Object.freeze(['headword', 'value', 'source']);
const PATH_RE = new RegExp(`^${EQUIVALENTS_DIR}/(${EQUIVALENT_LANGS.join('|')})/([0-9a-f]{2})\\.jsonl$`);

export const equivalentPath = (lang, headword) => `${EQUIVALENTS_DIR}/${lang}/${headword.slice(0, 2)}.jsonl`;
// `equivalents/<lang>/<hh>.jsonl` → { lang, hh }, else null
function parseEquivalentPath(path) {
  const m = PATH_RE.exec(path);
  return m ? { lang: m[1], hh: m[2] } : null;
}

const pairOf = ({ headword, value }) => `${headword}\n${value}`;

export const equivalentLines = cardLines({ fields: LINE_FIELDS, unique: pairOf });
export const serializeEquivalent = equivalentLines.serialize;

// The forms (roadmap § Equivalents from the form): at most this many values added per language, typed
// in one field and split on 、 , ; ； (a full-width ， belongs to the sentence it is in)
const MAX_FORM_EQUIVALENTS = 10;
const FORM_SEPARATOR_RE = /[、,;；]/;

// Values cleaned, blanks dropped, each once.
const cleanValues = (list) => [...new Set(list.map(cleanText).filter(Boolean))];

// One language's field → its values. `shown`: the values the 修改 form filled it with; when one holds a
// comma (一頭大,一頭小) a comma separates nothing in that field.
const NO_COMMA_SEPARATOR_RE = /[、;；]/;
// A shown value that holds a separator itself (分號（；）) stays whole where the field still has it.
export function splitEquivalents(text, shown = []) {
  const separator = shown.some((value) => value.includes(',')) ? NO_COMMA_SEPARATOR_RE : FORM_SEPARATOR_RE;
  const whole = shown.filter((value) => separator.test(value)).sort((a, b) => b.length - a.length);
  const values = [];
  for (let rest = text; rest !== ''; ) {
    const kept = whole.find((value) => rest.startsWith(value) && (rest.length === value.length || separator.test(rest[value.length])));
    const end = kept ? kept.length : rest.search(separator);
    values.push(end === -1 ? rest : rest.slice(0, end));
    rest = end === -1 ? '' : rest.slice(end + 1).trimStart();
  }
  return cleanValues(values);
}

// The 修改 form's change to a card's values (roadmap § Equivalents on the 修改 form): what was `shown`
// and what is `typed`, { lang: [value] } each → { added, removed }, the same shape, languages with none
// left out.
export function equivalentChanges(shown, typed) {
  const without = (from, others) =>
    Object.fromEntries(EQUIVALENT_LANGS.map((lang) => [lang, (from[lang] ?? []).filter((value) => !others[lang]?.includes(value))]).filter(([, values]) => values.length > 0));
  return { added: without(typed, shown), removed: without(shown, typed) };
}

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

// `source`: who wrote the line, for credit: a GitHub login at write time or ITAIGI_SOURCE. It never lets
// anyone skip a check by itself (a login can change hands): taking out a line of another source waits
// for the maintainer, and one of one's own still goes by the card's contributor ids (worker/src/submit.js).
function lineErrors(line) {
  if (line === null || typeof line !== 'object' || Object.keys(line).join() !== LINE_FIELDS.join()) return [`line: fields must be ${LINE_FIELDS.join(',')}`];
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
