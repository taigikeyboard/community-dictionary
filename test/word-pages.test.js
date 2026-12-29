import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { describe, fileName, firstSyllable, sitemaps, writeWordPages } from '../scripts/word-pages.js';
import { tempRoot } from './fixtures.js';

// The plain pages search engines read (scripts/word-pages.js).

const SITE = 'https://example.test/dict/';
const site = { siteUrl: SITE, topbar: '<header></header>' };
const attestation = (extra = {}) => ({ accents: [], place: '', tags: [], examples: [], note: '', provenance: '', source: '', contributor: 'octocat', contributor_id: 1, credits: [], submitted: '2026-12-01', editors: [], ...extra });
const row = (key, hanji, tl, extra = {}) => ({ key, hanji, tl, poj: '', tps: '', attestations: [attestation()], ...extra });

// a dist/ whose one cards file holds `cards`
function distWith(t, cards) {
  const dist = tempRoot(t);
  mkdirSync(join(dist, 'cards'), { recursive: true });
  writeFileSync(join(dist, 'cards', '00.json'), JSON.stringify(cards));
  return { dist, read: (file) => readFileSync(join(dist, file), 'utf8') };
}

test('first syllable: toneless, "#" for a reading that is not Latin', () => {
  assert.deepEqual(['Tsia̍h-pn̄g', 'ê', '--lah', '食'].map(firstSyllable), ['tsiah', 'e', 'lah', '#']);
});

test('a word with a meaning gets a page, a tag page and an index line; a bare reading gets none', (t) => {
  const eat = row('a1', '食飯', 'tsia̍h-pn̄g', { equivalents: { zh: ['吃飯'] }, attestations: [attestation({ tags: ['食食'] })] });
  const bare = row('b2', '空空', 'khang-khang');
  const { dist, read } = distWith(t, { a1: { rows: [eat] }, b2: { rows: [bare] } });
  assert.equal(writeWordPages(dist, site).words, 1);
  const href = `${encodeURIComponent('食飯')}.html`;
  const page = read('word/食飯.html');
  assert.match(page, /<title>食飯 tsia̍h-pn̄g 台語 · /);
  assert.ok(page.includes(`<link rel="canonical" href="${SITE}word/${href}">`));
  assert.ok(page.includes('吃飯'));
  assert.ok(read('tags/食食.html').includes(`href="word/${href}"`));
  // the 台羅 switch hides .tl (site/styles.css)
  assert.ok(read('tags/食食.html').includes('<span class="tl">tsia̍h-pn̄g</span>'));
  assert.ok(read('tags/食食.html').includes('<p class="tl">'));
  assert.ok(read('words/tsiah.html').includes(`href="word/${href}"`));
  const sitemap = read('sitemap.xml');
  assert.ok(sitemap.includes(`<loc>${SITE}word/${href}</loc>`));
  assert.ok(!sitemap.includes(encodeURIComponent('空空')));
});

test('words sharing a spelling share a page, a headword read twice has one card', (t) => {
  const zh = (value) => ({ equivalents: { zh: [value] } });
  const [a, b, c] = [row('a1', '香', 'hiunn', zh('香')), row('a2', '香', 'hionn', { headword: 'a1' }), row('c3', '香', 'phang', zh('芳香'))];
  const { dist, read } = distWith(t, { a1: { rows: [a, b] }, a2: { rows: [a, b] }, c3: { rows: [c] } });
  assert.equal(writeWordPages(dist, site).words, 1);
  assert.equal(read('word/香.html').match(/<article/g).length, 2);
});

test('contributed text is escaped, and a hidden note stays off the page', (t) => {
  const bad = '<script>x</script>"&';
  const word = row('a1', bad, 'a', { equivalents: { zh: [bad] }, attestations: [attestation({ note: 'SECRET', accents: ['其他'], place: bad, credits: [bad], source: 'itaigi', examples: [{ hanji: bad, tl: bad }] })] });
  const { dist, read } = distWith(t, { a1: { rows: [word] } });
  writeWordPages(dist, site);
  const html = read(`word/${fileName(bad)}.html`);
  assert.ok(html.includes('&lt;script&gt;x&lt;/script&gt;&quot;&amp;'));
  // what site/app.js renderPlain reads back to load the cards
  const [, plain] = /data-plain="([^"]*)"/.exec(html);
  const text = plain.replace(/&(lt|gt|quot|amp);/g, (_, name) => ({ lt: '<', gt: '>', quot: '"', amp: '&' })[name]);
  assert.deepEqual(JSON.parse(text), [[bad, 'a']]);
  assert.ok(!html.includes('<script>x') && !html.includes('SECRET'));
});

test('names that would break a file or a deployment: "/", a leading ".", a long reading, a syllable "index"', (t) => {
  const zh = { equivalents: { zh: ['x'] } };
  const { dist, read } = distWith(t, {
    a1: { rows: [row('a1', '公里/分', 'kong-lí', zh)] },
    b2: { rows: [row('b2', '公里／分', 'kong-lí', { headword: 'b2', ...zh })] },
    c3: { rows: [row('c3', '索引', 'INDEX', zh)] },
  });
  assert.equal(writeWordPages(dist, site).words, 2);
  assert.equal(read('word/公里／分.html').match(/<article/g).length, 2);
  assert.ok(read('words/index.html').includes('href="words/index_.html"'));
  assert.equal(fileName('...啥'), '．..啥');
  const [long, other] = ['ē '.repeat(100), `${'ē '.repeat(100)}a`].map(fileName);
  assert.ok(Buffer.byteLength(long) <= 200);
  assert.notEqual(long, other);
});

test('a tag past 300 words takes more pages, and a group holds its children\'s words', (t) => {
  const zh = { equivalents: { zh: ['x'] } };
  const cards = Object.fromEntries(Array.from({ length: 301 }, (_, i) => [`k${i}`, { rows: [row(`k${i}`, `詞${i}`, 'sû', { ...zh, attestations: [attestation({ tags: [i === 0 ? '工具' : '家私'] })] })] }]));
  const { dist, read } = distWith(t, cards);
  writeWordPages(dist, site);
  const count = (file) => read(file).match(/href="word\//g).length;
  assert.deepEqual([count('tags/家私.html'), count('tags/家私-2.html'), count('tags/工具.html')], [300, 1, 1]);
});

test('the sitemap splits under an index past 50,000 addresses', () => {
  assert.deepEqual([...sitemaps(SITE, ['index.html']).keys()], ['sitemap.xml']);
  const split = sitemaps(SITE, Array.from({ length: 50001 }, (_, i) => `word/${i}.html`));
  assert.deepEqual([...split.keys()], ['sitemap-1.xml', 'sitemap-2.xml', 'sitemap.xml']);
  assert.ok(split.get('sitemap.xml').includes(`<sitemap><loc>${SITE}sitemap-2.xml</loc></sitemap>`));
});

test('a description fits a search result', () => {
  const long = row('a1', '食', 'tsia̍h', { equivalents: { zh: ['吃'.repeat(300)] } });
  const text = describe('食', [{ group: [long], examples: new Map() }]);
  assert.equal(Array.from(text).length, 160);
  assert.ok(text.startsWith('台語「食」：tsia̍h。華語：吃'));
});
