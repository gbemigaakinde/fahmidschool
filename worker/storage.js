/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Backblaze B2 storage (Cloudflare Worker module)
 *
 * Two features, both operated ONLY by this server (the browser never talks to Backblaze
 * and never sees a Backblaze address or key):
 *
 *  1. School documents (admin only)
 *       PUT  /storage/docs/upload?name=&category=&description=   raw file in the body
 *       POST /storage/docs/list
 *       POST /storage/docs/download      { id, inline? }
 *       POST /storage/docs/update        { id, name?, category?, description? }
 *       POST /storage/docs/delete        { id }
 *       PUT  /storage/docs/thumb?id=     small JPEG preview made by the admin's browser (empty body = none possible)
 *       POST /storage/docs/thumb         { id }   returns that preview
 *
 *  2. Old report cards (sessions at least 10 years old) moved from Firestore to B2 as JSON
 *       POST /storage/archive/candidates                  (admin)  which old sessions still have data
 *       POST /storage/archive/plan       { session }      (admin)  pupils still to move
 *       POST /storage/archive/run        { session, pupilIds }   (admin)  move a few pupils
 *       POST /storage/archive/list       { session }      (admin)  what has been moved
 *       POST /storage/archive/export     { pupilId, session }    (admin)  the full JSON
 *       POST /storage/archive/restore    { pupilId, session }    (admin)  put it back in Firestore
 *       POST /storage/archive/report     { pupilId, session }    (admin, teacher, or the pupil themself)
 *       POST /storage/archive/sessions   { pupilId }             (same)    which sessions are archived
 *
 * Settings (Cloudflare dashboard -> Worker -> Settings -> Variables and Secrets, type "Secret"):
 *   B2_KEY_ID, B2_APP_KEY, B2_BUCKET, B2_ENDPOINT, B2_REGION
 *
 * Firestore collections used (written ONLY by this Worker):
 *   admin_documents, report_archive_index, storage_orphans
 */

/* ───────────────────────── limits ───────────────────────── */

const MAX_DOC_BYTES = 50 * 1024 * 1024;          // 50 MB per document (Cloudflare allows 100 MB per request)
const MAX_THUMB_BYTES = 300 * 1024;              // preview pictures are small
const MAX_DOC_COUNT = 5000;                      // sanity ceiling on how many documents are listed at once
const ARCHIVE_MIN_YEARS = 10;                    // a session must be this old before it can be moved. Not changeable from the browser.
// The first session the school ran online. Nothing earlier can exist, so nothing earlier is ever searched or shown.
// (Can be overridden with an optional Worker variable ARCHIVE_FIRST_SESSION_YEAR, e.g. 2025.)
const ARCHIVE_FIRST_SESSION_YEAR = 2025;
const ARCHIVE_BATCH_MAX = 5;                     // pupils per request (Cloudflare Free allows 50 outside calls per request)
const TERMS = ['First Term', 'Second Term', 'Third Term'];

const DOC_CATEGORIES = [
  'Admissions & Enrolment', 'Certificates', 'Finance', 'Staff Records',
  'Legal & Registration', 'Examinations', 'Correspondence', 'Other'
];

// What may be stored, and how it is labelled when downloaded.
const DOC_TYPES = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
  csv: 'text/csv',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  zip: 'application/zip'
};
// Only these may be shown inside the browser. Everything else (and anything that could run script) is download-only.
const INLINE_OK = new Set(['pdf', 'jpg', 'jpeg', 'png', 'webp']);

/* ───────────────────────── Backblaze B2 (S3-compatible, AWS Signature V4) ───────────────────────── */

const te = new TextEncoder();

function b2Ready(env) {
  return !!(env.B2_KEY_ID && env.B2_APP_KEY && env.B2_BUCKET && env.B2_ENDPOINT && env.B2_REGION);
}
function b2Host(env) {
  return env.B2_BUCKET + '.' + String(env.B2_ENDPOINT).replace(/^https?:\/\//, '').replace(/\/+$/, '');
}
async function hmac(key, msg) {
  const k = await crypto.subtle.importKey('raw', typeof key === 'string' ? te.encode(key) : key,
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, te.encode(msg)));
}
const hex = bytes => Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
async function sha256Hex(data) {
  const buf = typeof data === 'string' ? te.encode(data) : data;
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', buf)));
}
const amzStamp = d => d.toISOString().replace(/[:\-]|\.\d{3}/g, '').slice(0, 15) + 'Z';
const amzDay = d => d.toISOString().slice(0, 10).replace(/-/g, '');
async function signingKey(env, day) {
  const a = await hmac('AWS4' + env.B2_APP_KEY, day);
  const b = await hmac(a, env.B2_REGION);
  const c = await hmac(b, 's3');
  return hmac(c, 'aws4_request');
}

// Object keys are always generated here from safe characters (a-z 0-9 / . _ -), never from user input.
const KEY_RE = /^(documents|cbt|archive\/reports)\/[A-Za-z0-9._\/-]{1,200}$/;
function safeKey(key) {
  if (typeof key !== 'string' || !KEY_RE.test(key) || key.includes('..') || key.includes('//')) {
    throw new Error('Invalid storage key.');
  }
  return key;
}

