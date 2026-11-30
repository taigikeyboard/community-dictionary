import { COMMENT_LIMIT, taiwanDate } from '../lib/entry.js';
import { postComment, readDiscussion, signIn, submitErrorText, WorkerError } from './account.js';
import { h } from './dom.js';
import { earliestPath, headwordOf, wordLabel } from './logic.js';
import { t } from './strings.js';

// A headword's discussion under its card on the word page (roadmap § Headwords, Discussion): a box
// to add a comment when signed in, then the comments from GitHub Discussions through the Worker,
// oldest first. It loads with the word page (the page is opened to read the word; reads that miss
// the Worker's cache are rate limited there) and sits below the cards, with the box above the
// list, so nothing already on screen moves.

// A typed comment kept across the GitHub sign-in round trip, one per headword, with a mark that a
// sign-in was just made for it, so a second `reauth` in a row stops instead of looping.
const draftKey = (headword) => `comment-draft:${headword}`;


function commentItem(comment) {
  const who = comment.author ? h('a', { class: 'person', href: `https://github.com/${comment.author}`, rel: 'noopener', target: '_blank' }, comment.author) : null;
  return h(
    'li',
    { class: 'comment' },
    h('p', { class: 'comment-meta' }, who, ' · ', h('a', { href: comment.url, rel: 'noopener', target: '_blank' }, taiwanDate(Date.parse(comment.createdAt)))),
    h('p', { class: 'comment-body' }, comment.body),
  );
}

// The box: signed out, a sign-in button; signed in, a textarea and 送出. `post(text)` resolves
// when the comment is in.
function commentBox(headword, user, post) {
  if (!user) {
    const button = h('button', { class: 'button', type: 'button' }, t('discuss.signIn'));
    button.addEventListener('click', () => signIn(location.hash));
    return button;
  }
  let saved = null;
  try {
    saved = JSON.parse(sessionStorage.getItem(draftKey(headword)));
  } catch {
    // an unreadable draft is dropped
  }
  sessionStorage.removeItem(draftKey(headword));
  const text = h('textarea', { name: 'comment', maxlength: COMMENT_LIMIT, placeholder: t('discuss.placeholder'), 'aria-label': t('discuss.placeholder') });
  text.value = typeof saved?.text === 'string' ? saved.text : '';
  const status = h('p', { class: 'form-notice', role: 'status', hidden: true });
  const say = (message) => {
    status.textContent = message;
    status.hidden = !message;
  };
  const send = h('button', { class: 'button', type: 'submit' }, t('discuss.send'));
  const form = h('form', { class: 'comment-form', novalidate: true }, text, h('div', { class: 'actions' }, send, status));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (send.disabled || text.value.trim() === '') return;
    send.disabled = true;
    say(t('discuss.sending'));
    try {
      await post(text.value);
      text.value = '';
      say('');
    } catch (err) {
      if (err instanceof WorkerError && err.status === 401) {
        // straight back from a sign-in made for this comment and still no token: GitHub gave no
        // commenting permission, so say so instead of going round again
        if (saved?.signedIn) return say(t('discuss.noToken'));
        sessionStorage.setItem(draftKey(headword), JSON.stringify({ text: text.value, signedIn: true }));
        return signIn(location.hash);
      }
      say(submitErrorText(err, () => ''));
    } finally {
      send.disabled = false;
    }
  });
  return form;
}

// `group`: the headword's readings (search.json rows); its first reading's earliest attestation
// titles the discussion when the first comment creates it. `user`: the session, or null. `named`:
// the word page holds several headwords, so the heading names this one.
export function discussionSection(group, user, { named = false } = {}) {
  const headword = headwordOf(group[0]);
  const list = h('ol', { class: 'comments' });
  const note = h('p', { class: 'empty' }, t('data.loading'));
  const onGitHub = h('a', { class: 'comment-github', rel: 'noopener', target: '_blank', hidden: true }, t('discuss.onGitHub'));
  // the discussion the next comment goes to, once one is known
  let discussionId = null;
  const showDiscussion = (discussion) => {
    discussionId = discussion.id;
    onGitHub.href = discussion.url;
    onGitHub.hidden = false;
  };
  const post = async (text) => {
    const result = await postComment({ headword, body: text, ...(discussionId ? { discussion: discussionId } : { path: earliestPath(group[0]) }) });
    showDiscussion(result.discussion);
    list.append(commentItem(result.comment));
    note.hidden = true;
  };

  readDiscussion(headword)
    .then((data) => {
      list.replaceChildren(...data.comments.map(commentItem));
      if (data.discussions[0]) showDiscussion(data.discussions[0]);
      note.textContent = t('discuss.empty');
      note.hidden = data.comments.length > 0;
    })
    .catch(() => {
      note.textContent = t('data.loadError');
    });

  const heading = named ? `${t('discuss.title')}：${wordLabel(group[0])}` : t('discuss.title');
  return h('section', { class: 'discussion', 'aria-label': heading }, h('h2', {}, heading), commentBox(headword, user, post), note, list, onGitHub);
}
