import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALERT_MS, DATA_FILES, KEYSTROKE_QUERIES, overBudget, summarize, sustained } from '../scripts/latency.js';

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
  assert.deepEqual(overBudget(summarize([run(900, 40, 1)])), []);
  assert.deepEqual(overBudget(summarize([run(9000, 300, 1)])), [
    'latency: home median 9000 ms over its 1000 ms budget',
    'latency: search median 9000 ms over its 7700 ms budget',
    'latency: word median 9000 ms over its 1200 ms budget',
    'latency: keystroke median 300 ms over its 225 ms budget',
  ]);
});

test('sustained: a timing over its alert in both of the last two records, not in one alone', () => {
  const ok = summarize([run(1000, 40, 1)]);
  const slowWord = { ...ok, word: ALERT_MS.word + 1 };
  const slowKeys = { ...ok, keystroke: { ...ok.keystroke, a: { handler: 1, frame: ALERT_MS.keystroke + 50 } } };
  assert.deepEqual(sustained([]), []);
  assert.deepEqual(sustained([slowWord]), []);
  // an older slow run, then a fast one: recovered
  assert.deepEqual(sustained([slowWord, slowWord, ok]), []);
  assert.deepEqual(sustained([ok, slowWord, slowKeys]), []);
  assert.deepEqual(sustained([ok, { ...slowWord, ...slowKeys, word: 4500 }, { ...slowKeys, word: 5000 }]), [
    'word: 4500 ms, then 5000 ms (alert over 4000 ms)',
    'keystroke: 350 ms, then 350 ms (alert over 300 ms)',
  ]);
  // two runs over with nothing before them counts as setting in
  assert.deepEqual(sustained([slowWord, slowWord]), ['word: 4001 ms, then 4001 ms (alert over 4000 ms)']);
});

test('sustained: a slow timing already reported stays quiet, unless reminded', () => {
  const ok = summarize([run(1000, 40, 1)]);
  const slowWord = { ...ok, word: ALERT_MS.word + 1 };
  assert.deepEqual(sustained([slowWord, slowWord, slowWord]), []);
  assert.deepEqual(sustained([slowWord, slowWord, slowWord], { remind: true }), ['word: 4001 ms, then 4001 ms (alert over 4000 ms)']);
});
