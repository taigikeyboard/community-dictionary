import { cardLines } from './card-lines.js';
import { checkText, cleanText, isHeadwordId, issue, issueText, LOGIN_RE } from './entry.js';
import { checkJsonl } from './jsonl.js';

// Where a card's word was borrowed from (詞源, roadmap § Etymology): etymologies/<hh>.jsonl, one line
// per origin { headword, lang, word, source }, keyed by the card's headword as equivalents/ is.
// Shared by CI, compile, the maintainer's scripts, the site's forms and the Worker.

export const ETYMOLOGIES_DIR = 'etymologies';
// The languages a word may come from, in the order the form lists them: ISO 639 codes, with `fox`
// (ISO 639-5, Formosan languages) for Taiwan's Indigenous languages together. The site names each
// (site/strings.js `lang.<code>`).
export const ETYMOLOGY_LANGS = Object.freeze(['ja', 'en', 'zh', 'hak', 'yue', 'fox', 'nl', 'es', 'pt', 'fr', 'de', 'it', 'la', 'ru', 'ms', 'id', 'vi', 'th', 'ko', 'sa']);
// the longest 教典 gives is under 40 characters (2026-12-29)
const ORIGIN_WORD_LIMIT = 50;

const LINE_FIELDS = Object.freeze(['headword', 'lang', 'word', 'source']);
const PATH_RE = new RegExp(`^${ETYMOLOGIES_DIR}/([0-9a-f]{2})\\.jsonl$`);
export const isEtymologyPath = (path) => PATH_RE.test(path);
const uniqueName = ({ headword, lang, word }) => `${headword}\n${lang}\n${word}`;

export const etymologyLines = cardLines({ fields: LINE_FIELDS, unique: uniqueName });
export const etymologyPath = (headword) => `${ETYMOLOGIES_DIR}/${headword.slice(0, 2)}.jsonl`;

// An origin's issues, on the forms' fields originLang and originWord; `needsWord: false` lets an
// official source name the language alone (教典's 「源自日語」).
export function originIssues({ lang, word }, { needsWord = true } = {}) {
  const issues = [];
  if (lang === '') issues.push(issue('originLang', 'required'));
  else if (!ETYMOLOGY_LANGS.includes(lang)) issues.push(issue('originLang', 'unknown_choice', { value: lang }));
  checkText(issues, 'originWord', word, { required: needsWord, limit: ORIGIN_WORD_LIMIT });
  return issues;
}

// A form's `etymology` ({ lang, word }; undefined or both blank: none) → { etymology: the cleaned
// origin or null, issues }. The site and the Worker use this.
export function prepareEtymology(input) {
  if (input === undefined) return { etymology: null, issues: [] };
  if (typeof input?.lang !== 'string' || typeof input.word !== 'string') return { etymology: null, issues: [issue('etymology', 'not_object')] };
  const etymology = { lang: input.lang, word: cleanText(input.word) };
  if (etymology.lang === '' && etymology.word === '') return { etymology: null, issues: [] };
  return { etymology, issues: originIssues(etymology) };
}

function lineErrors(line, hh) {
  if (line === null || typeof line !== 'object' || Object.keys(line).join() !== LINE_FIELDS.join()) return [`line: fields must be ${LINE_FIELDS.join(',')}`];
  const errors = originIssues(line).map(issueText);
  if (!isHeadwordId(line.headword)) errors.push(issueText(issue('headword', 'not_headword_id')));
  else if (!line.headword.startsWith(hh)) errors.push(`headword: belongs in ${etymologyPath(line.headword)}`);
  if (typeof line.source !== 'string' || !LOGIN_RE.test(line.source)) errors.push('source: must be a GitHub login');
  return errors;
}

// One file's text → { lines, errors }: canonical lines sorted by headword, each
// (headword, lang, word) once, each headword in its own shard.
export async function checkEtymologiesFile(path, text) {
  const hh = PATH_RE.exec(path)?.[1];
  if (hh === undefined) return { lines: [], errors: [`${path}: not of the form ${ETYMOLOGIES_DIR}/<hh>.jsonl`] };
  const { items, errors } = await checkJsonl(path, text, {
    lineErrors: (line) => lineErrors(line, hh),
    serialize: etymologyLines.serialize,
    order: (line) => line.headword,
    unique: uniqueName,
    orderMessage: 'line: sorted by headword, each (headword, lang, word) once',
  });
  return { lines: items, errors };
}
