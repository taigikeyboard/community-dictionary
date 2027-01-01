import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkEtymologiesFile, ETYMOLOGY_LANGS, etymologyLines, prepareEtymology } from '../lib/etymologies.js';
import { checkDefinitionsFile, checkOfficialEtymologiesFile, checkRelationsFile, officialHeadword, serializeDefinitions, serializeOfficialEtymology, serializeRelations } from '../lib/official.js';
import { cardDefinitions } from '../scripts/compile.js';
import { kautianDefinitions, kautianEtymologies, kautianRelations, originsIn } from '../scripts/import-official.js';
import { etymologyText, STRINGS } from '../site/strings.js';

// Checks of etymologies/<hh>.jsonl, 教典's origins and its 近義 / 反義.

const A = 'a'.repeat(16);

test('prepareEtymology: cleaned; both blank is none; one alone, a language not listed or a long word is refused', () => {
  assert.deepEqual(prepareEtymology(undefined), { etymology: null, issues: [] });
  assert.deepEqual(prepareEtymology({ lang: '', word: ' ' }), { etymology: null, issues: [] });
  assert.deepEqual(prepareEtymology({ lang: 'ja', word: ' 切手 ' }), { etymology: { lang: 'ja', word: '切手' }, issues: [] });
  const codes = (input) => prepareEtymology(input).issues.map(({ field, code }) => [field, code]);
  assert.deepEqual(codes({ lang: '', word: 'x' }), [['originLang', 'required']]);
  assert.deepEqual(codes({ lang: 'ja', word: '' }), [['originWord', 'required']]);
  assert.deepEqual(codes({ lang: 'xx', word: 'x'.repeat(51) }), [['originLang', 'unknown_choice'], ['originWord', 'too_long']]);
  assert.deepEqual(codes(['ja']), [['etymology', 'not_object']]);
});

test('checkEtymologiesFile: path, shard, language, source, order', async () => {
  const line = (headword, lang, word, source = 'octocat') => etymologyLines.serialize({ headword, lang, word, source });
  const errors = async (path, ...lines) => (await checkEtymologiesFile(path, `${lines.join('\n')}\n`)).errors;
  const path = 'etymologies/aa.jsonl';
  assert.deepEqual(await errors(path, line(A, 'pt', 'pão'), line(A, 'ja', 'パン')), []);
  assert.deepEqual(await errors('etymologies/x.jsonl', line(A, 'ja', 'パン')), ['etymologies/x.jsonl: not of the form etymologies/<hh>.jsonl']);
  assert.deepEqual(await errors(path, line('b'.repeat(16), 'ja', 'パン')), [`${path}:1: headword: belongs in etymologies/bb.jsonl`]);
  assert.deepEqual(await errors(path, line(A, 'ja', '', 'no login')), [`${path}:1: originWord: required`, `${path}:1: source: must be a GitHub login`]);
  assert.deepEqual(await errors(path, line(A, 'ja', 'パン'), line(A, 'ja', 'パン', 'mallory')), [`${path}:2: line: sorted by headword, each (headword, lang, word) once`]);
});

test('originsIn: what 教典 writes after 借自 / 源自', () => {
  assert.deepEqual(originsIn('郵票。借自日語「切手（きって）(kitte)」。'), [{ lang: 'ja', word: '切手（きって）(kitte)' }]);
  assert.deepEqual(originsIn('某種團體共同娛樂的場所。源自英語 club。'), [{ lang: 'en', word: 'club' }]);
  assert.deepEqual(originsIn('精神。源自日語。'), [{ lang: 'ja', word: '' }]);
  assert.deepEqual(originsIn('麵包。借自日語外來語「パン」，來源為葡萄牙語páo。'), [{ lang: 'ja', word: 'パン' }, { lang: 'pt', word: 'páo' }]);
  assert.deepEqual(originsIn('貼布品牌。借自日語傷痛貼布商標「サロンパス」。'), [{ lang: 'ja', word: 'サロンパス' }]);
  assert.deepEqual(originsIn('本詞源自日語「鳥打帽」(とりうちぼう)。帽頂平。'), [{ lang: 'ja', word: '鳥打帽(とりうちぼう)' }]);
  assert.deepEqual(originsIn('源自臺南鹽水地區。日語原作「卒業」。'), []);
});

