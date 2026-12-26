// Tests for the faster Record Payment loaders: same figures as the one-at-a-time calculation,
// no pupil-by-pupil reading, and never "owes nothing" when the database cannot be reached.
// Run: node tests/finance-speed.js
// Runs js/finance.js (admin + pupil view) and worker/index.js finance code against ONE in-memory database.
const fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '..');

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
const results = []; 
async function test(name, fn) {
  reset(); finance.clearFeeCache(); setTerm('2025/2026', 'First Term'); seedFee('c1', 30000);
  try { await fn(); results.push([name, true]); console.log('PASS', name); }
  catch (e) { results.push([name, false, e.message]); console.log('FAIL', name, '\n     ', e.message.split('\n')[0]); }
}
const rejects = async (p, re) => { try { await p; } catch (e) { assert.match(e.message, re); return; } assert.fail('expected rejection ' + re); };
const rollTo = async (s, t, ids) => { setTerm(s, t); finance.clearFeeCache(); return sync(ids, 'rollover'); };


const same = async (id, s = SETTINGS.session, t = SETTINGS.term) => {
  finance.clearFeeCache();
  const a = await view(id, s, t), b = (await finance.calculatePupil(id, s, t)).result;
  assert.deepStrictEqual(b, a, `${id} ${s} ${t}`);
  return b;
};
const graduate = id => put('pupils/' + id, { ...getDoc('pupils/' + id).data, status: 'alumni', isActive: false, graduationSession: '2025/2026' });

(async () => {
  await test('same figures: part payment, arrears, discount, next term and next session', async () => {
    seedPupil('p1'); seedPupil('p2', { feeAdjustmentPercent: -50 });
    await sync(['p1', 'p2'], 'ensure'); await pay('p1', 10000);
    for (const [s, t] of [['2025/2026', 'Second Term'], ['2025/2026', 'Third Term'], ['2026/2027', 'First Term']]) {
      await rollTo(s, t, ['p1', 'p2']); await same('p1'); await same('p2');
    }
    await same('p1', '2025/2026', 'First Term');               // a closed term
  });
  await test('same figures with no record for this term, and across skipped terms', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure'); await pay('p1', 10000);
    setTerm('2026/2027', 'Second Term');                       // no rollover was run
    assert.strictEqual((await same('p1')).arrears > 0, true);
  });
  await test('an old record without pupilId is still counted', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure'); await rollTo('2025/2026', 'Second Term', ['p1']);
    for (const [k, r] of store) if (k.startsWith('payments/')) { delete r.data.pupilId; }
    assert.strictEqual((await same('p1')).arrears, 30000);
  });
  await test('former pupils: same balances, more than one request group', async () => {
    const ids = Array.from({ length: 70 }, (_, i) => 'g' + i);
    ids.forEach(id => seedPupil(id)); for (let i = 0; i < ids.length; i += 4) await sync(ids.slice(i, i + 4), 'ensure');
    for (const id of ids.slice(0, 20)) await pay(id, 30000);
    for (const id of ids.slice(20, 40)) await pay(id, 5000);
    ids.forEach(graduate);
    const { owing, failed } = await finance.calculateFormer(SETTINGS.session, SETTINGS.term);
    assert.strictEqual(failed, 0); assert.strictEqual(owing.length, 50);
    for (const r of owing) assert.deepStrictEqual(r, await view(r.pupilId));
  });
  await test('offline (empty cache answer) is an error, never "owes nothing"', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure'); seedPupil('g1'); await sync(['g1'], 'ensure'); graduate('g1');
    const real = db.collection;
    db.collection = c => { const api = real(c), get = api.get; api.get = async () => ({ ...(await get()), docs: [], metadata: { fromCache: true } }); return api; };
    try {
      await assert.rejects(finance.calculatePupil('p1', SETTINGS.session, SETTINGS.term), /Could not reach/);
      await assert.rejects(finance.calculateFormer(SETTINGS.session, SETTINGS.term), /Could not reach/);
      // Outstanding Fees, Financial Reports and the exports
      await assert.rejects(finance.calculateAll(SETTINGS.session, SETTINGS.term), /Could not reach/);
      await assert.rejects(finance.getCashReceived(SETTINGS.session), /Could not reach/);
    } finally { db.collection = real; }
  });

  const failed = results.filter(r => !r[1]);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();
