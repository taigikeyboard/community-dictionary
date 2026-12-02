// Reference dictionaries (roadmap § Reference dictionaries): read-only words from other
// dictionaries, built from sources/chhoetaigi/ into dist/reference.json and shown on the site in a
// result group of their own, under their own licence.

const BY_SA_4 = { licence: 'CC BY-SA 4.0', licenceUrl: 'https://creativecommons.org/licenses/by-sa/4.0/' };

// In priority order: a reading both list takes the first one's name. `short`: the two-character
// name word cards show (maintainer 2026-12-02), as lib/official.js has. `credit`: as ChhoeTaigiDatabase's
// README credits the dictionary (authors, digitisers), ChhoeTaigi distributing it.
export const REFERENCE_SOURCES = Object.freeze({
  taihoa: {
    name: '台華線頂對照典',
    short: '台華',
    credit: '鄭良偉、楊允言、眾phah字kap校對ê義工 / ChhoeTaigi',
    url: 'http://ip194097.ntcu.edu.tw/ungian/soannteng/chil/Taihoa.asp',
    ...BY_SA_4,
  },
  sitbut: {
    name: '台灣植物名彙',
    short: '植物',
    credit: '佐佐木舜一 / 林文政、鄭智程、陳金花、蔣日盈（數位化）/ ChhoeTaigi',
    url: 'http://ip194097.ntcu.edu.tw/memory/TGB/thak.asp?id=59',
    ...BY_SA_4,
  },
});

// The built file, relative to dist/.
export const REFERENCE_FILE = 'reference.json';

// A row as reference.json stores it: [hanji, tl, source, poj, tps], trailing empty fields cut
// (most rows have no POJ of their own, since it equals the Tâi-lô).
export function packReferenceRow({ hanji, tl, source, poj = '', tps = '' }) {
  const row = [hanji, tl, source, poj, tps];
  while (row.length > 3 && row.at(-1) === '') row.pop();
  return row;
}

export function unpackReferenceRow([hanji, tl, source, poj = '', tps = '']) {
  return { hanji, tl, source, poj, tps };
}
