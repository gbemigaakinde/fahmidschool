/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Cloudflare Worker (backend)  -  version 1.6.0
 *
 * What this Worker does:
 *   GET  /health                 simple "is it alive" check
 *   POST /auth/admission-login   checks admission number + password, returns a sign-in token
 *   POST /cbt/questions          sends a pupil the exam questions WITHOUT the answers
 *   POST /cbt/submit             marks the exam on the server and saves the result
 *   POST /cbt/start              opens an exam attempt and starts the timer on the server
 *   POST /cbt/resit              a teacher lets one pupil retake one exam (grant / cancel / list / purge)
 *   POST /cbt/my-resits          tells a pupil which exams they have been allowed to retake
 *   POST /results/class-stats    class average and position for a pupil's report card
 *   POST /finance/payment        records a school fee payment safely (admin only)
 *   POST /finance/reverse        cancels a wrongly entered payment, keeping the receipt (admin only)
 *   POST /finance/sync           creates or refreshes term payment records, a few pupils at a time (admin only)
 *   POST /admin/create-user      creates a teacher or pupil sign-in account (admin only)
 *   POST /admin/delete-user      deletes a teacher or pupil, including the sign-in account (admin only)
 *
 *   /announcements/*, /push/*   announcements and phone notifications (code is in worker/announcements.js)
 *
 *   /storage/*                  Backblaze file storage: school documents and the old report-card archive
 *                                (code is in worker/storage.js)
 *
 *   POST /results/check          public result checker (code is in worker/result-check.js)
 *
 * Settings:
 *   In wrangler.jsonc (this repo):   FIREBASE_PROJECT_ID, ALLOWED_ORIGINS
 *   In the Cloudflare dashboard, as SECRETS (never put these in GitHub):
 *       FIREBASE_CLIENT_EMAIL   "client_email" from the service account JSON file
 *       FIREBASE_PRIVATE_KEY    "private_key" from the service account JSON file
 */

import { handleResultCheck, handleAdmissionLogin } from './result-check.js';
import { handleStorage, archiveHelpers } from './storage.js';
import { handleAnnouncements, runAnnouncementCron, runQueue } from './announcements.js';
import { handleEmail } from './email/index.js';
import { handlePasskey, sweepPasskeyChallenges } from './passkeys.js';

const MAX_PAYMENT = 100000000;      // N100 million, a typing mistake guard
const MAX_CHAIN = 15;               // never walk back more than 15 terms
const LATE_GRACE_SECONDS = 120;     // exam submitted this long after the timer is still "on time"
const TERM_NAMES = ['First Term', 'Second Term', 'Third Term'];

class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra || {};
  }
}

/* ───────────────────────── entry point ───────────────────────── */

// Database tools handed to worker/announcements.js
const announceDeps = () => ({ requireUser, HttpError, rateLimit, fsGet, fsQuery, fsCommit, fsFetch, docBase,
  wSet, wUpdate, wDelete, fromFields });

// One small alarm clock (a Cloudflare Durable Object). It wakes at the exact time a scheduled
// message is due, and again every few seconds while phone alerts are still waiting to be sent.
export class AnnouncementScheduler {
  constructor(state, env) { this.state = state; this.env = env; }

  async setEarliest(at) {
    const current = await this.state.storage.getAlarm();
    if (current === null || at < current) await this.state.storage.setAlarm(at);
  }

  async fetch(request) {
    const { at } = await request.json();
    await this.setEarliest(Number(at) || Date.now());
    return new Response('ok');
  }

  async alarm() {
    let next;
    try {
      next = await runQueue(this.env, announceDeps());
    } catch (e) {
      console.error('Scheduled send error:', e && e.stack ? e.stack : e);
      next = Date.now() + 60 * 1000;           // try again in a minute
    }
    if (next) await this.setEarliest(next);
  }
}

export default {
  // Cron job (see "triggers" in wrangler.jsonc): once a day at 7:00 AM Nigerian time.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(sweepPasskeyChallenges(env));
    ctx.waitUntil(runAnnouncementCron(env, announceDeps())
      .catch(e => console.error('Announcement cron error:', e && e.stack ? e.stack : e)));
  },

  async fetch(request, env, ctx) {
    // The public result checker is a normal web form that answers with a web page,
    // so it is handled before the JSON rules below.
    if (new URL(request.url).pathname.replace(/\/+$/, '') === '/results/check') {
      return handleResultCheck(request, env, { fsGet, fsQuery, fsCommit, runTransaction, wSet, wDelete, classTable,
        archive: archiveHelpers({ fsGet, fsQuery, HttpError }) });
    }

    const origin = request.headers.get('Origin') || '';
    const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    const originOk = !origin || allowed.includes(origin);
    const headers = {
      'Access-Control-Allow-Origin': allowed.includes(origin) ? origin : (allowed[0] || 'null'),
      'Vary': 'Origin',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
      'Access-Control-Max-Age': '86400',
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    };

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });

    const reply = (status, body) => new Response(JSON.stringify(body), { status, headers });

    try {
      if (!originOk) throw new HttpError(403, 'This website is not allowed to use the school server.');
      const url = new URL(request.url);
      const path = url.pathname.replace(/\/+$/, '') || '/';

      // Backblaze storage: school documents and the old-report archive (code is in worker/storage.js).
      if (path.indexOf('/storage/') === 0) {
        const corsHeaders = {};
        ['Access-Control-Allow-Origin', 'Vary', 'Access-Control-Allow-Headers', 'Access-Control-Allow-Methods', 'Access-Control-Max-Age']
          .forEach(k => { corsHeaders[k] = headers[k]; });
        return await handleStorage(request, env, {
          requireUser, HttpError, rateLimit, fsGet, fsQuery, fsCommit, fsFetch, docBase, wSet, wUpdate, wDelete,
          fromFields, corsHeaders
        }, path);
      }

      if (request.method === 'GET' && (path === '/health' || path === '/')) {
        return reply(200, { ok: true, service: 'fahmid-worker', version: '1.6.0', time: new Date().toISOString() });
      }
      if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed');

      let body = {};
      try { body = await request.json(); } catch (e) { body = {}; }
      if (!body || typeof body !== 'object') body = {};

      if (path.indexOf('/announcements/') === 0 || path.indexOf('/push/') === 0) {
        return reply(200, await handleAnnouncements(env, request, body, announceDeps(), path, ctx));
      }

      // Face ID / fingerprint sign-in for teachers and admins (code is in worker/passkeys.js).
      if (path.indexOf('/passkey/') === 0) {
        return await handlePasskey(request, path, env, body, headers, { verifyIdToken });
      }

      if (path.indexOf('/email/') === 0) {
        return reply(200, await handleEmail(env, request, body, path,
          { identityToolkit, requireUser, rateLimit, HttpError }));
      }

      switch (path) {
        case '/auth/admission-login':
          rateLimit(request, 'login', 60, 60 * 1000);
          return reply(200, await handleAdmissionLogin(env, request, body,
            { fsGet, fsQuery, fsCommit, runTransaction, wSet, wDelete, createCustomToken, HttpError }));
        case '/cbt/questions':      return reply(200, await cbtQuestions(env, request, body));
        case '/cbt/start':          return reply(200, await cbtStart(env, request, body));
        case '/cbt/submit':         return reply(200, await cbtSubmit(env, request, body));
        case '/cbt/resit':          return reply(200, await cbtResit(env, request, body));
        case '/cbt/my-resits':      return reply(200, await cbtMyResits(env, request, body));
        case '/results/class-stats': return reply(200, await resultsClassStats(env, request, body));
        case '/finance/payment':    return reply(200, await financePayment(env, request, body));
        case '/finance/reverse':    return reply(200, await financeReverse(env, request, body));
        case '/finance/verify':     return reply(200, await financeVerify(env, request, body));
        case '/finance/sync':       return reply(200, await financeSync(env, request, body));
        case '/admin/create-user':  return reply(200, await adminCreateUser(env, request, body));
        case '/admin/delete-user':  return reply(200, await adminDeleteUser(env, request, body));
        default: throw new HttpError(404, 'Not found');
      }
    } catch (err) {
      if (err instanceof HttpError) {
        return reply(err.status, Object.assign({ ok: false, error: err.message }, err.extra));
      }
      console.error('Worker error:', err && err.stack ? err.stack : err);
      return reply(500, { ok: false, error: 'Something went wrong on the server. Please try again.' });
    }
  }
};

/* ───────────────────────── small helpers ───────────────────────── */

const enc = new TextEncoder();

function b64uToBytes(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToB64u(bytes) {
  let bin = '';
  new Uint8Array(bytes).forEach(b => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function strToB64u(str) { return bytesToB64u(enc.encode(str)); }
function b64uToStr(s) { return new TextDecoder().decode(b64uToBytes(s)); }

function str(v, max) {
  return String(v === undefined || v === null ? '' : v).trim().slice(0, max || 300);
}

// Best-effort rate limit (per Worker instance). Stops casual guessing, not a determined attacker.
const hits = new Map();
function rateLimit(request, bucket, limit, windowMs) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const key = bucket + '|' + ip;
  const now = Date.now();
  const list = (hits.get(key) || []).filter(t => now - t < windowMs);
  if (list.length >= limit) throw new HttpError(429, 'Too many attempts. Please wait a minute and try again.');
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000) {
    for (const [k, v] of hits) { if (!v.length || now - v[v.length - 1] > windowMs) hits.delete(k); }
  }
}

/* ───────────────────────── Firebase: verify who is calling ───────────────────────── */

let jwksCache = null;
async function getJwks() {
  if (jwksCache && jwksCache.exp > Date.now()) return jwksCache.keys;
  const res = await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
  if (!res.ok) throw new Error('Could not load Google signing keys');
  const data = await res.json();
  jwksCache = { keys: data.keys || [], exp: Date.now() + 60 * 60 * 1000 };
  return jwksCache.keys;
}

async function verifyIdToken(env, token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new HttpError(401, 'Please sign in again.');
  let header, payload;
  try { header = JSON.parse(b64uToStr(parts[0])); payload = JSON.parse(b64uToStr(parts[1])); }
  catch (e) { throw new HttpError(401, 'Please sign in again.'); }
  if (header.alg !== 'RS256' || !header.kid) throw new HttpError(401, 'Please sign in again.');

  const keys = await getJwks();
  const jwk = keys.find(k => k.kid === header.kid);
  if (!jwk) throw new HttpError(401, 'Please sign in again.');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64uToBytes(parts[2]), enc.encode(parts[0] + '.' + parts[1]));
  if (!ok) throw new HttpError(401, 'Please sign in again.');

  const now = Math.floor(Date.now() / 1000);
  if (payload.aud !== env.FIREBASE_PROJECT_ID ||
      payload.iss !== 'https://securetoken.google.com/' + env.FIREBASE_PROJECT_ID ||
      !payload.sub || payload.exp < now || payload.iat > now + 300) {
    throw new HttpError(401, 'Your sign-in has expired. Please sign in again.');
  }
  return { uid: payload.sub, email: payload.email || '' };
}

const roleCache = new Map();
async function requireUser(env, request, roles) {
  const h = request.headers.get('Authorization') || '';
  const m = h.match(/^Bearer\s+(.+)$/i);
  if (!m) throw new HttpError(401, 'Please sign in first.');
  const claims = await verifyIdToken(env, m[1]);
  // Remember a person's role for one minute, so a busy page does not read the same record again and again.
  const cached = roleCache.get(claims.uid);
  let role = cached && cached.exp > Date.now() ? cached.role : null;
  if (!role) {
    const userDoc = await fsGet(env, 'users/' + claims.uid);
    if (userDoc && userDoc.data.blocked === true) throw new HttpError(403, 'This account has been turned off. Please contact the school.');
    role = userDoc && userDoc.data.role;
    if (role) {
      if (roleCache.size > 2000) roleCache.clear();
      roleCache.set(claims.uid, { role, exp: Date.now() + 60 * 1000 });
    }
  }
  if (!role) throw new HttpError(403, 'Your account has no role. Please contact the school.');
  if (roles && !roles.includes(role)) throw new HttpError(403, 'You are not allowed to do this.');
  return { uid: claims.uid, email: claims.email, role };
}

/* ───────────────────────── Firestore over REST ───────────────────────── */

let tokenCache = null;
async function getAccessToken(env) {
  if (tokenCache && tokenCache.exp > Date.now() + 60000) return tokenCache.token;
  const pem = String(env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n');
  const der = pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, '');
  const key = await crypto.subtle.importKey('pkcs8', b64uToBytes(der.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const now = Math.floor(Date.now() / 1000);
  const head = strToB64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = strToB64u(JSON.stringify({
    iss: env.FIREBASE_CLIENT_EMAIL,
    scope: 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now, exp: now + 3600
  }));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(head + '.' + claim));
  const assertion = head + '.' + claim + '.' + bytesToB64u(sig);
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + encodeURIComponent(assertion)
  });
  if (!res.ok) throw new Error('Could not get Google access token: ' + res.status);
  const data = await res.json();
  tokenCache = { token: data.access_token, exp: Date.now() + (data.expires_in || 3600) * 1000 };
  return tokenCache.token;
}

function toValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toValue) } };
  if (typeof v === 'object') return { mapValue: { fields: toFields(v) } };
  return { stringValue: String(v) };
}
function toFields(obj) {
  const f = {};
  Object.keys(obj).forEach(k => { if (obj[k] !== undefined) f[k] = toValue(obj[k]); });
  return f;
}
function fromValue(v) {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return new Date(v.timestampValue);
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromValue);
  if ('mapValue' in v) return fromFields(v.mapValue.fields || {});
  return null;
}
function fromFields(fields) {
  const o = {};
  Object.keys(fields || {}).forEach(k => { o[k] = fromValue(fields[k]); });
  return o;
}

