import { equivalentsFile } from '../lib/equivalents.js';
import { examplesFile, unpackOfficialRow } from '../lib/official.js';
import { REFERENCE_FILE, unpackReferenceRow } from '../lib/reference.js';
import { indexRows } from './logic.js';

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

// A loader of one headword's entry in the per-prefix files compile writes (writeByHeadword):
// `fileOf(headword)` names the file, each fetched once; `pick(entry)` shapes the headword's entry,
// undefined when it has none or the file fails to load (the card then shows without it).
function byHeadword(fileOf, pick) {
  const files = new Map();
  return (headword) => {
    const file = fileOf(headword);
    if (!files.has(file)) files.set(file, cachedJson(file));
    return files.get(file)().then((entries) => pick(entries[headword]), () => pick(undefined));
  };
}

// A headword's examples, from the file of its prefix (lib/official.js examplesFile, written by
// scripts/compile.js writeExamples), each file fetched once: its own 教典 例句 as { hanji, tl } (roadmap
// § 俗唸作, 合音唸作 and 例句), or the 教典 例句 quoted on its card as { hanji, tl, id, key, word }
// (詞目id, the reading's row key, the 詞目's Hanji; scripts/quoted-examples.js). [] when it has none
// or the file fails to load: the card then shows without them.
export const loadExamples = byHeadword(examplesFile, (examples = []) => examples.map(([hanji, tl, id, key, word]) => (id ? { hanji, tl, id, key, word } : { hanji, tl })));

// A card's equivalents { lang: [value] } (roadmap § Equivalents), from the file of its headword's
// prefix (lib/equivalents.js equivalentsFile, written by scripts/compile.js writeCardEquivalents), each
// file fetched once; the official values come first. {} when it has none or the file fails to load.
export const loadEquivalents = byHeadword(equivalentsFile, (card = {}) => Object.fromEntries(Object.entries(card).map(([lang, values]) => [lang, values.map(([value]) => value)])));
