// Server tests for announcements and web push. Run: node tests/announcements.js
// Uses an in-memory database and a fake push service; nothing goes to the internet.
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os');
const { webcrypto: wc } = require('crypto');
const { pathToFileURL } = require('url');

const root = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ann-'));
for (const f of ['push.js', 'announcements.js']) fs.copyFileSync(path.join(root, 'worker', f), path.join(tmp, f));
fs.writeFileSync(path.join(tmp, 'package.json'), '{"type":"module"}');

const store = new Map(); let tick = 1;
const put = (p, d) => store.set(p, { data: structuredClone(d), updateTime: 't' + tick++ });
const rows = c => [...store].filter(([k]) => k.startsWith(c + '/')).map(([k, r]) => ({ id: k.split('/')[1], data: structuredClone(r.data) }));
const get = (o, f) => f.split('.').reduce((a, k) => a && a[k], o);
class HttpError extends Error { constructor(s, m) { super(m); this.status = s; } }
let currentUser;
const d = {
  HttpError, rateLimit() {},
  requireUser: async (env, req, roles) => { if (roles && !roles.includes(currentUser.role)) throw new HttpError(403, 'no'); return currentUser; },
  fsGet: async (env, p) => store.has(p) ? { id: p.split('/')[1], ...structuredClone(store.get(p)) } : null,
  fsQuery: async (env, c, filters) => rows(c).filter(r => filters.every(([f, v]) => get(r.data, f) === v)),
  docBase: () => 'db', fromFields: x => x,
  wSet: (env, p, data, o = {}) => ({ op: 'set', p, data, o }),
  wUpdate: (env, p, data, updateTime) => ({ op: 'upd', p, data, updateTime }),
  wDelete: (env, p) => ({ delete: p, op: 'del', p }),
  fsCommit: async (env, writes) => {
    for (const w of writes) {
      if (w.op === 'set' && w.o.mustNotExist && store.has(w.p)) throw new Error('ALREADY_EXISTS');
      if (w.op === 'upd' && (!store.has(w.p) || (w.updateTime && store.get(w.p).updateTime !== w.updateTime))) throw new Error('FAILED_PRECONDITION');
    }
    for (const w of writes) {
      if (w.op === 'del') store.delete(w.p);
      else put(w.p, w.op === 'upd' ? { ...store.get(w.p).data, ...w.data } : w.data);
    }
  },
  fsFetch: async (env, url, init) => {
    const body = JSON.parse(init.body);
    if (url.endsWith(':batchGet')) return body.documents.map(p => store.has(p) ? { found: { name: p, fields: store.get(p).data } } : { missing: p });
    const q = body.structuredQuery;
    let out = rows(q.from[0].collectionId);
    const f = q.where && q.where.fieldFilter;
    if (f && f.op === 'EQUAL') out = out.filter(r => get(r.data, f.field.fieldPath) === f.value.stringValue);
    if (f && f.op === 'LESS_THAN_OR_EQUAL') out = out.filter(r => r.data[f.field.fieldPath] && r.data[f.field.fieldPath] <= new Date(f.value.timestampValue));
    if (q.orderBy) out.sort((a, b) => (a.data.createdAt - b.data.createdAt) * (q.orderBy[0].direction === 'DESCENDING' ? -1 : 1));
    return out.slice(0, q.limit || 1e9).map(r => ({ document: { name: r.id, fields: r.data } }));
  }
};

