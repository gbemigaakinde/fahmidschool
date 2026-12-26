/**
 * Announcements (server only).
 *
 *   POST /announcements/publish   admin: save an announcement and queue phone alerts
 *   POST /announcements/reach     admin: how many phones would receive it
 *   POST /announcements/feed      teacher/pupil: the letters meant for this person
 *   POST /announcements/read      teacher/pupil: remember which letters were read
 *   POST /push/public-key         teacher/pupil: the public VAPID key
 *   POST /push/subscribe          teacher/pupil: turn phone alerts on for this device
 *   POST /push/unsubscribe        teacher/pupil: turn them off for this device
 *   POST /push/test               teacher/pupil: send a test alert to this device
 *
 * Every letter sent to the portal also alerts the recipient's phone. The alert says a
 * message is waiting, unless the admin typed a short phone message of their own.
 * Some alerts greet the person by name (pupil: first name, teacher: full name).
 *
 * Phone alerts are sent in small batches (to stay inside Cloudflare's free limits).
 * The first batch goes at once; the every-minute cron job sends the rest.
 *
 * Firestore collections written only by this server:
 *   push_subscriptions, push_jobs, announcement_reads
 */
import { sendPush, validSubscription, pushConfigured } from './push.js';

// Keep these numbers the same as ANNOUNCE_LIMITS in js/admin.js
export const LIMITS = {
  phoneWords: 30, phoneChars: 180, phoneTitleChars: 65,
  portalWords: 600, portalChars: 6000, portalTitleChars: 120
};
const DEFAULT_BATCH = 20;
const MAX_TRIES = 3;
const LEASE_MS = 2 * 60 * 1000;
const JOB_MAX_AGE_MS = 24 * 3600 * 1000;
const PEOPLE = ['teacher', 'pupil'];

// Wording for "there is a letter on your portal". Some carry the person's name, some do not.
const NOTICES = [
  () => 'Fahmid School has a message for you on your portal. Tap to open it.',
  n => n + ', Fahmid School has a message for you on your portal. Tap to open it.',
  n => 'Hello ' + n + ', there is a new message from Fahmid School on your portal. Tap to open it.'
];
const pupilName = p => String(p.firstName || String(p.name || '').trim().split(/\s+/)[0] || '').trim().slice(0, 40);
const teacherName = t => String(t.name || '').trim().slice(0, 60);

// The same person and announcement always give the same wording, so a retry never looks like a new alert.
function pick(seed, count) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return (h >>> 7) % count;
}

export function alertBody(message, name, seed) {
  if (message) return name && pick(seed, 2) ? 'Hello ' + name + '.\n' + message : message;
  return NOTICES[name ? pick(seed, NOTICES.length) : 0](name);
}

export const countWords = t => (String(t || '').trim().match(/\S+/g) || []).length;
const text = (v, max) => String(v == null ? '' : v).replace(/\r\n/g, '\n').trim().slice(0, max);
const isId = v => /^[A-Za-z0-9_-]{1,128}$/.test(v);
const validAudience = a => a === 'all' || a === 'teachers' || a === 'pupils' ||
  (/^(class|user):/.test(a) && isId(a.slice(a.indexOf(':') + 1)));
const departed = p => p.status === 'alumni' || p.isActive === false;
const classIdOf = p => (p && p.class && typeof p.class === 'object' && p.class.id) || null;

async function sha(value) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
}

/* ───────────── database helpers ───────────── */

async function query(env, d, collection, opts) {
  const q = Object.assign({ from: [{ collectionId: collection }] }, opts);
  const r = await d.fsFetch(env, d.docBase(env) + ':runQuery',
    { method: 'POST', body: JSON.stringify({ structuredQuery: q }) });
  return (Array.isArray(r) ? r : []).filter(x => x.document).map(x => ({
    id: x.document.name.split('/').pop(), data: d.fromFields(x.document.fields || {})
  }));
}
const fields = names => ({ fields: names.map(f => ({ fieldPath: f })) });

