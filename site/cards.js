import { AUDIO_SOURCES } from '../lib/audio.js';
import { EQUIVALENT_LANGS } from '../lib/equivalents.js';
import { kautianIds, OFFICIAL_SOURCES } from '../lib/official.js';
import { REFERENCE_SOURCES } from '../lib/reference.js';
import { cardImage } from './card-image.js';
import { REPO_URL } from './config.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { addEtymologyRoute, addReadingRoute, attestRoute, bylineOf, cardEtymology, editRoute, headwordOf, LOANWORD_TAG, officialEditRoute, officialKey, refRoute, rowAccents, rowTags, wordLabel, wordLink, wordPath, wordRoute, wordTitle } from './logic.js';
import { pageTitle } from './page.js';
import { accentList, etymologyText, t } from './strings.js';
import { audioItem, contributorLinks, readings, tagLink, tagNav, tlSpan } from './word-parts.js';

// Word cards: one card with its copy / share buttons, and a paged list of them.

// A reading's examples { hanji, tl } (the community's, then the official ones), each once, as a list:
// one block per example, its Hanji over its Tâi-lô (after 教典's 用例 boxes); null for none. A 教典
// 例句 quoted from another 詞目 (`id`, `word`; site/data.js loadCard) names that 詞目 under it,
// linked to its 教典 page.
function exampleList(examples) {
  const items = new Map();
  for (const example of examples) if (example.hanji || example.tl) items.set(`${example.hanji}\n${example.tl}`, example);
  if (items.size === 0) return null;
  return h(
    'ul',
    { class: 'examples' },
    [...items.values()].map(({ hanji, tl, id, word }) =>
      h(
        'li',
        {},
        hanji ? h('span', { class: 'example-hanji' }, hanji) : null,
        tl ? h('span', { class: 'example-tl' }, tl) : null,
        id ? sourceLink(OFFICIAL_SOURCES.kautian.page(id), t('example.quoted', { word }), undefined, 'example-source') : null,
      ),
    ),
  );
}

// 教典's 解說 { pos, text }, each after its 詞性; numbered when there are several (as text: 複製圖片
// paints no list markers, card-image.js); null for none.
function definitionList(definitions) {
  if (definitions.length === 0) return null;
  return h(
    'ul',
    { class: 'definitions' },
    definitions.map(({ pos, text }, i) =>
      h('li', {}, definitions.length > 1 ? h('span', { class: 'definition-number' }, `${i + 1}.`) : null, h('span', {}, pos ? h('span', { class: 'definition-pos' }, pos) : null, text)),
    ),
  );
}

// Words [hanji, tl, key] as links to their pages, their Tâi-lô on hover; null for none.
// (a cards file cached from before 2026-12-29's addresses has no key: temporary, remove once that
// deploy has been live a day)
const wordLinks = (words) =>
  words.length === 0
    ? null
    : h('span', {}, words.flatMap(([hanji, tl, key], i) => [i > 0 ? '、' : null, h('a', { href: key ? wordPath({ tl, key }) : wordLink(hanji, tl), title: tl }, wordTitle({ hanji, tl }))]).filter(Boolean));

// How long a card button shows its check mark after copying.
const COPIED_MS = 1500;
// Screen readers do not reliably read a focused button's changed label; the page's status line
// (index.html) says it aloud.
const statusLine = document.getElementById('status');

const setLabel = (button, label) => {
  button.title = label;
  button.setAttribute('aria-label', label);
};

// One icon button of a card's head. `run(button)` does its action and resolves to a done label, or to
// nothing; with a label, the button shows a check mark and that label for COPIED_MS (a second
// click restarts it), then its own icon and label again. Same size either way, so nothing moves.
function cardAction(name, label, run) {
  const button = h('button', { class: 'icon-button', type: 'button', title: label, 'aria-label': label }, icon(name));
  let revert = null;
  button.addEventListener('click', async () => {
    const done = await run(button);
    if (!done) return;
    button.replaceChildren(icon('check'));
    setLabel(button, done);
    statusLine.textContent = done;
    clearTimeout(revert);
    revert = setTimeout(() => {
      button.replaceChildren(icon(name));
      setLabel(button, label);
      statusLine.textContent = '';
    }, COPIED_MS);
  });
  return button;
}

// Copies `text`; resolves to `doneLabel` once it is on the clipboard.
const copyText = (text, doneLabel) =>
  navigator.clipboard.writeText(text).then(
    () => doneLabel,
    (error) => console.warn('clipboard.write.failed', error.name),
  );

// Copies the picture of the card `button` sits on (card-image.js), as copyText does its text. The
// clipboard takes the blob's promise: Safari refuses a write that starts after the tap has passed.
async function copyImage(button, title) {
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': cardImage(button.closest('.word-card'), title) })]);
    return t('card.imageCopied');
  } catch (error) {
    console.warn('clipboard.image.failed', error.name);
  }
}

