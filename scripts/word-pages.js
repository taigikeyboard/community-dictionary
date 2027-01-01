import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, escapeHtml } from './static-dom.js';
import { cardEdits } from './edits.js';
import { editsFile } from '../lib/entry.js';
import { EQUIVALENT_LANGS } from '../lib/equivalents.js';
import { cardList } from '../site/cards.js';
import { unpackCard } from '../site/data.js';
import { h } from '../site/dom.js';
import { historySection } from '../site/history.js';
import { foldSearch, headwordOf, rowTags, tagRoute, wordLabel, wordRoute, wordTitle } from '../site/logic.js';
import { backButton, hero, pageTitle } from '../site/page.js';
import { HTML_LANG, t } from '../site/strings.js';
import { TAG_BY_NAME, tagReading, tagWithChildren } from '../site/tags.js';

// The word pages, and plain lists of them for search engines (roadmap § Search engines, § Word page
// addresses): the app's other pages are hash routes, which a crawler reads as the homepage. dist/word/
// holds a page per card, at the address site/logic.js wordRoute gives it, for readers and crawlers both;
// dist/tags/ lists them by tag and dist/words/ by first syllable (every word has one, not every word
// a tag), so a crawler reaches each from the homepage. The cards come from dist/cards/, the files the
// page loads once open, drawn by the app's own site/cards.js (scripts/static-dom.js); once open, the
// page loads the app (site/plain/plain.js), which puts a live card and the discussion in its place. dist/404.html is what GitHub
// Pages answers any other address with (site/app.js renderMissing).

// one sitemap file's limit (https://www.sitemaps.org/protocol.html)
const SITEMAP_LIMIT = 50000;
const DESCRIPTION_LENGTH = 160;
// words on one page of a tag (動作 holds some 3,000)
const TAG_PAGE_SIZE = 300;
const OTHER_SYLLABLE = '#';
// a file name's bytes before ".html" and a page number (ext4 allows 255 in all)
const NAME_BYTES = 200;

const unique = (values) => [...new Set(values.filter(Boolean))];
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// A tag as a file name: "/" would be a directory, the Pages upload skips a leading ".", and
// a long one is cut, with a hash to tell it from another cut at the same place.
export function fileName(name) {
  const safe = name.replaceAll('/', '／').replace(/^\./, '．');
  if (Buffer.byteLength(safe) <= NAME_BYTES) return safe;
  let cut = '';
  for (const char of safe) {
    if (Buffer.byteLength(cut + char) > NAME_BYTES - 9) break;
    cut += char;
  }
  return `${cut}-${createHash('sha256').update(name).digest('hex').slice(0, 8)}`;
}
const tagFile = (tag, page = 0) => `tags/${fileName(tag)}${page === 0 ? '' : `-${page + 1}`}.html`;

// A reading as the lists sort it: toneless, the light tone's leading "--" (--khih-lih) left out.
const sortKey = (tl) => foldSearch(tl).replace(/^-+/, '');
// The first syllable of a reading ("tsia̍h-pn̄g" → "tsiah"), or "#" when it is not Latin.
export const firstSyllable = (tl) => /^[a-z]+/.exec(sortKey(tl))?.[0] ?? OTHER_SYLLABLE;
// "_" is in no syllable, so neither name meets another's; index.html is the list of syllables
const syllableFile = (syllable) => `words/${syllable === OTHER_SYLLABLE ? '_' : syllable === 'index' ? 'index_' : syllable}.html`;

// a file's address under the site; a word page's has no ".html" (GitHub Pages finds the file without)
const address = (file) => file.split('/').map(encodeURIComponent).join('/').replace(/(^|\/)index\.html$/, '$1').replace(/^(word\/.*)\.html$/, '$1');

// The cards files' cards by page: file → { group, examples, relations, definitions } (site/data.js unpackCard).
export function cardsByFile(files) {
  const seen = new Set();
  const cards = new Map();
  for (const file of files) {
    for (const [key, card] of Object.entries(file)) {
      const word = unpackCard(card, key);
      const [lead] = word.group;
      if (seen.has(headwordOf(lead))) continue;
      seen.add(headwordOf(lead));
      const file = `${wordRoute(word.group)}.html`;
      // two readings alike without tones and in their keys' first 8 characters
      if (cards.has(file)) throw new Error(`word-pages: ${wordLabel(lead)} and ${wordLabel(cards.get(file).group[0])} share ${file}; lengthen PAGE_KEY_LENGTH (site/logic.js)`);
      cards.set(file, word);
    }
  }
  return cards;
}
// Whether search engines are given a card's page: one with neither an equivalent nor an example is a
// word and its reading alone, what they call thin.
const isListed = (card) => examplesOf(card).length > 0 || card.group.some((row) => row.equivalents);

