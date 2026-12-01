import {
  ACCENT_OTHER,
  credit,
  entryKey,
  entryPath,
  fromItaigi,
  LOGIN_RE,
  MAX_WORDS,
  normalizeHanji,
  normalizeTl,
  prepareEntry,
} from '../lib/entry.js';
import { OFFICIAL_SOURCES, readingPath } from '../lib/official.js';
import { describeIssues, t } from './strings.js';
import { TAG_NAMES, TAGS } from './tags.js';

// Browser-free site logic: search, form → entry, duplicate rules, Taiwanese error messages.

// Toneless, case-free search form: "Tsa\u030Dp-pueh" and "tsap pueh" both become "tsap-pueh".
export function foldSearch(text) {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036F]/g, '')
    .toLowerCase()
    .replace(/[0-9]/g, '')
    .trim()
    .replace(/[\s-]+/g, '-');
}

// A folded reading with its syllable breaks dropped, so "kesi" meets "ke-si".
const compact = (folded) => folded.replaceAll('-', '');

// The rest of a folded reading from each syllable start, breaks dropped:
// "-ke-si-lang" → ["kesilang", "silang", "lang"].
const syllableTails = (folded) => folded.split('-').filter(Boolean).map((_, i, syllables) => syllables.slice(i).join(''));

// Whether some syllable of a folded reading starts the compacted query, typed with or without
// breaks: "kesi", "ke si" and "si" all meet "ke-si".
const startsSyllable = (tails, compactQuery) => compactQuery !== '' && tails.some((tail) => tail.startsWith(compactQuery));

// "/" joins variant readings (as iTaigi wrote them); folding it to a syllable break lets each variant
// match.
const foldReading = (text) => `-${foldSearch(text.replaceAll('/', ' '))}`;

// search.json rows → the same rows with their search index, built once at load, not per keystroke:
// `variants` holds each "/"-joined reading on its own, `folded` the whole tl, both without syllable
// breaks (`compact`) so a query typed without breaks matches; `tails` holds the whole tl's
// syllableTails.
export function indexRows(rows) {
  return rows.map((row) => {
    const folded = foldReading(row.tl);
    const whole = compact(folded);
    return {
      ...row,
      // the (Hanji, Tâi-lô) pair normalized as the key is, for a word page's lookup
      pair: pairKey(row.hanji, row.tl),
      // a reading without "/" is its own one variant (index 85 → 61 ms over 54k rows, Node, review
      // 2026-12-01)
      variants: row.tl.includes('/') ? row.tl.split('/').map((variant) => compact(foldReading(variant))) : [whole],
      folded: whole,
      tails: syllableTails(folded),
    };
  });
}

// Indexed rows whose hanji contains the query, or whose tl starts a syllable with it (breaks
// optional); exact matches first, then those starting with the query, then the rest, each group
// in search.json's order (community words first, then by Tâi-lô).
export function searchRows(index, query, limit = 50) {
  const q = query.trim();
  if (q === '') return [];
  const compactQuery = compact(foldSearch(q.replaceAll('/', ' ')));
  const hasTl = compactQuery !== '';
  const exact = [];
  const prefix = [];
  const rest = [];
  for (const row of index) {
    if (row.hanji === q || (hasTl && (row.folded === compactQuery || row.variants.includes(compactQuery)))) {
      exact.push(row);
    } else if (row.hanji.startsWith(q) || (hasTl && row.variants.some((v) => v.startsWith(compactQuery)))) {
      prefix.push(row);
    } else if (row.hanji.includes(q) || startsSyllable(row.tails, compactQuery)) {
      rest.push(row);
    }
  }
  return [...exact, ...prefix, ...rest].slice(0, limit);
}

// contributors' own tags (not in the site's list), gathered once per loaded set of rows
const ownTagsOf = new WeakMap();
function ownTags(rows) {
  if (!ownTagsOf.has(rows)) {
    ownTagsOf.set(rows, new Set(rows.flatMap((row) => row.attestations.flatMap((a) => a.tags)).filter((tag) => !TAG_NAMES.includes(tag))));
  }
  return ownTagsOf.get(rows);
}