// A page's full address: against the site root, also from a word page (its <base>).
const pageUrl = (route) => new URL(route, document.baseURI).href;

// The repository's issue form `template` with the word, its page and `fields` filled in (GitHub asks
// for a sign-in, as the edit page does).
function issueUrl(template, prefix, row, route, fields = {}) {
  const url = new URL(`${REPO_URL}/issues/new`);
  url.search = new URLSearchParams({
    template,
    title: `${prefix}: ${wordLabel(row)}`,
    word: wordLabel(row),
    page: pageUrl(route),
    ...fields,
  });
  return url.href;
}

// A reading no human recording covers (none, or synthesized only) gets a microphone after its
// audio: the 提供錄音 issue form, where a contributor attaches a recording the maintainer adds with
// scripts/audio-community.js (roadmap § Word audio, W6–W7).
function recordLink(row, route) {
  if (AUDIO_SOURCES[row.audio] === 'human') return null;
  const label = t('card.record');
  return h('a', { class: 'icon-button record-button', href: issueUrl('recording.yml', 'recording', row, route), target: '_blank', rel: 'noopener', title: label, 'aria-label': label }, icon('mic'));
}

// A link to a word's source dictionary, opened in a new tab: its short name, the full one on hover.
// No licence on the card: the homepage footer names every source's (maintainer 2026-12-02).
const sourceLink = (href, short, name = short, className = 'card-source') => h('a', { class: className, href, target: '_blank', rel: 'noopener', title: name }, short);

// A card's 複製詞目 / 複製圖片 / 分享連結 buttons (after kautian-mirror): copy "Hanji Tâi-lô"; copy the
// whole card as a picture headed `imageTitle` (none, no button: a card's later readings); share the
// word page's link (`route`) through the system share sheet, or copy the link where there is none.
function copyShareButtons(row, route, imageTitle) {
  return [
    cardAction('copy', t('card.copy'), () => copyText(wordLabel(row), t('card.copied'))),
    imageTitle ? cardAction('image', t('card.copyImage'), (button) => copyImage(button, imageTitle)) : null,
    cardAction('share', t('card.share'), () => {
      const url = pageUrl(route);
      if (!navigator.share) return copyText(url, t('card.linkCopied'));
      navigator.share({ title: pageTitle(wordTitle(row)), url }).catch((error) => {
        if (error.name !== 'AbortError') console.warn('share.failed', error.name);
      });
    }),
  ];
}

function editLink(href) {
  const label = t('card.edit');
  return h('a', { class: 'icon-button', href, title: label, 'aria-label': label }, icon('edit'));
}

// A community or official card's buttons: copy and share (copyShareButtons). `target`, the attestation a word's 修改 edits (anyone may edit any entry, D11), or without one its official reading (one borrowed from another word is edited there), adds
// 修改 before them; 回報 opens the repository's issue form with the word filled in.
function cardActions(row, route, target, imageTitle) {
  const report = issueUrl('report.yml', 'report', row, route, { source: `entry ${row.key}` });
  return h(
    'div',
    { class: 'card-actions' },
    target || row.official ? editLink(target ? editRoute(target.contributor, row.key) : officialEditRoute(officialKey(row))) : null,
    ...copyShareButtons(row, route, imageTitle),
    h('a', { class: 'icon-button', href: report, target: '_blank', rel: 'noopener', title: t('card.report'), 'aria-label': t('card.report') }, icon('flag')),
  );
}

// The byline's names, each linked, with how its contributor knows the word (這个講法) after it.
function creditLinks(contributors) {
  return contributors.flatMap(({ name, provenance }, i) =>
    [
      i > 0 ? t('list.separator') : null,
      ...contributorLinks([name]),
      provenance ? h('span', { class: 'card-provenance' }, t('card.provenance', { label: t(`provenance.${provenance}`) })) : null,
    ].filter(Boolean),
  );
}

