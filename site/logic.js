import {
  ACCENT_OTHER,
  credit,
  entryKey,
  entryPath,
  fromImport,
  fromItaigi,
  LOGIN_RE,
  MAX_WORDS,
  pairText,
  prepareEntry,
  splitPlaces,
} from '../lib/entry.js';
import { EQUIVALENT_LANGS } from '../lib/equivalents.js';
import { OFFICIAL_SOURCES, readingPath } from '../lib/official.js';
import { REFERENCE_SOURCES } from '../lib/reference.js';
import { describeIssues, t } from './strings.js';
import { TAG_BY_NAME, tagWithChildren, withoutCoveredGroups } from './tags.js';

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
      pair: pairText(row.hanji, row.tl),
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

// Per language, every row carrying its card's equivalents in it (scripts/compile.js
// withEquivalents) with those values as written and lower-cased (matched case-free), built once per
// rows array: { lang: [{ row, values: [{ value, folded }] }] }.
const equivalentIndex = new WeakMap();
function equivalentRows(rows) {
  if (!equivalentIndex.has(rows)) {
    const byLang = {};
    for (const lang of EQUIVALENT_LANGS) {
      const carrying = rows.filter((row) => row.equivalents?.[lang]);
      byLang[lang] = carrying.map((row) => ({ row, values: row.equivalents[lang].map((value) => ({ value, folded: value.toLowerCase() })) }));
    }
    equivalentIndex.set(rows, byLang);
  }
  return equivalentIndex.get(rows);
}

// Cards whose equivalents in `lang` (zh, en or ja) match the query, case-free (roadmap § Search by
// Mandarin), skipping the headwords in `skip` (those listed above them): a value equal to it first,
// then one starting with it, then one holding it, each group in row order, at most `limit`;
// [{ row (the row carrying them), values (the matching ones, as written) }].
export function searchEquivalents(rows, query, { lang, limit = 50, skip = new Set() }) {
  const q = query.trim().toLowerCase();
  if (q === '') return [];
  const ranked = [[], [], []];
  for (const { row, values } of equivalentRows(rows)[lang] ?? []) {
    const matching = values.filter(({ folded }) => folded.includes(q));
    if (matching.length === 0 || skip.has(headwordOf(row))) continue;
    const rank = matching.some(({ folded }) => folded === q) ? 0 : matching.some(({ folded }) => folded.startsWith(q)) ? 1 : 2;
    // a group already holding `limit` cannot reach the result: a one-character query meets thousands
    if (ranked[rank].length < limit) ranked[rank].push({ row, values: matching.map(({ value }) => value) });
  }
  return ranked.flat().slice(0, limit);
}

// contributors' own tags (not in the site's list), gathered once per loaded set of rows
const ownTagsOf = new WeakMap();
function ownTags(rows) {
  if (!ownTagsOf.has(rows)) {
    ownTagsOf.set(rows, new Set(rows.flatMap((row) => [...row.attestations.flatMap((a) => a.tags), ...(row.official?.editors ? row.official.tags : [])]).filter((tag) => !TAG_BY_NAME.has(tag))));
  }
  return ownTagsOf.get(rows);
}

// Tags matching the query, for the search box: the site's groups by name, by ja / en label
// (case-free) or by a tl syllable start (breaks optional); their children only by name, label or tl
// that the query starts or equals (some 110 children would otherwise bury the words under loose
// matches); contributors' own tags (from any row's attestations) by name. Exact matches first, then
// the site's tags in list order, then contributors' own in first-seen order.
export function searchTags(rows, query, limit = 50) {
  const q = query.trim();
  if (q === '') return [];
  const lower = q.toLowerCase();
  const compactQuery = compact(foldSearch(q));
  const exact = [];
  const rest = [];
  for (const tag of TAG_BY_NAME.values()) {
    const labels = [tag.ja, tag.en.toLowerCase()];
    // groups carry a children list (maybe empty), children none
    const isGroup = Array.isArray(tag.children);
    const hit = (text, part) => (isGroup ? text.includes(part) : text.startsWith(part));
    const folded = foldSearch(tag.tl);
    const tlHit = isGroup ? startsSyllable(syllableTails(folded), compactQuery) : compactQuery !== '' && compact(folded).startsWith(compactQuery);
    if (tag.name === q || labels.includes(lower)) exact.push(tag.name);
    else if (hit(tag.name, q) || labels.some((label) => hit(label, lower)) || tlHit) rest.push(tag.name);
  }
  for (const tag of ownTags(rows)) {
    if (tag === q) exact.push(tag);
    else if (tag.includes(q)) rest.push(tag);
  }
  return [...exact, ...rest].slice(0, limit);
}

