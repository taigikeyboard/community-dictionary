import { taiwanDate } from '../lib/entry.js';
import { answerQuestion, askQuestion, currentUser, readQuestion, readQuestions, WorkerError } from './account.js';
import { commentBox, commentItem, discussionPanel, gitHubLink } from './discussion.js';
import { h } from './dom.js';
import { questionRoute } from './logic.js';
import { backButton, hero, pageTitle, view } from './page.js';
import { t } from './strings.js';

// The 問問題 pages (roadmap § Headwords, H6): #/questions asks about a word the dictionary lacks and
// lists the newest questions; #/questions/<number> shows one, its question first, and takes
// answers. Questions are GitHub Discussions the App opens; the words are the people's own comments.

function questionItem(question) {
  const meta = [question.asker, taiwanDate(Date.parse(question.createdAt)), t('questions.answers', { count: question.answers })];
  if (question.answered) meta.push(t('questions.answered'));
  return h(
    'li',
    {},
    h(
      'a',
      { class: 'question-link', href: questionRoute(question.number) },
      h('span', { class: 'question-title' }, question.title),
      h('span', { class: 'question-meta' }, meta.filter(Boolean).join(' · ')),
    ),
  );
}

// #/questions: the ask box (its title prefilled with `ask`, what the 揣詞 page searched for), then
// the newest questions. Both are drawn once the session is known (the box is a sign-in button or a
// form, of different heights), so the list never moves down under the reader.
export function renderQuestions(ask = '') {
  document.title = pageTitle(t('questions.title'));
  const sections = h('div', {});
  const list = h('ol', { class: 'questions' });
  const note = h('p', { class: 'empty' }, t('data.loading'));
  view.replaceChildren(backButton(), hero(t('questions.title'), t('questions.lead')), sections);
  const post = async ({ title, text }) => {
    const { question } = await askQuestion({ title, body: text });
    location.hash = questionRoute(question.number);
  };
  currentUser().then((user) => {
    const box = commentBox('question-draft', user, post, {
      title: ask,
      placeholder: t('questions.bodyPlaceholder'),
      send: t('questions.send'),
      signInText: t('questions.signIn'),
    });
    sections.replaceChildren(discussionPanel(t('questions.ask'), box), discussionPanel(t('questions.recent'), note, list));
  });
  readQuestions()
    .then((questions) => {
      list.replaceChildren(...questions.map(questionItem));
      note.textContent = t('questions.empty');
      note.classList.add('with-mascot');
      note.hidden = questions.length > 0;
    })
    .catch(() => {
      note.textContent = t('data.loadError');
    });
}

// #/questions/<number>: under the 問問題 heading (there from the start, so the page has its h1 for
// focus while loading) the question's title and its first comment, the answer box, then the
// answers, oldest first, so an answer sent lands below the box.
export function renderQuestion(number) {
  document.title = pageTitle(t('questions.title'));
  const body = h('div', { class: 'question-page' }, h('p', { class: 'empty' }, t('data.loading')));
  view.replaceChildren(backButton(), hero(t('questions.title')), body);
  Promise.all([readQuestion(number), currentUser()])
    .then(([{ question, comments }, user]) => {
      if (!body.isConnected) return;
      document.title = pageTitle(question.title);
      const [asked, ...answers] = comments;
      const list = h('ol', { class: 'comments' }, ...answers.map(commentItem));
      const post = async ({ text }) => {
        const result = await answerQuestion({ question: question.number, body: text });
        list.append(commentItem(result.comment));
      };
      // (asked is missing when the asker deleted their comment)
      body.replaceChildren(
        h('h2', { class: 'question-heading' }, question.title),
        ...(asked ? [h('ol', { class: 'comments question-asked' }, commentItem(asked))] : []),
        discussionPanel(
          t('questions.answer'),
          commentBox(`comment-draft:q${question.number}`, user, post, {
            placeholder: t('questions.answerPlaceholder'),
            signInText: t('questions.signInAnswer'),
          }),
          list,
          gitHubLink(question.url),
        ),
      );
    })
    .catch((err) => {
      const notFound = err instanceof WorkerError && err.status === 404;
      body.replaceChildren(h('p', { class: notFound ? 'empty with-mascot' : 'empty' }, t(notFound ? 'questions.notFound' : 'data.loadError')));
    });
}