/* ───────────── who receives it ───────────── */

// Device ids (push_subscriptions) for an audience, and the names used to greet their owners.
// People who have left the school are skipped.
async function targetsFor(env, d, audience) {
  const select = fields(['uid', 'role']);
  const names = {};
  if (audience.startsWith('user:')) {
    const uid = audience.slice(5);
    const [subs, pupil, teacher] = await Promise.all([
      d.fsQuery(env, 'push_subscriptions', [['uid', uid]], 50, ['uid', 'role']),
      d.fsGet(env, 'pupils/' + uid), d.fsGet(env, 'teachers/' + uid)
    ]);
    const active = teacher || (pupil && !departed(pupil.data));
    if (!active || !subs.length) return { ids: [], names };
    names[uid] = teacher ? teacherName(teacher.data) : pupilName(pupil.data);
    return { ids: subs.map(s => s.id), names };
  }
  const role = audience === 'teachers' ? 'teacher'
    : (audience === 'pupils' || audience.startsWith('class:')) ? 'pupil' : null;
  const where = role ? { where: { fieldFilter: { field: { fieldPath: 'role' }, op: 'EQUAL', value: { stringValue: role } } } } : {};
  const subs = await query(env, d, 'push_subscriptions', Object.assign({ select }, where));
  if (!subs.length) return { ids: [], names };

  const [pupils, teachers] = await Promise.all([
    role === 'teacher' ? [] : query(env, d, 'pupils', { select: fields(['class', 'status', 'isActive', 'name', 'firstName']) }),
    role === 'pupil' ? [] : query(env, d, 'teachers', { select: fields(['name']) })
  ]);
  const classId = audience.startsWith('class:') ? audience.slice(6) : null;
  const allowed = new Map(teachers.map(t => [t.id, teacherName(t.data)]));
  pupils.forEach(p => {
    if (!departed(p.data) && (!classId || classIdOf(p.data) === classId)) allowed.set(p.id, pupilName(p.data));
  });
  const mine = subs.filter(s => allowed.has(s.data.uid));
  mine.forEach(s => { names[s.data.uid] = allowed.get(s.data.uid); });
  return { ids: mine.map(s => s.id), names };
}

/* ───────────── sending queue ───────────── */

