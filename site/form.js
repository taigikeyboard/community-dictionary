import { ACCENT_OTHER, ACCENTS, joinPlaces, LIMITS, MAX_EXAMPLES, MAX_WORDS, PROVENANCES, splitPlaces, TAG_LIMIT } from '../lib/entry.js';
import { EQUIVALENT_LANGS } from '../lib/equivalents.js';
import { ETYMOLOGY_LANGS } from '../lib/etymologies.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { isBlankWord } from './logic.js';
import { accentLabel, listJoin, t, tagLabel } from './strings.js';
import { TAG_BY_NAME, TAGS, withoutCoveredGroups } from './tags.js';

// The submission form's widgets (fields, pill groups, pair lists), its error lines and its draft.

export const errorSlot = (name) => h('div', { class: 'error', id: `e-${name}`, hidden: true });

export function field(name, label, control, { hint = null } = {}) {
  return h('div', { class: 'field' }, h('label', { for: `f-${name}` }, label), hint && h('p', { class: 'field-hint' }, hint), control, errorSlot(name));
}

export function textInput(name, { multiline = false, romanized = false } = {}) {
  return h(multiline ? 'textarea' : 'input', {
    id: `f-${name}`,
    name,
    type: multiline ? null : 'text',
    class: romanized ? 'romanized' : null,
    spellcheck: romanized ? 'false' : null,
    autocapitalize: romanized ? 'off' : null,
    'aria-describedby': `e-${name}`,
  });
}

// One checkbox pill.
export const pill = (name, value, text, { checked = false } = {}) =>
  h('label', {}, h('input', { type: 'checkbox', name, value, checked }), h('span', {}, text));

function choiceGroup(name, label, content) {
  return h('fieldset', { class: 'field', id: `f-${name}`, 'aria-describedby': `e-${name}` }, h('legend', {}, label), content, errorSlot(name));
}

// A key pressed while an IME is composing (or the Enter that commits a candidate in Safari, which
// reports keyCode 229 with isComposing already false) belongs to the IME, not the form.
export const imeKey = (event) => event.isComposing || event.keyCode === 229;

// The ＋ after a row of pills: it opens an input floating under it, so opening it never reflows the
// pills. `commit(text)` takes what was typed (NFC, trimmed, maybe empty) on Enter or when the input loses
// focus. Enter keeps the input open for the next one; Escape drops what was typed. The second
// argument holds the input's own id, aria-describedby and maxlength. Returns the slot to place
// after the pills.
function addPill(label, { id = null, describedBy = null, maxlength }, commit) {
  const add = h('button', { class: 'pill-add', type: 'button', 'aria-label': label, 'aria-expanded': 'false', title: label }, icon('plus'));
  const input = h('input', { type: 'text', id, class: 'pill-input', 'aria-label': label, 'aria-describedby': describedBy, autocomplete: 'off', maxlength, hidden: true });
  const slot = h('span', { class: 'tag-add' }, add, input);
  // a ＋ near the right edge opens its input leftward, so it stays inside the column; ＋ moves each
  // time a pill is added before it, so this runs then too
  const place = () => {
    input.classList.toggle('align-end', slot.offsetLeft + input.offsetWidth > slot.parentElement.clientWidth);
  };
  const editing = (on) => {
    add.setAttribute('aria-expanded', String(on));
    input.hidden = !on;
    if (!on) return;
    place();
    input.focus();
  };
  const take = () => {
    const text = input.value.normalize('NFC').trim();
    input.value = '';
    commit(text);
    place();
  };
  add.addEventListener('click', () => editing(true));
  input.addEventListener('keydown', (event) => {
    if (imeKey(event)) return;
    if (event.key === 'Escape') {
      input.value = '';
      editing(false);
      add.focus();
    } else if (event.key === 'Enter') {
      // Enter keeps what is typed instead of submitting the form
      event.preventDefault();
      take();
    }
  });
  input.addEventListener('blur', () => {
    if (input.hidden) return;
    take();
    editing(false);
  });
  return slot;
}

