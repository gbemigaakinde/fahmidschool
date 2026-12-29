// Tests for the faster promotion: same records as before, everything prepared before any pupil
// moves, and a failure part way leaves nothing moved and can be retried.
// Run: node tests/promotion-speed.js
// Runs executePromotion + syncPupils from js/admin.js and the finance code of worker/index.js.
const fs = require('fs'), path = require('path'), assert = require('assert');
const root = process.env.ROOT || path.join(__dirname, '..');

// ---------- in-memory Firestore ----------
const store = new Map(); let tick = 1;
const put = (p, d) => store.set(p, { data: JSON.parse(JSON.stringify(d)), updateTime: 't' + (tick++) });
const getDoc = p => store.get(p);
const reset = () => { store.clear(); tick = 1; };

// compat-style db for finance.js
global.window = global;
global.db = {
  collection(c) {
    const q = { filters: [] };
    const api = {
      doc(id) { return { async get() { const r = getDoc(c + '/' + id); return { exists: !!r, id, data: () => r && JSON.parse(JSON.stringify(r.data)) }; } }; },
      where(f, op, v) { if (op === 'in') assert.ok(v.length <= 30, 'Firestore allows 30 values in "in"'); q.filters.push([f, v, op]); return api; },
      orderBy() { return api; },
      async get() {
        const docs = [...store.entries()].filter(([k]) => k.startsWith(c + '/') && k.split('/').length === 2)
          .filter(([, r]) => q.filters.every(([f, v, op]) => { const x = f.split('.').reduce((o, k) => o && o[k], r.data); return op === 'in' ? v.includes(x) : x === v; }))
          .map(([k, r]) => ({ id: k.split('/')[1], data: () => JSON.parse(JSON.stringify(r.data)) }));
        return { docs, size: docs.length, forEach: fn => docs.forEach(fn) };
      }
    };
    return api;
  }
};
eval(fs.readFileSync(path.join(root, 'js/finance.js'), 'utf8').replace("'use strict';", '') + '\n;global.finance = finance;');

// ---------- worker finance code on the same store ----------
class HttpError extends Error { constructor(s, m) { super(m); this.status = s; } }
const wsrc = fs.readFileSync(path.join(root, 'worker/index.js'), 'utf8').split('\n');
const start = wsrc.findIndex(l => l.includes('Fees and payments ─'));
const end = wsrc.findIndex(l => l.includes('Teacher and pupil accounts ─'));
const code = wsrc.slice(start, end).join('\n');
const W = new Function('deps', `
  const { fsGet, fsQuery, fsCommit, runTransaction, wSet, wUpdate, HttpError, requireUser, str } = deps; const rateLimit = () => {};
  const MAX_CHAIN = 15, MAX_PAYMENT = 100000000, TERM_NAMES = ['First Term','Second Term','Third Term'];
  ${code}
  return { financePayment, financeSync, outstanding, arrearsFor, adjustedFee, isEnrolled };`);
