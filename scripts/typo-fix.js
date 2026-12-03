#!/usr/bin/env node
import { entryKey } from '../lib/entry.js';
import { printEquivalentMoves } from './equivalents.js';
import { planFolds, writeFolds } from './fold.js';
import { count, loadDecisions, loadRows, loadTsv, localDate, option, READING_SEPARATOR, readingLabel, readingOf } from './accent-review.js';

// The typo fixes that follow the accent review (roadmap § Typo fixes from the accent review): a
// `typo` group of docs/accent-variants/decisions.tsv gets one line per misspelt reading in
// docs/accent-variants/fixes.tsv, and the wrong iTaigi file folds into the right reading's file
// (scripts/fold.js).
//
//   node scripts/typo-fix.js list [--limit N] [--offset N] → typo groups with no fix line yet
//   node scripts/typo-fix.js apply [--date YYYY-MM-DD] [--write] → dry run unless --write
//
// Reads the built dist/search.json and dist/official.json (run `npm run build` first) and the
// entry files themselves. A line already applied (its wrong file gone, the right reading there) is
// skipped, so a batch can be applied again after a rebuild.

export const FIXES = 'docs/accent-variants/fixes.tsv';

// fixes.tsv: a header, then date, hanji, wrong, right, note per line.
export function parseFixes(text) {
  return text
    .split(/\r?\n/)
    .slice(1)
    .filter((line) => line.trim() !== '')
    .map((line, i) => {
      const [date, hanji, wrong, right, note = ''] = line.split('\t');
      if (right === undefined || right.trim() === '') throw new Error(`${FIXES}:${i + 2}: needs date, hanji, wrong and right, tab-separated`);
      return { date, hanji, wrong: wrong.trim(), right: right.trim(), note };
    });
}

// The `typo` groups waiting for a fix, in decisions.tsv order: `typo` lines that no later line of the
// same Hanji sharing a reading overrides (a second look), of Hanji no fixes.tsv line names.
export function pendingTypos(decisions, fixes) {
  const fixed = new Set(fixes.map((f) => f.hanji));
  return decisions.filter(
    (d, i) =>
      d.verdict === 'typo' &&
      !fixed.has(d.hanji) &&
      !decisions.slice(i + 1).some((later) => later.hanji === d.hanji && later.readings.some((tl) => d.readings.includes(tl))),
  );
}

// One group on one line for review: each reading as accent-review shows it, {無} when it is no
// reading in dist/, e.g. 一百 ‖ tsi̍t-pà (iTaigi) / tsi̍t-pah (iTaigi)
export async function typoLine(rowsByKey, { hanji, readings }) {
  const parts = await Promise.all(
    readings.map(async (tl) => {
      const row = rowsByKey.get(await entryKey(hanji, tl));
      return row ? readingLabel({ ...readingOf(row), tl }) : `${tl}{無}`;
    }),
  );
  return `${hanji} ‖ ${parts.join(READING_SEPARATOR)}`;
}

// The files one date's fixes write and delete (scripts/fold.js), in fixes.tsv order. Besides the
// fold's own refusals, a line's wrong reading must be a reading of its Hanji's `typo` decision.
export async function planFixes(rows, fixes, decisions, base) {
  const named = new Set(fixes.map((f) => f.hanji));
  // the readings of the typo lines of the batch's Hanji, by key
  const judged = new Map();
  for (const d of decisions.filter((d) => d.verdict === 'typo' && named.has(d.hanji))) {
    const keys = await Promise.all(d.readings.map((tl) => entryKey(d.hanji, tl)));
    judged.set(d.hanji, new Set([...(judged.get(d.hanji) ?? []), ...keys]));
  }
  const refuse = ({ hanji }, wrongKey) => (judged.get(hanji)?.has(wrongKey) ? undefined : `the wrong reading is in no typo line of ${hanji} in decisions.tsv`);
  return planFolds(rows, fixes, { ledger: FIXES, refuse }, base);
}

export const writeFixes = writeFolds;

const loadFixes = () => loadTsv(FIXES, parseFixes);

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2);
  const rows = loadRows();
  if (command === 'list') {
    const all = pendingTypos(loadDecisions(), loadFixes());
    const offset = count(args, '--offset', 0);
    const batch = all.slice(offset, offset + count(args, '--limit', 20));
    const rowsByKey = new Map(rows.map((row) => [row.key, row]));
    console.log(`# ${all.length} typo group(s) left; showing ${offset + 1}–${offset + batch.length}`);
    for (const group of batch) console.log(await typoLine(rowsByKey, group));
  } else if (command === 'apply') {
    const write = args.includes('--write');
    const date = option(args, '--date') ?? localDate();
    const fixes = loadFixes().filter((f) => f.date === date);
    const plan = await planFixes(rows, fixes, loadDecisions());
    for (const step of plan.steps) console.log(step);
    for (const label of plan.vanishing) console.log(`card goes: ${label}`);
    printEquivalentMoves(plan);
    if (write) writeFixes(plan);
    console.log(`typo-fix: ${fixes.length} fix(es) of ${date}, ${plan.writes.length} file(s) ${write ? 'written' : 'to write'}, ${plan.deletes.length} ${write ? 'deleted' : 'to delete (dry run; --write to apply)'}`);
  } else {
    console.error('usage: node scripts/typo-fix.js list [--limit N] [--offset N] | apply [--date YYYY-MM-DD] [--write]');
    process.exitCode = 2;
  }
}