const examplesOf = ({ group, examples }) => [...group.flatMap((row) => row.attestations.flatMap((a) => a.examples)), ...[...examples.values()].flat()];
const equivalentsOf = ({ group }, lang) => group.find((row) => row.equivalents)?.equivalents[lang] ?? [];

// The page's <meta name="description">: readings, equivalents, then an example, cut to what a
// result shows.
export function describe(card) {
  const title = wordTitle(card.group[0]);
  const readings = unique(card.group.map((row) => row.tl));
  const parts = [`台語「${title}」${title === readings[0] ? '' : `：${readings.slice(0, 6).join('、')}`}`];
  for (const lang of EQUIVALENT_LANGS) {
    const values = equivalentsOf(card, lang);
    if (values.length > 0) parts.push(`${t(`field.${lang}`)}：${values.join('、')}`);
  }
  const [example] = examplesOf(card);
  if (example) parts.push(`${t('field.examples')}：${[example.hanji, example.tl].filter(Boolean).join(' ')}`);
  const text = Array.from(parts.join('。').replace(/\s+/g, ' '));
  return text.length > DESCRIPTION_LENGTH ? `${text.slice(0, DESCRIPTION_LENGTH - 1).join('')}…` : text.join('');
}

const TAG_ROUTE = tagRoute('');
// a site tag's link goes to its plain page here, which a crawler can follow
function plainHref(href) {
  if (!href.startsWith(TAG_ROUTE)) return href;
  const tag = decodeURIComponent(href.slice(TAG_ROUTE.length));
  return TAG_BY_NAME.has(tag) ? address(tagFile(tag)) : href;
}

// One page. <base> puts every relative address (the app's hash routes and data files too) at the site
// root. `main` holds what the app needs to take the page over (site/app.js renderPlain): `page`, and on a
// word page the card's `key`. Without `isIndexed`, search engines are told to leave it out.
function pageHtml({ siteUrl, topbar, file, title, description, page = 'list', key = '', isIndexed = true, base = `<base href="${file.split('/').slice(1).map(() => '../').join('')}">`, body }) {
  const url = escapeHtml(`${siteUrl}${address(file)}`);
  const [name, about] = [escapeHtml(pageTitle(title)), escapeHtml(description)];
  return `<!doctype html>
<html lang="${HTML_LANG.nan}">
<head>
<meta charset="utf-8">
${base}
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${name}</title>
<meta name="description" content="${about}">${isIndexed ? '' : '\n<meta name="robots" content="noindex">'}
<link rel="canonical" href="${url}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${t('site.title')}">
<meta property="og:title" content="${name}">
<meta property="og:description" content="${about}">
<meta property="og:url" content="${url}">
<meta name="twitter:card" content="summary">
<link rel="icon" href="favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="styles.css">
<script src="plain.js"></script>
</head>
<body>
${topbar}
<p id="status" class="unseen" role="status"></p>
<main id="view" data-page="${page}" data-plain="${key}">${body.map((node) => node.html(plainHref)).join('')}</main>
</body>
</html>
`;
}

export function wordPage(file, card, site, edits = []) {
  const { group, examples, relations, definitions } = card;
  const [lead] = group;
  const title = wordTitle(lead);
  const list = createElement('div');
  list.setAttribute('class', 'cards cards-word');
  cardList(list, [group], { headword: false, examples, relations, definitions });
  return pageHtml({
    ...site,
    file,
    title: `${wordLabel(lead)} 台語`,
    description: describe(card),
    page: 'word',
    key: lead.key,
    isIndexed: isListed(card),
    body: [backButton(), hero(title, null, { isReading: true }), list, historySection(edits, { isNamed: group.length > 1 })].filter(Boolean),
  });
}

