import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { entryKey } from '../lib/entry.js';
import { checkExamplesFile, checkOfficialEquivalentsFile, checkShard, EXAMPLES_PATH, findReading, officialHeadword, serializeExamples, serializeOfficialEquivalent, serializeReading, shardPath } from '../lib/official.js';
import { checkOfficial } from '../scripts/check-tree.js';
import { countErrors, gitBlobSha, kautianExamples, kautianReadings, kunggeReadings, mandarinList, mergeReadings, officialEquivalents, pairWords, readOdsSheets, slashReadings, sttiReadings, taigitvReadings } from '../scripts/import-official.js';

// Tests for the official snapshot: the importer's ODS reading and merge rules, and CI's shard check.

const ACCENT_HEADER = ['詞目id', '漢字', '鹿港偏泉腔', '三峽偏泉腔', '臺北偏泉腔', '宜蘭偏漳腔', '臺南混合腔', '高雄混合腔', '金門偏泉腔', '馬公偏泉腔', '新竹偏泉腔', '臺中偏漳腔'];
const sheets = (rows = {}) => ({
  詞目: [['詞目id', '詞目類型', '漢字', '羅馬字', '分類'], ...(rows.詞目 ?? [])],
  又唸作: [['詞目id', '漢字', '羅馬字'], ...(rows.又唸作 ?? [])],
  俗唸作: [['詞目id', '漢字', '羅馬字'], ...(rows.俗唸作 ?? [])],
  合音唸作: [['詞目id', '漢字', '羅馬字'], ...(rows.合音唸作 ?? [])],
  語音差異: [ACCENT_HEADER, ...(rows.語音差異 ?? [])],
  詞彙比較: [['華語詞目id', '華語詞目', '腔', '漢字', '羅馬字'], ...(rows.詞彙比較 ?? [])],
});

test('readOdsSheets: float cells give office:value, text cells their paragraphs', () => {
  const xml = '<table:table table:name="詞目"><table:table-row><table:table-cell office:value-type="string"><text:p>詞目id</text:p></table:table-cell></table:table-row>'
    + '<table:table-row><table:table-cell office:value="49" office:value-type="float"/><table:table-cell office:value-type="string"><text:p>A&amp;B<text:s text:c="2"/>c</text:p></table:table-cell></table:table-row></table:table>';
  assert.deepEqual(readOdsSheets(xml, ['詞目']), { 詞目: [['詞目id'], ['49', 'A&B  c']] });
  assert.throws(() => readOdsSheets(xml, ['語音差異']), /sheet 語音差異 is missing/);
});

test('readOdsSheets expands repeated cells, except an empty last one', () => {
  const cell = (text, repeat) => `<table:table-cell${repeat ? ` table:number-columns-repeated="${repeat}"` : ''}><text:p>${text}</text:p></table:table-cell>`;
  const empty = (repeat) => `<table:table-cell table:number-columns-repeated="${repeat}"/>`;
  const xml = `<table:table table:name="語音差異"><table:table-row>${cell('a')}${empty(2)}${cell('b', 2)}${empty(1000)}</table:table-row></table:table>`;
  assert.deepEqual(readOdsSheets(xml, ['語音差異']).語音差異, [['a', '', '', 'b', 'b', '']]);
});

test('kautianReadings: markers, "/" lists, 、 forms, accent cells, another word dropped', () => {
  const { readings, dropped } = kautianReadings(sheets({
    詞目: [['49', '主詞目', '八', '【白】peh/pueh'], ['5', '主詞目', '一【替】', 'tsi̍t'], ['7', '附錄', '甲、乙', 'kah'], ['8', '主詞目', '無', '']],
    又唸作: [['9', '草山', 'Iûnn-bîng-suann(陽明山)']],
    語音差異: [['49', '八', 'pueh', 'pueh', '', '', '', '', '', '', '', 'peh,pueh']],
  }));
  const short = readings.map(({ id, hanji, tl, accents }) => [id, hanji, tl, accents.join()]);
  assert.deepEqual(short, [
    ['49', '八', 'peh', ''],
    ['49', '八', 'pueh', ''],
    ['5', '一', 'tsi̍t', ''],
    ['7', '甲', 'kah', ''],
    ['8', '無', '', ''],
    ['49', '八', 'pueh', '鹿港偏泉腔'],
    ['49', '八', 'pueh', '三峽偏泉腔'],
    ['49', '八', 'peh', '臺中偏漳腔'],
    ['49', '八', 'pueh', '臺中偏漳腔'],
  ]);
  assert.deepEqual(dropped.map((d) => [d.hanji, d.reason]), [['草山', '又唸作: names another word']]);
});

test('kautianReadings refuses a changed sheet layout', () => {
  assert.throws(() => kautianReadings({ ...sheets(), 語音差異: [['詞目id', '漢字', '臺北偏泉腔']] }), /語音差異 columns/);
  assert.throws(() => kautianReadings({ ...sheets(), 又唸作: [['詞目id', '羅馬字', '漢字']] }), /又唸作 columns/);
  assert.throws(() => kautianReadings(sheets({ 詞彙比較: [['1', '醫院', '臺北腔', '病院', 'pīnn-īnn']] })), /詞彙比較 accent 臺北腔/);
});

