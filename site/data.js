import { cardsFile, editsFile, entryKey } from '../lib/entry.js';
import { unpackOfficialRow, unpackStoredRow } from '../lib/official.js';
import { REFERENCE_FILE, unpackReferenceRow } from '../lib/reference.js';
import { headwordGroups, headwordOf, indexRows, officialKey } from './logic.js';

// The site's data files (built into dist/ by scripts/build-site.js), each fetched once and cached.

// Fetches and caches one JSON file; rejects on a network or HTTP failure, and a failed load is not
// cached, so the next call retries.
function cachedJson(path) {
  let promise;
  return () => {
    promise ??= fetch(path)
      .then((res) => {
        if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
        return res.json();
      })
      .catch((err) => {
        promise = undefined;
        throw err;
      });
    return promise;
  };
}

export const loadHome = cachedJson('home.json');
const loadSearch = cachedJson('search.json');
// official readings no one has attested yet, packed (lib/official.js)
const loadOfficial = cachedJson('official.json');

// Every word (community, iTaigi and official alike) with its search index (logic.js indexRows),
// built once both files are in, so cards never grow after they are drawn (roadmap § Official base
// words: two files fetched in parallel).
export const loadRows = (() => {
  let index = null;
  return () =>
    Promise.all([loadSearch(), loadOfficial()]).then(([rows, official]) => (index ??= indexRows([...rows, ...official.map(unpackOfficialRow)])));
})();

// Rows indexed per slice of INDEX_SLICE, handing the main thread back between slices: the reference
// words arrive while the reader may be typing, and indexing 50k rows at once held a phone-speed CPU
// (4× throttle) for ≈200 ms.
const INDEX_SLICE = 5000;
async function indexInSlices(packed) {
  const index = [];
  for (let start = 0; start < packed.length; start += INDEX_SLICE) {
    if (start > 0) await new Promise((resolve) => setTimeout(resolve));
    index.push(...indexRows(packed.slice(start, start + INDEX_SLICE).map(unpackReferenceRow)));
  }
  return index;
}

// The reference dictionaries' words (roadmap § Reference dictionaries) with their search index,
// fetched only by the search box once the main rows are in, and by a reference word's page: no
// other page waits for them.
// The packed file is not kept (not cachedJson): only its index stays in memory.
export const loadReference = (() => {
  // the indexed rows' promise; a failed load or index is not kept, so the next call retries
  let indexed = null;
  return () =>
    (indexed ??= fetch(REFERENCE_FILE)
      .then((res) => {
        if (!res.ok) throw new Error(`${REFERENCE_FILE}: HTTP ${res.status}`);
        return res.json();
      })
      .then(indexInSlices)
      .catch((err) => {
        indexed = null;
        throw err;
      }));
})();

// A word page's card (roadmap § Faster cold start C2), from the file of its key's prefix
// (lib/entry.js cardsFile, written by scripts/compile.js writeCards), each file fetched once:
// { group, examples, relations, definitions, officialZh }, `group` the readings on the key's card (logic.js headwordGroups), `examples`
// the headword's 教典 例句 by headword: its own as { hanji, tl } (roadmap § 俗唸作, 合音唸作 and 例句),
// or the ones quoted on its card as { hanji, tl, id, key, word } (詞目id, the reading's row key, the
// 詞目's Hanji; scripts/quoted-examples.js), `relations` its 近義 and 反義 by headword, { synonyms, antonyms } as
// [hanji, tl, key] lists (roadmap § Synonyms and antonyms), `definitions` its 教典 解說 by headword, { pos, text } (roadmap §
// 教典 definitions), `officialZh` the card's official 華語 (the
// rest of its equivalents are the community's). A spelling no row has: null.
const cardsFiles = new Map();
export const loadCard = async (hanji, tl) => loadCardByKey(await entryKey(hanji, tl));
// the same by the key, or its start as a word page's address has it (logic.js wordPath); a start two
// keys share finds neither, rather than the wrong word
export async function loadCardByKey(start) {
  const file = cardsFile(start);
  if (!cardsFiles.has(file)) cardsFiles.set(file, cachedJson(file));
  const cards = await cardsFiles.get(file)();
  const [key, ...others] = Object.keys(cards).filter((name) => name.startsWith(start));
  return key && others.length === 0 ? unpackCard(cards[key], key) : null;
}

// The 編輯記錄 of the word page of `key` (roadmap § Edit history), as site/history.js draws it; [] for none.
export const loadEdits = async (key) => (await cachedJson(editsFile(key))())[key] ?? [];

// One entry of a cards file, as loadCard gives it (the build draws the plain word pages from it too,
// scripts/word-pages.js).
export function unpackCard(card, key) {
  const rows = card.rows.map(unpackStoredRow);
  const row = rows.find((stored) => stored.key === key) ?? rows.find((stored) => officialKey(stored) === key);
  const headword = headwordOf(row);
  const [group] = headwordGroups([row], rows);
  const examples = (card.examples ?? []).map(([hanji, tl, id, rowKey, word]) => (id ? { hanji, tl, id, key: rowKey, word } : { hanji, tl }));
  const { synonyms = [], antonyms = [], definitions = [], officialZh = 0 } = card;
  const zh = rows.find((stored) => stored.equivalents && headwordOf(stored) === headword)?.equivalents.zh ?? [];
  return { group, examples: new Map([[headword, examples]]), relations: new Map([[headword, { synonyms, antonyms }]]), definitions: new Map([[headword, definitions.map(([pos, text]) => ({ pos, text }))]]), officialZh: zh.slice(0, officialZh) };
}

