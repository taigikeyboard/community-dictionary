import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupEntries } from '../scripts/compile.js';
import {
  addReadingRoute,
  attestRoute,
  checkBatch,
  checkForm,
  contributorIndex,
  contributorRoute,
  editRoute,
  duplicateStatus,
  joinTarget,
  findExisting,
  foldSearch,
  formToRaw,
  headwordGroups,
  indexRows,
  parseRoute,
  parseWordLabel,
  questionRoute,
  questionsRoute,
  randomWord,
  recentPage,
  refRoute,
  searchEquivalents,
  searchRows,
  rowTags,
  searchTags,
  tagRoute,
  wordLabel,
  pageKeyOf,
  wordLink,
  wordPath,
  wordRoute,
  wordsByContributor,
  wordsSpelled,
  officialSources,
  wordsWithTag,
} from '../site/logic.js';
import { entryKey } from '../lib/entry.js';
import { OFFICIAL_SOURCES } from '../lib/official.js';
import { unpackReferenceRow } from '../lib/reference.js';
import { accentList, describeIssues, setLanguage, STRINGS, tagLabel, t } from '../site/strings.js';
import { accentEntry, KEY } from './fixtures.js';

// Tests for the browser-free site logic.

const rows = indexRows(groupEntries([{ key: KEY, entry: accentEntry() }]));

test('randomWord: any word of the pool, null for an empty one', () => {
  const pool = ['a', 'b', 'c'];
  assert.equal(randomWord(pool, () => 0), 'a');
  assert.equal(randomWord(pool, () => 0.5), 'b');
  assert.equal(randomWord(pool, () => 0.999), 'c');
  assert.ok(pool.includes(randomWord(pool)));
  assert.equal(randomWord([]), null);
});

test('recentPage: HOME_PAGE_SIZE words a page, the page held within the pages there are', () => {
  const words = Array.from({ length: 23 }, (_, i) => i);
  // trace: 23 words, 10 a page → pages 0..2, the last holds 20, 21, 22
  assert.deepEqual(recentPage(words, 0), { page: 0, pages: 3, words: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] });
  assert.deepEqual(recentPage(words, 2), { page: 2, pages: 3, words: [20, 21, 22] });
  assert.equal(recentPage(words, 9).page, 2);
  assert.equal(recentPage(words, -1).page, 0);
  assert.deepEqual(recentPage([], 0), { page: 0, pages: 1, words: [] });
  // the pager shows from 11 words: 10 fill one page, the 11th starts a second
  assert.equal(recentPage(words.slice(0, 10), 0).pages, 1);
  assert.deepEqual(recentPage(words.slice(0, 11), 1), { page: 1, pages: 2, words: [10] });
});

test('foldSearch drops tone marks, digits, case and spacing', () => {
  assert.equal(foldSearch('Tsa̍p-pueh'), 'tsap-pueh');
  assert.equal(foldSearch(' tsap8  pueh4 '), 'tsap-pueh');
});

test('searchRows matches hanji or the start of a tl syllable', () => {
  assert.equal(searchRows(rows, '八').length, 1);
  assert.equal(searchRows(rows, 'pu').length, 1);
  assert.equal(searchRows(rows, 'ueh').length, 0);
  assert.equal(searchRows(rows, '  ').length, 0);
});

test('formToRaw keeps place only with the 其他 accent', () => {
  const identity = { login: 'octocat', id: 1, today: '2026-11-20' };
  const raw = formToRaw({ hanji: '手機', tl: 'tshiú-ki', accents: ['鹿港偏泉腔'], place: 'x', note: '' }, identity);
  assert.deepEqual([raw.accents, raw.place, 'meaning' in raw], [['鹿港偏泉腔'], '', false]);
  assert.equal(formToRaw({ tl: 'a', accents: ['其他'], place: '澎湖' }, identity).place, '澎湖');
});

