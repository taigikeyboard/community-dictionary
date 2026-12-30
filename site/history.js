import { h } from './dom.js';
import { accentList, etymologyText, listJoin, t, tagLabel } from './strings.js';
import { contributorLinks } from './word-parts.js';

// A word page's 編輯記錄 (roadmap § Edit history), under its card and closed until opened: a
// tree like git's log, newest first: a dot on the trunk for each change to the card, a branch off
// it for each field changed, a ring where an entry came in.

// fields holding one value, shown as old → new; the others are lists, whose items come and go
const SINGLE = new Set(['hanji', 'tl', 'provenance']);
const textOf = {
  accents: accentList,
  tags: (tags) => listJoin(tags.map(tagLabel)),
  examples: (examples) => examples.join(' / '),
  // 「ja 切手」 (scripts/edits.js readCardEdits): the language's code, then the word, which may be empty
  etymology: (origins) => etymologyText(origins.map((text) => [text.split(' ', 1)[0], text.slice(text.indexOf(' ') + 1)])),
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

// Who: a form edit's editor, the maintainer (`login` null), or whom an entry coming in credits
// (`names`, none for an author who left no name).
function byWhom({ login, names }) {
  if (names) return names.length > 0 ? contributorLinks(names) : [];
  return login === null ? [t('history.maintainer')] : contributorLinks([login]);
}

// `edits`: [{ date, login, word: [hanji, tl], changes }] and the entries coming in,
// { date, names, word, changes: [] } (scripts/edits.js cardEdits); `isNamed` says which reading each is
// of, on a card with several (a change to the card's equivalents or origins alone has an empty `word`). The count is of changes alone. No edits: null.
export function historySection(edits, { isNamed = false } = {}) {
  if (edits.length === 0) return null;
  return h(
    'details',
    { class: 'history' },
    h('summary', {}, t('history.title', { count: edits.filter(({ names }) => !names).length })),
    h(
      'ol',
      {},
      edits.map((edit) => {
        const { date, names, word, changes } = edit;
        const who = byWhom(edit);
        return h(
          'li',
          { class: names ? 'history-edit history-added' : 'history-edit' },
          h('p', { class: 'history-meta' }, h('time', { datetime: date }, date), who.length > 0 ? ' · ' : null, ...who, isNamed && word.length > 0 ? ` · ${word.filter(Boolean).join(' ')}` : null),
          h('ul', {}, names ? h('li', {}, t('history.added')) : changes.map(changeLine)),
        );
      }),
    ),
  );
}
