#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { entryPath, fromItaigi, serializeEntry } from '../lib/entry.js';
import { unpackOfficialRow } from '../lib/official.js';
import { headwordOf } from '../site/logic.js';
import { moveEquivalents } from './equivalents.js';

// The maintainer's review of accent variants (the /accent-review skill, roadmap § Accent variants on
// one card): readings that share a Hanji but sit under different headwords, listed for a verdict,
// then the confirmed joins written into the entry files. Decisions live in
// docs/accent-variants/decisions.tsv, so a reading is asked about once.
//
//   node scripts/accent-review.js candidates [--limit N] [--offset N] [--json] → one group a line
//   node scripts/accent-review.js apply [--date YYYY-MM-DD] [--write]          → dry run unless --write
//
// `apply` takes the `join` lines of one date (default today): a batch, never the whole history, so
// a reading split off later is not joined again. Reads the built dist/search.json and
// dist/official.json (run `npm run build` first).

const root = fileURLToPath(new URL('..', import.meta.url));
export const DECISIONS = 'docs/accent-variants/decisions.tsv';
export const VERDICTS = Object.freeze(['join', 'apart', 'typo', 'unsure']);
export const READING_SEPARATOR = ' / ';

const isOfficial = (row) => Boolean(row.official);
// headwords an official reading holds, over every row (a row of another Hanji counts too)
const officialHeadwords = (rows) => new Set(rows.filter(isOfficial).map(headwordOf));
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// decisions.tsv: a header, then date, hanji, verdict, readings ("a / b"), note per line.
export function parseDecisions(text) {
  return text
    .split(/\r?\n/)
    .slice(1)
    .filter((line) => line.trim() !== '')
    .map((line, i) => {
      const [date, hanji, verdict, readings, note = ''] = line.split('\t');
      if (readings === undefined) throw new Error(`${DECISIONS}:${i + 2}: needs date, hanji, verdict and readings, tab-separated`);
      if (!VERDICTS.includes(verdict)) throw new Error(`${DECISIONS}:${i + 2}: unknown verdict "${verdict}" for ${hanji} (one of ${VERDICTS.join(', ')})`);
      return { date, hanji, verdict, readings: readings.split(READING_SEPARATOR).map((tl) => tl.trim()), note };
    });
}

// Every row (community, iTaigi and official alike) grouped by Hanji, where the group's readings sit
// under more than one headword and at least one of them could move (two or more headwords that are
// all official are never joined: two 教典 詞目); groups whose every reading already has a decision are
// left out (an `unsure` one too: grep decisions.tsv for those). Each group lists its headwords, the
// official ones first, and their readings; `community` marks a group where a contributor's own file
// (not iTaigi's, not under an official headword) could move, so the maintainer can leave it to them.
export function findCandidates(rows, decisions = []) {
  const official = officialHeadwords(rows);
  const decided = new Map();
  for (const d of decisions) {
    const seen = decided.get(d.hanji) ?? new Set();
    for (const tl of d.readings) seen.add(tl);
    decided.set(d.hanji, seen);
  }
  const byHanji = new Map();
  for (const row of rows) {
    if (!row.hanji) continue;
    const group = byHanji.get(row.hanji) ?? [];
    group.push(row);
    byHanji.set(row.hanji, group);
  }
  const candidates = [];
  for (const [hanji, group] of byHanji) {
    const byHeadword = new Map();
    for (const row of group) {
      const list = byHeadword.get(headwordOf(row)) ?? [];
      list.push(row);
      byHeadword.set(headwordOf(row), list);
    }
    if (byHeadword.size < 2) continue;
    const headwords = [...byHeadword].map(([headword, members]) => ({ headword, official: official.has(headword), readings: members }));
    if (headwords.every((h) => h.official)) continue;
    const seen = decided.get(hanji);
    if (seen && group.every((row) => seen.has(row.tl))) continue;
    headwords.sort((a, b) => Number(b.official) - Number(a.official));
    const community = headwords.some((h) => !h.official && h.readings.some((row) => row.attestations.some((a) => !fromItaigi(a))));
    candidates.push({
      hanji,
      community,
      headwords: headwords.map(({ headword, official: isOfficialHeadword, readings }) => ({
        headword,
        official: isOfficialHeadword,
        readings: readings.map(readingOf),
      })),
    });
  }
  return candidates.sort((a, b) => compare(a.hanji, b.hanji));
}

// A reading as review lines show it: its spelling, whether it is official, who gave it, a note's first line.
export const readingOf = (row) => ({
  tl: row.tl,
  official: isOfficial(row),
  by: [...new Set(row.attestations.map((a) => (fromItaigi(a) ? 'iTaigi' : a.contributor)))],
  note: (row.attestations.find((a) => !fromItaigi(a) && a.note)?.note ?? '').split('\n')[0],
});

// e.g. âng-khak[官], âng-kiok (iTaigi) 「紅色的麴」
export const readingLabel = (r) => `${r.tl}${r.official ? '[官]' : ''}${r.by.length > 0 ? ` (${r.by.join(', ')})` : ''}${r.note ? ` 「${r.note}」` : ''}`;

// One group on one line for review: [社群] first when a contributor's own file could move, headwords
// split by ‖ (官 marks an official headword or reading), each reading with who gave it and the
// first line of a note, e.g. 紅麴 ‖ 官 âng-khak[官] ‖ âng-kiok (iTaigi)
export const candidateLine = ({ hanji, community, headwords }) =>
  [
    `${community ? '[社群] ' : ''}${hanji}`,
    ...headwords.map(({ official, readings }) =>
      [official ? '官' : '', readings.map(readingLabel).join(READING_SEPARATOR)].filter(Boolean).join(' '),
    ),
  ].join(' ‖ ');