test('checkForm + describeIssues give Taiwanese messages per field', () => {
  const { issues } = checkForm({ hanji: '', tl: 'pueh\uFFFD', accents: ['其他'], note: '' });
  assert.deepEqual(describeIssues(issues), [
    { field: 'tl', text: '台羅：有袂當用 ê 特殊字元' },
    { field: 'place', text: '請填寫資料' },
  ]);
  const ok = checkForm({ hanji: ' 八', tl: 'pueh ', accents: ['鹿港偏泉腔'], note: '' });
  assert.deepEqual(ok.issues, []);
  assert.equal(ok.entry.hanji, '八');
  // only Tâi-lô is required
  assert.deepEqual(checkForm({ tl: 'pueh' }).issues, []);
  // tags: listed and own tags alike, with Taiwanese messages naming the bad tag
  assert.deepEqual(checkForm({ tl: 'pueh', tags: ['食食', '夜市仔'] }).entry.tags, ['食食', '夜市仔']);
  assert.deepEqual(describeIssues(checkForm({ tl: 'pueh', tags: ['food!'] }).issues), [
    { field: 'tags', text: '標籤：「food!」干焦會當用漢字、假名、台羅字母佮「-」' },
  ]);
  assert.deepEqual(describeIssues(checkForm({ tl: 'pueh', tags: ['一', '二', '三', '四', '五', '六'] }).issues), [
    { field: 'tags', text: '標籤：上濟 5 个' },
  ]);
});

test('duplicateStatus: new, attested by others, mine', async () => {
  assert.equal((await duplicateStatus(rows, '九', 'kau')).status, 'new');
  const attested = await duplicateStatus(rows, '八', 'Pueh');
  assert.deepEqual([attested.status, attested.contributors], ['attested', ['octocat']]);
  assert.equal((await duplicateStatus(rows, '八', 'pueh', 583231)).status, 'mine');
  // a pair only an official dictionary lists, named by its sources
  const key = await entryKey('九', 'káu');
  const official = { key, hanji: '九', tl: 'káu', official: { sources: [{ source: 'kautian', id: '41' }], accents: [] }, attestations: [] };
  const listed = await duplicateStatus([...rows, official], '九', 'káu');
  assert.equal(listed.status, 'official');
  assert.deepEqual(officialSources(listed.row), [{ name: OFFICIAL_SOURCES.kautian.name, short: '教典', href: 'https://sutian.moe.edu.tw/zh-hant/su/41/' }]);
});

test('findExisting: exact pair first, both fields searched', () => {
  assert.deepEqual(findExisting(rows, '八', 'pueh').map((f) => [f.row.key, f.exact]), [[KEY, true]]);
  assert.deepEqual(findExisting(rows, '', 'pu').map((f) => [f.row.key, f.exact]), [[KEY, false]]);
  assert.deepEqual(findExisting(rows, '九', 'kau'), []);
  assert.deepEqual(findExisting(rows, ' ', ''), []);
});

test('checkBatch: per-row errors, shared errors once, blank rows skipped, repeats flagged', async () => {
  const shared = { accents: ['其他'], place: '', note: '' };
  const { entries, errors } = await checkBatch(shared, [
    { hanji: '網紅', tl: 'bāng-âng' },
    { hanji: '', tl: '' },
    { hanji: '網紅', tl: 'Bāng âng' },
    { hanji: '\uE35C', tl: 'x' },
  ]);
  assert.deepEqual(entries, []);
  assert.deepEqual(errors, [
    { field: 'place', text: '請填寫資料' },
    { field: 'hanji', row: 3, text: '漢字、日語：有袂當用 ê 特殊字元' },
  ]);

  const ok = await checkBatch({ ...shared, place: '澎湖' }, [
    { hanji: '網紅', tl: 'bāng-âng' },
    { hanji: '', tl: '' },
    { hanji: '網紅', tl: 'Bāng âng' },
  ]);
  assert.deepEqual(ok.errors, [{ field: 'tl', row: 2, text: '佮第 1 个詞仝款' }]);
  assert.deepEqual(ok.entries.map((e) => e.row), [0]);

  // a lone blank row still reports the missing Tâi-lô
  const blank = await checkBatch({ ...shared, place: '澎湖' }, [{ hanji: '', tl: '' }]);
  assert.deepEqual(blank.errors, [{ field: 'tl', row: 0, text: '請填寫資料' }]);
});

