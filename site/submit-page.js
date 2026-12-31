import { correctExamples, prepareExampleChange } from '../lib/corrections.js';
import { EDIT_REASON_LIMIT, MAX_EXAMPLES, MAX_WORDS, prepareEditReason } from '../lib/entry.js';
import { readingKey } from '../lib/official.js';
import { EQUIVALENT_LANGS, equivalentChanges, prepareEquivalents, splitEquivalents } from '../lib/equivalents.js';
import { prepareEtymology } from '../lib/etymologies.js';
import { currentUser, signIn, submitErrorText, submitWords, WorkerError } from './account.js';
import { REPO_URL } from './config.js';
import { loadRows } from './data.js';
import { h } from './dom.js';
import {
  accentGroup,
  clearErrors,
  equivalentFields,
  equivalentGroup,
  errorSlot,
  etymologyFields,
  etymologyGroup,
  EXAMPLE_LIST,
  field,
  imeKey,
  isBlankRow,
  pairList,
  pill,
  provenanceGroup,
  readShared,
  saveDraft,
  showErrors,
  tagGroup,
  takeDraft,
  textInput,
  WORD_LIST,
  wordValues,
} from './form.js';
import { attestRoute, checkBatch, duplicateStatus, headwordOf, joinTarget, officialEditRoute, officialKey, officialSources, readingsByHeadword, searchRows, wordLabel } from './logic.js';
import { backButton, hero, pageTitle, view } from './page.js';
import { matchesPopover } from './search-box.js';
import { describeIssues, listJoin, sentenceJoin, t, tParts } from './strings.js';

// The 提交 choice (腔口差 or 新詞, roadmap § Two submission forms), the 新詞 form and its variants:
// 修改 (one entry, anyone's) and 我遮嘛按呢講 (an attestation of a collected reading: accents and 這个講法
// only); its checks, sending it to the Worker, and the page after it is sent. The 腔口差
// form and 加一个讀音 are in accent-page.js.

// a word row of the form lists only the closest few words already collected
const WORD_ROW_LIMIT = 5;

// The tips above the form, numbered: one list item per tip, the first with a sign-up link, the last
// with the 大批提交 issue form (.github/ISSUE_TEMPLATE/batch.yml, imported with
// scripts/import-batch.js) and the CSV template.
export const submitTips = () => {
  const signUp = h('a', { href: 'https://github.com/signup', target: '_blank', rel: 'noopener' }, t('submit.signUp'));
  const issue = h('a', { href: `${REPO_URL}/issues/new?template=batch.yml`, target: '_blank', rel: 'noopener' }, t('submit.batchIssue'));
  const template = h('a', { href: 'batch-template.csv', download: '' }, t('submit.batchTemplate'));
  const tips = [tParts('submit.tipSignIn', { link: signUp }), t('submit.tipTl'), t('submit.tipHanji'), tParts('submit.tipBatch', { issue, template })];
  return h('section', { class: 'submit-tips', 'aria-label': t('submit.tips') }, h('ol', {}, tips.map((tip) => h('li', {}, tip))));
};

// An entry and its card's equivalents ({ lang: [value] }) as the form's draft shape, to fill the 修改 form.
const entryDraft = (entry, equivalents) => ({
  ...entry,
  words: [{ hanji: entry.hanji, tl: entry.tl }],
  ...Object.fromEntries(Object.entries(equivalents).map(([lang, values]) => [lang, values.join('、')])),
});