// A row's tags: its contributors', then those its official reading's source gives (roadmap § Official
// tags), less a group whose child is there too (a contributor's 家私 beside the line's 工具);
// `official: false` keeps the contributors' alone, as the word of the day shows them.
export function rowTags(row, { official = true } = {}) {
  return withoutCoveredGroups([...new Set([...row.attestations.flatMap((a) => a.tags), ...(official ? (row.official?.tags ?? []) : [])])]);
}

// Every word carrying `tag` (a name: from the site's list or a contributor's own) or, for a group,
// one of its children, for the tag's card page; `official` as rowTags. Checked without building each
// row's list: it runs per tag over every row.
export function wordsWithTag(rows, tag, { official = true } = {}) {
  const names = new Set(tagWithChildren(tag));
  const carries = (tags) => tags.some((name) => names.has(name));
  return rows.filter((row) => row.attestations.some((a) => carries(a.tags)) || (official && Boolean(row.official) && carries(row.official.tags)));
}

// The names an attestation is found under on contributor pages: those credited (its credited names,
// else its GitHub login), the GitHub login it was given from under credited names unless it came
// from iTaigi (the homepage pictures link logins), and its editors.
const namesOf = (a) => [...credit(a), ...(fromItaigi(a) ? [] : [a.contributor]), ...a.editors.map((e) => e.login)];
// the logins that edited a row's official reading (roadmap § Editing official readings)
const officialEditors = (row) => row.official?.editors?.map((e) => e.login) ?? [];
const rowNames = (row) => [...row.attestations.flatMap(namesOf), ...officialEditors(row)];

// Every word one person gave or edited, for their card page.
export const wordsByContributor = (rows, name) => rows.filter((row) => row.attestations.some((a) => namesOf(a).includes(name)) || officialEditors(row).includes(name));

// The name iTaigi credits a word to when its author left none: not a person, so no line in the index.
export const ANONYMOUS = '匿名';
const byName = new Intl.Collator('zh-Hant-TW');

// The 貢獻者 page: the names credited on a card or as its editors, each { name, count } with count
// = wordsByContributor's, most first (a shared account's login stays behind its credited names).
// `site`: words given here and editors; `itaigi`: iTaigi's credits; a name in both stays in `site`.
export function contributorIndex(rows) {
  const counts = new Map();
  const listed = new Set();
  const site = new Set();
  for (const row of rows) {
    for (const name of officialEditors(row)) {
      listed.add(name);
      site.add(name);
    }
    for (const name of new Set(rowNames(row))) counts.set(name, (counts.get(name) ?? 0) + 1);
    for (const a of row.attestations) {
      const credited = credit(a);
      const editors = a.editors.map((e) => e.login);
      for (const name of [...credited, ...editors]) listed.add(name);
      for (const name of fromItaigi(a) ? editors : [...credited, ...editors]) site.add(name);
    }
  }
  listed.delete(ANONYMOUS);
  const list = [...listed].map((name) => ({ name, count: counts.get(name) })).sort((a, b) => b.count - a.count || byName.compare(a.name, b.name));
  return { site: list.filter((c) => site.has(c.name)), itaigi: list.filter((c) => !site.has(c.name)) };
}

