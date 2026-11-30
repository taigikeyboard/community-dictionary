import { ACCENT_OTHER, credit, fromItaigi } from '../lib/entry.js';
import { currentUser } from './account.js';
import { REPO_URL } from './config.js';
import { loadRows } from './data.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { addReadingRoute, attestRoute, editRoute, headwordGroups, officialSources, wordLabel, wordRoute, wordsSpelled, wordTitle } from './logic.js';
import { pageTitle } from './page.js';
import { listJoin, t } from './strings.js';
import { contributorLinks, readings, tagLink, tlSpan } from './word-parts.js';

// Word cards: one card with its copy / share buttons, a paged list of them, and the card a word
// bubble opens on the homepage.

const unique = (values) => [...new Set(values.filter((v) => v !== ''))];

// How long a card button shows its check mark after copying.
const COPIED_MS = 1500;
// Screen readers do not reliably read a focused button's changed label; the page's status line
// (index.html) says it aloud.
const statusLine = document.getElementById('status');

const setLabel = (button, label) => {
  button.title = label;
  button.setAttribute('aria-label', label);
};

// One icon button of a card's head. `run()` does its action and resolves to a done label, or to
// nothing; with a label, the button shows a check mark and that label for COPIED_MS (a second
// click restarts it), then its own icon and label again. Same size either way, so nothing moves.
function cardAction(name, label, run) {
  const button = h('button', { class: 'icon-button', type: 'button', title: label, 'aria-label': label }, icon(name));
  let revert = null;
  button.addEventListener('click', async () => {
    const done = await run();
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

// A card's 複製詞目 / 分享連結 buttons (after kautian-mirror): copy "Hanji Tâi-lô"; share the
// word page's link (`route`) through the system share sheet, or copy the link where there is none.
// `target`, the attestation a word's 修改 edits (anyone may edit any entry, D11), adds
// 修改 before them; 回報 opens the repository's issue form with the word filled in (GitHub asks for a
// sign-in, as the edit page does).
function cardActions(row, route, target) {
  const label = t('card.edit');
  const report = new URL(`${REPO_URL}/issues/new`);
  report.search = new URLSearchParams({
    template: 'report.yml',
    title: `report: ${wordLabel(row)}`,
    word: wordLabel(row),
    source: `entry ${row.key}`,
    page: `${location.origin}${location.pathname}${route}`,
  });
  return h(
    'div',
    { class: 'card-actions' },
    target ? h('a', { class: 'icon-button', href: editRoute(target.contributor, row.key), title: label, 'aria-label': label }, icon('edit')) : null,
    cardAction('copy', t('card.copy'), () => copyText(wordLabel(row), t('card.copied'))),
    cardAction('share', t('card.share'), () => {
      const url = `${location.origin}${location.pathname}${route}`;
      if (!navigator.share) return copyText(url, t('card.linkCopied'));
      navigator.share({ title: pageTitle(wordTitle(row)), url }).catch((error) => {
        if (error.name !== 'AbortError') console.warn('share.failed', error.name);
      });
    }),
    h('a', { class: 'icon-button', href: report.href, target: '_blank', rel: 'noopener', title: t('card.report'), 'aria-label': t('card.report') }, icon('flag')),
  );
}

// The byline's names, each linked, with how its contributor knows the word (這个講法) after it.
function creditLinks(attestations, names) {
  return names.flatMap((name, i) => {
    const provenance = attestations.find((a) => credit(a).includes(name))?.provenance;
    return [
      i > 0 ? t('list.separator') : null,
      ...contributorLinks([name]),
      provenance ? h('span', { class: 'card-provenance' }, t('card.provenance', { label: t(`provenance.${provenance}`) })) : null,
    ].filter(Boolean);
  });
}

// An official reading's own lines (roadmap § Official base words): the accents its dictionary
// lists, then 來源: each source linked (教典 to the word's page) with its licence. Kept apart from
// the community's details below it, so no one's words read as the dictionary's.
function officialBlock(row) {
  const sources = officialSources(row);
  if (sources.length === 0) return null;
  const { accents } = row.official;
  return h(
    'div',
    { class: 'card-official' },
    accents.length > 0 ? h('dl', { class: 'card-details' }, h('dt', {}, t('field.accents')), h('dd', {}, listJoin(accents))) : null,
    h(
      'p',
      { class: 'card-official-source' },
      t('card.officialSource'),
      sources.flatMap(({ name, licence, licenceUrl, href }, i) => [
        i > 0 ? t('list.separator') : null,
        h('a', { href, target: '_blank', rel: 'noopener' }, name),
        ' ',
        h('a', { class: 'card-licence', href: licenceUrl, target: '_blank', rel: 'noopener', lang: 'en' }, licence),
      ]),
    ),
  );
}

// One reading of a headword card: a row merges its attestations (accents, meaning, examples, note,
// who is credited; a word brought over from iTaigi credits its iTaigi contributors and links
// iTaigi). `title`, on the first reading of a card that leads with its headword, shares the head
// line with the buttons and puts the reading under it; otherwise the reading is the head line, and
// on a later reading of a card (`titleHanji`, the card title's Hanji) it names its own Hanji when
// they differ and keeps its Tâi-lô in sight with the 台羅 switch off, since the reading is what sets
// it apart.
// `user` is the signed-in contributor, or null: 修改 edits their own attestation, else the earliest
// (compile.js orders attestations by date); 我遮嘛按呢講 shows unless they already attest it.
function readingSection(row, { title = null, user = null, titleHanji = null }) {
  const { attestations } = row;
  const own = user ? attestations.find((a) => a.contributor_id === user.id) : null;
  const target = own ?? attestations[0] ?? null;
  const pick = (field) => unique(attestations.map((a) => a[field]));
  const tags = unique(attestations.flatMap((a) => a.tags));
  const accents = unique(attestations.flatMap((a) => a.accents.map((accent) => (accent === ACCENT_OTHER && a.place ? a.place : accent))));
  const details = [
    [t('field.accents'), listJoin(accents)],
    [t('field.meaning'), pick('meaning').join('\n')],
    // each example as its Hanji line over its Tâi-lô line
    [t('field.examples'), unique(attestations.flatMap((a) => a.examples.map((e) => [e.hanji, e.tl].filter(Boolean).join('\n')))).join('\n')],
    [t('field.note'), pick('note').join('\n')],
  ].filter(([, value]) => value !== '');
  const contributors = unique(attestations.flatMap(credit));
  const itaigiWord = attestations.some(fromItaigi);
  // everyone else who changed a community entry, after the contributors as 修改：…
  const editors = unique(attestations.flatMap((a) => a.editors.map((e) => e.login))).filter((login) => !contributors.includes(login));
  // the card's foot: tags on the left, the contributors on the right as a byline (linking to their
  // pages); its 貢獻者 label is read aloud and shown on hover, the corner placement says it to the eye
  const byline =
    contributors.length > 0
      ? h(
          'p',
          { class: 'card-credit', title: t('card.contributors') },
          h('span', { class: 'unseen' }, t('card.byline')),
          creditLinks(attestations, contributors),
          editors.length > 0 ? [' · ', t('card.editors'), ...contributorLinks(editors)] : null,
          // an iTaigi word names its source after its contributors, as a link to iTaigi
          itaigiWord ? [' · ', h('a', { class: 'card-source', href: 'https://itaigi.tw/', rel: 'noopener' }, 'iTaigi')] : null,
        )
      : null;
  const tagList = tags.length > 0 ? h('nav', { class: 'card-tags', 'aria-label': t('field.tags') }, tags.map((name) => tagLink(name))) : null;
  const later = titleHanji !== null;
  const readingLine = h(
    'p',
    { class: 'card-readings' },
    later && row.hanji !== titleHanji ? h('span', { class: 'reading-hanji' }, row.hanji) : null,
    tlSpan(row, later ? { switchable: false } : {}),
    readings(row),
  );
  // the head line (the headword, or the reading) shares a row with the buttons, so a long word
  // wraps before them instead of running under them
  const route = wordRoute(row.hanji, row.tl);
  const first = title ?? readingLine;
  const second = title ? readingLine : null;
  return h(
    'section',
    { class: 'card-reading' },
    h('div', { class: 'card-head' }, first, cardActions(row, route, target)),
    second,
    officialBlock(row),
    details.length > 0 ? h('dl', { class: 'card-details' }, details.flatMap(([label, value]) => [h('dt', {}, label), h('dd', {}, value)])) : null,
    tagList || byline ? h('footer', { class: 'card-foot' }, tagList, byline) : null,
    own ? null : h('a', { class: 'card-attest', href: attestRoute(row.key) }, t('card.attest')),
  );
}

// One headword card: its readings (`group`, search.json rows sharing a headword), one section each,
// then 加一个讀音. With `headword` the card leads with the word, linked to its own page (tag pages,
// where the word page also holds its 討論, discussion.js); a word page already names it in the
// heading.
function wordCard(group, { headword, user = null }) {
  const [first] = group;
  const title = headword ? h('a', { class: 'card-hanji', href: wordRoute(first.hanji, first.tl) }, wordTitle(first)) : null;
  return h(
    'article',
    { class: 'word-card' },
    group.map((row, i) => readingSection(row, { title: i === 0 ? title : null, user, titleHanji: i > 0 ? first.hanji : null })),
    h('a', { class: 'card-add', href: addReadingRoute(first.key) }, icon('plus'), t('card.addReading')),
  );
}

const CARD_PAGE_SIZE = 60;

// Fills `list` with cards for `words` (headword groups, logic.js headwordGroups, in search.json's
// order: community words first), CARD_PAGE_SIZE at a time, since one tag can hold a few thousand
// words: the next batch loads as the reader scrolls near the end of the list.
export function cardList(list, words, options) {
  if (words.length === 0) {
    list.replaceWith(h('p', { class: 'empty' }, t('data.empty')));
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

// The open word card's close, or nothing when none is open.
let closeOpenTip = () => {};
// Closes the word bubble's card, if one is open (app.js runs it on leaving the page).
export const closeWordTip = () => closeOpenTip();

// The card a word bubble opens (tag-map.js onWord): the word's cards as its word page shows them
// (readings, meaning, tags, contributors, 複製詞目 / 分享連結), in a panel beside the bubble. Escape,
// a click outside it, another word or leaving the page closes it; focus moves into it once it is
// filled and back to the bubble on Escape.
export function openWordTip({ hanji, tl }, link) {
  closeOpenTip();
  const section = link.closest('.tag-map-section');
  const tip = h('div', { class: 'word-tip', role: 'dialog', 'aria-label': wordTitle({ hanji, tl }), tabindex: '-1' }, h('p', { class: 'word-tip-note' }, t('data.loading')));
  // beside the bubble (right if it fits, else left), centred on it, kept inside the map section
  const place = () => {
    const area = section.getBoundingClientRect();
    const at = link.getBoundingClientRect();
    const gap = 12;
    let left = at.right - area.left + gap;
    if (left + tip.offsetWidth > area.width) left = at.left - area.left - gap - tip.offsetWidth;
    const top = at.top - area.top + at.height / 2 - tip.offsetHeight / 2;
    tip.style.left = `${Math.max(0, Math.min(area.width - tip.offsetWidth, left))}px`;
    tip.style.top = `${Math.max(0, Math.min(area.height - tip.offsetHeight, top))}px`;
  };
  const outside = (event) => {
    if (!tip.contains(event.target)) close();
  };
  // Escape closes the card before the map would zoom out on the same key
  const onKey = (event) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    close();
    link.focus({ preventScroll: true });
  };
  const close = () => {
    tip.remove();
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', onKey, true);
    closeOpenTip = () => {};
  };
  closeOpenTip = close;
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', onKey, true);
  section.append(tip);
  place();
  Promise.all([loadRows(), currentUser()])
    .then(([rows, user]) => {
      if (!tip.isConnected) return;
      tip.replaceChildren(...headwordGroups(wordsSpelled(rows, hanji, tl), rows).map((group) => wordCard(group, { headword: true, user })));
      place();
      tip.focus({ preventScroll: true });
    })
    .catch(() => tip.isConnected && tip.replaceChildren(h('p', { class: 'word-tip-note' }, t('data.loadError'))));
}
