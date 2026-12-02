#!/usr/bin/env node
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkEntryFile, entryKey, entryPath, fromItaigi, readingIssues, serializeEntry } from '../lib/entry.js';
import { count, headwordOf, loadDecisions, loadRows, loadTsv, localDate, option, READING_SEPARATOR, readingLabel, readingOf } from './accent-review.js';

// The typo fixes that follow the accent review (roadmap § Typo fixes from the accent review): a
// `typo` group of docs/accent-variants/decisions.tsv gets one line per misspelt reading in
// docs/accent-variants/fixes.tsv, and the wrong iTaigi file folds into the right reading's file.
//
//   node scripts/typo-fix.js list [--limit N] [--offset N] → typo groups with no fix line yet
//   node scripts/typo-fix.js apply [--date YYYY-MM-DD] [--write] → dry run unless --write
//
// Reads the built dist/search.json and dist/official.json (run `npm run build` first) and the
// entry files themselves. A line already applied (its wrong file gone, the right reading there) is
// skipped, so a batch can be applied again after a rebuild.

const root = fileURLToPath(new URL('..', import.meta.url));
export const FIXES = 'docs/accent-variants/fixes.tsv';
// What a misspelt iTaigi file may carry besides tags and iTaigi names (none of the 2026-12-02
// typo files carries more); anything else is fixed by hand.
const MUST_BE_EMPTY = ['accents', 'place', 'meaning', 'examples', 'note', 'provenance', 'display_name', 'editors'];

const isEmpty = (value) => (Array.isArray(value) ? value.length === 0 : value === '' || value === undefined);
const union = (a, b) => [...new Set([...a, ...b])];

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