const docBase = env => `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents`;
const docName = (env, path) => `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${path}`;
const encPath = path => path.split('/').map(encodeURIComponent).join('/');

async function fsFetch(env, url, init) {
  const token = await getAccessToken(env);
  const res = await fetch(url, Object.assign({}, init, {
    headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' }
  }));
  if (res.status === 404 && (!init || init.method === 'GET')) return { __notFound: true };
  if (!res.ok) {
    const text = await res.text();
    const err = new Error('Firestore ' + res.status + ': ' + text.slice(0, 300));
    err.status = res.status;
    err.aborted = res.status === 409 || /ABORTED|ALREADY_EXISTS|FAILED_PRECONDITION/.test(text);
    err.alreadyExists = /ALREADY_EXISTS|already exists/i.test(text);
    throw err;
  }
  return res.json();
}

async function fsGet(env, path, txn) {
  const url = docBase(env) + '/' + encPath(path) + (txn ? '?transaction=' + encodeURIComponent(txn) : '');
  const r = await fsFetch(env, url, { method: 'GET' });
  if (r.__notFound) return null;
  return { id: path.split('/').pop(), data: fromFields(r.fields || {}), updateTime: r.updateTime };
}

async function fsQuery(env, collection, filters, limit, select, txn) {
  const fieldFilters = filters.map(([field, value]) => ({
    fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: toValue(value) }
  }));
  const where = fieldFilters.length === 1 ? fieldFilters[0]
    : { compositeFilter: { op: 'AND', filters: fieldFilters } };
  const structuredQuery = { from: [{ collectionId: collection }], where };
  if (limit) structuredQuery.limit = limit;
  if (select) structuredQuery.select = { fields: select.map(f => ({ fieldPath: f })) };
  const reqBody = { structuredQuery };
  if (txn) reqBody.transaction = txn;   // read inside a transaction, so the answer cannot change under us
  const r = await fsFetch(env, docBase(env) + ':runQuery', { method: 'POST', body: JSON.stringify(reqBody) });
  return (Array.isArray(r) ? r : []).filter(x => x.document).map(x => ({
    id: x.document.name.split('/').pop(),
    updateTime: x.document.updateTime,
    data: fromFields(x.document.fields || {})
  }));
}

function wSet(env, path, data, opts) {
  opts = opts || {};
  const w = { update: { name: docName(env, path), fields: toFields(data) } };
  if (opts.merge) w.updateMask = { fieldPaths: Object.keys(data).filter(k => data[k] !== undefined) };
  if (opts.mustNotExist) w.currentDocument = { exists: false };
  return w;
}
function wUpdate(env, path, data, updateTime) {
  return {
    update: { name: docName(env, path), fields: toFields(data) },
    updateMask: { fieldPaths: Object.keys(data).filter(k => data[k] !== undefined) },
    // With updateTime, the write only goes through if nobody changed the record since we read it.
    currentDocument: updateTime ? { updateTime } : { exists: true }
  };
}
const wDelete = (env, path) => ({ delete: docName(env, path) });

async function fsCommit(env, writes, txn) {
  const body = { writes };
  if (txn) body.transaction = txn;
  return fsFetch(env, docBase(env) + ':commit', { method: 'POST', body: JSON.stringify(body) });
}

// Runs "fn" as a Firestore transaction. If another person changed the same records
// at the same moment, Firestore says "aborted" and we simply try again.
async function runTransaction(env, fn) {
  let lastErr;
  for (let attempt = 0; attempt < 5; attempt++) {
    const begin = await fsFetch(env, docBase(env) + ':beginTransaction', {
      method: 'POST', body: JSON.stringify({ options: { readWrite: {} } })
    });
    const txn = begin.transaction;
    try {
      const result = await fn(txn);
      await fsCommit(env, result.writes, txn);
      return result.value;
    } catch (e) {
      // Let go of the records this attempt was holding. Without this, a refused payment keeps them
      // locked (the day's receipt counter included) until Firestore gives up on the transaction.
      try {
        await fsFetch(env, docBase(env) + ':rollback', { method: 'POST', body: JSON.stringify({ transaction: txn }) });
      } catch (ignored) { /* already closed; Firestore also expires it by itself */ }
      if (e && e.aborted && !e.alreadyExists) { lastErr = e; continue; }
      throw e;
    }
  }
  throw lastErr || new Error('Transaction failed');
}

/* ───────────────────────── sign-in helpers ───────────────────────── */

