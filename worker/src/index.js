import { authorizeUrl, exchangeCode, api, revokeToken, scopeToken } from './github.js';
import { cookie, randomToken, readCookie, seal, sign, unseal, verify, base64url } from './session.js';
import { isHeadwordId, issue, isAccountId, LOGIN_RE, QUESTION_NUMBER_RE } from '../../lib/entry.js';
import { answerQuestion, askQuestion, postComment, readDiscussion, readQuestion, readQuestions, readRecentComments } from './discussion.js';
import { listOwn, readEquivalents, readOfficialEdit, submitEdit, submitEtymology, submitNew, SubmitError } from './submit.js';

// Submission Worker: GitHub sign-in for the static site, the endpoints that turn a filled-in form
// into a pull request, a headword's discussion and the 問問題 questions. Routes: GET /login,
// /callback, /session, /mine, /equivalents, /official-edit, /discussion, /comments, /questions, /question; POST /logout, /submit (new, or
// an edit when the body names a path), /etymology, /comment, /question, /answer.

// __Host-: Secure, Path=/ and no Domain, so a sibling *.taigikeyboard.tw page cannot plant one.
const SESSION_COOKIE = '__Host-session';
const OAUTH_COOKIE = '__Host-oauth';
// the commenter's scoped GitHub token, encrypted (roadmap § Headwords, Discussion)
const TOKEN_COOKIE = '__Host-token';
// a read of a discussion or of the questions is shared from the Cloudflare cache this long
const DISCUSSION_CACHE_SECONDS = 60;
const SESSION_SECONDS = 24 * 3600;
const OAUTH_SECONDS = 10 * 60;
const MAX_BODY_BYTES = 64 * 1024;

function allowedOrigins(env) {
  return env.SITE_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean);
}

function corsHeaders(env, request) {
  const origin = request.headers.get('Origin');
  if (!origin || !allowedOrigins(env).includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET, POST',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}

// `cookies`: Set-Cookie values to send with it.
function json(env, request, status, data, cookies = []) {
  return jsonText(env, request, JSON.stringify(data), status, cookies);
}

// A JSON reply already serialized (a cached one passes through unparsed).
function jsonText(env, request, text, status = 200, cookies = []) {
  const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...corsHeaders(env, request) });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(text, { status, headers });
}

function redirect(location, cookies = []) {
  const headers = new Headers({ Location: location, 'Cache-Control': 'no-store' });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(null, { status: 302, headers });
}

