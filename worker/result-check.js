/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Public result checker  -  runs ONLY on the school server (Cloudflare Worker)
 *
 *   POST /results/check            public result checker
 *   POST /auth/admission-login     portal sign-in with an admission number
 *
 * The public page (check-result.html) is a plain form. It sends the admission number
 * (or email) and password here. This file checks the password, reads the approved
 * results, does every calculation and sends back a finished report card.
 * The browser never receives database access, a sign-in token or any marking logic.
 *
 * This file only READS school records. The one thing it writes is its own
 * "too many wrong passwords" counter (collection: result_check_attempts).
 */

import { reportSheets, formatResumption } from './report-card.js';

const TERMS = ['First Term', 'Second Term', 'Third Term'];
const TICKET_SECONDS = 10 * 60;            // other terms can be viewed this long without typing again
const WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;
const MAX_ACCOUNT_TRIES = 6;               // per pupil, per 15 minutes
const MAX_PORTAL_TRIES = 10;               // portal sign-in by admission number, per 15 minutes
const MAX_ALL_ADDRESSES = 60;              // one pupil, from every address together, per 15 minutes
const MAX_ADDRESS_FAILURES = 40;           // per internet address, per 15 minutes (schools share addresses)
const ATTEMPTS = 'result_check_attempts';
const WRONG = 'The admission number (or email) or the password is not correct. Please check and try again.';
const LOCKED = 'Too many wrong tries. Please wait 15 minutes, then try again. If you forgot your password, ask the school.';

const enc = new TextEncoder();

class Stop extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/* ───────────── entry point ───────────── */

export async function handleResultCheck(request, env, db) {
  const url = new URL(request.url);
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const site = String(env.SITE_URL || allowed[0] || '').replace(/\/+$/, '');

  if (request.method !== 'POST') {
    return new Response(null, { status: 303, headers: { Location: site + '/check-result.html' } });
  }

  let identifier = '';
  try {
    // Only our own pages may send this form.
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin && !allowed.includes(origin)) {
      throw new Stop(403, 'Please open the result page from the school website and try again.');
    }
    if (!String(request.headers.get('Content-Type') || '').startsWith('application/x-www-form-urlencoded')) {
      throw new Stop(415, 'Please use the form on the school website.');
    }
    const raw = await request.text();
    if (raw.length > 4000) throw new Stop(413, 'That is too much text. Please try again.');
    const form = new URLSearchParams(raw);
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';

    // Fast limit provided by Cloudflare (see wrangler.jsonc)
    if (env.RESULT_LIMITER) {
      const { success } = await env.RESULT_LIMITER.limit({ key: 'ip|' + ip });
      if (!success) throw new Stop(429, 'Too many tries. Please wait one minute and try again.');
    }

    let uid, ticket;
    if (form.has('ticket')) {
      ticket = String(form.get('ticket'));
      uid = await readTicket(env, ticket);
    } else {
      identifier = String(form.get('identifier') || '').trim().slice(0, 100);
      const password = String(form.get('password') || '');
      if (!identifier || !password) throw new Stop(400, 'Type your admission number (or email) and your password.');
      if (password.length > 128) throw new Stop(401, WRONG);
      uid = await signIn(env, db, site, ip, identifier, password, 'result', MAX_ACCOUNT_TRIES);
      ticket = await makeTicket(env, uid);
    }

    const card = await buildReport(env, db, site, uid, String(form.get('period') || ''));
    return page(site, 'Termly Report Card', reportHtml(site, card, ticket),
      card.periods.length ? { script: true, crest: await imageData(site + '/IMG_4629.png') } : {});
  } catch (err) {
    const known = err instanceof Stop;
    if (!known) console.error('Result check error:', err && err.stack ? err.stack : err);
    return page(site, 'Check Result',
      errorHtml(site, known ? err.message : 'Something went wrong. Please try again in a moment.', identifier),
      { status: known ? err.status : 500, styles: ['styles.css?v=20261208', 'css/check-result.css?v=2'], bodyClass: 'cr-page' });
  }
}

/* ───────────── portal sign-in with an admission number ───────────── */

