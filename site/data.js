import { unpackOfficialRow } from '../lib/official.js';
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

export const loadTagMap = cachedJson('tag-map.json');
export const loadStats = cachedJson('stats.json');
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
