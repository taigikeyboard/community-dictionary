import { COMMENT_LIMIT, QUESTION_TITLE_LIMIT, taiwanDate } from '../lib/entry.js';
import { postComment, readDiscussion, signIn, submitErrorText, WorkerError } from './account.js';
import { h } from './dom.js';
import { headwordOf, joinTarget, wordLabel } from './logic.js';
import { t } from './strings.js';

// A headword's discussion under its card on the word page (roadmap § Headwords, Discussion): a box
// to add a comment when signed in, then the comments from GitHub Discussions through the Worker,
// oldest first. It loads with the word page (the page is opened to read the word; reads that miss
// the Worker's cache are rate limited there) and sits below the cards, with the box above the
// list, so nothing already on screen moves. The panel, the comment and the box serve the 問問題
// pages too (questions-page.js).

// A titled panel of the discussion column.
export const discussionPanel = (heading, ...children) => h('section', { class: 'discussion', 'aria-label': heading }, h('h2', {}, heading), ...children);

// 「佇 GitHub 看」 to the discussion at `url` (hidden while there is none yet).
export const gitHubLink = (url) => h('a', { class: 'comment-github', href: url ?? null, rel: 'noopener', target: '_blank', hidden: !url }, t('discuss.onGitHub'));

export function commentItem(comment) {
  const who = comment.author ? h('a', { class: 'person', href: `https://github.com/${comment.author}`, rel: 'noopener', target: '_blank' }, comment.author) : null;
  return h(
    'li',
    { class: 'comment' },
    h('p', { class: 'comment-meta' }, who, ' · ', h('a', { href: comment.url, rel: 'noopener', target: '_blank' }, taiwanDate(Date.parse(comment.createdAt)))),
    h('p', { class: 'comment-body' }, comment.body),
  );
}

// The box: signed out, a sign-in button (`signInText`); signed in, a textarea and a send button,
// with a one-line title field above when `title` is given (its first value when no draft is kept).
// `post({ text, title })` resolves when it is in. What was typed is kept in sessionStorage under
// `draftId` across the GitHub sign-in round trip, with a mark that a sign-in was just made for it,
// so a second `reauth` in a row stops instead of looping. `route`: where the sign-in comes back to.
export function commentBox(draftId, user, post, { placeholder = t('discuss.placeholder'), send: sendText = t('discuss.send'), signInText = t('discuss.signIn'), title, route = location.hash } = {}) {
  if (!user) {
    const button = h('button', { class: 'button', type: 'button' }, signInText);
    button.addEventListener('click', () => signIn(route));
    return button;
  }
  let saved = null;
  try {
    saved = JSON.parse(sessionStorage.getItem(draftId));
  } catch {
    // an unreadable draft is dropped
  }
  sessionStorage.removeItem(draftId);
  const titleField =
    title === undefined
      ? null
      : h('input', { type: 'text', name: 'title', maxlength: QUESTION_TITLE_LIMIT, placeholder: t('questions.titlePlaceholder'), 'aria-label': t('questions.titlePlaceholder'), autocomplete: 'off' });
  if (titleField) titleField.value = typeof saved?.title === 'string' ? saved.title : title;
  const text = h('textarea', { name: 'comment', maxlength: COMMENT_LIMIT, placeholder, 'aria-label': placeholder });
  text.value = typeof saved?.text === 'string' ? saved.text : '';
  const status = h('p', { class: 'form-notice', role: 'status', hidden: true });
  const say = (message) => {
    status.textContent = message;
    status.hidden = !message;
  };
  const send = h('button', { class: 'button', type: 'submit' }, sendText);
  const form = h('form', { class: 'comment-form', novalidate: true }, titleField, text, h('div', { class: 'actions' }, send, status));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (send.disabled || text.value.trim() === '' || titleField?.value.trim() === '') return;
    send.disabled = true;
    say(t('discuss.sending'));
    try {
      await post({ text: text.value, title: titleField?.value });
      text.value = '';
      if (titleField) titleField.value = '';
      say('');
    } catch (err) {
      if (err instanceof WorkerError && err.status === 401) {
        // straight back from a sign-in made for this comment and still no token: GitHub gave no
        // commenting permission, so say so instead of going round again
        if (saved?.signedIn) return say(t('discuss.noToken'));
        sessionStorage.setItem(draftId, JSON.stringify({ text: text.value, title: titleField?.value, signedIn: true }));
        return signIn(route);
      }
      say(submitErrorText(err, () => ''));
    } finally {
      send.disabled = false;
    }
  });
  return form;
}

// `group`: the headword's readings (search.json rows); its first reading (logic.js joinTarget)
// titles the discussion when the first comment creates it. `user`: the session, or null. `named`:
// the word page holds several headwords, so the heading names this one. `route`: where a sign-in made
// here comes back to, when not the page's own address.
export function discussionSection(group, user, { named = false, route } = {}) {
  const headword = headwordOf(group[0]);
  const list = h('ol', { class: 'comments' });
  const note = h('p', { class: 'empty' }, t('data.loading'));
  const onGitHub = gitHubLink();
  // the discussion the next comment goes to, once one is known
  let discussionId = null;
  const showDiscussion = (discussion) => {
    discussionId = discussion.id;
    onGitHub.href = discussion.url;
    onGitHub.hidden = false;
  };
  const post = async ({ text }) => {
    const result = await postComment({ headword, body: text, ...(discussionId ? { discussion: discussionId } : { path: joinTarget(group[0]) }) });
    showDiscussion(result.discussion);
    list.append(commentItem(result.comment));
    note.hidden = true;
  };

  readDiscussion(headword)
    .then((data) => {
      list.replaceChildren(...data.comments.map(commentItem));
      if (data.discussions[0]) showDiscussion(data.discussions[0]);
      note.textContent = t('discuss.empty');
      note.classList.add('with-mascot');
      note.hidden = data.comments.length > 0;
    })
    .catch(() => {
      note.textContent = t('data.loadError');
    });

  const heading = named ? `${t('discuss.title')}：${wordLabel(group[0])}` : t('discuss.title');
  return discussionPanel(heading, commentBox(`comment-draft:${headword}`, user, post, { route }), note, list, onGitHub);
}
