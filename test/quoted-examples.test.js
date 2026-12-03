import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { writeExamples } from '../scripts/compile.js';
import { quotedExamples, tokensOf } from '../scripts/quoted-examples.js';
import { tempRoot } from './fixtures.js';

// 教典 例句 quoted on cards without examples (scripts/quoted-examples.js).

const kautian = (id, main = true) => ({ sources: [{ source: 'kautian', id }], accents: [], tags: [], ...(main && { main }) });
const row = (key, hanji, tl, extra = {}) => ({ key, hanji, tl, headword: key, attestations: [], ...extra });
const said = (examples = []) => ({ examples });

test('tokens: lowercased, inner punctuation one break, end punctuation dropped, hyphens and -- kept', () => {
  assert.deepEqual(tokensOf('Káu-hiā kā lâng, tsáu--khì!'), ['káu-hiā', 'kā', 'lâng', '|', 'tsáu--khì']);
});

test('a card without examples quotes 教典 例句 holding its word, by the meaning rules', () => {
  const ant = row('ant', '狗蟻', 'káu-hiā', { attestations: [said()] });
  const pangolin = row('pangolin', '鯪鯉', 'lâ-lí', { official: kautian('10') });
  const idiom = row('idiom', '張狗蟻', 'tiunn káu-hiā', { official: kautian('11') });
  // 同形詞: one spelling, two 教典 詞目
  const measure = row('measure', '个', 'ê', { official: { sources: [{ source: 'kautian', id: '20' }, { source: 'kautian', id: '21' }], accents: [], tags: [] } });
  const very = row('very', '真', 'tsin', { attestations: [said([{ hanji: '真好', tl: 'tsin hó' }])] });
  // its Hanji is in the sentence, but not where its Tâi-lô is
  const suffix = row('suffix', '仔', 'ah');
  const sentences = [
    ['假死鯪鯉張狗蟻。', 'Ké-sí lâ-lí tiunn káu-hiā.'],
    ['狗蟻真濟。', 'Káu-hiā tsin tsē.'],
    ['狗蟻', 'káu-hiā'],
    ['一个狗蟻', 'tsi̍t ê káu-hiā'],
    ['狗蟻咬人。', 'Káu-hiā kā lâng.'],
    ['飼狗蟻', 'tshī káu-hiā'],
    ['啊，囡仔。', 'Ah, gín-á.'],
  ].map(([hanji, tl]) => ({ hanji, tl }));
  const quoted = quotedExamples([ant, pangolin, idiom, measure, very, suffix], [{ headword: 'pangolin', source: 'kautian', id: '10', examples: sentences }]);
  assert.deepEqual(
    quoted,
    new Map([
      // 狗蟻 in sentence 1 is covered by the longer 教典 詞目 張狗蟻, which quotes it instead
      ['idiom', [['假死鯪鯉張狗蟻。', 'Ké-sí lâ-lí tiunn káu-hiā.', '10', 'idiom', '鯪鯉']]],
      // the word alone (狗蟻 / káu-hiā) is not an example; shortest first, at most three:
      // trace: Tâi-lô lengths 12, 15 (i̍ is two code units), 16, 17 → the 17 one drops
      [
        'ant',
        [
          ['飼狗蟻', 'tshī káu-hiā', '10', 'ant', '鯪鯉'],
          ['一个狗蟻', 'tsi̍t ê káu-hiā', '10', 'ant', '鯪鯉'],
          ['狗蟻咬人。', 'Káu-hiā kā lâng.', '10', 'ant', '鯪鯉'],
        ],
      ],
    ]),
  );
  // pangolin has its own 例句, very its contributor's, measure is a 同形詞, suffix's Hanji sits elsewhere
});

const sentencesOf = (pairs) => pairs.map(([hanji, tl]) => ({ hanji, tl }));

