#!/usr/bin/env node
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile, onTheirCards } from './compile.js';
import { unpackOfficialRow } from '../lib/official.js';
import { MAINTAINED_FILE } from '../lib/entry.js';
import { correctedEquivalents, maintainedEntries, readCardEdits, readCorrectionEdits, readHistory } from './edits.js';
import { addedTimes, buildHome } from './home.js';
import { romanize } from './romanize.js';
import { cut, siteOf, writeWordPages } from './word-pages.js';

// Builds the static site into dist/: the pages, the shared lib/ (native ES modules, no bundler)
// and the data compiled from entries/ (community and iTaigi words alike) and official/. dist/ mirrors the repo layout so site/*.js can import ../lib/entry.js.

// repo root from this file's location, so the build works from any working directory
const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');
const SITE_MODULES = readdirSync(join(root, 'site')).filter((name) => name.endsWith('.js'));
const LIB_MODULES = readdirSync(join(root, 'lib')).filter((name) => name.endsWith('.js'));

// The block index.html holds at <!-- build-site:modules -->: the preload list.
function moduleTags() {
  const preload = [...LIB_MODULES.map((name) => `lib/${name}`), ...SITE_MODULES.map((name) => `site/${name}`)];
  return preload.map((href) => `  <link rel="modulepreload" href="${href}">`).join('\n');
}

rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, 'site'), { recursive: true });
for (const file of ['styles.css', 'favicon.svg', 'batch-template.csv']) cpSync(join(root, 'site', file), join(dist, file));
const page = readFileSync(join(root, 'site', 'index.html'), 'utf8');
if (!page.includes('<!-- build-site:modules -->')) throw new Error('build-site: site/index.html lost its <!-- build-site:modules --> marker');
writeFileSync(join(dist, 'index.html'), page.replace('  <!-- build-site:modules -->', moduleTags()));
// every site module, so a new one needs no edit anywhere
for (const file of SITE_MODULES) cpSync(join(root, 'site', file), join(dist, 'site', file));
cpSync(join(root, 'lib'), join(dist, 'lib'), { recursive: true });

const compiled = await compile(root, { romanize });
if (!compiled) process.exitCode = 1;
else {
  const rows = JSON.parse(readFileSync(join(dist, 'search.json'), 'utf8'));
  // the homepage's featured-word pool and newest community words, from the same rows
  const official = JSON.parse(readFileSync(join(dist, 'official.json'), 'utf8')).map(unpackOfficialRow);
  const home = buildHome(rows, official, addedTimes(root));
  writeFileSync(join(dist, 'home.json'), JSON.stringify(home));
  console.log(`build-site: ${home.recent.length} recent, ${home.today.length} featured words → dist/home.json`);
  // the pages search engines read, and the sitemap the site root's robots.txt points to
  // (taigikeyboard.github.io)
  cpSync(join(root, 'site', 'plain', 'plain.js'), join(dist, 'plain.js'));
  writeFileSync(join(dist, 'shell.html'), `${cut(page, /<button class="corner-button sidebar-toggle"[^]*?<\/aside>/)}\n${moduleTags()}\n`);
  const { edits, born } = readHistory(root);
  const changes = readCardEdits(root);
  writeFileSync(join(dist, MAINTAINED_FILE), JSON.stringify(maintainedEntries(edits, rows, correctedEquivalents(changes))));
  // a card shows the lines on its words' own headwords too, so their changes with them
  const lines = [...changes].flatMap(([headword, list]) => list.map((change) => ({ headword, change })));
  const cardChanges = new Map([...Map.groupBy(onTheirCards(lines, compiled.checked, compiled.rows), ({ headword }) => headword)].map(([headword, list]) => [headword, list.map(({ change }) => change)]));
  const { words, pages, addresses } = writeWordPages(dist, siteOf(page), edits, { changes: cardChanges, born, corrections: readCorrectionEdits(root, compiled.imported) });
  console.log(`build-site: ${pages} word pages, ${words} of them listed, ${addresses} addresses → dist/sitemap.xml`);
  console.log('build-site: dist/ ready');
}