// Tags matching the query, for the search box: the site's tags by name, by ja / en label (case-free)
// or by a tl syllable start (breaks optional), and contributors' own tags (from any row's
// attestations) by name. Exact matches first, then the site's tags in list order, then contributors' own in
// first-seen order.
export function searchTags(rows, query, limit = 50) {
  const q = query.trim();
  if (q === '') return [];
  const lower = q.toLowerCase();
  const compactQuery = compact(foldSearch(q));
  const exact = [];
  const rest = [];
  for (const tag of TAGS) {
    const labels = [tag.ja, tag.en.toLowerCase()];
    if (tag.name === q || labels.includes(lower)) exact.push(tag.name);
    else if (tag.name.includes(q) || labels.some((label) => label.includes(lower)) || startsSyllable(syllableTails(foldSearch(tag.tl)), compactQuery)) {
      rest.push(tag.name);
    }
  }
  for (const tag of ownTags(rows)) {
    if (tag === q) exact.push(tag);
    else if (tag.includes(q)) rest.push(tag);
  }
  return [...exact, ...rest].slice(0, limit);
}

// A row's tags: its contributors', then those its official reading's source gives (roadmap § Official
// tags); `official: false` keeps the contributors' alone, as the homepage bubbles count them.
export function rowTags(row, { official = true } = {}) {
  return [...new Set([...row.attestations.flatMap((a) => a.tags), ...(official ? (row.official?.tags ?? []) : [])])];
}

// Every word carrying `tag` (a name: from the site's list or a contributor's own), for the tag's
// card page; `official` as rowTags. Checked without building each row's list: it runs per tag over
// every row.
export function wordsWithTag(rows, tag, { official = true } = {}) {
  return rows.filter((row) => row.attestations.some((a) => a.tags.includes(tag)) || (official && Boolean(row.official?.tags.includes(tag))));
}

// Every word one person gave or edited, for their card page: credited (a display name, a GitHub
// login, or an iTaigi contributor's name), given from that GitHub login under a display name (the
// homepage pictures link logins), or listed as an editor.
export function wordsByContributor(rows, name) {
  return rows.filter((row) =>
    row.attestations.some((a) => credit(a).includes(name) || (!fromItaigi(a) && a.contributor === name) || a.editors.some((e) => e.login === name)),
  );
}

// A row's headword ID: search.json leaves it out when it is the row's own key (scripts/compile.js).
export const headwordOf = (row) => row.headword ?? row.key;

// A reading's accents as a card lists them: the official ones, then each attestation's, 其他 shown
// as its place, once each.
export const rowAccents = (row) => [
  ...new Set([
    ...(row.official?.accents ?? []),
    ...row.attestations.flatMap((a) => a.accents.map((accent) => (accent === ACCENT_OTHER && a.place ? a.place : accent))),
  ]),
];

// Every headword's readings, in search.json order, for one rows array (built once per array).
const readingsIndex = new WeakMap();
export function readingsByHeadword(rows) {
  let index = readingsIndex.get(rows);
  if (!index) {
    index = Map.groupBy(rows, headwordOf);
    readingsIndex.set(rows, index);
  }
  return index;
}

// Readings another headword's 教典 語音差異 gives the same spelling as a row of this one
// (official.otherAccents, lib/official.js), by the headword they belong to: a view row each, with
// that word's source and accents only and no attestations, so its card shows no other word's
// community details (built once per rows array).
const borrowedIndex = new WeakMap();
function borrowedByHeadword(rows) {
  let index = borrowedIndex.get(rows);
  if (!index) {
    index = new Map();
    for (const row of rows) {
      for (const { headword, source, id, accents } of row.official?.otherAccents ?? []) {
        const view = { key: row.key, hanji: row.hanji, tl: row.tl, headword, poj: row.poj, tps: row.tps, official: { sources: [{ source, id }], accents }, attestations: [] };
        index.set(headword, [...(index.get(headword) ?? []), view]);
      }
    }
    borrowedIndex.set(rows, index);
  }
  return index;
}

// The picked rows as headwords: each picked row brings every reading of its headword (from `rows`,
// all of them), then the readings borrowed from other headwords (a headword whose own readings all
// belong to other words has no card), and a headword sits where its first picked reading sits;
// [[row, …], …].
export function headwordGroups(picked, rows) {
  const index = readingsByHeadword(rows);
  const borrowed = borrowedByHeadword(rows);
  const groups = new Map();
  for (const row of picked) {
    const id = headwordOf(row);
    if (!groups.has(id)) groups.set(id, [...index.get(id), ...(borrowed.get(id) ?? [])]);
  }
  return [...groups.values()];
}

