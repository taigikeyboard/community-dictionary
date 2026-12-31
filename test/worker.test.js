import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { checkCorrectionFile, correctionPath } from '../lib/corrections.js';
import { entryKey, serializeEntry } from '../lib/entry.js';
import { serializeEquivalent } from '../lib/equivalents.js';
import { etymologyLines } from '../lib/etymologies.js';
import { packOfficialRow, readingPath, serializeReading, shardPath } from '../lib/official.js';
import worker from '../worker/src/index.js';
import { clearTokenCache } from '../worker/src/github.js';
import { sign } from '../worker/src/session.js';
import { fakeGitHub, pkcs8Pem, REPO } from './fake-github.js';
import { accentEntry, KEY } from './fixtures.js';

// Worker end to end against an in-memory GitHub: sign-in, new / edit, caps, ownership, own submissions.

const SITE = 'https://taigikeyboard.tw';
const WORKER = 'https://dict-api.taigikeyboard.tw';
const USER = { id: 583231, login: 'octocat' };
const OTHER = { id: 1, login: 'someone' };


const env = {
  GITHUB_CLIENT_ID: 'Iv1.test',
  GITHUB_CLIENT_SECRET: 'secret',
  GITHUB_APP_PRIVATE_KEY: await pkcs8Pem(),
  SESSION_KEY: 'test-session-key',
  GITHUB_REPO: REPO,
  BASE_BRANCH: 'main',
  AUTO_MERGE: 'on',
  SITE_ORIGINS: SITE,
  SITE_URL: `${SITE}/community-dictionary/`,
  CAP_PER_CONTRIBUTOR: '5',
  CAP_TOTAL: '100',
  TOKEN_KEY: 'test-token-key-of-some-length',
  DISCUSSION_CATEGORY: '詞目討論',
  DISCUSSION_BOT: 'taigikeyboard',
  QUESTION_CATEGORY: '問問題',
};


// a Rate Limiting binding that lets `max` calls per key through, then refuses
const fakeLimiter = (max) => {
  const counts = new Map();
  return { limit: async ({ key }) => ({ success: counts.set(key, (counts.get(key) ?? 0) + 1).get(key) <= max }) };
};

// the site's cards/ files (scripts/compile.js writeCards), as built from the fake main branch, and its
// maintained.json (scripts/edits.js), from gh.maintained
const withSite = (github) => async (url, init) => {
  if (String(url).includes('/community-dictionary/maintained.json')) return Response.json(gh.maintained ?? []);
  if (String(url).includes('/community-dictionary/respelled.json')) return Response.json(gh.respelled ?? []);
  // the reference dictionaries' words (scripts/reference.js writeReferenceShards)
  if (String(url).includes('/community-dictionary/reference/')) return Response.json(gh.reference ?? {});
  const file = /\/community-dictionary\/cards\/(..)\.json/.exec(String(url));
  if (!file) return github(url, init);
  const rows = [...gh.branches.get('main')].filter(([path]) => path.startsWith('entries/')).map(([path, text]) => {
    const { headword, ...attestation } = JSON.parse(text);
    return { key: path.slice(-21, -5), headword, attestations: [attestation] };
  });
  // official readings no one has attested, packed as the build does
  const official = [...gh.branches.get('main')].filter(([path]) => path.startsWith('official/')).flatMap(([, text]) => text.trim().split('\n').map(JSON.parse))
    .filter(({ key }) => !rows.some((row) => row.key === key))
    .map(({ key, hanji, tl, headword, sources, accents }) => ({ key, headword, packed: packOfficialRow({ key, hanji, tl, headword, official: { sources, accents, tags: [] } }) }));
  const all = [...rows, ...official];
  const cards = all.map(({ key, headword }) => [key, { rows: all.filter((row) => row.headword === headword).map((row) => row.packed ?? row) }]);
  return Response.json(Object.fromEntries(cards.filter(([key]) => key.startsWith(file[1]))));
};