// One reading of a headword card: a row merges its attestations (accents, examples,
// who is credited; a word brought over from iTaigi credits its iTaigi names and links
// iTaigi). An official reading (roadmap § Official base words) puts its dictionary's accents ahead
// of the community's and names its sources (教典 linked to the word's page) in the byline by their
// short names; every source's licence the homepage footer links once (index.html). `title`, on the first
// reading of a card that leads with its headword, shares the head line with the buttons and puts the
// reading under it; otherwise the reading is the head line, and on a later reading of a card
// (`titleHanji`, the card title's Hanji) it names its own Hanji when they differ and keeps its
// Tâi-lô in sight with the 台羅 switch off, since the reading is what sets it apart.
// `user` is the signed-in contributor, or null: 修改 edits their own attestation, else the earliest
// (compile.js orders attestations by date), else the official reading; 阮遮嘛按呢講 shows unless they already attest it.
// `examples`, the headword's official examples on the first reading 教典 credits (so they sit beside
// its source), or the 教典 例句 quoted on this reading (word page only), follow the community's in 例句.
// `definitions`, 教典's 解說 (word page only), sit on that same first 教典 reading, ahead of them.
// `equivalents` { lang: [value] }, the card's 華語 / English / 日本語 (roadmap § Equivalents; from the
// row carrying them, scripts/compile.js withEquivalents), sit on its first reading
// after the accents, then its 詞源 (`etymology`, scripts/compile.js withEtymologies) and 教典's 近義
// and 反義 (`relations`, word page only). `route`, the card's page. A 俗唸作 / 合音唸作 reading is labelled after its Tâi-lô. `byline`, what its
// byline names (logic.js bylineOf), empty when it repeats the reading above.
const NO_RELATIONS = { synonyms: [], antonyms: [] };
function readingSection(row, { title = null, user = null, titleHanji = null, examples = [], definitions = [], equivalents = {}, etymology = [], relations = NO_RELATIONS, route, byline }) {
  const { attestations } = row;
  const own = user ? attestations.find((a) => a.contributor_id === user.id) : null;
  const target = own ?? attestations[0] ?? null;
  const tags = rowTags(row);
  const accents = rowAccents(row);
  const details = [
    [t('field.accents'), accentList(accents)],
    [t('field.definitions'), definitionList(definitions)],
    // 、, not listJoin's comma: a 華語 value may itself hold one (人為刀俎，我為魚肉)
    ...EQUIVALENT_LANGS.map((lang) => [t(`field.${lang}`), (equivalents[lang] ?? []).join('、')]),
    [t('field.etymology'), etymologyText(etymology)],
    [t('field.synonyms'), wordLinks(relations.synonyms)],
    [t('field.antonyms'), wordLinks(relations.antonyms)],
    [t('field.examples'), exampleList([...attestations.flatMap((a) => a.examples), ...examples])],
  ].filter(([, value]) => value !== '' && value !== null);
  // the card's foot: tags on the left, the byline on the right: the contributors (linking to their
  // pages), then the sources; its 貢獻者 label is read aloud and shown on hover, the corner placement
  // says it to the eye. A reading no person is named for (only its sources, or only its editors on
  // an iTaigi word left 匿名) has the rest alone.
  const people = byline.contributors.length > 0;
  const parts = [
    people ? creditLinks(byline.contributors) : null,
    byline.editors.length > 0 ? [t('card.editors'), ...contributorLinks(byline.editors)] : null,
    ...byline.sources.map(({ name, short = name, href }) => sourceLink(href, short, name)),
  ].filter(Boolean);
  const credits =
    parts.length > 0
      ? h(
          'p',
          people ? { class: 'card-credit', title: t('card.contributors') } : { class: 'card-credit' },
          people ? h('span', { class: 'unseen' }, t('card.byline')) : null,
          // h flattens one level: a part that is itself a list (names, 修改：…) is spread here
          parts.flatMap((part, i) => [i > 0 ? ' · ' : null, ...[part].flat()]),
        )
      : null;
  const tagList = tags.length > 0 ? tagNav(tags.map((name) => tagLink(name))) : null;
  const later = titleHanji !== null;
  const readingLine = h(
    'p',
    { class: 'card-readings' },
    later && row.hanji !== titleHanji ? h('span', { class: 'reading-hanji' }, row.hanji) : null,
    tlSpan(row, later ? { switchable: false } : {}),
    audioItem(row),
    recordLink(row, route),
    row.official?.variant ? h('span', { class: 'reading-variant' }, t(`variant.${row.official.variant}`)) : null,
    readings(row),
  );
  // the head line (the headword, or the reading) shares a row with the buttons, so a long word
  // wraps before them instead of running under them
  const first = title ?? readingLine;
  const second = title ? readingLine : null;
  return h(
    'section',
    { class: 'card-reading' },
    h('div', { class: 'card-head' }, first, cardActions(row, route, target, later ? null : wordTitle(row))),
    second,
    details.length > 0 ? h('dl', { class: 'card-details' }, details.flatMap(([label, value]) => [h('dt', {}, label), h('dd', {}, value)])) : null,
    tagList || credits ? h('footer', { class: 'card-foot' }, tagList, credits) : null,
    own ? null : h('a', { class: 'card-attest', href: attestRoute(row.key) }, t('card.attest')),
  );
}

const NO_BYLINE = { contributors: [], editors: [], sources: [] };