// An official row's sources as a card credits them: { name, href }; [] for
// other rows.
export const officialSources = (row) =>
  row.official?.sources
    // a page cached from before a source was added skips it instead of failing
    .filter(({ source }) => OFFICIAL_SOURCES[source])
    .map(({ source, id }) => {
      const { name, page } = OFFICIAL_SOURCES[source];
      return { name, href: page(id) };
    }) ?? [];

// The reading a join or a discussion names for a row (roadmap § Headwords, § Official base words):
// an official row follows its official reading's headword, so `official/<key>`; any other row
// follows its earliest attestation (compile.js orders them by date), so that entry's file.
export const joinTarget = (row) => (row.official ? readingPath(row.key) : entryPath(row.attestations[0].contributor, row.key));

// The word spelled (hanji, tl), for its card page, among indexed rows: matched by the key's
// normalization, so a link written with other spacing or case still finds it.
export function wordsSpelled(rows, hanji, tl) {
  const wanted = pairKey(hanji, tl);
  return rows.filter((row) => row.pair === wanted);
}

// Centres for circles of the given radii, packed around (0, 0), largest first: each circle goes
// where it touches two placed circles (or, second, beside the first) and lies nearest the centre
// on an ellipse `aspect` times as wide as tall, so the pack takes the shape of its box. Circles stay
// `gap` apart. Returns { x, y } in the order of `radii`.
export function packCircles(radii, { aspect = 1, gap = 0 } = {}) {
  const order = radii.map((_, i) => i).sort((a, b) => radii[b] - radii[a] || a - b);
  const placed = [];
  const fits = (x, y, r) => placed.every((c) => Math.hypot(x - c.x, y - c.y) >= c.r + r + gap - 1e-6);
  const distance = (x, y) => (x / aspect) ** 2 + y ** 2;
  for (const i of order) {
    const r = radii[i];
    const reach = r + gap;
    const candidates = [];
    if (placed.length === 0) candidates.push({ x: 0, y: 0 });
    if (placed.length === 1) candidates.push({ x: placed[0].r + reach, y: 0 }, { x: -(placed[0].r + reach), y: 0 });
    for (let a = 0; a < placed.length; a += 1) {
      for (let b = a + 1; b < placed.length; b += 1) candidates.push(...touching(placed[a], placed[b], reach));
    }
    let best = null;
    for (const p of candidates) if (fits(p.x, p.y, r) && (!best || distance(p.x, p.y) < distance(best.x, best.y))) best = p;
    placed.push({ ...best, r, i });
  }
  const centres = [];
  for (const { x, y, i } of placed) centres[i] = { x, y };
  return centres;
}

// The two centres at distance a.r + reach from a and b.r + reach from b (none when they cannot meet).
function touching(a, b, reach) {
  const da = a.r + reach;
  const db = b.r + reach;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.hypot(dx, dy);
  if (d === 0 || d > da + db || d < Math.abs(da - db)) return [];
  const along = (da * da - db * db + d * d) / (2 * d);
  const across = Math.sqrt(Math.max(0, da * da - along * along));
  const mx = a.x + (along * dx) / d;
  const my = a.y + (along * dy) / d;
  return [
    { x: mx + (across * dy) / d, y: my - (across * dx) / d },
    { x: mx - (across * dy) / d, y: my + (across * dx) / d },
  ];
}

// The homepage's tag circles for a width × height box (px): each circle's area follows its count
// (radius at least minRadius, so a small tag still holds its name), the circles fill about `fill`
// of the box and pack into its shape (packCircles). Returns the pack's bounding box and, per
// count, { r, x, y }.
export function tagCircles(counts, width, height, { fill = 0.55, gap = 6, minRadius = 22 } = {}) {
  const total = counts.reduce((sum, count) => sum + count, 0) || 1;
  const scale = Math.sqrt((fill * width * height) / (Math.PI * total));
  const radii = counts.map((count) => Math.max(minRadius, scale * Math.sqrt(count)));
  const centres = packCircles(radii, { aspect: width / height, gap });
  const circles = radii.map((r, i) => ({ r, ...centres[i] }));
  const box = {
    left: Math.min(...circles.map((c) => c.x - c.r)),
    top: Math.min(...circles.map((c) => c.y - c.r)),
    right: Math.max(...circles.map((c) => c.x + c.r)),
    bottom: Math.max(...circles.map((c) => c.y + c.r)),
  };
  return { box, circles };
}

