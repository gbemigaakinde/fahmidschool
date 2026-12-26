// Tests for payment cancelling, safe retries, delete protection, report totals and failed reads.
// Run: node tests/finance-fixes.js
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

// the delete handler lives outside the finance block, so it is loaded on its own
const whole = wsrc.join('\n');
const delSrc = whole.slice(whole.indexOf('async function adminDeleteUser'), whole.indexOf('Report card: class average'));
const deleteUser = new Function('d', `const { fsGet, fsCommit, wSet, wDelete, HttpError, requireUser, str, rateLimit, identityToolkit,
  randomId, roleCache, outstanding, withReadCache, cachedGet, sessionStartYear, isDeparted, TERM_NAMES, ACCOUNT_KINDS } = d;
  ${delSrc.slice(0, delSrc.lastIndexOf('}') + 1)}
  return adminDeleteUser;`)({
  ...deps, wDelete: (env, p) => ({ op: 'delete', p }), fsCommit: async () => {}, rateLimit: () => {}, identityToolkit: async () => {},
  randomId: () => 'x', roleCache: new Map(), outstanding: worker.outstanding, withReadCache: e => e,
  cachedGet: (env, p) => origGet(p), sessionStartYear: s => finance.sessionStartYear(s),
  isDeparted: p => finance.isDeparted(p), TERM_NAMES: ['First Term', 'Second Term', 'Third Term'],
  ACCOUNT_KINDS: { pupil: 'pupils' }, requireUser: async () => ({ uid: 'admin1' })
});
const send = (id, amt, requestId) => worker.financePayment({}, {}, { pupilId: id, session: SETTINGS.session, term: SETTINGS.term, amountPaid: amt, requestId });
const cancel = receiptNo => worker.financeReverse({}, {}, { receiptNo, reason: 'typing mistake' });
const receipts = () => [...store.keys()].filter(k => k.startsWith('payment_transactions/')).length;
const ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

(async () => {
  await test('retry with the same id records money once, even after full payment', async () => {
    seedPupil('p1'); const a = await send('p1', 30000, ID); const b = await send('p1', 30000, ID);
    assert.strictEqual(b.receiptNo, a.receiptNo); assert.strictEqual(b.duplicate, true); assert.strictEqual(receipts(), 1);
    await rejects(send('p1', 100, ID), /out of date/);
  });
  await test('cancel in the current term restores the balance, only once', async () => {
    seedPupil('p1'); const r = await pay('p1', 20000); await cancel(r.receiptNo);
    assert.strictEqual((await both('p1')).balance, 30000); await rejects(cancel(r.receiptNo), /already been cancelled/);
    assert.strictEqual(await finance.getCashReceived(SETTINGS.session), 0);
  });
  await test('cancel an old-term receipt: later arrears follow, old fee is not re-priced', async () => {
    seedPupil('p1'); const r = await pay('p1', 20000);
    await rollTo('2025/2026', 'Second Term', ['p1']); await rollTo('2025/2026', 'Third Term', ['p1']);
    seedFee('c1', 40000); finance.clearFeeCache();
    await cancel(r.receiptNo);
    assert.strictEqual((await both('p1', '2025/2026', 'First Term')).balance, 30000);
    assert.strictEqual((await both('p1', '2025/2026', 'Second Term')).balance, 60000);
    assert.strictEqual((await both('p1')).arrears, 60000);
  });
  await test('cancel for a former pupil adds the debt back', async () => {
    seedPupil('p1'); const r = await pay('p1', 20000); await rollTo('2025/2026', 'Second Term', ['p1']); await pay('p1', 5000);
    put('pupils/p1', { ...getDoc('pupils/p1').data, status: 'alumni', isActive: false, graduationSession: '2025/2026' });
    const before = (await both('p1')).balance; await cancel(r.receiptNo);
    assert.strictEqual((await both('p1')).balance, before + 20000);
  });
  await test('delete is refused for real debt and allowed for a new mistaken entry', async () => {
    seedPupil('p1'); await pay('p1', 10000);
    await rejects(deleteUser({}, {}, { kind: 'pupil', uid: 'p1' }), /still owes/);
    seedPupil('p2'); await sync(['p2'], 'ensure'); await deleteUser({}, {}, { kind: 'pupil', uid: 'p2' });
  });
  await test('money that cleared old debt is not counted toward this term', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure'); await rollTo('2025/2026', 'Second Term', ['p1']);
    await pay('p1', 30000); assert.strictEqual(finance.currentFeeCovered(await view('p1')), 0);
    await pay('p1', 10000); assert.strictEqual(finance.currentFeeCovered(await view('p1')), 10000);
  });
  await test('a failed read is an error, never "owes nothing"', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure'); await rollTo('2025/2026', 'Second Term', ['p1']);
    const real = db.collection;
    const failWith = code => db.collection = c => { const api = real(c); if (c === 'payments') api.doc = () => ({ get: async () => { throw Object.assign(new Error('read failed'), { code }); } }); if (c === 'payments') api.get = async () => { throw Object.assign(new Error('read failed'), { code }); }; return api; };
    try {
      failWith('unavailable');
      await assert.rejects(view('p1'), /read failed/);
      await assert.rejects(finance.getOutstandingFeesReport(null, SETTINGS.session), /read failed/);
    } finally { db.collection = real; }
  });

  const failed = results.filter(r => !r[1]);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();