test('checkBatch with 腔口差 readings: Hanji shared, each reading its own accents and errors', async () => {
  const shared = { hanji: '水', note: '' };
  const { entries, errors } = await checkBatch(shared, [
    { tl: 'tsuí', accents: ['宜蘭偏漳腔'], place: '' },
    { tl: '', accents: [], place: '' },
    { tl: 'tsí', accents: ['其他'], place: '' },
    { tl: 'sí', accents: ['其他'], place: '鹿港' },
    { tl: 'tsuí', accents: ['臺南混合腔'], place: '' },
  ]);
  // trace: row 1 blank (no Tâi-lô, accent, place) → skipped, numbering kept; row 2 其他 without a
  // place → place required on its row (lib/entry.js); row 4 repeats row 0's pair
  assert.deepEqual(errors, [
    { field: 'place', row: 2, text: '請填寫資料' },
    { field: 'tl', row: 4, text: '佮第 1 个詞仝款' },
  ]);
  assert.deepEqual(entries.map((e) => [e.row, e.entry.hanji, e.entry.accents, e.entry.place]), [
    [0, '水', ['宜蘭偏漳腔'], ''],
    [3, '水', ['其他'], '鹿港'],
  ]);
  // an accent ticked with no Tâi-lô is not blank; a shared Hanji error is reported once, with no row
  const bad = await checkBatch({ hanji: '' }, [
    { tl: '', accents: ['宜蘭偏漳腔'], place: '' },
    { tl: 'suí', accents: [], place: '' },
  ]);
  assert.deepEqual(bad.errors, [
    { field: 'hanji', text: '漢字、日語：有袂當用 ê 特殊字元' },
    { field: 'tl', row: 0, text: '請填寫資料' },
  ]);
});

test('one word list: search order (exact, prefix, rest) and the card-page lookups', () => {
  const itaigi = (key, hanji, tl, tags, names) => ({
    key, hanji, tl, attestations: [{ ...accentEntry(), hanji: undefined, tl: undefined, tags, contributor: 'taigikeyboard', contributor_id: 241070258, source: 'itaigi', credits: names }],
  });
  const index = indexRows([
    ...groupEntries([{ key: KEY, entry: accentEntry() }]),
    itaigi('k1', '青花', 'tshenn-hue/tshinn-hue', ['食食', '植物'], ['阿明']),
    itaigi('k2', '花蕊', 'hue-luí', ['植物'], ['阿明', '阿珠']),
    itaigi('k3', '花', 'hue', ['植物'], ['阿珠']),
    itaigi('k4', '𤺪呢', 'siān-neh', ['心情'], ['阿明']),
  ]);
  const hanji = (query) => searchRows(index, query).map((r) => r.hanji);
  assert.deepEqual(hanji('花'), ['花', '花蕊', '青花']);
  assert.deepEqual(hanji('hue'), ['花', '花蕊', '青花']);
  // a later variant typed in full, and the whole slash-joined reading, are exact matches
  assert.deepEqual(hanji('tshinn-hue'), ['青花']);
  assert.deepEqual(hanji('tshenn-hue/tshinn-hue'), ['青花']);
  // syllable breaks optional: typed run together, a variant is exact, a later syllable a match
  assert.deepEqual(hanji('tshinnhue'), ['青花']);
  assert.deepEqual(hanji('hueluí'), ['花蕊']);
  assert.deepEqual(hanji('sianne'), ['𤺪呢']);
  assert.deepEqual(hanji('八'), ['八']);
  assert.deepEqual(hanji(' '), []);

  // a tag's page: every row whose attestations carry the tag
  assert.deepEqual(wordsWithTag(index, '植物').map((r) => r.hanji), ['青花', '花蕊', '花']);
  assert.deepEqual(wordsWithTag(index, '食食').map((r) => r.hanji), ['八', '青花']);
  assert.deepEqual(wordsWithTag(index, '夜市仔'), []);
  // an official reading's tags put it on the tag's page; `official: false` leaves them out
  const officialRow = { key: 'o1', hanji: '九', tl: 'káu', official: { sources: [], accents: [], tags: ['形容'] }, attestations: [] };
  assert.deepEqual(wordsWithTag([officialRow], '形容'), [officialRow]);
  assert.deepEqual(wordsWithTag([officialRow], '形容', { official: false }), []);
  // a word's page: matched by the key's normalization, so other case or spacing still finds it
  assert.deepEqual(wordsSpelled(index, '花', 'hue').map((r) => r.key), ['k3']);
  assert.deepEqual(wordsSpelled(index, '八', 'Pueh').map((r) => r.key), [KEY]);
  assert.deepEqual(wordsSpelled(index, '花', 'hoe'), []);
  // a contributor's page: GitHub logins and iTaigi names alike, never the organisation account
  assert.deepEqual(wordsByContributor(index, 'octocat').map((r) => r.key), [KEY]);
  assert.deepEqual(wordsByContributor(index, '阿明').map((r) => r.hanji), ['青花', '花蕊', '𤺪呢']);
  assert.deepEqual(wordsByContributor(index, '阿珠').map((r) => r.hanji), ['花蕊', '花']);
  assert.deepEqual(wordsByContributor(index, 'taigikeyboard'), []);
});

