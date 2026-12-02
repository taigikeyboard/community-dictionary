import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkEntryFile, entryKey, entryPath, fromItaigi, readingIssues, serializeEntry } from '../lib/entry.js';
import { headwordOf } from './accent-review.js';

// The fold that moves a misspelt iTaigi reading onto its right spelling (roadmap § Typo fixes from
// the accent review, § Audit): the wrong file folds into the right reading's file, or becomes it,
// and is deleted. Shared by scripts/typo-fix.js and the audit's fixes; each caller owns its ledger
// file and any check of its own (`refuse`).

const root = fileURLToPath(new URL('..', import.meta.url));
// What a misspelt iTaigi file may carry besides tags and iTaigi names (none of the 2026-12-02
// typo files carries more); anything else is fixed by hand.
const MUST_BE_EMPTY = ['accents', 'place', 'meaning', 'examples', 'note', 'provenance', 'display_name', 'editors'];

const isEmpty = (value) => (Array.isArray(value) ? value.length === 0 : value === '' || value === undefined);
const union = (a, b) => [...new Set([...a, ...b])];

// The files a list of folds `{ hanji, wrong, right }` writes and deletes, planned in order over one
// in-memory state, so folds that share a right reading fold into one file. Throws (before anything
// is written, the message starting with `ledger`) when a fold names a wrong reading twice; its two
// spellings share one key; its right reading is not valid Tâi-lô text or is another fold's wrong
// one; `refuse(fold, wrongKey)` returns a reason; its wrong reading is official, a contributor's own, or carries
// more than tags and iTaigi names; its right reading is held only by a contributor, or its target
// file is no iTaigi file. `steps` says per fold what happens; a headword no reading is left on is
// listed in `vanishing` (the card, and any discussion keyed by it, goes).
export async function planFolds(rows, folds, { ledger, refuse = () => undefined }, base = root) {
  const rowsByKey = new Map(rows.map((row) => [row.key, row]));
  const keyed = await Promise.all(folds.map(async (fold) => ({ ...fold, wrongKey: await entryKey(fold.hanji, fold.wrong), rightKey: await entryKey(fold.hanji, fold.right) })));
  const wrongKeys = new Set();
  for (const { hanji, wrong, wrongKey } of keyed) {
    if (wrongKeys.has(wrongKey)) throw new Error(`${ledger}: ${hanji} ${wrong} is the wrong reading of two lines`);
    wrongKeys.add(wrongKey);
  }
  const state = new Map();
  const deletes = [];
  const deletedKeys = new Set();
  const steps = [];
  const read = (path) => JSON.parse(readFileSync(join(base, path), 'utf8'));
  for (const fold of keyed) {
    const { wrongKey, rightKey } = fold;
    const at = `${fold.hanji} ${fold.wrong} → ${fold.right}`;
    const fail = (why) => new Error(`${ledger}: ${at}: ${why}`);
    if (wrongKey === rightKey) throw fail('the two spellings share one key (they differ only in case or spaces)');
    if (readingIssues({ hanji: fold.hanji, tl: fold.right }).length > 0) throw fail('the right reading is not valid Tâi-lô text');
    if (wrongKeys.has(rightKey)) throw fail("the right reading is another line's wrong one");
    const refused = refuse(fold, wrongKey);
    if (refused) throw fail(refused);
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
        : { ...wrong, tl: fold.right, headword: rightRow?.headword ?? wrong.headword };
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
    if (errors.length > 0) throw new Error(`${ledger}: ${lines.join(', ')}: ${errors.join('; ')}`);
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
export function writeFolds({ writes, deletes }, base = root) {
  for (const { path, text } of writes) writeFileSync(join(base, path), text);
  for (const path of deletes) unlinkSync(join(base, path));
  return { written: writes.length, deleted: deletes.length };
}