// 腔口: one pill per accent, named by its region (strings.js accentLabel; the value stays the full
// name lib/entry.js lists), then a ＋ like the tags'. What is typed under ＋ (any words, not only a
// place name) becomes one more pill before ＋, already ticked; several split on 、. The entry keeps
// those ticked as one accent 其他 with their names joined in `place` (lib/entry.js splitPlaces), sent
// by two hidden inputs that are off while none is ticked. `suffix` names one reading's pills
// apart (`accents-2`, `place-2`, the 腔口差 form's rows) so FormData keeps rows apart; `describedBy`
// is the error line the ＋ input points at. Returns the pills row.
export function accentPills({ accents = [], place = '' } = {}, { suffix = '', describedBy = 'e-place' } = {}) {
  const accentsName = `accents${suffix}`;
  const other = h('input', { type: 'hidden', name: accentsName, value: ACCENT_OTHER });
  const joined = h('input', { type: 'hidden', name: `place${suffix}` });
  // the typed places' checkboxes, with no name of their own: `other` and `joined` speak for them
  const boxes = [];
  const refresh = () => {
    const ticked = boxes.filter((box) => box.checked).map((box) => box.value);
    joined.value = joinPlaces(ticked);
    other.disabled = joined.disabled = ticked.length === 0;
  };
  // a place typed again (永靖 for 永靖腔 too) ticks its pill instead of adding a second one
  const addPlaces = (text, checked = true) => {
    for (const name of splitPlaces(text)) {
      const existing = boxes.find((box) => accentLabel(box.value) === accentLabel(name));
      if (existing) existing.checked = true;
      else {
        const added = pill(null, name, accentLabel(name), { checked });
        const box = added.querySelector('input');
        box.addEventListener('change', refresh);
        boxes.push(box);
        slot.before(added);
      }
    }
    refresh();
  };
  // Enter adds the place and stays ready for the next one
  const slot = addPill(t('field.place'), { id: `f-place${suffix}`, describedBy, maxlength: LIMITS.place }, (text) => addPlaces(text));
  const pills = h('div', { class: 'pills' }, ACCENTS.filter((a) => a !== ACCENT_OTHER).map((a) => pill(accentsName, a, accentLabel(a), { checked: accents.includes(a) })), slot, other, joined);
  addPlaces(place, accents.includes(ACCENT_OTHER));
  return pills;
}

// 腔口 as one field of the form, shared by every word; `hint`: a line over the pills (strings and nodes).
export const accentGroup = (values = {}, { hint = null } = {}) =>
  choiceGroup('accents', t('field.accents'), h('div', {}, hint && h('p', { class: 'field-hint' }, hint), accentPills(values), errorSlot('place')));

let nextReadingId = 0;