test('headwordGroups: a picked reading brings its headword’s other readings, placed where it first appears', () => {
  const row = (key, tl, headword) => ({ key, hanji: '出來', tl, ...(headword && { headword }), attestations: [{ contributor: 'octocat' }] });
  const rows = [row('a1', 'tshuaih'), row('b2', 'tshaih', 'a1'), row('c3', 'tshut-lâi'), row('d4', 'tshuah', 'a1')];
  const keys = (groups) => groups.map((group) => group.map((r) => r.key));
  // a picked later reading pulls in the headword's first one; a headword is listed once
  assert.deepEqual(keys(headwordGroups([rows[2], rows[1], rows[0]], rows)), [['c3'], ['a1', 'b2', 'd4']]);
  assert.deepEqual(keys(headwordGroups([], rows)), []);
  assert.equal(joinTarget(rows[1]), 'entries/octocat/b2.json');
  // an official row follows its official reading
  assert.equal(joinTarget({ ...rows[1], official: { sources: [], accents: [] } }), 'official/b2');
});

test('headwordGroups: the 教典 詞目\'s own reading leads its card, the rest keep their order', () => {
  const official = (main) => ({ sources: [{ source: 'kautian', id: '12657' }], accents: [], tags: [], ...(main && { main }) });
  const rows = [
    { key: 'kere', hanji: '雞', tl: 'kere', headword: 'h', official: official(false), attestations: [{ contributor: 'octocat' }] },
    { key: 'kue', hanji: '雞', tl: 'kue', headword: 'h', official: official(false), attestations: [] },
    { key: 'ke', hanji: '雞', tl: 'ke', headword: 'h', official: official(true), attestations: [] },
  ];
  assert.deepEqual(headwordGroups([rows[1]], rows)[0].map((r) => r.key), ['ke', 'kere', 'kue']);
  // the rows themselves are left in search.json's order
  assert.deepEqual(rows.map((r) => r.key), ['kere', 'kue', 'ke']);
});

test('headwordGroups: a reading another word’s 語音差異 shares shows on that word’s card, after its own readings', () => {
  const official = (accents, otherAccents) => ({ sources: [{ source: 'kautian', id: '14664' }], accents, ...(otherAccents && { otherAccents }) });
  const others = [{ headword: 'h811', source: 'kautian', id: '811', accents: ['宜蘭偏漳腔'] }, { headword: 'nocard', source: 'kautian', id: '5953', accents: ['臺北偏泉腔'] }];
  const rows = [
    { key: 'moo', hanji: '毛', tl: 'moo', headword: 'h14664', official: official([], others), attestations: [{ contributor: 'octocat' }] },
    { key: 'mng', hanji: '毛', tl: 'mn̂g', headword: 'h811', official: official(['鹿港偏泉腔']), attestations: [] },
  ];
  const [[mng, view]] = headwordGroups([rows[1]], rows);
  assert.equal(mng, rows[1]);
  // the view row names 811 only: its accents, its source, none of 14664's community details
  assert.deepEqual([view.key, view.headword, view.official, view.attestations], ['moo', 'h811', { sources: [{ source: 'kautian', id: '811' }], accents: ['宜蘭偏漳腔'] }, []]);
  // 14664's own card is unchanged; a headword with no reading of its own gets no card
  assert.deepEqual(headwordGroups([rows[0]], rows), [[rows[0]]]);
});

