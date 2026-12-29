import { prepareEtymology } from '../lib/etymologies.js';
import { currentUser, signIn, submitEtymology } from './account.js';
import { h } from './dom.js';
import { clearErrors, etymologyFields, etymologyGroup, showErrors, storeDraft, takeDraft } from './form.js';
import { cardEtymology, headwordOf, joinTarget, readingsByHeadword, wordLabel } from './logic.js';
import { backButton, hero, pageTitle, view } from './page.js';
import { describeIssues, etymologyText, t } from './strings.js';
import { readingPage, sendSubmission, submitButton } from './submit-page.js';

// 加詞源 (roadmap § Etymology): where the word of a card already in the dictionary was borrowed from.

function renderEtymologyForm(row, rows) {
  const { button: submit, showLabel } = submitButton();
  const session = currentUser();
  session.then(showLabel);
  const notice = h('p', { class: 'form-notice', role: 'status', hidden: true });
  const say = (text) => {
    notice.textContent = text;
    notice.hidden = false;
  };
  const known = etymologyText(cardEtymology(readingsByHeadword(rows).get(headwordOf(row))));
  const form = h(
    'form',
    { class: 'form', novalidate: true },
    etymologyGroup(takeDraft(location.hash)?.etymology, { hint: known ? t('etymology.known', { list: known }) : t('etymology.hint') }),
    h('div', { class: 'actions' }, submit, notice),
  );
  const clearError = (event) => {
    const scope = event.target.closest('.field');
    if (scope) clearErrors(scope);
  };
  form.addEventListener('input', clearError);
  form.addEventListener('change', clearError);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    notice.hidden = true;
    const typed = etymologyFields(form);
    const { etymology, issues } = prepareEtymology(typed);
    // both blank passes on the 新詞 form; here the origin is what the form is for
    const missing = ['originLang', 'originWord'].map((field) => ({ field, code: 'required' }));
    const errors = describeIssues(etymology === null ? missing : issues);
    showErrors(form, [], [], errors);
    if (errors.length > 0) return;
    // signing in leaves the page; the draft brings the form back as it was
    const goSignIn = () => {
      storeDraft(location.hash, { words: [], etymology: typed });
      signIn(location.hash);
    };
    if (!(await session)) return goSignIn();
    await sendSubmission({ submit, say, body: { reading: joinTarget(row), etymology }, entries: [{ key: row.key, entry: row }], goSignIn, send: submitEtymology });
  });
  const title = t('card.addEtymology');
  document.title = pageTitle(title);
  view.replaceChildren(backButton(), hero(title, wordLabel(row)), form);
}

export const renderAddEtymology = (key) => readingPage('card.addEtymology', key, renderEtymologyForm);