// A short-lived Firebase "custom token": signs one specific user in, and only this server can make it.
async function createCustomToken(env, uid) {
  const pem = String(env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n');
  const b64 = pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, '');
  const key = await crypto.subtle.importKey('pkcs8', b64uToBytes(b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const now = Math.floor(Date.now() / 1000);
  const head = strToB64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = strToB64u(JSON.stringify({
    iss: env.FIREBASE_CLIENT_EMAIL,
    sub: env.FIREBASE_CLIENT_EMAIL,
    aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
    iat: now, exp: now + 300, uid
  }));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(head + '.' + claim));
  return head + '.' + claim + '.' + bytesToB64u(sig);
}

/* ───────────────────────── CBT (exams) ───────────────────────── */

function toDate(v) { return v instanceof Date ? v : null; }

async function loadTestForPupil(env, user, testId) {
  if (!testId) throw new HttpError(400, 'No test specified.');
  const testDoc = await fsGet(env, 'cbt_tests/' + testId);
  if (!testDoc) throw new HttpError(404, 'Test not found.');
  const test = testDoc.data;
  if (!test.published) throw new HttpError(403, 'This test is not yet available.');

  const open = toDate(test.scheduledDate);
  if (open && new Date() < open) throw new HttpError(403, 'This test has not started yet.');

  const pupilDoc = await fsGet(env, 'pupils/' + user.uid);
  if (!pupilDoc) throw new HttpError(403, 'Pupil record not found.');
  const pupilClassId = pupilDoc.data.class && pupilDoc.data.class.id;
  if (test.classId && pupilClassId && test.classId !== pupilClassId) {
    throw new HttpError(403, 'This test is for a different class.');
  }
  return { test, testId: testDoc.id, pupil: pupilDoc.data };
}

async function loadQuestions(env, testId) {
  const rows = await fsQuery(env, 'cbt_questions', [['testId', testId]]);
  return rows
    .map(r => Object.assign({ id: r.id }, r.data))
    .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
}

// Removes every answer and marking guide from a question before a pupil sees it.
function stripQuestion(q) {
  const s = Object.assign({}, q);
  delete s.correctAnswer;
  delete s.modelAnswer;
  delete s.acceptedAnswers;
  delete s.explanation;
  if (Array.isArray(s.gapAnswers)) s.gapAnswers = s.gapAnswers.map(() => ({ answers: [] }));
  if (Array.isArray(s.parts)) s.parts = s.parts.map(p => { const c = Object.assign({}, p); delete c.accepted; return c; });
  return s;
}

/* ── Resits ──
 * A resit is a teacher's permission for ONE pupil to take ONE test again.
 * The permission lives in its own collection (cbt_resits) that only this server writes,
 * so a pupil can never give themselves a second go.
 *   status 'open'       the teacher allowed it and the pupil has not started yet
 *   status 'started'    the pupil is busy with the resit
 *   status 'used'       the resit was handed in
 *   status 'cancelled'  the teacher took the permission back before it was used
 * Every attempt gets its own record. The first one is testId_pupilId and resit number 2
 * onwards are testId_pupilId_r2 and so on, so an old browser tab can never overwrite a new attempt.
 * Attempt statuses: in_progress, completed, reset (cut off by the teacher), superseded (replaced by a resit).
 */
const pairId = (testId, pupilId) => testId + '_' + pupilId;
const attemptIdFor = (testId, pupilId, n) => pairId(testId, pupilId) + (n > 0 ? '_r' + n : '');
const resitIsActive = g => !!g && (g.data.status === 'open' || g.data.status === 'started');
const resitCountOf = g => (g ? Number(g.data.resitCount) || 0 : 0);

async function cbtQuestions(env, request, body) {
  const user = await requireUser(env, request, ['pupil']);
  const { test, testId } = await loadTestForPupil(env, user, str(body.testId, 100));

  // Already handed in? Say so, so the page can show "already done" (no answers sent).
  // A pupil whose teacher allowed a resit counts as "not yet handed in".
  const [done, grant] = await Promise.all([
    fsQuery(env, 'cbt_results', [['testId', testId], ['pupilId', user.uid]], 1),
    fsGet(env, 'cbt_resits/' + pairId(testId, user.uid))
  ]);
  const resitActive = resitIsActive(grant);
  const questions = await loadQuestions(env, testId);
  if (!questions.length) throw new HttpError(404, 'This test has no questions yet.');
  // The questions themselves are only sent once the server's timer is running.
  const running = await fsQuery(env, 'cbt_attempts', [['testId', testId], ['pupilId', user.uid], ['status', 'in_progress']], 1);
  const theory = questions.filter(q => q.type === 'theory').length;
  return {
    ok: true, alreadySubmitted: done.length > 0 && !resitActive,
    resitGranted: resitActive, resitCount: resitCountOf(grant),
    timerMinutes: test.timerMinutes || 0,
    questionCount: questions.length, sectionCounts: { A: questions.length - theory, B: theory },
    questions: running.length ? questions.map(stripQuestion) : []
  };
}

function normAns(s) {
  return String(s == null ? '' : s).toLowerCase()
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ').trim().replace(/[.,;:!?]+$/, '').trim();
}
function matchesAccepted(value, accepted) {
  const v = normAns(value);
  if (!v) return false;
  return (accepted || []).some(a => normAns(a) === v);
}
function hasAnswer(v) {
  if (v === undefined || v === null) return false;
  if (typeof v === 'object') return Object.keys(v).length > 0;
  return String(v).trim() !== '';
}

function gradeTheory(q, a) {
  const items = [];
  const marks = Number(q.marks) || 1;
  if (q.theoryType === 'essay') {
    items.push({ label: '', answer: typeof a === 'string' ? a : '', accepted: [], max: marks, auto: false, pending: true, earned: 0 });
  } else if (q.theoryType === 'gap') {
    const per = Number(q.gapMarks) || 1;
    (q.gapAnswers || []).forEach((g, i) => {
      const ans = a && typeof a === 'object' ? (a[i] || '') : '';
      const accepted = (g && g.answers) || [];
      items.push({ label: 'Gap ' + (i + 1), answer: ans, accepted, max: per, auto: true, pending: false,
                   earned: matchesAccepted(ans, accepted) ? per : 0 });
    });
  } else if (q.theoryType === 'parts') {
    (q.parts || []).forEach((pt, i) => {
      const ans = a && typeof a === 'object' ? (a[i] || '') : '';
      const accepted = (pt.accepted || []).filter(x => String(x).trim());
      const pm = Number(pt.marks) || 1;
      const auto = accepted.length > 0;
      items.push({ label: '(' + String.fromCharCode(97 + i) + ') ' + (pt.prompt || ''), answer: ans, accepted, max: pm, auto, pending: !auto,
                   earned: auto && matchesAccepted(ans, accepted) ? pm : 0 });
    });
  } else { // short answer (also the default)
    const accepted = (q.acceptedAnswers || []).filter(x => String(x).trim());
    const ans = typeof a === 'string' ? a : '';
    const auto = accepted.length > 0;
    items.push({ label: '', answer: ans, accepted, max: marks, auto, pending: !auto,
                 earned: auto && matchesAccepted(ans, accepted) ? marks : 0 });
  }
  const max = items.reduce((t, it) => t + it.max, 0);
  const earned = items.reduce((t, it) => t + (it.pending ? 0 : it.earned), 0);
  const pending = items.some(it => it.pending);
  return { items, max, earned, pending };
}

function gradeFromPct(pct) {
  if (pct >= 75) return 'A1';
  if (pct >= 70) return 'B2';
  if (pct >= 65) return 'B3';
  if (pct >= 60) return 'C4';
  if (pct >= 55) return 'C5';
  if (pct >= 50) return 'C6';
  if (pct >= 45) return 'D7';
  if (pct >= 40) return 'D8';
  return 'F9';
}

async function cbtStart(env, request, body) {
  const user = await requireUser(env, request, ['pupil']);
  rateLimit(request, 'cbt-start', 30, 60 * 1000);
  const { test, testId } = await loadTestForPupil(env, user, str(body.testId, 100));

  const grant = await fsGet(env, 'cbt_resits/' + pairId(testId, user.uid));
  const resitActive = resitIsActive(grant);

  const done = await fsQuery(env, 'cbt_results', [['testId', testId], ['pupilId', user.uid]], 1);
  if (done.length && !resitActive) throw new HttpError(409, 'You have already submitted this test.');

  const reply = (att, resumed) => {
    const started = toDate(att.data.startedAt) || new Date();
    return {
      ok: true, attemptId: att.id, resumed,
      elapsedSeconds: Math.max(0, Math.round((Date.now() - started.getTime()) / 1000)),
      timerMinutes: Number(test.timerMinutes) || 0
    };
  };

  const find = async () => (await fsQuery(env, 'cbt_attempts', [['testId', testId], ['pupilId', user.uid], ['status', 'in_progress']], 1))[0];
  const existing = await find();
  if (existing) return reply(existing, true);

  const now = new Date();
  const closes = toDate(test.expiryDate);
  if (!resitActive && closes && now > closes) throw new HttpError(403, 'This test has expired and is no longer available.');

  // Starting a resit: create the new attempt record and mark the permission as started in ONE
  // write. If two taps arrive together, only one wins and the other simply resumes it.
  if (resitActive) {
    const n = resitCountOf(grant);
    const rid = attemptIdFor(testId, user.uid, n);
    const rdata = { testId, pupilId: user.uid, status: 'in_progress', startedAt: now, tabSwitchCount: 0, answers: {}, byId: {}, flaggedIndexes: [], currentQ: 0, resitNo: n };
    try {
      await fsCommit(env, [
        wSet(env, 'cbt_attempts/' + rid, rdata, { mustNotExist: true }),
        wUpdate(env, 'cbt_resits/' + pairId(testId, user.uid), { status: 'started', startedAt: now }, grant.updateTime)
      ]);
    } catch (e) {
      if (!e.aborted && !e.alreadyExists) throw e;
      const again = await find();
      if (again) return reply(again, true);
      throw new HttpError(409, 'Your retake could not be started. Please try again.');
    }
    return reply({ id: rid, data: rdata }, false);
  }

  const id = testId + '_' + user.uid;   // one attempt per pupil per test, so the timer cannot be restarted
  const data = { testId, pupilId: user.uid, status: 'in_progress', startedAt: now, tabSwitchCount: 0, answers: {}, byId: {}, flaggedIndexes: [], currentQ: 0 };
  try {
    await fsCommit(env, [wSet(env, 'cbt_attempts/' + id, data, { mustNotExist: true })]);
  } catch (e) {
    if (!e.alreadyExists) throw e;
    const again = await find();
    if (again) return reply(again, true);
    throw new HttpError(409, 'You have already taken this test.');
  }
  return reply({ id, data }, false);
}

async function cbtSubmit(env, request, body) {
  const user = await requireUser(env, request, ['pupil']);
  const { test, testId } = await loadTestForPupil(env, user, str(body.testId, 100));

  const sent = body.answers && typeof body.answers === 'object' ? body.answers : {};
  const flaggedIds = Array.isArray(body.flaggedIds) ? body.flaggedIds.map(x => str(x, 100)) : [];
  const tabSwitches = Math.max(0, Math.min(1000, parseInt(body.tabSwitchCount, 10) || 0));

  const grant = await fsGet(env, 'cbt_resits/' + pairId(testId, user.uid));
  // The teacher reset this test while the pupil was still busy. Old browser tabs must not hand in.
  if (grant && grant.data.status === 'open') {
    throw new HttpError(409, 'Your teacher has allowed you to retake this test. Please open it again from your portal and start the new attempt.');
  }
  if (grant && body.resitCount !== undefined && (Number(body.resitCount) || 0) !== resitCountOf(grant)) {
    throw new HttpError(409, 'This test was reset by your teacher after this page was opened. Please open it again from your portal.');
  }
  const resitStarted = !!grant && grant.data.status === 'started';

  const already = await fsQuery(env, 'cbt_results', [['testId', testId], ['pupilId', user.uid]], 1);
  if (already.length && !resitStarted) throw new HttpError(409, 'You have already submitted this test.');

  const questions = await loadQuestions(env, testId);
  if (!questions.length) throw new HttpError(404, 'This test has no questions.');

  const now = new Date();

  // Time check uses the start time the server stamped on the attempt, not the pupil's clock.
  let attempt = null;
  const inProgress = await fsQuery(env, 'cbt_attempts', [['testId', testId], ['pupilId', user.uid], ['status', 'in_progress']], 1);
  if (inProgress.length) attempt = inProgress[0];
  // The timer is the server's. No started attempt means no timer, so we do not mark it.
  if (!attempt) throw new HttpError(409, 'This test was not started properly. Please go back and start it again.');
  const startedAt = attempt ? toDate(attempt.data.startedAt) : null;
  const timeTakenSec = startedAt ? Math.max(0, Math.round((now - startedAt) / 1000)) : null;
  const limitSec = (Number(test.timerMinutes) || 0) * 60;
  const late = !!(limitSec && timeTakenSec !== null && timeTakenSec > limitSec + LATE_GRACE_SECONDS);

  // After time is up, only what reached the server before the deadline is marked. The database rules
  // stop pupils saving answers late. Attempts started before this change have no saved copy.
  const saved = attempt.data.byId;
  const marked = late && saved && typeof saved === 'object' ? saved : sent;

  let correct = 0, wrong = 0, skipped = 0, earnedMarks = 0, totalMarks = 0, pendingMarks = 0;
  const review = [];

  questions.forEach(q => {
    const a = marked[q.id];
    const answered = hasAnswer(a);
    if (!answered) skipped++;
    const flagged = flaggedIds.includes(q.id);

    if (q.type === 'theory') {
      const g = gradeTheory(q, a);
      totalMarks += g.max;
      earnedMarks += g.earned;
      g.items.forEach(it => { if (it.pending) pendingMarks += it.max; });
      const full = !g.pending && g.earned === g.max;
      if (full) correct++; else if (answered && !g.pending) wrong++;
      review.push({
        qid: q.id, type: 'theory', theoryType: q.theoryType || 'short',
        questionText: q.questionText || '', passageId: q.passageId || null,
        marks: g.max, earned: g.earned, pending: g.pending, items: g.items,
        modelAnswer: q.modelAnswer || null,
        gapTemplate: q.theoryType === 'gap' ? (q.gapTemplate || null) : null,
        isCorrect: g.pending ? null : full,
        pupilAnswer: answered ? 'answered' : null, flagged
      });
      return;
    }

    const pupilAnswer = ['A', 'B', 'C', 'D'].includes(a) ? a : null;
    const isCorrect = !!pupilAnswer && pupilAnswer === q.correctAnswer;
    totalMarks += 1;
    if (isCorrect) { correct++; earnedMarks += 1; } else if (pupilAnswer) wrong++;
    review.push({
      qid: q.id, type: 'mcq', marks: 1, earned: isCorrect ? 1 : 0,
      passageId: q.passageId || null, questionText: q.questionText || '',
      optionA: q.optionA ?? null, optionB: q.optionB ?? null, optionC: q.optionC ?? null, optionD: q.optionD ?? null,
      correctAnswer: q.correctAnswer ?? null, pupilAnswer, isCorrect, flagged
    });
  });

  const pct = totalMarks ? Math.round((earnedMarks / totalMarks) * 100) : 0;
  const grade = gradeFromPct(pct);

  // The count saved during the exam can only go up, so a lower number sent at the end is ignored.
  const switches = Math.max(tabSwitches, Number(attempt.data.tabSwitchCount) || 0);

  // One result per pupil per test. A retake replaces the pupil's EXISTING result record, wherever it
  // lives: exams handed in before retakes existed were saved under random ids, not testId_pupilId.
  const resultId = (resitStarted && grant.data.resultDocId) ? String(grant.data.resultDocId) : testId + '_' + user.uid;
  const reviewId = (resitStarted && grant.data.reviewDocId) ? String(grant.data.reviewDocId) : resultId;
  const resultFields = {
    testId, testTitle: test.title || '', subject: test.subject || '', term: test.term || '',
    session: test.session || '', className: test.className || '', pupilId: user.uid,
    score: earnedMarks, total: totalMarks, percentage: pct, grade,
    pendingReview: pendingMarks > 0, pendingMarks,
    hasTheory: questions.some(q => q.type === 'theory'),
    timeTakenSec, late, tabSwitches: switches, flaggedCount: review.filter(r => r.flagged).length,
    submittedAt: now, gradedBy: 'server'
  };
  // A resit replaces the earlier result, and keeps a short trail of what came before it.
  if (resitStarted) {
    resultFields.resitNo = resitCountOf(grant);
    resultFields.previousAttempts = Array.isArray(grant.data.previous) ? grant.data.previous : [];
  }
  const writeRule = resitStarted ? undefined : { mustNotExist: true };
  // Lets the teacher's review rebuild Section A / Section B in the order the pupil saw
  if (body.sectioned === true) resultFields.sectioned = true;
  const writes = [
    wSet(env, 'cbt_results/' + resultId, resultFields, writeRule),
    wSet(env, 'cbt_reviews/' + reviewId, {
      testId, resultId, pupilId: user.uid, answers: review, createdAt: now
    }, writeRule)
  ];
  // Old duplicate results for this pupil and test are removed (they were archived when the retake was allowed).
  if (resitStarted && Array.isArray(grant.data.extraResultIds)) {
    for (const xid of grant.data.extraResultIds) {
      if (!xid || xid === resultId) continue;
      writes.push(wDelete(env, 'cbt_results/' + xid));
      const xr = await fsQuery(env, 'cbt_reviews', [['resultId', xid]]);
      xr.forEach(r => { if (r.id !== reviewId) writes.push(wDelete(env, 'cbt_reviews/' + r.id)); });
      if (!xr.length) writes.push(wDelete(env, 'cbt_reviews/' + xid));   // deleting a missing record is harmless
    }
  }
  const attemptFields = { status: 'completed', score: earnedMarks, total: totalMarks, percentage: pct, completedAt: now, tabSwitchCount: switches };
  writes.push(wUpdate(env, 'cbt_attempts/' + attempt.id, attemptFields));
  // The permission is marked used in the same write, and only if nobody changed it meanwhile.
  if (resitStarted) {
    writes.push(wUpdate(env, 'cbt_resits/' + pairId(testId, user.uid), { status: 'used', usedAt: now, resultId }, grant.updateTime));
  }

  try {
    await fsCommit(env, writes);
  } catch (e) {
    if (e.alreadyExists || (resitStarted && e.aborted)) throw new HttpError(409, 'You have already submitted this test.');
    throw e;
  }

  return {
    ok: true, resultId, correct, wrong, skipped, total: totalMarks, earnedMarks,
    pct, grade, pendingMarks, late, review
  };
}

/* ───────────────────────── CBT resits (teacher side) ───────────────────────── */

// Drops trailing "unfinished" notes. If the entry before them is a handed-in result, cancelling can go back to it.
function cancelTrail(previous) {
  const p = Array.isArray(previous) ? previous.slice() : [];
  while (p.length && p[p.length - 1].kind === 'unfinished') p.pop();
  return (p.length && p[p.length - 1].kind === 'submitted') ? p : null;
}

// Short notes kept on the permission, so the teacher can see what the pupil did before the retake.
function summariseResult(r) {
  return {
    kind: 'submitted',
    score: Number(r.score) || 0, total: Number(r.total) || 0,
    percentage: Number(r.percentage) || 0, grade: r.grade || '',
    submittedAt: toDate(r.submittedAt),
    timeTakenSec: r.timeTakenSec == null ? null : (Number(r.timeTakenSec) || 0),
    tabSwitches: Number(r.tabSwitches) || 0, late: !!r.late, pendingReview: !!r.pendingReview,
    resitNo: Number(r.resitNo) || 0
  };
}
function summariseUnfinished(a) {
  return {
    kind: 'unfinished', startedAt: toDate(a.startedAt),
    answered: a.answers && typeof a.answers === 'object' ? Object.keys(a.answers).length : 0,
    tabSwitches: Number(a.tabSwitchCount) || 0
  };
}

async function cbtResit(env, request, body) {
  const user = await requireUser(env, request, ['teacher', 'admin']);
  rateLimit(request, 'cbt-resit', 120, 60 * 1000);
  const testId = str(body.testId, 100);
  const action = str(body.action, 20);
  if (!testId) throw new HttpError(400, 'No test specified.');

  const testDoc = await fsGet(env, 'cbt_tests/' + testId);
  if (!testDoc) throw new HttpError(404, 'Test not found.');
  const test = testDoc.data;
  if (user.role === 'teacher' && test.teacherId !== user.uid) {
    throw new HttpError(403, 'You can only manage retakes for your own tests.');
  }

  if (action === 'list') {
    const rows = await fsQuery(env, 'cbt_resits', [['testId', testId]]);
    return {
      ok: true,
      resits: rows.map(r => {
        return {
          pupilId: r.data.pupilId, status: r.data.status, resitCount: Number(r.data.resitCount) || 0,
          grantedAt: r.data.grantedAt || null, startedAt: r.data.startedAt || null, usedAt: r.data.usedAt || null,
          reason: r.data.reason || '',
          canCancel: r.data.status === 'open' && !!cancelTrail(r.data.previous)
        };
      })
    };
  }

  // Called when a teacher deletes a whole test, so no stray permissions are left behind.
  if (action === 'purge') {
    const grants = await fsQuery(env, 'cbt_resits', [['testId', testId]]);
    const archive = await fsQuery(env, 'cbt_resit_archive', [['testId', testId]]);
    const dels = grants.map(r => wDelete(env, 'cbt_resits/' + r.id))
      .concat(archive.map(r => wDelete(env, 'cbt_resit_archive/' + r.id)));
    for (let i = 0; i < dels.length; i += 400) await fsCommit(env, dels.slice(i, i + 400));
    return { ok: true, removed: dels.length };
  }

  const pupilId = str(body.pupilId, 100);
  if (!pupilId) throw new HttpError(400, 'No pupil specified.');
  const pupilDoc = await fsGet(env, 'pupils/' + pupilId);
  if (!pupilDoc) throw new HttpError(404, 'Pupil not found.');
  const pupilClassId = pupilDoc.data.class && pupilDoc.data.class.id;
  if (test.classId && pupilClassId && test.classId !== pupilClassId) {
    throw new HttpError(403, 'This pupil is not in the class this test was set for.');
  }

  if (action === 'grant') return grantResit(env, user, test, testId, pupilId, str(body.reason, 200));
  if (action === 'cancel') return cancelResit(env, user, testId, pupilId);
  throw new HttpError(400, 'Unknown action.');
}

// Newest first, by a date field. Records without a usable date go last.
const newestFirst = field => (x, y) => {
  const dx = toDate(x.data[field]), dy = toDate(y.data[field]);
  return (dy ? dy.getTime() : 0) - (dx ? dx.getTime() : 0);
};

// The review (question-by-question answers) that belongs to one result record.
async function findReviewFor(env, txn, testId, pupilId, resultId, allowLooseMatch) {
  let review = await fsGet(env, 'cbt_reviews/' + resultId, txn);
  if (!review) review = (await fsQuery(env, 'cbt_reviews', [['resultId', resultId]], 1, null, txn))[0] || null;
  if (!review && allowLooseMatch) review = (await fsQuery(env, 'cbt_reviews', [['testId', testId], ['pupilId', pupilId]], 1, null, txn))[0] || null;
  return review;
}

// Finds a pupil's record for one test, whichever way it was saved: under the fixed id
// (testId_pupilId, used now) or under a random id (exams handed in before retakes existed).
async function findPupilDocs(env, txn, testId, pupilId) {
  const gid = pairId(testId, pupilId);
  const [directResult, resultRows, attemptRows] = await Promise.all([
    fsGet(env, 'cbt_results/' + gid, txn),
    fsQuery(env, 'cbt_results', [['testId', testId], ['pupilId', pupilId]], null, null, txn),
    fsQuery(env, 'cbt_attempts', [['testId', testId], ['pupilId', pupilId]], null, null, txn)
  ]);
  const results = resultRows.slice();
  if (directResult && !results.some(r => r.id === directResult.id)) results.push(directResult);
  results.sort(newestFirst('submittedAt'));
  const result = results[0] || null;
  const extras = results.slice(1);   // duplicates from the old days: the newest one counts, the rest are tidied away

  const review = result ? await findReviewFor(env, txn, testId, pupilId, result.id, true) : null;
  return { result, review, extras, attempts: attemptRows };
}

async function grantResit(env, user, test, testId, pupilId, reason) {
  if (!test.published) throw new HttpError(409, 'Publish this test first, so the pupil can open it for the retake.');
  const gid = pairId(testId, pupilId);

  return runTransaction(env, async txn => {
    const grant = await fsGet(env, 'cbt_resits/' + gid, txn);

    // Already waiting for the pupil: pressing the button twice changes nothing.
    if (grant && grant.data.status === 'open') {
      return { writes: [], value: { ok: true, already: true, status: 'open', resitCount: resitCountOf(grant) } };
    }

    const { result, review, extras, attempts } = await findPupilDocs(env, txn, testId, pupilId);
    const inProgress = attempts.filter(a => a.data.status === 'in_progress').sort(newestFirst('startedAt'));
    const completed = attempts.filter(a => a.data.status === 'completed').sort(newestFirst('completedAt'));

    // Nothing at all on record: the pupil really has not started, so there is nothing to reset.
    if (!result && !inProgress.length && !completed.length) {
      throw new HttpError(409, 'This pupil has not started the test yet, so there is nothing to reset. They can simply open it.');
    }

    const now = new Date();
    const retakeRunning = !!grant && grant.data.status === 'started';
    const previous = grant && Array.isArray(grant.data.previous) ? grant.data.previous.slice() : [];
    const writes = [];

    // A handed-in result that is not yet in the trail (not the old one of a retake that is still running).
    if (!retakeRunning && (result || completed.length)) {
      if (result) {
        previous.push(summariseResult(result.data));
        writes.push(wSet(env, 'cbt_resit_archive/' + gid + '_' + previous.length, {
          testId, pupilId, resultId: result.id, archivedAt: now, archivedBy: user.uid,
          result: result.data, answers: review && Array.isArray(review.data.answers) ? review.data.answers : []
        }));
      } else {
        // The score record is missing but the attempt was completed: keep what the attempt says.
        const c = completed[0].data;
        previous.push(summariseResult({
          score: c.score, total: c.total, percentage: c.percentage, grade: '',
          submittedAt: c.completedAt, tabSwitches: c.tabSwitchCount
        }));
      }
    }

    // Duplicate old results: file a full copy of each now. They are removed when the retake is handed in.
    for (const x of extras) {
      const xr = await findReviewFor(env, txn, testId, pupilId, x.id, false);
      writes.push(wSet(env, 'cbt_resit_archive/' + gid + '_dup_' + x.id, {
        testId, pupilId, resultId: x.id, archivedAt: now, archivedBy: user.uid,
        result: x.data, answers: xr && Array.isArray(xr.data.answers) ? xr.data.answers : []
      }));
    }

    // Any attempt still open is cut off, so an old browser tab cannot hand it in later.
    if (inProgress.length) {
      previous.push(summariseUnfinished(inProgress[0].data));
      inProgress.forEach(a => writes.push(wUpdate(env, 'cbt_attempts/' + a.id,
        { status: 'reset', resetAt: now, resetBy: user.uid })));
    }

    // Handed-in attempts are marked as replaced. Cancelling the retake puts them back.
    const supersededIds = retakeRunning && Array.isArray(grant.data.supersededAttemptIds) ? grant.data.supersededAttemptIds.slice() : [];
    completed.forEach(a => {
      writes.push(wUpdate(env, 'cbt_attempts/' + a.id, { status: 'superseded', supersededAt: now }));
      if (!supersededIds.includes(a.id)) supersededIds.push(a.id);
    });

    const count = resitCountOf(grant) + 1;
    writes.push(wSet(env, 'cbt_resits/' + gid, {
      testId, pupilId, classId: test.classId || '', status: 'open', resitCount: count,
      grantedBy: user.uid, grantedAt: now, reason: reason || '', previous,
      supersededAttemptIds: supersededIds,
      resultDocId: result ? result.id : null,
      reviewDocId: review ? review.id : null,
      extraResultIds: extras.map(x => x.id),
      startedAt: null, usedAt: null
    }));
    return { writes, value: { ok: true, status: 'open', resitCount: count } };
  });
}

async function cancelResit(env, user, testId, pupilId) {
  const gid = pairId(testId, pupilId);

  return runTransaction(env, async txn => {
    const grant = await fsGet(env, 'cbt_resits/' + gid, txn);
    if (!grant || grant.data.status !== 'open') {
      throw new HttpError(409, grant && grant.data.status === 'started'
        ? 'The pupil has already started the retake, so it cannot be cancelled now.'
        : 'There is no waiting retake to cancel for this pupil.');
    }
    const result = await fsGet(env, 'cbt_results/' + (grant.data.resultDocId || gid), txn);
    const previous = cancelTrail(grant.data.previous);
    if (!result || !previous) {
      throw new HttpError(409, 'There is no earlier result to go back to, so this cannot be cancelled. The pupil can simply start the test.');
    }
    previous.pop();

    const now = new Date();
    const writes = [];
    const oldIds = Array.isArray(grant.data.supersededAttemptIds) ? grant.data.supersededAttemptIds.slice() : [];
    if (grant.data.supersededAttemptId) oldIds.push(grant.data.supersededAttemptId);   // grants made by the earlier version
    for (const oldId of new Set(oldIds)) {
      const old = await fsGet(env, 'cbt_attempts/' + oldId, txn);
      if (old && old.data.status === 'superseded') {
        writes.push(wUpdate(env, 'cbt_attempts/' + oldId, { status: 'completed' }, old.updateTime));
      }
    }
    writes.push(wUpdate(env, 'cbt_resits/' + gid, { status: 'cancelled', cancelledAt: now, cancelledBy: user.uid, previous }, grant.updateTime));
    return { writes, value: { ok: true, status: 'cancelled' } };
  });
}

// Which tests may this pupil retake right now? (Used by the pupil portal to show the Retake button.)
async function cbtMyResits(env, request) {
  const user = await requireUser(env, request, ['pupil']);
  const rows = await fsQuery(env, 'cbt_resits', [['pupilId', user.uid]]);
  return { ok: true, testIds: rows.filter(r => resitIsActive({ data: r.data })).map(r => r.data.testId) };
}

/* ───────────────────────── Fees and payments ───────────────────────── */

const termNumber = t => ({ 'First Term': 1, 'Second Term': 2, 'Third Term': 3 }[t] || 1);
function sessionStartYear(s) { const m = String(s || '').match(/(\d{4})\s*\/\s*(\d{4})/); return m ? parseInt(m[1], 10) : 0; }
const periodIndex = (session, term) => sessionStartYear(session) * 3 + termNumber(term);
const paymentDocId = (pupilId, session, term) => `${pupilId}_${String(session).replace(/\//g, '-')}_${term}`;
function previousSession(s) {
  const m = String(s || '').match(/(\d{4})\s*\/\s*(\d{4})/);
  return m ? `${parseInt(m[1], 10) - 1}/${parseInt(m[2], 10) - 1}` : null;
}
function computeStatus(totalDue, totalPaid, arrears) {
  const raw = totalDue - totalPaid;
  if (raw < 0) return 'overpaid';
  if (raw === 0) return 'paid';
  if (totalPaid > 0) return 'partial';
  return arrears > 0 ? 'owing_with_arrears' : 'owing';
}

// Money carried from one term to the next is ONE signed number: above zero is a debt (arrears),
// below zero is a credit (the pupil paid more than the term finally cost). Same as js/finance.js.
const naira = v => Math.max(0, Math.round(Number(v) || 0));
function position(amountDue, carry, totalPaid) {
  const arrears = Math.max(0, carry), creditIn = Math.max(0, -carry);
  const totalDue = Math.max(0, amountDue + carry);
  return {
    amountDue, arrears, creditIn, totalDue, totalPaid,
    balance: Math.max(0, totalDue - totalPaid), credit: Math.max(0, totalPaid - amountDue - carry)
  };
}

// Same rule as finance.awayAt in js/finance.js: the terms between leaving and coming back are never billed.
function awayAt(p, session, term) {
  const at = periodIndex(session, term);
  return ((p && p.awayPeriods) || []).find(a => a &&
    at >= periodIndex(a.fromSession, a.fromTerm) && at <= periodIndex(a.toSession, a.toTerm)) || null;
}

function isEnrolled(p, session, term) {
  if (!p || awayAt(p, session, term)) return false;
  const n = termNumber(term), idx = periodIndex(session, term);
  const admTerm = p.admissionTerm || 'First Term';
  if (p.admissionSession && sessionStartYear(p.admissionSession)) {
    if (idx < periodIndex(p.admissionSession, admTerm)) return false;
  } else if (n < termNumber(admTerm)) return false;
  const exitTerm = p.exitTerm || 'Third Term';
  if (p.exitSession && sessionStartYear(p.exitSession)) {
    if (idx > periodIndex(p.exitSession, exitTerm)) return false;
  } else if (n > termNumber(exitTerm)) return false;
  return true;
}

// Same rules as finance.inForce and finance.adjustmentFor in js/finance.js: a change to a class fee or a
// pupil's adjustment applies from the term it was made in, never to earlier terms.
const fromIndex = e => sessionStartYear(e.session) ? periodIndex(e.session, e.term) : 0;
function inForce(history, session, term) {
  if (!Array.isArray(history) || !history.length || !sessionStartYear(session)) return null;
  const at = periodIndex(session, term);
  return history.filter(e => fromIndex(e) <= at).sort((a, b) => fromIndex(a) - fromIndex(b)).pop() || null;
}
function adjustmentFor(p, session, term) {
  const e = inForce(p.feeAdjustmentHistory, session, term);
  return {
    percent: Number(e ? e.percent : p.feeAdjustmentPercent) || 0,
    amount: Number(e ? e.amount : p.feeAdjustmentAmount) || 0
  };
}

function adjustedFee(p, baseFee, term, session) {
  const base = Math.max(0, Math.round(Number(baseFee) || 0));
  if (!isEnrolled(p, session, term)) return 0;
  const { percent, amount: fixed } = adjustmentFor(p, session, term);
  const afterPercent = Math.round(base + base * (percent / 100));
  return Math.max(0, Math.round(afterPercent + fixed));
}

// Same rule as finance.feeForTerm in js/finance.js: per-term fees, or one old flat total.
function feeForTerm(feeData, term, session) {
  if (!feeData) return null;
  const version = inForce(feeData.feeHistory, session, term);
  if (version) feeData = { terms: version.terms };
  const source = feeData.terms ? feeData.terms[term] : feeData;
  const total = Math.round(Number(source && source.total) || 0);
  return total > 0 ? total : null;
}

// Settings and fee structures are never written by these requests, so each is read only once
// per request. This keeps long arrears chains inside Cloudflare's limit of 50 database calls.
function cachedGet(env, path) {
  if (!env.reads) return fsGet(env, path);
  if (!env.reads.has(path)) env.reads.set(path, fsGet(env, path));
  return env.reads.get(path);
}
const withReadCache = env => Object.assign({}, env, { reads: new Map(), pays: new Map(), loaded: new Set(), dirty: new Set(), receipts: new Map() });

const isDeparted = p => !!p && (p.status === 'alumni' || p.isActive === false);

// Same rule as finance.departedPosition in js/finance.js: a former pupil's debt comes only from
// saved payment records, so nothing after they left is ever billed to them.
function departedPosition(records, pupil, session, term, current) {
  const usable = v => v !== undefined && v !== null && v !== '' && !isNaN(Number(v));
  const num = v => Math.max(0, Math.round(Number(v) || 0));
  const at = (s, t) => periodIndex(s, t);
  const reqIdx = at(session, term);
  // The last term they can be billed for: the year they graduated, or their exit term.
  const exitIdx = sessionStartYear(pupil.graduationSession) ? at(pupil.graduationSession, 'Third Term')
    : sessionStartYear(pupil.exitSession) ? at(pupil.exitSession, pupil.exitTerm || 'Third Term') : Infinity;
  const limit = current && reqIdx < at(current.session, current.term) ? reqIdx : Infinity;
  const rows = records
    .filter(r => sessionStartYear(r.session) && TERM_NAMES.includes(r.term))
    .map(r => ({ r, i: at(r.session, r.term) }))
    .filter(x => x.i <= limit);
  const last = rows.filter(x => !x.r.debtOnly && x.i <= exitIdx && x.i <= reqIdx && !awayAt(pupil, x.r.session, x.r.term)).sort((a, b) => b.i - a.i)[0];
  if (!last) return null;          // nothing was ever billed, so nothing can be shown as owed

  const owed = usable(last.r.balance) ? num(last.r.balance) : num(num(last.r.totalDue) - num(last.r.totalPaid));
  const now = rows.find(x => x.i === reqIdx);
  const totalPaid = now ? num(now.r.totalPaid) : 0;
  let amountDue = 0, arrears, totalDue, balance, credit;
  const isLast = now === last;
  const lastCredit = owed > 0 ? 0 : num(last.r.credit);
  if (isLast) {
    arrears = num(last.r.arrears);
    totalDue = num(owed + totalPaid - lastCredit);
    amountDue = lastCredit || last.r.creditIn ? num(last.r.amountDue) : num(totalDue - arrears);
    balance = owed;
    credit = lastCredit;
  } else {
    // Money paid in any later term (other than this one) has already reduced the debt.
    const paidElsewhere = rows.filter(x => x.i > last.i && x !== now).reduce((a, x) => a + num(x.r.totalPaid), 0);
    arrears = totalDue = num(owed - paidElsewhere);
    balance = num(totalDue - totalPaid);
    // e.g. they paid for a new term before their graduation was approved: that money is theirs.
    credit = lastCredit + num(paidElsewhere + totalPaid - owed);
  }
  if (totalDue === 0 && totalPaid === 0 && credit === 0) return null;
  return {
    amountDue, arrears, totalDue, totalPaid, balance, isLast, credit, creditIn: isLast ? num(last.r.creditIn) : 0,
    baseFee: isLast ? num(last.r.baseFee) : 0,
    classId: last.r.classId || null, className: last.r.className || pupil.finalClass || '',
    lastBilled: { session: last.r.session, term: last.r.term }
  };
}

// One query gets all of a pupil's term records, instead of one read per term. It keeps jumps
// across several terms inside Cloudflare's limit of 50 database calls per request.
async function payGet(env, pupilId, path) {
  if (!env.pays) return fsGet(env, path);
  if (env.dirty.has(path)) {
    env.dirty.delete(path);
    env.pays.set(path, await fsGet(env, path));
  } else if (!env.loaded.has(pupilId)) {
    const rows = await fsQuery(env, 'payments', [['pupilId', pupilId]]);
    rows.forEach(r => env.pays.set('payments/' + r.id, r));
    env.loaded.add(pupilId);
  }
  return env.pays.get(path) || null;
}
// Call after writing a payment record whose new content is not known, so it is read again.
const payChanged = (env, path) => { if (env.dirty) env.dirty.add(path); };
// Call after a successful write: remember the new content instead of spending a database call on it.
const paySaved = (env, path, data) => {
  if (env.pays) env.pays.set(path, { data: Object.assign({}, (env.pays.get(path) || {}).data, data) });
};

// True for a term after the one a pupil (still on the register) was marked as leaving in.
function afterExit(p, session, term) {
  if (!p || !sessionStartYear(p.exitSession)) return false;
  const exit = periodIndex(p.exitSession, p.exitTerm || 'Third Term');
  const joined = sessionStartYear(p.admissionSession) ? periodIndex(p.admissionSession, p.admissionTerm || 'First Term') : -Infinity;
  return periodIndex(session, term) > exit && exit >= joined;
}

// Same rule as finance._carryUnbilled: after they left (or while away) nothing is billed, so what is
// carried is the figure of the last term attended less whatever was paid since. Stored balances of the
// unbilled terms are not trusted: the last attended term can still be corrected after they were written.
async function carryUnbilled(env, pupilId, p, session, term, lastSession, lastTerm, depth) {
  const from = periodIndex(lastSession, lastTerm), to = periodIndex(session, term);
  const joined = sessionStartYear(p.admissionSession) ? periodIndex(p.admissionSession, p.admissionTerm || 'First Term') : -Infinity;
  const atLast = from < joined ? 0 : await balanceAtEndOfTerm(env, pupilId, p, lastSession, lastTerm, depth + 1);
  let paid = 0;
  for (let q = { session, term }; q && periodIndex(q.session, q.term) > from && periodIndex(q.session, q.term) <= to;
       q = previousPeriod(q.session, q.term)) {
    const r = await payGet(env, pupilId, 'payments/' + paymentDocId(pupilId, q.session, q.term));
    if (r) paid += naira(r.data.totalPaid);
  }
  return atLast - paid;
}

async function balanceAtEndOfTerm(env, pupilId, pupil, session, term, depth) {
  if (depth > MAX_CHAIN) return 0;
  const away = awayAt(pupil, session, term);
  if (away) {
    const before = previousPeriod(away.fromSession, away.fromTerm);
    return carryUnbilled(env, pupilId, pupil, session, term, before.session, before.term, depth);
  }
  if (afterExit(pupil, session, term)) {
    return carryUnbilled(env, pupilId, pupil, session, term, pupil.exitSession, pupil.exitTerm || 'Third Term', depth);
  }
  const pay = await payGet(env, pupilId, 'payments/' + paymentDocId(pupilId, session, term));
  const stored = pay ? pay.data.balance : undefined;
  const n = Number(stored);
  const usable = stored !== undefined && stored !== null && stored !== '' && !isNaN(n);
  const carried = () => (n > 0 ? Math.round(n) : 0 - naira(pay.data.credit));
  if (!isEnrolled(pupil, session, term)) {
    if (usable) return carried();
    return arrearsFor(env, pupilId, pupil, session, term, depth + 1);
  }
  if (usable) return carried();
  const r = await outstanding(env, pupilId, pupil, session, term, depth + 1);
  return r.balance > 0 ? r.balance : 0 - naira(r.credit);
}

// Same rule as finance._beforeRecords in js/finance.js: with no admission session on file, a term older
// than the last closed one is never billed unless something was recorded for the pupil that far back.
async function beforeRecords(env, pupilId, session, term) {
  const now = await cachedGet(env, 'settings/current');
  if (!now || !sessionStartYear(now.data.session) || !TERM_NAMES.includes(now.data.term)) return false;
  const at = periodIndex(session, term);
  if (at >= periodIndex(now.data.session, now.data.term) - 1) return false;
  if (await payGet(env, pupilId, 'payments/' + paymentDocId(pupilId, session, term))) return false;
  const rows = env.pays ? [...env.pays.values()] : await fsQuery(env, 'payments', [['pupilId', pupilId]]);
  return !rows.some(r => r && r.data.pupilId === pupilId && sessionStartYear(r.data.session) &&
    TERM_NAMES.includes(r.data.term) && periodIndex(r.data.session, r.data.term) <= at);
}

async function arrearsFor(env, pupilId, pupil, session, term, depth) {
  if (depth > MAX_CHAIN) return 0;
  const num = termNumber(term);
  let prevSession, prevTerm;
  if (num === 1) { prevSession = previousSession(session); prevTerm = 'Third Term'; if (!prevSession) return 0; }
  else { prevSession = session; prevTerm = TERM_NAMES[num - 2]; }
  if (pupil.admissionSession && sessionStartYear(pupil.admissionSession) &&
      periodIndex(prevSession, prevTerm) < periodIndex(pupil.admissionSession, pupil.admissionTerm || 'First Term')) return 0;
  if (!sessionStartYear(pupil.admissionSession) && await beforeRecords(env, pupilId, prevSession, prevTerm)) return 0;
  return balanceAtEndOfTerm(env, pupilId, pupil, prevSession, prevTerm, depth + 1);
}

// Same rule as finance.billedClass in js/finance.js.
function billedClass(p, record, session) {
  const now = { id: (p.class && p.class.id) || null, name: (p.class && p.class.name) || '' };
  if (!record) return now;
  if (record.heldClassId) return { id: record.heldClassId, name: record.className };
  const movedOn = record.classId && record.classId !== now.id &&
    (p.promotionHistory || []).some(h => h && h.promoted && h.session === session && h.fromClass === record.className);
  return movedOn ? { id: record.classId, name: record.className } : now;
}

async function outstanding(env, pupilId, pupil, session, term, depth) {
  const none = { amountDue: 0, arrears: 0, totalDue: 0, totalPaid: 0, balance: 0, credit: 0, creditIn: 0 };
  if (isDeparted(pupil)) {
    const rows = await fsQuery(env, 'payments', [['pupilId', pupilId]]);
    const now = await cachedGet(env, 'settings/current');
    return departedPosition(rows.map(r => r.data), pupil, session, term, now && sessionStartYear(now.data.session) ? now.data : null) || none;
  }
  // A CLOSED term is frozen at what was recorded for it (same rule as js/finance.js).
  const cur = await cachedGet(env, 'settings/current');
  if (cur && sessionStartYear(cur.data.session) && TERM_NAMES.includes(cur.data.term) &&
      periodIndex(session, term) < periodIndex(cur.data.session, cur.data.term) && !afterExit(pupil, session, term) && !awayAt(pupil, session, term)) {
    const d = await payGet(env, pupilId, 'payments/' + paymentDocId(pupilId, session, term));
    const ok = v => v !== undefined && v !== null && v !== '' && !isNaN(Number(v));
    if (d && ok(d.data.balance) && ok(d.data.totalDue) && ok(d.data.totalPaid)) {
      const totalDue = Math.max(0, Math.round(Number(d.data.totalDue)));
      const totalPaid = Math.max(0, Math.round(Number(d.data.totalPaid)));
      const arrears = ok(d.data.arrears) ? Math.max(0, Math.round(Number(d.data.arrears))) : 0;
      const creditIn = naira(d.data.creditIn);
      return {
        amountDue: creditIn ? naira(d.data.amountDue) : Math.max(0, totalDue - arrears), arrears, creditIn, totalDue, totalPaid,
        balance: Math.max(0, totalDue - totalPaid), credit: naira(d.data.credit)
      };
    }
  }
  const pay = await payGet(env, pupilId, 'payments/' + paymentDocId(pupilId, session, term));
  const classId = billedClass(pupil, pay && pay.data, session).id;
  if (!classId) {
    // No class: nothing new is billed, but an old debt or credit still counts.
    const carry = await arrearsFor(env, pupilId, pupil, session, term, depth);
    const paid = pay ? naira(pay.data.totalPaid) : 0;
    return carry === 0 && paid === 0 ? none : position(0, carry, paid);
  }
  const fee = await cachedGet(env, 'fee_structures/fee_' + classId);
  const termFee = feeForTerm(fee && fee.data, term, session);
  const enrolled = isEnrolled(pupil, session, term);
  const amountDue = enrolled && termFee !== null ? adjustedFee(pupil, termFee, term, session) : 0;
  // Arrears and credit carry on even when this term has no fee yet (same rule as js/finance.js).
  const carry = await arrearsFor(env, pupilId, pupil, session, term, depth);
  const totalPaid = pay ? naira(pay.data.totalPaid) : 0;
  if (!enrolled && carry === 0 && totalPaid === 0) return none;
  return position(amountDue, carry, totalPaid);
}

function parseAmount(v) {
  if (typeof v === 'number') return v;
  const c = String(v == null ? '' : v).replace(/[₦,\s]/g, '').replace(/^N(?=\d)/i, '');
  return /^-?\d+(\.\d+)?$/.test(c) ? Number(c) : NaN;
}

function lagosDateParts() {
  const d = new Date(Date.now() + 60 * 60 * 1000); // Lagos is UTC+1
  return {
    y: d.getUTCFullYear(),
    m: String(d.getUTCMonth() + 1).padStart(2, '0'),
    d: String(d.getUTCDate()).padStart(2, '0')
  };
}

async function financePayment(env, request, body) {
  env = withReadCache(env);
  const user = await requireUser(env, request, ['admin']);

  const pupilId = str(body.pupilId, 100);
  const session = str(body.session, 20);
  const term = str(body.term, 20);
  const method = str(body.paymentMethod, 40) || 'Cash';
  const notes = str(body.notes, 500);
  const amountPaid = parseAmount(body.amountPaid);

  if (!pupilId) throw new HttpError(400, 'Choose a pupil first.');
  if (!isFinite(amountPaid) || amountPaid <= 0) throw new HttpError(400, 'Invalid payment amount. Enter a number greater than zero.');
  if (!Number.isInteger(amountPaid)) throw new HttpError(400, 'Please enter a whole naira amount (no kobo).');
  if (amountPaid > MAX_PAYMENT) throw new HttpError(400, 'That amount is too large. Please check it and try again.');
  if (!sessionStartYear(session) || !TERM_NAMES.includes(term)) throw new HttpError(400, 'Session and term are required.');

  // Each attempt carries an id. A retry with the same id gets the first answer back, so the
  // same money is never recorded twice.
  const requestId = str(body.requestId, 80);
  const requestPath = /^[A-Za-z0-9-]{16,80}$/.test(requestId) ? 'payment_requests/' + requestId : null;
  const replay = doc => {
    const d = doc.data;
    if (d.pupilId !== pupilId || d.session !== session || d.term !== term || d.amountPaid !== amountPaid) {
      throw new HttpError(409, 'This payment form is out of date. Please refresh the page and check Payment History.');
    }
    return { ...d.result, duplicate: true };
  };
  if (requestPath) {
    const done = await fsGet(env, requestPath);
    if (done) return replay(done);
  }

  // The payment must be for the term the school is currently in.
  const settings = await fsGet(env, 'settings/current');
  if (settings && settings.data.session && settings.data.term &&
      (settings.data.session !== session || settings.data.term !== term)) {
    throw new HttpError(409, 'The school term has changed. Please refresh the page and try again.');
  }

  const pupilDoc = await fsGet(env, 'pupils/' + pupilId);
  if (!pupilDoc) throw new HttpError(404, 'Pupil profile not found');
  // Make sure last term's closing figure is final before it is charged here as arrears.
  await closePreviousTerm(env, pupilId, pupilDoc.data, session, term, {});
  // A former pupil's debt comes from their own records, not from the term-by-term chain.
  const carry = isDeparted(pupilDoc.data) ? 0 : await arrearsFor(env, pupilId, pupilDoc.data, session, term, 0);

  const payId = paymentDocId(pupilId, session, term);
  const parts = lagosDateParts();
  const counterId = `receipt_counter_${parts.y}${parts.m}${parts.d}`;

  const result = await runTransaction(env, async (txn) => {
    // Checked again inside the transaction, in case two copies arrive at the same moment.
    if (requestPath) {
      const done = await fsGet(env, requestPath, txn);
      if (done) return { writes: [], value: replay(done) };
    }
    // Everything that decides "how much is owed" is read inside the transaction.
    const pupil = await fsGet(env, 'pupils/' + pupilId, txn);
    if (!pupil) throw new HttpError(404, 'Pupil profile not found');
    const p = pupil.data;
    const existing = await fsGet(env, 'payments/' + payId, txn);
    let classId, className, baseFee, amountDue, arrears, creditIn = 0, debtOnly = false;

    if (isDeparted(p)) {
      // Former pupils pay only what they already owe.
      const rows = (await fsQuery(env, 'payments', [['pupilId', pupilId]])).filter(r => r.id !== payId).map(r => r.data);
      if (existing) rows.push(existing.data);
      const pos = departedPosition(rows, p, session, term, { session, term });
      if (!pos || pos.balance <= 0) throw new HttpError(400, 'Nothing is owed by this former pupil, so no payment can be recorded.');
      ({ classId, className, baseFee, amountDue, arrears, creditIn } = pos);
      debtOnly = !pos.isLast;
    } else {
      ({ id: classId, name: className } = billedClass(p, existing && existing.data, session));
      if (!classId) throw new HttpError(400, 'This pupil has no class. Please fix the pupil record first.');
      arrears = Math.max(0, carry);
      creditIn = Math.max(0, -carry);

      const fee = await fsGet(env, 'fee_structures/fee_' + classId, txn);
      const termFee = feeForTerm(fee && fee.data, term, session);
      // With no fee set for this term, only money owed from earlier terms can be paid.
      if (termFee === null && isEnrolled(p, session, term) && arrears <= 0) {
        throw new HttpError(400, `No ${term} fee has been set for ${className || 'this class'}. Set it in Fee Management first.`);
      }
      baseFee = termFee || 0;
      amountDue = termFee === null ? 0 : adjustedFee(p, baseFee, term, session);
    }

    const currentPaid = existing ? Math.max(0, Math.round(Number(existing.data.totalPaid) || 0)) : 0;
    const counterDoc = await fsGet(env, 'counters/' + counterId, txn);

    const totalDue = Math.max(0, amountDue + arrears - creditIn);
    if (totalDue <= 0) throw new HttpError(400, 'Nothing is owed for this pupil in this term, so no payment can be recorded.');
    const remaining = totalDue - currentPaid;
    if (remaining <= 0) throw new HttpError(400, 'This pupil has already paid in full for this term.');
    if (amountPaid > remaining) {
      throw new HttpError(400,
        `PAYMENT REJECTED: Overpayment\n\nCurrent term fee: ₦${amountDue.toLocaleString('en-NG')}\n` +
        `Arrears: ₦${arrears.toLocaleString('en-NG')}\n` +
        (creditIn ? `Credit from earlier term: -₦${creditIn.toLocaleString('en-NG')}\n` : '') + `Total due: ₦${totalDue.toLocaleString('en-NG')}\n` +
        `Already paid: ₦${currentPaid.toLocaleString('en-NG')}\nRemaining balance: ₦${remaining.toLocaleString('en-NG')}\n\n` +
        `Your payment of ₦${amountPaid.toLocaleString('en-NG')} is ₦${(amountPaid - remaining).toLocaleString('en-NG')} too much.\n` +
        `Maximum you can pay: ₦${remaining.toLocaleString('en-NG')}`);
    }

    const counter = (counterDoc ? Number(counterDoc.data.count) || 0 : 0) + 1;
    const random = Array.from(crypto.getRandomValues(new Uint8Array(6))).map(b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');
    const receiptNo = `RCT${parts.y}${parts.m}${parts.d}${String(counter).padStart(4, '0')}${random}`;

    const newPaid = currentPaid + amountPaid;
    const arrearsStillOwed = Math.max(0, arrears - currentPaid);
    const arrearsPayment = Math.min(amountPaid, arrearsStillOwed);
    const currentTermPayment = amountPaid - arrearsPayment;
    const balanceAfter = totalDue - newPaid;
    const status = computeStatus(totalDue, newPaid, arrears);
    const now = new Date();
    const name = p.name || '';

    const writes = [
      wSet(env, 'payment_transactions/' + receiptNo, {
        pupilId, pupilName: name, classId, className, session, term, baseFee,
        adjustedFee: amountDue, feeAdjustment: baseFee - amountDue, amountDue, arrears, creditIn, totalDue,
        amountPaid, arrearsPayment, currentTermPayment,
        totalPaidBefore: currentPaid, totalPaidAfter: newPaid,
        balanceBefore: remaining, balanceAfter, status,
        paymentMethod: method, notes, paymentDate: now, receiptNo,
        recordedBy: user.uid, recordedByEmail: user.email
      }, { mustNotExist: true }),
      wSet(env, 'payments/' + payId, {
        pupilId, pupilName: name, classId, className, session, term, baseFee,
        adjustedFee: amountDue, amountDue, arrears, creditIn, totalDue,
        totalPaid: newPaid, balance: balanceAfter, credit: 0, status,
        lastPaymentDate: now, lastPaymentAmount: amountPaid, lastReceiptNo: receiptNo, updatedAt: now,
        sealedAt: null, debtOnly
      }, { merge: true }),
      wSet(env, 'counters/' + counterId, { count: counter, lastUpdated: now }, { merge: true })
    ];

    const value = {
      ok: true, receiptNo, amountPaid, arrearsPayment, currentTermPayment,
      newBalance: balanceAfter, totalPaid: newPaid, status, baseFee, adjustedFee: amountDue
    };
    if (requestPath) {
      writes.push(wSet(env, requestPath, { pupilId, session, term, amountPaid, result: value, createdAt: now }, { mustNotExist: true }));
    }
    return { writes, value };
  });

  // The money is recorded. If a later term is already on file, carry this payment into it.
  try {
    payChanged(env, 'payments/' + paymentDocId(pupilId, session, term));
    await refreshLaterTerms(env, pupilId, pupilDoc.data, session, term);
  } catch (e) {
    console.error('could not refresh later terms', pupilId, e && e.message);
  }
  return result;
}

// Looks one receipt up for an admin. The number may come from a camera or a keyboard, so it is
// treated as untrusted text. Read only: the server alone decides whether the receipt stands.
async function financeVerify(env, request, body) {
  rateLimit(request, 'receipt-verify', 60, 60 * 1000);
  const user = await requireUser(env, request, ['admin']);
  const receiptNo = typeof body.receiptNo === 'string' ? body.receiptNo : '';
  // No slashes or dots, so the text can never point at another record.
  if (!/^[A-Z0-9-]{8,60}$/.test(receiptNo)) throw new HttpError(400, 'That is not a receipt number.');

  const found = await fsGet(env, 'payment_transactions/' + receiptNo);
  console.log('receipt check', user.uid, receiptNo, found ? 'found' : 'not found');
  if (!found) return { ok: true, found: false, receiptNo };

  const t = found.data;
  const record = await fsGet(env, 'payments/' + paymentDocId(t.pupilId, t.session, t.term));
  const noted = record && record.data.cancelledReceipts && record.data.cancelledReceipts[receiptNo];
  const cancelled = noted || (t.reversed ? { reason: t.reversalReason, at: t.reversedAt } : null);
  const iso = v => (v instanceof Date ? v.toISOString() : typeof v === 'string' ? v : null);
  // "Valid" needs the receipt to agree with its own number and to have its term record.
  const status = cancelled ? 'cancelled' : record && t.receiptNo === receiptNo ? 'valid' : 'unconfirmed';

  return {
    ok: true, found: true, receiptNo, status,
    cancelReason: (cancelled && cancelled.reason) || '',
    cancelledAt: cancelled ? iso(cancelled.at) : null,
    // Only what the screen shows. Notes, balances and staff details stay on the server.
    receipt: {
      pupilName: t.pupilName || '', className: t.className || '', term: t.term || '', session: t.session || '',
      amountPaid: Number(t.amountPaid) || 0, paymentMethod: t.paymentMethod || '', paymentDate: iso(t.paymentDate)
    }
  };
}

// Cancels a wrongly entered payment. The issued receipt is NEVER changed or deleted: the cancellation
// is noted on the pupil's term record (cancelledReceipts).
async function financeReverse(env, request, body) {
  env = withReadCache(env);
  const user = await requireUser(env, request, ['admin']);
  const receiptNo = str(body.receiptNo, 60);
  const reason = str(body.reason, 300);
  if (!/^[A-Za-z0-9]+$/.test(receiptNo)) throw new HttpError(400, 'Choose a receipt to cancel.');
  if (reason.length < 3) throw new HttpError(400, 'Please give a short reason for cancelling this receipt.');

  const found = await fsGet(env, 'payment_transactions/' + receiptNo);
  if (!found) throw new HttpError(404, 'Receipt not found.');
  const { pupilId, session, term } = found.data;
  const pupilDoc = await fsGet(env, 'pupils/' + pupilId);
  const settings = await fsGet(env, 'settings/current');
  // Close finished terms first, so they keep the price they had and only the payment changes.
  if (pupilDoc && settings && sessionStartYear(settings.data.session) && TERM_NAMES.includes(settings.data.term)) {
    await closePreviousTerm(env, pupilId, pupilDoc.data, settings.data.session, settings.data.term, {});
  }

  const payId = paymentDocId(pupilId, session, term);
  const done = await runTransaction(env, async (txn) => {
    const tx = await fsGet(env, 'payment_transactions/' + receiptNo, txn);
    const rec = await fsGet(env, 'payments/' + payId, txn);
    if (tx.data.reversed || (rec && rec.data.cancelledReceipts && rec.data.cancelledReceipts[receiptNo])) {
      throw new HttpError(409, 'This receipt has already been cancelled.');
    }
    if (!rec) throw new HttpError(409, 'The term record for this receipt is missing, so it cannot be cancelled here.');
    const x = rec.data;
    const amount = naira(tx.data.amountPaid);
    const totalPaid = Math.max(0, naira(x.totalPaid) - amount);
    const amountDue = usableNumber(x.amountDue) ? naira(x.amountDue) : naira(x.totalDue - x.arrears);
    const pos = position(amountDue, naira(x.arrears) - naira(x.creditIn), totalPaid);
    const now = new Date();
    // A former pupil's later records are corrected in this same save, so it is all or nothing.
    const later = pupilDoc && isDeparted(pupilDoc.data)
      ? laterDebtWrites(env, await fsQuery(env, 'payments', [['pupilId', pupilId]], undefined, undefined, txn), session, term, amount)
      : [];
    return {
      writes: [
        ...later,
        wUpdate(env, 'payments/' + payId, {
          totalPaid, balance: pos.balance, credit: pos.credit,
          cancelledReceipts: {
            ...(x.cancelledReceipts || {}),
            [receiptNo]: { amount, reason, at: now, by: user.uid, byEmail: user.email }
          },
          status: computeStatus(pos.totalDue, totalPaid, pos.arrears), updatedAt: now
        })
      ],
      value: { ok: true, receiptNo, amount, newBalance: pos.balance }
    };
  });

  // Carry the change into any later term already on file.
  try {
    if (pupilDoc && !isDeparted(pupilDoc.data)) {
      env.pays.clear(); env.loaded.clear(); env.dirty.clear();
      await refreshLaterTerms(env, pupilId, pupilDoc.data, session, term);
    }
  } catch (e) {
    console.error('could not refresh later terms', pupilId, e && e.message);
    done.warning = 'The receipt was cancelled, but later terms were not updated. Run "Migrate Arrears" once.';
  }
  return done;
}

// Former pupils are not re-priced, so the cancelled amount is simply added back to each later record.
function laterDebtWrites(env, records, session, term, amount) {
  const from = periodIndex(session, term);
  const later = records
    .filter(r => sessionStartYear(r.data.session) && periodIndex(r.data.session, r.data.term) > from)
    .sort((a, b) => periodIndex(a.data.session, a.data.term) - periodIndex(b.data.session, b.data.term));
  let extra = amount;
  const writes = [];
  for (const r of later) {
    if (!extra) break;
    const x = r.data;
    const carry = naira(x.arrears) - naira(x.creditIn);
    const due = usableNumber(x.amountDue) ? naira(x.amountDue) : naira(x.totalDue - x.arrears);
    const before = position(due, carry, naira(x.totalPaid));
    const after = position(due, carry + extra, naira(x.totalPaid));
    const { totalPaid, ...pos } = after;
    writes.push(wUpdate(env, 'payments/' + r.id, { ...pos, status: computeStatus(pos.totalDue, totalPaid, pos.arrears), updatedAt: new Date() }));
    extra = (after.balance - after.credit) - (before.balance - before.credit);
  }
  return writes;
}

/* ───────────────────────── Term payment records (bulk, a few pupils at a time) ───────────────────────── */

const SYNC_MAX = { ensure: 4, rollover: 4, promotion: 4 };   // keeps each request inside the free Cloudflare limits

function previousPeriod(session, term) {
  const n = termNumber(term);
  if (n === 1) { const ps = previousSession(session); return ps ? { session: ps, term: 'Third Term' } : null; }
  return { session, term: TERM_NAMES[n - 2] };
}

function randomId(len) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(len))).map(b => chars[b % chars.length]).join('');
}