const wSet = (env, p, data, o) => ({ op: 'set', p, data, o: o || {} });
const wUpdate = (env, p, data, ut) => ({ op: 'update', p, data, ut });
const apply = writes => {
  for (const w of writes) { // validate all first (atomic)
    const cur = getDoc(w.p);
    if (w.o && w.o.mustNotExist && cur) { const e = new Error('exists'); e.alreadyExists = true; e.aborted = true; throw e; }
    if (w.op === 'update' && !cur) throw new Error('missing');
    if (w.op === 'update' && w.ut && cur.updateTime !== w.ut) { const e = new Error('aborted'); e.aborted = true; throw e; }
  }
  for (const w of writes) {
    const cur = getDoc(w.p);
    const merged = (w.op === 'update' || (w.o && w.o.merge)) && cur ? { ...cur.data, ...w.data } : w.data;
    put(w.p, JSON.parse(JSON.stringify(merged, (k, v) => v instanceof Date ? v.toISOString() : v)));
  }
};
const deps = {
  fsGet: async p => { const r = getDoc(p); return r ? { id: p.split('/').pop(), data: JSON.parse(JSON.stringify(r.data)), updateTime: r.updateTime } : null; },
  fsQuery: async (env, c, filters) => [...store.entries()].filter(([k]) => k.startsWith(c + '/'))
    .filter(([, r]) => filters.every(([f, v]) => r.data[f] === v)).map(([k, r]) => ({ id: k.split('/')[1], data: JSON.parse(JSON.stringify(r.data)), updateTime: r.updateTime })),
  fsCommit: async (env, writes) => apply(writes),
  runTransaction: async (env, fn) => { const r = await fn('txn'); apply(r.writes); return r.value; },
  wSet, wUpdate, HttpError, requireUser: async () => ({ uid: 'admin1', email: 'a@x.com' }),
  str: (v, m) => String(v == null ? '' : v).trim().slice(0, m)
};
// route fsGet(env,path,txn) signature
const origGet = deps.fsGet; deps.fsGet = (env, p) => origGet(p);
const worker = W(deps);

// ---------- helpers ----------
let SETTINGS = { session: '2025/2026', term: 'First Term' };
const setTerm = (session, term) => { SETTINGS = { session, term }; put('settings/current', SETTINGS); };
const seedFee = (cls, total) => put('fee_structures/fee_' + cls, { total });
const seedPupil = (id, o = {}) => put('pupils/' + id, { name: id, class: { id: 'c1', name: 'Primary 1' }, admissionSession: '2025/2026', admissionTerm: 'First Term', ...o });
const pay = (id, amt, session = SETTINGS.session, term = SETTINGS.term) =>
  worker.financePayment({}, {}, { pupilId: id, session, term, amountPaid: amt });
const sync = (ids, mode = 'rollover') => worker.financeSync({}, {}, { pupilIds: ids, mode });
const view = (id, s = SETTINGS.session, t = SETTINGS.term) => finance.calculateCurrentOutstanding(id, s, t);
// Pull the worker's own view of the same position and demand it matches finance.js
async function both(id, s = SETTINGS.session, t = SETTINGS.term) {
  const a = await view(id, s, t);
  const p = (await deps.fsGet({}, 'pupils/' + id)).data;
  const w = await worker.outstanding({}, id, p, s, t, 0);
  for (const k of ['amountDue', 'arrears', 'totalDue', 'totalPaid', 'balance'])
    assert.strictEqual(a[k] || 0, w[k] || 0, `admin/pupil view vs worker mismatch on ${k} for ${id} ${s} ${t}: ${a[k]} vs ${w[k]}`);
  return a;
}

// ---------- the parts of Firestore that the promotion itself uses ----------
const copy = o => JSON.parse(JSON.stringify(o));
const readOne = p => { const r = getDoc(p); return { exists: !!r, id: p.split('/')[1], data: () => r && copy(r.data) }; };
let trips = { pupilReads: 0, batches: 0 }, failBatch = false;
function save(p, changes, merge) {
  const out = merge && getDoc(p) ? copy(getDoc(p).data) : {};
  for (const [key, value] of Object.entries(changes)) {
    const keys = key.split('.'); let o = out;
    while (keys.length > 1) { const k = keys.shift(); o = o[k] = { ...o[k] }; }
    o[keys[0]] = value && value.union ? (o[keys[0]] || []).concat(value.union) : value;
  }
  put(p, out);
}
const ref = p => ({ path: p, async get() { if (p.startsWith('pupils/')) trips.pupilReads++; return readOne(p); }, async update(d) { save(p, d, true); } });
const appDb = {
  collection(c) {
    return {
      doc: id => ref(c + '/' + id),
      where(field, op, ids) {
        assert.ok(ids.length <= 30, 'Firestore allows 30 values in "in"');
        return { async get() {
          if (c === 'pupils') trips.pupilReads++;
          return { docs: ids.map(id => readOne(c + '/' + id)).filter(d => d.exists), metadata: { fromCache: false } };
        } };
      }
    };
  },
  batch() {
    const writes = [];
    return {
      update: (r, d) => writes.push([r.path, d, true]), set: (r, d, o) => writes.push([r.path, d, o && o.merge]),
      async commit() { trips.batches++; if (failBatch) throw new Error('network lost'); writes.forEach(w => save(...w)); }
    };
  },
  async runTransaction(fn) {
    const writes = [];
    await fn({ get: r => r.get(), update: (r, d) => writes.push([r.path, d, true]) });
    writes.forEach(w => save(...w));
  }
};
const firebase = { firestore: Object.assign(() => appDb, {
  FieldValue: { serverTimestamp: () => 'now', arrayUnion: (...union) => ({ union }) },
  Timestamp: { now: () => 'now' }, FieldPath: { documentId: () => 'id' }
}) };

