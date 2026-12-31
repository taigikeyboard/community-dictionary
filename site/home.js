import { taiwanDate } from '../lib/entry.js';
import { h } from './dom.js';
import { contributorRoute, HOME_PAGE_SIZE, parseWordLabel, questionRoute, randomWord, recentPage, wordLink } from './logic.js';
import { accentList, t } from './strings.js';
import { TAGS } from './tags.js';
import { audioItem, face, tagLink, tlSpan } from './word-parts.js';

// The homepage under its search box (dist/home.json, scripts/home.js), set like a printed
// dictionary (after 教典 and Wiktionary: ruled section heads, left-aligned entries):
// 隨機一个詞 as one entry on a card; 新貢獻 ê 詞, the community's newest words a card each with
// who gave them and when, a page at a time; 上新 ê 留話, the words and questions commented on last
// (from the Worker); then every tag, as 教典's 分類索引.

// a section's head: a small label over a hairline rule, `link` (if any) at its right, outside the heading
export const sectionHead = (text, link = null) =>
  link ? h('div', { class: 'home-label home-label-row' }, h('h2', {}, text), link) : h('h2', { class: 'home-label' }, text);

// one reading of 隨機一个詞: its Tâi-lô, then its accents (腔口)
const todayReading = (hanji, { tl, audio, accents }) =>
  h('li', {}, h('span', { class: 'today-tl' }, tlSpan({ hanji, tl })), audioItem({ tl, audio }), accents.length > 0 ? h('span', { class: 'today-accents' }, accentList(accents)) : null);

// a word's page; a home.json cached from before it carried `page` gives the word's old link (temporary,
// remove once the 2026-12-29 deploy has been live a day)
const pageOf = ({ page, hanji, readings }) => page ?? wordLink(hanji, readings[0].tl);

// 隨機一个詞: the headword; every reading, each with its accents; its tags.
const todayEntry = (word) => [
  h(
    'header',
    { class: 'today-head' },
    // --chars sizes the word to its column: a short word grows, a long one still fits one line
    h('a', { class: 'today-hanji', href: pageOf(word), style: `--chars: ${Math.max(3, [...word.hanji].length)}` }, word.hanji),
    h('ul', { class: 'today-readings' }, word.readings.map((reading) => todayReading(word.hanji, reading))),
  ),
  word.tags.length > 0 ? h('p', { class: 'today-tags' }, h('span', { class: 'today-tags-label' }, t('field.tags')), word.tags.map((name) => tagLink(name))) : null,
];

// "2026-11-27" → 11月27日 (each language's own order)
const shortDate = (date) => {
  const [, month, day] = date.split('-').map(Number);
  return t('home.date', { month, day });
};

// One of the newest words: the word (a link to its page), then its readings and its first reading's
// play button (a button per reading crowds the line), beside it or on the next line when they do not
// fit, each reading whole (maintainer 2026-12-04: 鵝卵石's readings were cut short) unless one alone
// is wider than the card, which ends in an ellipsis (2026-12-31); then who gave it
// and when, with the time (Taiwan) if the build knew it.
function recentRow(word) {
  const { readings } = word;
  const tls = readings.map((reading) => reading.tl);
  // each reading a Tâi-lô span of its own (hidden with the 台羅 switch, its " /" with it), the
  // line breaking only between them; the button stays on the last one's line
  const spans = tls.map((tl, i) => h('span', { class: 'result-tl tl' }, i < tls.length - 1 ? `${tl} /` : tl));
  const button = audioItem(readings[0]);
  return h(
    'li',
    { class: 'recent-row' },
    h(
      'p',
      { class: 'recent-head' },
      h('a', { class: 'recent-hanji', href: pageOf(word) }, word.hanji || tls.join(' / ')),
      word.hanji
        ? h('span', { class: 'recent-readings' }, spans.slice(0, -1), h('span', { class: 'recent-last' }, spans.at(-1), button))
        : button,
    ),
    h('p', { class: 'recent-by' }, h('a', { class: 'recent-person', href: contributorRoute(word.name) }, face(word.id, 20), word.name), h('span', { class: 'recent-date' }, [shortDate(word.submitted), word.time].filter(Boolean).join(' '))),
  );
}

// `count` empty rows, holding the space of words not (yet) there
const emptyRows = (count) => Array.from({ length: Math.max(0, count) }, () => h('li', { class: 'recent-row is-empty', 'aria-hidden': 'true' }));

// 新貢獻 ê 詞 a page at a time: ‹ 頂一頁 · 1 / 2 · 後一頁 ›. It always holds its line (hidden with one page
// or before the words load), so the invite under it never moves (maintainer 2026-12-02).
function recentPages(list) {
  // aria-disabled, not disabled: the pressed button keeps focus when it reaches the last page
  const previous = h('button', { class: 'text-button', type: 'button' }, '‹ ', t('home.previous'));
  const next = h('button', { class: 'text-button', type: 'button' }, t('home.next'), ' ›');
  const status = h('span', { class: 'recent-page' });
  const pager = h('nav', { class: 'recent-pager is-single', 'aria-label': t('home.pages') }, previous, status, next);
  let words = [];
  let page = 0;
  const show = (wanted) => {
    const shown = recentPage(words, wanted);
    page = shown.page;
    list.replaceChildren(...shown.words.map(recentRow), ...emptyRows(HOME_PAGE_SIZE - shown.words.length));
    pager.classList.toggle('is-single', shown.pages < 2);
    status.textContent = `${page + 1} / ${shown.pages}`;
    previous.setAttribute('aria-disabled', String(page === 0));
    next.setAttribute('aria-disabled', String(page === shown.pages - 1));
  };
  // the list keeps ten rows' height, so a short last page puts its few cards at the top, far above
  // the pager on a phone: when the list's top is off screen, bring it back (one in view stays put)
  const turn = (wanted) => {
    const before = page;
    const offScreen = list.getBoundingClientRect().top < 0;
    show(wanted);
    if (page !== before && offScreen) list.scrollIntoView({ block: 'start' });
  };
  previous.addEventListener('click', () => turn(page - 1));
  next.addEventListener('click', () => turn(page + 1));
  const fill = (all) => {
    words = all;
    show(0);
    // announced from here on, not the first 1 / N as the page loads
    status.setAttribute('aria-live', 'polite');
  };
  return { pager, fill };
}