test('a credited name credits the word; the login page still lists it', () => {
  const index = indexRows(groupEntries([{ key: KEY, entry: { ...accentEntry(), credits: ['阿明'] } }]));
  assert.deepEqual(wordsByContributor(index, '阿明').map((r) => r.key), [KEY]);
  assert.deepEqual(wordsByContributor(index, 'octocat').map((r) => r.key), [KEY]);
});

test('contributorIndex: who the 貢獻者 page lists, most words first, each name linking a page that lists that many', () => {
  const attestation = (fields) => ({ ...accentEntry(), hanji: undefined, tl: undefined, contributor: 'taigikeyboard', contributor_id: 241070258, ...fields });
  const row = (key, ...attestations) => ({ key, hanji: key, tl: key, attestations });
  const rows = indexRows([
    row('k1', attestation({ source: 'itaigi', credits: ['阿明', '匿名'] })),
    row('k2', attestation({ source: 'itaigi', credits: ['阿明', '阿珠'] })),
    // a credited name on the shared account; octocat edited it
    row('k3', attestation({ credits: ['實齋'], editors: [{ login: 'octocat', id: 1 }] })),
    // one row, two attestations naming 阿明: counted once
    row('k4', attestation({ source: 'itaigi', credits: ['阿明'] }), attestation({ contributor: 'luke', contributor_id: 2 })),
    // luke again behind a credited name: luke's page lists it too, 阿珠's too
    row('k5', attestation({ contributor: 'luke', contributor_id: 2, credits: ['阿珠'] })),
  ]);
  const index = contributorIndex(rows);
  // trace: site = luke (k4 k5), 阿珠 (k5 credited name, k2 iTaigi), octocat (k3 editor), 實齋 (k3);
  // itaigi = 阿明 (k1 k2 k4); 匿名 and taigikeyboard (only behind 實齋) never
  // ties by name, zh-Hant-TW order: Han before Latin
  assert.deepEqual(index.site, [{ name: '阿珠', count: 2 }, { name: 'luke', count: 2 }, { name: '實齋', count: 1 }, { name: 'octocat', count: 1 }]);
  assert.deepEqual(index.itaigi, [{ name: '阿明', count: 3 }]);
  for (const { name, count } of [...index.site, ...index.itaigi]) assert.equal(wordsByContributor(rows, name).length, count, name);
});

test('routes: tag and word pages round-trip, anything else is the homepage', () => {
  // #/submit offers the two forms (roadmap § Two submission forms)
  assert.deepEqual(parseRoute('#/submit'), { page: 'submit', form: null });
  assert.deepEqual(parseRoute('#/submit/word'), { page: 'submit', form: 'word' });
  assert.deepEqual(parseRoute('#/submit/accent'), { page: 'submit', form: 'accent' });
  assert.deepEqual(parseRoute('#/submit/other'), { page: 'home' });
  assert.deepEqual(parseRoute('#/search'), { page: 'search' });
  assert.deepEqual(parseRoute('#/mine'), { page: 'mine' });
  assert.deepEqual(parseRoute('#/contributors'), { page: 'contributors' });
  assert.deepEqual(parseRoute(editRoute('octocat', KEY)), { page: 'edit', login: 'octocat', key: KEY });
  assert.deepEqual(parseRoute(attestRoute(KEY)), { page: 'attest', key: KEY });
  assert.deepEqual(parseRoute(addReadingRoute(KEY)), { page: 'add', key: KEY });

  for (const hash of ['#/attest/-bad-/0123456789abcdef', '#/add/octocat/xyz', '#/attest/octocat']) assert.deepEqual(parseRoute(hash), { page: 'home' });
  // only a login and a 16-hex key make an edit route
  for (const hash of ['#/edit/octocat/xyz', '#/edit/-bad-/0123456789abcdef', '#/edit/../0123456789abcdef']) assert.deepEqual(parseRoute(hash), { page: 'home' });
  // the 說明 page is gone (2026-11-26): its old link lands on the homepage
  assert.deepEqual(parseRoute('#/about'), { page: 'home' });
  assert.deepEqual(parseRoute(tagRoute('𨑨迌')), { page: 'tag', tag: '𨑨迌' });
  assert.deepEqual(parseRoute(contributorRoute('阿明')), { page: 'contributor', name: '阿明' });
  // a "/" inside a reading stays inside the tl part
  assert.deepEqual(parseRoute(wordLink('青花', 'tshenn-hue/tshinn-hue')), { page: 'word', hanji: '青花', tl: 'tshenn-hue/tshinn-hue' });
  // community words may have no Hanji
  assert.deepEqual(parseRoute(wordLink('', 'pueh')), { page: 'word', hanji: '', tl: 'pueh' });
  for (const hash of ['', '#/', '#/tag/', '#/tag/%E0', '#/word/x', '#/nothing']) assert.deepEqual(parseRoute(hash), { page: 'home' });
});

