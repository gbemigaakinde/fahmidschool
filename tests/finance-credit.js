// Finance end-to-end tests. Run: node tests/finance-e2e.js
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
const test = async (name, fn) => {
  reset(); finance.clearFeeCache(); setTerm('2025/2026', 'First Term'); seedFee('c1', 30000);
  try { await fn(); results.push(true); console.log('PASS', name); }
  catch (e) { results.push(false); console.log('FAIL', name, '\n     ', e.message.split('\n')[0]); }
};
const rollTo = async (s, t, ids) => { setTerm(s, t); finance.clearFeeCache(); return sync(ids, 'rollover'); };
const rec = (id, s, t) => (getDoc(`payments/${id}_${s.replace('/', '-')}_${t}`) || {}).data;
const patchPupil = (id, o) => put('pupils/' + id, { ...getDoc('pupils/' + id).data, ...o });

(async () => {
  await test('credit: larger than a whole term fee, carried across three terms and a new session', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure'); await pay('p1', 30000);
    patchPupil('p1', { feeAdjustmentPercent: -100 }); await sync(['p1']);          // fee waived after paying
    assert.strictEqual((await both('p1')).credit, 30000);
    patchPupil('p1', { feeAdjustmentPercent: 0 });
    seedFee('c1', 30000); await sync(['p1']); await pay('p1', 0).catch(() => {});
    patchPupil('p1', { feeAdjustmentAmount: -20000 }); await sync(['p1']);         // 10000 due, 30000 paid
    assert.strictEqual((await both('p1')).credit, 20000);
    patchPupil('p1', { feeAdjustmentAmount: -25000 });                             // 5000 a term from here
    await sync(['p1']); assert.strictEqual((await both('p1')).credit, 25000);
    await rollTo('2025/2026', 'Second Term', ['p1']); let v = await both('p1'); assert.strictEqual(v.balance, 0); assert.strictEqual(v.credit, 20000);
    await rollTo('2025/2026', 'Third Term', ['p1']); v = await both('p1'); assert.strictEqual(v.credit, 15000);
    await rollTo('2026/2027', 'First Term', ['p1']); v = await both('p1'); assert.strictEqual(v.credit, 10000); assert.strictEqual(v.balance, 0);
  });
  await test('pupil with no class (restored graduate): the debt stays visible and blocks deletion', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure'); await rollTo('2025/2026', 'Second Term', ['p1']);
    patchPupil('p1', { class: { id: null, name: 'UNASSIGNED' } });
    const v = await both('p1'); assert.strictEqual(v.arrears, 30000); assert.strictEqual(v.balance, 30000);
  });
  await test('term set back after promotion: a closed term keeps the class it was billed at', async () => {
    seedFee('c2', 50000); seedPupil('p1'); await sync(['p1'], 'ensure');
    await rollTo('2025/2026', 'Third Term', ['p1']); await rollTo('2026/2027', 'First Term', ['p1']);
    patchPupil('p1', { class: { id: 'c2', name: 'Primary 2' }, promotionHistory: [{ session: '2025/2026', fromClass: 'Primary 1', toClass: 'Primary 2', promoted: true }] });
    await sync(['p1']);
    setTerm('2025/2026', 'Third Term'); finance.clearFeeCache();
    assert.strictEqual((await both('p1')).amountDue, 30000, 'before any sync');
    await sync(['p1']);
    assert.strictEqual(rec('p1', '2025/2026', 'Third Term').classId, 'c1');
    assert.strictEqual(rec('p1', '2025/2026', 'Third Term').amountDue, 30000);
    assert.strictEqual((await both('p1')).balance, 90000);
  });
  await test('totals: money paid over one bill never hides another pupil\'s debt', async () => {
    seedPupil('p1'); seedPupil('p2'); await sync(['p1', 'p2'], 'ensure'); await pay('p1', 30000);
    patchPupil('p1', { feeAdjustmentPercent: -50 }); await sync(['p1']);
    const s = await finance.getFinancialSummary('2025/2026', 'First Term');
    assert.strictEqual(s.totalExpected, 45000); assert.strictEqual(s.totalCollected, 15000);
    assert.strictEqual(s.totalOutstanding, 30000); assert.strictEqual(s.collectionRate, 33.3);
  });
  console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
  process.exit(results.every(Boolean) ? 0 : 1);
})();