// A short-lived signed URL for one object and one method. Used only inside this Worker.
async function b2Presign(method, key, env, expires) {
  safeKey(key);
  const now = new Date(), stamp = amzStamp(now), day = amzDay(now);
  const host = b2Host(env);
  const scope = day + '/' + env.B2_REGION + '/s3/aws4_request';
  const query = [
    'X-Amz-Algorithm=AWS4-HMAC-SHA256',
    'X-Amz-Content-Sha256=UNSIGNED-PAYLOAD',
    'X-Amz-Credential=' + encodeURIComponent(env.B2_KEY_ID + '/' + scope),
    'X-Amz-Date=' + stamp,
    'X-Amz-Expires=' + (expires || 300),
    'X-Amz-SignedHeaders=host'
  ].join('&');
  const canonical = [method, '/' + key, query, 'host:' + host + '\n', 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', stamp, scope, await sha256Hex(canonical)].join('\n');
  const sig = hex(await hmac(await signingKey(env, day), toSign));
  return 'https://' + host + '/' + key + '?' + query + '&X-Amz-Signature=' + sig;
}

async function b2Put(env, key, body, contentType, length) {
  const url = await b2Presign('PUT', key, env, 600);
  const headers = { 'Content-Type': contentType || 'application/octet-stream' };
  let payload = body;
  if (typeof body !== 'string' && !(body instanceof Uint8Array) && length !== undefined) {
    // A stream needs a known length for Backblaze.
    const fixed = new FixedLengthStream(length);
    body.pipeTo(fixed.writable).catch(() => {});
    payload = fixed.readable;
    headers['Content-Length'] = String(length);
  }
  const res = await fetch(url, { method: 'PUT', headers, body: payload });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error('Storage upload failed (' + res.status + '). ' + txt.slice(0, 120));
  }
}
async function b2Get(env, key) {
  return fetch(await b2Presign('GET', key, env, 300));
}
async function b2Delete(env, key) {
  safeKey(key);
  const now = new Date(), stamp = amzStamp(now), day = amzDay(now);
  const host = b2Host(env);
  const scope = day + '/' + env.B2_REGION + '/s3/aws4_request';
  const empty = await sha256Hex('');
  const canonical = ['DELETE', '/' + key, '',
    'host:' + host + '\nx-amz-content-sha256:' + empty + '\nx-amz-date:' + stamp + '\n',
    'host;x-amz-content-sha256;x-amz-date', empty].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', stamp, scope, await sha256Hex(canonical)].join('\n');
  const sig = hex(await hmac(await signingKey(env, day), toSign));
  const res = await fetch('https://' + host + '/' + key, {
    method: 'DELETE',
    headers: {
      'X-Amz-Date': stamp, 'X-Amz-Content-Sha256': empty,
      'Authorization': 'AWS4-HMAC-SHA256 Credential=' + env.B2_KEY_ID + '/' + scope +
        ',SignedHeaders=host;x-amz-content-sha256;x-amz-date,Signature=' + sig
    }
  });
  if (!res.ok && res.status !== 204 && res.status !== 404) throw new Error('Storage delete failed (' + res.status + ').');
}

/* ───────────────────────── small helpers ───────────────────────── */