// One headword card: its readings (`group`, search.json rows sharing a headword), one section each,
// then 加一个讀音 and, on a loanword, 加詞源. With `headword` the card leads with the word, linked to its own page (tag pages,
// where the word page also holds its 討論, discussion.js); a word page already names it in the
// heading.
function wordCard(group, { headword, user = null, examples = null, relations = null, definitions = null }) {
  const [first] = group;
  // the reading the official examples go under: the first 教典 credits (its 詞目's own reading leads,
  // logic.js headwordGroups; community readings come before the rest); a quoted one goes under the
  // reading it was found for (its `key`)
  const credited = Math.max(0, group.findIndex((row) => kautianIds(row.official?.sources).length > 0));
  const headwordExamples = examples?.get(headwordOf(first)) ?? [];
  const examplesOf = (row, i) => headwordExamples.filter((example) => (example.key ? example.key === row.key : i === credited));
  // a byline the reading above already shows, word for word and link for link, is left out (an
  // accent-joined card would repeat 匿名 · iTaigi under each reading)
  const bylines = group.map(bylineOf);
  const bylineKeys = bylines.map((byline) => JSON.stringify(byline));
  const route = wordRoute(group);
  const title = headword ? h('a', { class: 'card-hanji', href: route }, wordTitle(first)) : null;
  return h(
    'article',
    { class: 'word-card' },
    group.map((row, i) =>
      readingSection(row, {
        title: i === 0 ? title : null,
        user,
        titleHanji: i > 0 ? first.hanji : null,
        examples: examplesOf(row, i),
        definitions: i === credited ? definitions?.get(headwordOf(first)) : undefined,
        // the card's equivalents ride on one of its rows
        equivalents: i === 0 ? (group.find((reading) => reading.equivalents)?.equivalents ?? {}) : {},
        etymology: i === 0 ? cardEtymology(group) : [],
        relations: i === 0 ? relations?.get(headwordOf(first)) : undefined,
        route,
        byline: i > 0 && bylineKeys[i] === bylineKeys[i - 1] ? NO_BYLINE : bylines[i],
      }),
    ),
    h('a', { class: 'card-add', href: addReadingRoute(first.key) }, icon('plus'), t('card.addReading')),
    // a loanword's origin is what its readers ask for (roadmap § Etymology); other words get none
    group.some((row) => rowTags(row).includes(LOANWORD_TAG)) ? h('a', { class: 'card-add', href: addEtymologyRoute(first.key) }, icon('plus'), t('card.addEtymology')) : null,
  );
}

// A reference dictionary's word (roadmap § Reference dictionaries), on its own page under the word:
// its reading (Tâi-lô, POJ / 方音符號), 修改, copy and share, and the dictionary linked to its site.
// `row.key`: its key, which reference.json leaves out. No 阮遮嘛按呢講 or 加一個讀音: it has no card to add to
// until it is edited.
export function referenceCard(row) {
  const { name, short, url } = REFERENCE_SOURCES[row.source];
  return h(
    'article',
    { class: 'word-card' },
    h(
      'section',
      { class: 'card-reading' },
      h('div', { class: 'card-head' }, h('p', { class: 'card-readings' }, tlSpan(row), readings(row)), h('div', { class: 'card-actions' }, editLink(officialEditRoute(row.key)), copyShareButtons(row, refRoute(row.hanji, row.tl), wordTitle(row)))),
      h('footer', { class: 'card-foot' }, h('p', { class: 'card-credit' }, sourceLink(url, short, name))),
    ),
  );
}

const CARD_PAGE_SIZE = 60;

// Fills `list` with cards for `words` (headword groups, logic.js headwordGroups, in search.json's
// order: community words first), CARD_PAGE_SIZE at a time, since one tag can hold a few thousand
// words: the next batch loads as the reader scrolls near the end of the list.
export function cardList(list, words, options) {
  if (words.length === 0) {
    list.replaceWith(h('p', { class: 'empty with-mascot' }, t('data.empty')));
    return;
  }
  let shown = 0;
  const showMore = () => {
    list.append(...words.slice(shown, shown + CARD_PAGE_SIZE).map((row) => wordCard(row, options)));
    shown = Math.min(shown + CARD_PAGE_SIZE, words.length);
  };
  showMore();
  if (shown === words.length) return;
  // a marker after the list; once it nears the viewport the next batch is added, and the observer
  // stops when every card is in (or the page was replaced, taking the marker with it)
  const end = h('div', { class: 'cards-end', 'aria-hidden': 'true' });
  list.after(end);
  const observer = new IntersectionObserver(
    (seen) => {
      if (!end.isConnected) return observer.disconnect();
      if (!seen.some((e) => e.isIntersecting)) return;
      showMore();
      if (shown === words.length) {
        observer.disconnect();
        end.remove();
      }
    },
    { rootMargin: '0px 0px 800px 0px' },
  );
  observer.observe(end);
}

