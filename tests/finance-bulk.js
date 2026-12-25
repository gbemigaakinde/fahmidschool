// Finance BULK simulation. Run: node tests/finance-bulk.js [seed]
// 120 pupils x 3 sessions x 9 terms: joins, exits, discounts, per-term fee changes, repeated rollovers, promotions, payments and overpayment attempts,
// checked against an independent ledger, admin/pupil view vs worker parity, and frozen history.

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
const PER = []; for (const s of ['2024/2025','2025/2026','2026/2027']) for (const t of ['First Term','Second Term','Third Term']) PER.push([s, t]);
const adj = (p, base) => Math.max(0, Math.round(Math.round(base + base * (p.pct||0) / 100) + (p.fix||0)));
(async () => {
  reset(); finance.clearFeeCache(); setTerm(...PER[0]);
  // one fee per class per term (First Term dearer), reused every session
  const fees = { c1: [50000, 30000, 30000], c2: [65000, 45000, 45000], c3: [80000, 60000, 60000] };
  const setFees = () => {
    for (const k in fees) put('fee_structures/fee_' + k, { terms: Object.fromEntries(['First Term','Second Term','Third Term'].map((t, i) => [t, { fees: {}, total: fees[k][i] }])) });
    finance.clearFeeCache();
  };
  setFees();
  const N = 120, pupils = [];
  for (let i = 0; i < N; i++) {
    const adm = ri(0, 5), ex = rnd() < 0.25 ? ri(adm, 8) : null;
    const m = { id: 'p' + i, cls: pick(['c1','c2']), pct: rnd() < .3 ? pick([-10,-50,-100,5]) : 0, fix: rnd() < .15 ? pick([-2000,1500]) : 0, adm, ex, close: {}, paid: {} };
    pupils.push(m);
  }
  const doc = m => ({ name: m.id, class: { id: m.cls, name: m.cls }, admissionSession: PER[m.adm][0], admissionTerm: PER[m.adm][1],
    ...(m.ex !== null ? { exitSession: PER[m.ex][0], exitTerm: PER[m.ex][1] } : {}),
    ...(m.pct ? { feeAdjustmentPercent: m.pct } : {}), ...(m.fix ? { feeAdjustmentAmount: m.fix } : {}) });
  const save = m => put('pupils/' + m.id, doc(m));
  pupils.forEach(save);
  const bad = []; const chk = (c, msg) => { if (!c && bad.length < 25) bad.push(msg); };
  let payments = 0, rejected = 0, grads = 0, skips = 0, debtPays = 0;
  // Terms the school never switches to (never more than two in a row, never the first or last).
  const skipped = new Set();
  for (let i = 1; i < 8; i++) if (rnd() < .2 && !(skipped.has(i - 1) && skipped.has(i - 2))) skipped.add(i);
  const enr = (m, h) => h >= m.adm && (m.ex === null || h <= m.ex);
  async function graduate(list, session) {
    if (!list.length) return;
    for (let i = 0; i < list.length; i += 4) {
      const ids = list.slice(i, i + 4).map(m => m.id);
      await worker.financeSync({}, {}, { pupilIds: ids, mode: 'promotion', fromSession: session, leavingIds: ids });
    }
    for (const m of list) {
      m.grad = true; grads++;
      put('pupils/' + m.id, { ...doc(m), status: 'alumni', isActive: false, class: { id: null, name: null }, finalClass: m.cls, graduationSession: session });
    }
  }
  for (let pi = 0; pi < PER.length; pi++) {
    const [s, t] = PER[pi];
    if (skipped.has(pi)) {                        // billed when the next run closes it, at today's fees
      skips++;
      for (const m of pupils) {
        if (m.grad) { m.close[pi] = m.close[pi - 1]; continue; }
        m.close[pi] = (m.close[pi - 1] || 0) + (enr(m, pi) ? adj(m, fees[m.cls][pi % 3]) : 0);
      }
      continue;
    }
    setTerm(s, t); finance.clearFeeCache();
    if (pi > 0) { for (let i = 0; i < N; i += 4) await sync(pupils.slice(i, i + 4).map(m => m.id), 'rollover'); }
    else { for (let i = 0; i < N; i += 4) await sync(pupils.slice(i, i + 4).map(m => m.id), 'ensure'); }
    // some are approved for graduation only after the new session has started
    if (t === 'First Term' && pi > 0) await graduate(pupils.filter(m => !m.grad && m.cls === 'c2' && m.ex === null && m.adm < pi && rnd() < .1), PER[pi - 1][0]);
    // mid-term edits
    for (const m of pupils) { if (m.grad) continue; if (rnd() < .08) { m.pct = pick([0,-10,-25,-100]); save(m); } if (rnd() < .03) { m.fix = pick([0,-1000,2000]); save(m); } }
    // edit ANY term's fee, not only the running one; closed terms must not move
    if (rnd() < .7) { const i = ri(0, 2); fees.c1[i] += 2000; fees.c2[i] += 3000; setFees(); }
    // "Migrate Arrears" pressed again after those edits
    if (pi > 0 && rnd() < .6) { for (let i = 0; i < N; i += 4) await sync(pupils.slice(i, i + 4).map(m => m.id), 'rollover'); }
    // payments
    for (const m of pupils) {
      if (m.grad) {
        const owe = m.close[pi - 1] || 0, v = await both(m.id, s, t);
        chk(v.balance === owe && (v.amountDue || 0) === 0, `GRAD ${m.id} ${s} ${t}: ${v.balance}/${owe} due ${v.amountDue}`);
        let paid = 0;
        if (rnd() < .6) {
          const rem = owe, amt = rnd() < .15 ? rem + 1 : ri(1, Math.max(1, rem));
          try { await pay(m.id, amt, s, t); paid = amt; payments++; debtPays++; chk(amt <= rem, 'grad overpay accepted ' + m.id); }
          catch (e) { rejected++; chk(amt > rem || rem <= 0, `grad unexpected reject ${m.id} ${amt}/${rem}: ${e.message.split('\n')[0]}`); }
        }
        const v2 = await both(m.id, s, t);
        chk((v2.balance || 0) === owe - paid && (v2.totalPaid || 0) === paid, `GRAD after ${m.id} ${s} ${t}: ${v2.balance}/${owe - paid}`);
        m.close[pi] = owe - paid; m.paid[pi] = paid; continue;
      }
      const enrolled = pi >= m.adm && (m.ex === null || pi <= m.ex);
      const prev = pi > 0 ? (m.close[pi - 1] || 0) : 0;
      const v = await both(m.id, s, t); const expDue = enrolled ? adj(m, fees[m.cls][pi % 3]) : 0;
      chk(v.amountDue === expDue && v.arrears === prev, `${m.id} ${s} ${t} live: due ${v.amountDue}/${expDue} arrears ${v.arrears}/${prev}`);
      let paid = 0;
      for (let k = 0; k < ri(0, 3); k++) {
        const rem = expDue + prev - paid; if (!enrolled && prev === 0) break;
        const amt = rnd() < .1 ? rem + 1 : ri(1, Math.max(1, rem)); // sometimes overpay
        try { await pay(m.id, amt, s, t); paid += amt; payments++; chk(amt <= rem, 'overpay accepted ' + m.id); }
        catch (e) { rejected++; chk(amt > rem || rem <= 0 || (expDue + prev) <= 0 || /already paid|Nothing/.test(e.message), `unexpected reject ${m.id} ${amt} rem ${rem}: ${e.message.split('\n')[0]}`); }
      }
      const exp = Math.max(0, (enrolled ? expDue : 0) + prev - paid);
      if (enrolled || prev > 0) { const v2 = await both(m.id, s, t); chk(v2.balance === exp && v2.totalPaid === paid, `${m.id} ${s} ${t} after pay: bal ${v2.balance}/${exp} paid ${v2.totalPaid}/${paid}`); }
      m.close[pi] = (enrolled || prev > 0) ? exp : 0; m.paid[pi] = paid;
    }
    // end of session: promote some (class changes before next rollover)
    if (t === 'Third Term' && pi < 8) for (const m of pupils) if (!m.grad && m.cls === 'c1' && rnd() < .6) { m.cls = 'c2'; m.movedAt = pi; save(m); }
    if (t === 'Third Term' && pi < 8) await graduate(pupils.filter(m => !m.grad && m.cls === 'c2' && m.ex === null && m.movedAt !== pi && m.adm <= pi && rnd() < .15), s);
    // historical frozen views: every closed term of every pupil must still equal what was closed with
    if (pi < 8) {} 
    for (let h = 0; h <= pi; h++) for (const m of pupils.filter((_, j) => j % 7 === 0)) {
      if (h === pi) continue; // current term is live
      if (skipped.has(h) && !m.grad && !getDoc(`payments/${m.id}_${PER[h][0].replace('/', '-')}_${PER[h][1]}`)) continue;
      const enr = h >= m.adm && (m.ex === null || h <= m.ex); const prev = h > 0 ? (m.close[h - 1] || 0) : 0;
      if (!enr && prev === 0) continue;
      const v = await view(m.id, PER[h][0], PER[h][1]);
      chk(v.balance === m.close[h], `HISTORY ${m.id} ${PER[h].join(' ')} viewed in ${s} ${t}: ${v.balance} vs closed ${m.close[h]}`);
    }
  }
  // summary == sum of per-pupil, final term
  const [s, t] = PER[8]; const sum = await finance.getFinancialSummary(s, t); let tot = 0; for (const m of pupils) tot += (await view(m.id, s, t)).balance;
  chk(sum.totalOutstanding === tot, `summary ${sum.totalOutstanding} vs sum ${tot}`);
  console.log(`seed ${process.argv[2]||1}: ${payments} payments, ${rejected} rejected, ${grads} graduates (${debtPays} debt payments), ${skips} skipped terms, ${bad.length} mismatches`); bad.forEach(b => console.log('  ', b));
  process.exit(bad.length ? 1 : 0);
})();
