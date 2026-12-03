import { checkText, isHeadwordId, issue, issueText, LOGIN_RE } from './entry.js';
import { checkJsonl } from './jsonl.js';

// The community's equivalents of a card (roadmap § Equivalents): equivalents/<lang>/<hh>.jsonl, one
// line per equivalent { headword, value, source }, keyed by the card's headword (official IDs
// included), sorted by headword then value. Shared by CI, compile and the maintainer's scripts.

export const EQUIVALENTS_DIR = 'equivalents';
// BCP 47 tags, as site/strings.js names the site's languages
export const EQUIVALENT_LANGS = Object.freeze(['zh', 'en', 'ja']);
// the longest iTaigi 華語 is 33 characters, the longest official one under 50 (2026-12-03)
export const EQUIVALENT_LIMIT = 50;
// iTaigi's values: a source no GitHub login can spell (a login has no dot)
export const ITAIGI_SOURCE = 'itaigi.tw';

const LINE_FIELDS = 'headword,value,source';
const PATH_RE = new RegExp(`^${EQUIVALENTS_DIR}/(${EQUIVALENT_LANGS.join('|')})/([0-9a-f]{2})\\.jsonl$`);

// The built file holding a card's equivalents (scripts/compile.js writeCardEquivalents), relative to dist/.
export const equivalentsFile = (headword) => `equivalents/${headword.slice(0, 2)}.json`;

export const equivalentPath = (lang, headword) => `${EQUIVALENTS_DIR}/${lang}/${headword.slice(0, 2)}.jsonl`;
// `equivalents/<lang>/<hh>.jsonl` → { lang, hh }, else null
function parseEquivalentPath(path) {
  const m = PATH_RE.exec(path);
  return m ? { lang: m[1], hh: m[2] } : null;
}

export const serializeEquivalent = ({ headword, value, source }) => JSON.stringify({ headword, value, source });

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

// One file's text → { lines (each with its lang), errors }: canonical lines sorted by headword then
// value, each pair once, each headword in its own shard.
export async function checkEquivalentsFile(path, text) {
  const location = parseEquivalentPath(path);
  if (!location) return { lines: [], errors: [`${path}: not of the form ${EQUIVALENTS_DIR}/<${EQUIVALENT_LANGS.join('|')}>/<hh>.jsonl`] };
  const { items, errors } = await checkJsonl(path, text, {
    lineErrors: (line) => {
      const found = lineErrors(line);
      return found.length === 0 && !line.headword.startsWith(location.hh) ? [`headword: belongs in ${equivalentPath(location.lang, line.headword)}`] : found;
    },
    serialize: serializeEquivalent,
    order: (line) => `${line.headword}\n${line.value}`,
    orderMessage: 'line: sorted by headword then value, each pair once',
  });
  return { lines: items.map((line) => ({ lang: location.lang, ...line })), errors };
}
