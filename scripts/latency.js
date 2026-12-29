#!/usr/bin/env node
import { appendFile, readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

// Measures the live site (roadmap § Latency monitoring): a cold homepage, a cold 揣詞 search until
// its first result, a cold word page, then the search box's own time per keystroke once every word
// (the reference dictionaries' included) is in, and the bytes each data file costs. Each run is a
// fresh browser context (no cache) under one fixed throttle, so runs compare across days; it sees
// the site from wherever the machine runs (a GitHub runner reaches a US edge, not a Taiwan one) and,
// up to Cloudflare's 10-minute cache after a deploy, may still see the previous build. The medians
// of `--runs` runs are printed as a table, appended to `--out` as one JSON line, and to the job
// summary in CI. Needs the playwright package and its Chromium (CI installs both; locally:
// `npm i --no-save playwright && npx playwright install chromium`).
//
//   node scripts/latency.js [--url https://taigikeyboard.tw/community-dictionary/] [--runs 5] [--out file.jsonl]
//
// With --sustained, no browser: prints one line per timing over its ALERT_MS in both of the last two
// records of a history file that was not already over in the record before them (latency.yml posts
// them to Discord #ci-alerts), nothing when none is; --remind prints every such timing, already
// reported or not (the daily run's reminder).
//
//   node scripts/latency.js --sustained latency.jsonl [--remind]

const DEFAULT_URL = 'https://taigikeyboard.tw/community-dictionary/';
// A mid-range phone on 4G: fixed numbers rather than a DevTools preset, whose values have changed
// between Chrome versions.
const PROFILE = { name: '4G 9 Mbps down / 1.5 Mbps up / 150 ms RTT, CPU ×4', download: 9e6 / 8, upload: 1.5e6 / 8, latency: 150, cpu: 4 };
// A query a reader types and the result row it must bring (嘴巴 reaches 喙 through its 華語).
const COLD_QUERY = { text: '嘴巴', expect: '喙' };
// a query the reference dictionaries answer: its first reference row (#/ref/ link) says they are in
const REFERENCE_QUERY = 'a';
const WORD_PAGE = 'word/tshui-1a3ec949';
// keystroke queries once the words are in: Hanji, Tâi-lô, 華語, English, one-letter worst case
export const KEYSTROKE_QUERIES = ['食', 'tsia̍h', '嘴巴', 'father', 'a'];
export const DATA_FILES = ['home.json', 'search.json', 'official.json', 'reference.json'];
// Medians above these get a warning (never a failure: shared CI machines vary run to run); about
// 1.5× the first CI run after § Faster cold start (2026-12-03, f09a53643: home 646, search 5,147,
// word 780, slowest keystroke frame 150 ms).
const BUDGET_MS = { home: 1000, search: 7700, word: 1200, keystroke: 225 };
// Medians a reader feels as broken (maintainer 2026-12-03): a timing over its value in two runs in a
// row sends an alert; a single slow run (a busy CI machine) does not.
export const ALERT_MS = { home: 2000, search: 8000, word: 4000, keystroke: 300 };
const TIMEOUT_MS = 120_000;

const median = (values) => {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

// A fresh, throttled page: CPU and network through the Chrome DevTools Protocol, cache off.
// Network.emulateNetworkConditions is deprecated in newer protocols (emulateNetworkConditionsByRule);
// it still works under the pinned playwright@1.65.2 (latency.yml): recheck on the next upgrade.
async function throttledPage(browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: PROFILE.latency, downloadThroughput: PROFILE.download, uploadThroughput: PROFILE.upload });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: PROFILE.cpu });
  return { context, page };
}

// ms from navigation start until `ready` (a function run in the page) is true; a timeout names `what`
async function timeUntil(page, what, ready, arg) {
  const handle = await page.waitForFunction(ready, arg, { timeout: TIMEOUT_MS, polling: 'raf' }).catch((error) => {
    throw new Error(`latency: ${what} not reached within ${TIMEOUT_MS} ms`, { cause: error });
  });
  await handle.dispose();
  return page.evaluate(() => performance.now());
}