// 修改's 詞目 field, for the earliest attestation of a reading only (the row follows its headword,
// roadmap § Headwords), and never on an official reading's row (it follows the official headword): the headword's other readings, a search for a reading to join, and
// 家己一个詞目 (split) when there are other readings. `choice()` → { join } / { split: true } / {}.
function headwordField(rows, row) {
  let join = null;
  const others = readingsByHeadword(rows).get(headwordOf(row)).filter((r) => r !== row);
  const split = others.length > 0 ? h('div', { class: 'pills' }, pill('split', 'true', t('edit.split'))) : null;
  const splitBox = split?.querySelector('input');
  const chosenText = h('span');
  const clear = h('button', { class: 'text-button', type: 'button' }, t('edit.joinClear'));
  const chosen = h('p', { class: 'field-hint', hidden: true }, chosenText, ' ', clear);
  const results = h('ul', { class: 'join-results' });
  const query = h('input', { type: 'search', class: 'join-search', 'aria-label': t('edit.joinSearch'), placeholder: t('edit.joinSearch'), autocomplete: 'off' });
  // choosing a reading to join unticks 家己一个詞目; ticking it drops the chosen reading
  const choose = (target) => {
    join = target;
    results.replaceChildren();
    query.value = '';
    if (target && splitBox) splitBox.checked = false;
    chosenText.textContent = target ? t('edit.joinChosen', { word: wordLabel(target) }) : '';
    chosen.hidden = !target;
  };
  clear.addEventListener('click', () => choose(null));
  // Enter in the search picks nothing and never submits the form
  query.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !imeKey(event)) event.preventDefault();
  });
  query.addEventListener('input', () => {
    const found = searchRows(rows, query.value, 20).filter((r) => headwordOf(r) !== headwordOf(row)).slice(0, 5);
    results.replaceChildren(...found.map((r) => {
      const button = h('button', { class: 'text-button', type: 'button' }, wordLabel(r));
      button.addEventListener('click', () => choose(r));
      return h('li', {}, button);
    }));
  });
  splitBox?.addEventListener('change', () => splitBox.checked && choose(null));
  const element = h(
    'div',
    { class: 'field form-box' },
    h('span', { class: 'field-label' }, t('field.headword')),
    others.length > 0 ? h('p', { class: 'field-hint' }, t('edit.sameHeadword', { words: listJoin(others.map(wordLabel)) })) : null,
    query,
    results,
    chosen,
    split,
  );
  const choice = () => (join ? { join: joinTarget(join) } : splitBox?.checked ? { split: true } : {});
  return { element, choice };
}

// The form's send button: the signed-out label (「登入 GitHub 提交」) while signed out, 「提交」 once
// signed in (`edit`: 修改's label throughout); a hidden copy of the longer label, stacked in the same
// grid cell, holds the button at that width so it never changes size when the session loads or the
// contributor signs out. → { button, showLabel(user) }.
export function submitButton({ edit = false } = {}) {
  const signedOutLabel = edit ? t('edit.button') : t('submit.signedOut');
  const submitLabel = h('span');
  const showLabel = (user) => {
    submitLabel.textContent = edit ? t('edit.button') : user ? t('submit.button') : signedOutLabel;
  };
  const button = h(
    'button',
    { class: 'button button-steady', type: 'submit' },
    h('span', { class: 'button-sizer', 'aria-hidden': 'true' }, signedOutLabel),
    submitLabel,
  );
  showLabel(null);
  return { button, showLabel };
}

// #/submit: 腔口差 or 新詞, one link each with a line on what it is for.
export function renderSubmitChoice() {
  const title = t('submit.choose');
  document.title = pageTitle(title);
  const choice = (href, name, hint) => h('a', { class: 'submit-choice', href }, h('strong', {}, name), h('span', {}, hint));
  view.replaceChildren(
    backButton(),
    hero(title),
    h('nav', { class: 'submit-choices', 'aria-label': title }, choice('#/submit/accent', t('accent.title'), t('accent.hint')), choice('#/submit/word', t('submit.title'), t('submit.hint'))),
  );
}

// The line over 腔口 on the 修改 form of someone else's entry: 我遮嘛按呢講 adds one's own accent and
// leaves theirs alone. Null where that page has nothing to offer: a word still in review, or one the
// editor attests already.
function attestHint(edit) {
  const row = edit && !edit.isOwner ? edit.rows.find((r) => r.key === edit.key) : null;
  if (!row || row.attestations.some((a) => a.contributor_id === edit.user.id)) return null;
  return tParts('edit.accentHint', { link: h('a', { href: attestRoute(row.key) }, t('card.attest')) });
}