// The login page sends the admission number AND password together. Nothing about the
// account (not even the email) is given out unless the password is correct. When it is,
// the server hands back a one-time sign-in token for that pupil only.
export async function handleAdmissionLogin(env, request, body, db) {
  try {
    const identifier = String(body.identifier || '').trim().slice(0, 100);
    const password = typeof body.password === 'string' ? body.password : '';
    if (!identifier || !password) throw new Stop(400, 'Enter your admission number and password.');
    if (password.length > 128) throw new Stop(401, WRONG);
    const site = String(env.SITE_URL || '').replace(/\/+$/, '');
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const uid = await signIn(env, db, site, ip, identifier, password, 'portal', MAX_PORTAL_TRIES);
    return { ok: true, token: await db.createCustomToken(env, uid) };
  } catch (err) {
    if (err instanceof Stop) throw new db.HttpError(err.status, err.message);
    throw err;
  }
}

/* ───────────── password check and protection against guessing ───────────── */

// "scope" keeps the portal and result-page counters separate, so being locked on one
// does not lock the other.
async function signIn(env, db, site, ip, identifier, password, scope, maxTries) {
  const ipKey = await sha256(scope + '|ip|' + ip);
  const ipDoc = await db.fsGet(env, ATTEMPTS + '/' + ipKey);
  if (ipDoc && Number(ipDoc.data.lockedUntil) > Date.now()) throw new Stop(429, LOCKED);

  let email = null;
  if (identifier.includes('@')) {
    email = identifier.toLowerCase();
  } else {
    for (const candidate of new Set([identifier, identifier.toUpperCase()])) {
      const rows = await db.fsQuery(env, 'pupils', [['admissionNo', candidate]], 1, ['email']);
      if (rows.length) { email = String(rows[0].data.email || '').toLowerCase() || null; break; }
    }
  }

  // One counter per account, whether the pupil typed the number or the email.
  // It is counted per internet address, so a stranger's wrong guesses cannot lock the real pupil out.
  // A second, higher limit across all addresses still stops guessing spread over many of them.
  const account = email || identifier.toLowerCase();
  const accountKey = await sha256(scope + '|account|' + account + '|' + ip);
  const totalKey = await sha256(scope + '|account-total|' + account);
  await takeAttempt(env, db, accountKey, maxTries);
  await takeAttempt(env, db, totalKey, MAX_ALL_ADDRESSES);

  // An unknown number still does a (failing) password check, so it looks the same from outside.
  const uid = await verifyPassword(env, site, email || 'nobody-' + accountKey.slice(0, 16) + '@invalid.example', password);

  let ok = false;
  if (uid && email) {
    const user = await db.fsGet(env, 'users/' + uid);
    ok = !!user && user.data.role === 'pupil';          // pupils only: never staff or admin
  }
  if (!ok) {
    await takeAttempt(env, db, ipKey, MAX_ADDRESS_FAILURES).catch(() => {});
    throw new Stop(401, WRONG);
  }
  await db.fsCommit(env, [db.wDelete(env, ATTEMPTS + '/' + accountKey), db.wDelete(env, ATTEMPTS + '/' + totalKey)]);
  return uid;
}

// Counts one try BEFORE the password is checked, inside a transaction,
// so firing many guesses at the same moment does not get around the limit.
async function takeAttempt(env, db, key, max) {
  const path = ATTEMPTS + '/' + key;
  const allowed = await db.runTransaction(env, async txn => {
    const doc = await db.fsGet(env, path, txn);
    const d = doc ? doc.data : {};
    const now = Date.now();
    if (Number(d.lockedUntil) > now) return { writes: [], value: false };
    const fresh = !d.windowStart || now - Number(d.windowStart) > WINDOW_MS || d.lockedUntil;
    const count = (fresh ? 0 : Number(d.count) || 0) + 1;
    const next = { count, windowStart: fresh ? now : Number(d.windowStart), updatedAt: new Date(now) };
    if (count > max) next.lockedUntil = now + LOCK_MS;
    return { writes: [db.wSet(env, path, next)], value: count <= max };
  });
  if (!allowed) throw new Stop(429, LOCKED);
}

