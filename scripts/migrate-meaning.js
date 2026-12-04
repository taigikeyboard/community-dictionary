#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkEntryFile, ENTRIES_DIR, serializeEntry } from '../lib/entry.js';
import { addEquivalentLines, equivalentPath } from '../lib/equivalents.js';

// One-off (roadmap § 解說 folds into 說明; deleted in the same push): every entry file loses
// `meaning`. A meaning moves into the (empty) note, except 落缽's 邋遢, a 華語 equivalent of its card,
// and 講一聲's, which repeats the word. Rerunnable: a file without `meaning` is left as it is.

const root = fileURLToPath(new URL('..', import.meta.url));
const TO_EQUIVALENT = { 'entries/madmaxieee/bb71b29d2512663d.json': '邋遢' };
const DROPPED = new Set(['entries/madmaxieee/dbf88eb37266ae73.json']);

const files = readdirSync(join(root, ENTRIES_DIR)).flatMap((login) =>
  readdirSync(join(root, ENTRIES_DIR, login)).map((name) => `${ENTRIES_DIR}/${login}/${name}`),
);
const writes = [];
const counts = { moved: 0, equivalent: 0, dropped: 0, empty: 0 };
for (const path of files) {
  const old = JSON.parse(readFileSync(join(root, path), 'utf8'));
  if (!('meaning' in old)) continue;
  const { meaning, ...entry } = old;
  if (meaning === '') counts.empty += 1;
  else if (TO_EQUIVALENT[path] === meaning) counts.equivalent += 1;
  else if (DROPPED.has(path)) counts.dropped += 1;
  else if (entry.note === '') {
    entry.note = meaning;
    counts.moved += 1;
  } else throw new Error(`${path}: has both a meaning and a note; merge by hand`);
  const text = serializeEntry(entry);
  const { errors } = await checkEntryFile(path, text);
  if (errors.length > 0) throw new Error(errors.join('\n'));
  writes.push([path, text]);
}
if (writes.length > 0 && (counts.moved !== 8 || counts.equivalent !== 1 || counts.dropped !== 1)) {
  throw new Error(`unexpected counts ${JSON.stringify(counts)}; expected 8 moved, 1 equivalent, 1 dropped`);
}
for (const [path, text] of writes) writeFileSync(join(root, path), text);
if (writes.length > 0) {
  for (const [path, value] of Object.entries(TO_EQUIVALENT)) {
    const { headword, contributor } = JSON.parse(readFileSync(join(root, path), 'utf8'));
    const shard = join(root, equivalentPath('zh', headword));
    const text = addEquivalentLines(existsSync(shard) ? readFileSync(shard, 'utf8') : null, [{ headword, value, source: contributor }]);
    if (text) writeFileSync(shard, text);
  }
}
console.log(`migrated ${writes.length} files`, counts);