async function feeFor(env, cache, classId, term, session) {
  if (!(classId in cache)) {
    const fee = await cachedGet(env, 'fee_structures/fee_' + classId);
    cache[classId] = fee ? fee.data : null;
  }
  return feeForTerm(cache[classId], term, session);
}

// All of a pupil's receipts in one query, however many terms need rebuilding.
function receiptsFor(env, pupilId) {
  const query = () => fsQuery(env, 'payment_transactions', [['pupilId', pupilId]]);
  if (!env.receipts) return query();
  if (!env.receipts.has(pupilId)) env.receipts.set(pupilId, query());
  return env.receipts.get(pupilId);
}

const usableNumber = v => v !== undefined && v !== null && v !== '' && !isNaN(Number(v));

// Makes the record for the term that just ended complete and correct, then SEALS it (sealedAt).
// A sealed term is history: later fee, discount or class changes never re-price it.
//   current = this pupil's record for the term now running, or null.
async function closeTerm(env, pupilId, p, ps, pt, current, feeCache) {
  if (!isEnrolled(p, ps, pt)) return 0;
  const id = 'payments/' + paymentDocId(pupilId, ps, pt);
  const old = await payGet(env, pupilId, id);
  if (old && old.data.sealedAt) return 0;
  const now = new Date();

  // Records closed before seals existed have no sealedAt field at all. If the running term already
  // carries exactly this balance forward, that figure is final: seal it as it is.
  if (old && old.data.sealedAt === undefined && current && usableNumber(old.data.balance) && usableNumber(current.data.arrears) &&
      Number(current.data.arrears) === Math.max(0, Math.round(Number(old.data.balance)))) {
    await fsCommit(env, [wUpdate(env, id, { sealedAt: now }, old.updateTime)]);
    paySaved(env, id, { sealedAt: now });
    return 0;
  }

  // Price the term at the class the pupil was really in (promotion may have moved them since),
  // using that class's fee for THIS term. Fee edits made while the term was running therefore count.
  const classId = p.class && p.class.id;
  const termClassId = (old && (old.data.heldClassId || old.data.classId)) || classId;
  let baseFee = await feeFor(env, feeCache, termClassId, pt, ps);
  if (baseFee === null && old && usableNumber(old.data.baseFee)) baseFee = Math.max(0, Math.round(Number(old.data.baseFee)));
  if (baseFee === null) return 0;          // never priced and no fee set: nothing to record

  const carry = await arrearsFor(env, pupilId, p, ps, pt, 0);
  const amountDue = baseFee > 0 ? adjustedFee(p, baseFee, pt, ps) : 0;   // 0 = no fee was ever set

  if (!old) {
    const tx = await receiptsFor(env, pupilId);
    const paid = tx.filter(t => !t.data.reversed && t.data.session === ps && t.data.term === pt)
      .reduce((a, t) => a + naira(t.data.amountPaid), 0);
    const pos = position(amountDue, carry, paid);
    const data = {
      pupilId, pupilName: p.name || 'Unknown', classId, className: (p.class && p.class.name) || 'Unknown',
      session: ps, term: pt, baseFee, adjustedFee: amountDue, ...pos,
      status: computeStatus(pos.totalDue, paid, pos.arrears), lastPaymentDate: null,
      createdAt: now, updatedAt: now, sealedAt: now, autoCreatedByMigration: true
    };
    try {
      await fsCommit(env, [wSet(env, id, data, { mustNotExist: true })]);
      paySaved(env, id, data);
      return 1;
    } catch (e) { payChanged(env, id); if (e.alreadyExists) return 0; throw e; }
  }

  const pos = position(amountDue, carry, naira(old.data.totalPaid));
  const unchanged = usableNumber(old.data.balance) && Math.round(Number(old.data.balance)) === pos.balance &&
    naira(old.data.credit) === pos.credit;
  const data = unchanged ? { sealedAt: now } : {
    baseFee, adjustedFee: amountDue, ...pos,
    status: computeStatus(pos.totalDue, pos.totalPaid, pos.arrears), updatedAt: now, repairedAt: now, sealedAt: now
  };
  await fsCommit(env, [wUpdate(env, id, data, old.updateTime)]);
  paySaved(env, id, data);
  return unchanged ? 0 : 1;
}

