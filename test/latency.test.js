import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DATA_FILES, KEYSTROKE_QUERIES, overBudget, summarize } from '../scripts/latency.js';

// The live-latency report's arithmetic (scripts/latency.js); the browser runs stay in CI.

const run = (ms, frame, searchBytes) => ({
  ttfb: ms,
  home: ms,
  search: ms,
  word: ms,
  keystrokes: Object.fromEntries(KEYSTROKE_QUERIES.map((query) => [query, { handler: [ms / 100], frame: [frame] }])),
  bytes: Object.fromEntries(DATA_FILES.map((file) => [file, { 'home.json': 1, 'search.json': searchBytes, 'official.json': 3 }[file] ?? null])),
});

test('summarize: medians of the timings (an even count averages the middle two; keystrokes over every run\'s samples), each file\'s first measured size', () => {
  const summary = summarize([run(1000, 30, null), run(3000, 50, 2), run(2000, 40, 2), run(4000, 60, 2)]);
  assert.equal(summary.home, 2500);
  assert.deepEqual(summary.keystroke.a, { handler: 25, frame: 45 });
  assert.deepEqual(summary.bytes, { 'home.json': 1, 'search.json': 2, 'official.json': 3, 'reference.json': null });
});

test('overBudget: one warning per timing over its budget, the slowest keystroke frame standing for all', () => {
  assert.deepEqual(overBudget(summarize([run(1000, 40, 1)])), []);
  assert.deepEqual(overBudget(summarize([run(9000, 200, 1)])), [
    'latency: home median 9000 ms over its 2000 ms budget',
    'latency: search median 9000 ms over its 8500 ms budget',
    'latency: word median 9000 ms over its 8000 ms budget',
    'latency: keystroke median 200 ms over its 150 ms budget',
  ]);
});