async function processJob(env, d, jobId, budget) {
  const job = await d.fsGet(env, 'push_jobs/' + jobId);
  if (!job) return 0;
  const j = job.data;
  if (j.leaseUntil && j.leaseUntil > new Date()) return 0;           // another run is busy with it
  try {
    await d.fsCommit(env, [d.wUpdate(env, 'push_jobs/' + jobId,
      { leaseUntil: new Date(Date.now() + LEASE_MS) }, job.updateTime)]);
  } catch (e) { return 0; }                                           // someone else got there first

  const ann = await d.fsGet(env, 'announcements/' + jobId);
  const now = Date.now();
  if (!ann || (j.expiresAt && j.expiresAt <= now) || now - j.createdAt > JOB_MAX_AGE_MS) {
    const writes = [d.wDelete(env, 'push_jobs/' + jobId)];
    if (ann) writes.push(d.wUpdate(env, 'announcements/' + jobId,
      { push: { status: 'stopped', total: j.total, sent: j.sent, failed: j.total - j.sent } }));
    await d.fsCommit(env, writes);
    return 0;
  }

  const ids = j.pending.slice(0, budget);
  const rows = await d.fsFetch(env, d.docBase(env) + ':batchGet', {
    method: 'POST',
    body: JSON.stringify({ documents: ids.map(id => d.wDelete(env, 'push_subscriptions/' + id).delete) })
  });
  const subs = new Map(rows.filter(r => r.found).map(r =>
    [r.found.name.split('/').pop(), d.fromFields(r.found.fields || {})]));

  const ttl = Math.max(60, Math.min(3 * 86400,
    j.expiresAt ? Math.floor((j.expiresAt - now) / 1000) : 3 * 86400));
  const options = { ttl, urgency: j.priority === 'normal' ? 'normal' : 'high' };

  let sent = j.sent, failed = j.failed;
  const retry = [], writes = [], tries = Object.assign({}, j.tries);
  await Promise.all(ids.map(async id => {
    const sub = subs.get(id);
    if (!sub) { failed++; return; }
    const url = (sub.role === 'teacher' ? '/teacher.html' : '/pupil.html') + '?announcement=' + jobId;
    const result = await sendPush(env, sub,
      { title: j.title, body: alertBody(j.body, (j.names || {})[sub.uid], jobId + sub.uid), url, tag: 'ann-' + jobId, priority: j.priority }, options);
    if (result === 'sent') sent++;
    else if (result === 'retry' && (tries[id] || 0) + 1 < MAX_TRIES) { tries[id] = (tries[id] || 0) + 1; retry.push(id); }
    else {
      failed++;
      if (result === 'gone') writes.push(d.wDelete(env, 'push_subscriptions/' + id));
    }
  }));

  const pending = j.pending.slice(ids.length).concat(retry);
  writes.push(pending.length
    ? d.wUpdate(env, 'push_jobs/' + jobId, { pending, tries, sent, failed, leaseUntil: new Date(0) })
    : d.wDelete(env, 'push_jobs/' + jobId));
  writes.push(d.wUpdate(env, 'announcements/' + jobId,
    { push: { status: pending.length ? 'sending' : 'done', total: j.total, sent, failed } }));
  await d.fsCommit(env, writes);
  return ids.length;
}

/** Runs from the cron job: sends waiting alerts, and once an hour removes expired announcements. */
export async function runAnnouncementCron(env, d, scheduledTime) {
  if (pushConfigured(env)) {
    let budget = Number(env.PUSH_BATCH) || DEFAULT_BATCH;
    const jobs = await query(env, d, 'push_jobs',
      { select: fields(['createdAt']), orderBy: [{ field: { fieldPath: 'createdAt' } }], limit: 3 });
    for (const job of jobs) {
      if (budget <= 0) break;
      budget -= await processJob(env, d, job.id, budget);
    }
  }
  if (new Date(scheduledTime || Date.now()).getUTCMinutes() === 0) {
    const old = await query(env, d, 'announcements', {
      where: { fieldFilter: { field: { fieldPath: 'expiresAt' }, op: 'LESS_THAN_OR_EQUAL', value: { timestampValue: new Date().toISOString() } } },
      select: fields(['expiresAt']), limit: 100
    });
    if (old.length) await d.fsCommit(env, old.flatMap(a =>
      [d.wDelete(env, 'announcements/' + a.id), d.wDelete(env, 'push_jobs/' + a.id)]));
  }
}

/* ───────────── routes ───────────── */

