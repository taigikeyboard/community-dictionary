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
  // one card per community attestation (a word two people gave shows twice, each with its giver),
  // newest first (same day: by Tâi-lô, so the build is stable), under the name the cards credit; a
  // display name gets the grey picture (id null), as on the cards
  const recent = rows
    .flatMap((row) =>
      row.attestations
        .filter((a) => !fromItaigi(a))
        .map((a) => ({
          hanji: row.hanji,
          tl: row.tl,
          meaning: a.meaning,
          name: credit(a)[0],
          id: a.display_name ? null : a.contributor_id,
          submitted: a.submitted,
        })),
    )
    .sort((a, b) => compare(b.submitted, a.submitted) || compare(a.tl, b.tl) || compare(a.name, b.name))
    .slice(0, HOME_RECENT);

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