// On the 修改 form of an entry whose reading an official dictionary has too: the way to that one. On that of an
// official reading another word borrows: whose accents these are.
function officialHint(edit) {
  if (edit?.official?.isLent) return h('p', { class: 'field-hint' }, t('edit.lentHint'));
  const row = edit && !edit.official ? edit.rows.find((r) => r.key === edit.key) : null;
  if (!row?.official) return null;
  const link = h('a', { href: officialEditRoute(officialKey(row)) }, t('edit.officialLink'));
  return h('p', { class: 'field-hint' }, tParts('edit.officialHint', { sources: listJoin(officialSources(row).map((s) => s.name)), link }));
}

// What the form changed on an official card's examples: { added, removed }, by their texts.
function exampleChanges(shown, typed) {
  return { added: correctExamples(typed, { removed: shown, added: [] }), removed: correctExamples(shown, { removed: typed, added: [] }) };
}

// `edit`: { path, entry, key, isOwner, user, rows, reading, equivalents, officialZh } of the entry being
// edited: `equivalents` the community's on its card, { lang: [{ value, source }] }, `reading` the path naming that
// card, `officialZh` its official 華語; of an official reading (site/mine-page.js renderOfficialEdit), `official`
// { zh, communityZh, isReference, isLent }: which of the 華語 in the field its source gave, and which the community did, whether it is a reference dictionary's, and whether another word borrows it; `attest`: the row
// 我遮嘛按呢講 attests; neither: the 新詞 form.
export function renderSubmit({ edit = null, attest = null } = {}) {
  // the card's values the form can change: one an official source gives too stays on the page anyway
  const given = edit ? Object.fromEntries(EQUIVALENT_LANGS.map((lang) => [lang, edit.equivalents[lang].filter(({ value }) => lang !== 'zh' || !edit.officialZh.includes(value))])) : {};
  const shown = Object.fromEntries(Object.entries(given).map(([lang, lines]) => [lang, lines.map(({ value }) => value)]));
  const isOthers = ({ source }) => source !== edit.user.login;
  const draft = edit ? entryDraft(edit.entry, shown) : takeDraft(location.hash);
  // 我遮嘛按呢講 joins its reading's headword: its official reading, else its earliest attestation
  // (roadmap § Headwords)
  const joinPath = attest ? joinTarget(attest) : null;
  const notice = h('p', { class: 'form-notice', role: 'status', hidden: true });
  const say = (text) => {
    notice.textContent = text;
    notice.hidden = false;
  };
  const { button: submit, showLabel } = submitButton({ edit: Boolean(edit) });
  const session = currentUser();
  session.then(showLabel);

  // the 修改 form holds its one word
  const words = pairList(edit ? { ...WORD_LIST, max: 1 } : WORD_LIST, {
    onDropped: (dropped) => say(t('form.tooManyWords', { max: MAX_WORDS, dropped })),
    initial: draft?.words ?? [],
  });
  const headword = edit?.rows && !edit.official ? (() => {
    const row = edit.rows.find((r) => r.key === edit.key);
    return row && joinTarget(row) === edit.path ? headwordField(edit.rows, row) : null;
  })() : null;
  // 這个講法 is the contributor's own claim: their own entry, or a new one
  const provenance = !edit || edit.isOwner ? provenanceGroup(draft?.provenance) : null;
  // an edit of someone else's entry says why, for the maintainer who merges it (D11); one's own only
  // when it takes out someone else's equivalent
  const reasonInput = edit && (!edit.isOwner || Object.values(given).flat().some(isOthers)) ? textInput('reason', { multiline: true }) : null;
  if (reasonInput) {
    reasonInput.required = !edit.isOwner;
    reasonInput.maxLength = EDIT_REASON_LIMIT;
  }
  // an official card may have more examples than an entry takes; the limit is on those added
  const exampleMax = edit?.official ? edit.entry.examples.length + MAX_EXAMPLES : MAX_EXAMPLES;
  const examples = pairList({ ...EXAMPLE_LIST, max: exampleMax }, {
    onDropped: (dropped) => say(t('form.tooManyExamples', { max: exampleMax, dropped })),
    initial: draft?.examples ?? [],
  });
  matchesPopover(words, (el) => {
    const row = el.closest('.word');
    return row && { anchor: row.querySelector('.word-fields'), values: () => wordValues(row) };
  }, WORD_ROW_LIMIT);
  // the words share every field below them (one set of 例句 and 標籤), so the box says
  // that several words must be one meaning
  // 我遮嘛按呢講 names its reading and asks only where it is said and how it is known
  const form = h(
    'form',
    { class: 'form', novalidate: true },
    officialHint(edit),
    attest
      ? null
      : [
          h(
            'div',
            { class: 'field form-box' },
            h('span', { class: 'field-label' }, t('field.words')),
            // several words go together only on a new submission; the 修改 form holds one
            edit ? null : h('p', { class: 'field-hint' }, t('form.wordsHint')),
            words,
          ),
          headword?.element,
          equivalentGroup(draft, { officialZh: edit?.officialZh }),
          // a new word's card only: 加詞源 adds an origin to a card already there
          edit ? null : etymologyGroup(draft?.etymology),
          // 例句 in the same white box as 詞條 (styles.css .form-box)
          h('div', { class: 'field form-box' }, h('span', { class: 'field-label' }, t('field.examples')), examples, errorSlot('examples')),
        ],
    accentGroup(draft ?? {}, { hint: attestHint(edit) }),
    provenance,
    attest ? null : tagGroup(draft?.tags ?? []),
    reasonInput && field('reason', t('field.reason'), reasonInput, { hint: t(edit.isOwner ? 'edit.reasonOthersHint' : 'edit.reasonHint') }),
    h('div', { class: 'actions' }, submit, notice),
  );

  // Editing a row or a field clears its error line at once; the next 提交 checks everything again.
  const clearError = (event) => {
    const scope = event.target.closest('.word') ?? event.target.closest('.field');
    if (scope) clearErrors(scope);
  };
  form.addEventListener('input', clearError);
  form.addEventListener('change', clearError);

  let confirmedKeys = null;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    notice.hidden = true;
    const rowElements = [...words.children];
    let exampleRows = [...examples.children].filter((row) => !isBlankRow(row));
    const shared = readShared(form, examples);
    const exampleChange = edit?.official ? exampleChanges(edit.entry.examples, shared.examples) : null;
    const pairsTyped = attest ? [{ hanji: attest.hanji, tl: attest.tl }] : rowElements.map(wordValues);
    // an official reading is held to an entry's limits on what the edit adds, not on what it had
    const held = { ...shared };
    if (exampleChange) {
      exampleRows = exampleRows.filter((_, i) => exampleChange.added.includes(shared.examples[i]));
      held.examples = [];
      if (shared.tags.length <= edit.entry.tags.length) held.tags = shared.tags.filter((tag) => !edit.entry.tags.includes(tag));
    }
    const checked = await checkBatch(held, pairsTyped);
    const { entries } = checked;
    const typed = Object.fromEntries(Object.entries(equivalentFields(form)).map(([lang, text]) => [lang, splitEquivalents(text, shown[lang])]));
    // an edit is held to the limits on what it adds, not on what the card has
    const change = edit ? equivalentChanges(shown, typed) : null;
    const { equivalents, issues: equivalentIssues } = prepareEquivalents(edit ? change.added : typed);
    const takesOthers = edit && Object.entries(change.removed).some(([lang, values]) => given[lang].some((line) => isOthers(line) && values.includes(line.value)));
    const { etymology, issues: etymologyIssues } = prepareEtymology(etymologyFields(form));
    const { reason, issues: reasonIssues } = edit && (!edit.isOwner || takesOthers) ? prepareEditReason(reasonInput.value) : { issues: [] };
    const errors = [...checked.errors, ...describeIssues([...(exampleChange ? prepareExampleChange(exampleChange).issues : []), ...equivalentIssues, ...etymologyIssues, ...reasonIssues])];
    // 我遮嘛按呢講 has no word row to mark: an error on its locked reading goes to the notice line
    showErrors(form, rowElements, exampleRows, errors.filter((e) => !attest || e.row === undefined));
    if (attest && errors.some((e) => e.row !== undefined)) say(errors.filter((e) => e.row !== undefined).map((e) => e.text).join('；'));
    if (errors.length > 0) return;
    const signedIn = await session;

    // One's own earlier pair is refused; another contributor's does not block (D10), the
    // contributor confirms once for this set of words. An edit keeps the entry's contributor, so
    // their pairs are the ones that count.
    const ownerId = edit ? edit.entry.contributor_id : signedIn?.id;
    const already = [];
    const mine = [];
    try {
      const rows = await loadRows();
      for (const { entry, row } of entries) {
        const dup = await duplicateStatus(rows, entry.hanji, entry.tl, ownerId);
        // an official reading's own pair is no conflict, another official reading's is; a reference word may
        // take no word's on another card, or it would move that word off it
        if (edit?.official && dup.key === edit.key) continue;
        if (edit?.official && (dup.row?.official || (edit.official.isReference && dup.row && headwordOf(dup.row) !== readingKey(edit.path)))) {
          const text = dup.row.official
            ? t('form.official', { word: wordLabel(entry), source: listJoin(officialSources(dup.row).map((s) => s.name)) })
            : t('form.attested', { word: wordLabel(entry), people: listJoin(dup.row.attestations.map((a) => a.contributor)) });
          mine.push({ field: 'tl', row, text });
          continue;
        }
        // an edit that keeps its pair finds itself, which is no conflict
        if (dup.status === 'mine' && dup.key !== edit?.key) mine.push({ field: 'tl', row, text: t(ownerId === signedIn?.id ? 'form.mine' : 'form.contributorHas') });
        if (dup.status === 'attested') already.push(t('form.attested', { word: wordLabel(entry), people: listJoin(dup.contributors) }));
        if (dup.status === 'official') already.push(t('form.official', { word: wordLabel(entry), source: listJoin(officialSources(dup.row).map((s) => s.name)) }));
      }
    } catch {
      say(t('data.loadError'));
      return;
    }
    // 我遮嘛按呢講 has no word row to mark: the line says it
    if (mine.length > 0) return attest ? say(t('form.mine')) : showErrors(form, rowElements, exampleRows, mine);
    const keys = entries.map((e) => e.key).join(',');
    // attesting another contributor's reading is the point of 我遮嘛按呢講, not something to confirm
    if (already.length > 0 && !attest && confirmedKeys !== keys) {
      confirmedKeys = keys;
      say(t('form.attestedAdvice', { list: sentenceJoin(already) }));
      return;
    }
    // signing in leaves the page; the draft brings the 提交新詞 form back as it was (the 修改 form
    // reloads its entry)
    const goSignIn = () => {
      if (!edit) saveDraft(form, words, examples, location.hash);
      signIn(location.hash);
    };
    if (!signedIn) return goSignIn();

    const pairs = entries.map(({ entry }) => ({ hanji: entry.hanji, tl: entry.tl }));
    const body = edit?.official
      ? officialBody({ edit, shared, pair: pairs[0], exampleChange, change, reason })
      : edit
      ? { ...shared, ...pairs[0], path: edit.path, ...headword?.choice(), ...(Object.values(change).some((values) => Object.keys(values).length > 0) && { equivalents: change, reading: edit.reading }), ...(reason !== undefined && { reason }) }
      : { ...shared, words: pairs, ...(joinPath && { join: joinPath }), ...(Object.keys(equivalents).length > 0 && { equivalents }), ...(etymology && { etymology }) };
    await sendSubmission({ submit, say, body, entries, goSignIn });
  });

  const title = t(edit ? 'edit.title' : attest ? 'card.attest' : 'submit.title');
  // 我遮嘛按呢講 names its reading under the title
  const lead = attest ? wordLabel(attest) : null;
  document.title = pageTitle(title);
  view.replaceChildren(...[backButton(), hero(title, lead), edit || attest ? null : submitTips(), form].filter(Boolean));
}

