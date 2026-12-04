import { credit } from '../lib/entry.js';
import { headwordGroups, HOME_RECENT, rowAccents, rowTags } from '../site/logic.js';
import { TAG_NAMES, withoutCoveredGroups } from '../site/tags.js';
import { compare } from './compile.js';

// The homepage's words (dist/home.json): the community's newest words, after Wikipedia's "Did you
// know" (hooks from the newest content), and the pool 今仔日 ê 詞 picks one word from at random on
// each visit (site/logic.js randomWord), every reading listed with its accents.

// the longest featured word in Hanji: longer ones would not fit the card on one line
export const TODAY_LONGEST = 6;
// the card (site/styles.css .today-card) is sized for the largest featured word, so it never grows
// as the word loads: at most this many readings and accents in all (a word with more is left out,
// not cut short) and this many tags shown
export const TODAY_MOST_READINGS = 4;
export const TODAY_MOST_ACCENTS = 11;
export const TODAY_MOST_TAGS = 2;

const HAN_ONLY = /^\p{Script=Han}+$/u;

// imported lists (iTaigi's words, 實齋's 腔口差 list, 建中's 輸入法詞庫增補) would fill the newest
// words in one day (maintainer 2026-12-03: keep them out); a contributor's own words still count
const imported = (attestation) => attestation.source !== '';

// rows: dist/search.json; official: dist/official.json's rows, unpacked (lib/official.js
// unpackOfficialRow), which hold the 教典 readings no one has attested yet and their accents.
export function buildHome(rows, official) {
  // one row per headword, as its card holds all its readings (鵝卵石 giâ / gô once): every community
  // attestation, newest first (same day: by Tâi-lô, so the build is stable), and a headword's row
  // takes its newest attestation's spelling, giver and date (under the name the cards credit; a
  // credited name gets the grey picture, id null), its readings newest first, and an older
  // reading's Hanji when the newest has none
  const attestations = rows
    .flatMap((row) =>
      row.attestations
        .filter((a) => !imported(a))
        .map((a) => ({
          headword: row.headword ?? row.key,
          hanji: row.hanji,
          tl: row.tl,
          name: credit(a)[0],
          id: a.credits.length > 0 ? null : a.contributor_id,
          submitted: a.submitted,
        })),
    )
    .sort((a, b) => compare(b.submitted, a.submitted) || compare(a.tl, b.tl) || compare(a.name, b.name));
  const byHeadword = new Map();
  for (const { headword, tl, ...newest } of attestations) {
    const word = byHeadword.get(headword) ?? { ...newest, tls: [] };
    if (!word.tls.includes(tl)) word.tls.push(tl);
    word.hanji ||= newest.hanji;
    byHeadword.set(headword, word);
  }
  const recent = [...byHeadword.values()].slice(0, HOME_RECENT);

  // a featured word is a headword whose leading reading is all Hanji (its readings go under it), short
  // enough for the card, with a site tag to show (in the site's tag order) and accents to list: its
  // card's readings in card order (教典's 主音讀 first, readings borrowed from other 詞目 last), each
  // with its accents as the card lists them. Only headwords with a search.json row, in its order
  // (every word alike, maintainer 2026-12-04): an official-only one has no contributor's tag
  // (rowTags official: false).
  const today = [];
  for (const group of headwordGroups(rows, [...rows, ...official])) {
    const [lead] = group;
    if (!HAN_ONLY.test(lead.hanji) || [...lead.hanji].length > TODAY_LONGEST || group.length > TODAY_MOST_READINGS) continue;
    const readings = group.map((row) => ({ tl: row.tl, accents: rowAccents(row) }));
    const accents = readings.flatMap((reading) => reading.accents).length;
    if (accents === 0 || accents > TODAY_MOST_ACCENTS) continue;
    const tags = withoutCoveredGroups([...new Set(group.flatMap((row) => rowTags(row, { official: false })))])
      .filter((name) => TAG_NAMES.includes(name))
      .sort((a, b) => TAG_NAMES.indexOf(a) - TAG_NAMES.indexOf(b));
    if (tags.length === 0) continue;
    today.push({ hanji: lead.hanji, readings, tags: tags.slice(0, TODAY_MOST_TAGS) });
  }

  return { recent, today };
}
