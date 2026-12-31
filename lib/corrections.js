// Edits of official readings (roadmap § Editing official readings): official/ stays as imported, and
// corrections/<headword>.json holds what contributors changed on that card, applied when the site is
// built. Used by the Worker, CI and compile (no Node APIs).

import { checkText, cleanText, entryIssues, entryKey, exampleIssues, isHeadwordId, issue, issueText, MAX_EXAMPLES } from './entry.js';
import { EQUIVALENT_LIMIT } from './equivalents.js';
import { isReferenceReading } from './reference.js';

export const CORRECTIONS_DIR = 'corrections';
const PATH_RE = new RegExp(`^${CORRECTIONS_DIR}/([0-9a-f]{16})\\.json$`);
export const correctionPath = (headword) => `${CORRECTIONS_DIR}/${headword}.json`;
// `corrections/<headword>.json` → the headword, else null
export const correctionHeadword = (path) => (typeof path === 'string' ? PATH_RE.exec(path)?.[1] ?? null : null);

// What an edit changes on a reading, in the order stored; `editors` follows.
export const READING_FIELDS = Object.freeze(['hanji', 'tl', 'accents', 'place', 'tags']);
const pickReading = (reading) => Object.fromEntries(READING_FIELDS.map((field) => [field, reading[field]]));
// 教典's longest 例句 is 451 characters; an entry's limit is shorter (lib/official.js)
const CARD_EXAMPLE_LIMIT = 1000;
// values taken out of, or added to, one card
const MAX_CHANGES = 50;

export const emptyCorrection = (headword) => ({ headword, readings: {}, examples: { removed: [], added: [] }, removedZh: [] });

// An official reading as the 修改 form changes it: as corrected, else as imported.
export const editableReading = (correction, reading) => pickReading(correction?.readings[reading.key] ?? { ...reading, place: '' });

export function serializeCorrection({ headword, readings, examples, removedZh }) {
  const pair = ({ hanji, tl }) => ({ hanji, tl });
  const ordered = Object.keys(readings).sort().map((key) => [key, { ...pickReading(readings[key]), editors: readings[key].editors.map(({ login, id }) => ({ login, id })) }]);
  return `${JSON.stringify({ headword, readings: Object.fromEntries(ordered), examples: { removed: examples.removed.map(pair), added: examples.added.map(pair) }, removedZh }, null, 2)}\n`;
}

export const exampleText = ({ hanji, tl }) => `${hanji}\n${tl}`;

// `examples` without `removed`, then `added` that it does not hold yet.
export function correctExamples(examples, { removed, added }) {
  const gone = new Set(removed.map(exampleText));
  const kept = examples.filter((example) => !gone.has(exampleText(example)));
  const held = new Set(kept.map(exampleText));
  return [...kept, ...added.filter((example) => !held.has(exampleText(example)))];
}

// The change `next` made on examples already changed by `was`, as one: the later edit wins on each.
export const mergeExamples = (was, next) => ({
  removed: correctExamples(was.removed, { removed: next.added, added: next.removed }),
  added: correctExamples(was.added, next),
});

// The form's { added, removed } examples of an official card → { change, issues }: an added one cleaned as an
// entry's, but as long as the card's own may be; a removed one as it is stored.
export function prepareExampleChange({ added = [], removed = [] } = {}) {
  if (!Array.isArray(added) || !Array.isArray(removed)) return { change: { added: [], removed: [] }, issues: [issue('examples', 'not_list')] };
  const clean = (example) => ({ hanji: cleanText(String(example?.hanji ?? '')), tl: cleanText(String(example?.tl ?? '')) });
  const typed = added.map(clean);
  const eachOnce = (examples) => [...new Map(examples.map((example) => [exampleText(example), example])).values()];
  const change = { added: eachOnce(typed), removed: eachOnce(removed.map((example) => ({ hanji: example?.hanji, tl: example?.tl }))) };
  const issues = [
    // numbered as typed, repeats and all, for the form's rows
    ...typed.flatMap((example, i) => exampleIssues(`examples[${i}]`, example, CARD_EXAMPLE_LIMIT)),
    ...change.removed.flatMap((example) => exampleIssues('examples', example, CARD_EXAMPLE_LIMIT)),
  ];
  if (change.added.length > MAX_EXAMPLES) issues.push(issue('examples', 'too_many', { max: MAX_EXAMPLES }));
  return { change, issues };
}