test('taigitvReadings: one reading per pn, spelled as published', () => {
  const words = [{ id: 68, title: '拜登', pn: ['Pài-ting'] }, { id: 706, title: '粉腸（仔）', pn: ['hún-tn̂g(-á)', 'hún-tshiâng'] }];
  assert.deepEqual(taigitvReadings(words).map(({ id, hanji, tl }) => [id, hanji, tl]), [['68', '拜登', 'Pài-ting'], ['706', '粉腸（仔）', 'hún-tn̂g(-á)'], ['706', '粉腸（仔）', 'hún-tshiâng']]);
  assert.throws(() => taigitvReadings([{ id: '1', title: 'x', pn: [] }]), /scrape layout changed/);
});

test('pairWords: synonyms take their syllables in order, extra readings stay with a word', () => {
  assert.deepEqual(pairWords(['上游', '水頭', '溪頭'], ['siōng-iû', 'tsuí-thâu', 'khe-thâu']), [[0, 'siōng-iû'], [1, 'tsuí-thâu'], [2, 'khe-thâu']]);
  // a word of two Tâi-lô words; a letter run is one syllable
  assert.deepEqual(pairWords(['上下平分', 'N極'], ['siōng-hā', 'pîng-hun', 'N-ki̍k']), [[0, 'siōng-hā pîng-hun'], [1, 'N-ki̍k']]);
  assert.deepEqual(pairWords(['讀冊', '上學'], ['tha̍k-tsheh', 'tsiūnn-ha̍k', 'tsiūnn-o̍h']), [[0, 'tha̍k-tsheh'], [1, 'tsiūnn-ha̍k'], [1, 'tsiūnn-o̍h']]);
  assert.equal(pairWords(['受精卵', '有雄卵(家禽)'], ['siū-tsing-luán', 'ū-hîng-nn̄g']), null);
});

test('slashReadings: syllable alternatives pair by position', () => {
  assert.deepEqual(slashReadings('siū-jī/lī'), ['siū-jī', 'siū-lī']);
  assert.deepEqual(slashReadings('tik-pinn ê pin/pun-nn̂g-nâ-á'), ['tik-pinn ê pin-nn̂g-nâ-á', 'tik-pinn ê pun-nn̂g-nâ-á']);
  assert.deepEqual(slashReadings('tshê/tshuê-ke/kue'), ['tshê-ke', 'tshuê-kue']);
  assert.deepEqual(slashReadings('a/b/c-ke/kue'), null);
  assert.deepEqual(slashReadings('siū-jī/'), null);
  assert.deepEqual(slashReadings('a / b'), null);
  assert.deepEqual(slashReadings('a--ê/e'), ['a--ê', 'a--e']);
  assert.deepEqual(slashReadings('tshat-uánn'), ['tshat-uánn']);
});

test('kunggeReadings: Hanji and Tâi-lô of each word, tools tagged 工具', () => {
  const word = (id, hanji, tl, childTypeName) => ({ entriesBaseId: id, chineseCharacters: '', taiwaneseCharacters: hanji, romanizationSystem: tl, memo: 'x', childTypeName });
  const { readings, dropped } = kunggeReadings([
    word('A1001', '漆碗', 'tshat-uánn', '品名'),
    word('M1002', '壽字', 'siū-jī/lī', '工具'),
    word('W1003', '甲', 'a/b/c-d/e', '技法'),
    word('B1015', '熏吹；熏斗', 'hun-tshue; hun-táu', '工具'),
    word('B1016', '甲；乙', 'kah', '品名'),
  ]);
  assert.deepEqual(readings.map(({ id, hanji, tl, tags }) => [id, hanji, tl, tags]), [
    ['A1001', '漆碗', 'tshat-uánn', []],
    ['M1002', '壽字', 'siū-jī', ['工具']],
    ['M1002', '壽字', 'siū-lī', ['工具']],
    ['B1015-1', '熏吹', 'hun-tshue', ['工具']],
    ['B1015-2', '熏斗', 'hun-táu', ['工具']],
  ]);
  assert.deepEqual(dropped.map((d) => [d.id, d.reason]), [
    ['W1003', 'kungge: "/" alternatives do not pair'],
    ['B1016', 'kungge: Hanji and Tâi-lô list different numbers of words'],
  ]);
  assert.throws(() => kunggeReadings([{ entriesBaseId: 'A1' }]), /scrape layout changed/);
});