const MAX_OPEN_TERMS = 3;   // how far back a jump or a missed run is repaired (one school year)

// Which earlier terms still need closing, newest first. Normally just the last one. If the school
// jumped ahead (First Term straight to Third), the terms before it are still open too.
async function openTerms(env, pupilId, p, session, term, current) {
  const list = [];
  let cursor = { session, term }, newer = current, leftGap = false;
  for (let back = 0; back < MAX_OPEN_TERMS; back++) {
    const prev = previousPeriod(cursor.session, cursor.term);
    if (!prev) break;
    cursor = prev;
    if (!isEnrolled(p, prev.session, prev.term)) {
      // Terms after a pupil left are passed over, so the term they left in still gets closed.
      // Terms before they joined end the search.
      const left = awayAt(p, prev.session, prev.term) || (sessionStartYear(p.exitSession) &&
        periodIndex(prev.session, prev.term) > periodIndex(p.exitSession, p.exitTerm || 'Third Term'));
      if (!left) break;
      leftGap = true;
      continue;
    }
    const rec = await payGet(env, pupilId, 'payments/' + paymentDocId(pupilId, prev.session, prev.term));
    if (rec && rec.data.sealedAt) break;                       // closed, so everything before it is too
    // A record from before seals existed, further back than one term, is final if any later
    // term was recorded or they have since left: it has already been carried forward.
    if (back > 0 && rec && rec.data.sealedAt === undefined && (newer || leftGap)) break;
    list.push({ ...prev, rec });
    newer = rec || newer;
  }
  // With no admission term on file, do not create records older than the oldest one needing repair.
  while (!p.admissionSession && list.length > 1 && !list[list.length - 1].rec) list.pop();
  return list;
}

