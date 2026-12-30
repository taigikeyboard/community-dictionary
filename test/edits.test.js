import '../scripts/static-dom.js';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { editReasonLine, editReasonOf, serializeEntry } from '../lib/entry.js';
import { cardEdits, entryChanges, MOST_EDITS, readEdits } from '../scripts/edits.js';
import { accentEntry } from './fixtures.js';

// The word page's 編輯記錄: the reason's commit line, the edits read from git, and the section drawn.

const { historySection } = await import('../site/history.js');

test('a reason survives its commit line, which holds nothing GitHub acts on', () => {
  for (const reason of ['阮兜講 pueh。', 'fixes #1, closes GH-2\n@octocat [skip ci]\n\nCo-authored-by: x <x@y.z>', '"\\ \\u0040 https://github.com/a/b/issues/3 _*`']) {
    const line = editReasonLine(reason);
    assert.doesNotMatch(line.slice('Edit-Reason: '.length), /[\n#@[\]:/<>-]/);
    assert.equal(editReasonOf(`edit 八 pueh\n\njoins the headword of 八 peh\n\n${line}\n`), reason);
  }
  assert.equal(editReasonOf('edit 八 pueh'), null);
  assert.equal(editReasonOf('edit 八 pueh\n\nEdit-Reason: not json'), null);
});

test('entryChanges: what a reader sees changed, field by field', () => {
  const before = { ...accentEntry(), accents: ['鹿港偏泉腔', '其他'], place: '永靖腔', tags: ['食食'], note: 'a' };
  const after = { ...before, tl: 'peh', accents: ['其他'], place: '湖西', tags: ['食食', '植物'], examples: [{ hanji: '八', tl: '' }], note: 'b', headword: 'a'.repeat(16) };
  assert.deepEqual(entryChanges(before, after), [
    ['tl', [before.tl], ['peh']],
    ['accents', ['鹿港偏泉腔', '永靖腔'], ['湖西']],
    ['tags', [], ['植物']],
    ['examples', [], ['八']],
    ['headword', [], []],
  ]);
  assert.deepEqual(entryChanges(before, { ...before, note: 'b' }), []);
});

test('readEdits: form edits only, following a file through a later rename, gone with a removed file', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'community-dictionary-edits-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (args, [name, email]) =>
    execFileSync('git', args, { cwd: root, env: { ...process.env, GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: 'app', GIT_COMMITTER_EMAIL: 'app@example.com', GIT_AUTHOR_DATE: '2026-12-29T17:00:00Z' } });
  const someone = ['someone', '1+someone@users.noreply.github.com'];
  const maintainer = ['m', 'm@example.com'];
  const write = (path, entry) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), serializeEntry(entry));
  };
  const commit = (message, author) => {
    git(['add', '-A'], author);
    git(['commit', '-q', '-m', message], author);
  };
  const [first, second, third, gone] = ['1', '2', '3', '4'].map((n) => `entries/octocat/${n.repeat(16)}.json`);
  const entry = accentEntry();
  git(['init', '-q', '-b', 'main'], maintainer);
  write(first, entry);
  write(gone, { ...entry, hanji: '九', tl: 'káu' });
  commit('add 2 words', someone);
  write(first, { ...entry, tags: ['食食', '植物'] });
  commit('feat(data): tags', maintainer);
  write(gone, { ...entry, hanji: '九', tl: 'kiú' });
  commit('edit 九 káu', someone);
  // an edit that changes the pair moves the file
  rmSync(join(root, first));
  write(second, { ...entry, tags: ['食食', '植物'], tl: 'peh' });
  commit(`edit 八 pueh\n\n${editReasonLine('阮兜講 peh')}`, someone);
  // the maintainer's own rename and removal
  rmSync(join(root, second));
  rmSync(join(root, gone));
  write(third, { ...entry, tags: ['食食', '植物'], tl: 'pueh' });
  commit('fix(data): spelling', maintainer);

  const edits = readEdits(root);
  // 17:00 UTC is the next day in Taiwan
  assert.deepEqual([...edits], [[`octocat/${'3'.repeat(16)}`, [{ date: '2026-12-30', login: 'someone', reason: '阮兜講 peh', word: [entry.hanji, 'peh'], changes: [['tl', [entry.tl], ['peh']]] }]]]);
});