// Hash routes: #/ the homepage, #/search the 揣詞 page, #/submit the choice of forms (#/submit/word 新詞, #/submit/accent
// 腔口差), #/tag/<name> a tag's cards, #/contributor/<name> a
// contributor's cards, #/word/<hanji>/<tl> one word's cards. Parts are URI-encoded, so a "/" inside a reading never splits the route.
export const tagRoute = (tag) => `#/tag/${encodeURIComponent(tag)}`;
export const contributorRoute = (name) => `#/contributor/${encodeURIComponent(name)}`;
export const wordRoute = (hanji, tl) => `#/word/${encodeURIComponent(hanji)}/${encodeURIComponent(tl)}`;
// the 修改 page of any community entry, by its file (entries/<login>/<key>.json); 我遮嘛按呢講 (an
// attestation of a reading) and 加一个讀音 (a new reading of its headword) by the reading's key,
// which official readings have too
export const editRoute = (login, key) => `#/edit/${login}/${key}`;
export const attestRoute = (key) => `#/attest/${key}`;
export const addReadingRoute = (key) => `#/add/${key}`;
const EDIT_ROUTE_RE = /^#\/edit\/([^/]+)\/([0-9a-f]{16})$/;
const READING_ROUTE_RE = /^#\/(attest|add)\/([0-9a-f]{16})$/;
// 問問題: the list and ask box, with the box's title prefilled from `ask` (the 揣詞 page's query), and
// one question by its discussion number
export function questionsRoute(ask = '') {
  const word = ask.trim();
  return word === '' ? '#/questions' : `#/questions?ask=${encodeURIComponent(word)}`;
}
export const questionRoute = (number) => `#/questions/${number}`;
// the number as QUESTION_NUMBER_RE (lib/entry.js) has it
const QUESTION_ROUTE_RE = /^#\/questions\/([1-9][0-9]{0,8})$/;

// A word as one line, "Hanji Tâi-lô" (either may be empty), as 複製詞目 copies it and the form names it.
export const wordLabel = ({ hanji, tl }) => [hanji, tl].filter(Boolean).join(' ');
// A word's name in a title: its Hanji, or its Tâi-lô when it has none.
export const wordTitle = ({ hanji, tl }) => hanji || tl;

// location.hash → { page, ... }; anything unknown or undecodable is the homepage.
export function parseRoute(hash) {
  if (hash === '#/submit') return { page: 'submit', form: null };
  if (hash === '#/submit/word') return { page: 'submit', form: 'word' };
  if (hash === '#/submit/accent') return { page: 'submit', form: 'accent' };
  if (hash === '#/search') return { page: 'search' };
  if (hash === '#/mine') return { page: 'mine' };
  if (/^#\/questions(\?|$)/.test(hash)) {
    return { page: 'questions', ask: new URLSearchParams(hash.slice('#/questions'.length)).get('ask') ?? '' };
  }
  const question = QUESTION_ROUTE_RE.exec(hash);
  if (question) return { page: 'question', number: Number(question[1]) };
  const reading = READING_ROUTE_RE.exec(hash);
  if (reading) return { page: reading[1], key: reading[2] };
  const edit = EDIT_ROUTE_RE.exec(hash);
  if (edit && LOGIN_RE.test(edit[1])) return { page: 'edit', login: edit[1], key: edit[2] };
  const parts = hash.split('/');
  try {
    if (parts[0] === '#' && parts[1] === 'tag' && parts.length === 3 && parts[2] !== '') {
      return { page: 'tag', tag: decodeURIComponent(parts[2]) };
    }
    if (parts[0] === '#' && parts[1] === 'contributor' && parts.length === 3 && parts[2] !== '') {
      return { page: 'contributor', name: decodeURIComponent(parts[2]) };
    }
    if (parts[0] === '#' && parts[1] === 'word' && parts.length === 4 && parts[3] !== '') {
      return { page: 'word', hanji: decodeURIComponent(parts[2]), tl: decodeURIComponent(parts[3]) };
    }
  } catch {
    // a malformed %-escape: fall through to the homepage
  }
  return { page: 'home' };
}

const pairKey = (hanji, tl) => `${normalizeHanji(hanji)}\n${normalizeTl(tl)}`;

