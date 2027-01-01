import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accentEntry, KEY } from './fixtures.js';

// Renders word cards (site/cards.js) against a minimal in-memory DOM: enough elements, attributes
// and text to read back what a card shows.

class FakeElement {
  constructor(tag) {
    this.tag = tag;
    this.attributes = {};
    this.children = [];
    this.style = {};
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  append(...nodes) {
    this.children.push(...nodes);
  }
  replaceChildren(...nodes) {
    this.children = nodes;
  }
  after() {}
  addEventListener(type, listener) {
    (this.listeners ??= {})[type] = listener;
  }
  get textContent() {
    return this.children.map((child) => (typeof child === 'string' ? child : child.textContent)).join('');
  }
  // every element below this one, depth first
  *walk() {
    for (const child of this.children) {
      if (typeof child === 'string') continue;
      yield child;
      yield* child.walk();
    }
  }
}

globalThis.document = {
  baseURI: 'https://taigikeyboard.tw/community-dictionary/',
  createElement: (tag) => new FakeElement(tag),
  createElementNS: (_, tag) => new FakeElement(tag),
  getElementById: () => new FakeElement('div'),
  documentElement: new FakeElement('html'),
};
globalThis.location = { origin: 'https://taigikeyboard.tw', pathname: '/community-dictionary/', hash: '#/' };
globalThis.localStorage = { getItem: () => null, setItem: () => {} };
globalThis.IntersectionObserver = class {
  observe() {}
  disconnect() {}
};

// the page's one player: records what it was asked to play
const played = [];
globalThis.Audio = class {
  play() {
    played.push(this.src);
    return Promise.resolve();
  }
};

const { cardList, referenceCard } = await import('../site/cards.js');
const { audioKey } = await import('../lib/audio.js');

const attestation = (fields) => {
  const { hanji, tl, ...rest } = { ...accentEntry(), ...fields };
  return rest;
};

// `rows`: one search.json row, or the readings of one headword
function renderCard(rows, user = null) {
  const list = new FakeElement('div');
  cardList(list, [[rows].flat()], { headword: true, user });
  const card = list.children[0];
  const all = (name) => [...card.walk()].filter((el) => el.attributes.class === name);
  const byClass = (name) => all(name)[0];
  const linksTo = (prefix) => [...card.walk()].filter((el) => el.attributes.href?.startsWith(prefix)).map((el) => el.attributes.href);
  return { card, all, byClass, linksTo, edit: [...card.walk()].find((el) => el.attributes.href?.startsWith('#/edit/')) };
}

test('a community card credits the GitHub login and offers 修改', () => {
  const { byClass, edit } = renderCard({ key: KEY, hanji: '八', tl: 'pueh', attestations: [attestation({})] });
  assert.match(byClass('card-credit').textContent, /octocat/);
  assert.doesNotMatch(byClass('card-credit').textContent, /iTaigi/);
  assert.equal(edit.attributes.href, `#/edit/octocat/${KEY}`);
});

test('an iTaigi card credits its iTaigi contributors, links iTaigi, lists editors and offers 修改', () => {
  const row = {
    key: KEY,
    hanji: '青花',
    tl: 'tshenn-hue',
    attestations: [attestation({ contributor: 'taigikeyboard', contributor_id: 241070258, source: 'itaigi', credits: ['阿明'], editors: [{ login: 'octocat', id: 583231 }] })],
  };
  const { byClass, edit } = renderCard(row);
  const credit = byClass('card-credit').textContent;
  assert.match(credit, /阿明/);
  assert.match(credit, /iTaigi/);
  assert.match(credit, /octocat/);
  assert.doesNotMatch(credit, /taigikeyboard/);
  assert.equal(edit.attributes.href, `#/edit/taigikeyboard/${KEY}`);
});

test('a headword card holds each reading with its own 阮遮嘛按呢講, then 加一个讀音', () => {
  const tshuaih = { key: KEY, hanji: '出來', tl: 'tshuaih', attestations: [attestation({ provenance: 'heard' })] };
  const tshaih = { key: 'b'.repeat(16), hanji: '出來', tl: 'tshaih', headword: KEY, attestations: [attestation({ contributor: 'someone', contributor_id: 1 })] };
  const { all, linksTo } = renderCard([tshuaih, tshaih]);
  assert.equal(all('card-reading').length, 2);
  // one card title for the headword; each reading on its own line
  assert.equal(all('card-hanji').length, 1);
  assert.deepEqual(all('card-readings').map((el) => el.textContent), ['tshuaih', 'tshaih']);
  // 阮遮嘛按呢講 names each reading by its key; 加一个讀音 the first reading
  assert.deepEqual(linksTo('#/attest/'), [`#/attest/${KEY}`, `#/attest/${'b'.repeat(16)}`]);
  assert.deepEqual(linksTo('#/add/'), [`#/add/${KEY}`]);
  // the byline says how its contributor knows the word, when they said
  assert.match(all('card-credit')[0].textContent, /octocat（聽人講過）/);
  assert.doesNotMatch(all('card-credit')[1].textContent, /（/);
  // a later reading of the same Hanji names only its Tâi-lô, kept in sight with the 台羅 switch off
  assert.equal(all('result-tl tl').length, 1);
  assert.equal(all('reading-hanji').length, 0);
});

test('a later reading written with other Hanji names them', () => {
  const first = { key: KEY, hanji: '鵝卵石', tl: 'gô-nn̄g-tsio̍h', attestations: [attestation({})] };
  const variant = { key: 'c'.repeat(16), hanji: '鵝蛋石', tl: 'gô-nn̄g-tsio̍h', headword: KEY, attestations: [attestation({})] };
  const { all } = renderCard([first, variant]);
  assert.deepEqual(all('reading-hanji').map((el) => el.textContent), ['鵝蛋石']);
});

test('one’s own reading offers 修改 instead of 阮遮嘛按呢講', () => {
  const { linksTo } = renderCard({ key: KEY, hanji: '八', tl: 'pueh', attestations: [attestation({})] }, { id: 583231, login: 'octocat' });
  assert.deepEqual(linksTo('#/attest/'), []);
  assert.deepEqual(linksTo('#/edit/'), [`#/edit/octocat/${KEY}`]);
});

test('an official reading lists its accents with the rest and its sources in the byline, whose 修改 edits it', () => {
  const official = { sources: [{ source: 'kautian', id: '49' }, { source: 'stti', id: '100001-1' }], accents: ['鹿港偏泉腔'] };
  const alone = { key: KEY, hanji: '八', tl: 'pueh', headword: 'f'.repeat(16), official, attestations: [] };
  const attested = { key: 'b'.repeat(16), hanji: '八', tl: 'peh', headword: 'f'.repeat(16), official, attestations: [attestation({ contributor: 'someone', contributor_id: 1, accents: ['臺北偏泉腔', '鹿港偏泉腔'] })] };
  const { all, linksTo } = renderCard([alone, attested]);
  assert.match(all('card-details')[0].textContent, /腔口鹿港(?!偏)/);
  // the dictionary's accents come first, each accent once
  assert.match(all('card-details')[1].textContent, /腔口鹿港、臺北(?!、|偏)/);
  // the official-only reading's byline is its sources alone; the attested one names them after its contributor
  assert.equal(all('card-credit')[0].textContent, '教典 · 術語');
  assert.match(all('card-credit')[1].textContent, /someone.* · 教典 · 術語$/);
  assert.deepEqual(linksTo('https://sutian'), ['https://sutian.moe.edu.tw/zh-hant/su/49/', 'https://sutian.moe.edu.tw/zh-hant/su/49/']);
  // the attested reading's 修改 edits the attestation, the official one's the official reading
  assert.deepEqual(linksTo('#/edit-official/'), [`#/edit-official/${KEY}`]);
  assert.deepEqual(linksTo('#/edit/'), [`#/edit/someone/${'b'.repeat(16)}`]);
  assert.deepEqual(linksTo('#/attest/'), [`#/attest/${KEY}`, `#/attest/${'b'.repeat(16)}`]);
});

test('an official reading credits its dictionaries, not the names imported with it nor iTaigi', () => {
  const official = { sources: [{ source: 'kautian', id: '4524' }], accents: [] };
  const imported = attestation({ contributor: 'taigikeyboard', contributor_id: 241070258, source: 'itaigi', credits: ['匿名', '阿明'], editors: [{ login: 'editor', id: 2 }] });
  const listed = attestation({ contributor: 'luke871016', contributor_id: 3, source: 'luke871016' });
  const site = attestation({ contributor: 'someone', contributor_id: 1, editors: [{ login: 'fixer', id: 4 }] });
  const shared = renderCard({ key: KEY, hanji: '阿母', tl: 'a-bú', official, attestations: [imported, listed, site] });
  // the site contributor and their editor stay; the imports' names, editors and the iTaigi link give way to 教典
  assert.match(shared.byClass('card-credit').textContent, /^貢獻者：someone · 修改：fixer · 教典$/);
  // a reading only imports attest has its sources alone
  const imports = renderCard({ key: KEY, hanji: '阿母', tl: 'a-bú', official, attestations: [imported, listed] });
  assert.equal(imports.byClass('card-credit').textContent, '教典');
});

test('a byline never names 匿名: beside a named contributor or alone', () => {
  const itaigi = (credits) => attestation({ contributor: 'taigikeyboard', contributor_id: 241070258, source: 'itaigi', credits });
  const both = renderCard({ key: KEY, hanji: '安親班', tl: 'an-tshin-pan', attestations: [itaigi(['匿名', '潘科元'])] });
  assert.match(both.byClass('card-credit').textContent, /^貢獻者：潘科元 · iTaigi$/);
  assert.doesNotMatch(both.byClass('card-credit').textContent, /匿名/);
  const alone = renderCard({ key: KEY, hanji: '安親班', tl: 'an-tshin-pan', attestations: [itaigi(['匿名'])] });
  assert.equal(alone.byClass('card-credit').textContent, 'iTaigi');
  // an editor of such a word keeps their credit
  const edited = renderCard({ key: KEY, hanji: '安親班', tl: 'an-tshin-pan', attestations: [attestation({ contributor: 'taigikeyboard', contributor_id: 241070258, source: 'itaigi', credits: ['匿名'], editors: [{ login: 'octocat', id: 583231 }] })] });
  assert.equal(edited.byClass('card-credit').textContent, '修改：octocat · iTaigi');
});

test('a reading whose byline repeats the one above it on the card shows none', () => {
  const itaigi = attestation({ contributor: 'taigikeyboard', contributor_id: 241070258, source: 'itaigi', credits: ['匿名'] });
  const khak = { key: KEY, hanji: '紅麴', tl: 'âng-khak', attestations: [itaigi] };
  const kiok = { key: 'b'.repeat(16), hanji: '紅麴', tl: 'âng-kiok', headword: KEY, attestations: [itaigi] };
  const other = { key: 'c'.repeat(16), hanji: '紅麴', tl: 'âng-khiok', headword: KEY, attestations: [attestation({})] };
  const { all } = renderCard([khak, kiok, other]);
  // the second reading's byline matches the first's and is left out; the third's differs
  assert.deepEqual(all('card-reading').map((section) => [...section.walk()].filter((el) => el.attributes.class === 'card-credit').length), [1, 0, 1]);
  assert.match(all('card-credit')[1].textContent, /octocat/);
});

test('a word page card labels a 俗唸作 reading and lists the official examples after the community’s', () => {
  const headword = 'f'.repeat(16);
  const main = { key: KEY, hanji: '危險', tl: 'guî-hiám', headword, official: { sources: [{ source: 'kautian', id: '2253' }], accents: [], tags: [] }, attestations: [attestation({ examples: [{ hanji: '真危險', tl: 'tsin guî-hiám' }] })] };
  const colloquial = { key: 'b'.repeat(16), hanji: '危險', tl: 'uî-hiám', headword, official: { sources: [{ source: 'kautian', id: '2253' }], accents: [], tags: [], variant: '俗唸作' }, attestations: [] };
  const list = new FakeElement('div');
  cardList(list, [[main, colloquial]], { headword: false, examples: new Map([[headword, [{ hanji: '足危險', tl: 'tsiok guî-hiám' }, { hanji: '真危險', tl: 'tsin guî-hiám' }]]]) });
  const card = list.children[0];
  const all = (name) => [...card.walk()].filter((el) => el.attributes.class === name);
  assert.deepEqual(all('reading-variant').map((el) => el.textContent), ['俗唸作']);
  // the first reading's 例句: the community's, then the official ones, each example once, one block each
  assert.deepEqual(all('example-hanji').map((el) => el.textContent), ['真危險', '足危險']);
  assert.deepEqual(all('example-tl').map((el) => el.textContent), ['tsin guî-hiám', 'tsiok guî-hiám']);
  assert.equal(all('card-details').length, 1);
});

test('a word page card shows its 華語 and English once, on its first reading, after the accents; never the note', () => {
  const headword = 'f'.repeat(16);
  const main = { key: KEY, hanji: '哼呻', tl: 'hainn-tshan', headword, attestations: [attestation({ note: '審查用' })] };
  // the card's equivalents ride on whichever row compile put them on (withEquivalents)
  const other = { key: 'b'.repeat(16), hanji: '哼呻', tl: 'hainn-tshun', headword, equivalents: { zh: ['抱怨', '埋怨'], en: ['complain'] }, attestations: [attestation({ contributor: 'someone', contributor_id: 1 })] };
  const list = new FakeElement('div');
  cardList(list, [[main, other]], { headword: false });
  const card = list.children[0];
  const terms = (details) => [...details.walk()].filter((el) => el.tag === 'dt' || el.tag === 'dd').map((el) => el.textContent);
  const details = [...card.walk()].filter((el) => el.attributes.class === 'card-details');
  const first = terms(details[0]);
  assert.deepEqual(first.slice(first.indexOf('華語'), first.indexOf('華語') + 4), ['華語', '抱怨、埋怨', '英語', 'complain']);
  assert.ok(!first.includes('說明') && !first.includes('審查用'));
  // the second reading's details (its attestation's own) carry no equivalents
  assert.ok(details.slice(1).every((d) => !terms(d).includes('華語')));
});

test('a loanword’s card shows its 詞源 and 加詞源; 近義 and 反義 link their words', () => {
  const headword = 'f'.repeat(16);
  const loan = { key: KEY, hanji: '切手', tl: 'tshiat-tshiú', headword, etymology: [['ja', '切手（きって）']], attestations: [attestation({ tags: ['外來語'] })] };
  const draw = (row, options) => {
    const list = new FakeElement('div');
    cardList(list, [[row]], { headword: false, ...options });
    return [...list.walk()];
  };
  const all = draw(loan, { relations: new Map([[headword, { synonyms: [['郵票', 'iû-phiò', 'c'.repeat(16)], ['', 'khit-teh', 'd'.repeat(16)]], antonyms: [] }]]) });
  const terms = all.filter((el) => el.tag === 'dt').map((el) => el.textContent);
  assert.ok(terms.includes('詞源') && terms.includes('近義') && !terms.includes('反義'));
  assert.ok(all.some((el) => el.tag === 'dd' && el.textContent === '日語 切手（きって）'));
  const hrefs = all.filter((el) => el.tag === 'a').map((el) => el.attributes.href);
  assert.ok(hrefs.includes('word/iu-phio-cccccccc'));
  assert.ok(hrefs.includes('word/khit-teh-dddddddd'));
  assert.ok(hrefs.includes(`#/etymology/${KEY}`));
  const plain = draw({ ...loan, etymology: undefined, attestations: [attestation({})] });
  assert.ok(!plain.some((el) => el.attributes?.href?.startsWith('#/etymology/')));
});

test('a word page card shows 教典’s 解說 on the reading 教典 credits, numbered when there are several', () => {
  const headword = 'f'.repeat(16);
  const community = { key: KEY, hanji: '莿桐', tl: 'tshì-tâng', headword, attestations: [attestation({})] };
  const official = { key: 'b'.repeat(16), hanji: '莿桐', tl: 'tshì-tông', headword, attestations: [], official: { sources: [{ source: 'kautian', id: '8917' }], accents: [], tags: [] } };
  const draw = (definitions) => {
    const list = new FakeElement('div');
    cardList(list, [[community, official]], { headword: false, definitions: new Map([[headword, definitions]]) });
    return [...list.walk()].filter((el) => el.attributes.class === 'card-reading').map((section) => [...section.walk()].filter((el) => el.tag === 'li' && el.textContent.includes('植物')).map((el) => el.textContent));
  };
  assert.deepEqual(draw([{ pos: '名詞', text: '喬木植物。' }]), [[], ['名詞喬木植物。']]);
  assert.deepEqual(draw([{ pos: '名詞', text: '喬木植物。' }, { pos: '', text: '植物名。' }]), [[], ['1.名詞喬木植物。', '2.植物名。']]);
});

test('a tag or contributor page card shows its 華語 too, from whichever row carries it', () => {
  const headword = 'f'.repeat(16);
  const main = { key: KEY, hanji: '哼呻', tl: 'hainn-tshan', headword, attestations: [attestation({})] };
  const other = { key: 'b'.repeat(16), hanji: '哼呻', tl: 'hainn-tshun', headword, equivalents: { zh: ['抱怨'] }, attestations: [attestation({ contributor: 'someone', contributor_id: 1 })] };
  const list = new FakeElement('div');
  cardList(list, [[main, other]], { headword: true });
  const terms = [...list.walk()].filter((el) => el.tag === 'dt' || el.tag === 'dd').map((el) => el.textContent);
  assert.deepEqual(terms.slice(terms.indexOf('華語'), terms.indexOf('華語') + 2), ['華語', '抱怨']);
});

test('only a reading with audio has the audio button after its Tâi-lô; a tap plays its file', async () => {
  const recorded = { key: KEY, hanji: '食', tl: 'Tsia̍h', audio: 'kautian', attestations: [attestation({})] };
  const silent = { key: 'b'.repeat(16), hanji: '食', tl: 'tsia̍h-á', headword: KEY, attestations: [attestation({ contributor: 'someone', contributor_id: 1 })] };
  const { all } = renderCard([recorded, silent]);
  const playButtons = all('card-readings').map((line) => line.children.flat().filter((el) => el?.attributes?.class === 'icon-button audio-button'));
  assert.deepEqual(playButtons.map((buttons) => buttons.length), [1, 0]);
  assert.equal(playButtons[0][0].attributes['aria-label'], 'Tsia̍h');
  // the digest settles some time after the card is drawn (a tap before it does nothing); then a
  // tap plays the sound's file, case folded
  for (let tries = 0; played.length === 0 && tries < 100; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 1));
    playButtons[0][0].listeners.click();
  }
  assert.deepEqual(played, [`https://audio.taigikeyboard.tw/${await audioKey('tsia̍h')}.mp3`]);
});

