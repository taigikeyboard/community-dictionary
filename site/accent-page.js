import { MAX_WORDS } from '../lib/entry.js';
import { currentUser, signIn } from './account.js';
import { loadRows } from './data.js';
import { h } from './dom.js';
import { clearErrors, field, imeKey, provenanceGroup, readingList, showErrors, storeDraft, takeDraft, textInput } from './form.js';
import { addReadingRoute, checkBatch, duplicateStatus, headwordOf, isBlankWord, joinTarget, readingsByHeadword, rowAccents, wordLabel } from './logic.js';
import { backButton, hero, pageTitle, view } from './page.js';
import { matchesPopover } from './search-box.js';
import { listJoin, t } from './strings.js';
import { readingPage, sendSubmission, submitButton, submitTips } from './submit-page.js';

// The 腔口差 form (roadmap § Two submission forms): readings of one word, each with its own accents,
// on one headword. #/submit/accent founds a new headword (its 詞目 search moves to #/add/<key> once
// a word is picked); #/add/<key> (加一个讀音) adds to that reading's headword.

// how many collected words the 詞目 search lists
const SEARCH_LIMIT = 5;

// 詞目 on #/submit/accent: the popover of collected words (search-box.js), each linked to its
// 加一个讀音 page, so the hash carries the join across the sign-in round trip. Following a link
// keeps what is typed: `keep(hash)` saves it as that page's draft.
function headwordSearch(keep) {
  const query = h('input', { type: 'search', 'aria-label': t('accent.search'), placeholder: t('accent.search'), autocomplete: 'off' });
  // Enter in the search never submits the form
  query.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !imeKey(event)) event.preventDefault();
  });
  const box = h('div', { class: 'headword-search' }, query);
  const { panel } = matchesPopover(box, () => ({ anchor: box, values: () => ({ hanji: query.value, tl: '' }) }), SEARCH_LIMIT, {
    href: (row) => addReadingRoute(row.key),
  });
  panel.addEventListener('click', (event) => {
    const link = event.target.closest('a');
    if (link) keep(link.getAttribute('href'));
  });
  return h('div', { class: 'field form-box' }, h('span', { class: 'field-label' }, t('field.headword')), h('p', { class: 'field-hint' }, t('accent.searchHint')), box);
}

// The chosen headword's readings as plain text with their accents (no links: leaving the form
// drops what is typed).
function knownReadings(rows, row) {
  const readings = readingsByHeadword(rows).get(headwordOf(row)) ?? [row];
  const line = (r) => {
    const accents = rowAccents(r);
    // the whole reading, whatever the 台羅 switch: the readings differ only in their Tâi-lô
    return h('li', {}, wordLabel(r), accents.length > 0 ? ` · ${listJoin(accents)}` : null);
  };
  return h('div', { class: 'field form-box' }, h('span', { class: 'field-label' }, t('accent.known')), h('ul', { class: 'known-readings' }, readings.map(line)));
}

// `add`: a reading of the headword the readings join, with `rows` (every word); none: a new headword.
export function renderAccentForm({ add = null, rows = null } = {}) {
  const draft = takeDraft(location.hash);
  const notice = h('p', { class: 'form-notice', role: 'status', hidden: true });
  const say = (text) => {
    notice.textContent = text;
    notice.hidden = false;
  };
  const { button: submit, showLabel } = submitButton();
  const session = currentUser();
  session.then(showLabel);

  const hanji = textInput('hanji');
  hanji.value = draft?.words?.[0]?.hanji || add?.hanji || '';
  const readings = readingList({ max: MAX_WORDS, initial: draft?.words ?? [] });
  // the fields every reading shares besides Hanji (the rest of an entry stays empty)
  const sharedValues = () => {
    const data = new FormData(form);
    return { note: data.get('note') ?? '', provenance: data.get('provenance') ?? '' };
  };
  // what is typed, as the draft takeDraft reads back; picking a 詞目 leaves Hanji out, so the
  // chosen word's Hanji fills it there
  const keep = (hash, { withHanji = true } = {}) =>
    storeDraft(hash, { ...sharedValues(), words: readings.values(form).map((reading) => ({ hanji: withHanji ? hanji.value : '', ...reading })) });
  const form = h(
    'form',
    { class: 'form', novalidate: true },
    add ? knownReadings(rows, add) : headwordSearch((hash) => keep(hash, { withHanji: false })),
    field('hanji', t('field.hanji'), hanji),
    h('div', { class: 'field form-box' }, h('span', { class: 'field-label' }, t('accent.readings')), h('p', { class: 'field-hint' }, t('accent.readingsHint')), readings.element),
    provenanceGroup(draft?.provenance),
    field('note', t('field.note'), textInput('note', { multiline: true })),
    h('div', { class: 'actions' }, submit, notice),
  );
  if (typeof draft?.note === 'string') form.elements.note.value = draft.note;

  // editing a reading or a field clears its error line at once; the next 提交 checks everything again
  const clearError = (event) => {
    const scope = event.target.closest('.reading') ?? event.target.closest('.field');
    if (scope) clearErrors(scope);
  };
  form.addEventListener('input', clearError);
  form.addEventListener('change', clearError);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    notice.hidden = true;
    const rowElements = readings.rows();
    const words = readings.values(form);
    const { entries, errors } = await checkBatch({ hanji: hanji.value, ...sharedValues() }, words);
    // every reading names its accents (maintainer 2026-12-02; the site's rule, not the data's)
    words.forEach((word, row) => {
      if (!isBlankWord(word) && word.accents.length === 0) errors.push({ field: 'accents', row, text: t('form.accentRequired') });
    });
    if (errors.length > 0) return showErrors(form, rowElements, [], errors);
    const signedIn = await session;

    // A pair someone already holds follows its own headword (its earliest attestation's, or the
    // official one), so it would never join this one: the contributor attests it on its card.
    const held = [];
    try {
      const all = await loadRows();
      for (const { entry, row } of entries) {
        const dup = await duplicateStatus(all, entry.hanji, entry.tl, signedIn?.id);
        if (dup.status === 'mine') held.push({ field: 'tl', row, text: t('form.mine') });
        else if (dup.status !== 'new') held.push({ field: 'tl', row, text: t('accent.collected') });
      }
    } catch {
      say(t('data.loadError'));
      return;
    }
    if (held.length > 0) return showErrors(form, rowElements, [], held);

    // signing in leaves the page; the draft brings the form back as it was
    const goSignIn = () => {
      keep(location.hash);
      signIn(location.hash);
    };
    if (!signedIn) return goSignIn();
    const body = {
      ...sharedValues(),
      words: entries.map(({ entry }) => ({ hanji: entry.hanji, tl: entry.tl, accents: entry.accents, place: entry.place })),
      sameHeadword: true,
      ...(add && { join: joinTarget(add) }),
    };
    await sendSubmission({ submit, say, body, entries, goSignIn });
  });

  const title = t(add ? 'card.addReading' : 'accent.title');
  document.title = pageTitle(title);
  view.replaceChildren(backButton(), hero(title, add ? t('add.lead', { word: wordLabel(add) }) : null), submitTips(), form);
}

// 加一个讀音 for the reading `key`: the 腔口差 form on that reading's headword.
export const renderAddReading = (key) => readingPage('card.addReading', key, (row, rows) => renderAccentForm({ add: row, rows }));