test('routes: a reference word round-trips, Hanji or not', () => {
  assert.deepEqual(parseRoute(refRoute('阿母', 'a-bó')), { page: 'ref', hanji: '阿母', tl: 'a-bó' });
  assert.deepEqual(parseRoute(refRoute('', 'ā-khú-lih')), { page: 'ref', hanji: '', tl: 'ā-khú-lih' });
  for (const hash of ['#/ref/x', '#/ref/阿母/', '#/ref/%E0/a']) assert.deepEqual(parseRoute(hash), { page: 'home' });
});

test('reference rows (no key) search and spell like the site\'s own', () => {
  // packed as dist/reference.json holds them (lib/reference.js)
  const index = indexRows([['阿母', 'a-bó', 'taihoa'], ['', 'a-bú', 'taihoa'], ['', 'Bí-nâ-tsháu', 'sitbut']].map(unpackReferenceRow));
  assert.deepEqual(searchRows(index, 'a').map((r) => r.tl), ['a-bó', 'a-bú']);
  assert.deepEqual(searchRows(index, '母').map((r) => r.tl), ['a-bó']);
  assert.deepEqual(wordsSpelled(index, '', 'bí nâ tsháu').map((r) => r.source), ['sitbut']);
});

test('parseWordLabel reads a discussion title back into the word', () => {
  for (const word of [
    { hanji: '等路', tl: 'tán-lōo' },
    { hanji: '欲死袂死  欲活袂活', tl: 'beh-sí-bē-sí beh-ua̍h-bē-ua̍h' },
    { hanji: 'bá 仔', tl: 'bá-á' },
    { hanji: 'idol', tl: 'Ái-tòo' },
    { hanji: '', tl: 'a-bú' },
  ]) assert.deepEqual(parseWordLabel(wordLabel(word)), word);
});

test('routes: 問問題 carries what 揣詞 searched for; a question is its discussion number', () => {
  assert.equal(questionsRoute('  '), '#/questions');
  assert.deepEqual(parseRoute(questionsRoute(' 鵝卵石 a+b ')), { page: 'questions', ask: '鵝卵石 a+b' });
  assert.deepEqual(parseRoute('#/questions'), { page: 'questions', ask: '' });
  assert.deepEqual(parseRoute(questionRoute(12)), { page: 'question', number: 12 });
  for (const hash of ['#/questions/0', '#/questions/012', '#/questions/x', '#/questions/1234567890', '#/questions/']) assert.deepEqual(parseRoute(hash), { page: 'home' });
});

test('strings: every language has every key; issues and tags follow the language', (context) => {
  context.after(() => setLanguage('nan'));
  for (const lang of ['ja', 'en']) assert.deepEqual(Object.keys(STRINGS[lang]).sort(), Object.keys(STRINGS.nan).sort(), lang);
  const issues = checkForm({ tl: 'pueh', tags: ['food!'] }).issues;
  setLanguage('en');
  assert.deepEqual(describeIssues(issues), [{ field: 'tags', text: 'Tags: "food!" only Hanji, kana, Tâi-lô letters and "-"' }]);
  assert.equal(t('home.date', { month: 11, day: 27 }), '11/27');
  setLanguage('nan');
  assert.equal(t('home.date', { month: 11, day: 27 }), '11月27日');
  setLanguage('en');
  // site tags get labels, a contributor's own tag keeps its name
  assert.deepEqual(['食食', '夜市仔'].map(tagLabel), ['Food', '夜市仔']);
  setLanguage('ja');
  assert.equal(tagLabel('𨑨迌'), '遊び');
  // an unknown stored value falls back to Taiwanese
  setLanguage('xx');
  assert.equal(tagLabel('食食'), '食食');
});

