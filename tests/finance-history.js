// Fee history and receipt tests: changes start from the current term; issued receipts never change.
// Run: node tests/finance-history.js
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
      where(f, op, v) { q.filters.push([f, v]); return api; },
      orderBy() { return api; },
      async get() {
        const docs = [...store.entries()].filter(([k]) => k.startsWith(c + '/') && k.split('/').length === 2)
          .filter(([, r]) => q.filters.every(([f, v]) => f.split('.').reduce((o, k) => o && o[k], r.data) === v))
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
  return { financeReverse, financePayment, financeSync, outstanding, arrearsFor, adjustedFee, isEnrolled };`);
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

(async () => {
  const Y = '2025/2026', N = '2026/2027', T = ['First Term', 'Second Term', 'Third Term'];
  // What the admin screens do: save a dated change, then refresh the running term on the server.
  const setFee = async (chosen, total) => {
    const old = getDoc('fee_structures/fee_c1')?.data || null;
    const terms = old ? (old.terms || Object.fromEntries(T.map(t => [t, { fees: {}, total: old.total }]))) : {};
    put('fee_structures/fee_c1', { ...(old || {}), ...finance.feeChange(old, terms, chosen, { fees: {}, total }, SETTINGS) });
    finance.clearFeeCache(); await sync(['p1']);
  };
  const adjust = async (percent, amount = 0) => {
    const p = getDoc('pupils/p1').data;
    put('pupils/p1', { ...p, ...finance.adjustmentChange(p, percent, amount, SETTINGS) });
    finance.clearFeeCache(); await sync(['p1']);
  };
  const due = async (s, t) => (await both('p1', s, t)).amountDue;
  const year = async s => [await due(s, T[0]), await due(s, T[1]), await due(s, T[2])];
  const start = async (payInFull) => {
    put('fee_structures/fee_c1', { terms: { 'First Term': { fees: {}, total: 50000 }, 'Second Term': { fees: {}, total: 70000 }, 'Third Term': { fees: {}, total: 100000 } } });
    seedPupil('p1'); await sync(['p1'], 'ensure');
    for (const [i, t] of T.entries()) {
      if (i) await rollTo(Y, t, ['p1']);
      if (payInFull && i < 2) await pay('p1', (await both('p1')).balance);
    }
  };

  for (const paid of [true, false]) {
    await test(`adjustment in Third Term touches that term onwards only (earlier terms ${paid ? 'paid' : 'unpaid'})`, async () => {
      await start(paid);
      await adjust(-50);
      assert.deepStrictEqual(await year(Y), [50000, 70000, 50000]);
      assert.strictEqual((await both('p1')).arrears, paid ? 0 : 120000);
      await rollTo(N, T[0], ['p1']); assert.strictEqual(await due(N, T[0]), 25000);
      await rollTo(N, T[1], ['p1']); await adjust(-10);
      assert.strictEqual(await due(N, T[1]), 63000);
      assert.strictEqual(await due(N, T[0]), 25000);
      assert.deepStrictEqual(await year(Y), [50000, 70000, 50000]);
      await rollTo(N, T[2], ['p1']); assert.strictEqual(await due(N, T[2]), 90000);
      await adjust(0); assert.strictEqual(await due(N, T[2]), 100000);
      assert.strictEqual(await due(N, T[1]), 63000);
    });
  }
  await test('class fee edit applies from the current term; earlier terms keep their price', async () => {
    await start(true);
    await setFee([T[0], T[1], T[2]], 120000);
    assert.deepStrictEqual(await year(Y), [50000, 70000, 120000]);
    await rollTo(N, T[0], ['p1']); assert.strictEqual(await due(N, T[0]), 120000);
  });
  await test('a past term with no saved record is still priced as it was then', async () => {
    await start(false); await adjust(-50); await setFee([T[0]], 80000);
    store.delete('payments/p1_2025-2026_First Term'); finance.clearFeeCache();
    assert.strictEqual(await due(Y, T[0]), 50000);
  });
  await test('rollover missed for a pupil, then the price changes: last term keeps its old price', async () => {
    await start(false);
    setTerm(N, T[0]);                                   // the school moves on, this pupil is not synced
    await adjust(-50); await setFee([T[2]], 200000);
    assert.strictEqual(await due(Y, T[2]), 100000);
    assert.strictEqual((await both('p1')).arrears, 220000);
  });
  await test('school term set back by mistake does not re-price with later changes', async () => {
    await start(false); await adjust(-50);
    await rollTo(Y, T[1], ['p1']);
    assert.strictEqual(await due(Y, T[1]), 70000);
    await rollTo(Y, T[2], ['p1']);
    assert.strictEqual(await due(Y, T[2]), 50000);
  });
  await test('two changes in one term: the last one counts; earlier terms untouched', async () => {
    await start(true); await adjust(-50); await adjust(0, -10000);
    assert.deepStrictEqual(await year(Y), [50000, 70000, 90000]);
    assert.strictEqual(getDoc('pupils/p1').data.feeAdjustmentHistory.length, 2);
  });
  await test('saving a pupil without changing the adjustment records nothing', async () => {
    await start(true); await adjust(0, 0);
    assert.strictEqual(getDoc('pupils/p1').data.feeAdjustmentHistory, undefined);
  });
  await test('cancelling never changes the receipt, and it cannot be cancelled twice', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure');
    const r = await pay('p1', 10000), before = JSON.stringify(getDoc('payment_transactions/' + r.receiptNo));
    const cancel = () => worker.financeReverse({}, {}, { receiptNo: r.receiptNo, reason: 'wrong pupil' });
    await cancel();
    assert.strictEqual(JSON.stringify(getDoc('payment_transactions/' + r.receiptNo)), before);
    assert.strictEqual((await both('p1')).balance, 30000);
    assert.strictEqual(await finance.getCashReceived(Y), 0);
    await rejects(cancel(), /already been cancelled/);
  });
  await test('receipts stay exactly as issued through discounts, fee rises and rollovers', async () => {
    await start(false); await pay('p1', 40000);
    const snap = () => JSON.stringify([...store].filter(([k]) => k.startsWith('payment_transactions/')));
    const before = snap();
    await adjust(-100); await setFee(T, 1000); await rollTo(N, T[0], ['p1']); await adjust(25);
    assert.strictEqual(snap(), before);
  });
  console.log(`\n${results.filter(r => r[1]).length}/${results.length} passed`);
  process.exit(results.every(r => r[1]) ? 0 : 1);
})();