test('sttiReadings: one headword per word, one-word cells as written, the rest dropped', () => {
  const rows = [
    ['序號', '學科術語', '臺灣台語詞彙', '臺羅'],
    ['100083', '上游', '上游 水頭', 'siōng-iû tsuí-thâu'],
    ['100001', '110', '110', 'it it khòng'],
    ['103556', 'x', '受精卵 有雄卵(家禽)', 'siū-tsing-luán ū-hîng-nn̄g'],
  ];
  const { readings, dropped } = sttiReadings(rows);
  assert.deepEqual(readings.map(({ id, hanji, tl }) => [id, hanji, tl]), [['100083-1', '上游', 'siōng-iû'], ['100083-2', '水頭', 'tsuí-thâu'], ['100001-1', '110', 'it it khòng']]);
  assert.deepEqual(dropped.map((d) => [d.id, d.reason]), [['103556', 'stti: Hanji words and Tâi-lô do not pair']]);
  assert.throws(() => sttiReadings([['序號', '臺羅']]), /lacks 學科術語, 臺灣台語詞彙/);
  // the 學科術語 cell is the reading's Mandarin, whole
  assert.deepEqual(readings.map((r) => r.zh), [['上游'], ['上游'], ['110']]);
});

test('mergeReadings: one line per key, sources united, accents per 詞目, priority and 詞目 first', async () => {
  const { readings: kautian } = kautianReadings(sheets({
    詞目: [['49', '主詞目', '八', 'pueh', '數詞、量詞,全部'], ['60', '主詞目', '捌', 'pat']],
    又唸作: [['3', '八', 'pat']],
    語音差異: [['49', '八', 'pueh', '', '', '', '', '', '', '', 'pueh', '']],
  }));
  const taigitv = taigitvReadings([{ id: 7, title: '八', pn: ['pueh'], tags: [{ id: 1, title: '食物' }, { id: 2, title: '生活' }] }, { id: 8, title: '', pn: ['bàng-gà'] }]);
  const { readings: stti } = sttiReadings([['序號', '學科術語', '臺灣台語詞彙', '臺羅'], ['100001', '八', '八', 'pat\u0007']]);
  const { readings, dropped } = await mergeReadings([...kautian, ...taigitv, ...stti]);
  const pueh = readings.find((r) => r.tl === 'pueh');
  assert.deepEqual(pueh.sources, [{ source: 'kautian', id: '49' }, { source: 'taigitv', id: '7' }]);
  assert.deepEqual(pueh.accents, ['鹿港偏泉腔', '新竹偏泉腔']);
  // trace: 教典 49 分類 數詞、量詞 → 數詞 (全部 maps to none); 台語新詞 7 食物 → 食物 (生活 to none);
  // united in the site's tag order (食物 under 食食 before 數詞 under 形容)
  assert.deepEqual(pueh.tags, ['食物', '數詞']);
  assert.deepEqual(readings.find((r) => r.hanji === '八' && r.tl === 'pat').tags, []);
  assert.equal(pueh.headword, await officialHeadword('kautian', '49'));
  // 八 pat is 又唸作 of 詞目 3 only; 捌 pat is its own key
  assert.equal(readings.find((r) => r.hanji === '八' && r.tl === 'pat').headword, await officialHeadword('kautian', '3'));
  assert.equal(readings.find((r) => r.tl === 'bàng-gà').headword, await officialHeadword('taigitv', '8'));
  assert.deepEqual(dropped.map((d) => d.reason), ['tl: contains a control character U+0007']);
  assert.deepEqual(readings.map((r) => r.key), [...readings.map((r) => r.key)].sort());
});

test('kautianReadings: 附錄 俗諺 (首字N畫) are 俗諺, 百家姓 (bare stroke counts) are 姓名', () => {
  const { readings } = kautianReadings(sheets({
    詞目: [['26851', '附錄', '一丈差九尺。', 'Tsi̍t tn̄g tsha káu tshioh.', '全部,首字一畫'], ['21926', '附錄', '倪', 'Gê', '全部,十畫']],
  }));
  assert.deepEqual(readings.map((r) => [r.hanji, r.tags]), [['一丈差九尺。', ['俗諺']], ['倪', ['姓名']]]);
});

test('mergeReadings: another 詞目’s 語音差異 reading keeps its accents apart', async () => {
  // 毛 811 (mn̂g) is read moo in 宜蘭 and 臺南; 毛 moo is also 詞目 14664's own reading
  const { readings: kautian } = kautianReadings(sheets({
    詞目: [['811', '主詞目', '毛', 'mn̂g'], ['14664', '主詞目', '毛', 'moo']],
    又唸作: [],
    語音差異: [['811', '毛', 'mn̂g', 'mn̂g', 'mn̂g', 'moo', 'mn̂g,moo', 'mn̂g', 'mn̂g', 'mn̂g', 'mn̂g', 'mn̂g']],
  }));
  const { readings } = await mergeReadings(kautian);
  const moo = readings.find((r) => r.tl === 'moo');
  assert.equal(moo.headword, await officialHeadword('kautian', '14664'));
  assert.deepEqual(moo.accents, []);
  assert.deepEqual(moo.otherAccents, [{ source: 'kautian', id: '811', accents: ['宜蘭偏漳腔', '臺南混合腔'] }]);
  const mng = readings.find((r) => r.tl === 'mn̂g');
  // trace: every column lists mn̂g except 宜蘭 (moo only) → 9 accents
  assert.equal(mng.accents.length, 9);
  assert.ok(!('otherAccents' in mng));
  // two other 詞目 on one line come in 詞目id order (9 before 10), as CI checks
  const { readings: twice } = await mergeReadings(kautianReadings(sheets({
    詞目: [['1', '主詞目', '毛', 'moo']],
    又唸作: [],
    語音差異: [['10', '毛', 'moo', '', '', '', '', '', '', '', '', ''], ['9', '毛', '', 'moo', '', '', '', '', '', '', '', '']],
  })).readings);
  assert.deepEqual(twice[0].otherAccents.map((o) => o.id), ['9', '10']);
  assert.deepEqual((await checkShard(shardPath(twice[0].key), `${serializeReading(twice[0])}\n`)).errors, []);
  // CI takes the line as written
  const text = `${serializeReading(moo)}\n`;
  assert.deepEqual((await checkShard(shardPath(moo.key), text)).errors, []);
});