async function publish(env, request, body, d, ctx) {
  const user = await d.requireUser(env, request, ['admin']);
  const bad = m => { throw new d.HttpError(400, m); };

  const channel = ['portal', 'phone', 'both'].includes(body.channel) ? body.channel : bad('Choose where to send it.');
  const audience = validAudience(String(body.audience)) ? body.audience : bad('Choose who should receive it.');
  const priority = ['normal', 'important', 'urgent'].includes(body.priority) ? body.priority : 'normal';
  const title = text(body.title, 1000), content = text(body.content, 20000);
  if (!title || !content) bad('Title and content are required.');

  // What the phone shows: the admin's own short message, or (empty) the "message on your portal" notice.
  const phoneText = channel === 'phone' ? content : channel === 'both' ? text(body.phoneText, 2000) : '';
  const ownWords = !!phoneText;              // the title is only shown on phones along with own words
  const titleMax = ownWords ? LIMITS.phoneTitleChars : LIMITS.portalTitleChars;
  if (title.length > titleMax) bad('The title is too long (' + titleMax + ' characters at most).');
  if (channel !== 'phone' && (countWords(content) > LIMITS.portalWords || content.length > LIMITS.portalChars)) {
    bad('The content is too long (' + LIMITS.portalWords + ' words at most).');
  }
  if (countWords(phoneText) > LIMITS.phoneWords || phoneText.length > LIMITS.phoneChars) {
    bad('The phone message is too long (' + LIMITS.phoneWords + ' words and ' + LIMITS.phoneChars + ' characters at most).');
  }
  // A portal letter is still published if alerts are not set up; anything promising a phone message is not.
  const configured = pushConfigured(env);
  if (channel !== 'portal' && !configured) bad('Phone alerts are not set up on the server yet (VAPID keys are missing).');

  let expiresAt = null;
  if (body.expiresAt) {
    expiresAt = new Date(body.expiresAt);
    if (isNaN(expiresAt) || expiresAt <= new Date()) bad('The expiry date must be in the future.');
  }

  // The same form sent twice (double tap, weak network) must not create two announcements.
  const id = /^[A-Za-z0-9]{16,40}$/.test(body.requestId || '') ? body.requestId : bad('Please reload the page and try again.');
  const existing = await d.fsGet(env, 'announcements/' + id);
  if (existing) return { ok: true, id, duplicate: true, devices: (existing.data.push && existing.data.push.total) || 0 };

  const { ids: targets, names } = configured ? await targetsFor(env, d, audience) : { ids: [], names: {} };
  if (channel === 'phone' && !targets.length) {
    throw new d.HttpError(409, 'Nobody in this group has turned on phone alerts yet, so nothing was sent. Choose "Portal" or "Portal and phone".');
  }

  const now = new Date();
  const record = { title, content, targetAudience: audience, priority, channel, createdAt: now, createdBy: user.uid };
  if (expiresAt) record.expiresAt = expiresAt;
  if (phoneText) record.phoneText = phoneText;
  if (configured) {
    record.push = { status: targets.length ? 'sending' : 'done', total: targets.length, sent: 0, failed: 0 };
  }
  const writes = [d.wSet(env, 'announcements/' + id, record, { mustNotExist: true })];
  if (targets.length) {
    writes.push(d.wSet(env, 'push_jobs/' + id, {
      pending: targets, tries: {}, total: targets.length, sent: 0, failed: 0, leaseUntil: new Date(0),
      createdAt: now, expiresAt, names, title: (priority === 'urgent' ? 'URGENT: ' : '') + (ownWords ? title : 'Fahmid School'),
      body: phoneText, priority
    }));
  }
  await d.fsCommit(env, writes);

  if (targets.length) {
    const first = processJob(env, d, id, Number(env.PUSH_BATCH) || DEFAULT_BATCH)
      .catch(e => console.warn('First push batch failed (the cron will retry):', e.message));
    if (ctx && ctx.waitUntil) ctx.waitUntil(first); else await first;
  }
  return { ok: true, id, devices: targets.length };
}

async function feed(env, request, body, d) {
  const user = await d.requireUser(env, request, PEOPLE);
  const keys = new Set(['all', user.role === 'teacher' ? 'teachers' : 'pupils', 'user:' + user.uid]);
  const [rows, reads, pupil] = await Promise.all([
    query(env, d, 'announcements', { orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }], limit: 60 }),
    d.fsGet(env, 'announcement_reads/' + user.uid),
    user.role === 'pupil' ? d.fsGet(env, 'pupils/' + user.uid) : null
  ]);
  const classId = pupil && classIdOf(pupil.data);
  if (classId) keys.add('class:' + classId);
  const read = new Set((reads && reads.data.ids) || []);
  const now = new Date();

  const items = rows.filter(r => {
    const a = r.data;
    if (!keys.has(a.targetAudience || 'all')) return false;
    if (a.expiresAt && a.expiresAt <= now) return false;
    return a.channel !== 'phone' || r.id === body.openId;   // phone-only shows only when its alert is tapped
  }).map(r => ({
    id: r.id, title: r.data.title || '', content: r.data.content || '', priority: r.data.priority || 'normal',
    audience: String(r.data.targetAudience || 'all').split(':')[0],
    createdAt: r.data.createdAt ? r.data.createdAt.toISOString() : null,
    read: read.has(r.id)
  }));
  return { ok: true, items };
}