test('searchTags matches a tag by name, ja / en label or tl, and contributors own tags by name', () => {
  const tagged = [{ attestations: [{ tags: ['身軀', '阿公 ê 話'] }] }];
  assert.deepEqual(searchTags(tagged, '身軀'), ['身軀']);
  // the group by substring, its children by a label the query starts: 肢體 is Body movements
  assert.deepEqual(searchTags(tagged, 'body'), ['身軀', '肢體']);
  assert.deepEqual(searchTags(tagged, '病気'), ['病疼']);
  assert.deepEqual(searchTags(tagged, 'tshit'), ['𨑨迌']);
  assert.deepEqual(searchTags(tagged, 'kesi'), ['家私']);
  assert.deepEqual(searchTags(tagged, '阿公'), ['阿公 ê 話']);
  // exact first: 動物 itself before 植物 (both contain 物)
  assert.deepEqual(searchTags(tagged, '動物'), ['動物']);
  // 食食 too: its ja label 食べ物 holds 物
  assert.deepEqual(searchTags(tagged, '物').slice(0, 3), ['食食', '動物', '植物']);
  assert.deepEqual(searchTags(tagged, ' '), []);
  // children only by a start of their name, label or Tâi-lô: 類 ends 魚類, 鳥類 and 球類, so none
  assert.deepEqual(searchTags(tagged, '魚'), ['魚類']);
  assert.deepEqual(searchTags(tagged, '類'), []);
  assert.deepEqual(searchTags(tagged, 'iakiu'), ['野球']);
  assert.deepEqual(searchTags(tagged, 'Pets'), ['寵物']);
});

test('two-level tags: a group page holds its children, a row drops a group beside its child', () => {
  const row = (key, tags, officialTags = []) => ({ key, hanji: key, tl: 'a', official: { sources: [], accents: [], tags: officialTags }, attestations: [{ tags }] });
  const rows = [row('r1', ['工具']), row('r2', ['家私']), row('r3', [], ['衫仔褲']), row('r4', ['夜市仔'])];
  assert.deepEqual(wordsWithTag(rows, '家私').map((r) => r.key), ['r1', 'r2']);
  assert.deepEqual(wordsWithTag(rows, '工具').map((r) => r.key), ['r1']);
  assert.deepEqual(wordsWithTag(rows, '穿插').map((r) => r.key), ['r3']);
  assert.deepEqual(wordsWithTag(rows, '穿插', { official: false }), []);
  // a contributor's group beside the official line's child: the child says it
  assert.deepEqual(rowTags(row('r5', ['家私', '夜市仔'], ['工具'])), ['夜市仔', '工具']);
  // a group beside another group's child stays (車站 is under 交通)
  assert.deepEqual(rowTags(row('r6', [], ['車站', '地號名'])), ['車站', '地號名']);
});