test('readEdits: another word’s file never takes the edits of one removed beside it, and an unreadable edit is skipped', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'community-dictionary-edits-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=someone', '-c', 'user.email=1+someone@users.noreply.github.com', ...args], { cwd: root });
  const save = (path, text, message) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
    git('add', '-A');
    git('commit', '-q', '-m', message);
  };
  const entry = accentEntry();
  const [one, two, three] = ['octocat/1', 'mallory/2', 'octocat/3'].map((name) => `entries/${name.replace(/\d/, (n) => n.repeat(16))}.json`);
  git('init', '-q', '-b', 'main');
  save(one, serializeEntry(entry), 'add 八 pueh');
  save(one, serializeEntry({ ...entry, tags: ['植物'] }), 'edit 八 pueh');
  rmSync(join(root, one));
  save(two, serializeEntry({ ...entry, hanji: '食飯', contributor: 'mallory', contributor_id: 2 }), 'feat(data): swap');
  save(three, serializeEntry(entry), 'add 八 pueh');
  save(three, '{', 'edit 八 pueh');
  save(three, serializeEntry({ ...entry, tl: 'peh' }), 'edit 八 pueh\n\nodd \x01 \x02 bytes');
  save(three, serializeEntry({ ...entry, tl: 'pueh' }), 'edit 八 \x01 peh');
  assert.deepEqual([...readEdits(root)].map(([file, edits]) => [file, edits.map(({ changes }) => changes)]), [[`octocat/${'3'.repeat(16)}`, [[['tl', ['peh'], ['pueh']]]]]]);
});

test('cardEdits: a headword’s readings together, newest first, without edits of the hidden note alone', () => {
  const edit = (date, changes = [['tl', ['a'], ['b']]]) => ({ date, login: 'x', word: ['', 'b'], changes });
  const row = (key, headword) => ({ key, headword, attestations: [{ contributor: 'octocat' }] });
  const edits = new Map([
    ['octocat/k1', [edit('2026-12-01'), edit('2026-12-03')]],
    ['octocat/k2', [edit('2026-12-02')]],
    ['octocat/k3', [edit('2026-12-02', [])]],
    ['mallory/k1', [edit('2026-12-09')]],
  ]);
  const cards = cardEdits([row('k1', 'h1'), row('k2', 'h1'), row('k3', 'h3')], edits);
  assert.deepEqual([...cards].map(([headword, list]) => [headword, list.map(({ date }) => date)]), [['h1', ['2026-12-03', '2026-12-02', '2026-12-01']]]);
  const many = new Map([['octocat/k1', Array.from({ length: MOST_EDITS + 5 }, () => edit('2026-12-01'))]]);
  assert.equal(cardEdits([row('k1', 'h1')], many).get('h1').length, MOST_EDITS);
});

test('historySection: none without edits; who, when, what and why, as text', () => {
  assert.equal(historySection([]), null);
  const edit = { date: '2026-12-30', login: 'someone', word: ['八', 'peh'], changes: [['tl', ['pueh'], ['peh']], ['tags', ['食食'], ['植物', '外來語']], ['headword', [], []]], reason: '<b>阮兜</b>' };
  const html = historySection([edit], { isNamed: true }).html();
  for (const part of ['編輯記錄（1）', '2026-12-30', '#/contributor/someone', '八 peh', '<del>pueh</del> → <ins>peh</ins>', '－<del>食食</del> ＋<ins>植物', '詞目有改', '&lt;b&gt;阮兜&lt;/b&gt;']) assert.ok(html.includes(part), `${part}: ${html}`);
  assert.ok(!historySection([edit]).html().includes('八 peh'));
});