// how many words and questions 上新 ê 留話 holds space for (worker/src/discussion.js RECENT_COMMENTS_SHOWN)
const HOME_COMMENTS = 4;

// One word or question with a new comment, a row as a forum lists its threads (maintainer
// 2026-12-29), all on one line: the last commenter's picture, the thread's name, the comment's
// words, who wrote it and when. The whole row is the link to its page.
function commentRow({ author, authorId, createdAt, url, title, question, preview }) {
  const { hanji, tl } = question === null ? parseWordLabel(title) : { hanji: title, tl: '' };
  // a long word's label is cut short in its discussion's title (worker/src/submit.js safeLabel), and
  // one whose Tâi-lô holds Hanji reads back without a Tâi-lô: neither names a page here, so the
  // comment itself is linked
  const onGitHub = { href: url, rel: 'noopener', target: '_blank' };
  const page = question !== null ? { href: questionRoute(question) } : title.endsWith('…') || !tl ? onGitHub : { href: wordLink(hanji, tl) };
  return h(
    'li',
    {},
    h(
      'a',
      { class: 'thread', ...page },
      face(authorId ?? null, 24),
      h('span', { class: 'thread-title' }, hanji || tl, hanji && tl ? h('span', { class: 'result-tl tl' }, ` ${tl}`) : null),
      h('span', { class: 'thread-preview' }, preview),
      h('span', { class: 'thread-by' }, author),
      h('span', { class: 'thread-date' }, shortDate(taiwanDate(Date.parse(createdAt)))),
    ),
  );
}

// a row's space with no thread in it, or a line of `text`, as tall as a thread's row
const commentSpace = (text = '') =>
  h(
    'li',
    text ? {} : { 'aria-hidden': 'true' },
    h('span', { class: 'thread is-empty' }, text),
  );
const commentSpaces = (count) => Array.from({ length: count }, () => commentSpace());

// 上新 ê 留話: its rows fill in once the Worker has answered; their space is held from the start, a
// line of text in it when there is no comment or the read failed.
function recentComments(loadComments) {
  const list = h('ol', { class: 'threads' }, commentSpaces(HOME_COMMENTS));
  const say = (text) => list.replaceChildren(commentSpace(text), ...commentSpaces(HOME_COMMENTS - 1));
  loadComments().then(
    (comments) => {
      if (comments.length === 0) return say(t('home.noComments'));
      const shown = comments.slice(0, HOME_COMMENTS);
      list.replaceChildren(...shown.map(commentRow), ...commentSpaces(HOME_COMMENTS - shown.length));
    },
    () => say(t('data.loadError')),
  );
  return h('section', { class: 'home-comments' }, sectionHead(t('home.comments')), list);
}

// every site group, in the site's order; its children are on the group's own page (app.js), so the
// homepage keeps to one level (maintainer 2026-12-02: 首頁標籤太多有點凌亂)
const tagIndex = () =>
  h(
    'section',
    { class: 'home-index' },
    sectionHead(t('field.tags')),
    h('ul', { class: 'index-list' }, TAGS.map((group) => h('li', {}, tagLink(group.name)))),
  );

// loadHome() → home.json, loadComments() → the newest comments (account.js); the entry and the rows
// fill in once each has loaded. Until then, and if home.json fails, empty space of their size holds
// the page still.
export function homeWords(loadHome, loadComments) {
  // the entry sits on a card (Urban Dictionary's word of the day; maintainer 2026-12-02)
  const card = h('div', { class: 'today-card' });
  const today = h('section', { class: 'today' }, sectionHead(t('home.today')), card);
  const list = h('ol', { class: 'recent-list' }, emptyRows(HOME_PAGE_SIZE));
  const pages = recentPages(list);
  const invite = h('p', { class: 'recent-invite' }, h('a', { href: '#/submit' }, t('home.invite'), ' →'));
  // 全部 ê 貢獻者 on the head's line, where the newest words' names already are
  const everyone = h('a', { class: 'home-label-link', href: '#/contributors' }, t('home.contributors'), ' ›');
  const recent = h('section', { class: 'recent' }, sectionHead(t('home.recent'), everyone), list, pages.pager, invite);
  loadHome().then(
    ({ today: pool, recent: words }) => {
      // a home.json cached from before the pool was named today has none: the card stays empty
      // (temporary, remove once the 2026-12-04 deploy has been live a day)
      const word = randomWord(pool ?? []);
      if (word) card.append(...todayEntry(word).filter(Boolean));
      pages.fill(words);
    },
    () => {},
  );
  // .home-words is the size container: wide enough, the entry sits beside the list
  return h('div', { class: 'home-words' }, h('div', { class: 'home-layout' }, today, recent), recentComments(loadComments), tagIndex());
}