// The 腔口差 form's readings (roadmap § Two submission forms): one row each = Tâi-lô + its own
// accent pills + a remove button, then 加一个讀音 below the list (up to `max`). Each row has its own
// error line. `initial`: [{ tl, accents, place }]. Returns { element, rows(), values(form) }: the row
// elements and their [{ tl, accents, place }], both in row order (blank rows included).
export function readingList({ max, initial = [] }) {
  const list = h('div', { class: 'readings' });
  const addButton = h('button', { class: 'text-button reading-add', type: 'button' }, icon('plus'), t('card.addReading'));
  const refresh = () => {
    addButton.hidden = list.children.length >= max;
    for (const row of list.children) row.querySelector('.icon-button').hidden = list.children.length === 1;
  };
  const newRow = ({ tl = '', accents = [], place = '' } = {}) => {
    const n = nextReadingId++;
    const errorId = `e-reading-${n}`;
    const remove = h('button', { class: 'icon-button', type: 'button', 'aria-label': t('form.removeReading'), title: t('form.remove') }, icon('close', 'icon icon-remove'));
    const tlInput = h('input', { type: 'text', name: `tl-${n}`, class: 'romanized', spellcheck: 'false', autocapitalize: 'off', 'aria-label': t('field.tl'), placeholder: t('field.tl'), 'aria-describedby': errorId, value: tl });
    const row = h(
      'div',
      { class: 'reading', 'data-reading': String(n) },
      h('div', { class: 'reading-head' }, tlInput, remove),
      accentPills({ accents, place }, { suffix: `-${n}`, describedBy: errorId }),
      h('div', { class: 'error', id: errorId, hidden: true }),
    );
    remove.addEventListener('click', () => {
      const next = row.nextElementSibling ?? row.previousElementSibling;
      row.remove();
      refresh();
      next?.querySelector('input').focus();
    });
    // Enter in Tâi-lô never submits the form
    tlInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !imeKey(event)) event.preventDefault();
    });
    return row;
  };
  addButton.addEventListener('click', () => {
    const row = newRow();
    list.append(row);
    refresh();
    row.querySelector('input').focus();
  });
  for (const reading of initial.length > 0 ? initial : [{}]) list.append(newRow(reading));
  refresh();
  const rows = () => [...list.children];
  const values = (form) => {
    const data = new FormData(form);
    return rows().map(({ dataset: { reading: n } }) => ({ tl: data.get(`tl-${n}`) ?? '', accents: data.getAll(`accents-${n}`), place: data.get(`place-${n}`) ?? '' }));
  };
  return { element: h('div', {}, list, addButton), rows, values };
}

// 這个講法: 聽人講過 / 家己創 ê as two pills, at most one ticked (ticking one unticks the other, a
// second click unticks it): none ticked is "not said" (lib/entry.js PROVENANCES).
export function provenanceGroup(value = '') {
  const pills = h('div', { class: 'pills' }, PROVENANCES.filter(Boolean).map((p) => pill('provenance', p, t(`provenance.${p}`), { checked: p === value })));
  pills.addEventListener('change', (event) => {
    if (!event.target.checked) return;
    for (const box of pills.querySelectorAll('input')) if (box !== event.target) box.checked = false;
  });
  return choiceGroup('provenance', t('field.provenance'), pills);
}

// The label of a group's ›: its children, naming those picked (they sit in a shut panel, out of a
// screen reader's reach).
const childrenLabel = (name, picked = []) =>
  t(picked.length > 0 ? 'form.tagChildrenPicked' : 'form.tagChildren', { tag: tagLabel(name), picked: listJoin(picked) });

