#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CORRECTIONS_DIR } from '../lib/corrections.js';
import { entryKey, serializeEntry } from '../lib/entry.js';
import { EQUIVALENT_LANGS, EQUIVALENTS_DIR } from '../lib/equivalents.js';
import { unpackOfficialRow, unpackStoredRow } from '../lib/official.js';
import { headwordOf } from '../site/logic.js';
import { fakeGitHub, pkcs8Pem, REPO } from '../test/fake-github.js';
import worker from '../worker/src/index.js';
import { seal, sign } from '../worker/src/session.js';
import { writeCards } from './compile.js';
import { readCardEdits, readHistory } from './edits.js';
import { addedTimes, buildHome } from './home.js';
import { siteOf, writeWordPages } from './word-pages.js';

// Local test of sign-in, 我的提交, 修改, submitting and commenting, with fake data and no GitHub: the real
// Worker (worker/src) runs at http://127.0.0.1:8787 against the in-memory GitHub of the tests,
// /login signs in at once as the fake contributor `tester`, and dist/ is pointed at it, with four
// fake collected words added to dist/search.json (dist/home.json and dist/cards/ rebuilt); the repository's own entries/ sit on the fake main
// branch too, so 修改 works on anyone's word. Nothing leaves this machine; restarting forgets
// every submission. Run after a build: `make preview-mock`.

// MOCK_PORT / SITE_PORT let a second checkout (a git worktree) preview beside the first
const PORT = Number(process.env.MOCK_PORT ?? 8787);
const SITE = `http://127.0.0.1:${process.env.SITE_PORT ?? 8000}`;
const USER = { id: 1000001, login: 'tester' };
const dist = fileURLToPath(new URL('../dist', import.meta.url));

const env = {
  GITHUB_CLIENT_ID: 'Iv1.mock',
  GITHUB_CLIENT_SECRET: 'mock',
  GITHUB_APP_PRIVATE_KEY: await pkcs8Pem(),
  SESSION_KEY: 'mock-session-key',
  GITHUB_REPO: REPO,
  BASE_BRANCH: 'main',
  AUTO_MERGE: 'off',
  SITE_ORIGINS: SITE,
  SITE_URL: `${SITE}/`,
  CAP_PER_CONTRIBUTOR: '5',
  CAP_TOTAL: '100',
  TOKEN_KEY: 'mock-token-key-of-some-length',
  // no limits locally: every Rate Limiting binding lets the call through
  ...Object.fromEntries(['DISCUSSION_LIMITER', 'DISCUSSION_MISS_LIMITER', 'COMMENT_LIMITER', 'QUESTION_LIMITER', 'SUBMIT_LIMITER'].map((name) => [name, { limit: async () => ({ success: true }) }])),
  DISCUSSION_CATEGORY: '詞目討論',
  DISCUSSION_BOT: 'taigikeyboard',
  QUESTION_CATEGORY: '問問題',
};

