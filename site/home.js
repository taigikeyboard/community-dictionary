import { h } from './dom.js';
import { contributorRoute, dailyWord, HOME_RECENT, tagRoute, wordRoute } from './logic.js';
import { t, tagLabel } from './strings.js';
import { TAGS } from './tags.js';
import { face, tagLink, tlSpan } from './word-parts.js';

// The homepage under its search box (dist/home.json, scripts/home.js), set like a printed
// dictionary (after 教典 and Wiktionary: ruled section heads, left-aligned entries, numbered senses,
// plain lists): 今仔日 ê 詞 as one entry on a card; 新貢獻 ê 詞, the community's
// newest words as a ruled list with who gave them and when; then every tag, as 教典's 分類索引.

// a section's head: a small label over a hairline rule
const sectionHead = (text) => h('h2', { class: 'home-label' }, text);

// 今仔日 ê 詞: the headword, its Tâi-lô, its meaning as sense 1 when the community gave one, its tags.
const todayEntry = (word) => [
  h(
    'header',
    { class: 'today-head' },
    // --chars sizes the word to its column: a short word grows, a long one still fits one line
    h('a', { class: 'today-hanji', href: wordRoute(word.hanji, word.tl), style: `--chars: ${Math.max(3, [...word.hanji].length)}` }, word.hanji),
    h('p', { class: 'today-tl' }, tlSpan(word)),
  ),
  word.meaning ? h('ol', { class: 'today-senses' }, h('li', {}, word.meaning)) : null,
  word.tags.length > 0 ? h('p', { class: 'today-tags' }, h('span', { class: 'today-tags-label' }, t('field.tags')), word.tags.map((name) => tagLink(name))) : null,
];

// "2026-11-27" → 11月27日 (each language's own order)
const shortDate = (date) => {
  const [, month, day] = date.split('-').map(Number);
  return t('home.date', { month, day });
};

// One of the newest words: the word (a link to its page) and its readings on one line, the meaning,
// then who gave it and when.
const recentRow = (word) =>
  h(
    'li',
    { class: 'recent-row' },
    h(
      'p',
      { class: 'recent-head' },
      h('a', { class: 'recent-hanji', href: wordRoute(word.hanji, word.tls[0]) }, word.hanji || word.tls.join(' / ')),
      word.hanji ? h('span', { class: 'result-tl tl' }, word.tls.join(' / ')) : null,
    ),
    h('p', { class: 'recent-meaning' }, word.meaning),
    h('p', { class: 'recent-by' }, h('a', { class: 'recent-person', href: contributorRoute(word.name) }, face(word.id, 20), word.name), h('span', { class: 'recent-date' }, shortDate(word.submitted))),
  );

// `count` empty rows, holding the space of words not (yet) there
const emptyRows = (count) => Array.from({ length: Math.max(0, count) }, () => h('li', { class: 'recent-row is-empty', 'aria-hidden': 'true' }));

// every site group with its Tâi-lô, its children's names after it (教典 分類索引's two levels), in
// the site's order
const tagIndex = () =>
  h(
    'section',
    { class: 'home-index' },
    sectionHead(t('field.tags')),
    h(
      'ul',
      { class: 'index-list' },
      TAGS.map((group) =>
        h(
          'li',
          {},
          h('a', { href: tagRoute(group.name) }, tagLabel(group.name)),
          ' ',
          h('span', { class: 'index-tl tl' }, group.tl),
          group.children.length > 0
            ? h('span', { class: 'index-children' }, group.children.flatMap((child, i) => [i > 0 ? ' · ' : null, h('a', { href: tagRoute(child.name) }, tagLabel(child.name))]))
            : null,
        ),
      ),
    ),
  );

// loadHome() → home.json; the entry and the rows fill in once it has loaded. Until then, and if it
// fails, empty space of their size holds the page still.
export function homeWords(loadHome) {
  // the entry sits on a card (Urban Dictionary's word of the day; maintainer 2026-12-02)
  const card = h('div', { class: 'today-card' });
  const today = h('section', { class: 'today' }, sectionHead(t('home.today')), card);
  const list = h('ol', { class: 'recent-list' }, emptyRows(HOME_RECENT));
  const invite = h('p', { class: 'recent-invite' }, h('a', { href: '#/submit' }, t('home.invite'), ' →'));
  const recent = h('section', { class: 'recent' }, sectionHead(t('home.recent')), list, invite);
  loadHome().then(
    ({ daily, recent: words }) => {
      const word = dailyWord(daily);
      if (word) card.append(...todayEntry(word).filter(Boolean));
      list.replaceChildren(...words.map(recentRow), ...emptyRows(HOME_RECENT - words.length));
    },
    () => {},
  );
  // .home-words is the size container: wide enough, the entry sits beside the list
  return h('div', { class: 'home-words' }, h('div', { class: 'home-layout' }, today, recent), tagIndex());
}
