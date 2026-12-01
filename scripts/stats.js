import { credit, fromItaigi } from '../lib/entry.js';
import { TAG_NAMES } from '../site/tags.js';

// The homepage's statistics (dist/stats.json), counted at build time from the same rows the site
// serves, so every number agrees with the search and the bubble map (tag pages add official words). Each word is one
// row of dist/search.json.

// word lengths in Hanji, bucketed 1 … LONGEST, the last bucket holding everything longer
export const LONGEST = 8;
// how many tag pairs the page lists
const TOP_PAIRS = 8;
// how many contributors the homepage shows by picture
const TOP_FACES = 50;
// the label iTaigi gives words with no contributor name: not a person, so it gets no face
const ANONYMOUS = '匿名';

// One word's tag names and the people it credits (display names, GitHub logins, iTaigi names).
function wordFacts(row) {
  return {
    hanji: row.hanji,
    tags: [...new Set(row.attestations.flatMap((a) => a.tags))],
    contributors: [...new Set(row.attestations.flatMap(credit))],
  };
}

const ranked = (counts) => [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));

// rows: dist/search.json; tagMap: dist/tag-map.json (its per-tag counts of contributors' tags, as the
// bubbles show them).
export function buildStats(rows, tagMap) {
  const words = rows.map(wordFacts);
  const lengths = new Array(LONGEST).fill(0);
  const pairs = new Map();
  const credits = new Map();
  let multiTag = 0;
  for (const word of words) {
    const length = [...word.hanji].length;
    if (length > 0) lengths[Math.min(length, LONGEST) - 1] += 1;
    const siteTags = word.tags.filter((name) => TAG_NAMES.includes(name)).sort((a, b) => TAG_NAMES.indexOf(a) - TAG_NAMES.indexOf(b));
    if (word.tags.length > 1) multiTag += 1;
    for (let a = 0; a < siteTags.length; a += 1) {
      for (let b = a + 1; b < siteTags.length; b += 1) {
        const key = `${siteTags[a]}\t${siteTags[b]}`;
        pairs.set(key, (pairs.get(key) ?? 0) + 1);
      }
    }
    for (const name of word.contributors) credits.set(name, (credits.get(name) ?? 0) + 1);
  }
  // The homepage pictures (maintainer 2026-11-29): every community contributor first, then iTaigi's,
  // each group by words given, under the name their cards credit. Credited by GitHub login, the
  // account ID names their GitHub picture (it survives a renamed login); credited by a display name
  // or an iTaigi name, they get the site's grey default picture (id null), since the account may be
  // shared or there is none. A face is the pair (name, picture): a display name that spells someone's
  // login never adds to their face with their picture, and an iTaigi name that is also a display
  // name is one face, counted with the community.
  const faces = new Map();
  const face = (name, id) => {
    const key = JSON.stringify([name, id]);
    if (!faces.has(key)) faces.set(key, { name, id, count: 0, community: false });
    return faces.get(key);
  };
  for (const row of rows) {
    const credited = new Set();
    for (const a of row.attestations) {
      if (!fromItaigi(a)) {
        const person = face(credit(a)[0], a.display_name ? null : a.contributor_id);
        person.community = true;
        credited.add(person);
      } else {
        for (const name of credit(a)) if (name !== ANONYMOUS) credited.add(face(name, null));
      }
    }
    for (const person of credited) person.count += 1;
  }
  const byWords = (a, b) => b.count - a.count || (a.name < b.name ? -1 : a.name > b.name ? 1 : (a.id ?? 0) - (b.id ?? 0));
  const facesOf = (community) => [...faces.values()].filter((person) => person.community === community).sort(byWords);
  return {
    words: words.length,
    tags: tagMap.length,
    contributors: credits.size,
    multiTag,
    perTag: tagMap.map(({ name, tl, count }) => ({ name, tl, count })).sort((a, b) => b.count - a.count),
    lengths: lengths.map((count, i) => ({ length: i + 1, count, orLonger: i + 1 === LONGEST })),
    pairs: ranked(pairs)
      .slice(0, TOP_PAIRS)
      .map(([key, count]) => ({ tags: key.split('\t'), count })),
    faces: [...facesOf(true), ...facesOf(false)].slice(0, TOP_FACES).map(({ name, id, count }) => ({ name, id, count })),
  };
}