const hasFields = (value, fields) => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).join() === fields.join();

// A corrected reading is held to an entry's rules (lib/entry.js); the fields it has none of are filled in.
const ENTRY_REST = { examples: [], note: '', provenance: '', source: '', contributor: 'official', contributor_id: Number.MAX_SAFE_INTEGER, credits: [], submitted: '2000-01-01' };

// An imported reading may have more tags than an entry; `tagCount`, how many it has, are then allowed.
export const correctedReadingIssues = (corrected, headword, tagCount) =>
  entryIssues({ ...ENTRY_REST, headword, ...corrected }).filter(({ field, code }) => !(field === 'tags' && code === 'too_many' && corrected.tags.length <= tagCount));

function readingErrors(key, corrected, headword) {
  const at = `readings.${key}`;
  if (!isHeadwordId(key)) return [`${at}: not a reading's key`];
  if (!hasFields(corrected, [...READING_FIELDS, 'editors'])) return [`${at}: fields must be ${READING_FIELDS.join(', ')}, editors in that order`];
  // how many tags it may have depends on the import, so the pull request that adds them answers for it
  const errors = correctedReadingIssues(corrected, headword, Infinity).map((found) => `${at}.${issueText(found)}`);
  if (corrected.editors?.length === 0) errors.push(`${at}.editors: must name who edited it`);
  return errors;
}

function changeErrors({ examples, removedZh }) {
  const errors = [];
  const checkList = (at, list, name, check) => {
    if (!Array.isArray(list)) return errors.push(`${at}: must be an array`);
    if (list.length > MAX_CHANGES) errors.push(`${at}: more than ${MAX_CHANGES}`);
    const found = list.flatMap((item, i) => check(`${at}[${i}]`, item).map(issueText));
    errors.push(...found);
    if (found.length === 0 && new Set(list.map(name)).size !== list.length) errors.push(`${at}: each once`);
  };
  if (!hasFields(examples, ['removed', 'added'])) errors.push('examples: must be { removed, added }');
  else {
    for (const kind of ['removed', 'added']) checkList(`examples.${kind}`, examples[kind], exampleText, (at, item) => exampleIssues(at, item, CARD_EXAMPLE_LIMIT));
  }
  checkList('removedZh', removedZh, (value) => value, (at, value) => {
    const issues = [];
    checkText(issues, at, value, { required: true, limit: EQUIVALENT_LIMIT });
    return issues;
  });
  return errors;
}

// One stored file → { correction, errors }. Nothing here depends on official/, so no later import can
// make a merged file an error; whether its readings are still there is applyCorrections' to say.
export function checkCorrectionFile(path, text) {
  const headword = correctionHeadword(path);
  if (headword === null) return { errors: [`${path}: not of the form ${CORRECTIONS_DIR}/<16 hex headword>.json`] };
  let correction;
  try {
    correction = JSON.parse(text);
  } catch (err) {
    return { errors: [`${path}: invalid JSON (${err.message})`] };
  }
  const fail = (errors) => ({ errors: errors.map((error) => `${path}: ${error}`) });
  if (!hasFields(correction, ['headword', 'readings', 'examples', 'removedZh'])) return fail(['fields must be headword, readings, examples, removedZh in that order']);
  if (!isHeadwordId(correction.headword) || correction.headword !== headword) return fail(['headword: must be the file\'s name']);
  const { readings } = correction;
  if (readings === null || typeof readings !== 'object' || Array.isArray(readings) || Object.keys(readings).length === 0) return fail(['readings: must hold the readings edited, by key']);
  const errors = [...Object.entries(readings).flatMap(([key, corrected]) => readingErrors(key, corrected, headword)), ...changeErrors(correction)];
  if (errors.length > 0) return fail(errors);
  if (text !== serializeCorrection(correction)) return fail(['not in canonical format (field order, keys sorted, two-space indent, final newline)']);
  return { correction, errors: [] };
}

