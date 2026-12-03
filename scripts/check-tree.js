import { readdir, readFile } from 'node:fs/promises';
import { basename, join, relative, sep } from 'node:path';
import { checkEntryFile, duplicatePairErrors, ENTRIES_DIR } from '../lib/entry.js';
import { checkEquivalentsFile, EQUIVALENTS_DIR } from '../lib/equivalents.js';
import {
  checkExamplesFile,
  checkOfficialEquivalentsFile,
  checkShard,
  EXAMPLES_PATH,
  OFFICIAL_DIR,
  OFFICIAL_EQUIVALENTS_PATH,
  shardOf,
} from '../lib/official.js';

// Every path under <root>/<dir>, repo-relative with "/", sorted: { files, odd } (odd: neither a
// regular file nor a directory, as a symlink), or null when the directory does not exist.
async function walk(root, dir) {
  let dirents;
  try {
    dirents = await readdir(join(root, dir), { recursive: true, withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  const relativePath = (d) => relative(root, join(d.parentPath, d.name)).split(sep).join('/');
  return {
    files: dirents.filter((d) => d.isFile()).map(relativePath).sort(),
    odd: dirents.filter((d) => !d.isFile() && !d.isDirectory()).map(relativePath),
  };
}

const readText = (root, path) => readFile(join(root, path), 'utf8');

// Reads and checks every file under <root>/entries; with checkOfficial and checkEquivalents, the tree
// gate validate and compile share.
export async function checkTree(root) {
  const tree = await walk(root, ENTRIES_DIR);
  if (!tree) return { checked: [], errors: [], count: 0 };
  const { files, odd } = tree;
  const results = await Promise.all(files.map(async (path) => ({ path, ...(await checkEntryFile(path, await readText(root, path))) })));
  const checked = results.filter((r) => r.errors.length === 0);
  const errors = [
    ...odd.map((path) => `${path}: not a regular file`),
    ...results.flatMap((r) => r.errors),
    ...duplicatePairErrors(checked),
  ];
  return { checked, errors, count: files.length + odd.length };
}

// Files official/ may hold besides its shards.
const OFFICIAL_FILES = new Set(['README.md', 'sources.json', 'dropped.tsv', basename(EXAMPLES_PATH), basename(OFFICIAL_EQUIVALENTS_PATH)]);

// Reads and checks every shard under <root>/official (roadmap § Official base words), then
// examples.jsonl and equivalents.jsonl against the readings' headwords: { readings, examples,
// equivalents, errors }.
export async function checkOfficial(root) {
  const dir = join(root, OFFICIAL_DIR);
  let dirents;
  try {
    dirents = await readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return { readings: [], examples: [], equivalents: [], errors: [] };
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
  // and its Mandarin file, which the importer writes beside it
  const mandarin = dirents.some((d) => d.name === basename(OFFICIAL_EQUIVALENTS_PATH))
    ? await checkOfficialEquivalentsFile(await readFile(join(root, OFFICIAL_EQUIVALENTS_PATH), 'utf8'), new Set(readings.map((r) => r.headword)))
    : { equivalents: [], errors: shards.length > 0 ? [`${OFFICIAL_EQUIVALENTS_PATH}: missing`] : [] };
  return {
    readings,
    examples: checked.examples,
    equivalents: mandarin.equivalents,
    errors: [...errors, ...results.flatMap((r) => r.errors), ...checked.errors, ...mandarin.errors],
  };
}


// Reads and checks every file under <root>/equivalents (roadmap § Equivalents): { lines, errors }.
// Whether a line's headword names a card is compile's to say (an orphan is a warning, not an error).
export async function checkEquivalents(root) {
  const tree = await walk(root, EQUIVALENTS_DIR);
  if (!tree) return { lines: [], errors: [] };
  const results = await Promise.all(tree.files.map(async (path) => checkEquivalentsFile(path, await readText(root, path))));
  return { lines: results.flatMap((r) => r.lines), errors: [...tree.odd.map((path) => `${path}: not a regular file`), ...results.flatMap((r) => r.errors)] };
}