// a word in a list: linked, with its reading (which the 台羅 switch hides) and Mandarin
const wordItem = ({ file, title, tl, zh }) => h('li', {}, h('a', { href: address(file) }, title), title === tl ? null : [' ', h('span', { class: 'tl' }, tl)], zh ? [' ', h('span', {}, zh)] : null);
// text the app puts in the reader's language: an interface string (site/app.js translateStatic), a tag's
// name (renderPlain)
const uiText = (key) => h('span', { 'data-i18n': key }, t(key));
const tagName = (tag) => h('span', { 'data-tag': tag }, tag);
const linkItem = (file, label) => h('li', {}, h('a', { href: address(file) }, label));
const wordNames = (words) => words.slice(0, 12).map(({ title }) => title).join('、');

// The sitemap's files, name → XML: sitemap.xml alone, or an index of parts past one file's limit.
export function sitemaps(siteUrl, files) {
  const xml = (tag, item, urls) =>
    `<?xml version="1.0" encoding="UTF-8"?>\n<${tag} xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((url) => `<${item}><loc>${escapeHtml(url)}</loc></${item}>`).join('\n')}\n</${tag}>\n`;
  const urls = files.map((file) => `${siteUrl}${address(file)}`);
  if (urls.length <= SITEMAP_LIMIT) return new Map([['sitemap.xml', xml('urlset', 'url', urls)]]);
  const parts = Array.from({ length: Math.ceil(urls.length / SITEMAP_LIMIT) }, (_, n) => [`sitemap-${n + 1}.xml`, xml('urlset', 'url', urls.slice(n * SITEMAP_LIMIT, (n + 1) * SITEMAP_LIMIT))]);
  return new Map([...parts, ['sitemap.xml', xml('sitemapindex', 'sitemap', parts.map(([name]) => `${siteUrl}${name}`))]]);
}

// What the pages take from index.html's HTML: { siteUrl, topbar }, the site's address and its bar.
export function siteOf(page) {
  const siteUrl = /<link rel="canonical" href="([^"]+)">/.exec(page)?.[1];
  if (!siteUrl) throw new Error('word-pages: site/index.html has no canonical link for the sitemap');
  return { siteUrl, topbar: cut(page, /<header class="topbar">[^]*?<\/header>/) };
}
// A part of index.html the pages share (the site bar, the sidebar), without comments or indents.
export function cut(page, pattern) {
  const [part] = pattern.exec(page) ?? [];
  if (!part) throw new Error(`word-pages: site/index.html has nothing matching ${pattern}`);
  return part.replace(/<!--[^]*?-->/g, '').replace(/\n\s*/g, '\n').replace(/\n+/g, '\n');
}

// 404.html stands in for an address of any depth, so its <base> is worked out where it is opened.
const missingBase = (siteUrl) =>
  `<script>document.write('<base href="' + (/^.*?\\/(?=(word|words|tags)\\/)/.exec(location.pathname) || ['${new URL(siteUrl).pathname}'])[0] + '">')</script>`;

