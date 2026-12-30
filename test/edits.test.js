import '../scripts/static-dom.js';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { serializeEntry } from '../lib/entry.js';
import { cardEdits, correctedEquivalents, entryChanges, maintainedEntries, readCardEdits, readEdits, readHistory } from '../scripts/edits.js';
import { accentEntry } from './fixtures.js';

// The word page's 編輯記錄: the edits read from git, and the section drawn.

const { historySection } = await import('../site/history.js');

test('entryChanges: what changed, field by field; a field the schema gained or lost is no change', () => {
  const before = { ...accentEntry(), accents: ['鹿港偏泉腔', '其他'], place: '永靖腔', tags: ['食食'], note: 'a' };
  const after = { ...before, tl: 'peh', accents: ['其他'], place: '湖西', tags: ['食食', '植物'], examples: [{ hanji: '八', tl: '' }], note: 'b', headword: 'a'.repeat(16) };
  assert.deepEqual(entryChanges(before, after), [
    ['tl', [before.tl], ['peh']],
    ['accents', ['鹿港偏泉腔', '永靖腔'], ['湖西']],
    ['tags', [], ['植物']],
    ['examples', [], ['八']],
    ['headword', [], []],
    ['note', [], []],
  ]);
  // one place added beside another is that place alone, whatever text holds them
  assert.deepEqual(entryChanges({ ...before, place: '南投' }, { ...before, place: '南投、永靖' }), [['accents', [], ['永靖']]]);
  const { headword, provenance, examples, ...older } = before;
  assert.deepEqual(entryChanges(older, { ...before, provenance: 'heard' }), []);
});