test('mergeReadings: 詞彙比較 accents join 教典 readings, add readings of one 詞目, the rest dropped', async () => {
  const { readings: kautian } = kautianReadings(sheets({
    詞目: [
      ['49', '主詞目', '病院', 'pīnn-īnn'], ['5', '主詞目', '講古', 'kóng-kóo'], ['7', '主詞目', '中和', 'Tiong-hô'], ['8', '主詞目', '中和', 'tiong-hô'],
      ['9', '主詞目', '柴梳', 'tshâ-se'], ['17944', '近反義詞不單列詞目者', '日婆', ''],
    ],
    詞彙比較: [
      ['1', '醫院', '臺北偏泉腔', '病院', 'pīnn-īnn'],
      ['1', '醫院', '鹿港偏泉腔', '病院', 'pǐnn-ǐnn'],
      ['1', '醫院', '新竹偏泉腔', '病院', 'pǐnn-ǐnn'],
      ['2', '看醫生', '臺北偏泉腔', '予醫生看', 'hōo i-sing khuànn'],
      ['3', '中和', '宜蘭偏漳腔', '中和', 'tiong-hô'],
      ['4', '講古', '臺北偏泉腔', '講古', 'káng-kóo'],
      ['4', '講古', '宜蘭偏漳腔', '講古', 'káng-kóo'],
      ['5', '梳', '鹿港偏泉腔', '柴梳', 'tshâ-se(大)'],
      ['6', '蝙蝠', '臺中偏漳腔', '日婆', 'gi̍t-pô'],
      ['7', '中和', '臺南混合腔', '中和', 'tiong-hô-á'],
    ],
  }));
  const { readings: stti } = sttiReadings([['序號', '學科術語', '臺灣台語詞彙', '臺羅'], ['100001', '說書', '講古', 'káng-kóo']]);
  const { readings, dropped } = await mergeReadings([...kautian, ...stti]);
  const spelled = (tl) => readings.find((r) => r.tl === tl);
  // an existing 教典 reading takes the accent, keeps its sources
  assert.deepEqual(spelled('pīnn-īnn').accents, ['臺北偏泉腔']);
  assert.deepEqual(spelled('pīnn-īnn').sources, [{ source: 'kautian', id: '49' }]);
  // a new reading joins the one 詞目 spelled 病院, accents in the sheet's column order
  assert.equal(spelled('pǐnn-ǐnn').headword, await officialHeadword('kautian', '49'));
  assert.deepEqual(spelled('pǐnn-ǐnn').accents, ['鹿港偏泉腔', '新竹偏泉腔']);
  // trace: two 詞目 share 中和, so the row has no 詞目id; Tiong-hô / tiong-hô are one key (case folds), 教典's line takes it
  assert.deepEqual(readings.find((r) => r.hanji === '中和').accents, ['宜蘭偏漳腔']);
  assert.deepEqual(spelled('káng-kóo').accents, []);
  assert.equal(spelled('hōo i-sing khuànn'), undefined);
  // a usage note is left out of the reading
  assert.deepEqual(spelled('tshâ-se').accents, ['鹿港偏泉腔']);
  // trace: 日婆 17944 has no Tâi-lô (no line, no page), so it owns nothing; 中和 tiong-hô-á: two 詞目
  assert.equal(spelled('gi̍t-pô'), undefined);
  assert.equal(spelled('tiong-hô-á'), undefined);
  // every row is listed, with its accent
  assert.deepEqual(dropped.filter((d) => d.concept).map((d) => d.reason).sort(), [
    '詞彙比較 中和 臺南混合腔: several 教典 詞目 have this Hanji',
    '詞彙比較 看醫生 臺北偏泉腔: no 教典 詞目 has this Hanji',
    '詞彙比較 蝙蝠 臺中偏漳腔: no 教典 詞目 has this Hanji',
    '詞彙比較 講古 宜蘭偏漳腔: only 學科術語辭典 lists the reading',
    '詞彙比較 講古 臺北偏泉腔: only 學科術語辭典 lists the reading',
  ]);
});