test('a word never spans a clause break, a whole-sentence 詞目 still covers, 語音差異 spellings and unaligned sentences quote nothing', () => {
  const source = row('source', '書', 'tsu', { official: kautian('50') });
  const listen = row('listen', '聽有', 'thiann ū');
  const proverb = row('proverb', '人比人，氣死人', 'lâng pí lâng, khì-sí lâng', { official: kautian('30') });
  const person = row('person', '人', 'lâng');
  const phone = row('phone', '電話', 'tiān-uē');
  const call = row('call', '敲電話', 'khà tiān-uē', { official: kautian('31') });
  // its own 詞目 40, and 詞目 41's 語音差異 gives the same spelling
  const after = row('after', '後', 'hiō', { official: { ...kautian('40'), otherAccents: [{ source: 'kautian', id: '41', accents: [] }] } });
  const sentences = sentencesOf([
    ['你毋聽，有這種結果。', 'Lí m̄ thiann, ū tsit tsióng kiat-kó.'],
    ['敲電話', 'khà tiān-uē'],
    ['人比人，氣死人。', 'Lâng pí lâng, khì-sí lâng.'],
    ['三思而後行', 'sam-su jî hiō hîng'],
    // trace: 3 Hanji units, 2 syllables → not aligned
    ['一个人', 'tsi̍t lâng'],
    ['電話咧響。', 'Tiān-uē leh hiáng.'],
    ['伊講人比人，氣死人。', 'I kóng lâng pí lâng, khì-sí lâng.'],
  ]);
  const quoted = quotedExamples([source, listen, proverb, person, phone, call, after], [{ headword: 'source', source: 'kautian', id: '50', examples: sentences }]);
  assert.deepEqual(
    quoted,
    new Map([
      // 敲電話 alone is no example of itself or of 電話 (it covers it); this one is
      ['phone', [['電話咧響。', 'Tiān-uē leh hiáng.', '50', 'phone', '書']]],
      // the proverb's own spelling has the break; 人 inside it is covered
      ['proverb', [['伊講人比人，氣死人。', 'I kóng lâng pí lâng, khì-sí lâng.', '50', 'proverb', '書']]],
    ]),
  );
});

test('quoting is per card: a sibling reading’s example blocks it, three at most across readings, 詞目id breaks a length tie', () => {
  const tea = row('tea', '茶', 'tê', { headword: 'cardTea' });
  const teaToo = row('teaToo', '茶', 'tsâ', { headword: 'cardTea' });
  const wine = row('wine', '酒', 'tsiú', { headword: 'cardWine' });
  const spirit = row('spirit', '燒酒', 'sio-tsiú', { headword: 'cardWine', attestations: [said([{ hanji: '啉燒酒', tl: 'lim sio-tsiú' }])] });
  const drink = row('drink', '啉', 'lim', { official: kautian('7') });
  const brew = row('brew', '泡', 'phàu', { official: kautian('6') });
  const lines = [
    { headword: 'brew', source: 'kautian', id: '6', examples: sentencesOf([['泡茶', 'phàu tê'], ['一大杯茶', 'tsi̍t tuā pue tsâ']]) },
    { headword: 'drink', source: 'kautian', id: '7', examples: sentencesOf([['泡茶', 'phàu tê'], ['啉茶', 'lim tê'], ['茶真芳', 'tê tsin phang'], ['啉酒', 'lim tsiú']]) },
  ];
  // trace: Tâi-lô lengths 啉茶 6, 泡茶 7 (詞目 6 before 7, the second dropped), 茶真芳 13, 一大杯茶 17 (dropped)
  assert.deepEqual(
    quotedExamples([tea, teaToo, wine, spirit, drink, brew], lines),
    new Map([['cardTea', [['啉茶', 'lim tê', '7', 'tea', '啉'], ['泡茶', 'phàu tê', '6', 'tea', '泡'], ['茶真芳', 'tê tsin phang', '7', 'tea', '啉']]]]),
  );
});

test('writeExamples: a headword’s own 例句 and the quoted ones share the prefix file', async (t) => {
  const outDir = tempRoot(t);
  const own = `ab${'0'.repeat(14)}`;
  const quoted = `ab${'1'.repeat(14)}`;
  await writeExamples(outDir, [{ headword: own, source: 'kautian', id: '1', examples: [{ hanji: '一', tl: 'it' }] }], new Map([[quoted, [['一二', 'it jī', '1', quoted, '一']]]]));
  assert.deepEqual(JSON.parse(readFileSync(join(outDir, 'examples/ab.json'), 'utf8')), { [own]: [['一', 'it']], [quoted]: [['一二', 'it jī', '1', quoted, '一']] });
});