// Closes every open term before (session, term), oldest first. Safe to call any number of times.
async function closePreviousTerm(env, pupilId, p, session, term, feeCache, current) {
  if (isDeparted(p) || !(p.class && p.class.id)) return 0;
  if (!previousPeriod(session, term)) return 0;
  if (current === undefined) current = await payGet(env, pupilId, 'payments/' + paymentDocId(pupilId, session, term));
  for (let attempt = 0; ; attempt++) {
    try {
      const list = await openTerms(env, pupilId, p, session, term, current);
      let repaired = 0;
      for (let i = list.length - 1; i >= 0; i--) {
        // With several open terms each must be recalculated from the one before it.
        const next = i === 0 ? current : null;
        repaired += await closeTerm(env, pupilId, p, list[i].session, list[i].term, next, feeCache);
      }
      return repaired;
    } catch (e) {
      if (attempt > 0 || !(e && e.aborted)) throw e;           // changed a moment ago: read it again
      if (env.pays) { env.pays.clear(); env.loaded.clear(); env.dirty.clear(); }
    }
  }
}

// Records can exist for terms AFTER the current one when the school was moved ahead by mistake and
// then set back. Each keeps its own fee and payments, but what it carried in must follow the
// earlier terms, or a payment taken now would be forgotten when the school moves forward again.
async function refreshLaterTerms(env, pupilId, p, session, term) {
  if (isDeparted(p)) return 0;                    // a former pupil's debt is read from the records directly
  await payGet(env, pupilId, 'payments/' + paymentDocId(pupilId, session, term));   // loads all records
  const from = periodIndex(session, term);
  const later = [...env.pays.values()]
    .filter(r => r && r.data.pupilId === pupilId && sessionStartYear(r.data.session) &&
      TERM_NAMES.includes(r.data.term) && periodIndex(r.data.session, r.data.term) > from)
    .sort((a, b) => periodIndex(a.data.session, a.data.term) - periodIndex(b.data.session, b.data.term));
  const writes = [];
  for (const rec of later) {
    const x = rec.data, path = 'payments/' + paymentDocId(pupilId, x.session, x.term);
    const carry = await arrearsFor(env, pupilId, p, x.session, x.term, 0);
    const amountDue = afterExit(p, x.session, x.term) || awayAt(p, x.session, x.term) ? 0
      : usableNumber(x.amountDue) ? naira(x.amountDue) : naira(x.totalDue - x.arrears);
    const { totalPaid, ...pos } = position(amountDue, carry, naira(x.totalPaid));
    if (naira(x.arrears) === pos.arrears && naira(x.creditIn) === pos.creditIn &&
        naira(x.balance) === pos.balance && naira(x.credit) === pos.credit) continue;
    const data = { ...pos, status: computeStatus(pos.totalDue, totalPaid, pos.arrears), updatedAt: new Date() };
    writes.push(wUpdate(env, path, data));
    paySaved(env, path, data);                    // the next term is worked out from this new figure
  }
  if (writes.length) await fsCommit(env, writes);
  return writes.length;
}