// collected words of the fake contributor, on the fake main branch and in dist/search.json
const FAKE_WORDS = [
  { hanji: '測試', tl: 'tshik-tshì', note: '假資料：試看覓', tags: ['讀冊'] },
  // shows a card's 修改：… line
  { hanji: '假資料', tl: 'ké tsu-liāu', note: '假資料：毋是真 ê 詞', tags: [], editors: [{ login: 'editor-demo', id: 1000002 }] },
  // shows a credited name on the card and the grey default picture on the homepage
  { hanji: '署名', tl: 'sū-miâ', note: '假資料：用顯示 ê 名', tags: [], credits: ['測試社團'] },
  // a second reading of kuragegurashi's 出來 tshuaih: shows a headword card with two readings
  { hanji: '出來', tl: 'tshaih', note: '假資料：tshuaih 無 u ê 講法', tags: [], headword: '3d8f42b33e76096d', provenance: 'heard' },
];
const gh = fakeGitHub(USER);
// the Worker reads the site's own files too (respelled.json, cards/, reference/)
const siteFetch = globalThis.fetch;
globalThis.fetch = (url, init) => (String(url).startsWith(SITE) ? siteFetch(url, init) : gh.fetch(url, init));
const rows = JSON.parse(readFileSync(join(dist, 'search.json'), 'utf8'));
const entriesDir = fileURLToPath(new URL('../entries', import.meta.url));
for (const login of readdirSync(entriesDir)) {
  for (const file of readdirSync(join(entriesDir, login))) {
    gh.branches.get('main').set(`entries/${login}/${file}`, readFileSync(join(entriesDir, login, file), 'utf8'));
  }
}
// the official readings too, so a join onto an official headword reads its shard
const officialDir = fileURLToPath(new URL('../official', import.meta.url));
for (const file of readdirSync(officialDir)) gh.branches.get('main').set(`official/${file}`, readFileSync(join(officialDir, file), 'utf8'));
// and the edits of official readings
const correctionsDir = fileURLToPath(new URL(`../${CORRECTIONS_DIR}`, import.meta.url));
if (existsSync(correctionsDir)) for (const file of readdirSync(correctionsDir)) gh.branches.get('main').set(`${CORRECTIONS_DIR}/${file}`, readFileSync(join(correctionsDir, file), 'utf8'));
// and the equivalents, which the 修改 form reads and changes
for (const lang of EQUIVALENT_LANGS) {
  const dir = fileURLToPath(new URL(`../${EQUIVALENTS_DIR}/${lang}`, import.meta.url));
  for (const file of readdirSync(dir)) gh.branches.get('main').set(`${EQUIVALENTS_DIR}/${lang}/${file}`, readFileSync(join(dir, file), 'utf8'));
}
for (const word of FAKE_WORDS) {
  const key = await entryKey(word.hanji, word.tl);
  const entry = {
    hanji: word.hanji,
    tl: word.tl,
    headword: word.headword ?? key,
    accents: [],
    place: '',
    tags: word.tags,
    examples: [],
    note: word.note ?? '',
    provenance: word.provenance ?? '',
    source: '',
    contributor: USER.login,
    contributor_id: USER.id,
    credits: word.credits ?? [],
    // today: the newest words, so they top home.json's list and the deploy guard (pages.yml) sees them
    submitted: new Date().toISOString().slice(0, 10),
    editors: word.editors ?? [],
  };
  gh.branches.get('main').set(`entries/${USER.login}/${key}.json`, serializeEntry(entry));
  const { hanji, tl, headword, ...attestation } = entry;
  // a restart without a new build finds them already added
  if (!rows.some((row) => row.key === key)) rows.push({ key, hanji, tl, ...(headword !== key && { headword }), attestations: [attestation], poj: '', tps: '' });
}
writeFileSync(join(dist, 'search.json'), JSON.stringify(rows));
// the word pages' card files again, from the rows with the fake ones in (examples as built)
const official = JSON.parse(readFileSync(join(dist, 'official.json'), 'utf8'));
const officialRows = official.map(unpackOfficialRow);
const examples = new Map();
const relations = new Map();
for (const file of readdirSync(join(dist, 'cards'))) {
  for (const [key, card] of Object.entries(JSON.parse(readFileSync(join(dist, 'cards', file), 'utf8')))) {
    const row = card.rows.map(unpackStoredRow).find((stored) => stored.key === key);
    // a respelled reading's card is filed under its imported key too
    if (!row) continue;
    const { rows: _, examples: own, ...words } = card;
    if (own) examples.set(headwordOf(row), own);
    relations.set(headwordOf(row), words);
  }
}
const loaded = [...rows, ...officialRows].map((row) => ({ ...row, headword: headwordOf(row) }));
await writeCards(dist, loaded, [...rows, ...official], examples, relations);
// the homepage's newest words include the fake ones (the tag counts stay as built)
writeFileSync(join(dist, 'home.json'), JSON.stringify(buildHome(rows, officialRows, addedTimes(fileURLToPath(new URL('..', import.meta.url))))));
// and each has a word page
// 假資料's 編輯記錄 shows an editor's change and the maintainer's
const root = fileURLToPath(new URL('..', import.meta.url));
const { edits, born } = readHistory(root);
const edited = rows.find((row) => row.tl === 'ké tsu-liāu');
const word = [edited.hanji, edited.tl];
const now = Math.floor(Date.now() / 1000);
edits.set(`${USER.login}/${edited.key}`, [
  { time: now, login: 'editor-demo', word, changes: [['tl', ['ké tsu-liō'], [edited.tl]], ['examples', [], ['這是假資料。 Tse sī ké tsu-liāu.']]] },
  { time: now, login: null, word, changes: [['tags', ['讀冊'], ['科技']]] },
]);
writeWordPages(dist, siteOf(readFileSync(join(dist, 'index.html'), 'utf8')), edits, { changes: readCardEdits(root), born });
const config = join(dist, 'site', 'config.js');
writeFileSync(config, readFileSync(config, 'utf8').replace(/WORKER_URL = '[^']*'/, `WORKER_URL = 'http://127.0.0.1:${PORT}'`));

createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  let response;
  if (url.pathname === '/login') {
    // no GitHub page: sign the fake contributor in, with a commenting token, and go straight back
    const exp = Math.floor(Date.now() / 1000) + 8 * 3600;
    const session = await sign(env.SESSION_KEY, '__Host-session', { ...USER, exp });
    gh.liveTokens.add(`scoped-${USER.login}`);
    const token = await seal(env.TOKEN_KEY, { id: USER.id, token: `scoped-${USER.login}`, exp });
    const back = url.searchParams.get('return') ?? '#/';
    const headers = new Headers({ Location: `${SITE}/${back}` });
    for (const [name, value] of [['__Host-session', session], ['__Host-token', token]]) headers.append('Set-Cookie', `${name}=${value}; Path=/; Max-Age=28800; HttpOnly; Secure; SameSite=Lax`);
    response = new Response(null, { status: 302, headers });
  } else {
    const body = ['GET', 'HEAD', 'OPTIONS'].includes(req.method) ? undefined : await new Response(req).text();
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([, value]) => typeof value === 'string'));
    response = await worker.fetch(new Request(url, { method: req.method, headers, body }), env);
  }
  // every pull request the Worker opens or adds to, for checking against the page
  if (req.method === 'POST') console.log(`mock-worker: ${req.method} ${url.pathname} → ${response.status}; pull requests: ${gh.pulls.map((pr) => `#${pr.number} ${pr.title}`).join(', ') || 'none'}`);
  // every Set-Cookie on its own (Object.fromEntries would keep only the last one)
  res.writeHead(response.status, { ...Object.fromEntries(response.headers), 'set-cookie': response.headers.getSetCookie() });
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(PORT, '127.0.0.1', () => console.log(`mock-worker: http://127.0.0.1:${PORT}/ (signed in as ${USER.login}; fake GitHub, nothing is sent)`));

await import('./serve.js');