test('officialEquivalents: a word’s Mandarin on its reading’s headword; a 詞彙比較 concept only on its own 詞目’s', async () => {
  const { readings: kautian } = kautianReadings(sheets({
    詞目: [['49', '主詞目', '病院', 'pīnn-īnn'], ['5', '主詞目', '講古', 'kóng-kóo'], ['9', '主詞目', '柴梳', 'tshâ-se'], ['7', '主詞目', '中和', 'Tiong-hô'], ['8', '主詞目', '中和', 'tiong-hô']],
    詞彙比較: [
      ['1', '醫院', '臺北偏泉腔', '病院', 'pīnn-īnn'],
      ['1', '醫院', '鹿港偏泉腔', '病院', 'pǐnn-ǐnn'],
      ['3', '中和', '宜蘭偏漳腔', '中和', 'tiong-hô'],
      ['4', '講古', '臺北偏泉腔', '講古', 'káng-kóo'],
      ['5', '梳（第2筆）', '鹿港偏泉腔', '柴梳', 'tshâ-se(大)'],
    ],
  }));
  const { readings: stti } = sttiReadings([['序號', '學科術語', '臺灣台語詞彙', '臺羅'], ['100001', '說書、講評', '講古', 'káng-kóo']]);
  const candidates = [...kautian, ...stti];
  const { readings } = await mergeReadings(candidates);
  const { equivalents, dropped } = await officialEquivalents(candidates, readings);
  // trace: 醫院 lands twice on 詞目 49's headword (its own line and the new pǐnn-ǐnn one) → one line;
  // 中和 has no single 詞目; káng-kóo's line is 學科's, so 詞目 5's 講古 stays off it while 學科's term
  // (kept whole) goes on; 梳 loses its 第2筆 marker
  assert.deepEqual(equivalents.map(({ source, id, values }) => [source, id, values]).sort(), [
    ['kautian', '49', ['醫院']],
    ['kautian', '9', ['梳']],
    ['stti', '100001-1', ['說書、講評']],
  ]);
  assert.equal(equivalents.find((e) => e.id === '49').headword, await officialHeadword('kautian', '49'));
  assert.deepEqual(dropped, []);
  // the file the importer writes passes CI's check
  const text = equivalents.map((e) => `${serializeOfficialEquivalent(e)}\n`).join('');
  assert.deepEqual((await checkOfficialEquivalentsFile(text, new Set(readings.map((r) => r.headword)))).errors, []);
});

test('mandarinList splits 、 and ；, drops blanks and repeats', () => {
  assert.deepEqual(mandarinList('夾腳拖、人字拖'), ['夾腳拖', '人字拖']);
  assert.deepEqual(mandarinList('飯叉；飯扒；飯叉'), ['飯叉', '飯扒']);
  assert.deepEqual(mandarinList(' '), []);
});

test('checkOfficialEquivalentsFile: shape, source, headword, values, order', async () => {
  const path = 'official/equivalents.jsonl';
  const line = (headword, source, id, values) => serializeOfficialEquivalent({ headword, source, id, values });
  const errors = async (lines) => (await checkOfficialEquivalentsFile(`${lines.join('\n')}\n`, new Set(['aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb']))).errors;
  assert.deepEqual(await errors([line('aaaaaaaaaaaaaaaa', 'kautian', '49', ['醫院']), line('aaaaaaaaaaaaaaaa', 'stti', '100001-1', ['說書'])]), []);
  assert.deepEqual(await errors([line('cccccccccccccccc', 'kautian', '49', ['醫院'])]), [`${path}:1: headword: no official reading has it`]);
  assert.deepEqual(await errors([line('aaaaaaaaaaaaaaaa', 'nowhere', '1', ['x'])]), [`${path}:1: source, id: must name an upstream word of a known source`]);
  assert.deepEqual(await errors([line('aaaaaaaaaaaaaaaa', 'kautian', '49', [])]), [`${path}:1: values: must be a non-empty array`]);
  assert.deepEqual(await errors([line('aaaaaaaaaaaaaaaa', 'kautian', '49', ['x', 'x'])]), [`${path}:1: values: duplicate value`]);
  assert.deepEqual(await errors([line('aaaaaaaaaaaaaaaa', 'stti', '100001-1', ['說書']), line('aaaaaaaaaaaaaaaa', 'kautian', '49', ['醫院'])]), [`${path}:2: line: sorted by headword, source, id, each once`]);
});

test('checkShard: otherAccents shape, owner and order', async () => {
  const key = await entryKey('毛', 'moo');
  const headword = await officialHeadword('kautian', '14664');
  const line = (otherAccents) => JSON.stringify({ key, hanji: '毛', tl: 'moo', headword, sources: [{ source: 'kautian', id: '14664' }], accents: [], tags: [], otherAccents });
  const path = shardPath(key);
  const errors = async (others) => (await checkShard(path, `${line(others)}\n`)).errors.map((e) => e.slice(`${path}:1: `.length));
  const other = (id, accents = ['宜蘭偏漳腔']) => ({ source: 'kautian', id, accents });
  assert.deepEqual(await errors([other('811'), other('900')]), []);
  assert.deepEqual(await errors([]), ['otherAccents: when present, a non-empty array of { source: "kautian", id, accents }']);
  assert.deepEqual(await errors([{ source: 'stti', id: '1-1', accents: ['宜蘭偏漳腔'] }]), ['otherAccents: when present, a non-empty array of { source: "kautian", id, accents }']);
  assert.deepEqual(await errors([other('14664')]), ["otherAccents: must name other words than the line's headword"]);
  assert.deepEqual(await errors([other('900'), other('811')]), ['otherAccents: distinct, in 詞目id order']);
  assert.deepEqual(await errors([other('811', [])]), ['otherAccents: accents must be non-empty']);
  assert.deepEqual(await errors([{ source: 'kautian', id: '811', accents: null }]), ['otherAccents: when present, a non-empty array of { source: "kautian", id, accents }']);
  assert.deepEqual(await errors([other('811', ['臺中偏漳腔', '宜蘭偏漳腔'])]), ["otherAccents.accents: distinct, in the dictionary's order"]);
});