//   mode 'promotion' = the pupil is about to change class: write down this term's bill first.
//   hold = true keeps this term billed at the class the pupil is leaving.
async function syncCurrentTerm(env, pupilId, session, term, mode, feeCache, user, hold, leaving) {
  const pupil = await cachedGet(env, 'pupils/' + pupilId);
  if (!pupil) return { pupilId, outcome: 'skipped', reason: 'pupil not found' };
  const p = pupil.data;
  if (p.status === 'alumni' || p.isActive === false) return { pupilId, outcome: 'skipped', reason: 'not active' };
  const id = 'payments/' + paymentDocId(pupilId, session, term);
  const existing = await payGet(env, pupilId, id);
  const billed = billedClass(p, existing && existing.data, session);
  const classId = billed.id;
  if (!classId) return { pupilId, outcome: 'skipped', reason: 'no class' };
  if (mode === 'ensure' && existing) return { pupilId, outcome: 'skipped', reason: 'already exists', repaired: 0 };

  // Close last term first, even when this term has no fee yet, so the arrears carried are right.
  const repaired = await closePreviousTerm(env, pupilId, p, session, term, feeCache, existing);

  // Graduating after the new session began: close what they owe, but do not bill them for it.
  if (leaving) return { pupilId, outcome: 'skipped', reason: 'leaving the school', repaired };

  const baseFee = await feeFor(env, feeCache, classId, term, session);
  const enrolled = isEnrolled(p, session, term);
  if (!enrolled || baseFee === null) {
    if (existing && !enrolled) {
      // Billed, then marked as not attending this term: withdraw the bill. Anything already paid
      // becomes a credit, and an older debt stays.
      const { totalPaid, ...pos } = position(0, await arrearsFor(env, pupilId, p, session, term, 0), naira(existing.data.totalPaid));
      const data = {
        adjustedFee: 0, ...pos, status: computeStatus(pos.totalDue, totalPaid, pos.arrears),
        updatedAt: new Date(), sealedAt: null
      };
      await fsCommit(env, [wUpdate(env, id, data, existing.updateTime)]);
      paySaved(env, id, data);
    } else if (existing && existing.data.sealedAt) {
      // A term that is running again (the school term was set back) is no longer history.
      await fsCommit(env, [wUpdate(env, id, { sealedAt: null }, existing.updateTime)]);
      paySaved(env, id, { sealedAt: null });
    }
    if (!enrolled) return { pupilId, outcome: 'skipped', reason: 'not enrolled this term', repaired };
    return {
      pupilId, outcome: 'skipped', reason: 'no fee set for class', repaired,
      feeMissing: billed.name || classId,
      arrears: Math.max(0, await arrearsFor(env, pupilId, p, session, term, 0))
    };
  }

  const amountDue = adjustedFee(p, baseFee, term, session);
  const carry = await arrearsFor(env, pupilId, p, session, term, 0);
  const arrears = Math.max(0, carry);
  const now = new Date();
  const className = billed.name || 'Unknown';
  // Outside promotion, a term held to an older class stays held, so it is closed at that class too.
  const pin = mode === 'promotion' ? { heldClassId: hold ? classId : null }
    : classId !== (p.class && p.class.id) ? { heldClassId: classId } : {};
  const logWrite = () => wSet(env, `arrears_log/${paymentDocId(pupilId, session, term)}`, {
    pupilId, pupilName: p.name || 'Unknown', session, term, arrearsAmount: arrears,
    migratedAt: now, migratedBy: user.uid, migrationReason: 'Term rollover'
  });

  if (!existing) {
    const pos = position(amountDue, carry, 0);
    const data = {
      pupilId, pupilName: p.name || 'Unknown', classId, className, session, term, baseFee,
      adjustedFee: amountDue, ...pos,
      status: computeStatus(pos.totalDue, 0, arrears), lastPaymentDate: null,
      createdAt: now, updatedAt: now, sealedAt: null, autoCreated: true, ...pin
    };
    const writes = [wSet(env, id, data, { mustNotExist: true })];
    if (mode === 'rollover' && arrears > 0) writes.push(logWrite());
    try { await fsCommit(env, writes); }
    catch (e) { if (e.alreadyExists) { payChanged(env, id); return { pupilId, outcome: 'skipped', reason: 'already exists', repaired }; } throw e; }
    paySaved(env, id, data);
    return { pupilId, outcome: 'created', arrears, repaired };
  }

  // Refresh the record, keeping whatever has already been paid.
  const paid = naira(existing.data.totalPaid);
  const { totalPaid, ...pos } = position(amountDue, carry, paid);   // the amount paid is never rewritten
  const data = {
    classId, className, baseFee, adjustedFee: amountDue, ...pos,
    status: computeStatus(pos.totalDue, paid, arrears), updatedAt: now, sealedAt: null, debtOnly: false, ...pin
  };
  const writes = [wUpdate(env, id, data, existing.updateTime)];
  if (arrears > 0) writes.push(logWrite());
  await fsCommit(env, writes);
  paySaved(env, id, data);
  return { pupilId, outcome: 'updated', arrears, repaired };
}

