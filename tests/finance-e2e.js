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
async function test(name, fn) {
  reset(); finance.clearFeeCache(); setTerm('2025/2026', 'First Term'); seedFee('c1', 30000);
  try { await fn(); results.push([name, true]); console.log('PASS', name); }
  catch (e) { results.push([name, false, e.message]); console.log('FAIL', name, '\n     ', e.message.split('\n')[0]); }
}
const rejects = async (p, re) => { try { await p; } catch (e) { assert.match(e.message, re); return; } assert.fail('expected rejection ' + re); };
const rollTo = async (s, t, ids) => { setTerm(s, t); finance.clearFeeCache(); return sync(ids, 'rollover'); };

(async () => {
  await test('no admission session and no records: never billed for years of past terms', async () => {
    seedPupil('p1', { admissionSession: undefined, admissionTerm: undefined }); setTerm('2026/2027', 'First Term');
    let v = await both('p1', '2026/2027', 'First Term'); assert.strictEqual(v.arrears, 30000); assert.strictEqual(v.balance, 60000);
    await rollTo('2026/2027', 'First Term', ['p1']);
    v = await both('p1'); assert.strictEqual(v.balance, 60000);
    assert.strictEqual([...store.keys()].filter(k => k.startsWith('payments/')).length, 2);
  });
  await test('no admission session but older debt on record: still carried', async () => {
    seedPupil('p1', { admissionSession: undefined, admissionTerm: undefined }); await sync(['p1'], 'ensure');
    await rollTo('2025/2026', 'Third Term', ['p1']);
    assert.strictEqual((await both('p1')).balance, 120000);
  });
  await test('left, came back years later: the missed terms are never billed, the old debt is', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure'); await pay('p1', 10000);              // owes 20000
    put('pupils/p1', { ...getDoc('pupils/p1').data, exitSession: '2025/2026', exitTerm: 'First Term' });
    await rollTo('2025/2026', 'Second Term', ['p1']); await pay('p1', 5000);            // owes 15000
    setTerm('2029/2030', 'Second Term'); finance.clearFeeCache();
    const away = finance.awayPeriod('2025/2026', 'First Term', SETTINGS);
    assert.deepStrictEqual(away, { fromSession: '2025/2026', fromTerm: 'Second Term', toSession: '2029/2030', toTerm: 'First Term' });
    put('pupils/p1', { ...getDoc('pupils/p1').data, exitSession: null, exitTerm: 'Third Term', awayPeriods: [away] });
    await sync(['p1']);
    let v = await both('p1'); assert.strictEqual(v.arrears, 15000); assert.strictEqual(v.balance, 45000);
    await pay('p1', 45000); assert.strictEqual((await both('p1')).balance, 0);
    await rollTo('2029/2030', 'Third Term', ['p1']); assert.strictEqual((await both('p1')).balance, 30000);
  });
  await test('came back the next term: nothing was missed, so no break is saved', async () => {
    assert.strictEqual(finance.awayPeriod('2025/2026', 'First Term', { session: '2025/2026', term: 'Second Term' }), null);
    assert.strictEqual(finance.awayPeriod('2025/2026', 'Third Term', { session: '2026/2027', term: 'First Term' }), null);
  });
  await test('paid, then marked as left before that term: the money stays as a credit', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure'); await pay('p1', 30000);
    await rollTo('2025/2026', 'Second Term', ['p1']); await pay('p1', 30000);
    put('pupils/p1', { ...getDoc('pupils/p1').data, exitSession: '2025/2026', exitTerm: 'First Term' });
    await sync(['p1']);
    let v = await both('p1'); assert.strictEqual(v.balance, 0); assert.strictEqual(v.credit, 30000);
    const d = getDoc('payments/p1_2025-2026_Second Term').data;
    assert.strictEqual(d.amountDue, 0, 'the bill must be withdrawn'); assert.strictEqual(d.credit, 30000);
    await rollTo('2026/2027', 'First Term', ['p1']);
    v = await both('p1'); assert.strictEqual(v.credit, 30000); assert.strictEqual(v.balance, 0);
  });
  await test('basic fee, part payment, full payment', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure');
    assert.strictEqual((await both('p1')).balance, 30000);
    await pay('p1', 10000); let v = await both('p1'); assert.strictEqual(v.balance, 20000); assert.strictEqual(v.status, 'partial');
    await pay('p1', 20000); v = await both('p1'); assert.strictEqual(v.balance, 0); assert.strictEqual(v.status, 'paid');
  });
  await test('overpayment rejected, zero/negative/kobo/huge rejected', async () => {
    seedPupil('p1');
    await rejects(pay('p1', 30001), /Overpayment/);
    await rejects(pay('p1', 0), /Invalid/); await rejects(pay('p1', -5), /Invalid/);
    await rejects(pay('p1', 100.5), /whole naira/); await rejects(pay('p1', 1e9), /too large/);
    await rejects(pay('p1', 'abc'), /Invalid/);
    await pay('p1', '₦30,000'); assert.strictEqual((await both('p1')).balance, 0);
    await rejects(pay('p1', 1), /already paid in full/);
  });
  await test('arrears carry First->Second->Third term with no double counting', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure'); await pay('p1', 10000);       // owes 20000
    await rollTo('2025/2026', 'Second Term', ['p1']);
    let v = await both('p1'); assert.strictEqual(v.arrears, 20000); assert.strictEqual(v.totalDue, 50000); assert.strictEqual(v.balance, 50000);
    await pay('p1', 25000);                                                       // owes 25000
    await rollTo('2025/2026', 'Third Term', ['p1']);
    v = await both('p1'); assert.strictEqual(v.arrears, 25000); assert.strictEqual(v.balance, 55000);
  });
  await test('arrears payment split: arrearsPayment vs currentTermPayment', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure'); await pay('p1', 10000);
    await rollTo('2025/2026', 'Second Term', ['p1']);
    const r1 = await pay('p1', 15000); assert.strictEqual(r1.arrearsPayment, 15000); assert.strictEqual(r1.currentTermPayment, 0);
    const r2 = await pay('p1', 10000); assert.strictEqual(r2.arrearsPayment, 5000); assert.strictEqual(r2.currentTermPayment, 5000);
    const r3 = await pay('p1', 5000); assert.strictEqual(r3.arrearsPayment, 0); assert.strictEqual(r3.currentTermPayment, 5000);
  });
  await test('session change: Third Term balance -> next session First Term', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure'); await pay('p1', 30000);
    await rollTo('2025/2026', 'Second Term', ['p1']); await pay('p1', 30000);
    await rollTo('2025/2026', 'Third Term', ['p1']); await pay('p1', 12000);     // owes 18000
    await rollTo('2026/2027', 'First Term', ['p1']);
    const v = await both('p1'); assert.strictEqual(v.arrears, 18000); assert.strictEqual(v.balance, 48000);
    // and the old session is untouched when viewed from the pupil portal history
    const old = await both('p1', '2025/2026', 'Third Term'); assert.strictEqual(old.balance, 18000);
    assert.strictEqual((await both('p1', '2025/2026', 'First Term')).balance, 0);
  });
  await test('payment for a stale term is rejected', async () => {
    seedPupil('p1'); await rollTo('2025/2026', 'Second Term', ['p1']);
    await rejects(pay('p1', 1000, '2025/2026', 'First Term'), /term has changed/);
  });
  await test('late joiner (Second Term) owes nothing before joining', async () => {
    seedPupil('p1', { admissionTerm: 'Second Term' });
    assert.strictEqual((await both('p1', '2025/2026', 'First Term')).balance, 0);
    await rollTo('2025/2026', 'Second Term', ['p1']);
    const v = await both('p1'); assert.strictEqual(v.arrears, 0); assert.strictEqual(v.balance, 30000);
  });
  await test('joined mid-history next session: no arrears from before admission', async () => {
    seedPupil('p1', { admissionSession: '2026/2027', admissionTerm: 'First Term' });
    await rollTo('2026/2027', 'First Term', ['p1']);
    const v = await both('p1'); assert.strictEqual(v.arrears, 0); assert.strictEqual(v.balance, 30000);
  });
  await test('percent discount, surcharge, fixed adjustment, floor at zero', async () => {
    seedPupil('a', { feeAdjustmentPercent: -10 }); seedPupil('b', { feeAdjustmentPercent: 5 });
    seedPupil('c', { feeAdjustmentAmount: -5000 }); seedPupil('d', { feeAdjustmentPercent: -100 }); seedPupil('e', { feeAdjustmentAmount: -999999 });
    seedPupil('f', { feeAdjustmentPercent: -50, feeAdjustmentAmount: 1000 });
    const exp = { a: 27000, b: 31500, c: 25000, d: 0, e: 0, f: 16000 };
    for (const k in exp) assert.strictEqual((await both(k)).amountDue, exp[k], k);
    await rejects(pay('d', 100), /Nothing is owed/);
  });
  await test('fully waived pupil: no payment, but reports do not crash', async () => {
    seedPupil('d', { feeAdjustmentPercent: -100 });
    const v = await both('d'); assert.strictEqual(v.balance, 0);
  });
  await test('pupil leaves owing money: debt survives past exit term and into next session', async () => {
    seedPupil('p1', { exitSession: '2025/2026', exitTerm: 'First Term' });
    await sync(['p1'], 'ensure'); await pay('p1', 10000);                          // owes 20000
    await rollTo('2025/2026', 'Second Term', ['p1']);
    let v = await both('p1'); assert.strictEqual(v.amountDue, 0); assert.strictEqual(v.arrears, 20000); assert.strictEqual(v.balance, 20000);
    await rollTo('2026/2027', 'First Term', ['p1']);
    v = await both('p1'); assert.strictEqual(v.arrears, 20000, 'debt vanished after exit');
  });
  await test('exit with exitTerm but no exitSession (legacy) does not charge later terms', async () => {
    seedPupil('p1', { exitTerm: 'Second Term' });
    assert.strictEqual((await both('p1', '2025/2026', 'Third Term')).amountDue, 0);
  });
  await test('alumni with no records: nothing owed, no payment, nothing invented', async () => {
    seedPupil('p1', { status: 'alumni', isActive: false, class: { id: null }, graduationSession: '2025/2026' });
    assert.ok((await view('p1')).reason); await rejects(pay('p1', 100), /Nothing is owed/);
    assert.strictEqual([...store.keys()].filter(k => k.startsWith('payments/')).length, 0);
  });
  await test('class promotion between terms does not rewrite closed term', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure'); await pay('p1', 10000);
    seedFee('c2', 60000);
    put('pupils/p1', { ...(getDoc('pupils/p1').data), class: { id: 'c2', name: 'Primary 2' } });
    await rollTo('2025/2026', 'Second Term', ['p1']);
    const v = await both('p1'); assert.strictEqual(v.arrears, 20000, 'closed term fee must stay 30000 not 60000');
    assert.strictEqual(v.amountDue, 60000);
  });
  await test('fee structure changed mid-term: carried arrears equal what admin saw', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure'); await pay('p1', 10000);
    seedFee('c1', 45000); finance.clearFeeCache();
    await rollTo('2025/2026', 'Second Term', ['p1']);
    assert.strictEqual((await both('p1')).arrears, 35000);
  });
  await test('rollover twice is idempotent and keeps payments', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure'); await pay('p1', 10000);
    await rollTo('2025/2026', 'Second Term', ['p1']); await pay('p1', 5000);
    await sync(['p1'], 'rollover'); await sync(['p1'], 'rollover');
    const v = await both('p1'); assert.strictEqual(v.totalPaid, 5000); assert.strictEqual(v.balance, 45000);
  });
  await test('stored balance in payment doc agrees with computed everywhere', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure'); await pay('p1', 7000);
    await rollTo('2025/2026', 'Second Term', ['p1']); await pay('p1', 3000);
    for (const t of ['First Term', 'Second Term']) {
      const d = getDoc('payments/p1_2025-2026_' + t).data, v = await both('p1', '2025/2026', t);
      assert.strictEqual(d.balance, v.balance, t + ' stored vs computed'); assert.strictEqual(d.totalDue, v.totalDue, t + ' totalDue');
    }
  });
  await test('missing payment doc for an enrolled earlier term is computed, not zero', async () => {
    seedPupil('p1');    // never synced -> no payment docs
    await rollTo('2025/2026', 'Third Term', ['p1']);
    const v = await both('p1'); assert.strictEqual(v.arrears, 60000, 'two unpaid terms must carry');
  });
  await test('payment created before any sync (no payments doc) works', async () => {
    seedPupil('p1'); const r = await pay('p1', 30000); assert.strictEqual(r.newBalance, 0);
  });
  await test('multi-session chain: 3 sessions unpaid accumulates, partial payments reduce', async () => {
    seedPupil('p1', { admissionSession: '2024/2025' });
    setTerm('2024/2025', 'First Term'); await sync(['p1'], 'ensure');
    for (const [s, t] of [['2024/2025','Second Term'],['2024/2025','Third Term'],['2025/2026','First Term'],['2025/2026','Second Term'],['2025/2026','Third Term'],['2026/2027','First Term']])
      await rollTo(s, t, ['p1']);
    let v = await both('p1'); assert.strictEqual(v.arrears, 180000); assert.strictEqual(v.balance, 210000);
    await pay('p1', 100000); v = await both('p1'); assert.strictEqual(v.balance, 110000);
    await rollTo('2026/2027', 'Second Term', ['p1']); v = await both('p1'); assert.strictEqual(v.arrears, 110000);
  });
  await test('sibling pupils are independent', async () => {
    seedPupil('a'); seedPupil('b'); await pay('a', 30000);
    assert.strictEqual((await both('a')).balance, 0); assert.strictEqual((await both('b')).balance, 30000);
  });
  await test('financial summary and outstanding report add up', async () => {
    seedPupil('a'); seedPupil('b'); seedPupil('c'); seedPupil('d', { feeAdjustmentPercent: -100 });
    await pay('a', 30000); await pay('b', 10000);
    const s = await finance.getFinancialSummary('2025/2026', 'First Term');
    assert.strictEqual(s.totalExpected, 90000); assert.strictEqual(s.totalCollected, 40000); assert.strictEqual(s.totalOutstanding, 50000);
    assert.strictEqual(s.paidInFull + s.partialPayments + s.noPayment, s.totalPupils);
    const rep = await finance.getOutstandingFeesReport(null, '2025/2026', 'First Term');
    assert.strictEqual(rep.reduce((a, r) => a + r.balance, 0), s.totalOutstanding);
  });
  await test('payment history query by term returns transactions', async () => {
    seedPupil('p1'); const r = await pay('p1', 5000);
    assert.ok(getDoc('payment_transactions/' + r.receiptNo)); assert.strictEqual(getDoc('payment_transactions/' + r.receiptNo).data.balanceAfter, 25000);
  });
  await test('receipt fields consistent (before - paid = after)', async () => {
    seedPupil('p1'); await pay('p1', 5000); const r = await pay('p1', 7000);
    const t = getDoc('payment_transactions/' + r.receiptNo).data;
    assert.strictEqual(t.balanceBefore - t.amountPaid, t.balanceAfter); assert.strictEqual(t.totalPaidAfter - t.totalPaidBefore, t.amountPaid);
  });
  await test('session string with spaces / odd format does not corrupt chain', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure'); await pay('p1', 10000);
    await rollTo('2025/2026', 'Second Term', ['p1']);
    assert.strictEqual(finance.getPreviousSessionName('2026/2027'), '2025/2026');
    assert.strictEqual(finance.getPreviousSessionName('garbage'), null);
  });
  await test('pupil with arrears but not enrolled in new term (re-admit later) keeps debt', async () => {
    seedPupil('p1', { exitSession: '2025/2026', exitTerm: 'Second Term' });
    await sync(['p1'], 'ensure'); await rollTo('2025/2026', 'Second Term', ['p1']); await pay('p1', 20000);
    await rollTo('2025/2026', 'Third Term', ['p1']);
    const v = await both('p1'); assert.strictEqual(v.amountDue, 0); assert.strictEqual(v.arrears, 40000, 'T1 30000 + T2 10000 unpaid'); 
  });

  await test('discount edited mid-term: carried arrears equal what admin saw', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure'); await pay('p1', 10000);
    put('pupils/p1', { ...getDoc('pupils/p1').data, feeAdjustmentPercent: -10 });   // admin applies 10% discount
    const seen = await both('p1');                                                    // admin sees 27000 due, 17000 owed
    await rollTo('2025/2026', 'Second Term', ['p1']);
    const v = await both('p1'); assert.strictEqual(v.arrears, seen.balance, 'carried ' + v.arrears + ' but admin saw ' + seen.balance);
  });

  // ---- regression tests: closed terms are frozen, promotion, session format ----
  await test('closed term view is frozen after promotion (old class fee, old balance)', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure'); await pay('p1', 10000); seedFee('c2', 60000);
    await rollTo('2025/2026', 'Second Term', ['p1']); await pay('p1', 30000);
    await rollTo('2025/2026', 'Third Term', ['p1']); await pay('p1', 30000);
    put('pupils/p1', { ...getDoc('pupils/p1').data, class: { id: 'c2', name: 'Primary 2' } });
    await rollTo('2026/2027', 'First Term', ['p1']); finance.clearFeeCache();
    const old = await both('p1', '2025/2026', 'First Term'); assert.strictEqual(old.amountDue, 30000); assert.strictEqual(old.balance, 20000);
  });
  await test('fee raised after a term closes: that term still shows what was carried', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure'); await pay('p1', 10000);
    await rollTo('2025/2026', 'Second Term', ['p1']); seedFee('c1', 45000); finance.clearFeeCache();
    assert.strictEqual((await both('p1', '2025/2026', 'First Term')).balance, (await both('p1')).arrears);
  });
  await test('discount edited after a term closes does not rewrite that term', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure'); await pay('p1', 10000);
    await rollTo('2025/2026', 'Second Term', ['p1']);
    put('pupils/p1', { ...getDoc('pupils/p1').data, feeAdjustmentPercent: -10 });
    assert.strictEqual((await both('p1', '2025/2026', 'First Term')).balance, 20000); assert.strictEqual((await both('p1')).arrears, 20000);
  });
  await test('promoted after fee rise in term: closed term priced at old class fee as at close', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure'); await pay('p1', 10000);
    seedFee('c1', 40000); seedFee('c2', 60000); finance.clearFeeCache();
    put('pupils/p1', { ...getDoc('pupils/p1').data, class: { id: 'c2', name: 'Primary 2' } });
    await rollTo('2025/2026', 'Second Term', ['p1']);
    assert.strictEqual((await both('p1')).arrears, 30000);
  });
  await test('session names with spaces still chain to the previous session', async () => {
    assert.strictEqual(finance.getPreviousSessionName('2026 / 2027'), '2025/2026');
  });

  // ---- per-term fees ----
  const entry = total => ({ fees: { tuition: total }, total });
  const seedTerms = (cls, first, second, third) => {
    const terms = {};
    [['First Term', first], ['Second Term', second], ['Third Term', third]].forEach(([t, n]) => { if (n) terms[t] = entry(n); });
    put('fee_structures/fee_' + cls, { classId: cls, terms });
    finance.clearFeeCache();
  };
  const rec = (id, s, t) => getDoc('payments/' + id + '_' + s.replace('/', '-') + '_' + t).data;

  await test('term fees: each term charges its own fee and they repeat next session', async () => {
    seedTerms('c1', 50000, 35000, 35000); seedPupil('p1'); await sync(['p1'], 'ensure');
    for (const [s, t, due] of [['2025/2026','First Term',50000],['2025/2026','Second Term',35000],['2025/2026','Third Term',35000],
                               ['2026/2027','First Term',50000],['2026/2027','Second Term',35000],['2026/2027','Third Term',35000],['2027/2028','First Term',50000]]) {
      await rollTo(s, t, ['p1']);
      const v = await both('p1'); assert.strictEqual(v.amountDue, due, s + ' ' + t); assert.strictEqual(v.arrears, 0);
      await pay('p1', due); assert.strictEqual((await both('p1')).balance, 0);
    }
  });
  await test('term fees: arrears are carried across different term prices', async () => {
    seedTerms('c1', 50000, 35000, 30000); seedPupil('p1'); await sync(['p1'], 'ensure'); await pay('p1', 40000);
    await rollTo('2025/2026', 'Second Term', ['p1']); let v = await both('p1'); assert.strictEqual(v.totalDue, 45000);
    await pay('p1', 5000);
    await rollTo('2025/2026', 'Third Term', ['p1']); v = await both('p1'); assert.strictEqual(v.arrears, 40000); assert.strictEqual(v.totalDue, 70000);
    await rollTo('2026/2027', 'First Term', ['p1']); v = await both('p1'); assert.strictEqual(v.totalDue, 120000);
  });
  await test('old single-total record applies to all three terms', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure');
    for (const t of ['Second Term', 'Third Term']) { await rollTo('2025/2026', t, ['p1']); assert.strictEqual((await both('p1')).amountDue, 30000); }
  });
  await test('term fees: editing one term leaves the others and closed history alone', async () => {
    seedTerms('c1', 50000, 35000, 35000); seedPupil('p1'); await sync(['p1'], 'ensure'); await pay('p1', 50000);
    await rollTo('2025/2026', 'Second Term', ['p1']); await pay('p1', 35000);
    await rollTo('2025/2026', 'Third Term', ['p1']); await pay('p1', 35000);
    seedTerms('c1', 60000, 35000, 35000);        // next year's First Term fee, set during Third Term
    assert.strictEqual((await both('p1')).balance, 0);
    assert.strictEqual((await both('p1', '2025/2026', 'First Term')).amountDue, 50000);
    await rollTo('2026/2027', 'First Term', ['p1']);
    const v = await both('p1'); assert.strictEqual(v.amountDue, 60000); assert.strictEqual(v.arrears, 0);
  });
  await test('sealed: fee edited after rollover, then "Migrate Arrears" run again, does not re-price the closed term', async () => {
    seedTerms('c1', 50000, 35000, 35000); seedPupil('p1'); await sync(['p1'], 'ensure'); await pay('p1', 40000);
    await rollTo('2025/2026', 'Second Term', ['p1']);
    seedTerms('c1', 90000, 35000, 35000);
    await sync(['p1'], 'rollover'); await sync(['p1'], 'rollover');
    assert.strictEqual((await both('p1')).arrears, 10000);
    assert.strictEqual(rec('p1', '2025/2026', 'First Term').balance, 10000);
  });
  await test('records closed by the previous version (no seal) are not re-priced by a later fee edit', async () => {
    seedPupil('p1'); setTerm('2025/2026', 'Second Term');
    const base = { pupilId: 'p1', session: '2025/2026', classId: 'c1', baseFee: 30000 };
    put('payments/p1_2025-2026_First Term', { ...base, term: 'First Term', totalDue: 30000, totalPaid: 10000, balance: 20000, arrears: 0 });
    put('payments/p1_2025-2026_Second Term', { ...base, term: 'Second Term', totalDue: 50000, totalPaid: 0, balance: 50000, arrears: 20000 });
    seedTerms('c1', 90000, 30000, 30000);
    await sync(['p1'], 'rollover');
    assert.strictEqual((await both('p1')).arrears, 20000);
    assert.ok(rec('p1', '2025/2026', 'First Term').sealedAt);
  });
  await test('payment made after a term change but before rollover still charges correct arrears', async () => {
    seedTerms('c1', 50000, 35000, 35000); seedPupil('p1'); await sync(['p1'], 'ensure'); await pay('p1', 10000);
    seedTerms('c1', 55000, 35000, 35000);                       // First Term fee raised while it was running
    setTerm('2025/2026', 'Second Term');                        // rollover not run yet
    const r = await pay('p1', 1000);
    assert.strictEqual(getDoc('payment_transactions/' + r.receiptNo).data.arrears, 45000);
    await sync(['p1'], 'rollover'); assert.strictEqual((await both('p1')).balance, 79000);
  });
  await test('term set back by mistake then forward again: edits made meanwhile count', async () => {
    seedTerms('c1', 50000, 35000, 35000); seedPupil('p1'); await sync(['p1'], 'ensure');
    await rollTo('2025/2026', 'Second Term', ['p1']);
    await rollTo('2025/2026', 'First Term', ['p1']); await pay('p1', 20000);
    seedTerms('c1', 45000, 35000, 35000);
    await rollTo('2025/2026', 'Second Term', ['p1']);
    assert.strictEqual((await both('p1')).arrears, 25000);
  });
  await test('term with no fee: old debt stays, payment refused, rollover reports it', async () => {
    seedTerms('c1', 50000); seedPupil('p1'); seedPupil('p2'); await sync(['p1', 'p2'], 'ensure'); await pay('p1', 10000); await pay('p2', 50000);
    const r = await rollTo('2025/2026', 'Second Term', ['p1', 'p2']);
    assert.strictEqual(r.feeMissing, 2); assert.deepStrictEqual(r.feeMissingClasses, ['Primary 1']); assert.strictEqual(r.totalArrears, 40000);
    const v = await both('p1'); assert.strictEqual(v.arrears, 40000); assert.strictEqual(v.balance, 40000); assert.strictEqual(v.feeMissing, true);
    assert.ok((await view('p2')).reason);
    await rejects(pay('p2', 100), /No Second Term fee/);
    seedTerms('c1', 50000, 35000);
    await pay('p1', 100); assert.strictEqual((await both('p1')).balance, 74900); assert.strictEqual((await both('p2')).balance, 35000);
  });
  await test('two terms never synced and one unpriced: debt is not lost down the chain', async () => {
    seedTerms('c1', 50000, 0, 35000); seedPupil('p1');
    setTerm('2025/2026', 'Third Term');
    assert.strictEqual((await both('p1')).arrears, 50000);
  });
  await test('promotion: closed term priced from the old class, same term', async () => {
    seedTerms('c1', 50000, 35000, 30000); seedTerms('c2', 80000, 60000, 60000); seedPupil('p1');
    setTerm('2025/2026', 'Third Term'); await sync(['p1'], 'ensure'); await pay('p1', 10000);
    const before = (await both('p1')).balance;
    put('pupils/p1', { ...getDoc('pupils/p1').data, class: { id: 'c2', name: 'Primary 2' } });
    await rollTo('2026/2027', 'First Term', ['p1']);
    const v = await both('p1'); assert.strictEqual(v.arrears, before); assert.strictEqual(v.amountDue, 80000);
  });
  const promote = async (id, fromSession) => {   // what the admin screen does around a promotion
    await worker.financeSync({}, {}, { pupilIds: [id], mode: 'promotion', fromSession });
    put('pupils/' + id, { ...getDoc('pupils/' + id).data, class: { id: 'c2', name: 'Primary 2' } });
    finance.clearFeeCache();
    if (fromSession !== SETTINGS.session) await sync([id], 'rollover');
  };
  await test('promotion before the year ends: running term stays billed at the old class', async () => {
    seedTerms('c1', 50000, 35000, 30000); seedTerms('c2', 80000, 60000, 60000); seedPupil('p1');
    setTerm('2025/2026', 'Third Term'); await sync(['p1'], 'ensure'); await pay('p1', 10000);
    await promote('p1', '2025/2026');
    let v = await both('p1'); assert.strictEqual(v.amountDue, 30000); assert.strictEqual(v.className, 'Primary 1');
    await pay('p1', 5000); await sync(['p1'], 'rollover'); assert.strictEqual((await both('p1')).totalDue, v.totalDue);
    const owed = (await both('p1')).balance;
    await rollTo('2026/2027', 'First Term', ['p1']); v = await both('p1');
    assert.strictEqual(v.arrears, owed); assert.strictEqual(v.amountDue, 80000);
  });
  await test('promotion after the new session started: new term follows the new class', async () => {
    seedTerms('c1', 50000, 35000, 30000); seedTerms('c2', 80000, 60000, 60000); seedPupil('p1', { admissionTerm: 'Third Term' });
    setTerm('2025/2026', 'Third Term'); await sync(['p1'], 'ensure'); await pay('p1', 20000);
    await rollTo('2026/2027', 'First Term', ['p1']); await promote('p1', '2025/2026');
    assert.strictEqual((await both('p1')).amountDue, 80000); assert.strictEqual(rec('p1', '2026/2027', 'First Term').classId, 'c2');
    await rollTo('2026/2027', 'Second Term', ['p1']);
    assert.strictEqual((await both('p1')).arrears, 90000);        // 10000 (Third) + 80000 (First at Primary 2)
    assert.strictEqual((await both('p1', '2025/2026', 'Third Term')).amountDue, 30000);
  });
  await test('term fee not set: old debt can still be paid, but no more than the debt', async () => {
    seedTerms('c1', 50000); seedPupil('p1'); await sync(['p1'], 'ensure'); await pay('p1', 10000);
    await rollTo('2025/2026', 'Second Term', ['p1']);
    await rejects(pay('p1', 40001), /Overpayment/);
    await pay('p1', 15000); assert.strictEqual((await both('p1')).balance, 25000);
    seedTerms('c1', 50000, 35000); assert.strictEqual((await both('p1')).balance, 60000);
  });
  await test('long chain of unpriced terms stays within the server read limit', async () => {
    seedTerms('c1', 50000); for (const id of ['a','b','c','d']) seedPupil(id);
    await sync(['a','b','c','d'], 'ensure');
    let calls = 0; const g = deps.fsGet, q = deps.fsQuery, c = deps.fsCommit;
    const counted = W({ ...deps, fsGet: (e, p) => { calls++; return g(e, p); }, fsQuery: (...x) => { calls++; return q(...x); }, fsCommit: (...x) => { calls++; return c(...x); } });
    for (const t of ['Second Term', 'Third Term']) { setTerm('2025/2026', t); calls = 0; await counted.financeSync({}, {}, { pupilIds: ['a','b','c','d'], mode: 'rollover' }); console.log('     database calls:', t, calls); assert.ok(calls <= 46, t + ': ' + calls); }
  });
  await test('discount applies to each term fee', async () => {
    seedTerms('c1', 50000, 35000, 35000); seedPupil('p1', { feeAdjustmentPercent: -10 });
    assert.strictEqual((await both('p1')).amountDue, 45000);
    await rollTo('2025/2026', 'Second Term', ['p1']); assert.strictEqual((await both('p1')).amountDue, 31500);
  });

  // ───── former pupils ─────
  const graduate = (id, session = SETTINGS.session, extra = {}) => put('pupils/' + id, { ...getDoc('pupils/' + id).data,
    status: 'alumni', isActive: false, class: { id: null, name: null }, finalClass: 'Primary 1', graduationSession: session, ...extra });
  const recordOf = (id, s, t) => (getDoc(`payments/${id}_${s.replace('/', '-')}_${t}`) || {}).data;
  async function yearWithDebt(id) {          // ends Third Term 2025/2026 owing 90000 - 50000 = 40000
    seedPupil(id); await sync([id], 'ensure'); await pay(id, 20000);
    await rollTo('2025/2026', 'Second Term', [id]); await pay(id, 30000);
    await rollTo('2025/2026', 'Third Term', [id]);
    assert.strictEqual((await both(id)).balance, 40000);
  }
  await test('graduate debt: listed, payable in later terms, never re-billed', async () => {
    await yearWithDebt('p1'); graduate('p1');
    let v = await both('p1'); assert.strictEqual(v.balance, 40000); assert.strictEqual(v.amountDue, 30000);
    assert.ok((await finance.getOutstandingFeesReport(null, '2025/2026', 'Third Term')).some(r => r.pupilId === 'p1' && r.balance === 40000));
    seedFee('c1', 99999);                                        // fee changes never touch a graduate
    await rollTo('2026/2027', 'First Term', ['p1']);
    v = await both('p1'); assert.strictEqual(v.balance, 40000); assert.strictEqual(v.amountDue, 0); assert.strictEqual(v.arrears, 40000);
    await rejects(pay('p1', 40001), /Overpayment/);
    const r = await pay('p1', 15000); assert.strictEqual(r.newBalance, 25000); assert.strictEqual(r.arrearsPayment, 15000); assert.strictEqual(r.currentTermPayment, 0);
    v = await both('p1'); assert.strictEqual(v.balance, 25000); assert.strictEqual(v.totalPaid, 15000);
    assert.strictEqual(recordOf('p1', '2026/2027', 'First Term').debtOnly, true);
    await rollTo('2026/2027', 'Second Term', ['p1']);
    v = await both('p1'); assert.strictEqual(v.balance, 25000); assert.strictEqual(v.totalPaid, 0);
    await pay('p1', 5000); await rollTo('2027/2028', 'First Term', ['p1']);
    assert.strictEqual((await both('p1')).balance, 20000);
    assert.strictEqual((await both('p1', '2025/2026', 'Third Term')).balance, 40000, 'history unchanged');
    assert.strictEqual((await both('p1', '2026/2027', 'First Term')).balance, 25000, 'history of paid term');
    await pay('p1', 20000); assert.strictEqual((await both('p1')).balance, 0);
    await rejects(pay('p1', 1), /Nothing is owed/);
    await rollTo('2027/2028', 'Second Term', ['p1']); assert.ok((await view('p1')).reason);
    assert.ok(!(await finance.getOutstandingFeesReport(null, '2027/2028', 'Second Term')).length);
  });
  await test('graduate paying in their final term keeps the fee on that record', async () => {
    await yearWithDebt('p1'); graduate('p1'); await pay('p1', 40000);
    const d = recordOf('p1', '2025/2026', 'Third Term'); assert.strictEqual(d.amountDue, 30000); assert.strictEqual(d.balance, 0); assert.strictEqual(d.totalDue, 40000);
    assert.strictEqual((await both('p1')).balance, 0);
  });
  await test('approved after the new session started: the new First Term is not owed', async () => {
    await yearWithDebt('p1'); seedFee('c1', 30000);
    await rollTo('2026/2027', 'First Term', ['p1']);            // phantom First Term record
    graduate('p1', '2025/2026');
    let v = await both('p1'); assert.strictEqual(v.balance, 40000); assert.strictEqual(v.amountDue, 0);
    await pay('p1', 10000); v = await both('p1'); assert.strictEqual(v.balance, 30000);
    assert.strictEqual(recordOf('p1', '2026/2027', 'First Term').amountDue, 0);
  });
  await test('promotion job does not bill a pupil who is graduating late', async () => {
    await yearWithDebt('p1'); setTerm('2026/2027', 'First Term');
    await worker.financeSync({}, {}, { pupilIds: ['p1'], mode: 'promotion', fromSession: '2025/2026', leavingIds: ['p1'] });
    assert.ok(!recordOf('p1', '2026/2027', 'First Term')); assert.ok(recordOf('p1', '2025/2026', 'Third Term').sealedAt);
    graduate('p1', '2025/2026'); assert.strictEqual((await both('p1')).balance, 40000);
  });
  await test('former pupil with exit term, and restore to active', async () => {
    await yearWithDebt('p1'); graduate('p1', undefined, { graduationSession: null, exitSession: '2025/2026', exitTerm: 'Third Term' });
    await rollTo('2026/2027', 'First Term', ['p1']); await pay('p1', 10000);
    put('pupils/p1', { ...getDoc('pupils/p1').data, status: 'active', isActive: true, class: { id: 'c1', name: 'Primary 1' }, exitSession: null, exitTerm: null });
    await sync(['p1'], 'rollover');
    assert.strictEqual(recordOf('p1', '2026/2027', 'First Term').debtOnly, false);
    const v = await both('p1'); assert.strictEqual(v.totalPaid, 10000); assert.strictEqual(v.balance, 40000 + 30000 - 10000);
  });

  // ───── skipped terms ─────
  const fees3 = (a, b, c) => seedTerms('c1', a, b, c);
  async function openFirst(id) {             // owes First Term; fee then raised with no further sync
    fees3(50000, 30000, 30000); seedPupil(id); await sync([id], 'ensure'); await pay(id, 10000); fees3(55000, 30000, 30000);
  }
  await test('First -> Third: First Term is recalculated, Second billed once', async () => {
    await openFirst('p1'); await rollTo('2025/2026', 'Third Term', ['p1']);
    const v = await both('p1'); assert.strictEqual(v.arrears, 45000 + 30000); assert.strictEqual(v.balance, 105000);
    assert.ok(recordOf('p1', '2025/2026', 'First Term').sealedAt); assert.strictEqual(recordOf('p1', '2025/2026', 'First Term').balance, 45000);
    assert.strictEqual(recordOf('p1', '2025/2026', 'Second Term').balance, 75000);
    fees3(99000, 99000, 30000); await sync(['p1'], 'rollover'); assert.strictEqual((await both('p1')).arrears, 75000, 'closed terms frozen');
  });
  await test('First -> Third: payment before anyone runs the rollover', async () => {
    await openFirst('p1'); setTerm('2025/2026', 'Third Term'); finance.clearFeeCache();
    const r = await pay('p1', 75000); assert.strictEqual(r.arrearsPayment, 75000); assert.strictEqual(r.newBalance, 30000);
    assert.strictEqual((await both('p1')).balance, 30000);
  });
  await test('Third -> Second of next session', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure'); await rollTo('2025/2026', 'Third Term', ['p1']); seedFee('c1', 40000);
    await rollTo('2026/2027', 'Second Term', ['p1']);
    const v = await both('p1'); assert.strictEqual(v.arrears, 30000 + 30000 + 40000 + 40000);
  });
  await test('jump after the pupil left: their last term is still recalculated', async () => {
    await openFirst('p1'); put('pupils/p1', { ...getDoc('pupils/p1').data, exitSession: '2025/2026', exitTerm: 'First Term' });
    await rollTo('2025/2026', 'Third Term', ['p1']);
    assert.strictEqual((await both('p1')).balance, 45000);
  });
  await test('admitted during a skipped run: every term since joining is recorded', async () => {
    seedPupil('p1', { admissionTerm: 'Second Term' }); setTerm('2025/2026', 'Second Term');
    await rollTo('2026/2027', 'First Term', ['p1']);
    assert.ok(recordOf('p1', '2025/2026', 'Second Term').sealedAt); assert.ok(!recordOf('p1', '2025/2026', 'First Term'));
    assert.strictEqual((await both('p1')).arrears, 60000);
  });
  await test('old records already carried forward by an earlier jump are left alone', async () => {
    fees3(70000, 30000, 30000); seedPupil('p1');
    put('payments/p1_2025-2026_First Term', { pupilId: 'p1', classId: 'c1', session: '2025/2026', term: 'First Term', baseFee: 50000, amountDue: 50000, arrears: 0, totalDue: 50000, totalPaid: 0, balance: 50000 });
    put('payments/p1_2025-2026_Third Term', { pupilId: 'p1', classId: 'c1', session: '2025/2026', term: 'Third Term', baseFee: 30000, amountDue: 30000, arrears: 50000, totalDue: 80000, totalPaid: 0, balance: 80000 });
    setTerm('2025/2026', 'Third Term'); await sync(['p1'], 'rollover');
    assert.strictEqual(recordOf('p1', '2025/2026', 'First Term').balance, 50000);
  });

  // ───── credit, long absences, call limits ─────
  await test('fee lowered or discount after payment: the extra comes off the next term', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure'); await pay('p1', 30000); seedFee('c1', 25000); finance.clearFeeCache();
    await rollTo('2025/2026', 'Second Term', ['p1']);
    let v = await both('p1'); assert.strictEqual(v.creditIn, 5000); assert.strictEqual(v.balance, 20000);
    const r = await pay('p1', 20000); assert.strictEqual(r.newBalance, 0);
    put('pupils/p1', { ...getDoc('pupils/p1').data, feeAdjustmentPercent: -100 });
    await rollTo('2025/2026', 'Third Term', ['p1']);
    v = await both('p1'); assert.strictEqual(v.balance, 0); assert.strictEqual(v.credit, 25000);   // 20000 paid + 5000 brought in
    put('pupils/p1', { ...getDoc('pupils/p1').data, feeAdjustmentPercent: 0 });
    await rollTo('2026/2027', 'First Term', ['p1']);
    // Third Term closes at 25000 (discount removed) and uses up the credit; First Term is billed in full.
    v = await both('p1'); assert.strictEqual(v.balance, 25000); await rejects(pay('p1', 25001), /Overpayment/);
  });
  await test('paid for the new term, then graduated: the extra is still shown', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure'); await pay('p1', 30000);
    setTerm('2026/2027', 'First Term'); finance.clearFeeCache(); await pay('p1', 30000);
    const owed = (await both('p1')).totalDue - 30000;          // skipped terms were still unpaid
    put('pupils/p1', { ...getDoc('pupils/p1').data, status: 'alumni', isActive: false, class: { id: null }, graduationSession: '2025/2026' });
    const v = await both('p1'); assert.strictEqual(v.balance, Math.max(0, owed - 30000)); assert.strictEqual(v.credit || 0, Math.max(0, 30000 - owed));
  });
  await test('a pupil who left years ago still owes the money', async () => {
    seedPupil('p1', { exitSession: '2025/2026', exitTerm: 'First Term' }); await sync(['p1'], 'ensure');
    setTerm('2032/2033', 'Third Term'); finance.clearFeeCache();
    assert.strictEqual((await both('p1')).balance, 30000);
    await pay('p1', 30000); assert.strictEqual((await both('p1')).balance, 0);
  });

  await test('term set back, money taken, term moved forward again: the payment still counts', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure');
    await rollTo('2025/2026', 'Second Term', ['p1']); await rollTo('2025/2026', 'Third Term', ['p1']);
    await rollTo('2026/2027', 'First Term', ['p1']);
    await rollTo('2025/2026', 'Second Term', ['p1']); await pay('p1', 60000);
    await rollTo('2026/2027', 'First Term', ['p1']);
    assert.strictEqual((await both('p1')).balance, 60000);                       // four terms billed, two paid
  });
  await test('left mid-year, exit term corrected after later records were written', async () => {
    seedPupil('p1'); await sync(['p1'], 'ensure'); await rollTo('2025/2026', 'Second Term', ['p1']);
    put('pupils/p1', { ...getDoc('pupils/p1').data, exitSession: '2025/2026', exitTerm: 'Second Term' });
    await rollTo('2025/2026', 'Third Term', ['p1']); await pay('p1', 50000);        // 60000 owed
    seedFee('c1', 20000); finance.clearFeeCache();
    await rollTo('2025/2026', 'Second Term', ['p1']);                              // wrong-term fix reprices the exit term
    await rollTo('2026/2027', 'First Term', ['p1']); await rollTo('2026/2027', 'Second Term', ['p1']);
    const v = await both('p1'); assert.strictEqual(v.balance, 0); assert.strictEqual(v.credit, 0);   // 30000 + 20000 billed, 50000 paid
  });

  const failed = results.filter(r => !r[1]);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();