// The body of an official reading's edit: its 華語 taken out go apart by who gave them, the source
// (`removedZh`) or the community (a value may be both).
function officialBody({ edit, shared, pair, exampleChange, change, reason }) {
  const { provenance, ...fields } = shared;
  const { zh = [], ...removed } = change.removed;
  const communityZh = zh.filter((value) => edit.official.communityZh.includes(value));
  return {
    ...fields,
    ...pair,
    path: edit.path,
    examples: exampleChange,
    equivalents: { added: change.added, removed: { ...removed, ...(communityZh.length > 0 && { zh: communityZh }) } },
    removedZh: zh.filter((value) => edit.official.zh.includes(value)),
    reason,
  };
}

// Sends a checked form's `body` to the Worker (`send`) and shows the pull request; `entries` (checkBatch's)
// name the words in an error line; a run-out session (24 hours since sign-in) signs in again.
export async function sendSubmission({ submit, say, body, entries, goSignIn, send = submitWords }) {
  submit.disabled = true;
  say(t('submit.sending'));
  try {
    renderSubmitted(await send(body));
  } catch (err) {
    if (err instanceof WorkerError && err.status === 401) return goSignIn();
    const labelOf = (key) => wordLabel(entries.find((e) => e.key === key)?.entry ?? { hanji: key, tl: '' });
    say(submitErrorText(err, labelOf));
  } finally {
    submit.disabled = false;
  }
}