// The files one date's fixes write and delete, planned in fixes.tsv order over one in-memory state,
// so lines that share a right reading fold into one file. Throws (before anything is written) when a
// line is malformed or names a wrong reading twice; its wrong reading is no reading of the Hanji's
// `typo` decision, is official, a contributor's own, or carries more than tags and iTaigi names; its
// right reading is held only by a contributor, or its target file is no iTaigi file. `steps` says
// per line what happens; a headword no reading is left on is listed in `vanishing` (the card, and
// any discussion keyed by it, goes).
export async function planFixes(rows, fixes, decisions, base = root) {
  const rowsByKey = new Map(rows.map((row) => [row.key, row]));
  const named = new Set(fixes.map((f) => f.hanji));
  // the readings of the typo lines of the batch's Hanji, by key
  const judged = new Map();
  for (const d of decisions.filter((d) => d.verdict === 'typo' && named.has(d.hanji))) {
    const keys = await Promise.all(d.readings.map((tl) => entryKey(d.hanji, tl)));
    judged.set(d.hanji, new Set([...(judged.get(d.hanji) ?? []), ...keys]));
  }
  const keyed = await Promise.all(fixes.map(async (fix) => ({ ...fix, wrongKey: await entryKey(fix.hanji, fix.wrong), rightKey: await entryKey(fix.hanji, fix.right) })));
  const wrongKeys = new Set();
  for (const { hanji, wrong, wrongKey } of keyed) {
    if (wrongKeys.has(wrongKey)) throw new Error(`${FIXES}: ${hanji} ${wrong} is the wrong reading of two lines`);
    wrongKeys.add(wrongKey);
  }
  const state = new Map();
  const deletes = [];
  const deletedKeys = new Set();
  const steps = [];
  const read = (path) => JSON.parse(readFileSync(join(base, path), 'utf8'));
  for (const fix of keyed) {
    const { wrongKey, rightKey } = fix;
    const at = `${fix.hanji} ${fix.wrong} → ${fix.right}`;
    const fail = (why) => new Error(`${FIXES}: ${at}: ${why}`);
    if (wrongKey === rightKey) throw fail('the two spellings share one key (they differ only in case or spaces)');
    if (readingIssues({ hanji: fix.hanji, tl: fix.right }).length > 0) throw fail('the right reading is not valid Tâi-lô text');
    if (wrongKeys.has(rightKey)) throw fail("the right reading is another line's wrong one");
    if (!judged.get(fix.hanji)?.has(wrongKey)) throw fail(`the wrong reading is in no typo line of ${fix.hanji} in decisions.tsv`);
    const wrongRow = rowsByKey.get(wrongKey);
    const rightRow = rowsByKey.get(rightKey);
    if (wrongRow?.official) throw fail('the wrong reading is official; 教典 readings are never fixed here');
    const attestations = wrongRow?.attestations ?? [];
    if (attestations.some((a) => !fromItaigi(a))) throw fail("a contributor's own file holds the wrong reading; leave it to them");
    const wrongPaths = attestations.map((a) => entryPath(a.contributor, wrongKey)).filter((path) => existsSync(join(base, path)));
    if (wrongPaths.length === 0) {
      // applied before: the right reading is in dist/, or (dist/ not rebuilt) its file is on disk
      const rightOnDisk = attestations.some((a) => existsSync(join(base, entryPath(a.contributor, rightKey))));
      if (!rightRow && !rightOnDisk) throw fail('neither reading is in dist/ (rebuild, or fix the line)');
      steps.push(`${at}: already applied`);
      continue;
    }
    for (const wrongPath of wrongPaths) {
      const wrong = read(wrongPath);
      const extra = MUST_BE_EMPTY.filter((field) => !isEmpty(wrong[field]));
      if (extra.length > 0) throw fail(`${wrongPath} carries ${extra.join(', ')}; fix it by hand`);
      const targetPath = entryPath(wrong.contributor, rightKey);
      const planned = state.get(targetPath);
      const existing = planned?.entry ?? (existsSync(join(base, targetPath)) ? read(targetPath) : undefined);
      if (!existing && rightRow && !rightRow.official) throw fail("only a contributor's file holds the right reading; leave it to them");
      if (existing && existing.itaigi_contributors.length === 0) throw fail(`${targetPath} is no iTaigi file; fold by hand`);
      const entry = existing
        ? { ...existing, tags: union(existing.tags, wrong.tags), itaigi_contributors: union(existing.itaigi_contributors, wrong.itaigi_contributors), submitted: [existing.submitted, wrong.submitted].sort()[0] }
        : { ...wrong, tl: fix.right, headword: rightRow?.headword ?? wrong.headword };
      state.set(targetPath, { entry, created: planned?.created ?? !existing, official: Boolean(rightRow?.official), lines: [...(planned?.lines ?? []), at] });
      steps.push(`${at}: ${existing ? 'folds into the existing file' : rightRow ? 'new file under the official reading' : 'new reading'}`);
      deletes.push(wrongPath);
      deletedKeys.add(wrongKey);
    }
  }
  const writes = [];
  const writtenHeadwords = [];
  for (const [path, { entry, created, official, lines }] of state) {
    // a new file under an official reading that adds no tags is a bare duplicate (§ Accent variants)
    if (created && official && entry.tags.length === 0) {
      steps.push(`${lines.join(', ')}: no tags, a bare duplicate of the official reading; not written`);
      continue;
    }
    const text = serializeEntry(entry);
    const { errors } = await checkEntryFile(path, text);
    if (errors.length > 0) throw new Error(`${FIXES}: ${lines.join(', ')}: ${errors.join('; ')}`);
    writes.push({ path, text });
    writtenHeadwords.push(entry.headword);
  }
  const kept = new Set([...rows.filter((row) => !deletedKeys.has(row.key)).map(headwordOf), ...writtenHeadwords]);
  const vanishing = [
    ...new Set(
      [...deletedKeys]
        .map((key) => rowsByKey.get(key))
        .filter((row) => !kept.has(headwordOf(row)))
        .map((row) => `${row.hanji} ${headwordOf(row)}`),
    ),
  ];
  return { writes, deletes, steps, vanishing };
}

// Writes and deletes the planned files; returns how many of each.
export function writeFixes({ writes, deletes }, base = root) {
  for (const { path, text } of writes) writeFileSync(join(base, path), text);
  for (const path of deletes) unlinkSync(join(base, path));
  return { written: writes.length, deleted: deletes.length };
}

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
    if (write) writeFixes(plan);
    console.log(`typo-fix: ${fixes.length} fix(es) of ${date}, ${plan.writes.length} file(s) ${write ? 'written' : 'to write'}, ${plan.deletes.length} ${write ? 'deleted' : 'to delete (dry run; --write to apply)'}`);
  } else {
    console.error('usage: node scripts/typo-fix.js list [--limit N] [--offset N] | apply [--date YYYY-MM-DD] [--write]');
    process.exitCode = 2;
  }
}
