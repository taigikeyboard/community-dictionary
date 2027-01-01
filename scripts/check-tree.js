import { readdir, readFile } from 'node:fs/promises';
import { basename, join, relative, sep } from 'node:path';
import { checkCorrectionFile, CORRECTIONS_DIR } from '../lib/corrections.js';
import { checkEntryFile, duplicatePairErrors, ENTRIES_DIR } from '../lib/entry.js';
import { checkEquivalentsFile, EQUIVALENTS_DIR } from '../lib/equivalents.js';
import { checkEtymologiesFile, ETYMOLOGIES_DIR } from '../lib/etymologies.js';
import {
  checkDefinitionsFile,
  checkExamplesFile,
  checkOfficialEquivalentsFile,
  checkOfficialEtymologiesFile,
  checkRelationsFile,
  checkShard,
  DEFINITIONS_PATH,
  EXAMPLES_PATH,
  OFFICIAL_DIR,
  OFFICIAL_EQUIVALENTS_PATH,
  OFFICIAL_ETYMOLOGIES_PATH,
  RELATIONS_PATH,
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
const OFFICIAL_FILES = new Set(['README.md', 'sources.json', 'dropped.tsv', ...[EXAMPLES_PATH, OFFICIAL_EQUIVALENTS_PATH, OFFICIAL_ETYMOLOGIES_PATH, RELATIONS_PATH, DEFINITIONS_PATH].map((path) => basename(path))]);

// Reads and checks every shard under <root>/official (roadmap § Official base words), then
// the files keyed by headword against the readings' headwords: { readings, examples, equivalents,
// etymologies, relations, definitions, errors }.
export async function checkOfficial(root) {
  const dir = join(root, OFFICIAL_DIR);
  let dirents;
  try {
    dirents = await readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return { readings: [], examples: [], equivalents: [], etymologies: [], relations: [], definitions: [], errors: [] };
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
  const headwords = new Set(readings.map((r) => r.headword));
  // a snapshot with readings has every other file too (the importer always writes them)
  const present = new Set(dirents.map((d) => d.name));
  const checkFile = async (path, check) => {
    if (present.has(basename(path))) return check(await readFile(join(root, path), 'utf8'), headwords);
    return { errors: shards.length > 0 ? [`${path}: missing`] : [] };
  };
  const [examples, equivalents, etymologies, relations, definitions] = await Promise.all([
    checkFile(EXAMPLES_PATH, checkExamplesFile),
    checkFile(OFFICIAL_EQUIVALENTS_PATH, checkOfficialEquivalentsFile),
    checkFile(OFFICIAL_ETYMOLOGIES_PATH, checkOfficialEtymologiesFile),
    checkFile(RELATIONS_PATH, checkRelationsFile),
    checkFile(DEFINITIONS_PATH, checkDefinitionsFile),
  ]);
  return {
    readings,
    examples: examples.examples ?? [],
    equivalents: equivalents.equivalents ?? [],
    etymologies: etymologies.items ?? [],
    relations: relations.items ?? [],
    definitions: definitions.items ?? [],
    errors: [...errors, ...[...results, examples, equivalents, etymologies, relations, definitions].flatMap((r) => r.errors)],
  };
}

// Reads and checks every file under <root>/<dir> with `check(path, text)` → { lines, errors }.
// Whether a line's headword names a card is compile's to say (an orphan is a warning, not an error).
async function checkCardLines(root, dir, check) {
  const tree = await walk(root, dir);
  if (!tree) return { lines: [], errors: [] };
  const results = await Promise.all(tree.files.map(async (path) => check(path, await readText(root, path))));
  return { lines: results.flatMap((r) => r.lines), errors: [...tree.odd.map((path) => `${path}: not a regular file`), ...results.flatMap((r) => r.errors)] };
}

// Every file under <root>/equivalents (roadmap § Equivalents), and under <root>/etymologies
// (roadmap § Etymology): { lines, errors }.
export const checkEquivalents = (root) => checkCardLines(root, EQUIVALENTS_DIR, checkEquivalentsFile);
export const checkEtymologies = (root) => checkCardLines(root, ETYMOLOGIES_DIR, checkEtymologiesFile);

// Every file under <root>/corrections (roadmap § Editing official readings): { corrections, errors },
// sorted by headword.
export async function checkCorrections(root) {
  const { lines: corrections, errors } = await checkCardLines(root, CORRECTIONS_DIR, (path, text) => {
    const { correction, errors } = checkCorrectionFile(path, text);
    return { lines: correction ? [correction] : [], errors };
  });
  return { corrections, errors };
}
