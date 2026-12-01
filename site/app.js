import { renderAccentForm, renderAddReading } from './accent-page.js';
import { currentUser, signOut } from './account.js';
import { cardList, closeWordTip, openWordTip } from './cards.js';
import { discussionSection } from './discussion.js';
import { loadRows, loadStats, loadTagMap } from './data.js';
import { h } from './dom.js';
import { headwordGroups, parseRoute, questionsRoute, wordsByContributor, wordsSpelled, wordsWithTag, wordTitle } from './logic.js';
import { backButton, hero, pageTitle, view } from './page.js';
import { renderEdit, renderMine } from './mine-page.js';
import { renderQuestion, renderQuestions } from './questions-page.js';
import { searchBox } from './search-box.js';
import { initSettings } from './settings.js';
import { initSidebar } from './sidebar.js';
import { storySections } from './story.js';
import { HTML_LANG, language, setLanguage, t, tagLabel } from './strings.js';
import { renderAttest, renderSubmit, renderSubmitChoice } from './submit-page.js';
import { tagMap } from './tag-map.js';
import { TAGS } from './tags.js';
import { tagLink } from './word-parts.js';

// The router and startup: the homepage (tag bubble map and statistics), the 揣詞 search page and
// the card pages for a tag, a contributor or a word; the submission form is submit-page.js.

function renderHome() {
  document.title = pageTitle();
  view.replaceChildren(
    // the title, then the tag bubbles (what the site is says the announcement bar above)
    hero(t('site.title')),
    tagMap(loadTagMap, () => h('div', { class: 'tags' }, TAGS.map((tag) => tagLink(tag.name, tag.tl))), {
      onWord: openWordTip,
      // a zoomed-in tag shows words whose cards need search.json: start loading it now
      onZoomIn: () => loadRows().catch(() => {}),
    }),
    // scrolling down: the statistics, section by section
    storySections(loadStats),
  );
}

// The 揣詞 page: a search box of its own under the title; its menu lists and links the words.
// Under the box, always there (so nothing moves as results come and go): a way to ask about a word
// the dictionary lacks, carrying what was typed.
function renderSearch() {
  document.title = pageTitle(t('search.title'));
  const box = searchBox();
  const ask = h('a', { href: questionsRoute() }, t('questions.ask'));
  const input = box.querySelector('input');
  input.addEventListener('input', () => {
    ask.href = questionsRoute(input.value);
  });
  view.replaceChildren(backButton(), hero(t('search.title')), box, h('p', { class: 'search-ask' }, t('search.ask'), ' ', ask));
}

// A cards page: `title` over a lead line (a tag's Tâi-lô), then the words `pick(rows)` chooses,
// as headword cards (each with every reading of its headword); a failed load says so in place of
// the cards. Without
// `headword` (the word page, whose title already names the word) the list is the word page's own.
function renderCards(title, lead, pick, { headword = true } = {}) {
  document.title = pageTitle(title);
  const list = h('div', { class: headword ? 'cards' : 'cards cards-word' });
  view.replaceChildren(backButton(), hero(title, lead, { isReading: true }), list);
  // the session decides which attestation a card's 修改 edits (one's own, else the earliest)
  Promise.all([loadRows(), currentUser()])
    .then(([rows, user]) => {
      const groups = headwordGroups(pick(rows), rows);
      cardList(list, groups, { headword, user });
      // the word page: each headword's discussion under the cards
      if (!headword && list.isConnected) list.after(...groups.map((group) => discussionSection(group, user, { named: groups.length > 1 })));
    })
    .catch(() => list.replaceWith(h('p', { class: 'empty' }, t('data.loadError'))));
}

// A tag's page: every word carrying it.
const renderTag = (tag) =>
  renderCards(tagLabel(tag), TAGS.find((listed) => listed.name === tag)?.tl, (rows) => wordsWithTag(rows, tag));

// A contributor's page: every word they gave or edited.
const renderContributor = (name) => renderCards(name, null, (rows) => wordsByContributor(rows, name));

// A word's page: its card, under the word itself.
const renderWord = (hanji, tl) =>
  renderCards(wordTitle({ hanji, tl }), null, (rows) => wordsSpelled(rows, hanji, tl), { headword: false });