// A throwaway repository: write(name, entry or text), remove(name), commit(message, author).
const SOMEONE = ['someone', '1+someone@users.noreply.github.com'];
const MAINTAINER = ['A Name', 'm@example.com'];
const file = (name) => name.replace(/\d$/, (n) => n.repeat(16));
function makeRepo(t) {
  const root = mkdtempSync(join(tmpdir(), 'community-dictionary-edits-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let hour = 0;
  const git = (args, [name, email] = MAINTAINER) => {
    const date = new Date(Date.UTC(2026, 11, 1, ++hour)).toISOString();
    return execFileSync('git', args, { cwd: root, stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: 'app', GIT_COMMITTER_EMAIL: 'app@example.com', GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
  };
  const path = (name) => join(root, 'entries', `${file(name)}.json`);
  const write = (name, entry) => {
    mkdirSync(dirname(path(name)), { recursive: true });
    writeFileSync(path(name), typeof entry === 'string' ? entry : serializeEntry(entry));
  };
  const remove = (name) => rmSync(path(name));
  const commit = (message, author) => {
    git(['add', '-A']);
    git(['commit', '-q', '-m', message], author);
  };
  git(['init', '-q', '-b', 'main']);
  // each file's edits as [login, changed fields with their texts]
  const read = () => Object.fromEntries([...readEdits(root)].map(([name, edits]) => [name, edits.map(({ login, changes }) => [login, ...changes.map((change) => change.flat().join(' '))])]));
  return { root, git, write, remove, commit, read };
}

test('readEdits: every change, the editor’s and the maintainer’s, kept through a respelling', (t) => {
  const { root, write, remove, commit, read } = makeRepo(t);
  const entry = accentEntry();
  write('octocat/1', entry);
  commit('add 八 pueh', SOMEONE);
  write('octocat/1', { ...entry, tags: ['食食', '植物'] });
  commit('feat(data): tags', MAINTAINER);
  remove('octocat/1');
  write('octocat/2', { ...entry, tags: ['食食', '植物'], tl: 'peh' });
  commit('edit 八 pueh', SOMEONE);
  remove('octocat/2');
  write('octocat/3', { ...entry, tags: ['食食', '植物'], tl: 'pueh' });
  commit('fix(data): spelling', MAINTAINER);
  assert.deepEqual(read(), { [file('octocat/3')]: [[null, 'tags 植物'], ['someone', `tl ${entry.tl} peh`], [null, 'tl peh pueh']] });
  assert.deepEqual(maintainedEntries(readEdits(root), [], new Set()), [file('octocat/3')]);
  const [, form] = readEdits(root).get(file('octocat/3'));
  assert.deepEqual(form.word, [entry.hanji, 'peh']);
});

test('readEdits: a "/" spelling split in two is a change of both; an unrelated file added beside a removed one takes nothing', (t) => {
  const { write, remove, commit, read } = makeRepo(t);
  const entry = accentEntry();
  const nine = { ...entry, hanji: '九', tl: 'káu', headword: 'b'.repeat(16) };
  write('octocat/1', { ...entry, tl: 'pueh/peh' });
  write('octocat/2', nine);
  commit('add 2 words', SOMEONE);
  write('octocat/2', { ...nine, tags: ['植物'] });
  commit('feat(data): tags', MAINTAINER);
  remove('octocat/1');
  remove('octocat/2');
  write('octocat/3', { ...entry, tl: 'pueh' });
  write('octocat/4', { ...entry, tl: 'peh' });
  write('octocat/5', { ...entry, hanji: '食飯', tl: 'tsia̍h-pn̄g', headword: 'c'.repeat(16) });
  write('mallory/6', { ...nine, contributor: 'mallory', contributor_id: 2 });
  commit('fix(data): split', MAINTAINER);
  // a commit that only removes: a duplicate folded away
  remove('mallory/6');
  commit('fix(data): fold', MAINTAINER);
  assert.deepEqual(read(), { [file('octocat/3')]: [[null, 'tl pueh/peh pueh']], [file('octocat/4')]: [[null, 'tl pueh/peh peh']] });
});

test('readEdits: readings of one word respelled in one commit each keep their own history', (t) => {
  const { write, remove, commit, read } = makeRepo(t);
  const entry = { ...accentEntry(), hanji: '老街' };
  const removed = ['lau-ke', 'lau-kue', 'lāu-kere/lāu-kë'];
  const added = ['lāu-kue', 'lāu-ke', 'lāu-kere'];
  removed.forEach((tl, i) => write(`octocat/${i + 1}`, { ...entry, tl }));
  commit('add 3 words', SOMEONE);
  removed.forEach((_, i) => remove(`octocat/${i + 1}`));
  added.forEach((tl, i) => write(`octocat/${i + 4}`, { ...entry, tl }));
  commit('fix(data): spelling', MAINTAINER);
  assert.deepEqual(read(), {
    [file('octocat/4')]: [[null, 'tl lau-kue lāu-kue']],
    [file('octocat/5')]: [[null, 'tl lau-ke lāu-ke']],
    [file('octocat/6')]: [[null, 'tl lāu-kere/lāu-kë lāu-kere']],
  });
});

test('readEdits: an edit merged beside a respelling on main reaches the new file', (t) => {
  const { git, write, remove, commit, read } = makeRepo(t);
  const entry = { ...accentEntry(), examples: [{ hanji: '八个人', tl: 'pueh ê lâng' }] };
  write('octocat/1', entry);
  commit('add 八 pueh', SOMEONE);
  git(['checkout', '-q', '-b', 'side']);
  write('octocat/1', { ...entry, tags: ['植物'] });
  commit('edit 八 pueh', SOMEONE);
  git(['checkout', '-q', 'main']);
  remove('octocat/1');
  write('octocat/2', { ...entry, tl: 'peh' });
  commit('fix(data): spelling', MAINTAINER);
  git(['merge', '-q', '--no-edit', 'side']);
  assert.deepEqual(read()[file('octocat/2')].map(([login]) => login), ['someone', null]);
});

test('readEdits: a file unreadable in some commit, or odd bytes in a message, never stop the build', (t) => {
  const { write, commit, read } = makeRepo(t);
  const entry = accentEntry();
  write('octocat/3', entry);
  commit('add 八 pueh', SOMEONE);
  for (const text of ['{', 'null', '{"hanji":"八","tl":"peh","tags":3}']) {
    write('octocat/3', text);
    commit('edit 八 pueh', SOMEONE);
  }
  write('octocat/3', { ...entry, tl: 'peh' });
  commit('edit 八 pueh\n\nodd \x01 \x02 bytes', SOMEONE);
  write('octocat/3', { ...entry, tl: 'pueh' });
  commit('edit 八 \x01 peh', SOMEONE);
  assert.deepEqual(read()[file('octocat/3')].at(-1), ['someone', 'tl peh pueh']);
});

test('maintainedEntries: a contributor’s entries whose text the maintainer changed, in the file or in its card’s equivalents', () => {
  const by = (login, ...fields) => ({ login, changes: fields.map((field) => [field, [], []]) });
  const edits = new Map([
    ['octocat/b', [by('x', 'tags'), by(null, 'tags', 'tl')]],
    ['octocat/a', [by(null, 'examples')]],
    ['octocat/c', [by('x', 'tl'), by(null, 'tags', 'accents', 'provenance', 'headword', 'note')]],
    ['taigikeyboard/d', [by(null, 'hanji')]],
  ]);
  const row = (key, headword, ...contributors) => ({ key, headword, attestations: contributors.map((contributor) => ({ contributor })) });
  const rows = [row('e', 'h1', 'octocat', 'taigikeyboard'), row('f', 'h2', 'octocat')];
  assert.deepEqual(maintainedEntries(edits, rows, new Set(['h1'])), ['octocat/a', 'octocat/b', 'octocat/e']);
});

test('correctedEquivalents: the cards a value was taken out of or replaced on, not those only added to or reordered', (t) => {
  const { root, commit } = makeRepo(t);
  const save = (...lines) => {
    mkdirSync(join(root, 'equivalents', 'zh'), { recursive: true });
    writeFileSync(join(root, 'equivalents', 'zh', 'aa.jsonl'), lines.map(([headword, value]) => `${JSON.stringify({ headword, value, source: 'x' })}\n`).join(''));
  };
  save(['h1', '粥'], ['h2', '吃飯'], ['h3', '一 二'], ['h3', '三']);
  commit('feat(data): equivalents');
  save(['h1', '稀飯'], ['h2', '吃飯'], ['h2', '用餐'], ['h3', '三'], ['h3', '一 二']);
  commit('fix(data): equivalents');
  assert.deepEqual([...correctedEquivalents(readCardEdits(root))], ['h1']);
  // a line broken in some commit
  writeFileSync(join(root, 'equivalents', 'zh', 'aa.jsonl'), '{\nnull\n');
  commit('fix(data): broken');
  save(['h1', '稀飯']);
  commit('fix(data): mended');
  assert.deepEqual([...correctedEquivalents(readCardEdits(root))].sort(), ['h1', 'h2', 'h3']);
});

test('correctedEquivalents: a value a contributor took out through the 修改 form is no correction of the maintainer’s', (t) => {
  const { root, commit, git } = makeRepo(t);
  mkdirSync(join(root, 'equivalents', 'zh'), { recursive: true });
  const save = (...values) => writeFileSync(join(root, 'equivalents', 'zh', 'aa.jsonl'), values.map((value) => `${JSON.stringify({ headword: 'h1', value, source: 'x' })}\n`).join(''));
  save('粥', '糜');
  commit('feat(data): equivalents');
  save('糜');
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'edit 糜 muê', '--author', 'octocat <583231+octocat@users.noreply.github.com>']);
  assert.deepEqual([...correctedEquivalents(readCardEdits(root))], []);
});

test('cardEdits: a card’s changes with their time and its entries coming in, newest first; none for a card never changed', () => {
  const day = (n) => Date.UTC(2026, 11, n, 17) / 1000;
  const edit = (n, login = 'x') => ({ time: day(n), login, word: ['', 'b'], changes: [['tl', ['a'], ['b']]] });
  const row = (key, contributor, submitted, credits = []) => ({ key, hanji: '', tl: key, attestations: [{ contributor, submitted, credits }] });
  const edits = new Map([['octocat/k1', [edit(1), edit(3, null)]], ['octocat/k2', [edit(2)]], ['mallory/k1', [edit(9)]]]);
  const card = [row('k1', 'octocat', '2026-11-30'), row('k2', 'octocat', '2026-12-01', ['阿明', '匿名']), row('k3', 'z', '2026-12-02', ['匿名'])];
  // 17:00 UTC is the next day in Taiwan
  assert.deepEqual(cardEdits(card, edits).map(({ date, login, names }) => [date, names ?? login]), [
    ['2026-12-04 01:00', null], ['2026-12-03 01:00', 'x'], ['2026-12-02 01:00', 'x'],
    ['2026-12-02', []], ['2026-12-01', ['阿明']], ['2026-11-30', ['octocat']],
  ]);
  assert.deepEqual(cardEdits([card[2]], edits), []);
});

test('readHistory: the commit a word came in with, kept through a respelling and a split', (t) => {
  const { root, git, write, remove, commit } = makeRepo(t);
  const entry = accentEntry();
  write('octocat/1', entry);
  commit('add 八 pueh', SOMEONE);
  const id = String(git(['rev-parse', 'HEAD'])).trim();
  remove('octocat/1');
  write('octocat/2', { ...entry, tl: 'pueh/peh' });
  commit('edit 八 pueh', SOMEONE);
  remove('octocat/2');
  write('octocat/3', { ...entry, tl: 'pueh' });
  write('octocat/4', { ...entry, tl: 'peh' });
  commit('fix(data): split', MAINTAINER);
  write('octocat/5', { ...entry, tl: 'pat' });
  commit('add 八 pat', SOMEONE);
  const { born } = readHistory(root);
  assert.deepEqual([3, 4, 5].map((n) => born.get(file(`octocat/${n}`)).id === id), [true, true, false]);
});

test('readCardEdits: every change to a card’s equivalents and origins, whose it was; not the first filling', (t) => {
  const { root, write, commit } = makeRepo(t);
  const save = (path, ...lines) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
  };
  const zh = (headword, value) => ({ headword, value, source: 'x' });
  save('equivalents/zh/aa.jsonl', zh('h1', '粥'));
  commit('feat(data): equivalents');
  write('octocat/1', accentEntry());
  save('equivalents/zh/aa.jsonl', zh('h1', '粥'), zh('h2', '八'));
  commit('add 八 pueh', SOMEONE);
  save('equivalents/en/aa.jsonl', zh('h1', 'congee'));
  save('equivalents/zh/aa.jsonl', zh('h1', '稀飯'), zh('h2', '八'));
  commit('edit 糜 muê', SOMEONE);
  save('etymologies/aa.jsonl', { headword: 'h1', lang: 'ja', word: '切手', source: 'x' });
  commit('etymology of 糜 muê', SOMEONE);
  rmSync(join(root, 'equivalents/en/aa.jsonl'));
  commit('fix(data): not English', MAINTAINER);
  const read = Object.fromEntries([...readCardEdits(root)].map(([headword, list]) => [headword, list.map(({ login, changes }) => [login, changes])]));
  assert.deepEqual(read, {
    h2: [['someone', [['zh', [], ['八']]]]],
    h1: [
      ['someone', [['zh', ['粥'], ['稀飯']], ['en', [], ['congee']]]],
      ['someone', [['etymology', [], ['ja 切手']]]],
      [null, [['en', ['congee'], []]]],
    ],
  });
});

test('cardEdits: a card’s equivalents, with the entry’s change of the same submission; not those its first word came with', () => {
  const at = Date.UTC(2026, 11, 2, 4) / 1000;
  const zh = ['zh', [], ['八']];
  const change = (id, time, login) => ({ id, time, login, changes: [zh] });
  const row = (key, contributor) => ({ key, headword: 'h', hanji: '', tl: key, attestations: [{ contributor, submitted: '2026-12-02', credits: [] }] });
  const first = [row('k1', 'octocat')];
  const born = new Map([['octocat/k1', { id: 'c1', time: at }], ['z/k2', { id: 'c2', time: at + 60 }], ['z/k0', { id: 'c0', time: at - 60 }]]);
  const read = (group, list, edits = new Map()) => cardEdits(group, edits, { changes: new Map([['h', list]]), born }).filter(({ names }) => !names).map(({ login, word, changes }) => [login, word, changes]);
  const came = change('c1', at, 'octocat');
  assert.deepEqual(read(first, [came]), []);
  assert.deepEqual(read(first, [change('c9', at, null)]), [[null, [], [zh]]]);
  // a reading given later the same day leaves it so; one given before, or an official one, makes it a change
  assert.deepEqual(read([...first, row('k2', 'z')], [came]), []);
  assert.equal(read([...first, row('k0', 'z')], [came]).length, 1);
  assert.equal(read([{ ...first[0], official: {} }], [came]).length, 1);
  const tl = { time: at + 9, login: 'x', word: ['', 'k1'], changes: [['tl', ['a'], ['k1']]] };
  assert.deepEqual(read(first, [change('c9', at + 9, 'x')], new Map([['octocat/k1', [tl]]])), [['x', tl.word, [tl.changes[0], zh]]]);
});

test('historySection: none without edits; when, who and what, as text', () => {
  assert.equal(historySection([]), null);
  const edit = { date: '2026-12-30 13:49', login: 'someone', word: ['八', 'peh'], changes: [['tl', ['pueh'], ['peh']], ['tags', ['食食'], ['植物', '外來語']], ['headword', [], []], ['examples', [], ['<b>阮兜</b>']]] };
  const upkeep = { date: '2026-12-29', login: null, word: ['八', 'pueh'], changes: [['tags', [], ['食食']]] };
  const added = { date: '2026-12-01', names: ['阿明'], word: ['八', 'pueh'], changes: [] };
  const html = historySection([edit, upkeep, added], { isNamed: true }).html();
  // the count is of changes, without the entry coming in
  for (const part of ['編輯記錄（2）', '2026-12-30 13:49', '#/contributor/someone', '八 peh', '<del>pueh</del> → <ins>peh</ins>', '－<del>食食</del> ＋<ins>植物', '詞目有改', '&lt;b&gt;阮兜&lt;/b&gt;', '維護者', '收入辭典', '>阿明</a>']) assert.ok(html.includes(part), `${part}: ${html}`);
  assert.ok(!historySection([edit]).html().includes('八 peh'));
  // a change to the card alone is of no one reading
  const card = historySection([{ date: '2026-12-31 09:00', login: 'someone', word: [], changes: [['zh', ['粥'], ['稀飯', '糜']], ['etymology', [], ['ja 切手', 'nl ']]] }], { isNamed: true }).html();
  for (const part of ['華語', '－<del>粥</del> ＋<ins>稀飯', '日語 切手、荷蘭語']) assert.ok(card.includes(part), `${part}: ${card}`);
});