// A form page for the reading `key` (我遮嘛按呢講, 加一个讀音, 加詞源): titled `titleKey` while the words load,
// then `render(row, rows)`; signed in or not (the form's button asks for a sign-in).
export function readingPage(titleKey, key, render) {
  const title = t(titleKey);
  document.title = pageTitle(title);
  const body = h('p', { class: 'empty' }, t('data.loading'));
  view.replaceChildren(backButton(), hero(title), body);
  loadRows()
    .then((rows) => {
      if (!body.isConnected) return;
      const row = rows.find((r) => r.key === key);
      if (!row) return body.replaceWith(h('p', { class: 'empty with-mascot' }, t('edit.notFound')));
      render(row, rows);
    })
    .catch(() => body.isConnected && body.replaceWith(h('p', { class: 'empty' }, t('data.loadError'))));
}

// 我遮嘛按呢講 for the reading `key` (the join goes by the row, logic.js joinTarget).
export const renderAttest = (key) => readingPage('card.attest', key, (row) => renderSubmit({ attest: row }));

// After a submission: the pull request the Worker opened, where the maintainer reviews the words.
export function renderSubmitted(pullRequest) {
  // only a GitHub page is linked, whatever the reply held
  const url = /^https:\/\/github\.com\//.test(pullRequest?.url) ? pullRequest.url : null;
  view.replaceChildren(
    backButton(),
    hero(t('submit.done'), null, { mascot: true }),
    h(
      'div',
      { class: 'submitted' },
      h('p', {}, t('submit.thanks')),
      url ? h('p', {}, h('a', { href: url, target: '_blank', rel: 'noopener' }, t('submit.progress', { number: pullRequest.number }))) : null,
      h('p', {}, h('a', { href: '#/mine' }, t('mine.title'))),
    ),
  );
  window.scrollTo(0, 0);
  view.querySelector('h1').focus({ preventScroll: true });
}
