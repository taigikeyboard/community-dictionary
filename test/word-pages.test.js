import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { editsFile } from '../lib/entry.js';
import { wordRoute } from '../site/logic.js';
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

// a card's page: its file, and its address
const pageOf = (...group) => ({ file: `${wordRoute(group)}.html`, href: wordRoute(group) });

test('first syllable: toneless, "#" for a reading that is not Latin', () => {
  assert.deepEqual(['Tsia̍h-pn̄g', 'ê', '--lah', '食'].map(firstSyllable), ['tsiah', 'e', 'lah', '#']);
});

test('a word with a meaning gets a page, a tag page and an index line; a bare reading\'s page is listed nowhere', (t) => {
  const eat = row('a1b2c3d4e5f60718', '食飯', 'tsia̍h-pn̄g', { equivalents: { zh: ['吃飯'] }, attestations: [attestation({ tags: ['食食'] })] });
  const bare = row('b2', '空空', 'khang-khang');
  const { dist, read } = distWith(t, { a1b2c3d4e5f60718: { rows: [eat] }, b2: { rows: [bare] } });
  const written = writeWordPages(dist, site);
  assert.deepEqual([written.words, written.pages], [1, 2]);
  const href = 'tsiah-png-a1b2c3d4';
  const page = read(`word/${href}.html`);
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
  assert.ok(page.includes('data-plain="a1b2c3d4e5f60718"') && !page.includes('noindex'));
  assert.ok(!sitemap.includes('khang-khang') && !read('words/index.html').includes('khang'));
  assert.ok(read('word/khang-khang-b2.html').includes('<meta name="robots" content="noindex">'));
});

test('words sharing a spelling have a page each, a headword read twice has one', (t) => {
  const zh = (value) => ({ equivalents: { zh: [value] } });
  const [a, b, c] = [row('a1', '香', 'hiunn', zh('香')), row('a2', '香', 'hionn', { headword: 'a1' }), row('c3', '香', 'phang', zh('芳香'))];
  const { dist, read } = distWith(t, { a1: { rows: [a, b] }, a2: { rows: [a, b] }, c3: { rows: [c] } });
  assert.equal(writeWordPages(dist, site).words, 2);
  assert.equal(read('word/hiunn-a1.html').match(/<article/g).length, 1);
  assert.ok(read('word/hiunn-a1.html').includes('hionn') && read('word/phang-c3.html').includes('芳香'));
});

test('a changed word has its 編輯記錄 in its page and, under the page\'s key, in the file the app reads', (t) => {
  const [head, accent, plain] = [row('a1', '香', 'hiunn'), row('a2', '香', 'hionn', { headword: 'a1' }), row('c3', '香', 'phang')];
  const { dist, read } = distWith(t, { a1: { rows: [head, accent] }, a2: { rows: [head, accent] }, c3: { rows: [plain] } });
  const edit = { time: Date.UTC(2026, 11, 29) / 1000, login: 'someone', word: ['香', 'hionn'], changes: [['tl', ['hiong'], ['hionn']]] };
  writeWordPages(dist, site, new Map([['octocat/a2', [edit]]]));
  const page = read(pageOf(head, accent).file);
  assert.ok(page.includes('編輯記錄（1）') && page.includes('2026-12-29 08:00'));
  const { a1: edits } = JSON.parse(read(editsFile(/data-plain="([^"]*)"/.exec(page)[1])));
  assert.deepEqual(edits.map(({ date, login }) => [date, login]), [['2026-12-29 08:00', 'someone'], ['2026-12-01', undefined], ['2026-12-01', undefined]]);
  assert.ok(!read(pageOf(plain).file).includes('編輯記錄'));
});

test('contributed text is escaped, and a hidden note stays off the page', (t) => {
  const bad = '<script>x</script>"&';
  const word = row('a1', bad, 'a', { equivalents: { zh: [bad] }, attestations: [attestation({ note: 'SECRET', accents: ['其他'], place: bad, credits: [bad], source: 'itaigi', examples: [{ hanji: bad, tl: bad }] })] });
  const { dist, read } = distWith(t, { a1: { rows: [word] } });
  writeWordPages(dist, site);
  const html = read(pageOf(word).file);
  assert.ok(html.includes('&lt;script&gt;x&lt;/script&gt;&quot;&amp;'));
  assert.ok(!html.includes('<script>x') && !html.includes('SECRET'));
});

test('names that would break a file or a deployment: a leading ".", a long tag, a syllable "index"', (t) => {
  const zh = { equivalents: { zh: ['x'] } };
  const { dist, read } = distWith(t, {
    c3: { rows: [row('c3', '索引', 'INDEX', zh)] },
  });
  assert.equal(writeWordPages(dist, site).words, 1);
  assert.ok(read('words/index.html').includes('href="words/index_.html"'));
  assert.equal(fileName('...啥'), '．..啥');
  const [long, other] = ['ē '.repeat(100), `${'ē '.repeat(100)}a`].map(fileName);
  assert.ok(Buffer.byteLength(long) <= 200);
  assert.notEqual(long, other);
});

test('two cards that would share an address stop the build', (t) => {
  const [a, b] = ['aaaaaaaa1', 'aaaaaaaa2'].map((key, i) => row(key, `詞${i}`, i === 0 ? 'sû' : 'sū'));
  const { dist } = distWith(t, { [a.key]: { rows: [a] }, [b.key]: { rows: [b] } });
  assert.throws(() => writeWordPages(dist, site), /share word\/su-aaaaaaaa\.html/);
});

test('404.html finds the site root from an address of any depth', (t) => {
  const { dist, read } = distWith(t, {});
  writeWordPages(dist, site);
  const [, script] = /<script>(document\.write.*?)<\/script>/.exec(read('404.html'));
  const baseAt = (pathname) => {
    let html = '';
    new Function('document', 'location', script)({ write: (text) => (html += text) }, { pathname });
    return html;
  };
  assert.equal(baseAt('/dict/word/%E9%A3%9F.html'), '<base href="/dict/">');
  assert.equal(baseAt('/word/a/b'), '<base href="/">');
  assert.equal(baseAt('/dict/nothing'), '<base href="/dict/">');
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
  const text = describe({ group: [long], examples: new Map() });
  assert.equal(Array.from(text).length, 160);
  assert.ok(text.startsWith('台語「食」：tsia̍h。華語：吃'));
});