test('a synthesized reading is marked TTS beside its audio button; a recorded one is not', () => {
  const synthesized = { key: KEY, hanji: '食', tl: 'Tsia̍h', audio: 'tts', attestations: [attestation({})] };
  const recorded = { key: 'b'.repeat(16), hanji: '食', tl: 'tsia̍h-á', headword: KEY, audio: 'kautian', attestations: [attestation({ contributor: 'someone', contributor_id: 1 })] };
  const { all } = renderCard([synthesized, recorded]);
  const marks = all('card-readings').map((line) => [...line.walk()].filter((el) => el.attributes?.class === 'audio-tts').map((el) => el.textContent));
  assert.deepEqual(marks, [['TTS'], []]);
});

test('a reading no human recording covers offers the 提供錄音 issue form, the word filled in; a recorded one does not', () => {
  const synthesized = { key: KEY, hanji: '食', tl: 'Tsia̍h', audio: 'tts', attestations: [attestation({})] };
  const recorded = { key: 'b'.repeat(16), hanji: '食', tl: 'tsia̍h-á', headword: KEY, audio: 'kautian', attestations: [attestation({ contributor: 'someone', contributor_id: 1 })] };
  const silent = { key: 'c'.repeat(16), hanji: '食', tl: 'tsia̍h-pá', headword: KEY, attestations: [attestation({ contributor: 'other', contributor_id: 2 })] };
  const { all } = renderCard([synthesized, recorded, silent]);
  const links = all('card-readings').map((line) => [...line.walk()].filter((el) => el.attributes?.class === 'icon-button record-button'));
  assert.deepEqual(links.map((found) => found.length), [1, 0, 1]);
  const url = new URL(links[0][0].attributes.href);
  assert.equal(url.searchParams.get('template'), 'recording.yml');
  assert.equal(url.searchParams.get('word'), '食 Tsia̍h');
  assert.equal(url.searchParams.get('title'), 'recording: 食 Tsia̍h');
  assert.match(url.searchParams.get('page'), /\/community-dictionary\/word\/tsiah-0a15ee4a$/);
  assert.equal(links[0][0].attributes['aria-label'], '提供錄音');
});