// The entry files a join rewrites: for one decision's readings, the headword they all take (an
// official one, which outranks any file; else the headword of the reading with the earliest
// attestation, as roadmap § Accent variants on one card), and every attestation file of a reading
// not on it, and `equivalentMoves`: each headword the join empties, { from, to: target }, whose
// equivalents follow (scripts/equivalents.js). Throws when the readings span two official
// headwords, a reading is missing, or a headword that would be left behind still holds readings
// outside the decision (they would split from their card).
export function planJoin(rows, { hanji, readings }) {
  const members = readings.map((tl) => {
    const row = rows.find((r) => r.hanji === hanji && r.tl === tl);
    if (!row) throw new Error(`${DECISIONS}: ${hanji} ${tl} is not a reading in dist/ (rebuild, or fix the line)`);
    return row;
  });
  const official = officialHeadwords(rows);
  const officialOnes = [...new Set(members.map(headwordOf).filter((headword) => official.has(headword)))];
  if (officialOnes.length > 1) throw new Error(`${DECISIONS}: ${hanji} joins two official headwords (${officialOnes.join(', ')}); 教典 keeps them apart — list only the readings of one`);
  const earliest = (row) => row.attestations.map((a) => a.submitted).sort()[0] ?? '9999';
  const target = officialOnes[0] ?? headwordOf([...members].sort((a, b) => compare(earliest(a), earliest(b)))[0]);
  const moving = members.filter((row) => headwordOf(row) !== target);
  for (const headword of new Set(moving.map(headwordOf))) {
    const left = rows.filter((row) => headwordOf(row) === headword && !members.includes(row));
    if (left.length > 0) throw new Error(`${DECISIONS}: ${hanji} leaves ${left.map((row) => `${row.hanji} ${row.tl}`).join(', ')} behind on ${headword}; list them in the join too, or mark them apart`);
  }
  const files = moving.flatMap((row) => row.attestations.map((a) => entryPath(a.contributor, row.key)));
  const equivalentMoves = [...new Set(moving.map(headwordOf))].map((from) => ({ from, to: target }));
  return { hanji, target, files, equivalentMoves };
}

// Sets `headword` in each planned file (canonical form, lib/entry.js serializeEntry); returns the
// files changed.
export function writeJoin({ target, files }, base = root) {
  const changed = [];
  for (const file of files) {
    const path = join(base, file);
    const entry = JSON.parse(readFileSync(path, 'utf8'));
    if (entry.headword === target) continue;
    writeFileSync(path, serializeEntry({ ...entry, headword: target }));
    changed.push(file);
  }
  return changed;
}

export function loadRows() {
  const search = JSON.parse(readFileSync(join(root, 'dist', 'search.json'), 'utf8'));
  const official = JSON.parse(readFileSync(join(root, 'dist', 'official.json'), 'utf8')).map(unpackOfficialRow);
  return [...search, ...official];
}

// A decision file of this repository parsed, or none yet: [].
export function loadTsv(path, parse) {
  try {
    return parse(readFileSync(join(root, path), 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}

export const loadDecisions = () => loadTsv(DECISIONS, parseDecisions);

// today on the maintainer's clock (the date decisions.tsv lines carry), not UTC's
export const localDate = (now = new Date()) => [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');

export const option = (args, name) => {
  const at = args.indexOf(name);
  return at < 0 ? undefined : args[at + 1];
};
export const count = (args, name, fallback) => {
  const value = option(args, name);
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value)) throw new Error(`${name} needs a whole number, got "${value}"`);
  return Number(value);
};

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2);
  const rows = loadRows();
  if (command === 'candidates') {
    const all = findCandidates(rows, loadDecisions());
    const offset = count(args, '--offset', 0);
    const batch = all.slice(offset, offset + count(args, '--limit', 20));
    if (args.includes('--json')) console.log(JSON.stringify({ total: all.length, offset, groups: batch }, null, 1));
    else {
      console.log(`# ${all.length} group(s) left; showing ${offset + 1}–${offset + batch.length}`);
      for (const line of batch.map(candidateLine)) console.log(line);
    }
  } else if (command === 'apply') {
    const write = args.includes('--write');
    const date = option(args, '--date') ?? localDate();
    // every join of the batch is planned before the first file is written, so a bad line stops all
    const plans = loadDecisions()
      .filter((d) => d.verdict === 'join' && d.date === date)
      .map((d) => planJoin(rows, d));
    let total = 0;
    for (const plan of plans) {
      // equivalents first, as writeFolds: a rerun after the headword lines changed plans no move
      const shards = write ? moveEquivalents(plan.equivalentMoves) : [];
      const files = write ? writeJoin(plan) : plan.files;
      if (files.length + shards.length > 0) console.log(`${plan.hanji} → ${plan.target}: ${[...files, ...shards].join(' ')}`);
      if (!write) for (const { from, to } of plan.equivalentMoves) console.log(`  equivalents follow: ${from} → ${to} (any it has)`);
      total += files.length + shards.length;
    }
    console.log(`accent-review: ${plans.length} join(s) of ${date}, ${total} file(s) ${write ? 'rewritten' : 'to rewrite (dry run; --write to apply)'}`);
  } else {
    console.error('usage: node scripts/accent-review.js candidates [--limit N] [--offset N] [--json] | apply [--date YYYY-MM-DD] [--write]');
    process.exitCode = 2;
  }
}