// 標籤: the site's groups as pills, several may be picked, and a ＋ pill after the last one; an
// added tag becomes one more pill before ＋, already ticked, read and unticked like the others. A
// group with children has a › beside its pill that opens their pills in a panel floating under that
// row, over the page, so nothing below moves. Every child's checkbox is there from the start (a
// restored draft or a typed name ticks it while the panel is shut); ticking a child unticks its
// group, as the narrowest tag is the one stored (a draft holding both comes back with the child),
// and a group with a child picked shows it with its border.
export function tagGroup(draftTags = []) {
  const checked = withoutCoveredGroups(draftTags);
  // a tag typed again ticks its pill instead of adding a second one
  const addTag = (name) => {
    if (name === '') return;
    const existing = [...pills.querySelectorAll('input[type="checkbox"]')].find((box) => box.value === name);
    if (existing) {
      existing.checked = true;
      existing.dispatchEvent(new Event('change', { bubbles: true }));
    } else slot.before(pill('tags', name, name, { checked: true }));
  };
  // Enter adds the tag and stays ready for the next one
  const slot = addPill(t('form.ownTag'), { maxlength: TAG_LIMIT }, addTag);
  // a restored draft's own tags come back as ticked pills after the site's
  const own = checked.filter((name) => !TAG_BY_NAME.has(name)).map((name) => pill('tags', name, name, { checked: true }));
  const tagPill = (tag) => pill('tags', tag.name, tagLabel(tag.name), { checked: checked.includes(tag.name) });
  const families = [];
  let open = null;
  let listening = null;
  const inOpen = (node) => open.panel.contains(node) || open.more.contains(node);
  // opens one family's panel (null: none), shutting any other. While one is open, a press or focus
  // outside it and its › shuts it, and so does a resize, which may re-wrap the row it sits under.
  const show = (family) => {
    for (const each of families) {
      const on = each === family;
      each.more.setAttribute('aria-expanded', String(on));
      each.panel.hidden = !on;
      // the panel spans the pills block just under its group's row
      if (on) each.panel.style.top = `${each.wrapper.offsetTop + each.wrapper.offsetHeight + 8}px`;
    }
    open = family;
    listening?.abort();
    listening = null;
    if (!family) return;
    listening = new AbortController();
    const { signal } = listening;
    document.addEventListener('pointerdown', (event) => !inOpen(event.target) && show(null), { signal });
    pills.addEventListener('focusout', (event) => !inOpen(event.relatedTarget) && show(null), { signal });
    window.addEventListener('resize', () => show(null), { signal });
  };
  const groupPills = TAGS.flatMap((tag) => {
    if (tag.children.length === 0) return tagPill(tag);
    const panel = h('div', { class: 'tag-panel pills', id: `tag-panel-${tag.name}`, role: 'group', 'aria-label': childrenLabel(tag.name), hidden: true }, tag.children.map(tagPill));
    const more = h('button', { class: 'pill-more', type: 'button', 'aria-expanded': 'false', 'aria-controls': panel.id }, icon('more'));
    const groupPill = tagPill(tag);
    const wrapper = h('span', { class: 'tag-family' }, groupPill, more);
    const family = { name: tag.name, wrapper, more, panel, groupBox: groupPill.querySelector('input') };
    more.addEventListener('click', () => show(open === family ? null : family));
    families.push(family);
    return [wrapper, panel];
  });
  const pills = h('div', { class: 'pills tag-pills' }, groupPills, own, slot);
  const markPicked = () => {
    for (const { name, wrapper, more, panel } of families) {
      const picked = [...panel.querySelectorAll('input:checked')].map((box) => tagLabel(box.value));
      wrapper.classList.toggle('has-picked', picked.length > 0);
      more.setAttribute('aria-label', childrenLabel(name, picked));
      more.title = childrenLabel(name, picked);
    }
  };
  // ticking a child unticks its group: the narrowest tag is the one stored
  pills.addEventListener('change', (event) => {
    const family = families.find(({ panel }) => panel.contains(event.target));
    if (family && event.target.checked) family.groupBox.checked = false;
    markPicked();
  });
  // Escape inside the open panel or on its › shuts it, back on the ›
  pills.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || imeKey(event) || !open || !inOpen(event.target)) return;
    const { more } = open;
    show(null);
    more.focus();
  });
  markPicked();
  return choiceGroup('tags', t('field.tags'), pills);
}

let nextWordId = 0;

export const wordValues = (row) => ({
  hanji: row.querySelector('[name="hanji"]').value,
  tl: row.querySelector('[name="tl"]').value,
});

