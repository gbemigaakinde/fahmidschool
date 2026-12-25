// Finance CHAOS test. Run: node tests/finance-chaos.js [seed]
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
// 130 pupils over 5 sessions while the current term is moved forwards, skipped AND back again (as when an
// admin sets the wrong term and corrects it), pupils join at any time, leave, and pay at every point.
// Fees stay fixed, so what each pupil should owe is exactly: every term billed - every naira paid.
// With WILD=1 fees and classes also change and corrections are far more frequent; the check is then
// that the balance equals everything billed on record minus every receipt (no money lost or invented).

const WILD = !!process.env.WILD;
const PER = []; for (const y of [2025,2026,2027,2028,2029]) for (const t of ['First Term','Second Term','Third Term']) PER.push([`${y}/${y+1}`, t]);
const CLS = ['c1','c2','c3'], TN = ['First Term','Second Term','Third Term'];
const adj = (m, base) => Math.max(0, Math.round(Math.round(base + base * m.pct / 100) + m.fix));
(async () => {
  reset(); finance.clearFeeCache(); setTerm(...PER[0]);
  const fees = { c1: [50000, 30000, 30000], c2: [65000, 45000, 45000], c3: [80000, 60000, 55000] };
  const setFee = () => { for (const k in fees) put('fee_structures/fee_' + k, { terms: Object.fromEntries(TN.map((t, i) => [t, { fees: {}, total: fees[k][i] }])) }); };
  setFee();
  const bad = []; let checks = 0; const chk = (c, m) => { checks++; if (!c && bad.length < 15) bad.push(m); };
  const members = []; let next = 0, payments = 0, refused = 0, back = 0, jumps = 0, high = 0, pi = 0;
  const join = (at) => {
    const m = { id: 'p' + next++, cls: pick(CLS), adm: at, ex: null, paid: 0,
      pct: rnd() < .25 ? pick([-25,-50,-100,10]) : 0, fix: rnd() < .15 ? pick([-3000,2500]) : 0 };
    put('pupils/' + m.id, { name: m.id, class: { id: m.cls, name: m.cls }, admissionSession: PER[at][0], admissionTerm: PER[at][1],
      feeAdjustmentPercent: m.pct, feeAdjustmentAmount: m.fix });
    members.push(m);
  };
  const charged = (m, upto) => { let sum = 0; for (let h = m.adm; h <= Math.min(upto, m.ex ?? upto); h++) sum += adj(m, fees[m.cls][h % 3]); return sum; };
  const rollover = async list => { for (let i = 0; i < list.length; i += 4) { const r = await sync(list.slice(i, i + 4).map(m => m.id)); chk(r.errors === 0, 'sync error'); } };
  const moveTo = async to => { pi = to; setTerm(...PER[pi]); finance.clearFeeCache(); await rollover(members.filter(m => m.adm <= pi)); };
  for (let i = 0; i < 90; i++) join(0);
  await rollover(members);

  async function payments_() {
    for (const m of members) {
      if (m.adm > pi || rnd() > .35) continue;
      const v = await both(m.id); const bal = v.balance || 0;
      const amt = rnd() < .1 ? bal + 1 : rnd() < .4 ? Math.max(1, bal) : ri(1, Math.max(1, bal));
      try { const r = await pay(m.id, amt); m.paid += amt; payments++; chk(amt <= bal && r.newBalance === bal - amt, `pay ${m.id}: ${amt} of ${bal}, new ${r.newBalance}`); }
      catch (e) { refused++; chk(amt > bal || bal === 0, `refused ${m.id} ${amt}/${bal} ${e.message.split('\n')[0]}`); }
    }
  }
  async function audit(label) {           // only meaningful at the latest term reached
    for (const m of members) {
      if (m.adm > pi) continue;
      const v = await both(m.id);
      let billed = 0;
      for (let h = 0; h <= pi; h++) billed += getDoc(`payments/${m.id}_${PER[h][0].replace('/', '-')}_${PER[h][1]}`)?.data.amountDue || 0;
      const received = [...store.entries()].filter(([k, r]) => k.startsWith('payment_transactions/') && r.data.pupilId === m.id).reduce((a, [, r]) => a + r.data.amountPaid, 0);
      const net = WILD ? billed - received : charged(m, pi) - m.paid;
      chk((v.balance || 0) === Math.max(0, net) && (v.credit || 0) === Math.max(0, -net),
        `${label} ${m.id} ${PER[pi].join(' ')} (adm ${m.adm}, left ${m.ex}): owes ${v.balance}/${Math.max(0, net)} credit ${v.credit || 0}/${Math.max(0, -net)}`);
    }
  }
  while (high < PER.length - 1) {
    await payments_();
    // the admin picks the wrong (later or earlier) term, takes money, then corrects it
    if (rnd() < (WILD ? .85 : .3) && high > 0) {
      const wrong = rnd() < .5 ? ri(WILD ? 0 : Math.max(0, high - 3), high - 1) : Math.min(PER.length - 1, high + ri(1, 2));
      if (wrong < high) { await moveTo(wrong); back++; await payments_(); await moveTo(high); }
    }
    let to = high + 1; if (rnd() < .2 && to < PER.length - 1) { to++; jumps++; }
    high = to; await moveTo(high);
    if (WILD) {
      if (rnd() < .7) { const c = pick(CLS), i = ri(0, 2); fees[c][i] = Math.max(5000, fees[c][i] + pick([4000, -6000, -20000])); setFee(); }
      for (const m of members) if (rnd() < .04) { m.cls = pick(CLS); put('pupils/' + m.id, { ...getDoc('pupils/' + m.id).data, class: { id: m.cls, name: m.cls } }); }
      finance.clearFeeCache(); await rollover(members.filter(m => m.adm <= pi));
    }
    for (let k = ri(0, 4); k > 0; k--) { join(high); await rollover([members[members.length - 1]]); }
    for (const m of members) if (m.ex === null && m.adm <= high && rnd() < .01) {
      m.ex = high; put('pupils/' + m.id, { ...getDoc('pupils/' + m.id).data, exitSession: PER[high][0], exitTerm: PER[high][1] });
    }
    await audit('AUDIT');
  }
  const rep = await finance.getFinancialSummary(...PER[pi]);
  const owed = members.reduce((a, m) => a + Math.max(0, charged(m, pi) - m.paid), 0);
  if (!WILD) chk(rep.totalOutstanding === owed, `summary ${rep.totalOutstanding} vs ${owed}`);
  console.log(`seed ${process.argv[2]||1}: ${members.length} pupils, ${payments} payments, ${refused} overpayments refused, ${back} wrong-term corrections, ${jumps} skipped terms, ${checks} checks, ${bad.length} mismatches`);
  bad.forEach(b => console.log('  ', b));
  if (process.env.DUMP) require('fs').writeFileSync(process.env.DUMP, JSON.stringify({ db: [...store.entries()], settings: PER[pi], owed }));
  process.exit(bad.length ? 1 : 0);
})();
