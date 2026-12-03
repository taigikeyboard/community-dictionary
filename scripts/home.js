import { credit, fromItaigi } from '../lib/entry.js';
import { HOME_RECENT, rowTags } from '../site/logic.js';
import { TAG_NAMES } from '../site/tags.js';
import { compare } from './compile.js';

// The homepage's words (dist/home.json): the community's newest words, after Wikipedia's "Did you
// know" (hooks from the newest content), and the pool 今仔日 ê 詞 (a word of the day, after
// Dictionary.com and Merriam-Webster) picks from by date (site/logic.js dailyWord).

// the word-of-the-day pool: a year of days before the pool comes round again
export const DAILY = 366;
// every so many days the word of the day is a community word with a meaning (day 0, 7, 14, …), so
// the community's words keep coming back and a new one never shifts the other days' words
export const COMMUNITY_EVERY = 7;
// the longest word of the day in Hanji: longer ones would not fit the card on one line
export const DAILY_LONGEST = 6;

const HAN_ONLY = /^\p{Script=Han}+$/u;

// the project's own account (taigikeyboard): it holds imported lists — iTaigi's words and 實齋's
// 腔口差 list — which would fill the newest words in one day (maintainer 2026-12-03: keep them out)
export const IMPORT_ACCOUNT_ID = 241070258;
// lists imported under a contributor's own account, by account and import day: that day's words
// are the list, the contributor's other words still count (建中's 輸入法詞庫增補, maintainer 2026-12-03)
export const IMPORTED_LISTS = Object.freeze([{ contributor_id: 8628439, submitted: '2026-12-03' }]);
const imported = (attestation) =>
  fromItaigi(attestation) ||
  attestation.contributor_id === IMPORT_ACCOUNT_ID ||
  IMPORTED_LISTS.some((list) => list.contributor_id === attestation.contributor_id && list.submitted === attestation.submitted);

// FNV-1a over the UTF-16 code units: a stable, well-spread order that does not follow file order.
function hash(text) {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) value = Math.imul(value ^ text.charCodeAt(i), 0x01000193);
  return value >>> 0;
}

// a stable shuffled order, the same on every build
const byHash = (words) =>
  words
    .map((word) => [hash(word.key), word])
    .sort((a, b) => a[0] - b[0] || compare(a[1].key, b[1].key))
    .map(([, word]) => word);

// rows: dist/search.json.
export function buildHome(rows) {
  // one row per headword, as its card holds all its readings (鵝卵石 giâ / gô once): every community
  // attestation, newest first (same day: by Tâi-lô, so the build is stable), and a headword's row
  // takes its newest attestation's spelling, giver and date (under the name the cards credit; a
  // display name gets the grey picture, id null), its readings newest first, the first meaning, and
  // an older reading's Hanji when the newest has none
  const attestations = rows
    .flatMap((row) =>
      row.attestations
        .filter((a) => !imported(a))
        .map((a) => ({
          headword: row.headword ?? row.key,
          hanji: row.hanji,
          tl: row.tl,
          meaning: a.meaning,
          name: credit(a)[0],
          id: a.display_name ? null : a.contributor_id,
          submitted: a.submitted,
        })),
    )
    .sort((a, b) => compare(b.submitted, a.submitted) || compare(a.tl, b.tl) || compare(a.name, b.name));
  const byHeadword = new Map();
  for (const { headword, tl, meaning, ...newest } of attestations) {
    const word = byHeadword.get(headword) ?? { ...newest, tls: [], meaning: '' };
    if (!word.tls.includes(tl)) word.tls.push(tl);
    word.meaning ||= meaning;
    word.hanji ||= newest.hanji;
    byHeadword.set(headword, word);
  }
  const recent = [...byHeadword.values()].slice(0, HOME_RECENT);

  // a word of the day is all Hanji (its Tâi-lô goes under it), short enough for the card, and has a
  // site tag to show (in the site's tag order)
  const candidates = [];
  for (const row of rows) {
    const tags = rowTags(row, { official: false })
      .filter((name) => TAG_NAMES.includes(name))
      .sort((a, b) => TAG_NAMES.indexOf(a) - TAG_NAMES.indexOf(b));
    if (!HAN_ONLY.test(row.hanji) || [...row.hanji].length > DAILY_LONGEST || tags.length === 0) continue;
    const meaning = row.attestations.find((a) => !fromItaigi(a) && a.meaning)?.meaning ?? '';
    candidates.push({ key: row.key, hanji: row.hanji, tl: row.tl, tags, meaning });
  }
  // community words with a meaning (one per spelling) take every COMMUNITY_EVERY-th day, iTaigi's the
  // rest, each in a stable shuffled order
  const bySpelling = new Map();
  for (const word of byHash(candidates.filter((word) => word.meaning))) if (!bySpelling.has(word.hanji)) bySpelling.set(word.hanji, word);
  const community = [...bySpelling.values()];
  const itaigi = byHash(candidates.filter((word) => !word.meaning));
  const daily = [];
  for (let day = 0, next = 0; day < DAILY; day += 1) {
    const word = day % COMMUNITY_EVERY === 0 && community.length > 0 ? community[(day / COMMUNITY_EVERY) % community.length] : itaigi[next++];
    if (!word) break;
    daily.push({ hanji: word.hanji, tl: word.tl, tags: word.tags, meaning: word.meaning });
  }

  return { recent, daily };
}