test('a card\'s 回報 link opens the report form with the word, its entry and its page filled in', () => {
  const { all } = renderCard([{ key: KEY, hanji: '食', tl: 'Tsia̍h', attestations: [attestation({})] }]);
  const report = all('card-actions').flatMap((actions) => [...actions.walk()]).find((el) => el.attributes?.['aria-label'] === '回報問題');
  const params = Object.fromEntries(new URL(report.attributes.href).searchParams);
  assert.deepEqual({ ...params, page: undefined }, { template: 'report.yml', title: 'report: 食 Tsia̍h', word: '食 Tsia̍h', source: `entry ${KEY}`, page: undefined });
  assert.match(params.page, /\/community-dictionary\/word\/tsiah-0a15ee4a$/);
});

test('a reference card names its dictionary by its short name (no licence), and offers 修改 but no report, attest or new reading', () => {
  const card = referenceCard({ key: KEY, hanji: '阿母', tl: 'a-bó', source: 'taihoa', poj: '', tps: 'ㄚ ㆠㄜˋ' });
  const links = [...card.walk()].filter((el) => el.attributes.href);
  assert.deepEqual(links.map((el) => [el.attributes.href, el.textContent, el.attributes.title]), [[`#/edit-official/${KEY}`, '', '修改'], ['http://ip194097.ntcu.edu.tw/ungian/soannteng/chil/Taihoa.asp', '台華', '台華線頂對照典']]);
  // copy (the word, the card's picture) and share only
  assert.deepEqual([...card.walk()].filter((el) => el.tag === 'button').map((el) => el.attributes['aria-label']), ['複製詞目', '複製圖片', '分享連結']);
});