// Each query typed anew 5 times: { query: { handler: [ms], frame: [ms] } }, `handler` the input
// event's own work (the search box redraws its menu synchronously), `frame` to the frame after the
// redraw (layout and paint included; one-frame resolution).
async function keystrokeTimes(page, queries) {
  return page.evaluate(async (list) => {
    const field = document.querySelector('main input[type=search]');
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const type = (value) => {
      field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const times = {};
    for (const query of list) {
      const handler = [];
      const painted = [];
      for (let i = 0; i < 5; i++) {
        type('');
        await frame();
        const start = performance.now();
        type(query);
        handler.push(performance.now() - start);
        await frame();
        painted.push(performance.now() - start);
      }
      times[query] = { handler, frame: painted };
    }
    return times;
  }, queries);
}

// A cold visit of `url` + `path` in a fresh throttled context: `measure(page)`'s result.
async function coldVisit(browser, url, path, measure) {
  const { context, page } = await throttledPage(browser);
  await page.goto(`${url}${path}`, { waitUntil: 'commit', timeout: TIMEOUT_MS });
  const result = await measure(page);
  await context.close();
  return result;
}

// One cold visit each, plus the keystroke times and transfer sizes.
async function run(browser, url) {
  const home = await coldVisit(browser, url, '', async (page) => ({
    home: await timeUntil(page, 'the homepage word of the day', () => document.querySelector('.today-hanji') !== null),
    ttfb: await page.evaluate(() => performance.getEntriesByType('navigation')[0].responseStart),
  }));
  const search = await coldVisit(browser, url, '#/search', async (page) => {
    const input = page.locator('main input[type=search]').first();
    await input.waitFor({ timeout: TIMEOUT_MS });
    await input.fill(COLD_QUERY.text);
    const ms = await timeUntil(page, `the first result for ${COLD_QUERY.text}`, (expect) => [...document.querySelectorAll('.results .result-hanji')].some((el) => el.textContent === expect), COLD_QUERY.expect);
    // every query then meets the same words: wait for the reference dictionaries' rows too
    await input.fill(REFERENCE_QUERY);
    await timeUntil(page, 'the reference dictionaries', () => document.querySelector('.results a[href^="#/ref/"]') !== null);
    return {
      search: ms,
      keystrokes: await keystrokeTimes(page, KEYSTROKE_QUERIES),
      bytes: await page.evaluate(
        (files) => Object.fromEntries(files.map((file) => [file, performance.getEntriesByType('resource').find((entry) => entry.name.endsWith(`/${file}`))?.transferSize ?? null])),
        DATA_FILES,
      ),
    };
  });
  const word = await coldVisit(browser, url, WORD_PAGE, async (page) => ({
    word: await timeUntil(page, 'the word page live card', () => document.querySelector('.word-card button') !== null),
  }));
  return { ...home, ...search, ...word };
}

// Over `runs`: the median ms of each timing (per keystroke query { handler, frame }, over every
// run's samples), and each data file's transfer size (the same file every run, so the first measured).
export function summarize(runs) {
  const medianOf = (pick) => Math.round(median(runs.map(pick)));
  return {
    ttfb: medianOf((r) => r.ttfb),
    home: medianOf((r) => r.home),
    search: medianOf((r) => r.search),
    word: medianOf((r) => r.word),
    keystroke: Object.fromEntries(
      KEYSTROKE_QUERIES.map((query) => [
        query,
        { handler: Math.round(median(runs.flatMap((r) => r.keystrokes[query].handler))), frame: Math.round(median(runs.flatMap((r) => r.keystrokes[query].frame))) },
      ]),
    ),
    bytes: Object.fromEntries(DATA_FILES.map((file) => [file, runs.find((r) => r.bytes[file] !== null)?.bytes[file] ?? null])),
  };
}

function table(summary) {
  const kb = (n) => (n === null ? '—' : `${Math.round(n / 1024)} KB`);
  const lines = [
    `Profile: ${PROFILE.name}`,
    '',
    '| What | Median |',
    '|---|---|',
    `| Homepage: first byte | ${summary.ttfb} ms |`,
    `| Homepage: word of the day shown | ${summary.home} ms |`,
    `| 揣詞, cold: first result for 「${COLD_QUERY.text}」 | ${summary.search} ms |`,
    `| Word page, cold: card shown | ${summary.word} ms |`,
    ...KEYSTROKE_QUERIES.map((query) => `| Keystroke 「${query}」: handler / to next frame | ${summary.keystroke[query].handler} / ${summary.keystroke[query].frame} ms |`),
    ...DATA_FILES.map((file) => `| ${file} transferred | ${kb(summary.bytes[file])} |`),
  ];
  return `${lines.join('\n')}\n`;
}

// a summary's checked timings, the slowest keystroke frame standing for all keystrokes
const checked = (summary) => ({
  home: summary.home,
  search: summary.search,
  word: summary.word,
  keystroke: Math.max(...Object.values(summary.keystroke).map((times) => times.frame)),
});

// one line per median over its budget, as a CI warning
export function overBudget(summary) {
  return Object.entries(checked(summary))
    .filter(([name, ms]) => ms > BUDGET_MS[name])
    .map(([name, ms]) => `latency: ${name} median ${ms} ms over its ${BUDGET_MS[name]} ms budget`);
}

// one line per timing over its ALERT_MS in both of the last two records (summaries, oldest first)
// and, unless `remind`, not in the one before them: each deploy runs the check, so a slow timing
// is posted once when it sets in, not on every run while it lasts
export function sustained(records, { remind = false } = {}) {
  if (records.length < 2) return [];
  const [before, previous, latest] = [records.length > 2 ? checked(records.at(-3)) : null, ...records.slice(-2).map(checked)];
  const over = (timings, name) => timings !== null && timings[name] > ALERT_MS[name];
  return Object.keys(ALERT_MS)
    .filter((name) => over(previous, name) && over(latest, name) && (remind || !over(before, name)))
    .map((name) => `${name}: ${previous[name]} ms, then ${latest[name]} ms (alert over ${ALERT_MS[name]} ms)`);
}

async function main() {
  const { values } = parseArgs({ options: { url: { type: 'string', default: DEFAULT_URL }, runs: { type: 'string', default: '5' }, out: { type: 'string' }, sustained: { type: 'string' }, remind: { type: 'boolean', default: false } } });
  if (values.sustained) {
    const records = (await readFile(values.sustained, 'utf8')).split('\n').filter(Boolean).map((line) => JSON.parse(line));
    for (const line of sustained(records, { remind: values.remind })) console.log(line);
    return;
  }
  const runCount = Number(values.runs);
  if (!Number.isInteger(runCount) || runCount < 1) throw new Error(`latency: --runs must be a whole number of at least 1, not ${values.runs}`);
  const url = values.url.endsWith('/') ? values.url : `${values.url}/`;
  const { chromium } = await import('playwright').catch((error) => {
    throw new Error('latency: cannot load playwright; run `npm i --no-save playwright && npx playwright install chromium`', { cause: error });
  });
  const browser = await chromium.launch();
  const runs = [];
  try {
    for (let i = 0; i < runCount; i++) runs.push(await run(browser, url));
  } finally {
    await browser.close();
  }
  const summary = summarize(runs);
  const text = table(summary);
  process.stdout.write(text);
  for (const line of overBudget(summary)) console.log(`::warning::${line}`);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `## Site latency\n\n${text}`);
  if (values.out) {
    // DEPLOYED_SHA: the deploy that triggered the run (latency.yml); else the checked-out commit
    const commit = process.env.DEPLOYED_SHA || process.env.GITHUB_SHA || null;
    const record = { date: new Date().toISOString(), commit, url, profile: PROFILE.name, runs: runs.length, ...summary };
    await appendFile(values.out, `${JSON.stringify(record)}\n`);
  }
}

if (import.meta.main) await main();
