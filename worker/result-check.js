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

const TERMS = ['First Term', 'Second Term', 'Third Term'];
const TICKET_SECONDS = 10 * 60;            // other terms can be viewed this long without typing again
const WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;
const MAX_ACCOUNT_TRIES = 6;               // per pupil, per 15 minutes
const MAX_PORTAL_TRIES = 10;               // portal sign-in by admission number, per 15 minutes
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

    const card = await buildReport(env, db, uid, String(form.get('period') || ''));
    return page(site, 'Report Card', reportHtml(site, card, ticket), { zoom: true });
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
  const accountKey = await sha256(scope + '|account|' + (email || identifier.toLowerCase()));
  await takeAttempt(env, db, accountKey, maxTries);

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
  await db.fsCommit(env, [db.wDelete(env, ATTEMPTS + '/' + accountKey)]);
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

async function buildReport(env, db, uid, wanted) {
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
  const periods = [...map.values()].sort((a, b) =>
    sessionYear(b.session) - sessionYear(a.session) || TERMS.indexOf(b.term) - TERMS.indexOf(a.term));
  if (!periods.length) return { name: pupil.name || '', periods };

  const period = map.get(wanted) || periods[0];       // newest approved result by default
  const mine = rows.filter(r => r.data.session === period.session && r.data.term === period.term);
  const docId = `${uid}_${period.session.replace(/\//g, '-')}_${period.term}`;
  const optional = p => p.catch(() => null);

  const [klass, attendance, traits, skills, remarks] = await Promise.all([
    classInfo(env, db, pupil),
    optional(db.fsGet(env, 'attendance/' + docId)),
    optional(db.fsGet(env, 'behavioral_traits/' + docId)),
    optional(db.fsGet(env, 'psychomotor_skills/' + docId)),
    optional(db.fsGet(env, 'remarks/' + docId))
  ]);

  const stats = await optional(classStats(env, db, uid, mine, pupil, period)) || {};
  const num = v => typeof v === 'number' ? v : null;
  const subjects = mine.map(r => {
    const d = r.data;
    return Object.assign({
      subject: d.subject || 'Unknown Subject',
      assignment: num(d.assignment), midterm: num(d.midterm), project: num(d.project),
      ca: num(d.caScore) || 0, exam: num(d.examScore) || 0
    }, stats[norm(d.subject)]);
  }).sort((a, b) => a.subject.localeCompare(b.subject));

  return {
    name: pupil.name || '-', periods, period, subjects, klass,
    gender: pupil.gender || '-', admissionNo: pupil.admissionNo || '-',
    attendance: attendance ? attendance.data : {},
    traits: lowerKeys(traits), skills: lowerKeys(skills),
    remarks: remarks ? remarks.data : {},
    resumption: period.session === settings.session ? formatDate(settings.resumptionDate) : '-'
  };
}

function lowerKeys(doc) {
  const out = {};
  Object.entries(doc ? doc.data : {}).forEach(([k, v]) => { out[k.toLowerCase()] = v; });
  return out;
}