test('checkShard accepts the importer’s lines', async () => {
  const { readings } = await mergeReadings(taigitvReadings([{ id: 7, title: '八', pn: ['pueh'] }]));
  const [reading] = readings;
  const path = shardPath(reading.key);
  const text = `${serializeReading(reading)}\n`;
  assert.deepEqual(await checkShard(path, text), { readings, errors: [] });
});

test('checkShard: wrong shard, order, forged headword, unknown source, foreign accent', async () => {
  const key = await entryKey('八', 'pueh');
  const line = (fields) => JSON.stringify({ key, hanji: '八', tl: 'pueh', headword: '', sources: [{ source: 'kautian', id: '49' }], accents: [], tags: [], ...fields });
  const headword = await officialHeadword('kautian', '49');
  const own = shardPath(key);
  const at = `${own}:1`;
  assert.deepEqual((await checkShard('official/zz.jsonl', '')).errors, ['official/zz.jsonl: not of the form official/<hh>.jsonl']);
  assert.deepEqual((await checkShard(own, `${line({ headword: 'aaaaaaaaaaaaaaaa' })}\n`)).errors, [`${at}: headword: must be the first source's headword ID`]);
  assert.deepEqual((await checkShard(own, `${line({ headword, tags: ['食食', '食食'] })}\n`)).errors, [`${at}: tags: distinct, in the site's order`]);
  assert.deepEqual((await checkShard(own, `${line({ headword, tags: ['夜市仔'] })}\n`)).errors, [`${at}: tags: only the site's tags (site/tags.js)`]);
  assert.deepEqual((await checkShard(own, `${line({ headword, tags: ['家私', '工具'] })}\n`)).errors, [`${at}: tags: no group beside its own child`]);
  assert.deepEqual((await checkShard(own, `${line({ headword, sources: [{ source: 'itaigi', id: '1' }] })}\n`)).errors, [`${at}: sources: unknown source (known: kautian, taigitv, stti, kungge)`]);
  assert.deepEqual((await checkShard(own, `${line({ headword, sources: [{ source: 'kautian', id: 'javascript:x' }] })}\n`)).errors, [`${at}: sources: each must be { source, id } with an id of its source's shape`]);
  assert.deepEqual((await checkShard(own, `${line({ headword, sources: [{ source: 'stti', id: '1-1' }, { source: 'kautian', id: '49' }] })}\n`)).errors, [`${at}: sources: distinct, in the order kautian, taigitv, stti, kungge`]);
  assert.deepEqual((await checkShard(own, `${line({ headword, accents: ['臺北偏泉腔', '鹿港偏泉腔'] })}\n`)).errors, [`${at}: accents: distinct, in the dictionary's order`]);
  assert.deepEqual((await checkShard(own, `${JSON.stringify({ hanji: '八', key })}\n`)).errors, [`${at}: line: fields must be key, hanji, tl, headword, sources, accents, tags in that order (then otherAccents, variant, main when present)`]);
  assert.deepEqual((await checkShard(own, `{ ${line({ headword }).slice(1)}\n`)).errors, [`${at}: line: not in canonical form`]);
  assert.match((await checkShard(own, `${line({ headword, accents: ['其他'] })}\n`)).errors[0], /accents: only/);
  assert.deepEqual((await checkShard(own, `${line({ headword, tl: 'peh' })}\n`)).errors, [`${at}: key: must be the entry key of hanji and tl`]);
  const other = own === 'official/00.jsonl' ? 'official/01.jsonl' : 'official/00.jsonl';
  assert.deepEqual((await checkShard(other, `${line({ headword })}\n`)).errors, [`${other}:1: key: belongs in ${own}`]);
  assert.deepEqual((await checkShard(own, `${line({ headword })}\n${line({ headword })}\n`)).errors, [`${own}:2: key: lines sorted by key, each key once`]);
  assert.deepEqual((await checkShard(own, line({ headword }))).errors, [`${own}: must end with a newline`]);
});

test('gitBlobSha matches git hash-object', () => {
  // printf 'hello\n' | git hash-object --stdin
  assert.equal(gitBlobSha(Buffer.from('hello\n')), 'ce013625030ba8dba906f756967f9e9ca394464a');
});

