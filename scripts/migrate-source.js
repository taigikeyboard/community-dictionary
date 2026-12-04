#!/usr/bin/env node
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkEntryFile, ENTRIES_DIR, serializeEntry } from '../lib/entry.js';

// One-off (roadmap § Entry identity, S1; deleted once pushed): rewrites every entry file from
// display_name + itaigi_contributors to source + credits. Rerunnable: a file already migrated
// is left as it is. Asserts each import's count before writing anything.

const root = fileURLToPath(new URL('..', import.meta.url));
const PROJECT_ACCOUNT_ID = 241070258;
const KIANTIONG_ID = 8628439;
const EXPECTED = { itaigi: 18637, khpoo: 4129, luke871016: 2717 };

function sourceOf(old) {
  const marks = [
    old.itaigi_contributors.length > 0 && 'itaigi',
    old.contributor_id === PROJECT_ACCOUNT_ID && old.display_name === '實齋' && 'khpoo',
    old.contributor_id === KIANTIONG_ID && old.submitted === '2026-12-03' && 'luke871016',
  ].filter(Boolean);
  if (marks.length > 1) throw new Error(`marked twice: ${marks.join(', ')}`);
  return marks[0] ?? '';
}

const files = readdirSync(join(root, ENTRIES_DIR)).flatMap((login) =>
  readdirSync(join(root, ENTRIES_DIR, login)).map((name) => `${ENTRIES_DIR}/${login}/${name}`),
);
const counts = {};
const writes = [];
for (const path of files) {
  const old = JSON.parse(readFileSync(join(root, path), 'utf8'));
  if ('source' in old) continue;
  const source = sourceOf(old);
  counts[source] = (counts[source] ?? 0) + 1;
  const { display_name: displayName, itaigi_contributors: itaigiNames, ...rest } = old;
  const credits = itaigiNames.length > 0 ? itaigiNames : displayName ? [displayName] : [];
  const text = serializeEntry({ ...rest, source, credits });
  const { errors } = await checkEntryFile(path, text);
  if (errors.length > 0) throw new Error(errors.join('\n'));
  writes.push([path, text]);
}
if (writes.length > 0) {
  for (const [source, expected] of Object.entries(EXPECTED)) {
    if (counts[source] !== expected) throw new Error(`${source}: ${counts[source]} files, expected ${expected}`);
  }
}
for (const [path, text] of writes) writeFileSync(join(root, path), text);
console.log(`migrated ${writes.length} files`, counts);
