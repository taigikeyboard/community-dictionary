import { entryKey } from '../lib/entry.js';
import { renderAccentForm, renderAddReading } from './accent-page.js';
import { currentUser, readRecentComments, signOut } from './account.js';
import { cardList, referenceCard } from './cards.js';
import { discussionSection } from './discussion.js';
import { historySection } from './history.js';
import { loadCard, loadCardByKey, loadEdits, loadHome, loadReference, loadRows } from './data.js';
import { h } from './dom.js';
import { renderAddEtymology } from './etymology-page.js';
import { homeWords, sectionHead } from './home.js';
import { contributorIndex, headwordGroups, pageKeyOf, parseRoute, questionsRoute, wordLink, wordRoute, wordsByContributor, wordsSpelled, wordsWithTag, wordTitle } from './logic.js';
import { backButton, hero, pageTitle, view } from './page.js';
import { renderEdit, renderOfficialEdit, renderMine } from './mine-page.js';
import { renderQuestion, renderQuestions } from './questions-page.js';
import { searchBox } from './search-box.js';
import { initSettings } from './settings.js';
import { initSidebar } from './sidebar.js';
import { formatNumber, HTML_LANG, language, setLanguage, t, tagLabel } from './strings.js';
import { renderAttest, renderSubmit, renderSubmitChoice } from './submit-page.js';
import { TAG_BY_NAME, tagReading } from './tags.js';
import { contributorLinks, tagLink, tagNav } from './word-parts.js';

// The router and startup: the homepage (search box and words), the 揣詞 search page and
// the card pages for a tag, a contributor or a word; the submission form is submit-page.js.

