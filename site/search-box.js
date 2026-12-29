import { loadReference, loadRows } from './data.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { EQUIVALENT_LANGS } from '../lib/equivalents.js';
import { findExisting, headwordGroups, headwordOf, refRoute, searchEquivalents, searchRows, searchTags, tagRoute, wordRoute } from './logic.js';
import { tagReading } from './tags.js';
import { t, tagLabel, tParts } from './strings.js';
import { readings, tlSpan } from './word-parts.js';

// The popover of words already collected (the 揣詞 search box and the form's word rows) and the
// 揣詞 page's search box with its keyboard-driven menu.

// The search box lists up to 200 matches (a word row of the form, submit-page.js, only the closest
// few).
const SEARCH_LIMIT = 200;
// Tags above the words take a few rows at most, so a short query still shows words (roadmap §
// Two-level tags: some 145 site tags).
const TAG_RESULTS = 5;
// The 華語 / English / 日本語 groups under the words (roadmap § Search by Mandarin) and the reference
// dictionaries' under them (§ Reference dictionaries) stay short, so the popover never holds more
// than SEARCH_LIMIT plus these rows (EQUIVALENT_RESULTS once per language).
const EQUIVALENT_RESULTS = 50;
const REFERENCE_RESULTS = 50;

// One result row: Hanji, Tâi-lô and the readings, linked to `href` when given (the search box:
// the word's cards; the 腔口差 form's 詞目: its 加一个讀音 page); under a word row of the form it is
// not linked, since leaving would drop what was typed.
// `gloss`: the equivalents (華語 / English / 日本語) a result matched, after the readings.
function resultItem(row, { exact = false, href = null, gloss = null } = {}) {
  const head = h('span', { class: 'result-head' }, h('span', { class: 'result-hanji' }, row.hanji), tlSpan(row), readings(row), gloss ? h('span', { class: 'result-gloss' }, gloss) : null);
  return h('li', { class: exact ? 'exact' : null }, href ? h('a', { class: 'result-link', href }, head) : head);
}

// One tag row of the search box: #label and the tag's Tâi-lô (site tags only), linked to its cards.
function tagItem(name) {
  const reading = tagReading(name);
  const head = h('span', { class: 'result-head' }, h('span', { class: 'result-hanji tag' }, tagLabel(name)), reading ? h('span', { class: 'result-tl tl' }, reading) : null);
  return h('li', {}, h('a', { class: 'result-link', href: tagRoute(name) }, head));
}

// Popover of words already collected, under whatever field `locate` picks inside `root`:
// locate(element) → { anchor, values() → { hanji, tl } } or null. It floats over the page, so
// opening it never moves anything below, and it stays closed while nothing matches. Loads every
// word on first use; the search box (`isSearch`) also lists matching tags above them (after a word
// typed in full), the cards matching it by 華語, English or 日本語 below them, and, once the main words
// are in, loads the reference dictionaries and lists their matches last;
// `href(row, rows)` links each word row (resultItem). A failed load is retried on the next keystroke.
// `onRender` runs after every update (rows replaced, opened or closed); the panel and its list are
// returned for the search box's keyboard control. `onRender({ kept })`: kept is true when the
// reference group was only appended, so a row picked with the arrow keys stays picked.
export function matchesPopover(root, locate, limit, { isSearch = false, href = null, onRender = () => {} } = {}) {
  const results = h('ul', { class: 'results' });
  const panel = h('section', { class: 'matches', hidden: true, 'aria-label': t(isSearch ? 'search.results' : 'search.existing') }, results);

  let rows = null;
  let reference = null;
  // the reference load under way, or null (one per popover, however many keystrokes wait for the
  // main words)
  let referenceLoad = null;
  let active = null;
  const values = () => (active ? active.values() : { hanji: '', tl: '' });
  // the reference group's rows for what is typed (the search box sends one query, in hanji)
  const referenceGroup = () => {
    const found = reference ? searchRows(reference, values().hanji, REFERENCE_RESULTS) : [];
    return found.map((row) => resultItem(row, { href: refRoute(row.hanji, row.tl) }));
  };
  // the rows matching what is typed by 華語, then English, then 日本語 (no heading: the values a row
  // shows after its reading say why it is there; maintainer 2026-12-03): cards no row above lists,
  // each line the card's leading reading (logic.js headwordGroups) and the values it matched
  const equivalentGroups = (found) => {
    const listed = new Set(found.map(({ row }) => headwordOf(row)));
    const item = ({ row, values: matched }) => {
      const [lead] = headwordGroups([row], rows)[0];
      return resultItem(lead, { href: href?.(lead, rows), gloss: matched.join('、') });
    };
    return EQUIVALENT_LANGS.flatMap((lang) => {
      const matches = searchEquivalents(rows, values().hanji, { lang, limit: EQUIVALENT_RESULTS, skip: listed });
      // a card listed in one language is skipped in the next
      for (const { row } of matches) listed.add(headwordOf(row));
      return matches.map(item);
    });
  };
  const update = () => {
    if (active && !root.contains(active.anchor)) active = null;
    const { hanji, tl } = values();
    const found = rows ? findExisting(rows, hanji, tl, limit) : [];
    const foundTags = isSearch ? searchTags(rows ?? [], hanji, TAG_RESULTS) : [];
    const equivalents = isSearch && rows ? equivalentGroups(found) : [];
    const group = referenceGroup();
    panel.hidden = found.length === 0 && foundTags.length === 0 && equivalents.length === 0 && group.length === 0;
    if (!panel.hidden) {
      if (panel.parentElement !== active.anchor) active.anchor.append(panel);
      // a word typed in full comes before the tags, so Enter (row 0) opens it: 魚 the word, not the
      // tag 魚類 its name starts
      const item = ({ row, exact }) => resultItem(row, { exact, href: href?.(row, rows) });
      results.replaceChildren(
        ...found.filter(({ exact }) => exact).map(item),
        ...foundTags.map(tagItem),
        ...found.filter(({ exact }) => !exact).map(item),
        ...equivalents,
        ...group,
      );
    }
    onRender({ kept: false });
  };
  // the reference group arriving: added under the rows already shown, which stay as they are
  const showReference = (loaded) => {
    reference = loaded;
    if (panel.hidden) return update();
    const group = referenceGroup();
    if (group.length === 0) return;
    results.append(...group);
    onRender({ kept: true });
  };
  // the search box's reference words, after the main ones so their first results are never
  // slowed by it; a failure is retried on the next keystroke
  const loadReferenceOnce = () => {
    if (!isSearch || reference || referenceLoad) return;
    referenceLoad = loadReference().then(showReference, () => {
      referenceLoad = null;
    });
  };
  // once loaded, the popover updates; a failure is retried on the next keystroke
  const load = () => {
    if (rows) return loadReferenceOnce();
    loadRows()
      .then((loaded) => {
        rows = loaded;
        update();
        loadReferenceOnce();
      })
      .catch(() => {});
  };
  root.addEventListener('input', (event) => {
    active = locate(event.target);
    update();
    load();
  });
  const close = () => {
    active = null;
    update();
  };
  root.addEventListener('focusin', (event) => {
    const next = locate(event.target);
    // the search box starts loading the words (then the reference dictionaries') as soon as it is
    // entered, not at the first keystroke
    if (isSearch && next) load();
    if (next?.anchor === active?.anchor) return;
    active = next;
    update();
  });
  root.addEventListener('focusout', (event) => {
    if (active && !active.anchor.contains(event.relatedTarget)) close();
  });
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !event.isComposing) close();
  });
  // keep focus in the input while clicking inside the popover (a row's link still follows)
  panel.addEventListener('pointerdown', (event) => event.preventDefault());
  root.addEventListener('words-changed', update);
  return { panel, results };
}