async function syncOnePupil(env, pupilId, session, term, mode, feeCache, user, hold, leaving) {
  const result = await syncCurrentTerm(env, pupilId, session, term, mode, feeCache, user, hold, leaving);
  if (env.pays && result.reason !== 'pupil not found' && result.reason !== 'not active') {
    const pupil = await cachedGet(env, 'pupils/' + pupilId);
    if (pupil) result.repaired = (result.repaired || 0) + await refreshLaterTerms(env, pupilId, pupil.data, session, term);
  }
  return result;
}

async function financeSync(env, request, body) {
  const user = await requireUser(env, request, ['admin']);
  rateLimit(request, 'sync', 400, 60 * 1000);
  env = withReadCache(env);
  const mode = ['rollover', 'promotion'].includes(body.mode) ? body.mode : 'ensure';
  const ids = Array.from(new Set((Array.isArray(body.pupilIds) ? body.pupilIds : []).map(x => str(x, 100)).filter(Boolean)));
  if (!ids.length) throw new HttpError(400, 'No pupils were sent.');
  if (ids.length > SYNC_MAX[mode]) throw new HttpError(400, `Send at most ${SYNC_MAX[mode]} pupils at a time.`);

  // The server decides which term this is. The browser cannot choose it.
  const settings = await fsGet(env, 'settings/current');
  const session = settings && settings.data.session, term = settings && settings.data.term;
  if (!sessionStartYear(session) || !TERM_NAMES.includes(term)) throw new HttpError(400, 'The school session and term are not set yet. Please save them in Settings first.');

  // A class change made before the school year is over must not re-price the term that is running.
  const hold = mode === 'promotion' && str(body.fromSession, 20) === session;
  const leavingIds = new Set(mode === 'promotion' && !hold && Array.isArray(body.leavingIds) ? body.leavingIds.map(String) : []);
  const feeCache = {};
  const results = [];
  for (const pupilId of ids) {
    let r;
    for (let attempt = 0; attempt < 2; attempt++) {
      try { r = await syncOnePupil(env, pupilId, session, term, mode, feeCache, user, hold, leavingIds.has(pupilId)); break; }
      catch (e) {
        // Someone else changed the same record a moment ago: read it again once.
        if (attempt === 0 && e && e.aborted && !e.alreadyExists) { env.pays.clear(); env.loaded.clear(); env.dirty.clear(); continue; }
        console.error('sync error', pupilId, e && e.message);
        r = { pupilId, outcome: 'error', reason: 'could not be saved' };
        break;
      }
    }
    results.push(r);
  }
  const count = o => results.filter(r => r.outcome === o).length;
  return {
    ok: true, session, term, mode, results,
    created: count('created'), updated: count('updated'), skipped: count('skipped'), errors: count('error'),
    repaired: results.reduce((a, r) => a + (r.repaired || 0), 0),
    withArrears: results.filter(r => r.arrears > 0).length,
    feeMissing: results.filter(r => r.feeMissing).length,
    feeMissingClasses: Array.from(new Set(results.filter(r => r.feeMissing).map(r => r.feeMissing))),
    totalArrears: results.reduce((a, r) => a + (r.arrears > 0 ? r.arrears : 0), 0)
  };
}

/* ───────────────────────── Teacher and pupil accounts ───────────────────────── */

async function identityToolkit(env, action, payload) {
  const token = await getAccessToken(env);
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/accounts${action}`, {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  let data = {};
  try { data = await res.json(); } catch (e) { data = {}; }
  if (!res.ok) {
    const code = String((data.error && data.error.message) || '');
    if (/EMAIL_EXISTS/.test(code)) throw new HttpError(409, 'This email is already registered');
    if (/INVALID_EMAIL/.test(code)) throw new HttpError(400, 'Invalid email address');
    if (/WEAK_PASSWORD/.test(code)) throw new HttpError(400, 'Password should be at least 6 characters');
    if (/USER_NOT_FOUND|EMAIL_NOT_FOUND/.test(code)) { const e = new Error('USER_NOT_FOUND'); e.notFound = true; throw e; }
    console.error('Identity Toolkit error', res.status, code);
    throw new HttpError(502, 'The sign-in service refused the request. Please try again, or check the Worker setup guide.');
  }
  return data;
}

const ACCOUNT_KINDS = { teacher: 'teachers', pupil: 'pupils' };

async function adminCreateUser(env, request, body) {
  const admin = await requireUser(env, request, ['admin']);
  rateLimit(request, 'create-user', 40, 60 * 1000);
  const role = str(body.role, 20);
  if (!ACCOUNT_KINDS[role]) throw new HttpError(400, 'Role must be teacher or pupil.');
  const email = str(body.email, 200).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Invalid email address');
  let password = typeof body.password === 'string' ? body.password : '';
  if (!password) password = randomId(8) + 'Aa1!' + randomId(8);
  if (password.length < 6 || password.length > 128) throw new HttpError(400, 'Password should be at least 6 characters');

  const dup = await fsQuery(env, 'users', [['email', email]], 1);
  if (dup.length) throw new HttpError(409, 'This email is already registered');

  const created = await identityToolkit(env, '', { email, password, emailVerified: false, disabled: false });
  const uid = created.localId;
  if (!uid) throw new HttpError(502, 'The sign-in service did not return an account id.');

  const now = new Date();
  try {
    await fsCommit(env, [
      wSet(env, 'users/' + uid, { email, role, createdAt: now }, { mustNotExist: true }),
      wSet(env, 'audit_log/' + randomId(20), {
        action: 'create_user', collection: ACCOUNT_KINDS[role], documentId: uid,
        changes: { email, role }, performedBy: admin.uid, performedByEmail: admin.email, timestamp: now, source: 'worker'
      })
    ]);
  } catch (e) {
    try { await identityToolkit(env, ':delete', { localId: uid }); } catch (e2) { /* nothing more to do */ }
    throw e;
  }
  return { ok: true, uid, email, role };
}

async function adminDeleteUser(env, request, body) {
  const admin = await requireUser(env, request, ['admin']);
  rateLimit(request, 'delete-user', 40, 60 * 1000);
  const kind = str(body.kind, 20);
  const uid = str(body.uid, 128);
  if (!ACCOUNT_KINDS[kind]) throw new HttpError(400, 'Kind must be teacher or pupil.');
  if (!uid || uid.includes('/')) throw new HttpError(400, 'Missing account id.');
  if (uid === admin.uid) throw new HttpError(400, 'You cannot delete your own account.');

  const col = ACCOUNT_KINDS[kind];
  const [userDoc, profile] = await Promise.all([fsGet(env, 'users/' + uid), fsGet(env, col + '/' + uid)]);
  if (userDoc && userDoc.data.role === 'admin') throw new HttpError(403, 'An administrator account cannot be deleted here.');
  if (userDoc && userDoc.data.role && userDoc.data.role !== kind) throw new HttpError(400, `This account is not a ${kind}.`);
  if (!userDoc && !profile) throw new HttpError(404, 'This account was not found. It may already be deleted.');

  // A pupil who owes money must stay on the register, or the debt drops out of every report.
  // A new entry made by mistake (only this term's bill, nothing ever paid) can still be removed.
  if (kind === 'pupil' && profile) {
    const reads = withReadCache(env);
    const now = await cachedGet(reads, 'settings/current');
    if (now && sessionStartYear(now.data.session) && TERM_NAMES.includes(now.data.term)) {
      const owed = await outstanding(reads, uid, profile.data, now.data.session, now.data.term, 0);
      const realDebt = owed.balance > 0 && (isDeparted(profile.data) || owed.arrears > 0 || owed.totalPaid > 0);
      if (realDebt) {
        throw new HttpError(409, `${profile.data.name || 'This pupil'} still owes ₦${owed.balance.toLocaleString('en-NG')}, so they cannot be deleted. ` +
          'If they have left the school, set their exit term instead.');
      }
    }
  }

  roleCache.delete(uid);
  let authDeleted = true;
  try { await identityToolkit(env, ':delete', { localId: uid }); }
  catch (e) { if (!e.notFound) throw e; authDeleted = false; }

  const writes = [wSet(env, 'audit_log/' + randomId(20), {
    action: 'delete_user', collection: col, documentId: uid,
    deletedData: { name: (profile && profile.data.name) || 'Unknown', email: (profile && profile.data.email) || (userDoc && userDoc.data.email) || 'Unknown' },
    performedBy: admin.uid, performedByEmail: admin.email, timestamp: new Date(), source: 'worker'
  })];
  if (profile) writes.push(wDelete(env, col + '/' + uid));
  if (userDoc) writes.push(wDelete(env, 'users/' + uid));
  await fsCommit(env, writes);
  return { ok: true, uid, authDeleted };
}

/* ───────────────────────── Report card: class average and position ───────────────────────── */

const normSubject = v => String(v || '').trim().toLowerCase();

// Cloudflare's built-in cache (free, no setup). It only works on the custom domain
// (api.fahmidschool.com.ng); anywhere else these quietly do nothing and everything still works.
async function cacheGet(key) {
  try {
    if (typeof caches === 'undefined' || !caches.default) return null;
    const hit = await caches.default.match(new Request(key));
    return hit ? await hit.json() : null;
  } catch (e) { return null; }
}
async function cachePut(key, value, seconds) {
  try {
    if (typeof caches === 'undefined' || !caches.default) return;
    await caches.default.put(new Request(key), new Response(JSON.stringify(value), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=' + seconds }
    }));
  } catch (e) { /* caching is a bonus, never a requirement */ }
}

const CLASS_TABLE_SECONDS = 600;   // a class table is reused for 10 minutes

// Everyone in a class shares one table of totals, so it is worked out once and reused.
async function classTable(env, classId, session, term, fresh) {
  const key = `https://cache.fahmid.internal/class-table/${encodeURIComponent(classId)}/${encodeURIComponent(session)}/${encodeURIComponent(term)}`;
  const hit = fresh ? null : await cacheGet(key);
  if (hit && hit.table) return { table: hit.table, cached: true };

  const rows = await fsQuery(env, 'results', [['classId', classId], ['session', session], ['term', term], ['status', 'approved']],
    undefined, ['pupilId', 'subject', 'caScore', 'examScore']);
  const table = {};
  const seen = new Set();
  rows.forEach(r => {
    const k = normSubject(r.data.subject);
    const pid = r.data.pupilId || '';
    if (!k || !pid || seen.has(k + '|' + pid)) return;
    seen.add(k + '|' + pid);
    (table[k] = table[k] || []).push([pid, (Number(r.data.caScore) || 0) + (Number(r.data.examScore) || 0)]);
  });
  await cachePut(key, { table }, CLASS_TABLE_SECONDS);
  return { table, cached: false };
}

async function resultsClassStats(env, request, body) {
  const user = await requireUser(env, request, ['pupil', 'teacher', 'admin']);
  rateLimit(request, 'class-stats', 60, 60 * 1000);
  const pupilId = user.role === 'pupil' ? user.uid : str(body.pupilId, 100);
  const session = str(body.session, 20);
  const term = str(body.term, 20);
  if (!pupilId) throw new HttpError(400, 'Choose a pupil first.');
  if (!sessionStartYear(session) || !TERM_NAMES.includes(term)) throw new HttpError(400, 'Session and term are required.');

  // Use the class the pupil was in when these scores were saved (it may differ from today's class).
  const mine = await fsQuery(env, 'results', [['pupilId', pupilId], ['session', session], ['term', term], ['status', 'approved']], undefined, ['classId', 'subject']);
  let classId = (mine.find(r => r.data.classId) || { data: {} }).data.classId || null;
  if (!classId) {
    const pupil = await fsGet(env, 'pupils/' + pupilId);
    classId = pupil && pupil.data.class && pupil.data.class.id || null;
  }
  if (!classId) return { ok: true, classId: null, stats: {} };

  const build = table => {
    const out = {};
    Object.entries(table).forEach(([key, list]) => {
      const me = list.find(x => x[0] === pupilId);
      if (!me) return;
      const sum = list.reduce((a, x) => a + x[1], 0);
      out[key] = {
        classAverage: (sum / list.length).toFixed(1),
        position: 1 + list.filter(x => x[1] > me[1]).length,   // equal scores share a position
        classSize: list.length
      };
    });
    return out;
  };

  let got = await classTable(env, classId, session, term, false);
  let stats = build(got.table);
  // The saved table can be a few minutes old. If this pupil has a subject it does not know yet
  // (results approved after it was saved), rebuild it once so nobody waits ten minutes.
  const missing = mine.some(r => r.data.subject && !stats[normSubject(r.data.subject)]);
  if (got.cached && missing) {
    got = await classTable(env, classId, session, term, true);
    stats = build(got.table);
  }
  return { ok: true, classId, stats };
}