function renderHome() {
  document.title = pageTitle();
  view.replaceChildren(
    // search first (Baymard: a prominent search field is the one people use), then real words: the
    // word of the day, the newest community words and the newest comments
    hero(t('home.slogan'), null, { mascot: true }),
    searchBox(),
    homeWords(loadHome, readRecentComments),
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
  // the page is for searching: its words load now (index.html preloads them on a cold visit), so the
  // first keystroke finds them in; a failure is retried by the box at that keystroke
  loadRows().catch(() => {});
}

// A cards page: `title` over a lead line (a tag's Tâi-lô), then the words `pick(rows)` chooses,
// as headword cards (each with every reading of its headword); a failed load says so in place of
// the cards.
function renderCards(title, lead, pick, { above = [] } = {}) {
  document.title = pageTitle(title);
  const list = h('div', { class: 'cards' });
  view.replaceChildren(backButton(), hero(title, lead, { isReading: true }), ...above, list);
  // the session decides which attestation a card's 修改 edits (one's own, else the earliest)
  Promise.all([loadRows(), currentUser()])
    .then(([rows, user]) => cardList(list, headwordGroups(pick(rows), rows), { headword: true, user }))
    .catch(() => list.replaceWith(h('p', { class: 'empty' }, t('data.loadError'))));
}

// A tag's page: every word carrying it, or for a group one of its children, whose links sit above
// the cards.
function renderTag(tag) {
  const { children = [] } = TAG_BY_NAME.get(tag) ?? {};
  const links = children.length > 0 ? [tagNav(children.map((child) => tagLink(child.name, child.tl)), 'tag-children')] : [];
  renderCards(tagLabel(tag), tagReading(tag), (rows) => wordsWithTag(rows, tag), { above: links });
}

// a line's count: the number drawn, its unit read aloud and shown on hover
function wordCount(count) {
  const number = formatNumber(count);
  const label = t('contributors.count', { count: number });
  return h('span', { class: 'contributor-count', title: label }, h('span', { 'aria-hidden': 'true' }, number), h('span', { class: 'unseen' }, label));
}

// The 貢獻者 page: this site's contributors, then iTaigi's, name and count a line, like a printed index.
function renderContributors() {
  document.title = pageTitle(t('contributors.title'));
  const sections = h('div', { class: 'contributor-index' });
  view.replaceChildren(backButton(), hero(t('contributors.title')), sections);
  const section = (label, people) =>
    h(
      'section',
      {},
      sectionHead(label),
      h('ul', { class: 'contributor-list' }, people.map(({ name, count }) => h('li', {}, ...contributorLinks([name]), wordCount(count)))),
    );
  loadRows()
    .then((rows) => {
      const { site, itaigi } = contributorIndex(rows);
      sections.replaceChildren(section(t('contributors.site'), site), section(t('contributors.itaigi'), itaigi));
    })
    .catch(() => sections.replaceWith(h('p', { class: 'empty' }, t('data.loadError'))));
}

// A contributor's page: every word they gave or edited.
const renderContributor = (name) => renderCards(name, null, (rows) => wordsByContributor(rows, name));

// #/word/<hanji>/<tl> (logic.js wordLink) goes on to the word's page, in its place in the history.
function renderWordLink(hanji, tl) {
  const title = wordTitle({ hanji, tl });
  document.title = pageTitle(title);
  const note = h('p', { class: 'empty' }, t('data.loading'));
  view.replaceChildren(backButton(), hero(title, null, { isReading: true }), note);
  loadCard(hanji, tl)
    .then((card) => {
      // the reader has moved on
      if (!note.isConnected) return;
      if (card) location.replace(new URL(wordRoute(card.group), document.baseURI));
      else note.textContent = t('edit.notFound');
    })
    .catch(() => {
      note.textContent = t('data.loadError');
    });
}

// 404.html (GitHub Pages serves it for any address with no file): a word page whose spelling changed is
// found by the key in its address, one named by its Hanji (word/食飯.html, the addresses of
// 2026-12-29's first hours) among all words; anything else, or a word gone, gets a search box.
async function renderMissing() {
  const start = pageKeyOf(location.pathname);
  const card = start ? await loadCardByKey(start) : null;
  let group = card?.group;
  const named = /\/word\/([^/]+?)(?:\.html)?\/?$/.exec(location.pathname)?.[1];
  if (!group && !start && named) {
    const rows = await loadRows();
    const title = decodeURIComponent(named);
    [group] = headwordGroups(rows.filter((row) => wordTitle(row).replaceAll('/', '／') === title).slice(0, 1), rows);
  }
  const target = group && new URL(wordRoute(group), document.baseURI);
  // its own address, with no file there: a page not built, never a loop
  if (target && target.pathname !== location.pathname) return location.replace(target);
  showMissing();
}
function showMissing() {
  document.title = pageTitle(t('edit.notFound'));
  view.replaceChildren(backButton(), hero(t('edit.notFound')), searchBox());
}

// A reference dictionary's word (roadmap § Reference dictionaries): its card, from reference.json
// alone (the main data is not loaded). A word no longer there was added by a contributor, or edited, since the
// link was shared, so its key now lives in the main data (a key is in one file only): the page hands
// over to that word's own page.
function renderRef(hanji, tl) {
  const title = wordTitle({ hanji, tl });
  document.title = pageTitle(title);
  const list = h('div', { class: 'cards cards-word' });
  view.replaceChildren(backButton(), hero(title, null, { isReading: true }), list);
  loadReference()
    .then(async (rows) => {
      const found = await Promise.all(wordsSpelled(rows, hanji, tl).map(async (row) => ({ ...row, key: await entryKey(row.hanji, row.tl) })));
      // the reader has moved on
      if (!list.isConnected) return;
      if (found.length === 0) location.replace(wordLink(hanji, tl));
      else list.replaceChildren(...found.map(referenceCard));
    })
    .catch(() => list.replaceWith(h('p', { class: 'empty' }, t('data.loadError'))));
}

// A page the build wrote (scripts/word-pages.js; its <main data-page data-plain>) opened by a reader. A
// word page's card (`plain`, its key), already there as text, gives way to a live one, with the
// discussion under it, once its data is in; if it does not load, the text stays. A list of words stays as it is, but for
// its tags' names in the reader's language (translateStatic words the rest). Every link leaves for the
// app's own pages, so nothing else is drawn here.
const { page: plainPage, plain } = view.dataset;
async function renderPlain() {
  if (plainPage === 'missing') {
    return renderMissing().catch((error) => {
      // a malformed %-escape names no word; anything else is a failed load
      if (error instanceof URIError) return showMissing();
      view.replaceChildren(backButton(), h('p', { class: 'empty' }, t('data.loadError')));
    });
  }
  if (plain === '') {
    for (const el of view.querySelectorAll('[data-tag]')) el.textContent = tagLabel(el.dataset.tag);
    return;
  }
  // the page's text says whether the card has an 編輯記錄; if its data does not load, that text stays
  const written = view.querySelector('.history');
  const loadHistory = async () => (written ? loadEdits(plain) : []);
  const [user, card, edits] = await Promise.all([
    currentUser(),
    loadCardByKey(plain),
    loadHistory().catch((error) => {
      console.warn('plain.edits.failed', error);
      return null;
    }),
  ]);
  if (!card) return;
  const { group, examples, relations, definitions } = card;
  const list = h('div', { class: 'cards cards-word' });
  cardList(list, [group], { headword: false, user, examples, relations, definitions });
  // the Worker's sign-in only comes back to a hash route: the word's old link, which leads here
  const route = wordLink(group[0].hanji, group[0].tl);
  const history = edits ? historySection(edits, { isNamed: group.length > 1 }) : written;
  // a reader may have opened it already
  if (history && written) history.open = written.open;
  view.replaceChildren(...[backButton(), hero(view.querySelector('h1').textContent, null, { isReading: true }), list, history, discussionSection(group, user, { route })].filter(Boolean));
}

// Hash routes (logic.js parseRoute): the homepage at #/ and any unknown hash, the 揣詞 page at
// #/search, the choice of forms at #/submit (新詞 #/submit/word, 腔口差 #/submit/accent), 我貢獻 ê 詞 at #/mine, 貢獻者 at #/contributors, 修改 at #/edit/<login>/<key> and, of an official reading, #/edit-official/<key>, 阮遮嘛按呢講 at #/attest/<key>, 加一个讀音 at #/add/<key>, 加詞源 at #/etymology/<key>, cards at #/tag/<name> and #/contributor/<name>,
// a word's old link #/word/<hanji>/<tl> (its page is a file, scripts/word-pages.js), a reference word at #/ref/<hanji>/<tl>, 問問題 at #/questions (?ask=<word>) and #/questions/<number>.
function route() {
  if (plain !== undefined) return void renderPlain().catch((error) => console.warn('plain.cards.failed', error));
  const target = parseRoute(location.hash);
  // the homepage and the tag / contributor / 貢獻者 pages take the wide column (styles.css main[data-page])
  view.dataset.page = target.page;
  if (target.page === 'submit' && target.form === 'word') renderSubmit();
  else if (target.page === 'submit' && target.form === 'accent') renderAccentForm();
  else if (target.page === 'submit') renderSubmitChoice();
  else if (target.page === 'search') renderSearch();
  else if (target.page === 'mine') renderMine();
  else if (target.page === 'questions') renderQuestions(target.ask);
  else if (target.page === 'question') renderQuestion(target.number);
  else if (target.page === 'edit') renderEdit(target.login, target.key);
  else if (target.page === 'edit-official') renderOfficialEdit(target.key);
  else if (target.page === 'attest') renderAttest(target.key);
  else if (target.page === 'add') renderAddReading(target.key);
  else if (target.page === 'etymology') renderAddEtymology(target.key);
  else if (target.page === 'tag') renderTag(target.tag);
  else if (target.page === 'contributor') renderContributor(target.name);
  else if (target.page === 'contributors') renderContributors();
  else if (target.page === 'word') renderWordLink(target.hanji, target.tl);
  else if (target.page === 'ref') renderRef(target.hanji, target.tl);
  else renderHome();
}

// "/" anywhere outside a text field jumps to the page's search box, on the homepage or the 揣詞 page (after kautian-mirror)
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

// the ☰ menu (a phone) closes once a page is picked
const navLinks = document.getElementById('nav-links');
navLinks.addEventListener('click', (event) => {
  if (event.target.closest('a') && navLinks.matches(':popover-open')) navLinks.hidePopover();
});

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
  route();
});
initSidebar(document.querySelectorAll('button[aria-controls="sidebar"]'), document.getElementById('sidebar'));

window.addEventListener('hashchange', () => {
  route();
  window.scrollTo(0, 0);
  // the 揣詞 page puts the reader straight in its box (the homepage's box waits for a tap or "/")
  if (view.dataset.page === 'search') return view.querySelector(':scope > .search input').focus({ preventScroll: true });
  // the focused link is replaced along with the page, so focus moves to the new heading instead of
  // falling back to <body>, keeping keyboard and screen-reader users in place
  const heading = view.querySelector('h1');
  heading.setAttribute('tabindex', '-1');
  heading.focus({ preventScroll: true });
});
route();