// Server calls take a varying time, so calls that run together finish out of order.
const api = { calls: 0, running: 0, most: 0, failOn: 0 };
window.FahmidAPI = { async post(route, body) {
  assert.strictEqual(route, '/finance/sync');
  assert.ok(body.pupilIds.length <= 4);
  const n = ++api.calls; api.most = Math.max(api.most, ++api.running);
  try {
    await new Promise(r => setTimeout(r, n === api.failOn ? 1 : 10 + (n * 7) % 20));
    if (n === api.failOn) throw new Error('Could not reach the school server.');
    return await worker.financeSync({}, {}, copy(body));
  } finally { api.running--; }
} };
const moved = () => [...store].filter(([k, r]) => k.startsWith('pupils/') && r.data.lastPromotionId).length;
let locked = [];
window.ReportFreeze = { async ensureSessionFrozen(ids) {
  assert.strictEqual(moved(), 0, 'report cards must be locked before anyone moves');
  await new Promise(r => setTimeout(r, 40));
  assert.strictEqual(moved(), 0, 'no pupil may move while report cards are still being locked');
  locked = ids; return { failed: 0 };
} };
window.getCurrentSettings = async () => copy(SETTINGS);
window.showToast = () => {};

const admin = fs.readFileSync(path.join(root, 'js/admin.js'), 'utf8');
const piece = (from, to) => admin.slice(admin.indexOf(from), admin.indexOf(to, admin.indexOf(from)));
const lanes = admin.includes('PROMOTION_FEE_LANES')   // older copies have no such setting
  ? piece('// How many fee-preparation calls', 'async function executePromotion') : '';
const executePromotion = new Function('window', 'db', 'firebase', 'auth', 'console',
  lanes + piece('async function executePromotion', 'async function rejectPromotion') +
  piece('async function syncPupils', '/**\n * Record payment with atomic') + 'return executePromotion;'
)(window, appDb, firebase, { currentUser: { uid: 'admin1' } }, { log() {}, warn() {}, error() {} });

// ---------- a class ready to move ----------
const ids = Array.from({ length: 37 }, (_, i) => 'p' + String(i).padStart(2, '0'));
const promote = ids.slice(0, 30), hold = ids.slice(30, 35);
const overrides = [{ pupilId: ids[35], classId: 'c3' }, { pupilId: ids[36], classId: 'alumni' }];
async function setUp({ terminal = false, newYear = false } = {}) {
  reset(); finance.clearFeeCache(); Object.assign(api, { calls: 0, running: 0, most: 0, failOn: 0 });
  failBatch = false; locked = [];
  setTerm('2025/2026', newYear ? 'Third Term' : 'Second Term');
  ['c1', 'c2', 'c3'].forEach((c, i) => { put('classes/' + c, { name: 'Primary ' + (i + 1), subjects: ['English'] }); seedFee(c, 30000 + i * 5000); });
  ids.forEach(id => seedPupil(id));
  for (let i = 0; i < ids.length; i += 4) await sync(ids.slice(i, i + 4), 'ensure');
  for (const id of ids.slice(0, 10)) await pay(id, 12000);
  if (newYear) setTerm('2026/2027', 'First Term');
  put('promotions/x', { status: 'pending', fromSession: '2025/2026', fromClass: { id: 'c1', name: 'Primary 1' },
    toClass: terminal ? { id: 'alumni', name: 'Alumni' } : { id: 'c2', name: 'Primary 2' }, isTerminalClass: terminal });
  Object.assign(api, { calls: 0, most: 0 }); trips = { pupilReads: 0, batches: 0 };
}
const run = () => executePromotion('x', promote, hold, overrides);
const status = () => getDoc('promotions/x').data.status;

