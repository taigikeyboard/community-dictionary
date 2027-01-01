#!/usr/bin/env node
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

// Fails when a data file the site downloads grows past its budget (roadmap § Latency monitoring):
// the gzip -9 size of each built dist/ file (a few percent under what Cloudflare serves, at its own
// gzip level). validate.yml runs this file from the base revision against the head's build, so a
// pull request cannot raise its own budget. Run after `npm run build`, from the repository root
// (or pass it: node size-budget.js <root>).

// gzip -9 KB, about 1.2× the 2026-12-03 build (search 1,394, official 1,854, reference 838; home 7,
// given a round 16; the largest word page card file, cards/*.json, 34): room for months of
// contributions, not for a format change nobody measured. home.json: 20 since 2026-12-04, when its
// featured words began carrying every reading with its accents (12 KB that day); 28 since 2026-12-29,
// when each word began carrying its page's address (15 → 21 KB that day).
const BUDGET_KB = { 'home.json': 28, 'search.json': 1700, 'official.json': 2300, 'reference.json': 1000 };
// a directory's size is its largest file's: the one a reader may have to fetch
// cards: 54 since 2027-01-02, when the card files began carrying 教典's 解說 (39 → 45 KB that day).
// edits/*.json, the word pages' 編輯記錄 (2026-12-30), grows with every edit: 3 KB at its start
const DIRECTORY_BUDGET_KB = { cards: 54, edits: 8 };

const root = process.argv[2] ?? process.cwd();
const lines = ['| File | gzip | Budget |', '|---|---|---|'];
const over = [];
const gzipKb = async (file) => Math.round(gzipSync(await readFile(join(root, 'dist', file)), { level: 9 }).length / 1024);
const largest = async (dir) => Math.max(...(await Promise.all((await readdir(join(root, 'dist', dir))).map((name) => gzipKb(join(dir, name))))));
const sizes = [
  ...(await Promise.all(Object.entries(BUDGET_KB).map(async ([file, budget]) => [file, await gzipKb(file), budget]))),
  ...(await Promise.all(Object.entries(DIRECTORY_BUDGET_KB).map(async ([dir, budget]) => [`${dir}/ (largest)`, await largest(dir), budget]))),
];
for (const [file, kb, budget] of sizes) {
  lines.push(`| ${file} | ${kb} KB | ${budget} KB |`);
  if (kb > budget) over.push(`size-budget: dist/${file} is ${kb} KB gzip, over its ${budget} KB budget; shrink it, or raise its budget in scripts/size-budget.js on main first (CI reads the budget from the base revision) and re-run`);
}
console.log(lines.join('\n'));
for (const line of over) console.error(line);
if (over.length > 0) process.exitCode = 1;