// Writes dist/word/, dist/tags/, dist/words/, 404.html and the sitemap, with dist/edits/; `site` is
// siteOf's, `edits` scripts/edits.js readEdits' and `ofCards` what cardEdits takes beside them. Returns { words, pages, addresses }: the words listed, every word page, the sitemap's addresses.
export function writeWordPages(dist, site, edits = new Map(), ofCards = {}) {
  const cardsDir = join(dist, 'cards');
  const files = readdirSync(cardsDir).sort().map((name) => JSON.parse(readFileSync(join(cardsDir, name), 'utf8')));
  for (const dir of ['word', 'tags', 'words']) mkdirSync(join(dist, dir), { recursive: true });

  const written = ['index.html'];
  const write = (file, html) => {
    writeFileSync(join(dist, file), html);
    written.push(file);
  };
  const writeList = (file, { title, description, back, heading, lead = null }, ...body) =>
    write(file, pageHtml({ ...site, file, title, description, body: [backButton(back), hero(heading, lead, { isReading: true }), ...body] }));

  const cards = cardsByFile(files);
  // each card's 編輯記錄: in its page, and in dist/edits/ by its page's key for the app
  const editsOf = new Map([...cards].map(([file, { group }]) => [file, cardEdits(group, edits, ofCards)]).filter(([, list]) => list.length > 0));
  mkdirSync(join(dist, 'edits'), { recursive: true });
  const byEditsFile = Map.groupBy(editsOf, ([file]) => editsFile(cards.get(file).group[0].key));
  for (const [file, list] of byEditsFile) writeFileSync(join(dist, file), JSON.stringify(Object.fromEntries(list.map(([page, own]) => [cards.get(page).group[0].key, own]))));
  const words = [...cards].filter(([, card]) => isListed(card)).map(([file, card]) => {
    const [lead] = card.group;
    const title = wordTitle(lead);
    const tags = new Set(card.group.flatMap((row) => rowTags(row)));
    const zh = equivalentsOf(card, 'zh').slice(0, 2).join('、');
    return { file, title, tl: lead.tl, tags, zh, order: `${sortKey(lead.tl)}\n${title}\n${file}` };
  });
  words.sort((a, b) => compare(a.order, b.order));
  for (const { file } of words) write(file, wordPage(file, cards.get(file), site, editsOf.get(file)));
  // the rest have a page too, since every link in the app goes to one, but no list or sitemap names it
  for (const [file, card] of cards) if (!isListed(card)) writeFileSync(join(dist, file), wordPage(file, card, site, editsOf.get(file)));
  writeFileSync(
    join(dist, '404.html'),
    pageHtml({ ...site, file: '404.html', title: '', description: t('site.title'), page: 'missing', isIndexed: false, base: missingBase(site.siteUrl), body: [h('p', { class: 'empty' }, uiText('data.loading'))] }),
  );

  const all = t('wordPage.all');
  const toAll = { href: 'words/', label: uiText('wordPage.all') };
  const toTags = { href: 'tags/', label: uiText('field.tags') };

  // a group's page holds its children's words too, as the app's does (site/logic.js wordsWithTag)
  const tagged = [...TAG_BY_NAME.keys()]
    .map((tag) => ({ tag, words: words.filter((word) => tagWithChildren(tag).some((name) => word.tags.has(name))) }))
    .filter((entry) => entry.words.length > 0);
  for (const { tag, words: own } of tagged) {
    const pages = Math.ceil(own.length / TAG_PAGE_SIZE);
    for (let page = 0; page < pages; page += 1) {
      const shown = own.slice(page * TAG_PAGE_SIZE, (page + 1) * TAG_PAGE_SIZE);
      const numbers = Array.from({ length: pages }, (_, n) => (n === page ? h('li', { 'aria-current': 'page' }, String(n + 1)) : linkItem(tagFile(tag, n), String(n + 1))));
      writeList(
        tagFile(tag, page),
        {
          title: `${tag} ê 台語詞${page === 0 ? '' : ` ${page + 1}`}`,
          description: `${tag}（${tagReading(tag) ?? tag}）ê 台語詞：${wordNames(shown)}…`,
          back: toTags,
          heading: tagName(tag),
          lead: tagReading(tag),
        },
        h('ul', { class: 'word-index' }, shown.map(wordItem)),
        ...(pages > 1 ? [h('nav', { 'aria-label': tag }, h('ul', { class: 'word-paging' }, numbers))] : []),
      );
    }
  }

  const bySyllable = Map.groupBy(words, ({ tl }) => firstSyllable(tl));
  // "#" sorts before the letters; it goes last
  const syllables = [...bySyllable.keys()].sort((a, b) => (a === OTHER_SYLLABLE) - (b === OTHER_SYLLABLE) || compare(a, b));
  for (const syllable of syllables) {
    const own = bySyllable.get(syllable);
    writeList(
      syllableFile(syllable),
      { title: `${syllable} · ${all}`, description: `${all}，${syllable}：${wordNames(own)}`, back: toAll, heading: syllable },
      h('ul', { class: 'word-index' }, own.map(wordItem)),
    );
  }

  const index = (key) => ({ title: t(key), description: `${t('site.title')}，${t(key)}`, heading: uiText(key) });
  writeList('tags/index.html', { ...index('field.tags'), back: toAll }, h('ul', { class: 'word-syllables' }, tagged.map(({ tag }) => linkItem(tagFile(tag), tagName(tag)))));
  writeList('words/index.html', { ...index('wordPage.all'), back: { label: uiText('nav.back') } }, h('ul', { class: 'word-syllables' }, linkItem('tags/index.html', uiText('field.tags')), syllables.map((syllable) => linkItem(syllableFile(syllable), syllable))));

  for (const [name, text] of sitemaps(site.siteUrl, written)) writeFileSync(join(dist, name), text);
  return { words: words.length, pages: cards.size, addresses: written.length };
}
