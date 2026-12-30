import { h } from './dom.js';
import { accentList, listJoin, t, tagLabel } from './strings.js';
import { contributorLinks } from './word-parts.js';

// A word page's 編輯記錄 (roadmap § Edit history), under its card and closed until opened: the edits made
// with the 修改 form, newest first, from the card's file (scripts/edits.js).

// fields holding one value, shown as old → new; the others are lists, whose items come and go
const SINGLE = new Set(['hanji', 'tl', 'provenance']);
const textOf = {
  accents: accentList,
  tags: (tags) => listJoin(tags.map(tagLabel)),
  examples: (examples) => examples.join(' / '),
  provenance: ([value]) => t(`provenance.${value}`),
};

function changeLine([field, removed, added]) {
  const label = t(`field.${field}`);
  if (removed.length + added.length === 0) return h('li', {}, t('history.changed', { field: label }));
  const text = textOf[field] ?? listJoin;
  const isReplaced = SINGLE.has(field) && removed.length > 0 && added.length > 0;
  return h(
    'li',
    {},
    t('issue.withField', { field: label, message: '' }),
    // the sign stays outside the struck text, whose line would hide it
    removed.length > 0 ? [isReplaced ? null : '－', h('del', {}, text(removed))] : null,
    removed.length > 0 && added.length > 0 ? (isReplaced ? ' → ' : ' ') : null,
    added.length > 0 ? [isReplaced ? null : '＋', h('ins', {}, text(added))] : null,
  );
}

// `edits`: [{ date, login, word: [hanji, tl], changes, reason? }] (site/data.js unpackCard); `isNamed`
// says which reading each edit is of, on a card with several. No edits: null.
export function historySection(edits, { isNamed = false } = {}) {
  if (edits.length === 0) return null;
  return h(
    'details',
    { class: 'history' },
    h('summary', {}, t('history.title', { count: edits.length })),
    h(
      'ol',
      {},
      edits.map(({ date, login, word, changes, reason }) =>
        h(
          'li',
          { class: 'history-edit' },
          h('p', { class: 'history-meta' }, h('time', { datetime: date }, date), ' · ', ...contributorLinks([login]), isNamed ? ` · ${word.filter(Boolean).join(' ')}` : null),
          changes.length > 0 ? h('ul', {}, changes.map(changeLine)) : null,
          reason ? h('p', { class: 'history-reason' }, reason) : null,
        ),
      ),
    ),
  );
}