// What a reading's byline names, as plain data (maintainer 2026-12-04: fewer repeated sources).
// An official reading names its dictionaries instead of what a one-time import brought (iTaigi,
// 實齋, 建中: their names, editors and the iTaigi link); whoever gave it on the site stays. 匿名
// (iTaigi's word for an author who left no name) is not a person, so no byline names it.
// `contributors` are { name, provenance }, the provenance (這个講法) of the first attestation
// crediting the name; `sources` { name, short, href }.
// A card leaves out a byline that repeats the reading above (site/cards.js wordCard).
const ITAIGI_LINK = { name: 'iTaigi', href: 'https://itaigi.tw/' };
export function bylineOf(row) {
  const official = officialSources(row);
  const credited = official.length > 0 ? row.attestations.filter((a) => !fromImport(a)) : row.attestations;
  const names = [...new Set(credited.flatMap(credit))];
  const contributors = names.filter((name) => name !== ANONYMOUS).map((name) => ({ name, provenance: credited.find((a) => credit(a).includes(name)).provenance }));
  const editors = [...new Set([...credited.flatMap((a) => a.editors.map((e) => e.login)), ...officialEditors(row)])].filter((login) => !names.includes(login));
  const itaigi = official.length === 0 && row.attestations.some(fromItaigi) ? [ITAIGI_LINK] : [];
  return { contributors, editors, sources: [...itaigi, ...official] };
}

// A row's headword ID: search.json leaves it out when it is the row's own key (scripts/compile.js).
export const headwordOf = (row) => row.headword ?? row.key;

// The site tag of borrowed words (site/tags.js).
export const LOANWORD_TAG = '外來語';
// A card's origins [[lang, word]], from the one of its rows carrying them (scripts/compile.js withEtymologies).
export const cardEtymology = (group) => group.find((row) => row.etymology)?.etymology ?? [];

