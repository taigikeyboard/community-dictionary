import { readdir, readFile } from 'node:fs/promises';
import { basename, join, relative, sep } from 'node:path';
import { checkEntryFile, duplicatePairErrors, ENTRIES_DIR } from '../lib/entry.js';
import { checkExamplesFile, checkShard, EXAMPLES_PATH, OFFICIAL_DIR, shardOf } from '../lib/official.js';

// Reads and checks every file under <root>/entries; the one tree gate for validate and compile.
export async function checkTree(root) {
  const dir = join(root, ENTRIES_DIR);
  let dirents;
  try {
    dirents = await readdir(dir, { recursive: true, withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return { checked: [], errors: [], count: 0 };
    throw err;
  }
  const relativePath = (d) => relative(root, join(d.parentPath, d.name)).split(sep).join('/');
  const odd = dirents.filter((d) => !d.isFile() && !d.isDirectory());
  const files = dirents.filter((d) => d.isFile()).map(relativePath).sort();

  const results = await Promise.all(
    files.map(async (path) => ({ path, ...(await checkEntryFile(path, await readFile(join(root, path), 'utf8'))) })),
  );
  const checked = results.filter((r) => r.errors.length === 0);
  const errors = [
    ...odd.map((d) => `${relativePath(d)}: not a regular file`),
    ...results.flatMap((r) => r.errors),
    ...duplicatePairErrors(checked),
  ];
  return { checked, errors, count: files.length + odd.length };
}

// Files official/ may hold besides its shards.
const OFFICIAL_FILES = new Set(['README.md', 'sources.json', 'dropped.tsv', basename(EXAMPLES_PATH)]);

// Reads and checks every shard under <root>/official (roadmap § Official base words), then
// examples.jsonl against the readings' headwords: { readings, examples, errors }.
export async function checkOfficial(root) {
  const dir = join(root, OFFICIAL_DIR);
  let dirents;
  try {
    dirents = await readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return { readings: [], examples: [], errors: [] };
    throw err;
  }
  const errors = [];
  const shards = [];
  for (const d of dirents.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const path = `${OFFICIAL_DIR}/${d.name}`;
    if (!d.isFile()) errors.push(`${path}: not a regular file`);
    else if (shardOf(path) !== null) shards.push(path);
    else if (!OFFICIAL_FILES.has(d.name)) errors.push(`${path}: not a shard <hh>.jsonl or one of ${[...OFFICIAL_FILES].join(', ')}`);
  }
  const results = await Promise.all(shards.map(async (path) => checkShard(path, await readFile(join(root, path), 'utf8'))));
  const readings = results.flatMap((r) => r.readings);
  // a snapshot with readings has its examples file (the importer always writes it)
  const hasExamples = dirents.some((d) => d.name === basename(EXAMPLES_PATH));
  const checked = hasExamples
    ? await checkExamplesFile(await readFile(join(root, EXAMPLES_PATH), 'utf8'), new Set(readings.map((r) => r.headword)))
    : { examples: [], errors: shards.length > 0 ? [`${EXAMPLES_PATH}: missing`] : [] };
  return { readings, examples: checked.examples, errors: [...errors, ...results.flatMap((r) => r.errors), ...checked.errors] };
}