test('a quoted 教典 例句 sits under the reading it was found for and names its 詞目, linked', () => {
  const headword = 'f'.repeat(16);
  const first = { key: KEY, hanji: '狗蟻', tl: 'káu-hiā', headword, attestations: [attestation({})] };
  const second = { key: 'b'.repeat(16), hanji: '狗蟻', tl: 'káu-hiǎ', headword, attestations: [attestation({})] };
  const list = new FakeElement('div');
  cardList(list, [[first, second]], { headword: false, examples: new Map([[headword, [{ hanji: '飼狗蟻', tl: 'tshī káu-hiǎ', id: '10', key: 'b'.repeat(16), word: '鯪鯉' }]]]) });
  const sections = [...list.children[0].walk()].filter((el) => el.attributes.class === 'card-reading');
  const inSection = (section, name) => [...section.walk()].filter((el) => el.attributes.class === name);
  assert.deepEqual(sections.map((section) => inSection(section, 'example-hanji').length), [0, 1]);
  const [source] = inSection(sections[1], 'example-source');
  assert.equal(source.textContent, '教典〈鯪鯉〉');
  assert.equal(source.attributes.href, 'https://sutian.moe.edu.tw/zh-hant/su/10/');
});

test('複製圖片 copies the whole card, so only its first reading carries the button', () => {
  const headword = 'f'.repeat(16);
  const first = { key: KEY, hanji: '狗蟻', tl: 'káu-hiā', headword, attestations: [attestation({})] };
  const second = { key: 'b'.repeat(16), hanji: '狗蟻', tl: 'káu-hiǎ', headword, attestations: [attestation({})] };
  const { all } = renderCard([first, second]);
  const labels = all('card-actions').map((actions) => [...actions.walk()].map((el) => el.attributes['aria-label']));
  assert.deepEqual(labels.map((of) => of.includes('複製圖片')), [true, false]);
});