function randomHex(bytes) { return hex(crypto.getRandomValues(new Uint8Array(bytes))); }
const encSession = s => String(s).replace(/\//g, '-');
const extOf = name => (String(name || '').split('.').pop() || '').toLowerCase();

function cleanText(v, max) {
  return String(v === undefined || v === null ? '' : v)
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '')   // control + bidi-override characters
    .trim().slice(0, max);
}
function cleanFileName(v) {
  let n = cleanText(v, 200).replace(/[\/\\]/g, '-');
  if (!n || n === '.' || n === '..') n = '';
  return n;
}
function asciiName(n) { return String(n).replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_'); }

// "2015/2016" is valid only when the second year follows the first.
function parseSession(s) {
  const m = /^(\d{4})\/(\d{4})$/.exec(String(s || ''));
  if (!m || +m[2] !== +m[1] + 1) return null;
  return { start: +m[1], end: +m[2] };
}
// The session counts as "old enough" once its Third Term (ends 31 July of the end year) is 10 full years behind us.
function sessionOldEnough(session, now) {
  const p = parseSession(session);
  if (!p) return false;
  const cutoff = Date.UTC(p.end + ARCHIVE_MIN_YEARS, 6, 31, 23, 59, 59);
  return (now || Date.now()) > cutoff;
}

// Firestore values go to JSON with their types kept, so they can be put back exactly.
function toJsonSafe(v) {
  if (v instanceof Date) return { $date: v.toISOString() };
  if (Array.isArray(v)) return v.map(toJsonSafe);
  if (v && typeof v === 'object') { const o = {}; Object.keys(v).forEach(k => { o[k] = toJsonSafe(v[k]); }); return o; }
  return v;
}
function fromJsonSafe(v) {
  if (Array.isArray(v)) return v.map(fromJsonSafe);
  if (v && typeof v === 'object') {
    if (typeof v.$date === 'string' && Object.keys(v).length === 1) return new Date(v.$date);
    const o = {}; Object.keys(v).forEach(k => { o[k] = fromJsonSafe(v[k]); }); return o;
  }
  return v;
}

/* ───────────────────────── entry point ───────────────────────── */

/**
 * h = helpers from index.js:
 *   requireUser, HttpError, rateLimit, fsGet, fsQuery, fsCommit, fsFetch, docBase,
 *   wSet, wUpdate, wDelete, toFields, fromFields, docName, corsHeaders
 */
export async function handleStorage(request, env, h, path) {
  const cors = h.corsHeaders;                      // already holds the allowed origin
  const json = (status, body) => new Response(JSON.stringify(body), {
    status, headers: Object.assign({}, cors, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  });

  try {
    if (!b2Ready(env)) throw new h.HttpError(500, 'File storage is not set up yet. Please contact the school administrator.');
    const ctx = { env, h, json, cors, request };

    // Test pictures
    if (path === '/storage/cbt/upload') {
      if (request.method !== 'PUT') throw new h.HttpError(405, 'Method not allowed');
      return await cbtImageUpload(ctx);
    }
    const picture = /^\/storage\/cbt\/image\/([a-f0-9]{32}\.(jpg|png|webp))$/.exec(path);
    if (picture) {
      if (request.method !== 'GET') throw new h.HttpError(405, 'Method not allowed');
      return await cbtImageGet(ctx, picture[1], picture[2]);
    }

    if (path === '/storage/docs/upload') {
      if (request.method !== 'PUT') throw new h.HttpError(405, 'Method not allowed');
      return await docUpload(ctx);
    }
    if (path === '/storage/docs/thumb' && request.method === 'PUT') return await docThumbSave(ctx);
    if (request.method !== 'POST') throw new h.HttpError(405, 'Method not allowed');

    let body = {};
    try { body = await request.json(); } catch (e) { body = {}; }
    if (!body || typeof body !== 'object') body = {};

    switch (path) {
      case '/storage/docs/list':          return await docList(ctx);
      case '/storage/docs/download':      return await docDownload(ctx, body);
      case '/storage/docs/update':        return await docUpdate(ctx, body);
      case '/storage/docs/delete':        return await docDelete(ctx, body);
      case '/storage/docs/thumb':         return await docThumbGet(ctx, body);
      case '/storage/archive/candidates': return await arcCandidates(ctx);
      case '/storage/archive/plan':       return await arcPlan(ctx, body);
      case '/storage/archive/run':        return await arcRun(ctx, body);
      case '/storage/archive/list':       return await arcList(ctx, body);
      case '/storage/archive/export':     return await arcExport(ctx, body);
      case '/storage/archive/restore':    return await arcRestore(ctx, body);
      case '/storage/archive/report':     return await arcReport(ctx, body);
      case '/storage/archive/sessions':   return await arcSessions(ctx, body);
    }
    throw new h.HttpError(404, 'Not found');
  } catch (err) {
    if (err instanceof h.HttpError) return json(err.status, Object.assign({ ok: false, error: err.message }, err.extra));
    console.error('Storage error:', err && err.stack ? err.stack : err);
    return json(500, { ok: false, error: 'The file storage had a problem. Please try again.' });
  }
}

/* ───────────────────────── test (CBT) pictures ───────────────────────── */

const MAX_PICTURE_BYTES = 5 * 1024 * 1024;

// The file's first bytes decide its type; the name and header sent by the browser are not trusted.
function pictureType(b) {
  if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'jpg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return 'png';
  if (b.length > 12 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') return 'webp';
  return null;
}

async function cbtImageUpload(ctx) {
  const { env, h, request } = ctx;
  await h.requireUser(env, request, ['teacher', 'admin']);
  h.rateLimit(request, 'cbt-picture', 40, 60 * 1000);
  if (Number(request.headers.get('Content-Length') || 0) > MAX_PICTURE_BYTES) throw new h.HttpError(413, 'The picture is too large. The limit is 5 MB.');
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > MAX_PICTURE_BYTES) throw new h.HttpError(413, 'The picture is too large. The limit is 5 MB.');
  const ext = pictureType(bytes);
  if (!ext) throw new h.HttpError(415, 'Please choose a JPG, PNG or WEBP picture.');
  const name = randomHex(16) + '.' + ext;
  await b2Put(env, 'cbt/' + name, bytes, DOC_TYPES[ext]);
  return ctx.json(200, { ok: true, url: new URL(request.url).origin + '/storage/cbt/image/' + name });
}

// No sign-in here because an <img> tag cannot send one. The long random name is what protects the picture.
async function cbtImageGet(ctx, name, ext) {
  const up = await b2Get(ctx.env, 'cbt/' + name);
  if (!up.ok) throw new ctx.h.HttpError(up.status === 404 ? 404 : 502, 'Picture not available.');
  return new Response(up.body, { status: 200, headers: {
    'Content-Type': DOC_TYPES[ext],
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff'
  } });
}

/* ───────────────────────── audit + Firestore helpers ───────────────────────── */

async function audit(ctx, uid, action, collection, documentId, changes) {
  try {
    const { env, h } = ctx;
    await h.fsCommit(env, [h.wSet(env, 'audit_log/' + randomHex(10), {
      action, collection, documentId: documentId || '', changes: changes || {},
      timestamp: new Date(), userId: uid
    })]);
  } catch (e) { /* the audit log must never block the real work */ }
}

// Every document in a collection (the Firestore REST helper in index.js needs filters, so this is its own query).
async function listAll(ctx, collection, limit, select) {
  const { env, h } = ctx;
  const q = { from: [{ collectionId: collection }], limit: limit || 1000 };
  if (select && select.length) q.select = { fields: select.map(f => ({ fieldPath: f })) };
  const r = await h.fsFetch(env, h.docBase(env) + ':runQuery', {
    method: 'POST',
    body: JSON.stringify({ structuredQuery: q })
  });
  return (Array.isArray(r) ? r : []).filter(x => x.document).map(x => ({
    id: x.document.name.split('/').pop(), data: h.fromFields(x.document.fields || {})
  }));
}

/* ═════════════════════════ 1. SCHOOL DOCUMENTS ═════════════════════════ */

function docOut(d) {
  const x = d.data;
  return {
    id: d.id, name: x.name || '', originalName: x.originalName || '', category: x.category || 'Other',
    description: x.description || '', size: x.size || 0, ext: x.ext || '',
    uploadedByName: x.uploadedByName || '',
    thumb: x.thumbKey ? 'ready' : x.noThumb ? 'none' : 'missing', uploadedAt: x.uploadedAt instanceof Date ? x.uploadedAt.toISOString() : null
  };
}

async function docUpload(ctx) {
  const { env, h, request } = ctx;
  const admin = await h.requireUser(env, request, ['admin']);
  h.rateLimit(request, 'doc-upload', 30, 60 * 1000);

  const url = new URL(request.url);
  const name = cleanFileName(url.searchParams.get('name'));
  if (!name) throw new h.HttpError(400, 'Please give the file a name.');
  const ext = extOf(name);
  if (!DOC_TYPES[ext]) {
    throw new h.HttpError(415, 'This file type is not allowed. Allowed: ' + Object.keys(DOC_TYPES).join(', ') + '.');
  }
  let category = cleanText(url.searchParams.get('category'), 60);
  if (!DOC_CATEGORIES.includes(category)) category = 'Other';
  const description = cleanText(url.searchParams.get('description'), 300);

  const len = parseInt(request.headers.get('Content-Length') || '', 10);
  if (!Number.isFinite(len) || len <= 0) throw new h.HttpError(411, 'The file looks empty or its size is unknown.');
  if (len > MAX_DOC_BYTES) throw new h.HttpError(413, 'This file is too large. The limit is ' + (MAX_DOC_BYTES / 1048576) + ' MB.');
  if (!request.body) throw new h.HttpError(400, 'No file received.');

  const count = (await listAll(ctx, 'admin_documents', MAX_DOC_COUNT + 1)).length;
  if (count >= MAX_DOC_COUNT) throw new h.HttpError(409, 'The document library is full. Delete old documents first.');

  const id = randomHex(12);
  const key = 'documents/' + id + '.' + ext;     // the name the admin typed is NEVER part of the storage key

  await b2Put(env, key, request.body, DOC_TYPES[ext], len);

  // Confirm the whole file arrived before we record it.
  const check = await b2Get(env, key);
  const stored = parseInt(check.headers.get('Content-Length') || '-1', 10);
  try { await check.body?.cancel(); } catch (e) { /* ignore */ }
  if (check.status !== 200 || stored !== len) {
    try { await b2Delete(env, key); } catch (e) { /* ignore */ }
    throw new h.HttpError(502, 'The upload did not finish. Please try again.');
  }

  let adminName = 'Admin';
  try { const u = await h.fsGet(env, 'users/' + admin.uid); if (u && u.data.name) adminName = cleanText(u.data.name, 80); } catch (e) { /* ignore */ }

  try {
    await h.fsCommit(env, [h.wSet(env, 'admin_documents/' + id, {
      name, originalName: name, category, description, ext, size: len, contentType: DOC_TYPES[ext],
      objectKey: key, uploadedBy: admin.uid, uploadedByName: adminName, uploadedAt: new Date()
    }, { mustNotExist: true })]);
  } catch (e) {
    try { await b2Delete(env, key); } catch (e2) { /* ignore */ }   // never leave a file with no record
    throw new h.HttpError(500, 'The file was uploaded but could not be recorded. Please try again.');
  }
  await audit(ctx, admin.uid, 'document_upload', 'admin_documents', id, { name, category, size: len });
  return ctx.json(200, { ok: true, document: { id, name, category, description, ext, size: len } });
}

async function docList(ctx) {
  const { env, h, request } = ctx;
  await h.requireUser(env, request, ['admin']);
  const rows = (await listAll(ctx, 'admin_documents', MAX_DOC_COUNT)).map(docOut);
  rows.sort((a, b) => String(b.uploadedAt || '').localeCompare(String(a.uploadedAt || '')));
  return ctx.json(200, { ok: true, documents: rows, categories: DOC_CATEGORIES, maxMB: MAX_DOC_BYTES / 1048576, types: Object.keys(DOC_TYPES), previews: true });
}

async function loadDoc(ctx, id) {
  const { env, h } = ctx;
  id = cleanText(id, 40);
  if (!/^[a-f0-9]{24}$/.test(id)) throw new h.HttpError(400, 'Invalid document.');
  const d = await h.fsGet(env, 'admin_documents/' + id);
  if (!d) throw new h.HttpError(404, 'That document no longer exists.');
  return d;
}

async function docDownload(ctx, body) {
  const { env, h, request } = ctx;
  const admin = await h.requireUser(env, request, ['admin']);
  // Reading a file only to draw its preview picture is limited and logged separately from a real download.
  const forPreview = body.preview === true;
  h.rateLimit(request, forPreview ? 'doc-preview' : 'doc-download', forPreview ? 60 : 120, 60 * 1000);
  const d = await loadDoc(ctx, body.id);
  const x = d.data;

  const up = await b2Get(env, x.objectKey);
  if (up.status === 404) throw new h.HttpError(404, 'The file is missing from storage. Please contact the developer.');
  if (!up.ok) throw new h.HttpError(502, 'Could not read this file from storage.');

  const ext = x.ext || extOf(x.name);
  const inline = body.inline === true && INLINE_OK.has(ext);
  const out = new Headers(ctx.cors);
  out.set('Content-Type', DOC_TYPES[ext] || 'application/octet-stream');
  out.set('Content-Disposition', (inline ? 'inline' : 'attachment') + '; filename="' + asciiName(x.name) + '"; filename*=UTF-8\'\'' + encodeURIComponent(x.name));
  out.set('X-Content-Type-Options', 'nosniff');
  out.set('Content-Security-Policy', "default-src 'none'; sandbox");
  out.set('Cache-Control', 'no-store');
  out.set('Access-Control-Expose-Headers', 'Content-Disposition, Content-Length');
  if (up.headers.get('Content-Length')) out.set('Content-Length', up.headers.get('Content-Length'));
  await audit(ctx, admin.uid, forPreview ? 'document_preview' : 'document_download', 'admin_documents', d.id, { name: x.name });
  return new Response(up.body, { status: 200, headers: out });
}

const thumbKey = id => 'documents/' + id + '.thumb.jpg';

async function docThumbSave(ctx) {
  const { env, h, request } = ctx;
  await h.requireUser(env, request, ['admin']);
  h.rateLimit(request, 'doc-thumb-save', 90, 60 * 1000);
  const d = await loadDoc(ctx, new URL(request.url).searchParams.get('id'));
  if (Number(request.headers.get('Content-Length') || 0) > MAX_THUMB_BYTES) throw new h.HttpError(413, 'The preview is too large.');
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > MAX_THUMB_BYTES) throw new h.HttpError(413, 'The preview is too large.');
  if (!bytes.length) {   // this file has nothing to show: remember that, so it is not read again
    await h.fsCommit(env, [h.wUpdate(env, 'admin_documents/' + d.id, { noThumb: true })]);
    return ctx.json(200, { ok: true });
  }
  if (pictureType(bytes) !== 'jpg') throw new h.HttpError(415, 'The preview must be a JPG picture.');
  await b2Put(env, thumbKey(d.id), bytes, 'image/jpeg');
  try {
    await h.fsCommit(env, [h.wUpdate(env, 'admin_documents/' + d.id, { thumbKey: thumbKey(d.id), noThumb: false })]);
  } catch (e) {
    try { await b2Delete(env, thumbKey(d.id)); } catch (e2) { /* ignore */ }
    throw e;
  }
  return ctx.json(200, { ok: true });
}

async function docThumbGet(ctx, body) {
  const { env, h, request } = ctx;
  await h.requireUser(env, request, ['admin']);
  h.rateLimit(request, 'doc-thumb', 600, 60 * 1000);
  const d = await loadDoc(ctx, body.id);
  if (!d.data.thumbKey) throw new h.HttpError(404, 'No preview yet.');
  const up = await b2Get(env, d.data.thumbKey);
  if (!up.ok) throw new h.HttpError(up.status === 404 ? 404 : 502, 'Preview not available.');
  const out = new Headers(ctx.cors);
  out.set('Content-Type', 'image/jpeg');
  out.set('X-Content-Type-Options', 'nosniff');
  out.set('Cache-Control', 'no-store');
  return new Response(up.body, { status: 200, headers: out });
}

async function docUpdate(ctx, body) {
  const { env, h, request } = ctx;
  const admin = await h.requireUser(env, request, ['admin']);
  const d = await loadDoc(ctx, body.id);
  const patch = {};
  if (body.name !== undefined) {
    const n = cleanFileName(body.name);
    if (!n) throw new h.HttpError(400, 'Please give the file a name.');
    if (extOf(n) !== (d.data.ext || '')) throw new h.HttpError(400, 'The file extension must stay ".' + d.data.ext + '".');
    patch.name = n;
  }
  if (body.category !== undefined) {
    if (!DOC_CATEGORIES.includes(body.category)) throw new h.HttpError(400, 'Choose a valid category.');
    patch.category = body.category;
  }
  if (body.description !== undefined) patch.description = cleanText(body.description, 300);
  if (!Object.keys(patch).length) return ctx.json(200, { ok: true });
  patch.updatedAt = new Date();
  await h.fsCommit(env, [h.wUpdate(env, 'admin_documents/' + d.id, patch)]);
  await audit(ctx, admin.uid, 'document_update', 'admin_documents', d.id, patch);
  return ctx.json(200, { ok: true });
}

async function docDelete(ctx, body) {
  const { env, h, request } = ctx;
  const admin = await h.requireUser(env, request, ['admin']);
  const d = await loadDoc(ctx, body.id);
  // Record first, file second: a failure can then only leave an invisible stray file, never a record pointing at nothing.
  await h.fsCommit(env, [h.wDelete(env, 'admin_documents/' + d.id)]);
  if (d.data.thumbKey) {
    try { await b2Delete(env, d.data.thumbKey); } catch (e) { /* a stray preview is harmless */ }
  }
  try {
    await b2Delete(env, d.data.objectKey);
  } catch (e) {
    try {
      await h.fsCommit(env, [h.wSet(env, 'storage_orphans/' + d.id, { objectKey: d.data.objectKey, name: d.data.name, failedAt: new Date() })]);
    } catch (e2) { /* ignore */ }
  }
  await audit(ctx, admin.uid, 'document_delete', 'admin_documents', d.id, { name: d.data.name });
  return ctx.json(200, { ok: true });
}

/* ═════════════════════════ 2. REPORT-CARD ARCHIVE ═════════════════════════ */

const archiveKey = (pupilId, session) => 'archive/reports/' + encSession(session) + '/' + pupilId + '.json';
const indexId = (pupilId, session) => pupilId + '_' + encSession(session);
const validPupilId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{6,128}$/.test(id);

async function currentSession(ctx) {
  const s = await ctx.h.fsGet(ctx.env, 'settings/current');
  return s ? (s.data.session || (s.data.currentSession && s.data.currentSession.name) || '') : '';
}

// What the Report Archive page needs in one call:
//  - sessions: old enough AND still holding report data in Firestore (ready to archive)
//  - archived: sessions that already have archived pupils, with a count (for the browse list)
//  - firstSession / eligibleFrom: when archiving can first happen, so the page can explain an empty state
async function arcCandidates(ctx) {
  const { env, h, request } = ctx;
  await h.requireUser(env, request, ['admin']);
  const first = parseInt(env.ARCHIVE_FIRST_SESSION_YEAR, 10) || ARCHIVE_FIRST_SESSION_YEAR;
  const nowYear = new Date().getUTCFullYear();
  const current = await currentSession(ctx);

  // Only sessions from the first online session up to the newest one that is old enough. In the first
  // ten years this loop has nothing to test, so no database lookups happen at all.
  const tests = [];
  for (let start = nowYear - ARCHIVE_MIN_YEARS - 1; start >= first; start--) {
    const session = start + '/' + (start + 1);
    if (!sessionOldEnough(session) || session === current) continue;
    tests.push(h.fsQuery(env, 'results', [['session', session]], 1).then(r => r.length ? session : null).catch(() => null));
  }
  const found = (await Promise.all(tests)).filter(Boolean);

  const counts = {};
  (await listAll(ctx, 'report_archive_index', 20000, ['session'])).forEach(d => {
    const s = d.data.session; if (parseSession(s)) counts[s] = (counts[s] || 0) + 1;
  });
  const archived = Object.keys(counts).sort().reverse().map(s => ({ session: s, count: counts[s] }));

  const firstSession = first + '/' + (first + 1);
  const eligibleFrom = new Date(Date.UTC(first + 1 + ARCHIVE_MIN_YEARS, 7, 1)).toISOString();   // 1 August after the 10th year
  return ctx.json(200, { ok: true, sessions: found, archived, firstSession, eligibleFrom, minYears: ARCHIVE_MIN_YEARS });
}

async function guardSession(ctx, session) {
  const { env, h } = ctx;
  if (!parseSession(session)) throw new h.HttpError(400, 'Choose a valid session, like 2015/2016.');
  if (!sessionOldEnough(session)) {
    throw new h.HttpError(403, 'Only sessions that ended at least ' + ARCHIVE_MIN_YEARS + ' years ago can be moved to the archive.');
  }
  if (session === await currentSession(ctx)) throw new h.HttpError(403, 'The current session cannot be archived.');
}

async function arcPlan(ctx, body) {
  const { env, h, request } = ctx;
  await h.requireUser(env, request, ['admin']);
  const session = cleanText(body.session, 20);
  await guardSession(ctx, session);
  const rows = await h.fsQuery(env, 'results', [['session', session]], null, ['pupilId']);
  const ids = Array.from(new Set(rows.map(r => r.data.pupilId).filter(validPupilId)));
  return ctx.json(200, { ok: true, session, pupilIds: ids, batchMax: ARCHIVE_BATCH_MAX });
}

async function archiveOne(ctx, adminUid, pupilId, session) {
  const { env, h } = ctx;
  const rows = await h.fsQuery(env, 'results', [['pupilId', pupilId], ['session', session]]);
  if (!rows.length) return { pupilId, status: 'nothing' };

  // Only approved results need a locked report card; anything else is archived as-is.
  const termsWithResults = new Set(rows.filter(r => r.data.status === 'approved').map(r => r.data.term).filter(t => TERMS.includes(t)));
  const snaps = await Promise.all(TERMS.map(t => h.fsGet(env, 'report_snapshots/' + pupilId + '_' + encSession(session) + '_' + t)));
  const missing = TERMS.filter((t, i) => termsWithResults.has(t) && !snaps[i]);
  if (missing.length) return { pupilId, status: 'needs_lock', terms: missing };   // the browser locks these, then retries

  const terms = {};
  TERMS.forEach((t, i) => {
    const termRows = rows.filter(r => r.data.term === t);
    if (!termRows.length && !snaps[i]) return;
    terms[t] = {
      snapshot: snaps[i] ? toJsonSafe(snaps[i].data) : null,
      results: termRows.map(r => ({ id: r.id, data: toJsonSafe(r.data) }))
    };
  });
  // Results with a term name we do not recognise are kept too, so nothing is ever lost.
  const odd = rows.filter(r => !TERMS.includes(r.data.term));
  if (odd.length) terms['Other'] = { snapshot: null, results: odd.map(r => ({ id: r.id, data: toJsonSafe(r.data) })) };

  const firstSnap = snaps.find(Boolean);
  const stu = (firstSnap && firstSnap.data.student) || {};
  const payload = {
    schema: 1, kind: 'fahmid-report-archive', pupilId, session,
    archivedAt: new Date().toISOString(), archivedBy: adminUid, terms
  };
  const text = JSON.stringify(payload);
  const digest = await sha256Hex(text);
  const key = archiveKey(pupilId, session);

  // 1. write  2. read it back and compare  3. only then touch Firestore.
  await b2Put(env, key, text, 'application/json');
  const back = await b2Get(env, key);
  if (!back.ok) throw new Error('Could not read the archive back from storage.');
  if (await sha256Hex(new Uint8Array(await back.arrayBuffer())) !== digest) {
    try { await b2Delete(env, key); } catch (e) { /* ignore */ }
    throw new Error('The archive copy did not match. Nothing was removed.');
  }

  const index = {
    pupilId, session, objectKey: key, sha256: digest, bytes: te.encode(text).length, schema: 1,
    terms: Object.keys(terms).filter(t => TERMS.includes(t)),
    resultCount: rows.length, snapshotCount: snaps.filter(Boolean).length,
    pupilName: cleanText(stu.name, 120), admissionNo: cleanText(stu.admissionNo, 60), className: cleanText(stu.className, 80),
    archivedAt: new Date(), archivedBy: adminUid
  };
  const writes = [h.wSet(env, 'report_archive_index/' + indexId(pupilId, session), index)];
  rows.forEach(r => writes.push(h.wDelete(env, 'results/' + r.id)));
  snaps.forEach(s => { if (s) writes.push(h.wDelete(env, 'report_snapshots/' + s.id)); });
  await h.fsCommit(env, writes);                     // one atomic commit: the index appears exactly when the originals go
  return { pupilId, status: 'archived', results: rows.length, name: index.pupilName };
}

async function arcRun(ctx, body) {
  const { env, h, request } = ctx;
  const admin = await h.requireUser(env, request, ['admin']);
  h.rateLimit(request, 'archive-run', 120, 60 * 1000);
  const session = cleanText(body.session, 20);
  await guardSession(ctx, session);
  const ids = (Array.isArray(body.pupilIds) ? body.pupilIds : []).filter(validPupilId).slice(0, ARCHIVE_BATCH_MAX);
  if (!ids.length) throw new h.HttpError(400, 'No pupils were given.');

  const results = [];
  for (const pid of ids) {
    try { results.push(await archiveOne(ctx, admin.uid, pid, session)); }
    catch (e) { results.push({ pupilId: pid, status: 'failed', error: String(e && e.message || e).slice(0, 160) }); }
  }
  const done = results.filter(r => r.status === 'archived');
  if (done.length) {
    await audit(ctx, admin.uid, 'archive_reports', 'report_archive_index', session,
      { session, pupils: done.length, results: done.reduce((a, r) => a + r.results, 0) });
  }
  return ctx.json(200, { ok: true, results });
}

async function arcList(ctx, body) {
  const { env, h, request } = ctx;
  await h.requireUser(env, request, ['admin']);
  const session = cleanText(body.session, 20);
  if (!parseSession(session)) throw new h.HttpError(400, 'Choose a valid session.');
  const rows = await h.fsQuery(env, 'report_archive_index', [['session', session]]);
  const items = rows.map(r => ({
    pupilId: r.data.pupilId, pupilName: r.data.pupilName || '', admissionNo: r.data.admissionNo || '',
    className: r.data.className || '', terms: r.data.terms || [], bytes: r.data.bytes || 0,
    archivedAt: r.data.archivedAt instanceof Date ? r.data.archivedAt.toISOString() : null
  })).sort((a, b) => a.pupilName.localeCompare(b.pupilName));
  return ctx.json(200, { ok: true, items });
}

// Read one archive file from B2 and prove it is intact.
export async function readArchive(env, h, pupilId, session) {
  if (!validPupilId(pupilId) || !parseSession(session)) return null;
  const idx = await h.fsGet(env, 'report_archive_index/' + indexId(pupilId, session));
  if (!idx) return null;
  const res = await b2Get(env, idx.data.objectKey);
  if (res.status === 404) throw new h.HttpError(404, 'The archived report is missing from storage. Please contact the school.');
  if (!res.ok) throw new h.HttpError(502, 'Could not read the archived report.');
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (idx.data.sha256 && await sha256Hex(bytes) !== idx.data.sha256) {
    throw new h.HttpError(500, 'The archived report failed its integrity check. Please contact the school.');
  }
  return { index: idx.data, payload: JSON.parse(new TextDecoder().decode(bytes)) };
}

async function arcExport(ctx, body) {
  const { env, h, request } = ctx;
  await h.requireUser(env, request, ['admin']);
  const a = await readArchive(env, h, cleanText(body.pupilId, 130), cleanText(body.session, 20));
  if (!a) throw new h.HttpError(404, 'No archived report was found.');
  return ctx.json(200, { ok: true, archive: a.payload });
}

async function arcRestore(ctx, body) {
  const { env, h, request } = ctx;
  const admin = await h.requireUser(env, request, ['admin']);
  const pupilId = cleanText(body.pupilId, 130), session = cleanText(body.session, 20);
  const a = await readArchive(env, h, pupilId, session);
  if (!a) throw new h.HttpError(404, 'No archived report was found.');
  const writes = [];
  Object.keys(a.payload.terms || {}).forEach(t => {
    const part = a.payload.terms[t];
    (part.results || []).forEach(r => writes.push(h.wSet(env, 'results/' + r.id, fromJsonSafe(r.data))));
    if (part.snapshot) writes.push(h.wSet(env, 'report_snapshots/' + pupilId + '_' + encSession(session) + '_' + t, fromJsonSafe(part.snapshot)));
  });
  if (writes.length > 450) throw new h.HttpError(413, 'This record is too large to restore in one step.');
  writes.push(h.wDelete(env, 'report_archive_index/' + indexId(pupilId, session)));
  await h.fsCommit(env, writes);                      // the stored copy stays in Backblaze; archiving again just replaces it
  await audit(ctx, admin.uid, 'restore_archived_reports', 'report_archive_index', indexId(pupilId, session), { pupilId, session });
  return ctx.json(200, { ok: true });
}

async function arcAccess(ctx, pupilId) {
  const { env, h, request } = ctx;
  const user = await h.requireUser(env, request, ['admin', 'teacher', 'pupil']);
  if (user.role === 'pupil' && user.uid !== pupilId) throw new h.HttpError(403, 'You can only open your own reports.');
  return user;
}

async function arcReport(ctx, body) {
  const pupilId = cleanText(body.pupilId, 130), session = cleanText(body.session, 20);
  if (!validPupilId(pupilId) || !parseSession(session)) throw new ctx.h.HttpError(400, 'Invalid request.');
  await arcAccess(ctx, pupilId);
  ctx.h.rateLimit(ctx.request, 'archive-report', 90, 60 * 1000);
  const a = await readArchive(ctx.env, ctx.h, pupilId, session);
  if (!a) return ctx.json(200, { ok: true, found: false });
  return ctx.json(200, { ok: true, found: true, archive: a.payload });
}

async function arcSessions(ctx, body) {
  const pupilId = cleanText(body.pupilId, 130);
  if (!validPupilId(pupilId)) throw new ctx.h.HttpError(400, 'Invalid request.');
  await arcAccess(ctx, pupilId);
  const rows = await ctx.h.fsQuery(ctx.env, 'report_archive_index', [['pupilId', pupilId]]);
  return ctx.json(200, { ok: true, sessions: rows.map(r => ({ session: r.data.session, terms: r.data.terms || [] })) });
}

/* Used by the public result checker (worker/result-check.js). Never throws. */
export function archiveHelpers(h) {
  return {
    async periods(env, uid) {
      try {
        const rows = await h.fsQuery(env, 'report_archive_index', [['pupilId', uid]]);
        const out = [];
        rows.forEach(r => (r.data.terms || []).forEach(t => { if (TERMS.includes(t)) out.push({ session: r.data.session, term: t }); }));
        return out;
      } catch (e) { return []; }
    },
    async snapshot(env, uid, session, term) {
      try {
        const a = await readArchive(env, h, uid, session);
        const part = a && a.payload.terms && a.payload.terms[term];
        return part && part.snapshot ? fromJsonSafe(part.snapshot) : null;
      } catch (e) { return null; }
    }
  };
}