// Where the browser lands after sign-in: a hash route of the site, nothing else. A Location header
// takes ASCII only, so other characters are percent-encoded; escapes already there (a browser's
// location.hash keeps them) stay as they are, never encoded twice. A lone surrogate → the homepage.
function returnUrl(env, ret) {
  if (typeof ret !== 'string' || !/^#\/[^\s]*$/.test(ret) || !ret.isWellFormed()) return `${env.SITE_URL}#/`;
  return env.SITE_URL + ret.replace(/[^\x21-\x7e]/gu, encodeURIComponent);
}

async function login(env, request) {
  const url = new URL(request.url);
  const state = randomToken();
  const verifier = randomToken();
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const ret = url.searchParams.get('return');
  const oauth = await sign(env.SESSION_KEY, OAUTH_COOKIE, { state, verifier, ret, exp: Math.floor(Date.now() / 1000) + OAUTH_SECONDS });
  const redirectUri = `${url.origin}/callback`;
  return redirect(authorizeUrl(env, { state, challenge, redirectUri }), [
    cookie(OAUTH_COOKIE, oauth, { maxAge: OAUTH_SECONDS }),
  ]);
}

async function callback(env, request) {
  const url = new URL(request.url);
  const oauth = await verify(env.SESSION_KEY, OAUTH_COOKIE, readCookie(request, OAUTH_COOKIE));
  const clearOauth = cookie(OAUTH_COOKIE, '', { maxAge: 0 });
  const code = url.searchParams.get('code');
  // Denied consent, an expired attempt or a forged state all end on the site, signed out.
  if (!oauth || !code || url.searchParams.get('state') !== oauth.state) {
    return redirect(returnUrl(env, oauth?.ret), [clearOauth]);
  }
  let user;
  let grant;
  try {
    grant = await exchangeCode(env, { code, verifier: oauth.verifier, redirectUri: `${url.origin}/callback` });
    // id and login are read once from GitHub
    user = await api(grant.access_token, 'GET', '/user');
  } catch (err) {
    console.error(`worker: sign-in failed: ${err.message}`);
    return redirect(returnUrl(env, oauth.ret), [clearOauth]);
  }
  const session = await sign(env.SESSION_KEY, SESSION_COOKIE, {
    id: user.id,
    login: user.login,
    exp: Math.floor(Date.now() / 1000) + SESSION_SECONDS,
  });
  const cookies = [clearOauth, cookie(SESSION_COOKIE, session, { maxAge: SESSION_SECONDS })];
  const token = await commenterToken(env, grant, user);
  if (token) cookies.push(token);
  return redirect(returnUrl(env, oauth.ret), cookies);
}

// The token cookie for commenting: the user token narrowed to this repository's discussions,
// encrypted with the user's id inside, living as long as both GitHub tokens (never past the
// session). Only that narrowed token is kept; the full one is dropped. A token that never expires
// (expiry turned off on the App) is refused, and a failure here leaves the person signed in,
// unable to comment (the site says so) until the next sign-in.
async function commenterToken(env, grant, user) {
  const now = Date.now();
  if (typeof grant.expires_in !== 'number') {
    console.error('worker: sign-in token has no expires_in; turn on token expiry in the GitHub App');
    return null;
  }
  try {
    const scoped = await scopeToken(env, grant.access_token);
    const scopedSeconds = Math.floor((Date.parse(scoped.expires_at) - now) / 1000);
    if (!(scopedSeconds > 0)) throw new Error(`scoped token expires_at ${scoped.expires_at}`);
    const seconds = Math.min(grant.expires_in, scopedSeconds, SESSION_SECONDS);
    const sealed = await seal(env.TOKEN_KEY, { id: user.id, token: scoped.token, exp: Math.floor(now / 1000) + seconds });
    return cookie(TOKEN_COOKIE, sealed, { maxAge: seconds });
  } catch (err) {
    console.error(`worker: scoping the sign-in token failed: ${err.message}`);
    return null;
  }
}

// One call on a Rate Limiting binding (wrangler.jsonc ratelimits); a missing binding is a
// deployment error, so the route fails closed rather than run unlimited.
async function withinLimit(env, name, key) {
  if (!env[name]) throw new Error(`rate limit binding ${name} is missing`);
  return (await env[name].limit({ key })).success;
}

// The token cookie's { id, token, exp }, or null (none, tampered with or expired).
const tokenCookie = (env, request) => unseal(env.TOKEN_KEY, readCookie(request, TOKEN_COOKIE));

// The signed-in person's scoped token, or null (none, expired, or another person's).
async function userToken(env, request, user) {
  const payload = await tokenCookie(env, request);
  return payload && payload.id === user.id && typeof payload.token === 'string' ? payload.token : null;
}

async function currentUser(env, request) {
  const session = await verify(env.SESSION_KEY, SESSION_COOKIE, readCookie(request, SESSION_COOKIE));
  // Defence in depth behind the signature: the identity must look like a GitHub account.
  if (!session || !isAccountId(session.id) || !LOGIN_RE.test(session.login)) return null;
  return { id: session.id, login: session.login };
}

async function readBody(request) {
  if (Number(request.headers.get('Content-Length')) > MAX_BODY_BYTES) throw new SubmitError(413, 'too_large');
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) throw new SubmitError(413, 'too_large');
  try {
    const body = JSON.parse(text);
    if (body !== null && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch {
    // reported below
  }
  throw new SubmitError(400, 'invalid', { issues: [issue('body', 'not_object')] });
}

const ACTIONS = { '/submit': submitNew, '/etymology': submitEtymology };
// Cache keys: built from validated values alone, never the request (so no header or query string
// can make a second copy): `headword/<id>`, `question/<number>`, `questions` (the list) or `comments`
// (the homepage's newest).
const cacheKey = (path) => new Request(`https://discussion.cache.invalid/${path}`);

// Routes that write to GitHub Discussions with the commenter's scoped token: the per-account
// limiter each spends (a signed-in account may not spend the App's budget faster than a person
// types; a question also has the App author a discussion, so it gets its own, stricter one), the
// handler, and the cached reads it changes, forgotten so a read here shows the new text (the
// cache is per Cloudflare location: elsewhere the old copy lives out its DISCUSSION_CACHE_SECONDS).
const COMMENTING = {
  '/comment': { limiter: 'COMMENT_LIMITER', run: postComment, changes: (body) => [`headword/${body.headword}`, 'comments'] },
  '/answer': { limiter: 'COMMENT_LIMITER', run: answerQuestion, changes: (body) => [`question/${body.question}`, 'questions', 'comments'] },
  '/question': { limiter: 'QUESTION_LIMITER', run: askQuestion, changes: () => ['questions', 'comments'] },
};
const POST_ROUTES = new Set(['/logout', ...Object.keys(COMMENTING), ...Object.keys(ACTIONS)]);


// A public read, `read()` → data: anyone may read; a reply is shared from the Cloudflare cache for
// DISCUSSION_CACHE_SECONDS under `key`. What reaches GitHub is limited twice: per visitor IP
// (DISCUSSION_LIMITER) and, whoever asks, per Cloudflare location (DISCUSSION_MISS_LIMITER), well
// under the installation token's hourly budget, so loops over every headword slow reads down and
// never stop /submit.
async function cachedRead(env, request, ctx, key, read) {
  const cache = globalThis.caches?.default;
  const hit = cache ? await cache.match(key) : null;
  if (hit) return jsonText(env, request, await hit.text());
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  if (!(await withinLimit(env, 'DISCUSSION_LIMITER', ip)) || !(await withinLimit(env, 'DISCUSSION_MISS_LIMITER', 'all'))) {
    return json(env, request, 429, { error: 'try_later' });
  }
  const text = JSON.stringify(await read());
  if (cache) {
    const stored = new Response(text, { headers: { 'Content-Type': 'application/json', 'Cache-Control': `max-age=${DISCUSSION_CACHE_SECONDS}` } });
    ctx?.waitUntil(cache.put(key, stored));
  }
  return jsonText(env, request, text);
}

// GET /discussion?headword=<id>
function discussion(env, request, ctx) {
  const headword = new URL(request.url).searchParams.get('headword');
  if (!isHeadwordId(headword)) return json(env, request, 400, { error: 'invalid', issues: [issue('headword', 'not_headword_id')] });
  return cachedRead(env, request, ctx, cacheKey(`headword/${headword}`), () => readDiscussion(env, headword));
}

// GET /question?number=<n>
function question(env, request, ctx) {
  const value = new URL(request.url).searchParams.get('number');
  if (!QUESTION_NUMBER_RE.test(value ?? '')) return json(env, request, 404, { error: 'not_found' });
  const number = Number(value);
  return cachedRead(env, request, ctx, cacheKey(`question/${number}`), () => readQuestion(env, number));
}

async function post(env, request, path) {
  // Cross-site request forgery guard: only the site's own pages may post.
  if (!allowedOrigins(env).includes(request.headers.get('Origin'))) {
    return json(env, request, 403, { error: 'forbidden_origin' });
  }
  if (path === '/logout') {
    // the commenting token is revoked too, so a copied cookie stops working at once
    const payload = await tokenCookie(env, request);
    if (payload?.token) await revokeToken(env, payload.token).catch((err) => console.error(`worker: token revoke failed: ${err.message}`));
    return json(env, request, 200, { ok: true }, [cookie(SESSION_COOKIE, '', { maxAge: 0 }), cookie(TOKEN_COOKIE, '', { maxAge: 0 })]);
  }
  const user = await currentUser(env, request);
  if (!user) return json(env, request, 401, { error: 'signed_out' });
  const body = await readBody(request);
  const commenting = COMMENTING[path];
  if (commenting) {
    const token = await userToken(env, request, user);
    if (!token) return json(env, request, 401, { error: 'reauth' });
    if (!(await withinLimit(env, commenting.limiter, String(user.id)))) return json(env, request, 429, { error: 'try_later' });
    const result = await commenting.run(env, token, body, user);
    const cache = globalThis.caches?.default;
    if (cache) await Promise.all(commenting.changes(body).map((key) => cache.delete(cacheKey(key))));
    return json(env, request, 200, result);
  }
  // while submissions merge by themselves (D8), the caps on open ones barely hold an account back
  if (!(await withinLimit(env, 'SUBMIT_LIMITER', String(user.id)))) return json(env, request, 429, { error: 'try_later' });
  const action = path === '/submit' && body.path !== undefined ? submitEdit : ACTIONS[path];
  return json(env, request, 200, { pullRequest: await action(env, user, body) });
}

async function route(env, request, ctx) {
  const { pathname } = new URL(request.url);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(env, request) });
  if (request.method === 'GET') {
    if (pathname === '/login') return login(env, request);
    if (pathname === '/callback') return callback(env, request);
    if (pathname === '/session') {
      const user = await currentUser(env, request);
      return user ? json(env, request, 200, user) : json(env, request, 401, { error: 'signed_out' });
    }
    if (pathname === '/discussion') return discussion(env, request, ctx);
    if (pathname === '/comments') return cachedRead(env, request, ctx, cacheKey('comments'), () => readRecentComments(env));
    if (pathname === '/questions') return cachedRead(env, request, ctx, cacheKey('questions'), () => readQuestions(env));
    if (pathname === '/question') return question(env, request, ctx);
    if (pathname === '/mine') {
      const user = await currentUser(env, request);
      if (!user) return json(env, request, 401, { error: 'signed_out' });
      return json(env, request, 200, { submissions: await listOwn(env, user) });
    }
    if (pathname === '/official-edit') {
      const user = await currentUser(env, request);
      if (!user) return json(env, request, 401, { error: 'signed_out' });
      return json(env, request, 200, await readOfficialEdit(env, user, new URL(request.url).searchParams.get('path')));
    }
    if (pathname === '/equivalents') {
      const user = await currentUser(env, request);
      if (!user) return json(env, request, 401, { error: 'signed_out' });
      const { path, reading } = Object.fromEntries(new URL(request.url).searchParams);
      return json(env, request, 200, { equivalents: await readEquivalents(env, user, { path, reading }) });
    }
  }
  if (request.method === 'POST' && POST_ROUTES.has(pathname)) return post(env, request, pathname);
  return json(env, request, 404, { error: 'not_found' });
}

async function handle(request, env, ctx) {
  try {
    return await route(env, request, ctx);
  } catch (err) {
    if (err instanceof SubmitError) {
      return json(env, request, err.status, { error: err.code, ...err.details });
    }
    // Details go to the Worker log; the contributor sees a generic retry message.
    console.error(`worker: ${request.method} ${new URL(request.url).pathname} failed: ${err.stack ?? err}`);
    return json(env, request, 502, { error: 'try_later' });
  }
}

// One year; the browser then refuses plain HTTP to this host, so nothing on the path can strip TLS.
const HSTS = 'max-age=31536000; includeSubDomains';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    // Plain HTTP never reaches the routes: a man in the middle could read or alter it.
    if (url.protocol === 'http:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
      url.protocol = 'https:';
      return new Response(null, { status: 308, headers: { Location: url.toString(), 'Cache-Control': 'no-store' } });
    }
    const response = await handle(request, env, ctx);
    if (url.protocol === 'https:') response.headers.set('Strict-Transport-Security', HSTS);
    return response;
  },
};
