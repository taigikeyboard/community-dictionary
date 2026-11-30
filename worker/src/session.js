// Signed values (HMAC-SHA256) and the cookies that carry them: the sign-in session and the
// short-lived OAuth state; and encrypted ones (AES-GCM, below) for the commenter's token. A value is `<base64url JSON>.<base64url signature>` with an `exp`
// (Unix seconds) and a `use` inside, so the Worker needs no storage to trust it later, and a
// value signed for one use (the OAuth state) is never accepted as another (the session).

const encoder = new TextEncoder();

export function base64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64url(text) {
  const s = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

export function randomToken(bytes = 32) {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

function hmacKey(secret) {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}

export async function sign(secret, use, payload) {
  const body = base64url(encoder.encode(JSON.stringify({ ...payload, use })));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(body));
  return `${body}.${base64url(new Uint8Array(sig))}`;
}

// Returns the payload, or null when the value is malformed, forged, expired or signed for
// another use.
export async function verify(secret, use, value, now = Date.now()) {
  if (typeof value !== 'string') return null;
  const [body, sig, extra] = value.split('.');
  if (!body || !sig || extra !== undefined) return null;
  try {
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), fromBase64url(sig), encoder.encode(body));
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(fromBase64url(body)));
    return payload.use === use && typeof payload.exp === 'number' && payload.exp * 1000 > now ? payload : null;
  } catch {
    return null;
  }
}

// Encrypted values (AES-GCM) for what page scripts and the browser's owner must not read either:
// the commenter's GitHub token (roadmap § Headwords, Discussion). `<base64url iv>.<base64url
// ciphertext>`, the key derived from the secret with SHA-256.
// one derived key per secret, kept for the isolate's life (CPU on every /comment otherwise)
const aesKeys = new Map();
function aesKey(secret) {
  // an unset secret would make every value readable with the empty key
  if (typeof secret !== 'string' || secret.length < 16) throw new Error('TOKEN_KEY is not set (16+ characters)');
  if (!aesKeys.has(secret)) {
    aesKeys.set(secret, crypto.subtle.digest('SHA-256', encoder.encode(secret)).then((raw) => crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])));
  }
  return aesKeys.get(secret);
}

export async function seal(secret, payload) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(secret), encoder.encode(JSON.stringify(payload)));
  return `${base64url(iv)}.${base64url(new Uint8Array(data))}`;
}

// Returns the payload, or null when the value is malformed, tampered with or expired (`exp`, Unix
// seconds).
export async function unseal(secret, value, now = Date.now()) {
  if (typeof value !== 'string') return null;
  const [iv, data, extra] = value.split('.');
  if (!iv || !data || extra !== undefined) return null;
  // outside the try: a missing secret is a deployment error, not a bad cookie
  const key = await aesKey(secret);
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64url(iv) }, key, fromBase64url(data));
    const payload = JSON.parse(new TextDecoder().decode(plain));
    return typeof payload.exp === 'number' && payload.exp * 1000 > now ? payload : null;
  } catch {
    return null;
  }
}

export function readCookie(request, name) {
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

// HttpOnly: page scripts never see the value. SameSite=Lax: the site (taigikeyboard.tw) and the
// Worker (a subdomain) are the same site, so the site's credentialed fetch carries it, while
// other sites' cross-site POSTs do not.
export function cookie(name, value, { maxAge }) {
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}