// Hash routes (logic.js parseRoute): the homepage at #/ and any unknown hash, the 揣詞 page at
// #/search, the choice of forms at #/submit (新詞 #/submit/word, 腔口差 #/submit/accent), 我貢獻 ê 詞 at #/mine, 修改 at #/edit/<login>/<key>, 我遮嘛按呢講 at #/attest/<key>, 加一个讀音 at #/add/<key>, cards at #/tag/<name>, #/contributor/<name> and
// #/word/<hanji>/<tl>, 問問題 at #/questions (?ask=<word>) and #/questions/<number>.
function route() {
  const target = parseRoute(location.hash);
  // the homepage widens the column for the bubble map (styles.css main[data-page="home"])
  view.dataset.page = target.page;
  if (target.page === 'submit' && target.form === 'word') renderSubmit();
  else if (target.page === 'submit' && target.form === 'accent') renderAccentForm();
  else if (target.page === 'submit') renderSubmitChoice();
  else if (target.page === 'search') renderSearch();
  else if (target.page === 'mine') renderMine();
  else if (target.page === 'questions') renderQuestions(target.ask);
  else if (target.page === 'question') renderQuestion(target.number);
  else if (target.page === 'edit') renderEdit(target.login, target.key);
  else if (target.page === 'attest') renderAttest(target.key);
  else if (target.page === 'add') renderAddReading(target.key);
  else if (target.page === 'tag') renderTag(target.tag);
  else if (target.page === 'contributor') renderContributor(target.name);
  else if (target.page === 'word') renderWord(target.hanji, target.tl);
  else renderHome();
}

// "/" anywhere outside a text field jumps to the 揣詞 page's search box (after kautian-mirror)
document.addEventListener('keydown', (event) => {
  if (event.key !== '/' || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.target.closest('input, textarea, select, [contenteditable]')) return;
  const target = view.querySelector(':scope > .search input');
  if (!target) return;
  event.preventDefault();
  target.focus();
});

// The page's fixed text (index.html marks it with data-i18n="key", or data-i18n-<attribute>="key"
// for an attribute) and <html lang> in the chosen language.
function translateStatic() {
  document.documentElement.lang = HTML_LANG[language()];
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-aria-label]')) el.setAttribute('aria-label', t(el.dataset.i18nAriaLabel));
  for (const el of document.querySelectorAll('[data-i18n-title]')) el.setAttribute('title', t(el.dataset.i18nTitle));
}

// The bar's 你好！ @login and 登出, once the session says who is signed in; blank while signed out.
// 登出 ends the session and redraws the current page signed out.
let signedIn = null;
const greeting = document.querySelector('.greeting-text');
const signOutButton = document.querySelector('.account-greeting .link-button');
const showGreeting = () => {
  greeting.textContent = signedIn ? t('account.greeting', { login: signedIn.login }) : '';
  signOutButton.hidden = !signedIn;
};
signOutButton.addEventListener('click', async () => {
  signOutButton.disabled = true;
  await signOut();
  signOutButton.disabled = false;
  signedIn = null;
  showGreeting();
  route();
});

setLanguage(document.documentElement.dataset.lang);
translateStatic();
currentUser().then((user) => {
  signedIn = user;
  showGreeting();
});
// a new language redraws the current page in it (the reader stays where they are)
initSettings(document.getElementById('settings'), (settings) => {
  if (settings.lang === undefined || settings.lang === language()) return;
  setLanguage(settings.lang);
  translateStatic();
  showGreeting();
  closeWordTip();
  route();
});
initSidebar(document.querySelectorAll('button[aria-controls="sidebar"]'), document.getElementById('sidebar'));

window.addEventListener('hashchange', () => {
  closeWordTip();
  route();
  window.scrollTo(0, 0);
  // the 揣詞 page puts the reader straight in its box
  const pageSearch = view.querySelector(':scope > .search input');
  if (pageSearch) return pageSearch.focus({ preventScroll: true });
  // the focused link is replaced along with the page, so focus moves to the new heading instead of
  // falling back to <body>, keeping keyboard and screen-reader users in place
  const heading = view.querySelector('h1');
  heading.setAttribute('tabindex', '-1');
  heading.focus({ preventScroll: true });
});
route();