test('searchEquivalents: equal, then starting, then holding the query, in row order, per language, case-free; skipped headwords left out', () => {
  const row = (key, equivalents) => ({ key, hanji: key, tl: 'a', attestations: [], ...(equivalents && { equivalents }) });
  const rows = [row('k1', { zh: ['大嘴巴'] }), row('k2', { zh: ['嘴巴', '口'], en: ['Mouth'] }), row('k3', { zh: ['嘴巴子'] }), row('k4'), row('k5', { zh: ['嘴'], en: ['big mouth'] })];
  const keys = (found) => found.map((f) => [f.row.key, f.values.join('、')]);
  assert.deepEqual(keys(searchEquivalents(rows, ' 嘴巴 ', { lang: 'zh' })), [['k2', '嘴巴'], ['k3', '嘴巴子'], ['k1', '大嘴巴']]);
  assert.deepEqual(keys(searchEquivalents(rows, '嘴巴', { lang: 'zh', skip: new Set(['k2']) })), [['k3', '嘴巴子'], ['k1', '大嘴巴']]);
  assert.deepEqual(keys(searchEquivalents(rows, '嘴巴', { lang: 'zh', limit: 1 })), [['k2', '嘴巴']]);
  // English as written, matched case-free: Mouth equals mouth, so it leads
  assert.deepEqual(keys(searchEquivalents(rows, 'mouth', { lang: 'en' })), [['k2', 'Mouth'], ['k5', 'big mouth']]);
  assert.deepEqual(searchEquivalents(rows, 'mouth', { lang: 'ja' }), []);
  assert.deepEqual(searchEquivalents(rows, '', { lang: 'zh' }), []);
});

test('a word page address: toneless Tâi-lô and the key\'s start, cut at a syllable; the key reads back', () => {
  const key = '0123456789abcdef';
  assert.equal(wordPath({ tl: 'hòo-sù-kóng', key }), 'word/hoo-su-kong-01234567');
  assert.equal(wordPath({ tl: '--Khih--lih, a/b.', key }), 'word/khih-lih-a-b-01234567');
  assert.equal(wordPath({ tl: '食', key }), 'word/01234567');
  // trace: 15 × "tsiah-" = 90; the last "-" at or before 60 is at 59 → ten syllables
  assert.equal(wordPath({ tl: Array(15).fill('tsia̍h').join(' '), key }), `word/${'tsiah-'.repeat(10)}01234567`);
  for (const path of ['/dict/word/hoo-su-kong-01234567', '/word/01234567.html', '/dict/word/hoo-01234567/']) assert.equal(pageKeyOf(path), '01234567');
  for (const path of ['/word/%E9%A3%9F.html', '/tags/a-01234567', '/word/a-0123456']) assert.equal(pageKeyOf(path), null);
});

test('a card\'s page keeps its address when a reading joins ahead of the one it was named by', () => {
  const founder = { key: 'f'.repeat(16), tl: 'gô' };
  const joined = { key: 'a'.repeat(16), tl: 'giâ', headword: founder.key };
  assert.equal(wordRoute([joined, founder]), wordRoute([founder]));
  const official = { key: 'b'.repeat(16), tl: 'kín', headword: 'e'.repeat(16), official: { main: true } };
  assert.equal(wordRoute([{ ...joined, headword: official.headword }, official]), 'word/kin-bbbbbbbb');
});

test('index.html preloads the word files exactly on the routes whose page draws from every word at once', async () => {
  const { readFile } = await import('node:fs/promises');
  const page = await readFile(new URL('../site/index.html', import.meta.url), 'utf8');
  const source = page.match(/if \((\/\^#.*?\/)\.test\(location\.hash\)\)/)[1];
  const preloads = new Function(`return ${source}`)();
  // the pages that call loadRows as they render (site/app.js, submit-page.js readingPage)
  const drawing = new Set(['search', 'tag', 'contributor', 'contributors', 'attest', 'add', 'etymology']);
  const key = 'a'.repeat(16);
  const hashes = ['', '#/', '#/search', '#/search/x', '#/word/喙/tshuì', '#/word', '#/word/a', '#/tag/動物', '#/tag/', '#/contributor/octocat', '#/contributor', '#/contributors', '#/contributors/x',
    `#/attest/${key}`, `#/add/${key}`, `#/etymology/${key}`, '#/mine', `#/edit/octocat/${key}`, '#/submit', '#/submit/accent', '#/questions', '#/ref/喙/tshuì'];
  for (const hash of hashes) assert.equal(preloads.test(hash), drawing.has(parseRoute(hash).page), hash);
});

test('accents show as their region, once each, a typed place too', () => {
  assert.equal(accentList(['鹿港偏泉腔', '宜蘭偏漳腔', '臺南混合腔', '宜蘭', '永靖腔', '泉腔', '其他']), '鹿港、宜蘭、臺南、永靖、泉腔、其他');
  assert.equal(accentList([]), '');
});