async function markRead(env, request, body, d) {
  const user = await d.requireUser(env, request, PEOPLE);
  const add = (Array.isArray(body.ids) ? body.ids : []).filter(x => typeof x === 'string' && isId(x)).slice(0, 60);
  const doc = await d.fsGet(env, 'announcement_reads/' + user.uid);
  const ids = Array.from(new Set([...((doc && doc.data.ids) || []), ...add])).slice(-200);
  await d.fsCommit(env, [d.wSet(env, 'announcement_reads/' + user.uid, { ids })]);
  return { ok: true };
}

async function subscribe(env, request, body, d) {
  const user = await d.requireUser(env, request, PEOPLE);
  const sub = body.subscription;
  if (!sub || !validSubscription(sub)) throw new d.HttpError(400, 'This browser sent an unusable notification address.');
  // One record per device: whoever signed in last on a shared phone owns it.
  await d.fsCommit(env, [d.wSet(env, 'push_subscriptions/' + await sha(sub.endpoint), {
    uid: user.uid, role: user.role, endpoint: sub.endpoint,
    p256dh: sub.keys.p256dh, auth: sub.keys.auth, updatedAt: new Date()
  })]);
  return { ok: true };
}

async function ownSubscription(env, request, body, d) {
  const user = await d.requireUser(env, request, PEOPLE);
  const path = 'push_subscriptions/' + await sha(String(body.endpoint || ''));
  const doc = await d.fsGet(env, path);
  return { path, doc: doc && doc.data.uid === user.uid ? doc : null };
}

export async function handleAnnouncements(env, request, body, d, path, ctx) {
  switch (path) {
    case '/announcements/publish': return publish(env, request, body, d, ctx);
    case '/announcements/reach': {
      await d.requireUser(env, request, ['admin']);
      if (!validAudience(String(body.audience))) throw new d.HttpError(400, 'Choose who should receive it.');
      return { ok: true, configured: pushConfigured(env), devices: (await targetsFor(env, d, body.audience)).ids.length };
    }
    case '/announcements/feed': return feed(env, request, body, d);
    case '/announcements/read': return markRead(env, request, body, d);
    case '/push/public-key':
      await d.requireUser(env, request, PEOPLE);
      return { ok: true, key: pushConfigured(env) ? env.VAPID_PUBLIC_KEY : null };
    case '/push/subscribe': return subscribe(env, request, body, d);
    case '/push/unsubscribe': {
      const { path: p, doc } = await ownSubscription(env, request, body, d);
      if (doc) await d.fsCommit(env, [d.wDelete(env, p)]);
      return { ok: true };
    }
    case '/push/test': {
      d.rateLimit(request, 'push-test', 5, 60 * 1000);
      const { doc } = await ownSubscription(env, request, body, d);
      if (!doc) throw new d.HttpError(404, 'This phone is not registered for alerts. Turn them off and on again.');
      const result = await sendPush(env, doc.data, {
        title: 'Fahmid School', body: 'Phone alerts are working on this device.',
        url: doc.data.role === 'teacher' ? '/teacher.html' : '/pupil.html', tag: 'fahmid-test', priority: 'normal'
      }, { ttl: 60, urgency: 'high' });
      if (result !== 'sent') throw new d.HttpError(502, 'The test alert could not be delivered. Please try again.');
      return { ok: true };
    }
    default: throw new d.HttpError(404, 'Not found');
  }
}