// Keyboard control for the search box's menu, after kautian-mirror's combobox: ↓ / ↑ pick the
// next / previous row and wrap around, Enter opens the picked row's word (the first row's when none
// is picked), Escape closes it (matchesPopover); the mouse picks the row it moves over. Keys pressed
// while an input method is composing stay with the input method. The input keeps focus; the picked
// row is announced through aria-activedescendant. Returns `render({ kept })`, to run after every update (kept: rows were only
// appended, so the picked row stays picked).
function menuKeys(input, panel, results) {
  results.id = 'search-results';
  results.setAttribute('role', 'listbox');
  results.setAttribute('aria-label', t('search.results'));
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', results.id);
  input.setAttribute('aria-expanded', 'false');
  let picked = -1;
  const options = () => [...results.children];
  const pick = (index, { scroll = false } = {}) => {
    const list = options();
    list[picked]?.classList.remove('active');
    list[picked]?.setAttribute('aria-selected', 'false');
    picked = index;
    const option = list[picked];
    if (!option) return input.removeAttribute('aria-activedescendant');
    option.classList.add('active');
    option.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', option.id);
    if (scroll) option.scrollIntoView({ block: 'nearest' });
  };
  input.addEventListener('keydown', (event) => {
    // keyCode 229: a key some browsers send to an input method without setting isComposing
    if (event.isComposing || event.keyCode === 229 || panel.hidden) return;
    const count = options().length;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      pick(picked < 0 ? (step > 0 ? 0 : count - 1) : (picked + step + count) % count, { scroll: true });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      (options()[picked] ?? options()[0])?.querySelector('a')?.click();
    }
  });
  results.addEventListener('mousemove', (event) => {
    const index = options().indexOf(event.target.closest('li'));
    if (index >= 0 && index !== picked) pick(index);
  });
  return ({ kept }) => {
    if (!kept) {
      picked = -1;
      input.removeAttribute('aria-activedescendant');
    }
    input.setAttribute('aria-expanded', String(!panel.hidden));
    options().forEach((option, index) => {
      option.id = `search-option-${index}`;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', String(kept && index === picked));
    });
  };
}

// The search box of the homepage and the 揣詞 page; results open in the same popover as the form's word rows.
export function searchBox() {
  // the blank placeholder only drives :placeholder-shown, which hides the 揤 / 揣詞 hint once
  // something is typed (a placeholder cannot draw the key's box)
  const input = h('input', { type: 'search', 'aria-label': t('search.title'), placeholder: ' ', 'aria-keyshortcuts': '/', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off' });
  const hint = h('span', { class: 'search-hint', 'aria-hidden': 'true' }, tParts('search.hint', { key: h('kbd', {}, '/') }));
  const box = h('div', { class: 'search', role: 'search' }, h('div', { class: 'search-field' }, icon('search'), input, hint));
  let render = () => {};
  const { panel, results } = matchesPopover(box, () => ({ anchor: box, values: () => ({ hanji: input.value, tl: '' }) }), SEARCH_LIMIT, {
    isSearch: true,
    href: (row, rows) => wordRoute(headwordGroups([row], rows)[0]),
    onRender: (change) => render(change),
  });
  render = menuKeys(input, panel, results);
  return box;
}