let gh;
const realFetch = globalThis.fetch;
beforeEach(() => {
  // SUBMIT_LIMITER is wide here: the cap tests submit more often than a minute allows
  Object.assign(env, { DISCUSSION_LIMITER: fakeLimiter(30), DISCUSSION_MISS_LIMITER: fakeLimiter(10), COMMENT_LIMITER: fakeLimiter(5), QUESTION_LIMITER: fakeLimiter(5), SUBMIT_LIMITER: fakeLimiter(100) });
  gh = fakeGitHub();
  globalThis.fetch = withSite(gh.fetch);
  clearTokenCache();
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

async function sessionCookie(user = USER) {
  return `__Host-session=${await sign(env.SESSION_KEY, '__Host-session', { ...user, exp: Math.floor(Date.now() / 1000) + 3600 })}`;
}

async function post(path, body, { origin = SITE, user = USER } = {}) {
  const headers = { Origin: origin, 'Content-Type': 'application/json' };
  if (user) headers.Cookie = await sessionCookie(user);
  const res = await worker.fetch(new Request(`${WORKER}${path}`, { method: 'POST', headers, body: JSON.stringify(body) }), env);
  return { status: res.status, data: await res.json(), headers: res.headers };
}

// another contributor's reading 八 peh on main, of headword JOINED, for joins; returns its path
const JOINED = 'aaaaaaaaaaaaaaaa';
async function seedReading() {
  const path = `entries/someone/${await entryKey('八', 'peh')}.json`;
  gh.branches.get('main').set(path, serializeEntry({ ...accentEntry(), tl: 'peh', headword: JOINED, contributor: 'someone', contributor_id: 1 }));
  return path;
}
const closePulls = () => gh.pulls.forEach((pr) => (pr.state = 'closed'));

const form = { accents: ['鹿港偏泉腔'], tags: ['食食'], place: '', examples: [], note: '鹿港講 pueh。' };

// `form` for an edit of someone else's entry, which must say why (D11)
const editForm = { ...form, reason: '阮兜講 pueh。' };

describe('sign-in', () => {
  it('runs the PKCE flow and sets a session for the GitHub user', async () => {
    const start = await worker.fetch(new Request(`${WORKER}/login?return=%23%2Fsubmit`), env);
    assert.equal(start.status, 302);
    const authorize = new URL(start.headers.get('Location'));
    assert.equal(authorize.origin + authorize.pathname, 'https://github.com/login/oauth/authorize');
    assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(authorize.searchParams.get('code_challenge').length, 43);
    assert.equal(authorize.searchParams.get('redirect_uri'), `${WORKER}/callback`);
    const oauth = start.headers.get('Set-Cookie').split(';')[0];
    assert.match(start.headers.get('Set-Cookie'), /HttpOnly; Secure; SameSite=Lax/);

    const state = authorize.searchParams.get('state');
    const done = await worker.fetch(new Request(`${WORKER}/callback?code=good&state=${state}`, { headers: { Cookie: oauth } }), env);
    assert.equal(done.status, 302);
    assert.equal(done.headers.get('Location'), `${SITE}/community-dictionary/#/submit`);
    const session = done.headers.getSetCookie().find((c) => c.startsWith('__Host-session=')).split(';')[0];

    const me = await worker.fetch(new Request(`${WORKER}/session`, { headers: { Cookie: session, Origin: SITE } }), env);
    assert.deepEqual(await me.json(), USER);
    assert.equal(me.headers.get('Access-Control-Allow-Origin'), SITE);
    assert.equal(me.headers.get('Access-Control-Allow-Credentials'), 'true');
  });

  it('ends signed out when the state does not match', async () => {
    const start = await worker.fetch(new Request(`${WORKER}/login`), env);
    const oauth = start.headers.get('Set-Cookie').split(';')[0];
    const done = await worker.fetch(new Request(`${WORKER}/callback?code=good&state=forged`, { headers: { Cookie: oauth } }), env);
    assert.equal(done.headers.get('Location'), `${SITE}/community-dictionary/#/`);
    assert.ok(!done.headers.getSetCookie().some((c) => c.startsWith('__Host-session=') && !c.startsWith('__Host-session=;')));
    assert.ok(!gh.calls.includes('POST /login/oauth/access_token'));
  });

  it('ends signed out, on the site, when GitHub refuses the code', async () => {
    const start = await worker.fetch(new Request(`${WORKER}/login?return=%23%2Ftag%2F食食`), env);
    const oauth = start.headers.get('Set-Cookie').split(';')[0];
    const state = new URL(start.headers.get('Location')).searchParams.get('state');
    const done = await worker.fetch(new Request(`${WORKER}/callback?code=junk&state=${state}`, { headers: { Cookie: oauth } }), env);
    assert.equal(done.status, 302);
    assert.equal(done.headers.get('Location'), `${SITE}/community-dictionary/#/tag/%E9%A3%9F%E9%A3%9F`);
    assert.ok(!done.headers.getSetCookie().some((c) => c.startsWith('__Host-session=')));
  });

  it('returns to a hash the browser already percent-encoded without encoding it twice', async () => {
    // what location.hash holds on #/questions?ask=鵝: the site sends it through encodeURIComponent
    const hash = '#/questions?ask=%E9%B5%9D';
    const start = await worker.fetch(new Request(`${WORKER}/login?return=${encodeURIComponent(hash)}`), env);
    const oauth = start.headers.get('Set-Cookie').split(';')[0];
    const state = new URL(start.headers.get('Location')).searchParams.get('state');
    const done = await worker.fetch(new Request(`${WORKER}/callback?code=junk&state=${state}`, { headers: { Cookie: oauth } }), env);
    assert.equal(done.headers.get('Location'), `${SITE}/community-dictionary/${hash}`);
  });

  it('never returns to a page outside the site', async () => {
    const start = await worker.fetch(new Request(`${WORKER}/login?return=https://evil.example`), env);
    const oauth = start.headers.get('Set-Cookie').split(';')[0];
    const state = new URL(start.headers.get('Location')).searchParams.get('state');
    const done = await worker.fetch(new Request(`${WORKER}/callback?code=good&state=${state}`, { headers: { Cookie: oauth } }), env);
    assert.equal(done.headers.get('Location'), `${SITE}/community-dictionary/#/`);
  });

  it('never accepts the OAuth state cookie as a session', async () => {
    const start = await worker.fetch(new Request(`${WORKER}/login`), env);
    const oauthValue = start.headers.get('Set-Cookie').split(';')[0].slice('__Host-oauth='.length);
    const res = await worker.fetch(new Request(`${WORKER}/session`, { headers: { Cookie: `__Host-session=${oauthValue}` } }), env);
    assert.equal(res.status, 401);
    const submit = await worker.fetch(
      new Request(`${WORKER}/submit`, { method: 'POST', headers: { Origin: SITE, Cookie: `__Host-session=${oauthValue}` }, body: '{}' }),
      env,
    );
    assert.equal(submit.status, 401);
  });

  it('rejects a forged session', async () => {
    const res = await worker.fetch(new Request(`${WORKER}/session`, { headers: { Cookie: `__Host-session=${await sign('wrong-key', '__Host-session', { ...USER, exp: 9e9 })}` } }), env);
    assert.equal(res.status, 401);
  });
});

describe('transport', () => {
  it('sends plain HTTP to HTTPS before any route runs', async () => {
    const res = await worker.fetch(new Request('http://dict-api.taigikeyboard.tw/login?return=%23%2F'), env);
    assert.equal(res.status, 308);
    assert.equal(res.headers.get('Location'), `${WORKER}/login?return=%23%2F`);
    assert.equal(res.headers.get('Set-Cookie'), null);
  });

  it('sets HSTS on every HTTPS response', async () => {
    const res = await worker.fetch(new Request(`${WORKER}/session`), env);
    assert.equal(res.headers.get('Strict-Transport-Security'), 'max-age=31536000; includeSubDomains');
  });
});

describe('POST guards', () => {
  it('refuses other origins before anything else', async () => {
    const res = await post('/submit', { words: [{ hanji: '八', tl: 'pueh' }], ...form }, { origin: 'https://evil.example' });
    assert.equal(res.status, 403);
    assert.equal(res.data.error, 'forbidden_origin');
    assert.equal(gh.calls.length, 0);
  });

  it('refuses a signed-out contributor', async () => {
    const res = await post('/submit', { words: [{ hanji: '八', tl: 'pueh' }], ...form }, { user: null });
    assert.equal(res.status, 401);
  });

  it('reports invalid fields without calling GitHub', async () => {
    const res = await post('/submit', { words: [{ hanji: '八', tl: '' }], ...form });
    assert.equal(res.status, 400);
    assert.deepEqual(res.data.issues, [{ field: 'words[0].tl', code: 'required' }]);
    assert.equal(gh.calls.length, 0);
  });

  it('refuses an oversized body before reading it', async () => {
    const res = await worker.fetch(
      new Request(`${WORKER}/submit`, { method: 'POST', headers: { Origin: SITE, Cookie: await sessionCookie(), 'Content-Length': '70000' }, body: '{}' }),
      env,
    );
    assert.equal(res.status, 413);
  });

  it('fails closed when a cap is not configured', async () => {
    const res = await worker.fetch(
      new Request(`${WORKER}/submit`, { method: 'POST', headers: { Origin: SITE, Cookie: await sessionCookie() }, body: JSON.stringify({ words: [{ tl: 'a' }], ...form }) }),
      { ...env, CAP_TOTAL: undefined },
    );
    assert.equal(res.status, 502);
    assert.equal(gh.pulls.length, 0);
  });

  it('logs out by clearing the cookie', async () => {
    const res = await post('/logout', {});
    assert.match(res.headers.get('Set-Cookie'), /^__Host-session=; Path=\/; Max-Age=0/);
  });
});

describe('new submission', () => {
  it('commits every word as one file in a single commit by the contributor, in one pull request', async () => {
    const res = await post('/submit', { words: [{ hanji: '八', tl: 'pueh' }, { hanji: '', tl: 'sim-mih' }], ...form });
    assert.equal(res.status, 200);
    assert.equal(res.data.pullRequest.url, `https://github.com/${REPO}/pull/1`);

    const pr = gh.pulls[0];
    assert.equal(pr.title, 'add 2 words');
    assert.equal(pr.head.ref, `submit/${USER.id}/${KEY}`);
    assert.match(pr.body, /CC0 1\.0/);
    const branch = gh.branches.get(pr.head.ref);
    // The stored file equals the fixture entry, except the date and the new headword the Worker stamps.
    const stored = JSON.parse(branch.get(`entries/octocat/${KEY}.json`));
    assert.equal(branch.get(`entries/octocat/${KEY}.json`), serializeEntry({ ...accentEntry(), submitted: stored.submitted, headword: stored.headword }));
    assert.match(stored.submitted, /^\d{4}-\d{2}-\d{2}$/);
    // each word is a headword of its own, with a random ID
    const second = JSON.parse(branch.get(`entries/octocat/${await entryKey('', 'sim-mih')}.json`));
    assert.match(stored.headword, /^[0-9a-f]{16}$/);
    assert.notEqual(stored.headword, KEY);
    assert.notEqual(second.headword, stored.headword);
    assert.equal(gh.commits.length, 1);
    assert.equal(gh.commits[0].author.email, '583231+octocat@users.noreply.github.com');
    assert.equal(gh.commits[0].message, 'add 2 words\n\n八 pueh\nsim-mih');
    assert.equal(gh.commits[0].changes.length, 2);
    assert.equal(gh.branches.get('main').size, 0);
  });

  it('has GitHub merge the pull request, as a merge commit, once its checks pass', async () => {
    assert.equal((await post('/submit', { words: [{ hanji: '八', tl: 'pueh' }], ...form })).status, 200);
    assert.equal(gh.pulls[0].autoMerge, 'MERGE');
  });

  it('leaves the pull request for the maintainer to merge while AUTO_MERGE is off', async (t) => {
    env.AUTO_MERGE = 'off';
    t.after(() => (env.AUTO_MERGE = 'on'));
    assert.equal((await post('/submit', { words: [{ hanji: '八', tl: 'pueh' }], ...form })).status, 200);
    assert.deepEqual(gh.pulls.map((pr) => [pr.state, pr.autoMerge]), [['open', undefined]]);
  });

  it('lets an account submit, new words and edits together, only as often as SUBMIT_LIMITER allows', async () => {
    env.SUBMIT_LIMITER = fakeLimiter(1);
    const path = await seedReading();
    assert.equal((await post('/submit', { words: [{ hanji: '八', tl: 'pueh' }], ...form })).status, 200);
    const edit = { path, hanji: '八', tl: 'peh', ...form, note: 'x' };
    const refused = await post('/submit', edit);
    assert.deepEqual([refused.status, refused.data.error], [429, 'try_later']);
    assert.equal(gh.pulls.length, 1);
    // another account has its own count
    assert.equal((await post('/submit', edit, { user: OTHER })).status, 200);
  });

  it('keeps the submission, open for the maintainer, when auto-merge cannot be turned on', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});
    gh.autoMergeFails = true;
    const res = await post('/submit', { words: [{ hanji: '八', tl: 'pueh' }], ...form });
    assert.deepEqual([res.status, res.data.pullRequest?.number], [200, 1]);
    assert.match(logged.mock.calls[0].arguments[0], /auto-merge not enabled on pull request #1/);
  });

  it('joins the headword of the reading the form names, in one more read', async () => {
    const other = await seedReading();
    gh.calls.length = 0;
    const res = await post('/submit', { words: [{ hanji: '八', tl: 'pueh' }], join: other, ...form });
    assert.equal(res.status, 200);
    assert.equal(JSON.parse(gh.branches.get(gh.pulls[0].head.ref).get(`entries/octocat/${KEY}.json`)).headword, JOINED);
    // the reviewer sees the joined reading's words, not its ID
    assert.equal(gh.commits[0].message, 'add 八 pueh\n\njoins the headword of 八 peh');
    assert.equal(gh.calls.filter((call) => call.includes('graphql')).length, 5);
  });

  it('gives each word its own accents and place, as a pair, when the word carries them', async () => {
    const words = [
      { hanji: '水', tl: 'tsuí', accents: ['宜蘭偏漳腔'] },
      { hanji: '水', tl: 'suí', accents: ['其他'], place: '宜蘭' },
    ];
    const res = await post('/submit', { ...form, words, accents: ['其他'], place: '鹿港' });
    assert.equal(res.status, 200);
    const branch = gh.branches.get(gh.pulls[0].head.ref);
    const stored = async (tl) => JSON.parse(branch.get(`entries/octocat/${await entryKey('水', tl)}.json`));
    // the first word's place is its own (none), never the body's 鹿港
    assert.deepEqual([(await stored('tsuí')).accents, (await stored('tsuí')).place], [['宜蘭偏漳腔'], '']);
    assert.deepEqual([(await stored('suí')).accents, (await stored('suí')).place], [['其他'], '宜蘭']);
  });

  it('puts the words on one new headword when the form asks, and says so to the reviewer', async () => {
    const words = [{ hanji: '水', tl: 'tsuí' }, { hanji: '水', tl: 'suí' }];
    const res = await post('/submit', { ...form, words, sameHeadword: true });
    assert.equal(res.status, 200);
    const branch = gh.branches.get(gh.pulls[0].head.ref);
    const ids = await Promise.all(['tsuí', 'suí'].map(async (tl) => JSON.parse(branch.get(`entries/octocat/${await entryKey('水', tl)}.json`)).headword));
    assert.match(ids[0], /^[0-9a-f]{16}$/);
    assert.equal(ids[1], ids[0]);
    assert.equal(gh.commits[0].message, 'add 2 words\n\n水 tsuí\n水 suí\n\nreadings of one new headword');
  });

  it('lets a joined headword win over sameHeadword', async () => {
    const other = await seedReading();
    const res = await post('/submit', { ...form, words: [{ hanji: '八', tl: 'pueh' }, { hanji: '八', tl: 'puih' }], join: other, sameHeadword: true });
    assert.equal(res.status, 200);
    const branch = gh.branches.get(gh.pulls[0].head.ref);
    assert.equal(JSON.parse(branch.get(`entries/octocat/${KEY}.json`)).headword, JOINED);
    assert.equal(JSON.parse(branch.get(`entries/octocat/${await entryKey('八', 'puih')}.json`)).headword, JOINED);
    assert.match(gh.commits[0].message, /joins the headword of 八 peh$/);
  });

  it('reports a word’s own accent issues under that word', async () => {
    const res = await post('/submit', { ...form, words: [{ hanji: '水', tl: 'tsuí', accents: ['其他'] }] });
    assert.equal(res.status, 400);
    assert.ok(res.data.issues.some((found) => found.field.startsWith('words[0].')));
  });

  it('adds the equivalents to the word’s card, credited to the contributor; a value the card has keeps its line', async () => {
    const other = await seedReading();
    const line = (value, source = 'octocat') => serializeEquivalent({ headword: JOINED, value, source });
    gh.branches.get('main').set('equivalents/zh/aa.jsonl', `${line('八', 'itaigi.tw')}\n`);
    gh.calls.length = 0;
    const res = await post('/submit', { words: [{ hanji: '八', tl: 'pueh' }], join: other, ...form, equivalents: { zh: ['八', ' 捌 '], en: ['eight'] } });
    assert.equal(res.status, 200);
    const branch = gh.branches.get(gh.pulls[0].head.ref);
    assert.equal(branch.get('equivalents/zh/aa.jsonl'), `${line('八', 'itaigi.tw')}\n${line('捌')}\n`);
    assert.equal(branch.get('equivalents/en/aa.jsonl'), `${line('eight')}\n`);
    assert.equal(gh.commits.length, 1);
    assert.match(gh.pulls[0].body, /\nzh: 八、捌\nen: eight\n/);
    // one more read than a join without equivalents: the shards
    assert.equal(gh.calls.filter((call) => call.includes('graphql')).length, 6);
  });

  it('puts a word an official dictionary has, and its equivalents, on the official headword', async () => {
    const official = { key: KEY, hanji: '八', tl: 'pueh', headword: 'bbbbbbbbbbbbbbbb', sources: [{ source: 'kautian', id: '49' }], accents: [] };
    gh.branches.get('main').set(shardPath(KEY), `${serializeReading(official)}\n`);
    const other = await seedReading();
    const headwords = async () => {
      const branch = gh.branches.get(gh.pulls.at(-1).head.ref);
      return Promise.all(['pueh', 'puih'].map(async (tl) => JSON.parse(branch.get(`entries/octocat/${await entryKey('八', tl)}.json`)).headword));
    };
    const words = [{ hanji: '八', tl: 'pueh' }, { hanji: '八', tl: 'puih' }];
    assert.equal((await post('/submit', { ...form, words, equivalents: { zh: ['八'] } })).status, 200);
    const [first, second] = await headwords();
    assert.equal(first, official.headword);
    assert.match(second, /^[0-9a-f]{16}$/);
    assert.notEqual(second, first);
    const branch = gh.branches.get(gh.pulls.at(-1).head.ref);
    // the other word's new headword is random and may share the shard
    assert.ok(branch.get('equivalents/zh/bb.jsonl').split('\n').includes(serializeEquivalent({ headword: official.headword, value: '八', source: 'octocat' })));
    closePulls();

    // the official headword outranks a joined one; the other word still joins
    assert.equal((await post('/submit', { ...form, words, join: other })).status, 200);
    assert.deepEqual(await headwords(), [official.headword, JOINED]);
    closePulls();

    // words that part this way are not noted as sharing one new headword
    assert.equal((await post('/submit', { ...form, words, sameHeadword: true })).status, 200);
    assert.doesNotMatch(gh.commits.at(-1).message, /one new headword/);
  });

  it('puts a new word’s origin on its card', async () => {
    const other = await seedReading();
    const etymology = { lang: 'ja', word: ' 八 ' };
    assert.equal((await post('/submit', { words: [{ hanji: '八', tl: 'pueh' }], join: other, ...form, etymology })).status, 200);
    const branch = gh.branches.get(gh.pulls[0].head.ref);
    assert.equal(branch.get('etymologies/aa.jsonl'), `${etymologyLines.serialize({ headword: JOINED, lang: 'ja', word: '八', source: 'octocat' })}\n`);
    assert.match(gh.pulls[0].body, /\netymology ja: 八\n/);
  });

  it('加詞源: adds one line on the card of the reading named, once; no entry file changes', async () => {
    const reading = await seedReading();
    const etymology = { lang: 'ja', word: '八' };
    const res = await post('/etymology', { reading, etymology });
    assert.equal(res.status, 200);
    assert.equal(res.data.pullRequest.number, gh.pulls[0].number);
    const line = etymologyLines.serialize({ headword: JOINED, lang: 'ja', word: '八', source: 'octocat' });
    assert.equal(gh.branches.get(gh.pulls[0].head.ref).get('etymologies/aa.jsonl'), `${line}\n`);
    assert.equal(gh.commits.length, 1);
    assert.equal(gh.commits[0].message, 'etymology of 八 peh');

    // a second origin for the card would conflict with the first until it is merged
    const second = await post('/etymology', { reading, etymology: { lang: 'en', word: 'eight' } });
    assert.deepEqual([second.status, second.data.error, second.data.keys], [409, 'in_review', [await entryKey('八', 'peh')]]);
    // the shard is no entry, so 我貢獻 ê 詞 leaves it out
    assert.deepEqual((await get('/mine')).data.submissions, []);
    closePulls();

    gh.branches.get('main').set('etymologies/aa.jsonl', `${line}\n`);
    const again = await post('/etymology', { reading, etymology });
    assert.deepEqual([again.status, again.data.error], [400, 'unchanged']);
    const gone = await post('/etymology', { reading: 'entries/octocat/ffffffffffffffff.json', etymology });
    assert.equal(gone.status, 404);
    assert.equal(gh.commits.length, 1);
  });

  it('加詞源: a word that became official since takes the official headword', async () => {
    const reading = await seedReading();
    const key = await entryKey('八', 'peh');
    const official = { key, hanji: '八', tl: 'peh', headword: 'bbbbbbbbbbbbbbbb', sources: [{ source: 'kautian', id: '49' }], accents: [] };
    gh.branches.get('main').set(shardPath(key), `${serializeReading(official)}\n`);
    assert.equal((await post('/etymology', { reading, etymology: { lang: 'ja', word: '八' } })).status, 200);
    const branch = gh.branches.get(gh.pulls[0].head.ref);
    assert.ok(branch.has('etymologies/bb.jsonl') && !branch.has('etymologies/aa.jsonl'));
  });

  it('加詞源: refuses a missing origin or a bad path before calling GitHub', async () => {
    const reading = await seedReading();
    gh.calls.length = 0;
    const codes = (res) => [res.status, ...res.data.issues.map(({ field, code }) => `${field} ${code}`)];
    assert.deepEqual(codes(await post('/etymology', { reading })), [400, 'originWord required']);
    assert.deepEqual(codes(await post('/etymology', { reading, etymology: { lang: 'xx', word: 'x' } })), [400, 'originLang unknown_choice']);
    assert.deepEqual(codes(await post('/etymology', { reading: 'README.md', etymology: { lang: 'ja', word: 'x' } })), [400, 'reading not_entry_path']);
    assert.equal(gh.calls.length, 0);
  });

  it('refuses an equivalent past the limits before calling GitHub', async () => {
    const res = await post('/submit', { words: [{ hanji: '八', tl: 'pueh' }], ...form, equivalents: { zh: ['八'.repeat(51)], fr: ['huit'] } });
    assert.equal(res.status, 400);
    assert.deepEqual(res.data.issues.map(({ field, code }) => [field, code]), [['zh', 'too_long'], ['equivalents.fr', 'unknown_field']]);
    assert.equal(gh.calls.length, 0);
  });

  it('joins an official reading’s headword, read from its shard', async () => {
    const key = await entryKey('八', 'peh');
    const official = { key, hanji: '八', tl: 'peh', headword: 'bbbbbbbbbbbbbbbb', sources: [{ source: 'kautian', id: '49' }], accents: [] };
    gh.branches.get('main').set(shardPath(key), `{"key":"${key.slice(0, 2)}00000000000000","hanji":"x"}\n${serializeReading(official)}\n`);
    gh.calls.length = 0;
    const res = await post('/submit', { words: [{ hanji: '八', tl: 'pueh' }], join: `official/${key}`, ...form });
    assert.equal(res.status, 200);
    assert.equal(JSON.parse(gh.branches.get(gh.pulls[0].head.ref).get(`entries/octocat/${KEY}.json`)).headword, 'bbbbbbbbbbbbbbbb');
    assert.equal(gh.commits[0].message, 'add 八 pueh\n\njoins the headword of 八 peh');
    assert.equal(gh.calls.filter((call) => call.includes('graphql')).length, 5);
    closePulls();
    const missing = await post('/submit', { words: [{ hanji: '八', tl: 'pueh' }], join: 'official/0000000000000000', ...form });
    assert.deepEqual([missing.status, missing.data.error], [404, 'not_found']);
  });

  it('answers not_found for a joined reading that is not on main, invalid for a bad path', async () => {
    const missing = await post('/submit', { words: [{ hanji: '八', tl: 'pueh' }], join: 'entries/someone/0000000000000000.json', ...form });
    assert.deepEqual([missing.status, missing.data.error], [404, 'not_found']);
    gh.calls.length = 0;
    const bad = await post('/submit', { words: [{ hanji: '八', tl: 'pueh' }], join: '../etc/passwd', ...form });
    assert.deepEqual([bad.status, bad.data.issues[0].code], [400, 'not_entry_path']);
    // a bad path is refused before GitHub is called
    assert.deepEqual(gh.calls, []);
    // a reading without a headword (an old-format file) is never joined
    const old = `entries/someone/${await entryKey('八', 'peh')}.json`;
    const { headword, ...oldFormat } = { ...accentEntry(), tl: 'peh', contributor: 'someone', contributor_id: 1 };
    gh.branches.get('main').set(old, JSON.stringify(oldFormat));
    const stale = await post('/submit', { words: [{ hanji: '八', tl: 'pueh' }], join: old, ...form });
    assert.deepEqual([stale.status, stale.data.issues[0].code], [400, 'not_headword_id']);
    assert.equal(gh.pulls.length, 0);
  });

  it('takes no source or credited names from the form', async () => {
    assert.equal((await post('/submit', { words: [{ hanji: '八', tl: 'pueh' }, { hanji: '', tl: 'sim-mih' }], ...form, source: 'itaigi', credits: ['阿明'] })).status, 200);
    const files = [...gh.branches.get(gh.pulls[0].head.ref).values()].map((text) => [JSON.parse(text).source, JSON.parse(text).credits]);
    assert.deepEqual(files, [['', []], ['', []]]);
  });

  it('keeps words from mentioning people or closing issues in GitHub text', async () => {
    const res = await post('/submit', { words: [{ hanji: '```@octocat', tl: 'fixes #1 ' + 'a'.repeat(80) }], ...form });
    assert.equal(res.status, 200);
    const pr = gh.pulls[0];
    assert.doesNotMatch(pr.title, /[@#]/);
    assert.ok(Array.from(pr.title).length <= 'add '.length + 60, pr.title);
    assert.doesNotMatch(gh.commits[0].message, /[@#]/);
    // the body's code block opens with a fence longer than the word's own backticks and closes after it
    const lines = pr.body.split('\n');
    const open = lines.findIndex((line) => /^`{4,}$/.test(line));
    assert.ok(open > 0, pr.body);
    assert.match(lines[open + 1], /^```@octocat fixes #1 a+$/);
    assert.equal(lines[open + 2], lines[open]);
  });

  it('takes identity from the session, not the form', async () => {
    await post('/submit', { words: [{ hanji: '八', tl: 'pueh' }], ...form, contributor: 'mallory', contributor_id: 7 });
    const stored = JSON.parse(gh.branches.get(gh.pulls[0].head.ref).get(`entries/octocat/${KEY}.json`));
    assert.equal(stored.contributor_id, USER.id);
  });

  it('refuses a pair the contributor already holds, on main or in an open submission', async () => {
    await post('/submit', { words: [{ hanji: '八', tl: 'pueh' }], ...form });
    const again = await post('/submit', { words: [{ hanji: '八', tl: 'Pueh' }], ...form });
    assert.equal(again.status, 409);
    assert.deepEqual(again.data, { error: 'already_submitted', keys: [KEY] });

    gh.pulls[0].state = 'closed';
    gh.branches.get('main').set(`entries/octocat/${KEY}.json`, serializeEntry(accentEntry()));
    const onMain = await post('/submit', { words: [{ hanji: '八', tl: 'pueh' }], ...form });
    assert.equal(onMain.status, 409);
  });

  it('accepts one’s own word whose key one has only edited in someone else’s entry', async () => {
    const theirs = `entries/someone/${KEY}.json`;
    gh.branches.get('main').set(theirs, serializeEntry({ ...accentEntry(), contributor: 'someone', contributor_id: OTHER.id }));
    assert.equal((await post('/submit', { path: theirs, hanji: '八', tl: 'pueh', ...editForm, note: 'x' })).status, 200);
    const own = await post('/submit', { words: [{ hanji: '八', tl: 'pueh' }], ...form });
    assert.equal(own.status, 200);
  });

  it('leaves a pair under an older login directory to CI', async () => {
    // existence of the current login's path only (roadmap § Worker budget); CI's duplicate-pair
    // check on the pull request head refuses the second file
    gh.branches.get('main').set(`entries/old-login/${KEY}.json`, serializeEntry(accentEntry()));
    const res = await post('/submit', { words: [{ hanji: '八', tl: 'pueh' }], ...form });
    assert.equal(res.status, 200);
  });

  it('accepts the same pair from a second contributor', async () => {
    gh.branches.get('main').set(`entries/someone/${KEY}.json`, serializeEntry({ ...accentEntry(), contributor: 'someone', contributor_id: 1 }));
    const res = await post('/submit', { words: [{ hanji: '八', tl: 'pueh' }], ...form });
    assert.equal(res.status, 200);
  });

  it('enforces the per-contributor and total caps', async () => {
    for (let i = 0; i < 5; i++) {
      assert.equal((await post('/submit', { words: [{ hanji: '', tl: `tsit${i}` }], ...form })).status, 200);
    }
    const sixth = await post('/submit', { words: [{ hanji: '', tl: 'tsit9' }], ...form });
    assert.deepEqual([sixth.status, sixth.data.error], [429, 'cap_contributor']);

    const full = { ...env, CAP_TOTAL: '5' };
    const res = await worker.fetch(
      new Request(`${WORKER}/submit`, { method: 'POST', headers: { Origin: SITE, Cookie: await sessionCookie(OTHER) }, body: JSON.stringify({ words: [{ tl: 'a' }], ...form }) }),
      full,
    );
    assert.equal((await res.json()).error, 'cap_total');
  });

  it('reuses a leftover branch from a closed pull request', async () => {
    await post('/submit', { words: [{ hanji: '八', tl: 'pueh' }], ...form });
    gh.pulls[0].state = 'closed';
    gh.branches.get(gh.pulls[0].head.ref).set('stale.txt', 'x');
    const res = await post('/submit', { words: [{ hanji: '八', tl: 'pueh' }], ...form });
    assert.equal(res.status, 200);
    assert.ok(!gh.branches.get(gh.pulls[1].head.ref).has('stale.txt'));
  });
});

async function get(path, { user = USER } = {}) {
  const headers = { Origin: SITE };
  if (user) headers.Cookie = await sessionCookie(user);
  const res = await worker.fetch(new Request(`${WORKER}${path}`, { headers }), env);
  return { status: res.status, data: await res.json(), headers: res.headers };
}

describe('edit', () => {
  const path = `entries/octocat/${KEY}.json`;
  beforeEach(() => gh.branches.get('main').set(path, serializeEntry(accentEntry())));

  it('edits a field in place', async () => {
    const res = await post('/submit', { path, hanji: '八', tl: 'pueh', ...form, note: '鹿港講 peh。' });
    assert.equal(res.status, 200);
    const pr = gh.pulls[0];
    assert.equal(pr.title, 'edit 八 pueh');
    assert.equal(JSON.parse(gh.branches.get(pr.head.ref).get(path)).note, '鹿港講 peh。');
  });

  it('moves a changed pair to a new file, then deletes the old one', async () => {
    await post('/submit', { path, hanji: '捌', tl: 'pueh', ...form });
    const newPath = `entries/octocat/${await entryKey('捌', 'pueh')}.json`;
    assert.deepEqual(gh.commits.map((c) => c.changes), [[['write', newPath], ['delete', path]]]);
  });

  it('adds a second edit to the open pull request', async () => {
    await post('/submit', { path, hanji: '八', tl: 'pueh', ...form, note: 'one' });
    const res = await post('/submit', { path, hanji: '八', tl: 'pueh', ...form, note: 'two' });
    assert.equal(res.data.pullRequest.number, 1);
    assert.equal(gh.pulls.length, 1);
    assert.equal(JSON.parse(gh.branches.get(gh.pulls[0].head.ref).get(path)).note, 'two');
    // The second edit is one more commit on top of the first, on the same branch.
    assert.deepEqual(gh.commits[1].parents, [gh.commits[0].sha]);
  });

  it('keeps the headword, joins another reading’s, or splits off into a new one', async () => {
    const other = await seedReading();
    const stored = () => JSON.parse(gh.branches.get(gh.pulls.at(-1).head.ref).get(path));
    const edit = async (body, user) => {
      closePulls();
      const res = await post('/submit', { path, hanji: '八', tl: 'pueh', ...editForm, ...body }, { user });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      return stored();
    };
    assert.equal((await edit({ note: 'kept' })).headword, KEY);
    assert.equal((await edit({ join: other }, OTHER)).headword, JOINED);
    assert.equal(gh.commits.at(-1).message, 'edit 八 pueh\n\njoins the headword of 八 peh');
    // split works from the main branch's entry, which still has its own key as headword
    const split = await edit({ split: true }, { id: 2, login: 'second' });
    assert.match(split.headword, /^[0-9a-f]{16}$/);
    assert.ok(![KEY, JOINED].includes(split.headword));
    assert.equal(gh.commits.at(-1).message, 'edit 八 pueh\n\nsplits off into a headword of its own');
    gh.calls.length = 0;
    const both = await post('/submit', { path, hanji: '八', tl: 'pueh', ...form, join: other, split: true });
    assert.deepEqual([both.status, both.data.issues[0].code], [400, 'join_and_split']);
    assert.deepEqual(gh.calls, []);
  });

  it('joins a headword in the same edit that changes the pair', async () => {
    const other = await seedReading();
    const res = await post('/submit', { path, hanji: '捌', tl: 'pueh', ...form, join: other });
    assert.equal(res.status, 200);
    const newPath = `entries/octocat/${await entryKey('捌', 'pueh')}.json`;
    const branch = gh.branches.get(gh.pulls[0].head.ref);
    assert.equal(JSON.parse(branch.get(newPath)).headword, JOINED);
    assert.ok(!branch.has(path));
  });

  it('lets only the contributor change the provenance', async () => {
    await post('/submit', { path, hanji: '八', tl: 'pueh', ...editForm, note: 'x', provenance: 'coined' }, { user: OTHER });
    assert.equal(JSON.parse(gh.branches.get(gh.pulls[0].head.ref).get(path)).provenance, '');
    closePulls();
    await post('/submit', { path, hanji: '八', tl: 'pueh', ...form, provenance: 'heard' });
    assert.equal(JSON.parse(gh.branches.get(gh.pulls[1].head.ref).get(path)).provenance, 'heard');
    // a form that does not send the field keeps it
    const again = await post('/submit', { path, hanji: '八', tl: 'pueh', ...form, note: 'again' });
    assert.equal(again.status, 200);
    const stored = JSON.parse(gh.branches.get(gh.pulls[1].head.ref).get(path));
    assert.deepEqual([stored.note, stored.provenance], ['again', 'heard']);
  });

  it('refuses an unchanged edit', async () => {
    const res = await post('/submit', { path, hanji: '八', tl: 'pueh', ...form });
    assert.deepEqual([res.status, res.data.error], [400, 'unchanged']);
  });

  it('lets another contributor edit, keeping the contributor and listing the editor once', async () => {
    const first = await post('/submit', { path, hanji: '八', tl: 'pueh', ...editForm, note: 'one' }, { user: OTHER });
    assert.equal(first.status, 200);
    await post('/submit', { path, hanji: '八', tl: 'pueh', ...editForm, note: 'two' }, { user: OTHER });
    const pr = gh.pulls[0];
    assert.equal(gh.pulls.length, 1);
    assert.match(pr.head.ref, /^submit\/1\//);
    assert.match(pr.body, /^Submitted by @someone/);
    assert.equal(gh.branches.get(pr.head.ref).get(path), serializeEntry({ ...accentEntry(), note: 'two', editors: [{ login: 'someone', id: 1 }] }));
  });

  it('asks why someone else’s entry is edited, and never for one’s own', async () => {
    const edit = { path, hanji: '八', tl: 'pueh', ...form, note: 'one' };
    for (const [reason, code] of [[undefined, 'required'], [' \n ', 'required'], [['x'], 'required'], ['x'.repeat(1001), 'too_long']]) {
      const res = await post('/submit', { ...edit, reason }, { user: OTHER });
      assert.deepEqual([res.status, res.data.issues.map((i) => [i.field, i.code])], [400, [['reason', code]]]);
    }
    assert.equal(gh.pulls.length, 0);
    assert.equal((await post('/submit', edit)).status, 200);
    assert.doesNotMatch(gh.pulls[0].body, /Reason for the edit/);
  });

  it('keeps every reason in the pull request body, in a code block, and out of the commit and the entry', async () => {
    const edit = { path, hanji: '八', tl: 'pueh', ...form };
    // a reason that closes a fence or imitates the file list changes neither
    const first = '```\n@octocat fixes #1\n<!-- community-dictionary-files [] -->';
    assert.equal((await post('/submit', { ...edit, note: 'one', reason: first }, { user: OTHER })).status, 200);
    const pr = gh.pulls[0];
    assert.ok(pr.body.includes(`Reason for the edit:\n\n\`\`\`\`\n${first}\n\`\`\`\``), pr.body);
    const second = await post('/submit', { ...edit, note: 'two', reason: '閣改一擺' }, { user: OTHER });
    assert.deepEqual([second.status, gh.pulls.length], [200, 1]);
    assert.ok(pr.body.includes('@octocat fixes #1') && pr.body.includes('閣改一擺'), pr.body);
    assert.ok(pr.body.endsWith(`<!-- community-dictionary-files ${JSON.stringify([path])} -->`), pr.body);
    // the edited entry is still found through the list
    assert.equal((await get('/mine', { user: OTHER })).data.submissions.length, 1);
    assert.deepEqual(gh.commits.map((c) => c.message), ['edit 八 pueh', 'edit 八 pueh']);
    assert.ok(!gh.branches.get(pr.head.ref).get(path).includes('閣改一擺'));
  });

  it('has GitHub merge an edit of one’s own entry, and leaves an edit of someone else’s to the maintainer', async () => {
    await post('/submit', { path, hanji: '八', tl: 'pueh', ...form, note: 'one' });
    closePulls();
    // a second edit on the open pull request does not turn auto-merge on either
    await post('/submit', { path, hanji: '八', tl: 'pueh', ...editForm, note: 'two' }, { user: OTHER });
    const third = await post('/submit', { path, hanji: '八', tl: 'pueh', ...editForm, note: 'three' }, { user: OTHER });
    assert.equal(third.status, 200);
    assert.deepEqual(gh.pulls.map((pr) => pr.autoMerge), ['MERGE', undefined]);
  });

  describe('an edit of one’s own entry, by whether anyone else contributed to the word', () => {
    const edit = (body = {}) => post('/submit', { path, hanji: '八', tl: 'pueh', ...form, note: 'one', ...body });
    const seed = (at, entry) => gh.branches.get('main').set(at, serializeEntry({ ...accentEntry(), ...entry }));
    const merges = () => gh.pulls.map((pr) => [pr.autoMerge, pr.head.ref.includes('/edit-')]);
    const BY_ITSELF = ['MERGE', false];
    const WAITS = [undefined, true];

    it('merges by itself while the word is all their own', async () => {
      seed(`entries/octocat/${await entryKey('八', 'peh')}.json`, { tl: 'peh' });
      assert.equal((await edit()).status, 200);
      assert.deepEqual(merges(), [BY_ITSELF]);
    });

    const seedOfficial = async (tl, headword) => {
      const key = await entryKey('八', tl);
      gh.branches.get('main').set(shardPath(key), `${serializeReading({ key, hanji: '八', tl, headword, sources: [{ source: 'kautian', id: '49' }], accents: [] })}\n`);
      return readingPath(key);
    };

    it('merges by itself beside an official reading no one attested, and through a respelling on its card', async () => {
      await seedOfficial('pat', KEY);
      assert.equal((await edit()).status, 200);
      closePulls();
      assert.equal((await edit({ tl: 'pat' })).status, 200);
      assert.deepEqual(merges(), [BY_ITSELF, BY_ITSELF]);
    });

    it('waits when it moves the reading to another card, even one all their own', async () => {
      const peh = await entryKey('八', 'peh');
      seed(`entries/octocat/${peh}.json`, { tl: 'peh', headword: JOINED });
      const official = await seedOfficial('poeh', 'bbbbbbbbbbbbbbbb');
      for (const move of [{ split: true }, { join: `entries/octocat/${peh}.json` }, { join: official }, { tl: 'poeh' }]) {
        assert.equal((await edit(move)).status, 200);
        assert.deepEqual(merges().at(-1), WAITS, JSON.stringify(move));
        closePulls();
      }
    });

    it('waits when a respelling leaves an official card for the headword in its file', async () => {
      await seedOfficial('pueh', 'bbbbbbbbbbbbbbbb');
      assert.equal((await edit({ tl: 'pe' })).status, 200);
      assert.deepEqual(merges(), [WAITS]);
    });

    it('waits when the maintainer changed the entry in git', async () => {
      gh.maintained = [`octocat/${KEY}`];
      assert.equal((await edit()).status, 200);
      gh.maintained = [`octocat/${JOINED}`];
      closePulls();
      assert.equal((await edit()).status, 200);
      assert.deepEqual(merges(), [WAITS, BY_ITSELF]);
    });

    it('waits once someone else edited the entry', async () => {
      seed(path, { editors: [{ login: 'someone', id: 1 }] });
      assert.equal((await edit()).status, 200);
      assert.deepEqual(merges(), [WAITS]);
    });

    it('waits when someone else gave the same reading, or another on the card, or edited one', async () => {
      const peh = await entryKey('八', 'peh');
      const others = [
        [`entries/someone/${KEY}.json`, { contributor: 'someone', contributor_id: 1 }],
        [`entries/someone/${peh}.json`, { tl: 'peh', contributor: 'someone', contributor_id: 1 }],
        [`entries/octocat/${peh}.json`, { tl: 'peh', editors: [{ login: 'someone', id: 1 }] }],
      ];
      for (const [at, entry] of others) {
        seed(at, entry);
        assert.equal((await edit()).status, 200);
        assert.deepEqual(merges().at(-1), WAITS, at);
        closePulls();
        gh.branches.get('main').delete(at);
      }
    });

    it('waits when it moves the reading to a word of someone else’s', async () => {
      const other = await seedReading();
      assert.equal((await edit({ join: other })).status, 200);
      closePulls();
      assert.equal((await edit({ tl: 'peh' })).status, 200);
      assert.deepEqual(merges(), [WAITS, WAITS]);
    });

    it('waits when the site cannot say who contributed', async () => {
      const site = globalThis.fetch;
      const down = () => new Response('', { status: 503 });
      for (const [file, answer] of [['/cards/', down], ['/maintained.json', down], ['/cards/', () => Response.json({})], ['/cards/', () => { throw new Error('down'); }]]) {
        globalThis.fetch = async (url, init) => (String(url).includes(file) ? answer() : site(url, init));
        assert.equal((await edit()).status, 200);
        assert.deepEqual(merges().at(-1), WAITS);
        closePulls();
      }
    });

    it('is refused on an open pull request that merges by itself, and joins one that waits', async () => {
      assert.equal((await edit()).status, 200);
      const other = await seedReading();
      const moved = await edit({ note: 'two', join: other });
      assert.deepEqual([moved.status, moved.data.error, gh.commits.length], [409, 'in_review', 1]);
      assert.equal((await edit({ note: 'two' })).status, 200);
      closePulls();
      seed(path, { editors: [{ login: 'someone', id: 1 }] });
      for (const note of ['three', 'four']) assert.equal((await edit({ note })).status, 200);
      assert.deepEqual(merges(), [BY_ITSELF, WAITS]);
    });

    it('still corrects a new word whose pull request is open, even to one someone else has', async () => {
      await seedReading();
      assert.equal((await post('/submit', { words: [{ hanji: '八', tl: 'pe' }], ...form })).status, 200);
      const at = `entries/octocat/${await entryKey('八', 'pe')}.json`;
      const fixed = await post('/submit', { path: at, hanji: '八', tl: 'peh', ...form });
      assert.deepEqual([fixed.status, gh.pulls.length, merges()], [200, 1, [BY_ITSELF]]);
    });

    it('is refused when it respells on an open pull request first and joins someone else’s word next', async () => {
      const other = await seedReading();
      assert.equal((await edit({ tl: 'pe' })).status, 200);
      const at = `entries/octocat/${await entryKey('八', 'pe')}.json`;
      const moved = await post('/submit', { path: at, hanji: '八', tl: 'pe', ...form, join: other });
      assert.deepEqual([moved.status, moved.data.error, merges()], [409, 'in_review', [BY_ITSELF]]);
    });
  });

  describe('the equivalents of its card', () => {
    const zh = `equivalents/zh/${KEY.slice(0, 2)}.jsonl`;
    const line = (value, source = 'octocat', headword = KEY) => `${serializeEquivalent({ headword, value, source })}\n`;
    const seed = (at, text) => gh.branches.get('main').set(at, text);
    // nothing of the entry itself changes unless `body` says so
    const same = () => ({ path, ...accentEntry() });
    const change = (added, removed) => ({ equivalents: { added, removed } });
    const edit = (body, options) => post('/submit', { ...same(), ...body }, options);
    const branch = () => gh.branches.get(gh.pulls.at(-1).head.ref);
    const read = async (query, user = USER) => {
      const res = await worker.fetch(new Request(`${WORKER}/equivalents?${new URLSearchParams(query)}`, { headers: user ? { Cookie: await sessionCookie(user) } : {} }), env);
      return { status: res.status, data: await res.json() };
    };

    it('changes one’s own, in a commit that leaves the entry alone, and merges by itself', async () => {
      seed(zh, line('八') + line('捌'));
      const res = await edit(change({ zh: ['玖'], en: ['eight'] }, { zh: ['八'] }));
      assert.equal(res.status, 200);
      assert.equal(branch().get(zh), line('捌') + line('玖'));
      assert.equal(branch().get(zh.replace('zh', 'en')), line('eight'));
      assert.equal(branch().get(path), gh.branches.get('main').get(path));
      assert.equal(gh.pulls[0].autoMerge, 'MERGE');
      assert.match(gh.pulls[0].body, /- zh: 八 \(octocat\)\n\+ zh: 玖\n\+ en: eight/);
      assert.match(gh.pulls[0].body, new RegExp(`files \\["${path}"\\]`));
    });

    it('takes a reason and waits when it takes out someone else’s, not when it adds beside it', async () => {
      seed(zh, line('八', 'itaigi.tw') + line('捌'));
      const refused = await edit(change({}, { zh: ['八'] }));
      assert.deepEqual([refused.status, refused.data.issues.map(({ field, code }) => [field, code])], [400, [['reason', 'required']]]);
      assert.equal((await edit({ ...change({}, { zh: ['八'] }), reason: '毋著' })).status, 200);
      assert.deepEqual([gh.pulls[0].autoMerge, gh.pulls[0].head.ref.includes('/edit-')], [undefined, true]);
      closePulls();
      assert.equal((await edit(change({ zh: ['玖'] }, {}))).status, 200);
      assert.equal(gh.pulls[1].autoMerge, 'MERGE');
    });

    it('never puts the removal of someone else’s on an open pull request that merges by itself', async () => {
      seed(zh, line('八', 'itaigi.tw'));
      assert.equal((await edit({ note: 'one' })).status, 200);
      const res = await edit({ note: 'one', ...change({}, { zh: ['八'] }), reason: '毋著' });
      assert.deepEqual([res.status, res.data.error], [409, 'in_review']);
    });

    it('credits an editor of someone else’s entry, who waits for the maintainer', async () => {
      assert.equal((await edit({ ...change({ zh: ['八'] }, {}), reason: '欠華語' }, { user: OTHER })).status, 200);
      assert.equal(branch().get(zh), line('八', 'someone'));
      assert.deepEqual(JSON.parse(branch().get(path)).editors, [OTHER]);
      assert.equal(gh.pulls[0].autoMerge, undefined);
    });

    it('deletes a shard left empty; a value already gone or already there is no change', async () => {
      seed(zh, line('八'));
      assert.equal((await edit(change({ zh: ['八'] }, { zh: ['九'] }))).data.error, 'unchanged');
      assert.equal((await edit(change({}, { zh: ['八'] }))).status, 200);
      assert.equal(branch().has(zh), false);
    });

    it('goes on from the open pull request, whose body lists every change', async () => {
      seed(zh, line('八'));
      await edit(change({ zh: ['玖'] }, {}));
      assert.deepEqual((await read({ path })).data.equivalents, { zh: [{ value: '八', source: 'octocat' }, { value: '玖', source: 'octocat' }], en: [], ja: [] });
      assert.equal((await edit(change({}, { zh: ['玖'] }))).status, 200);
      assert.equal(gh.pulls.length, 1);
      assert.equal(branch().get(zh), line('八'));
      assert.match(gh.pulls[0].body, /\+ zh: 玖[\s\S]*- zh: 玖/);
    });

    it('goes to the card the site names, of the same pair only, or to the official one', async () => {
      const first = `entries/someone/${KEY}.json`;
      seed(first, serializeEntry({ ...accentEntry(), headword: JOINED, contributor: 'someone', contributor_id: 1 }));
      const joined = 'equivalents/zh/aa.jsonl';
      seed(joined, line('八', 'someone', JOINED));
      assert.deepEqual((await read({ path, reading: first })).data.equivalents.zh, [{ value: '八', source: 'someone' }]);
      assert.equal((await edit({ ...change({ zh: ['捌'] }, {}), reading: first })).status, 200);
      assert.equal(branch().get(joined), line('八', 'someone', JOINED) + line('捌', 'octocat', JOINED));
      closePulls();

      const elsewhere = await seedReading();
      for (const res of [await edit({ ...change({ zh: ['捌'] }, {}), reading: elsewhere }), await read({ path, reading: elsewhere })]) {
        assert.deepEqual([res.status, res.data.issues[0].field], [400, 'reading']);
      }
      const headword = 'bbbbbbbbbbbbbbbb';
      seed(shardPath(KEY), `${serializeReading({ key: KEY, hanji: '八', tl: 'pueh', headword, sources: [{ source: 'kautian', id: '49' }], accents: [] })}\n`);
      assert.equal((await edit({ ...change({ zh: ['捌'] }, {}), reading: readingPath(KEY) })).status, 200);
      assert.equal(branch().get('equivalents/zh/bb.jsonl'), line('捌', 'octocat', headword));
    });

    it('stays on the card a new word was sent to while its pull request is open', async () => {
      const other = await seedReading();
      seed('equivalents/zh/aa.jsonl', line('八', 'octocat', JOINED));
      await post('/submit', { words: [{ hanji: '八', tl: 'pe' }], ...form, join: other, equivalents: { zh: ['捌'] } });
      const at = `entries/octocat/${await entryKey('八', 'pe')}.json`;
      const fix = (body) => post('/submit', { path: at, hanji: '八', tl: 'pe', ...form, ...body });
      assert.equal((await fix(change({ zh: ['玖'] }, { zh: ['捌'] }))).status, 200);
      assert.equal(branch().get('equivalents/zh/aa.jsonl'), line('八', 'octocat', JOINED) + line('玖', 'octocat', JOINED));
      // a merged value is not the new word's to take out by itself, even under one's own login
      const res = await fix(change({}, { zh: ['八'] }));
      assert.deepEqual([res.status, res.data.error], [409, 'in_review']);
    });

    it('stays on the entry’s own headword when an unmerged new word is respelled to an official pair', async () => {
      const key = await entryKey('八', 'peh');
      gh.branches.get('main').set(shardPath(key), `${serializeReading({ key, hanji: '八', tl: 'peh', headword: 'bbbbbbbbbbbbbbbb', sources: [{ source: 'kautian', id: '49' }], accents: [] })}\n`);
      await post('/submit', { words: [{ hanji: '八', tl: 'pe' }], ...form, equivalents: { zh: ['捌'] } });
      assert.equal((await post('/submit', { path: `entries/octocat/${await entryKey('八', 'pe')}.json`, hanji: '八', tl: 'peh', ...form })).status, 200);
      const at = `entries/octocat/${key}.json`;
      const { headword } = JSON.parse(branch().get(at));
      const reading = readingPath(key);
      assert.deepEqual((await read({ path: at, reading })).data.equivalents.zh, [{ value: '捌', source: 'octocat' }]);
      assert.equal((await post('/submit', { path: at, hanji: '八', tl: 'peh', ...form, reading, ...change({ zh: ['玖'] }, {}) })).status, 200);
      assert.equal(branch().get(`equivalents/zh/${headword.slice(0, 2)}.jsonl`), line('捌', 'octocat', headword) + line('玖', 'octocat', headword));
      assert.equal(branch().has('equivalents/zh/bb.jsonl'), false);
    });

    it('lists only what changed, and refuses a body of another shape', async () => {
      seed(zh, line('八'));
      await edit(change({ zh: ['八', '玖'] }, { zh: ['九'] }));
      assert.match(gh.pulls[0].body, /```\n\+ zh: 玖\n```/);
      for (const equivalents of [null, [], 'abc', { zh: ['玖'] }]) assert.equal((await edit({ note: 'x', equivalents })).status, 400);
    });

    it('takes the same reason while AUTO_MERGE is off', async () => {
      seed(zh, line('八', 'itaigi.tw'));
      env.AUTO_MERGE = 'off';
      try {
        assert.equal((await edit(change({}, { zh: ['八'] }))).status, 400);
        assert.equal((await edit({ ...change({}, { zh: ['八'] }), reason: '毋著' })).status, 200);
        assert.equal(gh.pulls[0].autoMerge, undefined);
      } finally {
        env.AUTO_MERGE = 'on';
      }
    });

    it('is refused beside a headword change, past the limits, or signed out', async () => {
      const split = await edit({ ...change({ zh: ['八'] }, {}), split: true });
      assert.deepEqual(split.data.issues.map(({ code }) => code), ['equivalents_and_headword']);
      assert.equal((await edit(change({ zh: ['八'.repeat(51)] }, {}))).data.issues[0].code, 'too_long');
      assert.equal((await read({ path }, null)).status, 401);
      assert.equal((await read({})).status, 400);
    });
  });

  it('never puts an edit of someone else’s entry on the branch of one’s own word sent at the same time', async () => {
    // the own word of the same pair is submitted whole while the edit is about to create its branch
    let own = null;
    globalThis.fetch = async (url, init) => {
      if (!own && init?.method === 'POST' && String(url).endsWith('/git/refs')) {
        own = {};
        own = await post('/submit', { words: [{ hanji: '八', tl: 'pueh' }], ...form }, { user: OTHER });
      }
      return gh.fetch(url, init);
    };
    const edit = await post('/submit', { path, hanji: '八', tl: 'pueh', ...editForm, note: 'one' }, { user: OTHER });
    assert.deepEqual([own.status, edit.status], [200, 200]);
    const [word, edited] = gh.pulls;
    assert.deepEqual([word.autoMerge, edited.autoMerge], ['MERGE', undefined]);
    assert.notEqual(word.head.ref, edited.head.ref);
    assert.equal(gh.branches.get(word.head.ref).get(path), serializeEntry(accentEntry()));
  });

  it('keeps another contributor’s changed pair in the original directory', async () => {
    await post('/submit', { path, hanji: '捌', tl: 'pueh', ...editForm }, { user: OTHER });
    const newPath = `entries/octocat/${await entryKey('捌', 'pueh')}.json`;
    assert.deepEqual(gh.commits.map((c) => c.changes), [[['write', newPath], ['delete', path]]]);
    const stored = JSON.parse(gh.branches.get(gh.pulls[0].head.ref).get(newPath));
    assert.deepEqual([stored.contributor, stored.contributor_id, stored.editors], ['octocat', USER.id, [OTHER]]);
  });

  it('refuses another contributor’s pair change onto a word the original contributor already holds', async () => {
    gh.branches.get('main').set(`entries/octocat/${await entryKey('捌', 'pueh')}.json`, serializeEntry({ ...accentEntry(), hanji: '捌' }));
    const res = await post('/submit', { path, hanji: '捌', tl: 'pueh', ...editForm }, { user: OTHER });
    assert.equal(res.status, 409);
  });

  it('keeps an iTaigi entry’s names and directory through an edit that changes its pair', async () => {
    const itaigi = { ...accentEntry(), hanji: '公雞', tl: '雞公仔', contributor: 'taigikeyboard', contributor_id: 241070258, source: 'itaigi', credits: ['Chenwujack Chen'] };
    const oldPath = `entries/taigikeyboard/${await entryKey(itaigi.hanji, itaigi.tl)}.json`;
    gh.branches.get('main').set(oldPath, serializeEntry(itaigi));
    const res = await post('/submit', { path: oldPath, hanji: '雞公仔', tl: 'ke-kang-á', ...editForm });
    assert.equal(res.status, 200);
    const newPath = `entries/taigikeyboard/${await entryKey('雞公仔', 'ke-kang-á')}.json`;
    assert.deepEqual(gh.commits.map((c) => c.changes), [[['write', newPath], ['delete', oldPath]]]);
    const stored = JSON.parse(gh.branches.get(gh.pulls[0].head.ref).get(newPath));
    assert.deepEqual([stored.contributor, stored.contributor_id, stored.source, stored.credits, stored.editors], ['taigikeyboard', 241070258, 'itaigi', ['Chenwujack Chen'], [{ login: 'octocat', id: 583231 }]]);
  });

  it('keeps the stored note through an edit from a form without the 說明 field', async () => {
    gh.branches.get('main').set(path, serializeEntry({ ...accentEntry(), note: '鹿港講 pueh。' }));
    const { note, ...withoutNote } = form;
    assert.equal((await post('/submit', { path, hanji: '八', tl: 'pueh', ...withoutNote, tags: ['食食', '𨑨迌'] })).status, 200);
    assert.equal(JSON.parse(gh.branches.get(gh.pulls[0].head.ref).get(path)).note, note);
  });

  it('keeps the stored credited names through the contributor’s own edit', async () => {
    gh.branches.get('main').set(path, serializeEntry({ ...accentEntry(), credits: ['阿明'] }));
    assert.equal((await post('/submit', { path, hanji: '八', tl: 'pueh', ...form, note: 'mine', credits: ['別名'] })).status, 200);
    assert.deepEqual(JSON.parse(gh.branches.get(gh.pulls[0].head.ref).get(path)).credits, ['阿明']);
  });

  it('refuses an edit that only sends other credited names', async () => {
    const res = await post('/submit', { path, hanji: '八', tl: 'pueh', ...form, credits: ['別名'] });
    assert.deepEqual([res.status, res.data.error], [400, 'unchanged']);
    assert.equal(gh.pulls.length, 0);
  });

  it('keeps the credited names through another contributor’s edit', async () => {
    gh.branches.get('main').set(path, serializeEntry({ ...accentEntry(), credits: ['阿明'] }));
    assert.equal((await post('/submit', { path, hanji: '八', tl: 'pueh', ...editForm, note: 'theirs', credits: ['冒名'] }, { user: OTHER })).status, 200);
    assert.deepEqual(JSON.parse(gh.branches.get(gh.pulls[0].head.ref).get(path)).credits, ['阿明']);
  });

  it('refuses an edit while another contributor’s open submission touches the entry', async () => {
    await post('/submit', { path, hanji: '八', tl: 'pueh', ...editForm, note: 'theirs' }, { user: OTHER });
    const mine = await post('/submit', { path, hanji: '八', tl: 'pueh', ...form, note: 'mine' });
    assert.deepEqual([mine.status, mine.data.error], [409, 'in_review']);
    assert.equal(gh.pulls.length, 1);
  });

  it('refuses a second move onto a pair already taken in an open submission', async () => {
    const second = `entries/octocat/${await entryKey('九', 'káu')}.json`;
    gh.branches.get('main').set(second, serializeEntry({ ...accentEntry(), hanji: '九', tl: 'káu' }));
    assert.equal((await post('/submit', { path, hanji: '捌', tl: 'pueh', ...editForm }, { user: OTHER })).status, 200);
    const again = await post('/submit', { path: second, hanji: '捌', tl: 'pueh', ...editForm }, { user: OTHER });
    assert.deepEqual([again.status, again.data.error], [409, 'in_review']);
  });

  it('refuses the owner’s new word whose file an open edit already writes', async () => {
    await post('/submit', { path, hanji: '捌', tl: 'pueh', ...editForm }, { user: OTHER });
    const res = await post('/submit', { words: [{ hanji: '捌', tl: 'pueh' }], ...form });
    assert.deepEqual([res.status, res.data.error], [409, 'in_review']);
  });

  it('answers not_found for a missing file and invalid for a bad path', async () => {
    const missing = await post('/submit', { path: 'entries/octocat/ffffffffffffffff.json', hanji: '八', tl: 'pueh', ...form });
    const bad = await post('/submit', { path: '../etc/passwd', hanji: '八', tl: 'pueh', ...form });
    assert.deepEqual([missing.status, bad.status], [404, 400]);
  });

  it('has no withdraw route', async () => {
    const res = await post('/withdraw', { path });
    assert.equal(res.status, 404);
  });

  it('refuses a 21st commit on one open submission', async () => {
    for (let n = 1; n <= 20; n += 1) {
      const res = await post('/submit', { path, hanji: '八', tl: 'pueh', ...form, note: `note ${n}` });
      assert.equal(res.status, 200, `edit ${n}`);
    }
    const over = await post('/submit', { path, hanji: '八', tl: 'pueh', ...form, note: 'note 21' });
    assert.deepEqual([over.status, over.data.error], [429, 'cap_contributor']);
    assert.equal(gh.commits.length, 20);
  });
});

// Opens `count` pull requests from other contributors' submit/ branches straight in the fake GitHub.
async function fillQueue(count) {
  for (let i = 0; i < count; i++) {
    const res = await post('/submit', { words: [{ hanji: '', tl: `tsit${i}` }], ...form }, { user: { id: 10_000 + i, login: `someone${i}` } });
    assert.equal(res.status, 200);
  }
}

describe('edit of an official reading', () => {
  const HEADWORD = 'bbbbbbbbbbbbbbbb';
  const path = readingPath(KEY);
  const file = correctionPath(HEADWORD);
  const official = { key: KEY, hanji: '八', tl: 'pueh', headword: HEADWORD, sources: [{ source: 'kautian', id: '49' }], accents: ['鹿港偏泉腔'], tags: [] };
  const body = { path, hanji: '八', tl: 'pueh', accents: ['鹿港偏泉腔'], tags: [], place: '', reason: '教典寫毋著。' };
  const seed = (...readings) => {
    for (const reading of readings) gh.branches.get('main').set(shardPath(reading.key), `${serializeReading(reading)}\n`);
  };
  const stored = () => JSON.parse(gh.branches.get(gh.pulls.at(-1).head.ref).get(file));

  it('writes the card’s correction, never the import, and waits for the maintainer', async () => {
    seed(official);
    const main = new Map(gh.branches.get('main'));
    const taken = { hanji: '八', tl: 'pueh' };
    const given = { hanji: '八个', tl: 'pueh ê' };
    const res = await post('/submit', { ...body, tl: 'puih', examples: { removed: [taken, taken], added: [given, { ...given, tl: ' pueh ê ' }] }, removedZh: ['捌'], equivalents: { added: { zh: ['八'] }, removed: {} } });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    const text = gh.branches.get(gh.pulls[0].head.ref).get(file);
    assert.deepEqual(checkCorrectionFile(file, text).errors, []);
    assert.deepEqual(stored(), {
      headword: HEADWORD,
      readings: { [KEY]: { hanji: '八', tl: 'puih', accents: ['鹿港偏泉腔'], place: '', tags: [], editors: [USER] } },
      examples: { removed: [taken], added: [given] },
      removedZh: ['捌'],
    });
    assert.equal(gh.branches.get(gh.pulls[0].head.ref).get('equivalents/zh/bb.jsonl'), `${serializeEquivalent({ headword: HEADWORD, value: '八', source: 'octocat' })}\n`);
    assert.deepEqual(gh.branches.get('main'), main);
    assert.match(gh.pulls[0].head.ref, new RegExp(`^submit/${USER.id}/edit-${KEY}$`));
    assert.ok(!gh.pulls[0].autoMerge);
    for (const part of ['tl: pueh → puih', '- example: 八 pueh', '+ example: 八个 pueh ê', '- zh: 捌 (official)', '+ zh: 八', '教典寫毋著。']) assert.ok(gh.pulls[0].body.includes(part), part);

    // the form then starts from it, and a second edit is one more commit there
    const form = (await get(`/official-edit?path=${path}`)).data;
    assert.deepEqual([form.reading.tl, form.removedZh, form.equivalents.zh], ['puih', ['捌'], [{ value: '八', source: 'octocat' }]]);
    assert.equal((await post('/submit', { ...body, tl: 'puih', equivalents: { added: { zh: ['捌'] }, removed: {} } })).status, 200);
    assert.equal(gh.pulls.length, 1);
    // an official 華語 given again is back, not one more of the community's
    assert.deepEqual(stored().removedZh, []);
    assert.doesNotMatch(gh.branches.get(gh.pulls[0].head.ref).get('equivalents/zh/bb.jsonl'), /捌/);
    assert.deepEqual((await get('/mine')).data.submissions.map((each) => [each.path, each.entry.tl]), [[path, 'puih']]);

    // one card is in one review at a time
    const second = await post('/submit', { ...body, tl: 'poeh' }, { user: OTHER });
    assert.deepEqual([second.status, second.data.error], [409, 'in_review']);
  });

  it('a reference dictionary’s word: found on the site, corrected under its own key', async () => {
    gh.reference = { [KEY]: ['八', 'pueh', 'taihoa'] };
    const long = { hanji: '八'.repeat(900), tl: '' };
    const res = await post('/submit', { ...body, accents: [], tl: 'puih', examples: { added: [long], removed: [] } });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    const at = correctionPath(KEY);
    const text = gh.branches.get(gh.pulls[0].head.ref).get(at);
    assert.deepEqual(checkCorrectionFile(at, text).errors, []);
    const { headword, readings, examples } = JSON.parse(text);
    assert.deepEqual([headword, readings[KEY].tl, examples.added], [KEY, 'puih', [long]]);
    assert.ok(!gh.pulls[0].autoMerge);
    assert.match(gh.pulls[0].body, /八 pueh \(taihoa\)/);
    assert.equal((await get(`/official-edit?path=${path}`)).data.reading.tl, 'puih');
    // nothing else is given to a word with no card yet; once edited it is a card like any other
    const join = () => post('/submit', { ...form, words: [{ hanji: '八', tl: 'peh' }], join: path });
    assert.deepEqual([(await join()).status, (await post('/etymology', { reading: path, etymology: { lang: 'ja', word: '八' } })).status], [404, 404]);
    gh.respelled = [[KEY, KEY, KEY]];
    assert.equal((await join()).status, 200);
    // one character past the import's limit
    assert.equal((await post('/submit', { ...body, examples: { added: [{ hanji: '八'.repeat(1001), tl: '' }], removed: [] } })).data.error, 'invalid');
  });

  it('refuses no reason, no change, a bad example, a taken spelling and an unknown reading', async () => {
    const peh = { ...official, key: await entryKey('八', 'peh'), tl: 'peh', headword: JOINED };
    seed(official, peh);
    const { reason, ...silent } = body;
    const refused = async (change, status, error) => {
      const res = await post('/submit', { ...body, ...change });
      assert.deepEqual([res.status, res.data.error], [status, error], JSON.stringify(res.data));
    };
    assert.equal((await post('/submit', { ...silent, tl: 'puih' })).data.issues[0].field, 'reason');
    await refused({}, 400, 'unchanged');
    await refused({ examples: { added: [{ hanji: '', tl: '' }], removed: [] } }, 400, 'invalid');
    await refused({ examples: { added: [], removed: [null] } }, 400, 'invalid');
    await refused({ tl: 'peh' }, 409, 'already_submitted');
    // a spelling another official reading was given by an edit
    gh.respelled = [[await entryKey('八', 'puih'), peh.key, JOINED]];
    await refused({ tl: 'puih' }, 409, 'already_submitted');
    await refused({ path: 'official/0000000000000000' }, 404, 'not_found');
    assert.equal(gh.pulls.length, 0);
    assert.equal((await get(`/official-edit?path=${path}`, { user: null })).status, 401);
  });

  it('a respelled official reading: a new word of its spelling, new or old, joins its card, one’s own entry moving there waits', async () => {
    seed(official);
    const key = await entryKey('八', 'puih');
    gh.respelled = [[key, KEY, HEADWORD]];
    assert.equal((await post('/submit', { ...form, words: [{ hanji: '八', tl: 'puih' }, { hanji: '八', tl: 'pueh' }] })).status, 200);
    const branch = gh.branches.get(gh.pulls[0].head.ref);
    assert.equal(JSON.parse(branch.get(`entries/octocat/${key}.json`)).headword, HEADWORD);
    assert.equal(JSON.parse(branch.get(`entries/octocat/${KEY}.json`)).headword, HEADWORD);
    closePulls();

    const own = `entries/octocat/${await entryKey('八', 'peh')}.json`;
    gh.branches.get('main').set(own, serializeEntry({ ...accentEntry(), tl: 'peh', headword: JOINED }));
    assert.equal((await post('/submit', { ...form, path: own, hanji: '八', tl: 'puih' })).status, 200);
    assert.match(gh.pulls.at(-1).head.ref, /\/edit-/);

    // the entry's 修改 page may name that reading as its card; an unrelated one it may not
    const there = `entries/someone/${key}.json`;
    gh.branches.get('main').set(there, serializeEntry({ ...accentEntry(), tl: 'puih', headword: JOINED, contributor: 'someone', contributor_id: 1 }));
    assert.equal((await get(`/equivalents?path=${there}&reading=${path}`)).status, 200);
    gh.respelled = [];
    assert.equal((await get(`/equivalents?path=${there}&reading=${path}`)).status, 400);
  });
});

describe('GitHub call budget (Workers Free plan)', () => {
  const path = `entries/octocat/${KEY}.json`;
  const twenty = Array.from({ length: 20 }, (_, i) => ({ hanji: '', tl: `ji${i}` }));
  // GitHub calls one request made, after the installation token is cached
  async function callsFor(request) {
    gh.calls.length = 0;
    const res = await request();
    assert.equal(res.status, 200, JSON.stringify(res.data));
    return gh.calls.filter((call) => !call.includes('/access_tokens') && !call.endsWith('/installation'));
  }

  it('makes the same few calls with 50 open submissions as with none', async () => {
    gh.branches.get('main').set(path, serializeEntry(accentEntry()));
    const quiet = {
      add: await callsFor(() => post('/submit', { words: twenty, ...form })),
      edit: await callsFor(() => post('/submit', { path, hanji: '八', tl: 'pueh', ...editForm, note: 'x' }, { user: OTHER })),
      mine: await callsFor(() => get('/mine')),
    };
    closePulls();
    await fillQueue(50);
    const busy = {
      add: await callsFor(() => post('/submit', { words: twenty.map((w) => ({ ...w, tl: `${w.tl}b` })), ...form })),
      // another editor, so no leftover branch of the closed edit is reset
      edit: await callsFor(() => post('/submit', { path, hanji: '八', tl: 'pueh', ...editForm, note: 'y' }, { user: { id: 2, login: 'second' } })),
      mine: await callsFor(() => get('/mine')),
    };
    assert.deepEqual(busy, quiet);
    // add: 3 GraphQL reads + tree, commit, ref, pull request, auto-merge; edit of someone else's entry: 2 reads + the same without auto-merge; /mine 2 reads
    assert.deepEqual([quiet.add.length, quiet.edit.length, quiet.mine.length], [8, 6, 2]);
    // joining a headword reads the joined reading: one call more
    closePulls();
    const joined = await callsFor(() => post('/submit', { path, hanji: '八', tl: 'pueh', ...editForm, note: 'z', join: path }, { user: { id: 3, login: 'third' } }));
    assert.equal(joined.length, 7);
  });

  it('reads past 100 open pull requests and fails closed past 300', async () => {
    // two of the maintainer's own pull requests first, so the 100th submission sits on page two
    for (const ref of ['fix-a', 'fix-b']) gh.pulls.push({ number: gh.pulls.length + 1, state: 'open', body: '', html_url: '', head: { ref, repo: { full_name: REPO } } });
    await fillQueue(100);
    const many = await post('/submit', { words: [{ hanji: '', tl: 'tsit-tsit' }], ...form }, { user: OTHER });
    assert.deepEqual([many.status, many.data.error], [429, 'cap_total']);
    for (let i = 0; i < 200; i++) gh.pulls.push({ ...gh.pulls[0], number: gh.pulls.length + 1 });
    const res = await post('/submit', { words: [{ hanji: '', tl: 'tsit-tsit' }], ...form }, { user: OTHER });
    assert.deepEqual([res.status, res.data.error], [502, 'try_later']);
  });

  it('ignores a fork’s submit/ branch and a body without a readable file list', async () => {
    gh.branches.get('main').set(path, serializeEntry(accentEntry()));
    await post('/submit', { path, hanji: '八', tl: 'pueh', ...editForm, note: 'theirs' }, { user: OTHER });
    gh.pulls[0].head = { ...gh.pulls[0].head, repo: { full_name: 'mallory/community-dictionary' } };
    assert.equal((await post('/submit', { path, hanji: '八', tl: 'pueh', ...form, note: 'a' })).status, 200);
    gh.pulls[1].body = 'hand-edited, no file list';
    assert.equal((await post('/submit', { path, hanji: '八', tl: 'pueh', ...editForm, note: 'b' }, { user: { id: 77, login: 'third' } })).status, 200);
    gh.pulls[2].body = '<!-- community-dictionary-files [not json -->';
    assert.equal((await post('/submit', { path, hanji: '八', tl: 'pueh', ...editForm, note: 'c' }, { user: { id: 78, login: 'fourth' } })).status, 200);
  });

  it('grows the file list before moving the branch on an extending pair change', async () => {
    gh.branches.get('main').set(path, serializeEntry(accentEntry()));
    await post('/submit', { path, hanji: '八', tl: 'pueh', ...form, note: 'one' });
    gh.calls.length = 0;
    await post('/submit', { path, hanji: '捌', tl: 'pueh', ...form });
    const newPath = `entries/octocat/${await entryKey('捌', 'pueh')}.json`;
    assert.match(gh.pulls[0].body, new RegExp(`<!-- community-dictionary-files ${JSON.stringify(JSON.stringify([path, newPath])).slice(1, -1).replace(/[[\]]/g, '\\$&')} -->$`));
    const order = gh.calls.filter((call) => call.startsWith('PATCH'));
    assert.deepEqual(order, ['PATCH /repos/taigikeyboard/community-dictionary/pulls/1', 'PATCH /repos/taigikeyboard/community-dictionary/git/refs/heads/' + gh.pulls[0].head.ref]);
    // the moved-away path is gone from the branch, so editing it again is not_found
    const again = await post('/submit', { path, hanji: '八', tl: 'pueh', ...form, note: 'two' });
    assert.equal(again.status, 404);
  });

  it('loses no edit to a concurrent write on the same branch', async () => {
    gh.branches.get('main').set(path, serializeEntry(accentEntry()));
    await post('/submit', { path, hanji: '八', tl: 'pueh', ...form, note: 'one' });
    const branch = gh.pulls[0].head.ref;
    // another request moves the branch between this one's read and its ref update
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (input, init = {}) => {
      if (init.method === 'PATCH' && String(input).endsWith(`/git/refs/heads/${branch}`)) {
        globalThis.fetch = realFetch;
        await post('/submit', { path, hanji: '八', tl: 'pueh', ...form, note: 'racer' });
      }
      return realFetch(input, init);
    };
    const res = await post('/submit', { path, hanji: '八', tl: 'pueh', ...form, note: 'late' });
    assert.deepEqual([res.status, res.data.error], [502, 'try_later']);
    assert.equal(JSON.parse(gh.branches.get(branch).get(path)).note, 'racer');
  });
});

describe('own submissions', () => {
  it('lists the signed-in contributor’s open entries only', async () => {
    await post('/submit', { words: [{ hanji: '八', tl: 'pueh' }], ...form });
    await post('/submit', { words: [{ hanji: '九', tl: 'káu' }], ...form }, { user: OTHER });
    const mine = await get('/mine');
    assert.equal(mine.status, 200);
    assert.equal(mine.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(mine.data.submissions.map((s) => [s.entry.hanji, s.pullRequest.number]), [['八', 1]]);
    assert.match(mine.data.submissions[0].path, /^entries\/octocat\/[0-9a-f]{16}\.json$/);
  });

  it('lists the contributor’s edits of other people’s entries', async () => {
    const path = `entries/someone/${KEY}.json`;
    gh.branches.get('main').set(path, serializeEntry({ ...accentEntry(), contributor: 'someone', contributor_id: OTHER.id }));
    await post('/submit', { path, hanji: '八', tl: 'pueh', ...editForm, note: 'x' });
    const mine = await get('/mine');
    assert.deepEqual(mine.data.submissions.map((s) => [s.path, s.entry.editors]), [[path, [USER]]]);
  });

  it('answers 401 signed out', async () => {
    const res = await get('/mine', { user: null });
    assert.deepEqual([res.status, res.data.error], [401, 'signed_out']);
  });
});

describe('discussion', () => {
  const HEADWORD = KEY;
  const path = `entries/octocat/${KEY}.json`;
  beforeEach(() => gh.branches.get('main').set(path, serializeEntry(accentEntry())));

  // signs in through /callback as GitHub's fake user (octocat) and returns every cookie it set
  async function signIn() {
    const start = await worker.fetch(new Request(`${WORKER}/login`), env);
    const state = new URL(start.headers.get('Location')).searchParams.get('state');
    const oauth = start.headers.get('Set-Cookie').split(';')[0];
    const done = await worker.fetch(new Request(`${WORKER}/callback?code=good&state=${state}`, { headers: { Cookie: oauth } }), env);
    return done.headers.getSetCookie().map((c) => c.split(';')[0]).filter((c) => !c.endsWith('='));
  }
  async function send(route, body, cookies) {
    const res = await worker.fetch(new Request(`${WORKER}${route}`, { method: 'POST', headers: { Origin: SITE, 'Content-Type': 'application/json', Cookie: cookies.join('; ') }, body: JSON.stringify(body) }), env);
    return { status: res.status, data: await res.json(), headers: res.headers };
  }
  // a GET of a public read (`route`, query included)
  const get = async (route) => {
    const res = await worker.fetch(new Request(`${WORKER}${route}`, { headers: { Origin: SITE } }), env);
    return { status: res.status, data: await res.json() };
  };
  const read = (headword) => get(`/discussion?headword=${headword}`);
  const graphqlCalls = () => gh.calls.filter((c) => c === 'POST /graphql').length;

  it('keeps only a scoped token, encrypted, from sign-in; none when the App’s tokens never expire', async () => {
    const cookies = await signIn();
    const token = cookies.find((c) => c.startsWith('__Host-token='));
    assert.ok(token);
    assert.doesNotMatch(token, /scoped-octocat|user-token/);
    assert.ok(gh.calls.includes('POST /applications/Iv1.test/token/scoped'));
    gh.expiresIn = null;
    assert.ok(!(await signIn()).some((c) => c.startsWith('__Host-token=')));
  });

  it('titles an official headword’s discussion from its official reading', async () => {
    const official = { key: KEY, hanji: '八', tl: 'pueh', headword: 'b'.repeat(16), sources: [{ source: 'kautian', id: '49' }], accents: [] };
    gh.branches.get('main').set(shardPath(KEY), `${serializeReading(official)}\n`);
    const cookies = await signIn();
    const res = await send('/comment', { headword: 'b'.repeat(16), path: `official/${KEY}`, body: 'hi' }, cookies);
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(gh.discussions[0].title, `八 pueh · ${'b'.repeat(16)}`);
    // the reading names another headword: nothing is created
    const other = await send('/comment', { headword: 'c'.repeat(16), path: `official/${KEY}`, body: 'hi' }, cookies);
    assert.deepEqual([other.status, other.data.issues[0].code], [400, 'not_headword_id']);
    assert.equal(gh.discussions.length, 1);
  });

  it('creates the discussion as the App on the first comment, titled from the stored reading; the comment is the person’s', async () => {
    const cookies = await signIn();
    const res = await send('/comment', { headword: HEADWORD, path, body: ' 阮鹿港嘛按呢講。 ' }, cookies);
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(gh.discussions.length, 1);
    assert.equal(gh.discussions[0].title, `八 pueh · ${HEADWORD}`);
    assert.equal(gh.discussions[0].author.login, 'taigikeyboard');
    assert.deepEqual([res.data.comment.author, res.data.comment.body], ['octocat', '阮鹿港嘛按呢講。']);
    assert.equal(res.data.discussion.number, 1);
    // the next comment names the discussion: nothing is searched or created
    gh.calls.length = 0;
    const again = await send('/comment', { headword: HEADWORD, discussion: res.data.discussion.id, body: '閣一句' }, cookies);
    assert.equal(again.status, 200);
    assert.equal(gh.discussions.length, 1);
    // a read lists both, oldest first
    assert.deepEqual((await read(HEADWORD)).data.comments.map((c) => c.body), ['阮鹿港嘛按呢講。', '閣一句']);
  });

  it('shows only what the person wrote in a comment sent by email', async () => {
    const cookies = await signIn();
    await send('/comment', { headword: HEADWORD, path, body: '> 引用\n\n一般留言' }, cookies);
    const quoted = '> 但是「等路」是教典 ê 詞呢\r\n>\r\n> —\r\n> Reply to this email directly, view it on GitHub\r\n> <https://github.com/notifications/unsubscribe-auth/TOKEN>\r\n';
    const signature = '\r\n\r\n-- \r\n電台\r\n(02)0000-0000\r\n';
    const emails = [
      `阮無用這个詞。\r\n\r\nSU ***@***.***> 於 2026年12月22日週二 下午8:41寫道：\r\n\r\n${quoted}${signature}`,
      `第一逝\r\n第二逝\r\n\r\nOn Tue, Dec 22, 2026 at 8:41 PM SU ***@***.***>\r\nwrote:\r\n\r\n${quoted}`,
      `簽名佇頂懸${signature}\r\nOn Tue, Dec 22, 2026 at 8:41 PM SU <\r\n***@***.***> wrote:\r\n\r\n${quoted}`,
      `SU ***@***.***> wrote:\r\n${quoted}\r\n寫佇下跤`,
      '無引用',
      'Outlook\r\n\r\n________________________________\r\nFrom: SU ***@***.***>\r\nSent: Tuesday\r\n\r\n等路',
      'Outlook\r\n\r\nFrom: SU ***@***.***>\r\nSent: Tuesday\r\nSubject: Re\r\n\r\n等路',
      `無 > ê 引用\r\n\r\n${quoted.replaceAll('> ', '')}`.replaceAll('\r\n>', '\r\n'),
      `Thunderbird\r\n\r\nOn 12/22/26 20:41, SU wrote:\r\n${quoted}\r\n--\r\n(02)0000-0000`,
    ];
    const { nodes } = gh.discussions[0].comments;
    emails.forEach((body, i) => nodes.push({ id: `E${i}`, body, createdViaEmail: true, createdAt: `2099-01-01T00:00:0${i}Z`, url: 'u', author: { login: 'octocat' } }));
    // a comment written on the site or on github.com keeps its quotes
    assert.deepEqual((await read(HEADWORD)).data.comments.map((c) => c.body), ['> 引用\n\n一般留言', '阮無用這个詞。', '第一逝\n第二逝', '簽名佇頂懸', '寫佇下跤', '無引用', 'Outlook', 'Outlook', '無 > ê 引用\n\n但是「等路」是教典 ê 詞呢\n\n—', 'Thunderbird']);
  });

  it('ignores a discussion someone else made with the same ID in its title', async () => {
    gh.discussions.push({ id: 'X1', number: 7, url: 'u', title: `fake · ${HEADWORD}`, createdAt: '2026-11-01T00:00:00Z', author: { login: 'mallory' }, comments: { nodes: [{ id: 'c', body: 'spam', createdAt: '2026-11-01T00:00:00Z', url: 'u', author: { login: 'mallory' } }] } });
    assert.deepEqual((await read(HEADWORD)).data, { discussions: [], comments: [] });
    const cookies = await signIn();
    const res = await send('/comment', { headword: HEADWORD, discussion: 'X1', body: 'hi' }, cookies);
    assert.deepEqual([res.status, res.data.error], [404, 'not_found']);
    // a discussion GitHub no longer knows (deleted) is not found either
    const gone = await send('/comment', { headword: HEADWORD, discussion: 'D99', body: 'hi' }, cookies);
    assert.deepEqual([gone.status, gone.data.error], [404, 'not_found']);
  });

  it('spends a fixed handful of GitHub calls: 6 for a first comment, 2 after it, 2 for a read', async () => {
    const cookies = await signIn();
    gh.calls.length = 0;
    const first = await send('/comment', { headword: HEADWORD, path, body: 'one' }, cookies);
    // Discussions, Viewer, Blobs (the reading), DiscussionTarget, CreateDiscussion, AddComment
    assert.equal(graphqlCalls(), 6);
    gh.calls.length = 0;
    await send('/comment', { headword: HEADWORD, discussion: first.data.discussion.id, body: 'two' }, cookies);
    // Discussion, AddComment
    assert.equal(graphqlCalls(), 2);
    gh.calls.length = 0;
    await read(HEADWORD);
    // Discussions, Comments
    assert.equal(graphqlCalls(), 2);
  });

  it('never has the App create a discussion for a token GitHub refuses, nor comment on a locked one', async () => {
    const cookies = await signIn();
    gh.liveTokens.clear();
    const res = await send('/comment', { headword: HEADWORD, path, body: 'hi' }, cookies);
    assert.deepEqual([res.status, res.data.error], [401, 'reauth']);
    assert.equal(gh.discussions.length, 0);
    const again = await signIn();
    const first = await send('/comment', { headword: HEADWORD, path, body: 'hi' }, again);
    gh.discussions[0].locked = true;
    const locked = await send('/comment', { headword: HEADWORD, discussion: first.data.discussion.id, body: 'hi' }, again);
    assert.deepEqual([locked.status, locked.data.error], [403, 'comment_refused']);
  });

  it('holds reads per visitor and comments per account to their limits', async () => {
    env.DISCUSSION_LIMITER = fakeLimiter(1);
    assert.equal((await read(HEADWORD)).status, 200);
    assert.deepEqual(await read(HEADWORD), { status: 429, data: { error: 'try_later' } });
    env.COMMENT_LIMITER = fakeLimiter(1);
    const cookies = await signIn();
    assert.equal((await send('/comment', { headword: HEADWORD, path, body: 'one' }, cookies)).status, 200);
    assert.equal((await send('/comment', { headword: HEADWORD, path, body: 'two' }, cookies)).status, 429);
    // a missing binding fails closed
    delete env.DISCUSSION_LIMITER;
    assert.equal((await read(HEADWORD)).status, 502);
  });

  it('signs in without a commenting token when GitHub will not scope it', async () => {
    gh.scopeFails = true;
    const cookies = await signIn();
    assert.ok(cookies.some((c) => c.startsWith('__Host-session=')));
    assert.ok(!cookies.some((c) => c.startsWith('__Host-token=')));
  });

  it('refuses a bad headword before GitHub, a reading of another headword, and an empty or long comment', async () => {
    gh.calls.length = 0;
    assert.equal((await read('../x')).status, 400);
    assert.deepEqual(gh.calls, []);
    const cookies = await signIn();
    const other = await send('/comment', { headword: 'a'.repeat(16), path, body: 'hi' }, cookies);
    assert.deepEqual([other.status, other.data.issues[0].code], [400, 'not_headword_id']);
    const empty = await send('/comment', { headword: HEADWORD, path, body: '  ' }, cookies);
    assert.deepEqual([empty.status, empty.data.issues[0].code], [400, 'required']);
    const long = await send('/comment', { headword: HEADWORD, path, body: '字'.repeat(2001) }, cookies);
    assert.deepEqual([long.status, long.data.issues[0].code], [400, 'too_long']);
    assert.equal(gh.discussions.length, 0);
  });

  it('asks for a new sign-in without a token, or when GitHub refuses it; sign-out revokes it', async () => {
    const signedOnly = [await sessionCookie()];
    assert.deepEqual((await send('/comment', { headword: HEADWORD, path, body: 'hi' }, signedOnly)).data, { error: 'reauth' });
    const cookies = await signIn();
    // another person's token cookie never works for this session
    const someoneElse = [await sessionCookie(OTHER), cookies.find((c) => c.startsWith('__Host-token='))];
    assert.deepEqual((await send('/comment', { headword: HEADWORD, path, body: 'hi' }, someoneElse)).data, { error: 'reauth' });
    const out = await send('/logout', {}, cookies);
    assert.equal(out.status, 200);
    assert.ok(out.headers.getSetCookie().some((c) => c.startsWith('__Host-token=;')));
    assert.equal(gh.liveTokens.size, 0);
    // the cookie copied before sign-out: GitHub refuses the revoked token
    const res = await send('/comment', { headword: HEADWORD, path, body: 'hi' }, cookies);
    assert.deepEqual([res.status, res.data.error], [401, 'reauth']);
  });
  it('lists each word and question once by its newest comment, never hidden, emptied or hand-made ones', async () => {
    assert.deepEqual((await get('/comments')).data, { comments: [] });
    const cookies = await signIn();
    await send('/comment', { headword: HEADWORD, path, body: 'one' }, cookies);
    const asked = await send('/question', { title: '鵝卵石', body: '按怎講？' }, cookies);
    const two = await send('/comment', { headword: HEADWORD, path, body: ` two\n\n${'字'.repeat(210)}` }, cookies);
    const by = { author: { __typename: 'Bot', login: 'taigikeyboard' } };
    const comment = (body, more) => ({ body, createdAt: '2027-01-01T00:00:00Z', url: 'u', author: { login: 'mallory' }, ...more });
    gh.discussions[0].comments.nodes.push(comment('spam', { isMinimized: true }), comment('> quoted', { createdViaEmail: true }));
    gh.discussions.push(
      { id: 'X1', number: 50, url: 'u', title: `八 pueh · ${HEADWORD}`, createdAt: '2026-11-01T00:00:00Z', author: { __typename: 'User', login: 'mallory' }, category: { name: '詞目討論' }, comments: { nodes: [comment('hand-made')] } },
      { id: 'X2', number: 51, url: 'u', title: 'news', createdAt: '2026-11-01T00:00:00Z', ...by, category: { name: 'Announcements' }, comments: { nodes: [comment('elsewhere')] } },
    );
    gh.calls.length = 0;
    const { status, data } = await get('/comments');
    assert.equal(status, 200);
    assert.equal(graphqlCalls(), 1);
    assert.deepEqual(data.comments, [
      { author: 'octocat', authorId: 583231, createdAt: two.data.comment.createdAt, url: two.data.comment.url, title: '八 pueh', question: null, preview: `two ${'字'.repeat(195)}…` },
      { author: 'octocat', authorId: 583231, createdAt: asked.data.comment.createdAt, url: asked.data.comment.url, title: '鵝卵石', question: asked.data.question.number, preview: '按怎講？' },
    ]);
  });

  it('forgets the cached newest comments on every post', async (context) => {
    const stored = new Map();
    globalThis.caches = {
      default: {
        match: async (key) => stored.get(key.url)?.clone(),
        put: async (key, response) => void stored.set(key.url, response),
        delete: async (key) => stored.delete(key.url),
      },
    };
    context.after(() => delete globalThis.caches);
    const ctx = { waitUntil: () => {} };
    const newest = async () => (await (await worker.fetch(new Request(`${WORKER}/comments`), env, ctx)).json()).comments.map((c) => c.url);
    const cookies = await signIn();
    assert.deepEqual(await newest(), []);
    const one = await send('/comment', { headword: HEADWORD, path, body: 'one' }, cookies);
    assert.deepEqual(await newest(), [one.data.comment.url]);
    const asked = await send('/question', { title: '詞', body: 'two' }, cookies);
    assert.deepEqual(await newest(), [asked.data.comment.url, one.data.comment.url]);
    const answer = await send('/answer', { question: asked.data.question.number, body: 'three' }, cookies);
    assert.deepEqual(await newest(), [answer.data.comment.url, one.data.comment.url]);
    // a second read comes from the cache
    gh.calls.length = 0;
    await newest();
    assert.equal(graphqlCalls(), 0);
  });

  describe('questions (問問題)', () => {
    it('opens a question as the App in 問問題, the question the asker’s first comment; answers go to it', async () => {
      const cookies = await signIn();
      gh.calls.length = 0;
      const asked = await send('/question', { title: ' 鵝卵石 ', body: '這个詞按怎講？' }, cookies);
      assert.equal(asked.status, 200, JSON.stringify(asked.data));
      // Viewer, DiscussionTarget, CreateDiscussion, AddComment
      assert.equal(graphqlCalls(), 4);
      const [question] = gh.discussions;
      assert.deepEqual([question.title, question.category.name, question.author.login], ['鵝卵石', '問問題', 'taigikeyboard']);
      assert.deepEqual([asked.data.question.title, asked.data.comment.author, asked.data.comment.body], ['鵝卵石', 'octocat', '這个詞按怎講？']);

      gh.calls.length = 0;
      const answered = await send('/answer', { question: asked.data.question.number, body: 'gô-nn̄g-tsio̍h' }, cookies);
      assert.equal(answered.status, 200, JSON.stringify(answered.data));
      // QuestionTarget, AddComment
      assert.equal(graphqlCalls(), 2);
      gh.calls.length = 0;
      const list = await get('/questions');
      // DiscussionTarget, Questions
      assert.equal(graphqlCalls(), 2);
      assert.deepEqual(list.data.questions.map(({ title, asker, answers, answered: done }) => ({ title, asker, answers, done })), [
        { title: '鵝卵石', asker: 'octocat', answers: 1, done: false },
      ]);
      gh.calls.length = 0;
      const one = await get(`/question?number=${asked.data.question.number}`);
      assert.equal(graphqlCalls(), 1);
      assert.deepEqual(one.data.comments.map((c) => c.body), ['這个詞按怎講？', 'gô-nn̄g-tsio̍h']);
    });

    it('lists and answers only the App’s questions, never a headword discussion or a hand-made one', async () => {
      const cookies = await signIn();
      const headword = await send('/comment', { headword: HEADWORD, path, body: 'hi' }, cookies);
      gh.discussions.push({ id: 'X1', number: 50, url: 'u', title: 'spam', createdAt: '2026-11-01T00:00:00Z', author: { __typename: 'User', login: 'mallory' }, category: { name: '問問題' }, comments: { nodes: [] } });
      assert.deepEqual((await get('/questions')).data, { questions: [] });
      assert.deepEqual((await get('/question?number=50')).status, 404);
      assert.deepEqual((await get(`/question?number=${headword.data.discussion.number}`)).status, 404);
      const onHeadword = await send('/answer', { question: headword.data.discussion.number, body: 'hi' }, cookies);
      assert.deepEqual([onHeadword.status, onHeadword.data.error], [404, 'not_found']);
      const onHandMade = await send('/answer', { question: 50, body: 'hi' }, cookies);
      assert.equal(onHandMade.status, 404);
    });

    it('refuses a bad question before GitHub, and takes a question away when its first comment fails', async () => {
      const cookies = await signIn();
      gh.calls.length = 0;
      for (const [title, code] of [['', 'required'], ['兩\n逝', 'one_line'], ['字'.repeat(81), 'too_long']]) {
        const res = await send('/question', { title, body: '問' }, cookies);
        assert.deepEqual([res.status, res.data.issues[0].field, res.data.issues[0].code], [400, 'title', code]);
      }
      assert.equal((await send('/question', { title: '詞', body: ' ' }, cookies)).data.issues[0].code, 'required');
      assert.equal((await get('/question?number=0x1')).status, 404);
      assert.equal((await get('/question?number=99')).status, 404);
      assert.equal(graphqlCalls(), 1);
      gh.lockNew = true;
      const refused = await send('/question', { title: '詞', body: '問' }, cookies);
      assert.deepEqual([refused.status, refused.data.error], [403, 'comment_refused']);
      assert.equal(gh.discussions.length, 0);
    });

    it('keeps a question and a headword discussion apart both ways, and lists who asked and what is answered', async () => {
      const cookies = await signIn();
      const asked = await send('/question', { title: '詞', body: '問' }, cookies);
      const onQuestion = await send('/comment', { headword: HEADWORD, discussion: asked.data.question.id, body: 'hi' }, cookies);
      assert.deepEqual([onQuestion.status, onQuestion.data.error], [404, 'not_found']);
      // the asker's comment gone (deleted on GitHub), the answer marked by a maintainer
      gh.discussions[0].comments.nodes = [];
      gh.discussions[0].answered = true;
      const [listed] = (await get('/questions')).data.questions;
      assert.deepEqual([listed.asker, listed.answers, listed.answered], [null, 0, true]);
      // the body names the asker
      assert.match(gh.discussions[0].body, /octocat/);
    });

    it('lets an account ask only as often as QUESTION_LIMITER allows', async () => {
      env.QUESTION_LIMITER = fakeLimiter(1);
      const cookies = await signIn();
      assert.equal((await send('/question', { title: '詞', body: '問' }, cookies)).status, 200);
      assert.deepEqual((await send('/question', { title: '詞二', body: '問' }, cookies)).data, { error: 'try_later' });
      assert.equal(gh.discussions.length, 1);
    });

    it('needs a commenting token to ask', async () => {
      const res = await send('/question', { title: '詞', body: '問' }, [await sessionCookie()]);
      assert.deepEqual([res.status, res.data.error], [401, 'reauth']);
      assert.equal(gh.discussions.length, 0);
    });
  });
});