// Everything a promotion can change, without clock readings and random ids, for comparing versions.
function records() {
  return Object.fromEntries([...store].filter(([k]) => /^(pupils|alumni|payments|arrears_log)\//.test(k)).sort()
    .map(([k, r]) => [k, copy(r.data)]).map(([k, d]) => [k, JSON.parse(JSON.stringify(d,
      (key, v) => key === 'lastReceiptNo' ? 'receipt' : typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) ? 'time' : v))]));
}

const results = [];
async function test(name, fn) {
  try { await fn(); results.push(true); console.log('PASS', name); }
  catch (e) { results.push(false); console.log('FAIL', name, '\n     ', e.message.split('\n')[0]); }
}
const CASES = [['mid-year', {}], ['after the new session began', { newYear: true }],
  ['graduating class', { terminal: true }], ['graduating class, new session', { terminal: true, newYear: true }]];

(async () => {
  if (process.argv[2] === '--dump') {       // used to compare two versions of the code
    const all = {};
    for (const [name, options] of CASES) { await setUp(options); all[name] = [await run(), records()]; }
    process.stdout.write(JSON.stringify(all)); return;
  }
  for (const [name, options] of CASES) {
    await test(name + ': everyone handled once, pupils read in groups', async () => {
      await setUp(options);
      const out = await run();
      assert.deepStrictEqual([out.promoted, out.held, out.overrides, out.skipped], [30, 5, 2, 0]);
      assert.strictEqual(status(), 'completed');
      assert.strictEqual(moved(), 37);
      assert.strictEqual(locked.length, 32);
      assert.strictEqual(trips.pupilReads, 2);
      assert.ok(api.most > 1 && api.most <= 3, 'calls at once: ' + api.most);
    });
  }
  await test('one fee call fails: nothing moves, nothing left running, retry finishes', async () => {
    await setUp(); api.failOn = 2;
    await assert.rejects(run(), /Could not reach/);
    assert.strictEqual(api.running, 0); assert.strictEqual(api.calls, 3, 'no new calls after a failure');
    assert.strictEqual(moved(), 0); assert.strictEqual(status(), 'pending');
    api.failOn = 0; await run();
    assert.strictEqual(moved(), 37); assert.strictEqual(status(), 'completed');
  });
  await test('saving the move fails: request returns to pending, retry finishes', async () => {
    await setUp(); failBatch = true;
    await assert.rejects(run(), /safely retry/);
    assert.strictEqual(moved(), 0); assert.strictEqual(status(), 'pending');
    failBatch = false; await run();
    assert.strictEqual(getDoc('pupils/p00').data.promotionHistory.length, 1);
  });
  await test('missing fee stops before anything is written or sent', async () => {
    await setUp(); put('fee_structures/fee_c1', { terms: { 'First Term': { total: 1 } } });
    await assert.rejects(run(), /Set the Second Term fee/);
    assert.strictEqual(api.calls, 0); assert.strictEqual(moved(), 0); assert.strictEqual(status(), 'pending');
  });
  await test('a second approval of the same request is refused', async () => {
    await setUp(); await run();
    await assert.rejects(run(), /already completed/);
  });
  console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
  process.exit(results.every(Boolean) ? 0 : 1);
})();