// One row of a pair list (a word, or an example sentence): Hanji/Japanese and Tâi-lô inputs, the
// row's button and its error line. The button removes the row, or on the slot row (see pairList)
// shows ＋ and moves the caret into it. The column names are the inputs' placeholders.
function wordRow(list) {
  const n = nextWordId++;
  const button = h('button', { class: 'icon-button', type: 'button' }, icon('close', 'icon icon-remove'), icon('plus', 'icon icon-add'));
  const hanji = h('input', { type: 'text', name: 'hanji', 'aria-label': t('field.hanji'), placeholder: t('field.hanji'), 'aria-describedby': `e-word-${n}` });
  const row = h(
    'div',
    { class: 'word' },
    h(
      'div',
      { class: 'word-fields' },
      hanji,
      h('input', { type: 'text', name: 'tl', class: 'romanized', spellcheck: 'false', autocapitalize: 'off', 'aria-label': t('field.tl'), placeholder: t('field.tl'), 'aria-describedby': `e-word-${n}` }),
      button,
    ),
    h('div', { class: 'error', id: `e-word-${n}`, hidden: true }),
  );
  button.addEventListener('click', () => {
    if (row.classList.contains('word-slot')) {
      hanji.focus();
      return;
    }
    row.remove();
    list.dispatchEvent(new Event('words-changed'));
  });
  return row;
}

export const isBlankRow = (row) => isBlankWord(wordValues(row));

// The row the next pasted line goes into: the empty row below `row`, else a new row inserted there.
// At the limit (`max`) the empty slot row at the end gives up its place; past it, null.
function nextPasteRow(list, row, max, newRow) {
  const next = row.nextElementSibling;
  if (next && isBlankRow(next)) return next;
  const spare = list.lastElementChild;
  if (list.children.length >= max && spare !== row && isBlankRow(spare)) spare.remove();
  if (list.children.length >= max) return null;
  const inserted = newRow();
  row.after(inserted);
  return inserted;
}

// Pasted lines fill one row each: the first the row pasted into, the rest the empty row below or a
// new row inserted there, so words already typed further down stay. Tab-separated cells (a
// spreadsheet's copy) fill the Hanji and Tâi-lô columns from the column pasted into. Returns how
// many lines did not fit under `max`.
function pasteWords(list, input, text, max, newRow) {
  const names = ['hanji', 'tl'];
  const firstColumn = names.indexOf(input.name);
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.split('\t').slice(0, names.length - firstColumn).map((cell) => cell.trim()))
    .filter((cells) => cells.some((cell) => cell !== ''));
  let row = input.closest('.word');
  let placed = 0;
  for (const cells of lines) {
    if (placed > 0) row = nextPasteRow(list, row, max, newRow);
    if (!row) break;
    cells.forEach((cell, i) => {
      row.querySelector(`[name="${names[firstColumn + i]}"]`).value = cell;
    });
    placed += 1;
  }
  list.dispatchEvent(new Event('words-changed'));
  return lines.length - placed;
}

// The form's two pair lists: the words, in their own box, and the example sentences.
// `add` / `remove` are string keys (site/strings.js), worded when a row's button is drawn
export const WORD_LIST = { max: MAX_WORDS, add: 'form.addWord', remove: 'form.removeWord' };
export const EXAMPLE_LIST = { max: MAX_EXAMPLES, add: 'form.addExample', remove: 'form.removeExample' };