// A reading's accents as a card lists them: the official ones, then each attestation's, 其他 shown
// as its places, once each.
export const rowAccents = (row) => [
  ...new Set([...(row.official ? [row.official] : []), ...row.attestations].flatMap(({ accents, place }) => accents.flatMap((accent) => (accent === ACCENT_OTHER && place ? splitPlaces(place) : accent)))),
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
// [[row, …], …]. Its 教典 詞目's own reading (official.main, 教典's 主音讀) leads its card; the others
// keep search.json's order (maintainer 2026-12-03: order only, not content).
export function headwordGroups(picked, rows) {
  const index = readingsByHeadword(rows);
  const borrowed = borrowedByHeadword(rows);
  const groups = new Map();
  const mainFirst = (a, b) => (b.official?.main === true) - (a.official?.main === true);
  for (const row of picked) {
    const id = headwordOf(row);
    if (!groups.has(id)) groups.set(id, [...index.get(id).toSorted(mainFirst), ...(borrowed.get(id) ?? [])]);
  }
  return [...groups.values()];
}

// An official row's sources as a card credits them: { name, href }; [] for
// other rows.
const SOURCES = { ...OFFICIAL_SOURCES, ...REFERENCE_SOURCES };
export const officialSources = (row) =>
  row.official?.sources
    // a page cached from before a source was added skips it instead of failing
    .filter(({ source }) => SOURCES[source])
    .map(({ source, id }) => {
      const { name, short, page, url } = SOURCES[source];
      return { name, short, href: page?.(id) ?? url };
    }) ?? [];

// A row's key in official/, which a respelling leaves as it was (lib/corrections.js); any other row's own.
export const officialKey = (row) => row.official?.importedKey ?? row.key;

// The reading a join or a discussion names for a row (roadmap § Headwords, § Official base words):
// an official row follows its official reading's headword, so `official/<key>`; any other row
// follows its earliest attestation (compile.js orders them by date), so that entry's file.
export const joinTarget = (row) => (row.official ? readingPath(officialKey(row)) : entryPath(row.attestations[0].contributor, row.key));

// The word spelled (hanji, tl), for its card page, among indexed rows: matched by the key's
// normalization, so a link written with other spacing or case still finds it.
export function wordsSpelled(rows, hanji, tl) {
  const wanted = pairText(hanji, tl);
  return rows.filter((row) => row.pair === wanted);
}

// how many of the newest community words dist/home.json carries (scripts/home.js), paged on the
// homepage HOME_PAGE_SIZE at a time: older ones are on their contributors' pages (maintainer 2026-12-02)
export const HOME_RECENT = 100;
// one page of 新貢獻 ê 詞: five rows of its two columns
export const HOME_PAGE_SIZE = 10;

// page `page` (from 0, held within the pages there are) of `words`, HOME_PAGE_SIZE to a page, and how
// many pages there are (at least 1, so an empty list still reads 1 / 1)
export function recentPage(words, page) {
  const pages = Math.max(1, Math.ceil(words.length / HOME_PAGE_SIZE));
  const at = Math.min(Math.max(0, page), pages - 1);
  return { page: at, pages, words: words.slice(at * HOME_PAGE_SIZE, (at + 1) * HOME_PAGE_SIZE) };
}

// 隨機一个詞: a word of `pool` (dist/home.json today) picked at random on each visit; `random`
// returns [0, 1) like Math.random; null for an empty pool.
export const randomWord = (pool, random = Math.random) => pool[Math.floor(random() * pool.length)] ?? null;

// Hash routes: #/ the homepage, #/search the 揣詞 page, #/submit the choice of forms (#/submit/word 新詞, #/submit/accent
// 腔口差), #/tag/<name> a tag's cards, #/contributor/<name> a
// contributor's cards. Parts are URI-encoded, so a "/" inside a reading never splits the route.
export const tagRoute = (tag) => `#/tag/${encodeURIComponent(tag)}`;
export const contributorRoute = (name) => `#/contributor/${encodeURIComponent(name)}`;
// A card's own page (roadmap § Word page addresses), a file the build writes (scripts/word-pages.js),
// under the site root: word/<toneless Tâi-lô>-<the start of a reading's key>. Toneless Tâi-lô alone
// names several cards (13,584 of 52,952 share theirs), and the key finds the card again when the
// spelling before it changes (site/app.js renderMissing).
const SLUG_LENGTH = 60;
const PAGE_KEY_LENGTH = 8;
export function wordPath({ tl, key }) {
  let slug = foldSearch(tl).replace(/[^a-z]+/g, '-').replace(/^-/, '');
  // cut at a syllable, so no half syllable shows
  if (slug.length > SLUG_LENGTH) slug = slug.slice(0, slug.lastIndexOf('-', SLUG_LENGTH));
  return `word/${[slug.replace(/-$/, ''), key.slice(0, PAGE_KEY_LENGTH)].filter(Boolean).join('-')}`;
}
// The reading a card's page is named by: the one that founded the headword, else the official one
// leading it, so a reading added later, even one listed first, leaves the address as it was.
export const pageReading = (group) =>
  group.find((row) => row.key === headwordOf(row)) ?? group.find((row) => row.official?.main) ?? group.find((row) => row.official) ?? group[0];
export function wordRoute(group) {
  const reading = pageReading(group);
  return wordPath({ tl: reading.tl, key: officialKey(reading) });
}
// a pathname → the key's start in it, or null
export const pageKeyOf = (pathname) => /\/word\/(?:[a-z-]+-)?([0-9a-f]{8})(?:\.html)?\/?$/.exec(pathname)?.[1] ?? null;
// #/word/<hanji>/<tl>: the word page's address until 2026-12-29, in links shared before; and for a
// word known by its spelling alone. It goes on to the word's page (site/app.js renderWordLink).
export const wordLink = (hanji, tl) => `#/word/${encodeURIComponent(hanji)}/${encodeURIComponent(tl)}`;
// a reference dictionary's word (roadmap § Reference dictionaries), on a page of its own
export const refRoute = (hanji, tl) => `#/ref/${encodeURIComponent(hanji)}/${encodeURIComponent(tl)}`;
// the 修改 page of any community entry, by its file (entries/<login>/<key>.json); 阮遮嘛按呢講 (an
// attestation of a reading), 加一个讀音 (a new reading of its headword) and 加詞源 (where the card's
// word was borrowed from) by the reading's key,
// which official readings have too
export const editRoute = (login, key) => `#/edit/${login}/${key}`;
// the 修改 page of an official reading, by its key in official/ ("official" could be a login)
export const officialEditRoute = (key) => `#/edit-official/${key}`;
export const attestRoute = (key) => `#/attest/${key}`;
export const addReadingRoute = (key) => `#/add/${key}`;
export const addEtymologyRoute = (key) => `#/etymology/${key}`;
const EDIT_ROUTE_RE = /^#\/edit\/([^/]+)\/([0-9a-f]{16})$/;
const READING_ROUTE_RE = /^#\/(attest|add|etymology|edit-official)\/([0-9a-f]{16})$/;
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
// wordLabel read back into { hanji, tl }: the Tâi-lô starts after the last part holding a Hanji (a
// phrase's Hanji may hold spaces), else after the first part; one part alone is a Tâi-lô. A few
// words that mix Hanji and Tâi-lô in one field cannot be told apart.
export function parseWordLabel(label) {
  const parts = label.split(' ');
  if (parts.length === 1) return { hanji: '', tl: label };
  const start = Math.max(1, parts.findLastIndex((part) => /\p{Script=Han}/u.test(part)) + 1);
  return { hanji: parts.slice(0, start).join(' '), tl: parts.slice(start).join(' ') };
}
// A word's name in a title: its Hanji, or its Tâi-lô when it has none.
export const wordTitle = ({ hanji, tl }) => hanji || tl;

// location.hash → { page, ... }; anything unknown or undecodable is the homepage.
export function parseRoute(hash) {
  if (hash === '#/submit') return { page: 'submit', form: null };
  if (hash === '#/submit/word') return { page: 'submit', form: 'word' };
  if (hash === '#/submit/accent') return { page: 'submit', form: 'accent' };
  if (hash === '#/search') return { page: 'search' };
  if (hash === '#/mine') return { page: 'mine' };
  if (hash === '#/contributors') return { page: 'contributors' };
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
    if (parts[0] === '#' && (parts[1] === 'word' || parts[1] === 'ref') && parts.length === 4 && parts[3] !== '') {
      return { page: parts[1], hanji: decodeURIComponent(parts[2]), tl: decodeURIComponent(parts[3]) };
    }
  } catch {
    // a malformed %-escape: fall through to the homepage
  }
  return { page: 'home' };
}

// Community entries matching what the form's hanji and tl fields hold, each field searched;
// the exact (Hanji, Tâi-lô) pair comes first, the rest in search order.
export function findExisting(rows, hanji, tl, limit = 50) {
  const exactKey = hanji.trim() !== '' && tl.trim() !== '' ? pairText(hanji, tl) : null;
  const seen = new Set();
  const found = [];
  for (const query of [hanji, tl]) {
    if (query.trim() === '') continue;
    for (const row of searchRows(rows, query, limit)) {
      if (seen.has(row.key)) continue;
      seen.add(row.key);
      found.push({ row, exact: pairText(row.hanji, row.tl) === exactKey });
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
    place: accents.includes(ACCENT_OTHER) ? (values.place ?? '') : '',
    tags: values.tags ?? [],
    examples: values.examples ?? [],
    note: values.note ?? '',
    provenance: values.provenance ?? '',
    source: '',
    contributor: identity.login,
    contributor_id: identity.id,
    credits: [],
    submitted: identity.today,
    editors: [],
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

