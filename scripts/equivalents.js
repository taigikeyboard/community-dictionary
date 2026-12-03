import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EQUIVALENT_LANGS, equivalentPath, serializeEquivalent } from '../lib/equivalents.js';

// The maintainer's scripts' side of equivalents/ (roadmap § Equivalents): reading and rewriting the
// shards, and moving a card's lines when a join or a fold empties its headword.

const root = fileURLToPath(new URL('..', import.meta.url));

// The lines of one language as file texts by path (the maintainer's scripts write these): sorted,
// each (headword, value) once, the first line's source kept.
export function equivalentFiles(lang, lines) {
  const unique = new Map();
  for (const line of lines) {
    const id = `${line.headword}\n${line.value}`;
    if (!unique.has(id)) unique.set(id, { headword: line.headword, value: line.value, source: line.source });
  }
  const sorted = [...unique].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, line]) => line);
  const files = Map.groupBy(sorted, (line) => equivalentPath(lang, line.headword));
  return new Map([...files].map(([path, group]) => [path, `${group.map(serializeEquivalent).join('\n')}\n`]));
}

// One shard's lines, or [] when it does not exist.
export function readEquivalents(path, base = root) {
  const file = join(base, path);
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

// Writes `lines` of one language as the shards `paths` (each touched shard listed, so one left with
// no line is deleted); returns the paths whose text changed.
export function writeEquivalents(lang, lines, paths, base = root) {
  const files = equivalentFiles(lang, lines);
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

// Moves the equivalents of each `{ from, to }` card, every language, onto `to` (a join or a fold
// left no reading on `from`). A value `to` already has keeps `to`'s line and source. No `to` may be
// another move's `from` (callers only move onto a card that stays). Returns the shards changed.
export function moveEquivalents(moves, base = root) {
  const toByFrom = new Map(moves.map(({ from, to }) => [from, to]));
  const changed = [];
  for (const lang of EQUIVALENT_LANGS) {
    const paths = new Set(moves.flatMap(({ from, to }) => [equivalentPath(lang, from), equivalentPath(lang, to)]));
    const lines = [...paths].flatMap((path) => readEquivalents(path, base));
    if (!lines.some((line) => toByFrom.has(line.headword))) continue;
    // the lines that stay come first, so equivalentFiles keeps the target's own source for a value
    const staying = lines.filter((line) => !toByFrom.has(line.headword));
    const moved = lines.filter((line) => toByFrom.has(line.headword)).map((line) => ({ ...line, headword: toByFrom.get(line.headword) }));
    changed.push(...writeEquivalents(lang, [...staying, ...moved], paths, base));
  }
  return changed;
}
