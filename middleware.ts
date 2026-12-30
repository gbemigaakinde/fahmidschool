/**
 * FAHMID SCHOOL - server gate for private pages (Vercel Routing Middleware).
 * Runs on Vercel BEFORE a file is sent. Without a valid sign-in and the right
 * role, the page is never delivered. No secrets or settings are needed.
 */
const PROJECT_ID = 'fahmid-school';
const COOKIE = '__Host-fm_session';
const MAX_SESSION_SECONDS = 8 * 60 * 60; // same 8 hours as firebase-init.js

const PAGES = {
  admin: ['admin'],
  teacher: ['teacher'],
  pupil: ['pupil'],
  cbt: ['pupil'],
  'print-class': ['admin'],
  'print-results': ['admin', 'teacher', 'pupil'],
  receipt: ['admin', 'pupil']
};

export const config = { matcher: ['/((?!images/|vendor/|css/|js/|icons/).*)'] };

let keyCache = { keys: [], expires: 0 };

function bytes(part) {
  const s = part.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(s + '='.repeat((4 - (s.length % 4)) % 4)), c => c.charCodeAt(0));
}
const json = part => JSON.parse(new TextDecoder().decode(bytes(part)));

async function verify(token) {
  const [h, p, s] = token.split('.');
  const header = json(h);
  const claims = json(p);
  if (header.alg !== 'RS256') return null;

  if (keyCache.expires < Date.now() || !keyCache.keys.some(k => k.kid === header.kid)) {
    const res = await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
    if (!res.ok) return null;
    keyCache = { keys: (await res.json()).keys || [], expires: Date.now() + 3600000 };
  }
  const jwk = keyCache.keys.find(k => k.kid === header.kid);
  if (!jwk) return null;

  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const signed = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, bytes(s), new TextEncoder().encode(h + '.' + p));
  const now = Math.floor(Date.now() / 1000);

  const good = signed &&
    claims.aud === PROJECT_ID &&
    claims.iss === 'https://securetoken.google.com/' + PROJECT_ID &&
    typeof claims.sub === 'string' && claims.sub.length > 0 &&
    claims.exp > now && claims.iat <= now + 60 &&
    claims.auth_time > now - MAX_SESSION_SECONDS;
  return good ? claims : null;
}

// Reads the person's own users/{uid} record, using their own sign-in.
async function roleOf(uid, token) {
  const res = await fetch(
    'https://firestore.googleapis.com/v1/projects/' + PROJECT_ID +
    '/databases/(default)/documents/users/' + encodeURIComponent(uid),
    { headers: { Authorization: 'Bearer ' + token } });
  if (!res.ok) return null;
  const doc = await res.json();
  return (doc.fields && doc.fields.role && doc.fields.role.stringValue) || null;
}

const pass = headers => new Response(null, { headers: Object.assign({ 'x-middleware-next': '1' }, headers) });

export default async function middleware(request) {
  const url = new URL(request.url);
  let path = url.pathname;
  try { path = decodeURIComponent(path); } catch (e) { return new Response('Bad request', { status: 400 }); }
  const name = path.toLowerCase().replace(/\/+/g, '/').replace(/^\/|\/$/g, '').replace(/\.html$/, '');

  if (!Object.prototype.hasOwnProperty.call(PAGES, name)) return pass({});

  try {
    const match = (request.headers.get('cookie') || '').match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([^;]+)'));
    const claims = match && await verify(match[1]);
    if (claims) {
      const role = await roleOf(claims.sub, match[1]);
      if (PAGES[name].includes(role)) {
        return pass({ 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' });
      }
    }
  } catch (e) {
    console.error('Page gate:', e && e.message); // any failure keeps the page closed
  }

  // portal.html renews the sign-in pass (or sends the person to login) and returns them here.
  const to = new URL('/portal.html', url);
  to.searchParams.set('next', url.pathname + url.search);
  return new Response(null, { status: 302, headers: { Location: to.toString(), 'Cache-Control': 'no-store' } });
}
