#!/usr/bin/env node
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from './compile.js';
import { unpackOfficialRow } from '../lib/official.js';
import { addedTimes, buildHome } from './home.js';
import { romanize } from './romanize.js';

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

if (!(await compile(root, { romanize }))) process.exitCode = 1;
else {
  const rows = JSON.parse(readFileSync(join(dist, 'search.json'), 'utf8'));
  // the homepage's featured-word pool and newest community words, from the same rows
  const official = JSON.parse(readFileSync(join(dist, 'official.json'), 'utf8')).map(unpackOfficialRow);
  const home = buildHome(rows, official, addedTimes(root));
  writeFileSync(join(dist, 'home.json'), JSON.stringify(home));
  console.log(`build-site: ${home.recent.length} recent, ${home.today.length} featured words → dist/home.json`);
  // the sitemap the site root's robots.txt points to (taigikeyboard.github.io): the homepage only, since the
  // card pages are hash routes, which search engines read as the homepage
  const siteUrl = /<link rel="canonical" href="([^"]+)">/.exec(page)?.[1];
  if (!siteUrl) throw new Error('build-site: site/index.html has no canonical link for the sitemap');
  writeFileSync(join(dist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n<url><loc>${siteUrl}</loc></url>\n</urlset>\n`);
  console.log('build-site: dist/ ready');
}
