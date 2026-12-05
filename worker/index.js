/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Cloudflare Worker (backend)  -  version 1.0.0
 *
 * What this Worker does:
 *   GET  /health                 simple "is it alive" check
 *   POST /auth/resolve-login     admission number -> sign-in email (rate limited)
 *   POST /auth/email-exists      forgot-password check (rate limited)
 *   POST /cbt/questions          sends a pupil the exam questions WITHOUT the answers
 *   POST /cbt/submit             marks the exam on the server and saves the result
 *   POST /finance/payment        records a school fee payment safely (admin only)
 *
 * Settings:
 *   In wrangler.jsonc (this repo):   FIREBASE_PROJECT_ID, ALLOWED_ORIGINS
 *   In the Cloudflare dashboard, as SECRETS (never put these in GitHub):
 *       FIREBASE_CLIENT_EMAIL   "client_email" from the service account JSON file
 *       FIREBASE_PRIVATE_KEY    "private_key" from the service account JSON file
 */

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

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    const originOk = !origin || allowed.includes(origin);
    const headers = {
      'Access-Control-Allow-Origin': allowed.includes(origin) ? origin : (allowed[0] || 'null'),
      'Vary': 'Origin',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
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

      if (request.method === 'GET' && (path === '/health' || path === '/')) {
        return reply(200, { ok: true, service: 'fahmid-worker', version: '1.0.0', time: new Date().toISOString() });
      }
      if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed');

      let body = {};
      try { body = await request.json(); } catch (e) { body = {}; }
      if (!body || typeof body !== 'object') body = {};

      switch (path) {
        case '/auth/resolve-login': return reply(200, await resolveLogin(env, request, body));
        case '/auth/email-exists':  return reply(200, await emailExists(env, request, body));
        case '/cbt/questions':      return reply(200, await cbtQuestions(env, request, body));
        case '/cbt/submit':         return reply(200, await cbtSubmit(env, request, body));
        case '/finance/payment':    return reply(200, await financePayment(env, request, body));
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

async function requireUser(env, request, roles) {
  const h = request.headers.get('Authorization') || '';
  const m = h.match(/^Bearer\s+(.+)$/i);
  if (!m) throw new HttpError(401, 'Please sign in first.');
  const claims = await verifyIdToken(env, m[1]);
  const userDoc = await fsGet(env, 'users/' + claims.uid);
  const role = userDoc && userDoc.data.role;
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
    scope: 'https://www.googleapis.com/auth/datastore',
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
  return { id: path.split('/').pop(), data: fromFields(r.fields || {}) };
}

async function fsQuery(env, collection, filters, limit) {
  const fieldFilters = filters.map(([field, value]) => ({
    fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: toValue(value) }
  }));
  const where = fieldFilters.length === 1 ? fieldFilters[0]
    : { compositeFilter: { op: 'AND', filters: fieldFilters } };
  const structuredQuery = { from: [{ collectionId: collection }], where };
  if (limit) structuredQuery.limit = limit;
  const r = await fsFetch(env, docBase(env) + ':runQuery', { method: 'POST', body: JSON.stringify({ structuredQuery }) });
  return (Array.isArray(r) ? r : []).filter(x => x.document).map(x => ({
    id: x.document.name.split('/').pop(),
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
function wUpdate(env, path, data) {
  return {
    update: { name: docName(env, path), fields: toFields(data) },
    updateMask: { fieldPaths: Object.keys(data).filter(k => data[k] !== undefined) },
    currentDocument: { exists: true }
  };
}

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
      if (e && e.aborted && !e.alreadyExists) { lastErr = e; continue; }
      throw e;
    }
  }
  throw lastErr || new Error('Transaction failed');
}

/* ───────────────────────── sign-in helpers ───────────────────────── */

async function resolveLogin(env, request, body) {
  rateLimit(request, 'login', 20, 60 * 1000);
  const id = str(body.identifier, 80);
  if (!id) throw new HttpError(400, 'Enter your admission number.');
  const rows = await fsQuery(env, 'pupils', [['admissionNo', id]], 1);
  if (!rows.length || !rows[0].data.email) return { ok: true, found: false };
  return { ok: true, found: true, email: rows[0].data.email };
}

async function emailExists(env, request, body) {
  rateLimit(request, 'email', 10, 60 * 1000);
  const email = str(body.email, 200);
  if (!email || !email.includes('@')) throw new HttpError(400, 'Enter a valid email address.');
  for (const col of ['pupils', 'teachers', 'users']) {
    const rows = await fsQuery(env, col, [['email', email]], 1);
    if (rows.length) return { ok: true, exists: true };
  }
  return { ok: true, exists: false };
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

async function cbtQuestions(env, request, body) {
  const user = await requireUser(env, request, ['pupil']);
  const { test, testId } = await loadTestForPupil(env, user, str(body.testId, 100));

  // Already handed in? Say so, so the page can show "already done" (no answers sent).
  const done = await fsQuery(env, 'cbt_results', [['testId', testId], ['pupilId', user.uid]], 1);
  const questions = await loadQuestions(env, testId);
  if (!questions.length) throw new HttpError(404, 'This test has no questions yet.');
  return { ok: true, alreadySubmitted: done.length > 0, timerMinutes: test.timerMinutes || 0, questions: questions.map(stripQuestion) };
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

async function cbtSubmit(env, request, body) {
  const user = await requireUser(env, request, ['pupil']);
  const { test, testId } = await loadTestForPupil(env, user, str(body.testId, 100));

  const sent = body.answers && typeof body.answers === 'object' ? body.answers : {};
  const flaggedIds = Array.isArray(body.flaggedIds) ? body.flaggedIds.map(x => str(x, 100)) : [];
  const tabSwitches = Math.max(0, Math.min(1000, parseInt(body.tabSwitchCount, 10) || 0));

  const already = await fsQuery(env, 'cbt_results', [['testId', testId], ['pupilId', user.uid]], 1);
  if (already.length) throw new HttpError(409, 'You have already submitted this test.');

  const questions = await loadQuestions(env, testId);
  if (!questions.length) throw new HttpError(404, 'This test has no questions.');

  let correct = 0, wrong = 0, skipped = 0, earnedMarks = 0, totalMarks = 0, pendingMarks = 0;
  const review = [];

  questions.forEach(q => {
    const a = sent[q.id];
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
  const now = new Date();

  // Time check uses the start time the server stamped on the attempt, not the pupil's clock.
  let attempt = null;
  const inProgress = await fsQuery(env, 'cbt_attempts', [['testId', testId], ['pupilId', user.uid], ['status', 'in_progress']], 1);
  if (inProgress.length) attempt = inProgress[0];
  const startedAt = attempt ? toDate(attempt.data.startedAt) : null;
  const timeTakenSec = startedAt ? Math.max(0, Math.round((now - startedAt) / 1000)) : null;
  const limitSec = (Number(test.timerMinutes) || 0) * 60;
  const late = !!(limitSec && timeTakenSec !== null && timeTakenSec > limitSec + LATE_GRACE_SECONDS);

  const resultId = testId + '_' + user.uid;   // one result per pupil per test, enforced by the database
  const writes = [
    wSet(env, 'cbt_results/' + resultId, {
      testId, testTitle: test.title || '', subject: test.subject || '', term: test.term || '',
      session: test.session || '', className: test.className || '', pupilId: user.uid,
      score: earnedMarks, total: totalMarks, percentage: pct, grade,
      pendingReview: pendingMarks > 0, pendingMarks,
      hasTheory: questions.some(q => q.type === 'theory'),
      timeTakenSec, late, tabSwitches, flaggedCount: flaggedIds.length,
      submittedAt: now, gradedBy: 'server'
    }, { mustNotExist: true }),
    wSet(env, 'cbt_reviews/' + resultId, {
      testId, resultId, pupilId: user.uid, answers: review, createdAt: now
    }, { mustNotExist: true })
  ];
  const attemptFields = { status: 'completed', score: earnedMarks, total: totalMarks, percentage: pct, completedAt: now, tabSwitchCount: tabSwitches };
  if (attempt) writes.push(wUpdate(env, 'cbt_attempts/' + attempt.id, attemptFields));
  else writes.push(wSet(env, 'cbt_attempts/' + resultId, Object.assign({ testId, pupilId: user.uid, startedAt: now }, attemptFields)));

  try {
    await fsCommit(env, writes);
  } catch (e) {
    if (e.alreadyExists) throw new HttpError(409, 'You have already submitted this test.');
    throw e;
  }

  return {
    ok: true, resultId, correct, wrong, skipped, total: totalMarks, earnedMarks,
    pct, grade, pendingMarks, late, review
  };
}

/* ───────────────────────── Fees and payments ───────────────────────── */

const termNumber = t => ({ 'First Term': 1, 'Second Term': 2, 'Third Term': 3 }[t] || 1);
function sessionStartYear(s) { const m = String(s || '').match(/(\d{4})\s*\/\s*(\d{4})/); return m ? parseInt(m[1], 10) : 0; }
const periodIndex = (session, term) => sessionStartYear(session) * 3 + termNumber(term);
const paymentDocId = (pupilId, session, term) => `${pupilId}_${String(session).replace(/\//g, '-')}_${term}`;
function previousSession(s) {
  const m = String(s || '').match(/(\d{4})\/(\d{4})/);
  return m ? `${parseInt(m[1], 10) - 1}/${parseInt(m[2], 10) - 1}` : null;
}
function computeStatus(totalDue, totalPaid, arrears) {
  const raw = totalDue - totalPaid;
  if (raw < 0) return 'overpaid';
  if (raw === 0) return 'paid';
  if (totalPaid > 0) return 'partial';
  return arrears > 0 ? 'owing_with_arrears' : 'owing';
}

function isEnrolled(p, session, term) {
  if (!p) return false;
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

function adjustedFee(p, baseFee, term, session) {
  const base = Math.max(0, Math.round(Number(baseFee) || 0));
  if (!isEnrolled(p, session, term)) return 0;
  const percent = Number(p.feeAdjustmentPercent) || 0;
  const fixed = Number(p.feeAdjustmentAmount) || 0;
  const afterPercent = Math.round(base + base * (percent / 100));
  return Math.max(0, Math.round(afterPercent + fixed));
}

async function balanceAtEndOfTerm(env, pupilId, pupil, session, term, depth) {
  if (depth > MAX_CHAIN) return 0;
  const pay = await fsGet(env, 'payments/' + paymentDocId(pupilId, session, term));
  const stored = pay ? pay.data.balance : undefined;
  const n = Number(stored);
  const usable = stored !== undefined && stored !== null && stored !== '' && !isNaN(n);
  if (!isEnrolled(pupil, session, term)) return usable && n > 0 ? Math.round(n) : 0;
  if (usable) return Math.max(0, Math.round(n));
  const r = await outstanding(env, pupilId, pupil, session, term, depth + 1);
  return Math.max(0, r.balance || 0);
}

async function arrearsFor(env, pupilId, pupil, session, term, depth) {
  if (depth > MAX_CHAIN) return 0;
  const num = termNumber(term);
  let prevSession, prevTerm;
  if (num === 1) { prevSession = previousSession(session); prevTerm = 'Third Term'; if (!prevSession) return 0; }
  else { prevSession = session; prevTerm = TERM_NAMES[num - 2]; }
  if (pupil.admissionSession && sessionStartYear(pupil.admissionSession) &&
      periodIndex(prevSession, prevTerm) < periodIndex(pupil.admissionSession, pupil.admissionTerm || 'First Term')) return 0;
  return balanceAtEndOfTerm(env, pupilId, pupil, prevSession, prevTerm, depth + 1);
}

async function outstanding(env, pupilId, pupil, session, term, depth) {
  const none = { amountDue: 0, arrears: 0, totalDue: 0, totalPaid: 0, balance: 0 };
  if (pupil.status === 'alumni' || pupil.isActive === false) return none;
  const classId = pupil.class && pupil.class.id;
  if (!classId) return none;
  const fee = await fsGet(env, 'fee_structures/fee_' + classId);
  if (!fee) return none;
  const baseFee = Math.max(0, Math.round(Number(fee.data.total) || 0));
  const enrolled = isEnrolled(pupil, session, term);
  const amountDue = enrolled ? adjustedFee(pupil, baseFee, term, session) : 0;
  const arrears = await arrearsFor(env, pupilId, pupil, session, term, depth);
  if (!enrolled && arrears === 0) return none;
  const pay = await fsGet(env, 'payments/' + paymentDocId(pupilId, session, term));
  const totalPaid = pay ? Math.max(0, Math.round(Number(pay.data.totalPaid) || 0)) : 0;
  const totalDue = amountDue + arrears;
  return { amountDue, arrears, totalDue, totalPaid, balance: Math.max(0, totalDue - totalPaid) };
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

  // The payment must be for the term the school is currently in.
  const settings = await fsGet(env, 'settings/current');
  if (settings && settings.data.session && settings.data.term &&
      (settings.data.session !== session || settings.data.term !== term)) {
    throw new HttpError(409, 'The school term has changed. Please refresh the page and try again.');
  }

  const pupilDoc = await fsGet(env, 'pupils/' + pupilId);
  if (!pupilDoc) throw new HttpError(404, 'Pupil profile not found');
  const arrears = await arrearsFor(env, pupilId, pupilDoc.data, session, term, 0);

  const payId = paymentDocId(pupilId, session, term);
  const parts = lagosDateParts();
  const counterId = `receipt_counter_${parts.y}${parts.m}${parts.d}`;

  return runTransaction(env, async (txn) => {
    // Everything that decides "how much is owed" is read inside the transaction.
    const pupil = await fsGet(env, 'pupils/' + pupilId, txn);
    if (!pupil) throw new HttpError(404, 'Pupil profile not found');
    const p = pupil.data;
    const classId = p.class && p.class.id;
    const className = (p.class && p.class.name) || '';
    if (!classId) throw new HttpError(400, 'This pupil has no class. Please fix the pupil record first.');

    const fee = await fsGet(env, 'fee_structures/fee_' + classId, txn);
    if (!fee) throw new HttpError(400, `Fee structure not configured for class: ${className}`);
    const baseFee = Math.max(0, Math.round(Number(fee.data.total) || 0));
    const amountDue = adjustedFee(p, baseFee, term, session);

    const existing = await fsGet(env, 'payments/' + payId, txn);
    const currentPaid = existing ? Math.max(0, Math.round(Number(existing.data.totalPaid) || 0)) : 0;
    const counterDoc = await fsGet(env, 'counters/' + counterId, txn);

    const totalDue = amountDue + arrears;
    if (totalDue <= 0) throw new HttpError(400, 'Nothing is owed for this pupil in this term, so no payment can be recorded.');
    const remaining = totalDue - currentPaid;
    if (remaining <= 0) throw new HttpError(400, 'This pupil has already paid in full for this term.');
    if (amountPaid > remaining) {
      throw new HttpError(400,
        `PAYMENT REJECTED: Overpayment\n\nCurrent term fee: ₦${amountDue.toLocaleString('en-NG')}\n` +
        `Arrears: ₦${arrears.toLocaleString('en-NG')}\nTotal due: ₦${totalDue.toLocaleString('en-NG')}\n` +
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
        adjustedFee: amountDue, feeAdjustment: baseFee - amountDue, amountDue, arrears, totalDue,
        amountPaid, arrearsPayment, currentTermPayment,
        totalPaidBefore: currentPaid, totalPaidAfter: newPaid,
        balanceBefore: remaining, balanceAfter, status,
        paymentMethod: method, notes, paymentDate: now, receiptNo,
        recordedBy: user.uid, recordedByEmail: user.email
      }, { mustNotExist: true }),
      wSet(env, 'payments/' + payId, {
        pupilId, pupilName: name, classId, className, session, term, baseFee,
        adjustedFee: amountDue, amountDue, arrears, totalDue,
        totalPaid: newPaid, balance: balanceAfter, status,
        lastPaymentDate: now, lastPaymentAmount: amountPaid, lastReceiptNo: receiptNo, updatedAt: now
      }, { merge: true }),
      wSet(env, 'counters/' + counterId, { count: counter, lastUpdated: now }, { merge: true })
    ];

    return {
      writes,
      value: {
        ok: true, receiptNo, amountPaid, arrearsPayment, currentTermPayment,
        newBalance: balanceAfter, totalPaid: newPaid, status, baseFee, adjustedFee: amountDue
      }
    };
  });
}
