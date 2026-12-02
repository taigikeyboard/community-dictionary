import { examplesFile, unpackOfficialRow } from '../lib/official.js';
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

// A headword's official examples [[hanji, tl]] (roadmap § 俗唸作, 合音唸作 and 例句), from the
// file of its prefix (lib/official.js examplesFile), each file fetched once; [] when it has none or
// the file fails to load: the card then shows without them.
const examplesFiles = new Map();
export function loadExamples(headword) {
  const file = examplesFile(headword);
  if (!examplesFiles.has(file)) examplesFiles.set(file, cachedJson(file));
  return examplesFiles.get(file)().then(
    (byHeadword) => byHeadword[headword] ?? [],
    () => [],
  );
}
