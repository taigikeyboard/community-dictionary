import { execFileSync } from 'node:child_process';
import { credit, fromImport, taiwanTime } from '../lib/entry.js';
import { headwordGroups, headwordOf, HOME_RECENT, rowAccents, rowTags, wordRoute } from '../site/logic.js';
import { TAG_NAMES, withoutCoveredGroups } from '../site/tags.js';
import { compare } from './compile.js';

// The homepage's words (dist/home.json): the community's newest words, after Wikipedia's "Did you
// know" (hooks from the newest content), and the pool 隨機一个詞 picks one word from at random on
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


// a reading as home.json carries it: its Tâi-lô and, if it has a sound, the sound's source (row.audio,
// lib/audio.js AUDIO_SOURCES), for its play button
const homeReading = (tl, audio) => (audio ? { tl, audio } : { tl });

// When each entry file was first committed: 'login/key' → Unix seconds. An entry stores the day alone
// (submitted), so the order within a day comes from git. An edit that changes the word renames its
// file, which keeps the first time (-M20%: an edit may also add examples, half a small file or more).
// A shallow clone has one time for every file (no order to tell).
export function addedTimes(root) {
  const log = execFileSync('git', ['log', '-M20%', '--topo-order', '--reverse', '--diff-filter=AR', '--format=%at', '--name-status', '--', 'entries'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
    // git warns that it skips rename detection in the bulk imports, which the homepage leaves out
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const times = new Map();
  const name = (path) => path.slice('entries/'.length, -'.json'.length);
  let time = 0;
  for (const line of log.split('\n')) {
    const [status, path, renamed] = line.split('\t');
    if (renamed) times.set(name(renamed), times.get(name(path)) ?? time);
    else if (path) times.set(name(path), time);
    else if (status) time = Number(status);
  }
  return times;
}

// rows: dist/search.json; official: dist/official.json's rows, unpacked (lib/official.js
// unpackOfficialRow), which hold the 教典 readings no one has attested yet and their accents;
// added: addedTimes (a file not in it is not committed yet, so it is the newest).
export function buildHome(rows, official, added = new Map()) {
  // one row per headword, as its card holds all its readings (鵝卵石 giâ / gô once): every community
  // attestation, newest first (same day: by the time it was added, then by Tâi-lô, so the build is
  // stable), and a headword's row takes its newest attestation's spelling, giver and date (under the
  // name the cards credit; a credited name gets the grey picture, id null), its time of day in Taiwan
  // when git has one on that date, its readings newest first (each with its audio source, if it has a
  // sound), and an older reading's Hanji when the newest has none
  const attestations = rows
    .flatMap((row) =>
      row.attestations
        // imported lists (iTaigi's words, 實齋's 腔口差 list, 建中's 輸入法詞庫增補) would fill the newest
        // words in one day (maintainer 2026-12-03: keep them out); a contributor's own words still count
        .filter((a) => !fromImport(a))
        .map((a) => ({
          headword: row.headword ?? row.key,
          hanji: row.hanji,
          tl: row.tl,
          audio: row.audio,
          name: credit(a)[0],
          id: a.credits.length > 0 ? null : a.contributor_id,
          submitted: a.submitted,
          time: added.get(`${a.contributor}/${row.key}`) ?? Infinity,
        })),
    )
    .sort((a, b) => compare(b.submitted, a.submitted) || compare(b.time, a.time) || compare(a.tl, b.tl) || compare(a.name, b.name));
  const byHeadword = new Map();
  const timeOfDay = (time, submitted) => {
    const [date, clock] = Number.isFinite(time) ? taiwanTime(time * 1000).split(' ') : [];
    return date === submitted ? { time: clock } : {};
  };
  for (const { headword, tl, audio, time, ...newest } of attestations) {
    const word = byHeadword.get(headword) ?? { ...newest, ...timeOfDay(time, newest.submitted), readings: [] };
    if (!word.readings.some((reading) => reading.tl === tl)) word.readings.push(homeReading(tl, audio));
    word.hanji ||= newest.hanji;
    byHeadword.set(headword, word);
  }
  const groups = headwordGroups(rows, [...rows, ...official]);
  // each word with its page's address (site/logic.js wordRoute)
  const pages = new Map(groups.map((group) => [headwordOf(group[0]), wordRoute(group)]));
  const recent = [...byHeadword].slice(0, HOME_RECENT).map(([headword, word]) => ({ ...word, page: pages.get(headword) }));

  // a featured word is a headword whose leading reading is all Hanji (its readings go under it), short
  // enough for the card, with a site tag to show (in the site's tag order) and accents to list: its
  // card's readings in card order (教典's 主音讀 first, readings borrowed from other 詞目 last), each
  // with its accents as the card lists them. Only headwords with a search.json row, in its order
  // (every word alike, maintainer 2026-12-04): an official-only one has no contributor's tag
  // (rowTags official: false).
  const today = [];
  for (const group of groups) {
    const [lead] = group;
    if (!HAN_ONLY.test(lead.hanji) || [...lead.hanji].length > TODAY_LONGEST || group.length > TODAY_MOST_READINGS) continue;
    const readings = group.map((row) => ({ ...homeReading(row.tl, row.audio), accents: rowAccents(row) }));
    const accents = readings.flatMap((reading) => reading.accents).length;
    if (accents === 0 || accents > TODAY_MOST_ACCENTS) continue;
    const tags = withoutCoveredGroups([...new Set(group.flatMap((row) => rowTags(row, { official: false })))])
      .filter((name) => TAG_NAMES.includes(name))
      .sort((a, b) => TAG_NAMES.indexOf(a) - TAG_NAMES.indexOf(b));
    if (tags.length === 0) continue;
    today.push({ hanji: lead.hanji, page: wordRoute(group), readings, tags: tags.slice(0, TODAY_MOST_TAGS) });
  }

  return { recent, today };
}
