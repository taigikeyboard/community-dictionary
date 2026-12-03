#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

// Fails when a data file the site downloads grows past its budget (roadmap § Latency monitoring):
// the gzip -9 size of each built dist/ file (a few percent under what Cloudflare serves, at its own
// gzip level). validate.yml runs this file from the base revision against the head's build, so a
// pull request cannot raise its own budget. Run after `npm run build`, from the repository root
// (or pass it: node size-budget.js <root>).

// gzip -9 KB, about 1.2× the 2026-12-03 build (search 1,394, official 1,854, reference 838; home 7,
// given a round 16): room for months of contributions, not for a format change nobody measured.
const BUDGET_KB = { 'home.json': 16, 'search.json': 1700, 'official.json': 2300, 'reference.json': 1000 };

const root = process.argv[2] ?? process.cwd();
const lines = ['| File | gzip | Budget |', '|---|---|---|'];
const over = [];
for (const [file, budget] of Object.entries(BUDGET_KB)) {
  const kb = Math.round(gzipSync(await readFile(join(root, 'dist', file)), { level: 9 }).length / 1024);
  lines.push(`| ${file} | ${kb} KB | ${budget} KB |`);
  if (kb > budget) over.push(`size-budget: dist/${file} is ${kb} KB gzip, over its ${budget} KB budget; shrink it, or raise BUDGET_KB in scripts/size-budget.js on main first (CI reads the budget from the base revision) and re-run`);
}
console.log(lines.join('\n'));
for (const line of over) console.error(line);
if (over.length > 0) process.exitCode = 1;
