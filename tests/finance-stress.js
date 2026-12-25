// Finance STRESS test. Run: node tests/finance-stress.js [seed]
// 160 pupils x 6 sessions x 18 terms, five classes and graduation: fee rises AND cuts, discounts after payment,
// skipped terms, payments before the rollover, double rollovers, bad input. Every figure is checked
// against an independent ledger that keeps ONE signed running account per pupil (debt > 0, credit < 0).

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
const rollTo = async (s, t, ids) => { setTerm(s, t); return sync(ids, 'rollover'); };

let seed = +process.argv[2] || 1; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1)); const pick = a => a[ri(0, a.length - 1)];
const PER = []; for (const y of [2024,2025,2026,2027,2028,2029]) for (const t of ['First Term','Second Term','Third Term']) PER.push([`${y}/${y+1}`, t]);
const LAST = PER.length - 1, TN = ['First Term','Second Term','Third Term'], CLS = ['c1','c2','c3','c4','c5'];
const adj = (m, base) => Math.max(0, Math.round(Math.round(base + base * (m.pct||0) / 100) + (m.fix||0)));
const pos = n => Math.max(0, n);
(async () => {
  reset(); finance.clearFeeCache(); setTerm(...PER[0]);
  const fees = Object.fromEntries(CLS.map((c, i) => [c, [50000 + i * 8000, 30000 + i * 6000, 30000 + i * 6000]]));
  const setFees = () => {
    for (const k in fees) put('fee_structures/fee_' + k, { terms: Object.fromEntries(TN.map((t, i) => [t, { fees: {}, total: fees[k][i] }])) });
    finance.clearFeeCache();
  };
  setFees();
  const N = 160, pupils = [];
  for (let i = 0; i < N; i++) {
    const adm = rnd() < .6 ? 0 : ri(0, LAST - 3), ex = rnd() < .12 ? ri(adm, LAST) : null;
    pupils.push({ id: 'p' + i, cls: pick(CLS), pct: rnd() < .3 ? pick([-10,-50,-100,5]) : 0, fix: rnd() < .15 ? pick([-2000,1500]) : 0, adm, ex, close: {}, paid: {} });
  }
  const doc = m => ({ name: m.id, class: { id: m.cls, name: m.cls }, admissionSession: PER[m.adm][0], admissionTerm: PER[m.adm][1],
    ...(m.ex !== null ? { exitSession: PER[m.ex][0], exitTerm: PER[m.ex][1] } : {}),
    ...(m.pct ? { feeAdjustmentPercent: m.pct } : {}), ...(m.fix ? { feeAdjustmentAmount: m.fix } : {}) });
  const save = m => put('pupils/' + m.id, doc(m));
  const bad = []; let checks = 0; const chk = (c, msg) => { checks++; if (!c && bad.length < 20) bad.push(msg); };
  let payments = 0, rejected = 0, grads = 0, skips = 0, credits = 0, attacks = 0, early = 0;
  const receipts = new Set();
  const skipped = new Set();
  for (let i = 1; i < LAST; i++) if (rnd() < .15 && !(skipped.has(i - 1) && skipped.has(i - 2))) skipped.add(i);
  const enr = (m, h) => h >= m.adm && (m.ex === null || h <= m.ex);
  const bill = (m, h) => enr(m, h) ? adj(m, fees[m.cls][h % 3]) : 0;
  const chunks = (list, n) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n).map(m => m.id)); return out; };
  const syncAll = async (list, mode, twice) => {
    for (const ids of chunks(list, 4)) {
      const res = twice ? await Promise.all([sync(ids, mode), sync(ids, mode)]) : [await sync(ids, mode)];
      res.forEach(r => chk(r.errors === 0, 'sync error ' + ids));
    }
  };
  const members = [];   // pupils who have joined the school so far

  async function tryPay(m, s, t, amt, rem) {
    try {
      const r = await pay(m.id, amt, s, t); payments++;
      chk(amt <= rem, `overpay accepted ${m.id} ${amt}>${rem}`);
      chk(r.arrearsPayment + r.currentTermPayment === amt && r.newBalance === rem - amt, `receipt maths ${m.id}: ${r.newBalance} vs ${rem - amt}`);
      chk(!receipts.has(r.receiptNo), 'duplicate receipt'); receipts.add(r.receiptNo);
      return amt;
    } catch (e) { rejected++; chk(amt > rem || rem <= 0, `unexpected reject ${m.id} ${s} ${t} ${amt}/${rem}: ${e.message.split('\n')[0]}`); return 0; }
  }
  async function payRandom(m, s, t, rem, times) {
    let got = 0;
    for (let k = 0; k < times; k++) {
      const left = rem - got;
      const amt = rnd() < .1 ? pos(left) + 1 : rnd() < .4 ? Math.max(1, left) : ri(1, Math.max(1, left));
      got += await tryPay(m, s, t, amt, left);
    }
    return got;
  }
  async function graduate(list, session) {
    if (!list.length) return;
    for (const ids of chunks(list, 4)) await worker.financeSync({}, {}, { pupilIds: ids, mode: 'promotion', fromSession: session, leavingIds: ids });
    for (const m of list) {
      m.grad = true; grads++;
      put('pupils/' + m.id, { ...doc(m), status: 'alumni', isActive: false, class: { id: null, name: null }, finalClass: m.cls, graduationSession: session });
    }
  }
  const edits = () => {
    for (const m of members) { if (m.grad) continue; if (rnd() < .06) { m.pct = pick([0,-10,-25,-100]); save(m); } if (rnd() < .03) { m.fix = pick([0,-1000,2000]); save(m); } }
    if (rnd() < .6) { const i = ri(0, 2), d = pick([2000, 3000, -4000, -10000]); for (const c of CLS) fees[c][i] = Math.max(5000, fees[c][i] + d); setFees(); }
  };
  const snapshot = () => JSON.stringify([...store.entries()].filter(([k]) => /^(payments|payment_transactions)\//.test(k)).map(([k, r]) => [k, r.data.totalPaid ?? r.data.amountPaid]));
  async function attack(s, t) {
    const m = members.find(x => !x.grad && enr(x, PER.findIndex(p => p[0] === s && p[1] === t))); if (!m) return;
    const before = snapshot();
    const tries = [[0], [-500], [10.5], ['abc'], [''], [null], [1e12], [Infinity], [NaN], ['1e3'],
      [100, '2001/2002', t], [100, s, 'Fourth Term'], [100, s, TN[(TN.indexOf(t) + 1) % 3]]];
    for (const [amt, ss = s, tt = t] of tries) {
      attacks++; let ok = false; try { await pay(m.id, amt, ss, tt); ok = true; } catch (e) {}
      chk(!ok, `bad payment accepted: ${String(amt)} ${ss} ${tt}`);
    }
    for (const id of ['nobody', '', 'p1/../p2']) { let ok = false; try { await pay(id, 100, s, t); ok = true; } catch (e) {} chk(!ok, 'bad pupil accepted ' + id); }
    chk(snapshot() === before, 'a rejected payment changed the books');
  }

  for (let pi = 0; pi <= LAST; pi++) {
    const [s, t] = PER[pi];
    for (const m of pupils) if (m.adm === pi) { save(m); members.push(m); }
    if (skipped.has(pi)) {
      skips++;
      for (const m of members) m.close[pi] = m.grad ? m.close[pi - 1] : (m.close[pi - 1] || 0) + bill(m, pi);
      continue;
    }
    setTerm(s, t); finance.clearFeeCache();
    // a few parents pay before anyone has run the rollover
    const paidEarly = new Map();
    for (const m of members) if (!m.grad && pi > 0 && m.adm < pi && rnd() < .05) {
      const rem = (m.close[pi - 1] || 0) + bill(m, pi);
      const got = await payRandom(m, s, t, rem, 1); if (got) { paidEarly.set(m.id, got); early++; }
    }
    await syncAll(members, pi === 0 ? 'ensure' : 'rollover', rnd() < .2);
    if (t === 'First Term' && pi > 0) await graduate(members.filter(m => !m.grad && m.cls === 'c5' && m.ex === null && m.adm < pi && rnd() < .1), PER[pi - 1][0]);
    edits();
    if (pi > 0 && rnd() < .5) await syncAll(members, 'rollover');
    await attack(s, t);
    for (const m of members) {
      const prev = pi > 0 ? (m.close[pi - 1] || 0) : 0;
      if (m.grad) {
        const first = paidEarly.get(m.id) || 0;      // paid for the new term, then graduated
        const got = first + (rnd() < .5 ? await payRandom(m, s, t, prev - first, 1) : 0);
        const v = await both(m.id, s, t);
        chk((v.balance || 0) === pos(prev - got) && (v.amountDue || 0) === 0 && (v.totalPaid || 0) === got && (v.credit || 0) === pos(got - prev), `GRAD ${m.id} ${s} ${t}: bal ${v.balance}/${pos(prev - got)}`);
        m.close[pi] = prev - got; m.paid[pi] = got; continue;
      }
      const due = bill(m, pi), first = paidEarly.get(m.id) || 0;
      const got = first + await payRandom(m, s, t, due + prev - first, enr(m, pi) || prev > 0 ? pick([0,0,1,1,2,3]) : 0);
      m.paid[pi] = got; m.close[pi] = prev + due - got;
      const v = await both(m.id, s, t);
      chk((v.balance || 0) === pos(prev + due - got) && (v.totalPaid || 0) === got && (v.credit || 0) === pos(got - due - prev),
        `LIVE ${m.id} ${s} ${t}: bal ${v.balance}/${pos(prev + due - got)} paid ${v.totalPaid}/${got} credit ${v.credit}/${pos(got - due - prev)}`);
    }
    // fees and discounts changed again AFTER people have paid: this is what creates credits
    if (rnd() < .5) {
      edits();
      for (const m of members) if (!m.grad) {
        const prev = pi > 0 ? (m.close[pi - 1] || 0) : 0; m.close[pi] = prev + bill(m, pi) - m.paid[pi];
        const v = await both(m.id, s, t);
        chk((v.balance || 0) === pos(m.close[pi]), `AFTER EDIT ${m.id} ${s} ${t}: ${v.balance}/${pos(m.close[pi])}`);
      }
      if (rnd() < .5) await syncAll(members, 'rollover');
    }
    credits += members.filter(m => m.close[pi] < 0).length;
    if (t === 'Third Term' && pi < LAST) {
      const leaving = members.filter(m => !m.grad && m.cls === 'c5' && m.ex === null && rnd() < .7);
      for (const m of members) if (!m.grad && m.cls !== 'c5' && rnd() < .8) { m.cls = CLS[CLS.indexOf(m.cls) + 1]; save(m); }
      await graduate(leaving, s);
    }
  }

  // ───── final audit: every pupil, every term ─────
  const [s, t] = PER[LAST];
  for (let h = 0; h < LAST; h++) for (const m of members) {
    if (h < m.adm) continue;
    if (skipped.has(h) && !m.grad && !getDoc(`payments/${m.id}_${PER[h][0].replace('/', '-')}_${PER[h][1]}`)) continue;
    if (!enr(m, h) && !m.close[h - 1]) continue;
    const v = await view(m.id, PER[h][0], PER[h][1]);
    chk((v.balance || 0) === pos(m.close[h]), `HISTORY ${m.id} ${PER[h].join(' ')}: ${v.balance} vs ${pos(m.close[h])}`);
  }
  const doc2 = m => getDoc('pupils/' + m.id).data;
  const txs = [...store.entries()].filter(([k]) => k.startsWith('payment_transactions/')).map(([, r]) => r.data);
  chk(txs.length === payments, `receipts stored ${txs.length} vs accepted ${payments}`);
  let owed = 0, creditTotal = 0;
  for (const m of members) {
    const net = m.close[LAST] || 0; owed += pos(net); creditTotal += pos(-net);
    const v = await view(m.id, s, t);
    chk((v.balance || 0) === pos(net), `FINAL ${m.id}: ${v.balance} vs ${pos(net)}`);
    // no money created or lost: what was billed minus what was received is what is left
    let billed = 0;
    for (const [k, r] of store) if (k.startsWith(`payments/${m.id}_`) && !r.data.debtOnly &&
      !(m.grad && +r.data.session.slice(0, 4) > +doc2(m).graduationSession.slice(0, 4))) billed += r.data.amountDue || 0;
    const received = txs.filter(x => x.pupilId === m.id).reduce((a, x) => a + x.amountPaid, 0);
    const current = m.grad ? 0 : (getDoc(`payments/${m.id}_${s.replace('/', '-')}_${t}`)?.data.amountDue || 0);
    const stale = m.grad ? 0 : bill(m, LAST) - current;   // a fee edited after the last rollover
    chk(billed + stale - received === net, `MONEY ${m.id}: billed ${billed + stale} - received ${received} != ${net}`);
  }
  const sum = await finance.getFinancialSummary(s, t); chk(sum.totalOutstanding === owed, `summary ${sum.totalOutstanding} vs ${owed}`);
  const rep = await finance.getOutstandingFeesReport(null, s, t); const repSum = rep.reduce((a, r) => a + r.balance, 0);
  chk(repSum === owed, `outstanding report ${repSum} vs ${owed}`);
  console.log(`seed ${process.argv[2]||1}: ${members.length} pupils, ${LAST + 1} terms, ${payments} payments (${early} before rollover), ${rejected} overpayments refused, ${attacks} bad inputs, ${grads} graduates, ${skips} skipped terms, ${credits} credit positions, ${checks} checks, ${bad.length} mismatches`);
  bad.forEach(b => console.log('  ', b));
  process.exit(bad.length ? 1 : 0);
})();