// What scripts/check-tree.js checkOfficial returns, with `corrections` applied → { official, skipped }. A
// corrected reading keeps its headword and sources, and gains `editors`, `place` and, when respelled,
// `importedKey`: its key in official/, which its page, edits, joins and discussion go by. The accents it
// carried for another 詞目 (otherAccents) belong to the spelling it left, so they go.
// `skipped`: { headword, importedKey, reason } of each reading left as imported, because a new import dropped it or
// its new spelling is another official reading's. Merged data must still build, so neither is an error here
// (scripts/validate.js makes it one for the pull request that causes it).
// `quotable`: the imported examples not taken out, which other cards may quote as 教典's.
export async function applyCorrections(official, corrections) {
  if (corrections.length === 0) return { official: { ...official, quotable: official.examples }, skipped: [] };
  const imported = new Map(official.readings.map((reading) => [reading.key, reading]));
  const skipped = [];
  const applied = new Map();
  const spelled = new Set();
  for (const { headword, readings } of corrections) {
    for (const [importedKey, corrected] of Object.entries(readings)) {
      const skip = (reason) => skipped.push({ headword, importedKey, reason: `${importedKey} ${corrected.hanji} ${corrected.tl}: ${reason}` });
      const reading = imported.get(importedKey);
      if (reading?.headword !== headword) {
        skip('not an official reading of this headword');
        continue;
      }
      const key = await entryKey(corrected.hanji, corrected.tl);
      if (key === importedKey) {
        applied.set(importedKey, { ...reading, ...corrected });
        continue;
      }
      if (imported.has(key) || spelled.has(key)) {
        skip('another official reading has this spelling');
        continue;
      }
      spelled.add(key);
      const { otherAccents, ...rest } = reading;
      applied.set(importedKey, { ...rest, ...corrected, key, importedKey });
    }
  }
  const readings = official.readings.map((reading) => applied.get(reading.key) ?? reading);
  const headwords = new Set(readings.map(({ headword }) => headword));
  const byHeadword = new Map(corrections.filter(({ headword }) => headwords.has(headword)).map((correction) => [correction.headword, correction]));
  const sourceOf = new Map(official.readings.map(({ headword, sources }) => [headword, sources[0]]));
  const withExamples = new Set(official.examples.map((line) => line.headword));
  const isShown = (line) => line.examples.length > 0;
  const changed = (line, keep) => (byHeadword.has(line.headword) ? { ...line, examples: correctExamples(line.examples, keep(byHeadword.get(line.headword).examples)) } : line);
  const examples = [
    ...official.examples.map((line) => changed(line, (change) => change)),
    ...[...byHeadword.values()]
      .filter(({ headword, examples: { added } }) => !withExamples.has(headword) && added.length > 0)
      .map(({ headword, examples: { added } }) => ({ headword, ...sourceOf.get(headword), examples: added })),
  ].filter(isShown);
  const quotable = official.examples.map((line) => changed(line, ({ removed }) => ({ removed, added: [] }))).filter(isShown);
  const equivalents = official.equivalents
    .map((line) => {
      const removed = byHeadword.get(line.headword)?.removedZh ?? [];
      return removed.length === 0 ? line : { ...line, values: line.values.filter((value) => !removed.includes(value)) };
    })
    .filter((line) => line.values.length > 0);
  return { official: { ...official, readings, examples, equivalents, quotable }, skipped };
}

// Where an edited reading's spelling is not the one its source is looked up by, [[key now, key in
// official/, headword]]: the site publishes them (RESPELLED_FILE) for the Worker, which finds a reading by
// its key in official/. An edited reference word is in no official/ shard, so it is listed always, by both keys.
export const RESPELLED_FILE = 'respelled.json';
export const respelledReadings = (readings) =>
  readings.flatMap((reading) => {
    const { key, importedKey, headword } = reading;
    return [
      ...(importedKey ? [[key, importedKey, headword]] : []),
      ...(isReferenceReading(reading) ? [[headword, headword, headword]] : []),
    ];
  });