test('checkOfficial: stray files and directories', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'official-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(await checkOfficial(root), { readings: [], examples: [], equivalents: [], etymologies: [], relations: [], definitions: [], errors: [] });
  mkdirSync(join(root, 'official/sub'), { recursive: true });
  writeFileSync(join(root, 'official/README.md'), 'x');
  writeFileSync(join(root, 'official/notes.txt'), 'x');
  assert.deepEqual((await checkOfficial(root)).errors, [
    'official/notes.txt: not a shard <hh>.jsonl or one of README.md, sources.json, dropped.tsv, examples.jsonl, equivalents.jsonl, etymologies.jsonl, relations.jsonl, definitions.jsonl',
    'official/sub: not a regular file',
  ]);
});

test('countErrors flags a count more than 10% from the last import', () => {
  assert.deepEqual(countErrors({ a: 100, b: 100 }, { a: 111, b: 90, c: 5 }), ['a: 111 rows, last import had 100']);
  assert.deepEqual(countErrors(undefined, { a: 1 }), []);
});

test('findReading picks a line by its whole key, first, middle or last without a newline', () => {
  const line = (key) => `{"key":"${key}","x":1}`;
  const text = [line('aa'), line('ab'), line('b')].join('\n');
  // the Worker's lookup relies on a snapshot line starting with its key
  assert.match(serializeReading({ accents: [], key: 'aa', hanji: '', tl: 'a' }), /^\{"key":"aa",/);
  assert.deepEqual(['aa', 'ab', 'b', 'a', 'c'].map((key) => findReading(text, key)?.key ?? null), ['aa', 'ab', 'b', null, null]);
});

test('mergeReadings: only the first reading of a 詞目 cell is its main reading', async () => {
  const { readings: kautian } = kautianReadings(sheets({
    詞目: [['12657', '主詞目', '雞', 'ke'], ['2253', '主詞目', '危險', 'huî-hiám/guî-hiám']],
    又唸作: [['2253', '危險', 'gî-hiám']],
    俗唸作: [['2253', '危險', 'uî-hiám']],
    // trace: 鹿港 kue only in 語音差異; 高雄 ke repeats the 詞目's reading → one line, main
    語音差異: [['12657', '雞', 'kue', '', '', '', '', 'ke', '', '', '', '']],
  }));
  const { readings } = await mergeReadings(kautian);
  const mains = readings.filter((r) => r.main).map((r) => r.tl).sort();
  // only the first "/" reading of the 詞目 cell is main; 又唸作, 俗唸作 and 語音差異-only readings are not
  assert.deepEqual(mains, ['huî-hiám', 'ke']);
  for (const reading of readings) assert.deepEqual((await checkShard(shardPath(reading.key), `${serializeReading(reading)}\n`)).errors, []);
});

test('mergeReadings: a key two 詞目 share follows the lower 詞目id, main or not', async () => {
  // trace: 吳 14833 ngôo/gôo (ngôo first, main), 21863 gôo/ngôo (gôo first) → key ngôo and gôo each
  // go to 14833, so gôo is not main though it leads 21863's cell
  const { readings: kautian } = kautianReadings(sheets({ 詞目: [['14833', '主詞目', '吳', 'ngôo/gôo'], ['21863', '主詞目', '吳', 'gôo/ngôo']] }));
  const { readings } = await mergeReadings(kautian);
  const of = (tl) => readings.find((r) => r.tl === tl);
  assert.equal(of('ngôo').main, true);
  assert.ok(!('main' in of('gôo')));
  assert.equal(of('gôo').headword, await officialHeadword('kautian', '14833'));
  for (const reading of readings) assert.deepEqual((await checkShard(shardPath(reading.key), `${serializeReading(reading)}\n`)).errors, []);
});

test('checkShard: main is true, on a 教典 line, never beside a variant', async () => {
  const key = await entryKey('雞', 'ke');
  const headword = (source, id) => officialHeadword(source, id);
  const line = async (extra, source = 'kautian', id = '12657') => JSON.stringify({ key, hanji: '雞', tl: 'ke', headword: await headword(source, id), sources: [{ source, id }], accents: [], tags: [], ...extra });
  const errors = async (text) => (await checkShard(shardPath(key), `${text}\n`)).errors.map((e) => e.replace(/^[^ ]+ /, ''));
  assert.deepEqual(await errors(await line({ main: true })), []);
  assert.deepEqual(await errors(await line({ main: false })), ['main: when present, true']);
  assert.deepEqual(await errors(await line({ main: true }, 'taigitv', '1652')), ['main: only on a line whose headword is a 教典 詞目']);
  assert.deepEqual(await errors(await line({ variant: '俗唸作', main: true })), ['main: not beside variant']);
});

test('mergeReadings: 俗唸作 / 合音唸作 readings join their 詞目 with a variant label', async () => {
  const { readings: kautian } = kautianReadings(sheets({
    詞目: [['2253', '主詞目', '危險', 'huî-hiám/guî-hiám'], ['364', '主詞目', '下昏', 'ē-hng'], ['1', '主詞目', '一', 'it']],
    俗唸作: [['2253', '危險', 'uî-hiám'], ['1', '一', 'it']],
    // trace: 下昏 i̋ng is also 宜蘭's 語音差異 reading of 下昏 → one line, the accent kept, labelled
    合音唸作: [['364', '下昏', 'i̋ng']],
    語音差異: [['364', '下昏', '', '', '', 'i̋ng', '', '', '', '', '', '']],
  }));
  const { readings } = await mergeReadings(kautian);
  const of = (tl) => readings.find((r) => r.tl === tl);
  assert.equal(of('uî-hiám').variant, '俗唸作');
  assert.equal(of('uî-hiám').headword, await officialHeadword('kautian', '2253'));
  assert.ok(!('variant' in of('huî-hiám')));
  assert.equal(of('i̋ng').variant, '合音唸作');
  assert.deepEqual(of('i̋ng').accents, ['宜蘭偏漳腔']);
  // a 俗唸作 cell repeating the 詞目's own reading adds no label
  assert.ok(!('variant' in of('it')));
  for (const reading of readings) assert.deepEqual((await checkShard(shardPath(reading.key), `${serializeReading(reading)}\n`)).errors, []);
});

test('checkShard: variant values and owner', async () => {
  const key = await entryKey('危險', 'uî-hiám');
  const errors = async (variant, source = { source: 'kautian', id: '2253' }) => {
    const headword = await officialHeadword(source.source, source.id);
    const text = JSON.stringify({ key, hanji: '危險', tl: 'uî-hiám', headword, sources: [source], accents: [], tags: [], variant });
    return (await checkShard(shardPath(key), `${text}\n`)).errors.map((e) => e.replace(/^[^ ]+ /, ''));
  };
  assert.deepEqual(await errors('合音唸作'), []);
  assert.deepEqual(await errors('又唸作'), ['variant: when present, one of 俗唸作, 合音唸作']);
  assert.deepEqual(await errors('俗唸作', { source: 'taigitv', id: '7' }), ['variant: only on a line whose headword is a 教典 詞目']);
});

test('kautianExamples: by headword in 義項 then 例句順序 order; a 詞目 heading no line dropped', async () => {
  const header = ['詞目id', '義項id', '例句順序', '漢字', '羅馬字', '華語', '音檔檔名'];
  const rows = [header, ['1', '3', '1', '一睏仔', 'tsi̍t-khùn-á', '一下子', '1-3-1'], ['1', '2', '1', ' 一身軀汗。', 'Tsi̍t sin-khu kuānn.', '滿身大汗', '1-2-1'], ['1', '10', '1', '十', 'tsa̍p', '', ''], ['9', '1', '1', '無', 'bô', '', '']];
  const one = await officialHeadword('kautian', '1');
  const { examples, dropped } = await kautianExamples(rows, new Set([one]));
  assert.deepEqual(examples, [{ headword: one, source: 'kautian', id: '1', examples: [{ hanji: '一身軀汗。', tl: 'Tsi̍t sin-khu kuānn.' }, { hanji: '一睏仔', tl: 'tsi̍t-khùn-á' }, { hanji: '十', tl: 'tsa̍p' }] }]);
  assert.deepEqual(dropped, [{ source: 'kautian', id: '9', hanji: '無', tl: 'bô', reason: "例句: no line has this 詞目's headword" }]);
  assert.deepEqual(await checkExamplesFile(`${serializeExamples(examples[0])}\n`, new Set([one])), { examples, errors: [] });
  await assert.rejects(kautianExamples([['詞目id', '漢字'], ...rows.slice(1)], new Set()), /例句 columns/);
});

test('checkExamplesFile: shape, headword, order, example text', async () => {
  const [one, two] = await Promise.all([officialHeadword('kautian', '1'), officialHeadword('kautian', '2')]);
  const line = (id, headword, examples = [{ hanji: '一', tl: 'it' }]) => serializeExamples({ headword, source: 'kautian', id, examples });
  const errors = async (text, headwords = new Set([one, two])) => (await checkExamplesFile(text, headwords)).errors;
  const sorted = [line('1', one), line('2', two)].sort();
  assert.deepEqual(await errors(`${sorted.join('\n')}\n`), []);
  assert.deepEqual(await errors(`${sorted.toReversed().join('\n')}\n`), [`${EXAMPLES_PATH}:2: headword: lines sorted by headword, each headword once`]);
  assert.deepEqual(await errors(`${line('1', two)}\n`), [`${EXAMPLES_PATH}:1: headword: must be the 詞目's headword ID`]);
  assert.deepEqual(await errors(`${line('1', one)}\n`, new Set()), [`${EXAMPLES_PATH}:1: headword: no official reading has it`]);
  assert.deepEqual(await errors(`${line('1', one, [])}\n`), [`${EXAMPLES_PATH}:1: examples: must be a non-empty array`]);
  assert.deepEqual(await errors(`${line('1', one, [{ hanji: '', tl: '' }])}\n`), [`${EXAMPLES_PATH}:1: examples[0]: empty`]);
  assert.deepEqual(await errors(line('1', one)), [`${EXAMPLES_PATH}: must end with a newline`]);
  assert.deepEqual(await errors('{"headword":1}\n'), [`${EXAMPLES_PATH}:1: line: fields must be headword,source,id,examples`]);
});