test('kautianEtymologies and kautianRelations: by 詞目, only those with a card; CI accepts their lines', async () => {
  const [one, two] = await Promise.all(['1', '2'].map((id) => officialHeadword('kautian', id)));
  const headwords = new Set([one, two]);
  const senses = [['詞目id', '義項id', '詞性', '解說'], ['1', '10', '', '甲。源自日語。'], ['1', '11', '', '乙。源自日語。'], ['2', '20', '', '丙。'], ['3', '30', '', '源自日語。']];
  const etymologies = await kautianEtymologies(senses, headwords);
  assert.deepEqual(etymologies, [{ headword: one, source: 'kautian', id: '1', origins: [{ lang: 'ja', word: '' }] }]);
  const bySense = (last) => ['義項id', '詞目漢字', '解說', last];
  const sheets = {
    詞目: [['詞目id'], ['1'], ['2'], ['3']],
    義項: senses,
    義項tuì義項近義: [bySense('對應義項id'), ['10', '甲', '', '20'], ['11', '甲', '', '20'], ['10', '甲', '', '11'], ['10', '甲', '', '30']],
    義項tuì詞目近義: [bySense('對應詞目id')],
    詞目tuì詞目近義: [['詞目id', '詞目漢字', '對應詞目id']],
    義項tuì義項反義: [bySense('對應義項id')],
    義項tuì詞目反義: [bySense('對應詞目id'), ['20', '丙', '', '1']],
    詞目tuì詞目反義: [['詞目id', '詞目漢字', '對應詞目id'], ['2', '丙', '1']],
  };
  const relations = await kautianRelations(sheets, headwords);
  assert.deepEqual(relations.toSorted((a, b) => a.id - b.id).map(({ id, synonyms, antonyms }) => [id, synonyms, antonyms]), [['1', ['2'], []], ['2', [], ['1']]]);
  const text = (lines, serialize) => lines.map((line) => `${serialize(line)}\n`).join('');
  assert.deepEqual((await checkOfficialEtymologiesFile(text(etymologies, serializeOfficialEtymology), headwords)).errors, []);
  assert.deepEqual((await checkRelationsFile(text(relations, serializeRelations), headwords)).errors, []);
  const stray = { headword: one, source: 'kautian', id: '1', synonyms: ['1', '3'], antonyms: ['3'] };
  assert.deepEqual((await checkRelationsFile(text([stray], serializeRelations), headwords)).errors, [
    'official/relations.jsonl:1: synonyms: other 詞目, each once',
    'official/relations.jsonl:1: antonyms: no official reading has 詞目 3',
  ]);
});

test('kautianDefinitions: a 詞目 with a card keeps every 解說 in 義項id order, one spelled as another shares its card; CI accepts the lines', async () => {
  const one = await officialHeadword('kautian', '1');
  const headwords = new Set([one]);
  const senses = [['詞目id', '義項id', '詞性', '解說'], ['1', '10', '', '鄉鎮名。'], ['1', '9', '名詞', ' 喬木植物。'], ['1', '11', '名詞', ''], ['2', '20', '副詞', '又。'], ['3', '30', '', '無詞條。']];
  const { definitions, dropped } = await kautianDefinitions(senses, headwords, new Map([['2', one]]));
  assert.deepEqual(definitions, [{ headword: one, source: 'kautian', id: '1', definitions: [{ pos: '名詞', text: '喬木植物。' }, { pos: '', text: '鄉鎮名。' }] }, { headword: one, source: 'kautian', id: '2', definitions: [{ pos: '副詞', text: '又。' }] }]);
  // the card's own 詞目 leads, whatever the lines' order
  assert.deepEqual(cardDefinitions([{ ...definitions[1], id: '3' }, ...definitions.toReversed()]).get(one).definitions, [['名詞', '喬木植物。'], ['', '鄉鎮名。'], ['副詞', '又。']]);
  assert.deepEqual(dropped.map(({ id, hanji }) => [id, hanji]), [['3', '無詞條。']]);
  const check = async (line) => (await checkDefinitionsFile(`${serializeDefinitions(line)}\n`, headwords)).errors;
  assert.deepEqual(await check(definitions[0]), []);
  assert.deepEqual(await check({ ...definitions[0], definitions: [{ pos: '名詞', text: '' }] }), ['official/definitions.jsonl:1: definitions[0].text: required']);
});

test('every language has its name in each interface language; one the page does not know is left out', () => {
  for (const strings of Object.values(STRINGS)) for (const lang of ETYMOLOGY_LANGS) assert.ok(strings[`lang.${lang}`], lang);
  assert.equal(etymologyText([['ja', '切手'], ['xx', 'x'], ['en', '']]), '日語 切手、英語');
});
