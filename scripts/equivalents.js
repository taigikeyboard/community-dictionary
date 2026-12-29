import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EQUIVALENT_LANGS, equivalentLines, equivalentPath } from '../lib/equivalents.js';
import { etymologyLines, etymologyPath } from '../lib/etymologies.js';

// The maintainer's scripts' side of equivalents/ (roadmap § Equivalents) and etymologies/ (§
// Etymology): reading and rewriting the shards, and moving a card's lines when a join or a fold
// empties its headword.

const root = fileURLToPath(new URL('..', import.meta.url));

// Each set of shards: its lines (lib/card-lines.js) and the shard a headword's lines are in.
const equivalentStore = (lang) => ({ lines: equivalentLines, pathOf: (headword) => equivalentPath(lang, headword) });
const STORES = [...EQUIVALENT_LANGS.map(equivalentStore), { lines: etymologyLines, pathOf: etymologyPath }];

// The lines of one store as file texts by path: sorted, each once, the first line's source kept.
function shardFiles({ lines: format, pathOf }, lines) {
  const files = Map.groupBy(format.canonical(lines), (line) => pathOf(line.headword));
  return new Map([...files].map(([path, group]) => [path, format.shardText(group)]));
}
// One language's equivalents as file texts by path (the maintainer's scripts write these).
export const equivalentFiles = (lang, lines) => shardFiles(equivalentStore(lang), lines);

// Writes `lines` of one store as the shards `paths` (each touched shard listed, so one left with
// no line is deleted); returns the paths whose text changed.
function writeShards(store, lines, paths, base) {
  const files = shardFiles(store, lines);
  const changed = [];
  for (const path of new Set([...paths, ...files.keys()])) {
    const file = join(base, path);
    const text = files.get(path);
    const before = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
    if (text === before) continue;
    if (text === undefined) unlinkSync(file);
    else {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
    changed.push(path);
  }
  return changed;
}

// A fold plan's equivalent moves and stranded cards as lines for the maintainer (typo-fix, audit).
export function printEquivalentMoves({ equivalentMoves, stranded }) {
  for (const { from, to } of equivalentMoves) console.log(`equivalents follow: ${from} → ${to} (any it has)`);
  for (const label of stranded) console.log(`equivalents stay: ${label} (its readings fold into two cards; move them by hand)`);
}

// Moves the equivalents, every language, and the etymologies of each `{ from, to }` card onto `to`
// (a join or a fold left no reading on `from`). A line `to` already has keeps `to`'s source. No `to`
// may be another move's `from` (callers only move onto a card that stays). Returns the shards changed.
export function moveCardLines(moves, base = root) {
  const toByFrom = new Map(moves.map(({ from, to }) => [from, to]));
  const changed = [];
  for (const store of STORES) {
    const paths = new Set(moves.flatMap(({ from, to }) => [store.pathOf(from), store.pathOf(to)]));
    const lines = [...paths].filter((path) => existsSync(join(base, path))).flatMap((path) => store.lines.parse(readFileSync(join(base, path), 'utf8')));
    if (!lines.some((line) => toByFrom.has(line.headword))) continue;
    // the lines that stay come first, so shardFiles keeps the target's own source for a line
    const staying = lines.filter((line) => !toByFrom.has(line.headword));
    const moved = lines.filter((line) => toByFrom.has(line.headword)).map((line) => ({ ...line, headword: toByFrom.get(line.headword) }));
    changed.push(...writeShards(store, [...staying, ...moved], paths, base));
  }
  return changed;
}