// Rows grow on their own: below the filled rows there is always one empty slot row, drawn
// faint with a ＋, and typing into it adds the next one (up to `kind.max`). The first row is a
// plain row even while empty, so a fresh list shows the first row and the slot below it.
// Enter moves on (Hanji → Tâi-lô → next row) instead of submitting the form. `onDropped(count)`
// hears about pasted lines past the limit; `initial` fills the first rows (a restored draft).
// Returns the list element; the caller places it.
export function pairList(kind, { onDropped, initial = [] }) {
  const list = h('div', { class: 'words' });
  const newRow = () => wordRow(list);
  const refresh = () => {
    // clearing the second-to-last row leaves two empty rows at the end; keep one
    while (list.children.length > 2) {
      const last = list.lastElementChild;
      if (!isBlankRow(last) || !isBlankRow(last.previousElementSibling) || last.contains(document.activeElement)) break;
      last.remove();
    }
    // a first row and the faint next one, or the single row of a one-row list (the 修改 form)
    while (list.children.length < Math.min(2, kind.max)) list.append(newRow());
    if (!isBlankRow(list.lastElementChild) && list.children.length < kind.max) list.append(newRow());
    for (const row of list.children) {
      const blank = isBlankRow(row);
      const slot = blank && row === list.lastElementChild && row !== list.firstElementChild;
      row.classList.toggle('word-slot', slot);
      const button = row.querySelector('.icon-button');
      button.setAttribute('aria-label', t(slot ? kind.add : kind.remove));
      button.title = t(slot ? kind.add : 'form.remove');
      // an empty first row has nothing to remove, nor has a one-row list
      button.hidden = (blank && row === list.firstElementChild) || kind.max === 1;
    }
  };
  for (const word of initial) {
    const row = newRow();
    row.querySelector('[name="hanji"]').value = word.hanji;
    row.querySelector('[name="tl"]').value = word.tl;
    list.append(row);
  }
  list.addEventListener('input', refresh);
  list.addEventListener('words-changed', refresh);
  list.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || imeKey(event) || event.target.tagName !== 'INPUT') return;
    event.preventDefault();
    const row = event.target.closest('.word');
    const next = event.target.name === 'hanji' ? row.querySelector('[name="tl"]') : row.nextElementSibling?.querySelector('[name="hanji"]');
    next?.focus();
  });
  list.addEventListener('paste', (event) => {
    const text = event.clipboardData?.getData('text/plain') ?? '';
    if (event.target.tagName !== 'INPUT' || !/[\n\t]/.test(text.trim())) return;
    event.preventDefault();
    const dropped = pasteWords(list, event.target, text, kind.max, newRow);
    if (dropped > 0) onDropped(dropped);
  });
  refresh();
  return list;
}

// The filled rows of a pair list, as { hanji, tl }.
const filledPairs = (list) => [...list.children].map(wordValues).filter((pair) => !isBlankWord(pair));

export function readShared(form, exampleList) {
  const data = new FormData(form);
  return {
    accents: data.getAll('accents'),
    tags: data.getAll('tags'),
    place: data.get('place') ?? '',
    examples: filledPairs(exampleList),
    provenance: data.get('provenance') ?? '',
  };
}

// Hides every error line inside `scope` and drops the aria-invalid marks, its own included.
export function clearErrors(scope) {
  for (const el of scope.querySelectorAll('.error:not([hidden])')) {
    el.hidden = true;
    el.textContent = '';
  }
  for (const el of scope.querySelectorAll('[aria-invalid]')) el.removeAttribute('aria-invalid');
  scope.removeAttribute('aria-invalid');
}

// Errors with a `row` go to that word's line, with an `example` to that filled example row's line
// (several joined); the rest to their field's slot.
export function showErrors(form, rowElements, exampleRows, errors) {
  clearErrors(form);
  for (const { field: name, row, example, text } of errors) {
    if (row === undefined && example === undefined) {
      const el = form.querySelector(`#e-${name}`);
      el.textContent = text;
      el.hidden = false;
      form.querySelector(`#f-${name}`)?.setAttribute('aria-invalid', 'true');
    } else {
      const rowEl = example === undefined ? rowElements[row] : exampleRows[example];
      const el = rowEl.querySelector('.error');
      el.textContent = el.textContent ? `${el.textContent}；${text}` : text;
      el.hidden = false;
      // a reading's inputs are named per row (tl-3); a field with no text input there (a reading's
      // accents) marks nothing
      rowEl.querySelector(`input[type="text"][name="${name}"], input[type="text"][name^="${name}-"]`)?.setAttribute('aria-invalid', 'true');
    }
  }
}

// The form's words and fields, kept in sessionStorage across the GitHub sign-in round trip, one key
// per page (`hash`): 新詞, 腔口差, 加一个讀音 and 阮遮嘛按呢講 never take each other's.
const draftKey = (hash) => `submit-draft:${hash}`;

// `draft` in the shape takeDraft reads: words [{ hanji, tl }, and on the 腔口差 form accents, place],
// plus the form's other fields.
export const storeDraft = (hash, draft) => sessionStorage.setItem(draftKey(hash), JSON.stringify(draft));