(async () => {
  const push = await import(pathToFileURL(path.join(tmp, 'push.js')));
  const ann = await import(pathToFileURL(path.join(tmp, 'announcements.js')));
  const b = push.bytesToB64u;

  // server keys
  const v = await wc.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const env = {
    VAPID_PUBLIC_KEY: b(await wc.subtle.exportKey('raw', v.publicKey)),
    VAPID_PRIVATE_KEY: JSON.stringify(await wc.subtle.exportKey('jwk', v.privateKey)), PUSH_BATCH: 4
  };

  // fake phones: each can decrypt what it is sent, exactly as a browser does
  const phones = new Map(), inbox = [], mode = new Map();
  async function phone(name, uid, role) {
    const kp = await wc.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const auth = wc.getRandomValues(new Uint8Array(16));
    const endpoint = 'https://fcm.googleapis.com/send/' + name;
    const sub = { endpoint, keys: { p256dh: b(await wc.subtle.exportKey('raw', kp.publicKey)), auth: b(auth) } };
    phones.set(endpoint, { kp, auth, name, pub: push.b64uToBytes(sub.keys.p256dh) });
    currentUser = { uid, role };
    await call('/push/subscribe', { subscription: sub });
    return sub;
  }
  const hmac = async (k, m) => new Uint8Array(await wc.subtle.sign('HMAC', await wc.subtle.importKey('raw', k, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), m));
  const cat = (...a) => new Uint8Array(Buffer.concat(a.map(x => Buffer.from(x))));
  global.fetch = async (url, init) => {
    const p = phones.get(url);
    if (mode.get(p.name)) return new Response('', { status: mode.get(p.name) });
    const body = new Uint8Array(init.body), salt = body.slice(0, 16), len = body[20];
    const asPub = body.slice(21, 21 + len), cipher = body.slice(21 + len);
    const asKey = await wc.subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const shared = new Uint8Array(await wc.subtle.deriveBits({ name: 'ECDH', public: asKey }, p.kp.privateKey, 256));
    const ikm = await hmac(await hmac(p.auth, shared), cat(Buffer.from('WebPush: info\0'), p.pub, asPub, [1]));
    const prk = await hmac(salt, ikm);
    const key = (await hmac(prk, cat(Buffer.from('Content-Encoding: aes128gcm\0'), [1]))).slice(0, 16);
    const iv = (await hmac(prk, cat(Buffer.from('Content-Encoding: nonce\0'), [1]))).slice(0, 12);
    const plain = new Uint8Array(await wc.subtle.decrypt({ name: 'AES-GCM', iv },
      await wc.subtle.importKey('raw', key, 'AES-GCM', false, ['decrypt']), cipher));
    // server signature must verify with the public key
    const [, t] = init.headers.Authorization.match(/t=([^,]+)/);
    const [h, c, s] = t.split('.');
    assert(await wc.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, v.publicKey, push.b64uToBytes(s), Buffer.from(h + '.' + c)));
    inbox.push({ to: p.name, ttl: init.headers.TTL, ...JSON.parse(Buffer.from(plain.slice(0, -1)).toString()) });
    return new Response('', { status: 201 });
  };
  const call = (p, body) => ann.handleAnnouncements(env, {}, body, d, p);
  const admin = () => { currentUser = { uid: 'boss', role: 'admin' }; };
  let n = 0;
  const publish = extra => { admin(); return call('/announcements/publish', { requestId: 'request000000000' + (++n), title: 'PTA meeting', content: 'Friday at 10am.', channel: 'both', audience: 'all', ...extra }); };
  const rejects = (promise, re) => assert.rejects(promise, e => re.test(e.message));

  put('teachers/t1', { name: 'Mrs A' });
  put('pupils/p1', { class: { id: 'c1' } });
  put('pupils/p2', { class: { id: 'c2' } });
  put('pupils/gone', { class: { id: 'c1' }, status: 'alumni' });

  // nobody subscribed yet: phone-only is refused, both still reaches the portal
  await rejects(publish({ channel: 'phone' }), /Nobody/);
  assert.equal((await publish({ channel: 'both' })).devices, 0);
  store.delete('announcements/request0000000002');

  const t1 = await phone('t1', 't1', 'teacher');
  await phone('p1a', 'p1', 'pupil'); await phone('p1b', 'p1', 'pupil');
  await phone('p2', 'p2', 'pupil'); await phone('gone', 'gone', 'pupil');
  currentUser = { uid: 'p1', role: 'pupil' };
  await rejects(call('/push/subscribe', { subscription: { endpoint: 'https://evil.example/x', keys: t1.keys } }), /unusable/);
  await call('/push/unsubscribe', { endpoint: t1.endpoint });          // not their device: ignored
  assert.equal(rows('push_subscriptions').length, 5);

  // word limits
  const long = 'word '.repeat(31).trim();
  await rejects(publish({ channel: 'phone', content: long }), /phone message is too long/);
  await rejects(publish({ channel: 'both', phoneText: long }), /phone message is too long/);
  await rejects(publish({ channel: 'portal', content: 'w '.repeat(601) }), /too long/);
  await rejects(publish({ channel: 'phone', title: 'x'.repeat(66) }), /title is too long/);
  await rejects(publish({ audience: 'user:../x' }), /who should receive/);

  // portal letters (and "both" with no own wording) say a message is waiting, never the letter itself
  put('teachers/t1', { name: 'Mrs Amina Bello' });
  put('pupils/p1', { class: { id: 'c1' }, firstName: 'Aisha', name: 'Aisha Musa' });
  put('pupils/p2', { class: { id: 'c2' }, name: 'Bola Ade' });
  const names = { t1: 'Mrs Amina Bello', p1a: 'Aisha', p1b: 'Aisha', p2: 'Bola' };
  let named = 0, plain = 0;
  for (const channel of ['portal', 'both', 'portal', 'both', 'portal', 'both']) {
    inbox.length = 0;
    await publish({ channel, content: long, title: 'x'.repeat(100) });
    assert.equal(inbox.length, 4);
    for (const m of inbox) {
      assert.equal(m.title, 'Fahmid School');
      assert(/Tap to open it\.$/.test(m.body) && !m.body.includes('word'), m.body);
      if (m.body.includes(names[m.to])) named++; else { plain++; assert(!/Aisha|Bola|Amina/.test(m.body)); }
    }
  }
  assert(named > 0 && plain > 0, 'some alerts use the name and some do not');

  // long letter to both with a short phone message
  inbox.length = 0;
  const r = await publish({ channel: 'both', content: long, phoneText: 'Please read the new letter.' });
  assert.equal(r.devices, 4);                                     // departed pupil skipped
  assert.equal(inbox.length, 4);
  assert(inbox.every(m => m.body.endsWith('Please read the new letter.')));
  assert.equal(inbox.find(m => m.to === 't1').url, '/teacher.html?announcement=' + r.id);
  assert.equal(store.has('push_jobs/' + r.id), false);
  assert.equal(store.get('announcements/' + r.id).data.push.status, 'done');

  // the same request twice sends once
  inbox.length = 0; n--;
  assert.equal((await publish({})).duplicate, true);
  assert.equal(inbox.length, 0);

  // targeting
  const who = async audience => { inbox.length = 0; await publish({ channel: 'phone', audience }); return inbox.map(m => m.to).sort().join(); };
  assert.equal(await who('teachers'), 't1');
  assert.equal(await who('pupils'), 'p1a,p1b,p2');
  assert.equal(await who('class:c1'), 'p1a,p1b');
  assert.equal(await who('user:p2'), 'p2');
  assert.equal(await who('user:t1'), 't1');
  await rejects(who('user:gone'), /Nobody/);

  // batching: more phones than one batch, the cron finishes the job
  for (let i = 0; i < 6; i++) await phone('x' + i, 'p2', 'pupil');
  inbox.length = 0; mode.set('p1a', 410); mode.set('p1b', 503);
  const big = await publish({ channel: 'both', priority: 'urgent' });
  assert.equal(big.devices, 10);
  assert(store.has('push_jobs/' + big.id));
  for (let i = 0; i < 6; i++) await ann.runAnnouncementCron(env, d, Date.UTC(2026, 0, 1, 0, 1));
  assert.equal(store.has('push_jobs/' + big.id), false);
  assert.equal(inbox.length, 8);
  assert.equal(new Set(inbox.map(m => m.to)).size, 8, 'nobody gets it twice');
  assert(inbox[0].title.startsWith('URGENT: '));
  assert.deepEqual(store.get('announcements/' + big.id).data.push, { status: 'done', total: 10, sent: 8, failed: 2 });
  assert.equal(rows('push_subscriptions').length, 10, 'dead device removed, temporary failure kept');
  mode.clear();

  // deleting an announcement stops what is still waiting
  const del = await publish({ channel: 'both' });
  store.delete('announcements/' + del.id); inbox.length = 0;
  await ann.runAnnouncementCron(env, d, Date.UTC(2026, 0, 1, 0, 1));
  assert.equal(inbox.length, 0); assert.equal(store.has('push_jobs/' + del.id), false);

  // feed: only your own letters, phone-only hidden unless its alert was tapped, read state remembered
  store.forEach((v2, k) => { if (k.startsWith('announcements/')) store.delete(k); });
  const mine = await publish({ channel: 'portal', audience: 'class:c1' });
  await publish({ channel: 'portal', audience: 'teachers' });
  await publish({ channel: 'portal', audience: 'user:p2' });
  const quiet = await publish({ channel: 'phone', audience: 'class:c1' });
  currentUser = { uid: 'p1', role: 'pupil' };
  let feed = (await call('/announcements/feed', {})).items;
  assert.deepEqual(feed.map(x => x.id), [mine.id]);
  assert.equal((await call('/announcements/feed', { openId: quiet.id })).items.length, 2);
  await call('/announcements/read', { ids: [mine.id] });
  assert.equal((await call('/announcements/feed', {})).items[0].read, true);
  await rejects(call('/announcements/publish', {}), /no/);

  // expired announcements are cleared on the hour
  put('announcements/old', { expiresAt: new Date(Date.now() - 1000), createdAt: new Date() });
  await ann.runAnnouncementCron(env, d, Date.UTC(2026, 0, 1, 1, 0));
  assert.equal(store.has('announcements/old'), false);

  console.log('All announcement and push tests passed.');
})().catch(e => { console.error(e); process.exit(1); });