// Community entries matching what the form's hanji and tl fields hold, each field searched;
// the exact (Hanji, Tâi-lô) pair comes first, the rest in search order.
export function findExisting(rows, hanji, tl, limit = 50) {
  const exactKey = hanji.trim() !== '' && tl.trim() !== '' ? pairKey(hanji, tl) : null;
  const seen = new Set();
  const found = [];
  for (const query of [hanji, tl]) {
    if (query.trim() === '') continue;
    for (const row of searchRows(rows, query, limit)) {
      if (seen.has(row.key)) continue;
      seen.add(row.key);
      found.push({ row, exact: pairKey(row.hanji, row.tl) === exactKey });
    }
  }
  return found.sort((x, y) => Number(y.exact) - Number(x.exact)).slice(0, limit);
}

// The Worker assigns the headword; a value of the right shape stands in for the site's check.
const PLACEHOLDER_HEADWORD = '0000000000000000';

// Form values → raw entry with every field present; place stays empty unless 其他 is among the
// accents, so unticking it never leaves a stale place behind.
export function formToRaw(values, identity) {
  const accents = values.accents ?? [];
  return {
    hanji: values.hanji ?? '',
    tl: values.tl ?? '',
    headword: PLACEHOLDER_HEADWORD,
    accents,
    tags: values.tags ?? [],
    place: accents.includes(ACCENT_OTHER) ? (values.place ?? '') : '',
    meaning: values.meaning ?? '',
    examples: values.examples ?? [],
    note: values.note ?? '',
    provenance: values.provenance ?? '',
    contributor: identity.login,
    contributor_id: identity.id,
    display_name: '',
    submitted: identity.today,
    editors: [],
    itaigi_contributors: [],
  };
}

// The site validates before the Worker sees the form; the Worker fills in the real identity,
// so a placeholder one stands in until sign-in.
const PLACEHOLDER_IDENTITY = Object.freeze({ login: 'placeholder', id: 1, today: '2000-01-01' });

export function checkForm(values, identity = PLACEHOLDER_IDENTITY) {
  return prepareEntry(formToRaw(values, identity));
}

// A word with every field it carries empty: { hanji, tl } on the 新詞 form, { tl, accents, place }
// for a 腔口差 reading.
export const isBlankWord = (word) => Object.values(word).every((value) => (Array.isArray(value) ? value.length === 0 : value.trim() === ''));

// Shared form values plus words → { entries, errors }. A word holds the fields that differ per row
// ({ hanji, tl }, or a 腔口差 reading's { tl, accents, place } with Hanji shared); errors on a
// word's own fields carry its row index, shared-field errors appear once. Blank extra rows are
// ignored; a pair repeated within the batch is an error on the later row.
export async function checkBatch(shared, words) {
  const entries = [];
  const errors = [];
  const firstRowOfKey = new Map();
  const filled = words.filter((word) => !isBlankWord(word));
  for (const [row, word] of words.entries()) {
    if (isBlankWord(word) && (filled.length > 0 || row > 0)) continue;
    const { entry, issues } = checkForm({ ...shared, ...word });
    for (const error of describeIssues(issues)) {
      if (error.field in word) errors.push({ ...error, row });
      else if (!errors.some((e) => e.field === error.field && e.example === error.example)) errors.push(error);
    }
    if (issues.length > 0) continue;
    const key = await entryKey(entry.hanji, entry.tl);
    if (firstRowOfKey.has(key)) {
      errors.push({ field: 'tl', row, text: t('form.repeatOf', { row: firstRowOfKey.get(key) + 1 }) });
      continue;
    }
    firstRowOfKey.set(key, row);
    entries.push({ entry, key, row });
  }
  return { entries, errors };
}

// D10 on the form: one's own pair is refused; another contributor's pair is an attestation, and so
// is a pair only an official dictionary lists (`official`, its sources).
export async function duplicateStatus(rows, hanji, tl, contributorId) {
  const key = await entryKey(hanji, tl);
  const row = rows.find((r) => r.key === key);
  if (!row) return { status: 'new', key };
  if (row.attestations.length === 0) return { status: 'official', key, row };
  if (contributorId && row.attestations.some((a) => a.contributor_id === contributorId)) {
    return { status: 'mine', key, row };
  }
  return { status: 'attested', key, row, contributors: [...new Set(row.attestations.flatMap(credit))] };
}