export function saveDraft(form, wordList, exampleList, hash) {
  storeDraft(hash, { words: filledPairs(wordList), ...readShared(form, exampleList), ...equivalentFields(form), etymology: etymologyFields(form) });
}

// The 新詞 and 修改 forms' 對應華語、英語、日語 group (roadmap § Equivalents from the form): one field per
// language, several values split on 、 (lib/equivalents.js splitEquivalents); `draft` refills it. On the
// 修改 form `officialZh` lists the card's official 華語, which no one changes here.
export function equivalentGroup(draft, { officialZh = [] } = {}) {
  const fields = EQUIVALENT_LANGS.map((lang) => {
    const input = textInput(lang);
    if (typeof draft?.[lang] === 'string') input.value = draft[lang];
    const hint = lang === 'zh' && officialZh.length > 0 ? t('edit.officialZh', { list: officialZh.join('、') }) : null;
    return field(lang, t(`field.${lang}`), input, { hint });
  });
  return h('fieldset', { class: 'field' }, h('legend', {}, t('field.equivalents')), h('p', { class: 'field-hint' }, t('form.equivalentsHint')), fields);
}

// The equivalent fields as typed, { zh, en, ja }; a form without them gives {}.
export const equivalentFields = (form) =>
  Object.fromEntries(EQUIVALENT_LANGS.filter((lang) => form.elements[lang]).map((lang) => [lang, form.elements[lang].value]));

// Where the word was borrowed from (roadmap § Etymology): the language, picked from a list, and the
// original word; `draft` ({ lang, word }) refills them. On the 新詞 form both may stay blank.
export function etymologyGroup(draft, { hint = null } = {}) {
  const lang = h('select', { id: 'f-originLang', name: 'originLang', 'aria-describedby': 'e-originLang' }, h('option', { value: '' }, t('form.pickLang')), ETYMOLOGY_LANGS.map((code) => h('option', { value: code }, t(`lang.${code}`))));
  const word = textInput('originWord');
  if (ETYMOLOGY_LANGS.includes(draft?.lang)) lang.value = draft.lang;
  if (typeof draft?.word === 'string') word.value = draft.word;
  return h(
    'fieldset',
    { class: 'field' },
    h('legend', {}, t('field.etymology')),
    h('p', { class: 'field-hint' }, hint ?? t('form.etymologyHint')),
    field('originLang', t('field.originLang'), lang),
    field('originWord', t('field.originWord'), word),
  );
}

// The origin as typed, { lang, word }; undefined on a form without it.
export const etymologyFields = (form) =>
  form.elements.originLang ? { lang: form.elements.originLang.value, word: form.elements.originWord.value } : undefined;

// The draft saved on page `hash`, once (it is removed as it is read); null when there is none or it
// is unreadable.
export function takeDraft(hash) {
  const text = sessionStorage.getItem(draftKey(hash));
  sessionStorage.removeItem(draftKey(hash));
  try {
    const draft = JSON.parse(text);
    const strings = (list) => Array.isArray(list) && list.every((v) => typeof v === 'string');
    const pairs = (list) => Array.isArray(list) && list.every((p) => typeof p?.hanji === 'string' && typeof p?.tl === 'string');
    // a 腔口差 reading's own accents and place, when it has them
    const ownAccents = (list) => list.every((w) => (w.accents === undefined || strings(w.accents)) && (w.place === undefined || typeof w.place === 'string'));
    // the 腔口差 form's draft has no examples, accents or tags of its own
    const optional = (value, check) => value === undefined || check(value);
    if (!draft || !pairs(draft.words) || !ownAccents(draft.words) || !optional(draft.examples, pairs) || !optional(draft.accents, strings) || !optional(draft.tags, strings)) return null;
    return draft;
  } catch {
    return null;
  }
}