async function classInfo(env, db, pupil) {
  let id = null, name = '-';
  if (pupil.class && typeof pupil.class === 'object') {
    id = pupil.class.id || null;
    name = pupil.class.name || '-';
  } else if (typeof pupil.class === 'string') {
    name = pupil.class;
    const found = await db.fsQuery(env, 'classes', [['name', name]], 1).catch(() => []);
    if (found.length) id = found[0].id;
  }
  return { id, name };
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

/* ───────────── grading and wording (same rules as print-results) ───────────── */

function grade(score) {
  if (score >= 75) return 'A1';
  if (score >= 70) return 'B2';
  if (score >= 65) return 'B3';
  if (score >= 60) return 'C4';
  if (score >= 55) return 'C5';
  if (score >= 50) return 'C6';
  if (score >= 45) return 'D7';
  if (score >= 40) return 'D8';
  return 'F9';
}
const REMARK = { A1: 'Excellent', B2: 'Very Good', B3: 'Good', C4: 'Credit', C5: 'Credit', C6: 'Credit', D7: 'Pass', D8: 'Pass', F9: 'Fail' };

const ABBR = {
  'christian religious knowledge': 'C.R.K', 'christian religious studies': 'C.R.S',
  'islamic religious knowledge': 'I.R.K', 'islamic religious studies': 'I.R.S',
  'social studies': 'Social Studies', 'physical and health education': 'P.H.E',
  'physical education': 'Phys. Edu.', 'health education': 'Health Edu.',
  'cultural and creative arts': 'C.C.A', 'creative arts': 'Creative Arts',
  'basic science and technology': 'Basic Sci. & Tech.', 'basic science': 'Basic Science',
  'basic technology': 'Basic Tech.', 'agricultural science': 'Agric. Science',
  'computer studies': 'Computer Stud.', 'information technology': 'ICT',
  'civic education': 'Civic Edu.', 'home economics': 'Home Econ.',
  'vocational aptitude': 'Vocational Apt.', 'quantitative reasoning': 'Quant. Reasoning',
  'verbal reasoning': 'Verbal Reasoning', 'english language': 'English Lang.',
  'literature in english': 'Literature', 'business studies': 'Business Stud.'
};
function shortSubject(name) {
  const key = norm(name).replace(/\s+/g, ' ');
  if (ABBR[key]) return ABBR[key];
  return name.length > 22 ? name.substring(0, 19) + '...' : name;
}
function ordinal(n) {
  const t = n % 100;
  if (t >= 11 && t <= 13) return n + 'th';
  return n + (['th', 'st', 'nd', 'rd'][n % 10] || 'th');
}
function formatDate(v) {
  if (!(v instanceof Date)) return v || '-';
  const d = new Date(v.getTime() + 60 * 60 * 1000);      // Lagos time
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return `${ordinal(d.getUTCDate())} ${months[d.getUTCMonth()]}, ${d.getUTCFullYear()}`;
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
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${esc(title)} – Fahmid Nursery &amp; Primary School</title>
<link rel="icon" type="image/jpeg" href="${esc(site)}/IMG_4628.jpeg">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400;9..40,500;9..40,600&family=DM+Serif+Display&display=swap">
${((opts && opts.styles) || ['css/result-slip.css?v=1']).map(h => `<link rel="stylesheet" href="${esc(site)}/${h}">`).join('\n')}
</head>
<body${opts && opts.bodyClass ? ` class="${opts.bodyClass}"` : ''}>
${body}
<script nonce="${nonce}">
var b = document.getElementById('print-btn');
if (b) { b.hidden = false; b.addEventListener('click', function () { window.print(); }); }
</script>
</body>
</html>`;
  return new Response(html, {
    status: (opts && opts.status) || 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store, max-age=0',
      'Content-Security-Policy': `default-src 'none'; style-src ${site} https://fonts.googleapis.com 'unsafe-inline'; ` +
        `font-src https://fonts.gstatic.com; img-src ${site}; script-src 'nonce-${nonce}'; form-action 'self'; ` +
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

function periodPicker(card, ticket) {
  if (card.periods.length < 2) return '';
  return `<div class="periods no-print"><p>See another term:</p>
<form method="post" action="/results/check">
<input type="hidden" name="ticket" value="${esc(ticket)}">
${card.periods.map(p => `<button name="period" value="${esc(p.key)}" aria-current="${p.key === card.period.key}">${esc(p.term)} ${esc(p.session)}</button>`).join('\n')}
</form></div>`;
}

function reportHtml(site, card, ticket) {
  const done = `<a href="${esc(site)}/check-result.html" class="btn btn-ghost">✓ Done – close my result</a>`;
  if (!card.periods.length) {
    return `<div class="notice"><p><strong>${esc(card.name)}</strong>, there is no approved result for you yet.</p>
<p style="margin:10px 0 18px">Please check again later or ask your class teacher.</p>${done}</div>`;
  }

  const s = card.subjects;
  const total = s.reduce((a, r) => a + r.ca + r.exam, 0);
  const average = (total / s.length).toFixed(1);
  const avgGrade = grade(parseFloat(average));
  const sizes = {};
  s.forEach(r => { if (r.classSize != null) sizes[r.classSize] = (sizes[r.classSize] || 0) + 1; });
  const classSize = (Object.entries(sizes).sort((a, b) => b[1] - a[1])[0] || [])[0];

  const rows = s.map(r => {
    const score = r.ca + r.exam;
    const g = grade(score);
    return `<tr><td>${esc(shortSubject(r.subject))}</td><td>${dash(r.assignment)}</td><td>${dash(r.midterm)}</td><td>${dash(r.project)}</td>` +
      `<td class="col-total">${esc(r.ca)}</td><td>${esc(r.exam)}</td><td class="col-total">${esc(score)}</td>` +
      `<td>${dash(r.classAverage)}</td><td>${r.position != null ? ordinal(r.position) + '/' + r.classSize : '–'}</td>` +
      `<td class="grade-${g}">${g}</td><td>${REMARK[g]}</td></tr>`;
  }).join('\n');

  const items = (list, data) => list.map(([label, key]) =>
    `<div class="tr-item"><span class="tr-item__lbl">${label}</span><span class="trait-value">${dash(data[key])}</span></div>`).join('');
  const count = k => typeof card.attendance[k] === 'number' ? card.attendance[k] : '–';
  const text = v => typeof v === 'string' && v ? esc(v) : '–';
  const slug = card.klass.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const img = p => `<img class="sig-img" alt="" src="${esc(site)}/${p}">`;
  // Shrink long report cards so they always print on one A4 page.
  const zoom = Math.min(1, 1040 / (760 + 22 * s.length)).toFixed(3);
  const cell = (label, value) => `<div class="id-cell"><span class="id-cell__lbl">${label}</span><span class="id-cell__val">${esc(value)}</span></div>`;
  const perf = (label, value, cls) => `<div class="perf-row"><span class="perf-row__lbl">${label}</span><span class="perf-row__val ${cls || ''}">${value}</span></div>`;
  const head = (title) => `<div class="section__hd"><span class="section__title">${title}</span></div>`;

  return `<div class="ctrl no-print">
  ${done}
  <button class="btn btn-primary" id="print-btn" type="button" hidden>🖨 Print / Save as PDF</button>
</div>
${periodPicker(card, ticket)}
<div class="page-fit">
<div class="doc" style="--print-zoom:${zoom}">
  <img class="watermark" src="${esc(site)}/IMG_4629.png" alt="" aria-hidden="true">
  <div class="doc-hd">
    <div class="doc-hd__logo"><img src="${esc(site)}/IMG_4629.png" alt="School logo"></div>
    <div class="doc-hd__info">
      <div>
        <div class="doc-hd__name">Fahmid Nursery &amp; Primary School</div>
        <div class="doc-hd__tagline">Academic Excellence; Our Duty, Our Right.</div>
        <div class="doc-hd__contact">18 Shittu Street, Adura Bus Stop, Lagos &nbsp;·&nbsp; +2348061427297 &nbsp;·&nbsp; fahmidschool@gmail.com</div>
      </div>
      <div class="doc-hd__right">
        <div class="doc-hd__badge">${esc(card.period.term)}</div>
        <div class="doc-hd__session">Session: ${esc(card.period.session)}</div>
      </div>
    </div>
  </div>
  <div class="doc-title"><div class="doc-title__text">Academic Report Card</div></div>
  <div class="doc-body">
    <div class="section">${head('Pupil Profile')}
      <div class="id-grid">${cell('Pupil Name', card.name)}${cell('Admission No.', card.admissionNo)}${cell('Class', card.klass.name)}${cell('Gender', card.gender)}</div>
    </div>
    <div class="section">${head('Attendance')}
      <div class="att-row">${[['timesOpened', 'Days School Opened'], ['timesPresent', 'Days Present'], ['timesAbsent', 'Days Absent']]
        .map(([k, l]) => `<div class="att-card"><div class="att-card__n">${count(k)}</div><div class="att-card__lbl">${l}</div></div>`).join('')}</div>
    </div>
    <div class="row-ac">
      <div class="section section--academic">${head('Academic Performance')}
        <div class="ac-table-wrap"><table class="ac-table">
          <colgroup>${[20, 8, 9, 8, 9, 7, 7, 8, 8, 6, 10].map(w => `<col style="width:${w}%">`).join('')}</colgroup>
          <thead>
            <tr><th rowspan="2">Subject</th><th colspan="4">Continuous Assessment</th><th rowspan="2">Exam<br>(60)</th><th rowspan="2">Total<br>(100)</th><th rowspan="2">Class<br>Avg</th><th rowspan="2">Pos.</th><th rowspan="2">Grade</th><th rowspan="2">Remark</th></tr>
            <tr><th>Assign<br>(10)</th><th>Mid-term<br>(20)</th><th>Project<br>(10)</th><th>CA Total<br>(40)</th></tr>
          </thead>
          <tbody>
${rows}
          </tbody>
        </table></div>
      </div>
      <div class="section">${head('Performance Summary')}
        <div class="perf-body">
          ${perf('Total Score', `${total} / ${s.length * 100}`)}
          ${perf('No. of Subjects', s.length)}
          ${perf('Average Score', average + '%')}
          ${perf('Overall Grade', avgGrade, 'grade-' + avgGrade)}
          ${perf('Class Size', classSize || '–')}
        </div>
      </div>
    </div>
    <div class="key"><div class="key__title">Grading System</div><div class="key__items">
      ${[['A1', '75–100'], ['B2', '70–74'], ['B3', '65–69'], ['C4', '60–64'], ['C5', '55–59'], ['C6', '50–54'], ['D7', '45–49'], ['D8', '40–44'], ['F9', '0–39']]
        .map(([g, r]) => `<div class="key__item"><strong class="grade-${g}">${g}</strong>&nbsp;${r}&nbsp;${REMARK[g]}</div>`).join('')}
    </div></div>
    <div class="row-traits">
      <div class="section">${head('Behavioral &amp; Affective Traits')}
        <div class="scale-note">5-pt scale &nbsp;·&nbsp; 1 = Poor &nbsp;·&nbsp; 5 = Excellent</div>
        <div class="tr-grid tr-grid--3col">${items([['Punctuality', 'punctuality'], ['Neatness', 'neatness'], ['Politeness', 'politeness'], ['Honesty', 'honesty'], ['Obedience', 'obedience'], ['Cooperation', 'cooperation'], ['Attentiveness', 'attentiveness'], ['Leadership', 'leadership'], ['Self Control', 'selfcontrol'], ['Creativity', 'creativity']], card.traits)}</div>
      </div>
      <div class="section">${head('Psychomotor Skills')}
        <div class="scale-note">5-pt &nbsp;·&nbsp; 1 = Poor &nbsp;·&nbsp; 5 = Excellent</div>
        <div class="tr-grid tr-grid--2col">${items([['Handwriting', 'handwriting'], ['Drawing', 'drawing'], ['Sports', 'sports'], ['Craft Work', 'craft'], ['Verbal', 'verbal'], ['Coordination', 'coordination']], card.skills)}</div>
      </div>
    </div>
    <div class="bottom-strip">
      <div class="remark-blk">
        <div class="remark-blk__body"><div class="remark-blk__lbl">Class Teacher's Remark</div><div class="remark-blk__txt">${text(card.remarks.teacherRemark)}</div></div>
        <div class="remark-blk__sig">${slug ? img('images/teacher-signature/' + slug + '.png') : ''}<div class="sig-blk__line">Class Teacher's Signature</div></div>
      </div>
      <div class="remark-blk">
        <div class="remark-blk__body"><div class="remark-blk__lbl">Head Teacher's Remark</div><div class="remark-blk__txt">${text(card.remarks.headRemark)}</div></div>
        <div class="remark-blk__sig">${img('images/headteacher-signature/signature.png')}<div class="sig-blk__line">Head Teacher's Signature</div></div>
      </div>
    </div>
  </div>
  <div class="resumption-bar"><span class="resumption-bar__lbl">Next Term Resumes</span><span class="resumption-bar__val">${esc(card.resumption)}</span></div>
  <div class="doc-ft">
    <span class="doc-ft__txt">Official academic document — Fahmid Nursery &amp; Primary School</span>
    <div class="doc-ft__badge"><span class="doc-ft__dot"></span><span class="doc-ft__badge-txt">Verified &amp; Approved</span></div>
  </div>
</div>
</div>`;
}