async function verifyPassword(env, site, email, password) {
  const res = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' +
    encodeURIComponent(env.FIREBASE_WEB_API_KEY || ''), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Referer': site + '/' },
    body: JSON.stringify({ email, password, returnSecureToken: true })
  });
  let data = {};
  try { data = await res.json(); } catch (e) { data = {}; }
  if (res.ok && data.localId) return data.localId;       // the sign-in token is thrown away here
  const code = String((data.error && data.error.message) || '');
  if (/INVALID_LOGIN_CREDENTIALS|INVALID_PASSWORD|EMAIL_NOT_FOUND|INVALID_EMAIL|USER_DISABLED/.test(code)) return null;
  if (/TOO_MANY_ATTEMPTS/.test(code)) throw new Stop(429, LOCKED);
  console.error('Password check failed', res.status, code);
  throw new Stop(502, 'The sign-in service is not available right now. Please try again later or use Portal Login.');
}

/* ───────────── short-lived signed pass (so other terms open without retyping) ───────────── */

function b64u(bytes) {
  let s = '';
  new Uint8Array(bytes).forEach(b => { s += String.fromCharCode(b); });
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function sha256(text) {
  const hash = await crypto.subtle.digest('SHA-256', enc.encode(text));
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}
async function sign(env, text) {
  if (!env.FIREBASE_PRIVATE_KEY) throw new Error('FIREBASE_PRIVATE_KEY is missing');
  const key = await crypto.subtle.importKey('raw', enc.encode('result-ticket|' + env.FIREBASE_PRIVATE_KEY),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(await crypto.subtle.sign('HMAC', key, enc.encode(text)));
}
async function makeTicket(env, uid) {
  const body = uid + '.' + (Math.floor(Date.now() / 1000) + TICKET_SECONDS);
  return body + '.' + await sign(env, body);
}
async function readTicket(env, ticket) {
  const [uid, exp, sig] = ticket.split('.');
  const expected = await sign(env, uid + '.' + exp);
  let diff = (sig || '').length ^ expected.length;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ ((sig || '').charCodeAt(i) || 0);
  if (diff !== 0 || !(Number(exp) * 1000 > Date.now())) {
    throw new Stop(401, 'For your safety this page has timed out. Please type your details again.');
  }
  return uid;
}

/* ───────────── gather the report card ───────────── */

const sessionYear = s => parseInt(String(s).split('/')[0], 10) || 0;
const norm = s => String(s || '').trim().toLowerCase();

async function buildReport(env, db, site, uid, wanted) {
  const [pupilDoc, rows, settingsDoc] = await Promise.all([
    db.fsGet(env, 'pupils/' + uid),
    db.fsQuery(env, 'results', [['pupilId', uid], ['status', 'approved']]),
    db.fsGet(env, 'settings/current')
  ]);
  if (!pupilDoc) throw new Stop(404, 'Your pupil record was not found. Please contact the school.');
  const pupil = pupilDoc.data;
  const settings = settingsDoc ? settingsDoc.data : {};

  const map = new Map();
  rows.forEach(r => {
    const { session, term } = r.data;
    if (session && TERMS.includes(term)) map.set(session + '|' + term, { key: session + '|' + term, session, term });
  });
  // Report cards older than 10 years live in Backblaze, not in the database. They still show up here.
  if (db.archive) {
    (await db.archive.periods(env, uid)).forEach(a => {
      const k = a.session + '|' + a.term;
      if (!map.has(k)) map.set(k, { key: k, session: a.session, term: a.term, archived: true });
    });
  }
  const periods = [...map.values()].sort((a, b) =>
    sessionYear(b.session) - sessionYear(a.session) || TERMS.indexOf(b.term) - TERMS.indexOf(a.term));
  if (!periods.length) return { name: pupil.name || '', periods };

  const period = map.get(wanted) || periods[0];       // newest approved result by default
  const isCurrent = period.session === settings.session && period.term === settings.term;

  // Same rule as print-results: a past term comes from its locked record, if it has one.
  let model = null, frozen = false;
  if (!isCurrent) {
    const snap = await db.fsGet(env, 'report_snapshots/' + docId(uid, period.session, period.term)).catch(() => null);
    if (snap) { model = snap.data; frozen = true; }
  }
  if (!model && period.archived && db.archive) {
    model = await db.archive.snapshot(env, uid, period.session, period.term);
    if (model) frozen = true;
    else throw new Stop(503, 'This old report card could not be loaded right now. Please try again later or contact the school.');
  }
  if (!model) model = await liveModel(env, db, uid, pupil, rows, period);
  // Locked before ages were recorded: work it out for the same term-end date.
  else if (model.student && typeof model.student.age !== 'number') {
    model.student.age = ageAt(pupil.dob, period.session, period.term);
  }
  if (isCurrent) model.resumption = formatResumption(lagos(settings.resumptionDate));
  model.term = period.term;
  model.session = period.session;

  return { periods, period, currentSession: settings.session, model, signatures: await signaturesFor(env, db, site, model, frozen) };
}

const docId = (uid, session, term) => `${uid}_${session.replace(/\//g, '-')}_${term}`;
// The server clock is UTC; the school's dates are Lagos time.
const lagos = v => v instanceof Date ? new Date(v.getTime() + 60 * 60 * 1000) : v;
const num = v => typeof v === 'number' ? v : null;

// Age at the end of the term on the card. Same rules as js/report-freeze.js.
const TERM_END = { 'First Term': [0, 12, 15], 'Second Term': [1, 4, 15], 'Third Term': [1, 7, 31] };

function birthDate(v) {
  let y, m, d, x;
  if (v instanceof Date) {
    const t = lagos(v);
    if (isNaN(t)) return null;
    y = t.getUTCFullYear(); m = t.getUTCMonth() + 1; d = t.getUTCDate();
  } else if ((x = /^\s*(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(v || ''))) {
    y = +x[1]; m = +x[2]; d = +x[3];
  } else if ((x = /^\s*(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})\s*$/.exec(v || ''))) {
    d = +x[1]; m = +x[2]; y = +x[3];             // day first
  } else return null;
  const c = new Date(Date.UTC(y, m - 1, d));
  return c.getUTCFullYear() === y && c.getUTCMonth() === m - 1 && c.getUTCDate() === d ? [y, m, d] : null;
}

function ageAt(dob, session, term) {
  const b = birthDate(dob), end = TERM_END[term], s = /^\s*(\d{4})/.exec(session || '');
  if (!b || !end || !s) return null;
  const y = +s[1] + end[0], m = end[1], d = end[2];
  const age = y - b[0] - (m < b[1] || (m === b[1] && d < b[2]) ? 1 : 0);
  return age >= 1 && age <= 20 ? age : null;
}

// Same data as ReportFreeze.buildModel() in js/report-freeze.js
async function liveModel(env, db, uid, pupil, rows, period) {
  const mine = rows.filter(r => r.data.session === period.session && r.data.term === period.term);
  const id = docId(uid, period.session, period.term);
  const read = path => db.fsGet(env, path).then(d => d ? d.data : null).catch(() => null);

  const [className, attendance, traits, skills, remarks, stats] = await Promise.all([
    classNameFor(env, db, pupil, mine),
    read('attendance/' + id),
    read('behavioral_traits/' + id),
    read('psychomotor_skills/' + id),
    read('remarks/' + id),
    classStats(env, db, uid, mine, pupil, period).catch(() => ({}))
  ]);

  const model = {
    student: {
      name: pupil.name || '-', gender: pupil.gender || '-', age: ageAt(pupil.dob, period.session, period.term),
      admissionNo: pupil.admissionNo || '-', className
    },
    rows: mine.map(r => {
      const d = r.data;
      return Object.assign({
        subject: d.subject || 'Unknown Subject',
        assignment: num(d.assignment), midterm: num(d.midterm), project: num(d.project),
        caScore: num(d.caScore) || 0, examScore: num(d.examScore) || 0,
        classAverage: null, position: null, classSize: null
      }, stats[norm(d.subject)]);
    }),
    attendance,
    traits: keyed(traits),
    skills: keyed(skills),
    remarks: {
      teacher: remarks && typeof remarks.teacherRemark === 'string' ? remarks.teacherRemark : '-',
      head: remarks && typeof remarks.headRemark === 'string' ? remarks.headRemark : '-'
    },
    resumption: '-'
  };

  if (period.term === 'Third Term') {              // whole-session summary sheet
    const byTerm = { 'First Term': [], 'Second Term': [], 'Third Term': [] };
    rows.forEach(r => {
      const d = r.data;
      if (d.session !== period.session || !byTerm[d.term]) return;
      byTerm[d.term].push({ subject: d.subject || 'Unknown Subject', total: (num(d.caScore) || 0) + (num(d.examScore) || 0) });
    });
    model.cumulative = { byTerm, attendance: await Promise.all(TERMS.map(t => read('attendance/' + docId(uid, period.session, t)))) };
  }
  return model;
}

const SKIP_KEYS = new Set(['pupilId', 'term', 'teacherId', 'updatedAt', 'session', 'sessionStartYear', 'sessionEndYear', 'sessionTerm']);
function keyed(data) {
  const out = {};
  Object.entries(data || {}).forEach(([k, v]) => { if (!SKIP_KEYS.has(k)) out[k] = v instanceof Date ? null : v; });
  return out;
}

// Same order of preference as resolveClass() in js/report-freeze.js
async function classNameFor(env, db, pupil, mine) {
  const first = field => { const r = mine.find(x => x.data[field]); return r ? r.data[field] : null; };
  const byId = id => db.fsGet(env, 'classes/' + id).then(d => d ? d.data.name || '' : '').catch(() => '');
  const resultClassId = first('classId');
  let name = resultClassId ? await byId(resultClassId) : '';
  if (!name) name = first('className') || '';
  if (!name && pupil.class) {
    if (typeof pupil.class === 'object') name = pupil.class.name || (pupil.class.id ? await byId(pupil.class.id) : '');
    else name = String(pupil.class);
  }
  return name || pupil.finalClass || '-';
}

// Locked records use the signatures archived with them; the live term uses today's files.
async function signaturesFor(env, db, site, model, frozen) {
  if (frozen) {
    const hashes = model.sigHash || {};
    const load = h => h ? db.fsGet(env, 'report_signatures/' + h).then(d => d ? d.data.dataUrl : null).catch(() => null) : null;
    const [teacher, head] = await Promise.all([load(hashes.teacher), load(hashes.head)]);
    return { teacher, head };
  }
  const slug = String(model.student.className || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const [teacher, head] = await Promise.all([
    slug ? imageData(site + '/images/teacher-signature/' + slug + '.png') : null,
    imageData(site + '/images/headteacher-signature/signature.png')
  ]);
  return { teacher, head };
}

// The image is embedded in the page, because the browser may not read the pixels of another site's image.
async function imageData(url) {
  try {
    const res = await fetch(url);
    const type = (res.headers.get('content-type') || '').split(';')[0];
    if (!res.ok || !type.startsWith('image/')) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length < 64) return null;
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return `data:${type};base64,${btoa(s)}`;
  } catch (e) { return null; }
}

async function classStats(env, db, uid, mine, pupil, period) {
  const classId = (mine.find(r => r.data.classId) || { data: {} }).data.classId ||
    (pupil.class && pupil.class.id) || null;
  if (!classId) return {};
  const build = table => {
    const out = {};
    Object.entries(table).forEach(([key, list]) => {
      const me = list.find(x => x[0] === uid);
      if (!me) return;
      out[key] = {
        classAverage: (list.reduce((a, x) => a + x[1], 0) / list.length).toFixed(1),
        position: 1 + list.filter(x => x[1] > me[1]).length,
        classSize: list.length
      };
    });
    return out;
  };
  let got = await db.classTable(env, classId, period.session, period.term, false);
  let stats = build(got.table);
  if (got.cached && mine.some(r => r.data.subject && !stats[norm(r.data.subject)])) {
    got = await db.classTable(env, classId, period.session, period.term, true);
    stats = build(got.table);
  }
  return stats;
}

/* ───────────── HTML ───────────── */

// Everything that comes from the database or the visitor goes through this.
function esc(v) {
  return String(v === undefined || v === null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
const dash = v => (v === undefined || v === null || v === '') ? '–' : esc(v);

function page(site, title, body, opts) {
  const nonce = b64u(crypto.getRandomValues(new Uint8Array(16)));
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="${opts && opts.script ? 'width=device-width, initial-scale=1.0, minimum-scale=0.25, user-scalable=yes' : 'width=device-width, initial-scale=1'}">
<meta name="color-scheme" content="light">
<meta name="robots" content="noindex, nofollow">
<title>${esc(title)} – Fahmid Nursery &amp; Primary School</title>
<link rel="icon" type="image/jpeg" href="${esc(site)}/IMG_4628.jpeg">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400;9..40,500;9..40,600&family=DM+Serif+Display&display=swap">
${((opts && opts.styles) || ['css/result-slip.css?v=11']).map(h => `<link rel="stylesheet" href="${esc(site)}/${h}">`).join('\n')}
</head>
<body${opts && opts.bodyClass ? ` class="${opts.bodyClass}"` : ''}>
${body}
${opts && opts.script ? `<script nonce="${nonce}">window.reportCrest=${JSON.stringify(opts.crest || '')};</script>
<script nonce="${nonce}" src="${esc(site)}/js/result-slip.js?v=3"></script>` : ''}
</body>
</html>`;
  return new Response(html, {
    status: (opts && opts.status) || 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store, max-age=0',
      'Content-Security-Policy': `default-src 'none'; style-src ${site} https://fonts.googleapis.com 'unsafe-inline'; ` +
        `font-src https://fonts.gstatic.com; img-src ${site} data:; script-src 'nonce-${nonce}'; form-action 'self'; ` +
        `base-uri 'none'; frame-ancestors 'none'`,
      'Referrer-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'X-Robots-Tag': 'noindex, nofollow',
      'Strict-Transport-Security': 'max-age=31536000'
    }
  });
}

// Shown when sign-in fails. It is laid out like check-result.html and uses the same stylesheet.
function errorHtml(site, message, identifier) {
  const s = esc(site);
  return `<header class="cr-bar">
  <a href="${s}/" class="cr-brand" aria-label="Fahmid School home">
    <img src="${s}/IMG_4629.png" alt="" width="40" height="40">
    <span>Fahmid School</span>
  </a>
  <nav class="cr-bar-links" aria-label="Site">
    <a href="${s}/">Website</a>
    <a href="${s}/login">Portal Login</a>
  </nav>
</header>
<main class="cr-main">
  <div class="cr-column">
    <div class="cr-intro">
      <h1 id="cr-heading">Your report card</h1>
      <p>Sign in to view, print or save your approved results.</p>
    </div>
    <form class="cr-sheet" method="post" action="/results/check" autocomplete="off" aria-labelledby="cr-heading">
      <p class="cr-error" role="alert">${esc(message)}</p>
      <div class="cr-field">
        <label for="cr-id">Admission number or email</label>
        <input id="cr-id" name="identifier" value="${esc(identifier)}" required maxlength="100" autocapitalize="none" autocorrect="off" spellcheck="false">
      </div>
      <div class="cr-field">
        <label for="cr-password">Password</label>
        <input id="cr-password" name="password" type="password" required maxlength="128" autocapitalize="none" autocorrect="off" spellcheck="false">
      </div>
      <button type="submit" class="cr-submit"><span>View result</span><svg class="cr-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg></button>
    </form>
    <dl class="cr-notes">
      <div>
        <dt>Forgot your password?</dt>
        <dd><a href="${s}/login">Reset it on Portal Login</a> or <a href="${s}/contact.html">ask the school</a>.</dd>
      </div>
    </dl>
  </div>
</main>
<footer class="cr-foot">
  <p>&copy; ${new Date().getFullYear()} Fahmid Nursery and Primary School</p>
  <p><a href="tel:+2348061427297">Call the school</a><a href="${s}/contact.html">Contact</a></p>
</footer>`;
}

// Toolbar (same controls as print-results) followed by the report card itself.
function reportHtml(site, card, ticket) {
  const close = `${esc(site)}/check-result.html`;
  if (!card.periods.length) {
    return `<div class="empty-report">
  <h2>No result yet</h2>
  <p><strong>${esc(card.name)}</strong>, there is no approved result for you yet. Please check again later or ask your class teacher.</p>
  <a href="${close}" class="abar-btn abar-btn--solid">Done – close my result</a>
</div>`;
  }
  const options = card.periods.map(p => {
    const label = p.session === card.currentSession ? p.term : `${p.term} ${p.session}`;
    return `<option value="${esc(p.key)}"${p.key === card.period.key ? ' selected' : ''}>${esc(label)}</option>`;
  }).join('');

  return `<div class="ctrl no-print">
    <div>
        <a href="${close}" class="btn btn-ghost">← Done – close my result</a>
    </div>
    <div style="display:flex;align-items:center;gap:8px;">
        <form class="term-pill" method="post" action="/results/check">
            <input type="hidden" name="ticket" value="${esc(ticket)}">
            <label for="print-term">Term</label>
            <select id="print-term" name="period">${options}</select>
            <noscript><button>Open</button></noscript>
        </form>
        <button class="btn btn-primary" id="print-btn" type="button" hidden>Print Report Card</button>
    </div>
</div>

${reportSheets(site, card.model, card.signatures)}`;
}
