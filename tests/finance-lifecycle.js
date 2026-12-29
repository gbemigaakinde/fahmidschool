// Finance LIFECYCLE test. Run: node tests/finance-lifecycle.js [seed]
// 320+ pupils, 4 sessions, all 12 terms in order. It drives the REAL admin actions from js/admin.js
// (start new session, change term, promotion, save fees, add/edit pupil, bulk class move, restore from
// alumni) plus js/finance.js and worker/index.js, and compares everything with a ledger of its own:
// one signed running account per pupil, "what was billed minus what was actually paid".
const fs = require('fs'), path = require('path'), assert = require('assert');
const root = process.env.ROOT || path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const log = console.log; console.log = console.warn = console.error = () => {};
if (process.env.DEBUG) console.error = (...a) => log(...a);

// ───────────── in-memory Firestore ─────────────
const store = new Map(); let tick = 1;
const clone = d => d === undefined ? undefined : JSON.parse(JSON.stringify(d));
const DEL = '__delete__';
function resolve(prev, data, dotted) {
  const out = prev ? clone(prev) : {};
  for (let [k, v] of Object.entries(data)) {
    const parts = dotted ? k.split('.') : [k];
    let o = out;
    while (parts.length > 1) { const p = parts.shift(); o = o[p] = o[p] || {}; }
    k = parts[0];
    if (v === DEL) delete o[k];
    else if (v && v.__union) o[k] = (o[k] || []).concat(clone(v.__union));
    else if (v !== undefined) o[k] = clone(v);
  }
  return out;
}
const put = (p, d) => store.set(p, { data: clone(d), updateTime: 't' + (tick++) });
const getDoc = p => store.get(p);
const field = (d, f) => f.split('.').reduce((o, k) => o == null ? o : o[k], d);
const rows = c => [...store].filter(([k]) => k.startsWith(c + '/') && k.split('/').length === 2);
let autoId = 0;
function docRef(c, id) {
  const p = c + '/' + id;
  return {
    id, path: p,
    async get() { const r = getDoc(p); return { exists: !!r, id, ref: docRef(c, id), data: () => r && clone(r.data) }; },
    async set(d, o) { put(p, resolve(o && o.merge && getDoc(p) ? getDoc(p).data : null, d, false)); },
    async update(d) { assert(getDoc(p), 'update of missing ' + p); put(p, resolve(getDoc(p).data, d, true)); },
    async delete() { store.delete(p); }
  };
}
function query(c, filters = [], order = [], max = Infinity) {
  return {
    doc: id => docRef(c, id || 'auto' + (++autoId)),
    async add(d) { const r = docRef(c, 'auto' + (++autoId)); await r.set(d); return r; },
    where: (f, op, v) => query(c, filters.concat([[f, op, v]]), order, max),
    orderBy: (f, dir) => query(c, filters, order.concat([[f, dir]]), max),
    limit: n => query(c, filters, order, n),
    async get() {
      let list = rows(c).filter(([k, r]) => filters.every(([f, op, v]) => {
        const x = f === '__id__' ? k.split('/')[1] : field(r.data, f);
        return op === 'in' ? v.includes(x) : op === '>' ? x != null && x > v : x === v;
      }));
      order.forEach(([f, dir]) => list.sort((a, b) => String(field(a[1].data, f) || '').localeCompare(String(field(b[1].data, f) || '')) * (dir === 'desc' ? -1 : 1)));
      const docs = list.slice(0, max).map(([k, r]) => { const id = k.split('/')[1]; return { id, ref: docRef(c, id), exists: true, data: () => clone(r.data) }; });
      return { docs, size: docs.length, empty: !docs.length, forEach: fn => docs.forEach(fn), metadata: { fromCache: false } };
    }
  };
}
global.window = global;
global.db = {
  collection: c => query(c),
  batch() { const ops = []; return {
    set: (r, d, o) => ops.push(() => r.set(d, o)), update: (r, d) => ops.push(() => r.update(d)), delete: r => ops.push(() => r.delete()),
    async commit() { for (const op of ops) await op(); } }; },
  async runTransaction(fn) { const ops = []; const out = await fn({ get: r => r.get(),
    set: (r, d, o) => ops.push(() => r.set(d, o)), update: (r, d) => ops.push(() => r.update(d)) }); for (const op of ops) await op(); return out; }
};
global.firebase = { firestore: {
  FieldValue: { serverTimestamp: () => new Date().toISOString(), arrayUnion: (...v) => ({ __union: v }), delete: () => DEL },
  Timestamp: { now: () => new Date().toISOString(), fromDate: d => d.toISOString() },
  FieldPath: { documentId: () => '__id__' }
} };
global.auth = { currentUser: { uid: 'admin1', email: 'a@x.com' } };
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

(0, eval)(read('js/finance.js').replace("'use strict';", ''));
const finance = window.finance;

// ───────────── the school server (worker/index.js) on the same store ─────────────
class HttpError extends Error { constructor(s, m) { super(m); this.status = s; } }
const wl = read('worker/index.js').split('\n');
const cut = (from, to) => wl.slice(wl.findIndex(l => l.includes(from)), wl.findIndex(l => l.includes(to))).join('\n');
const apply = writes => {
  for (const w of writes) {
    const cur = getDoc(w.p);
    if (w.o && w.o.mustNotExist && cur) { const e = new Error('exists'); e.alreadyExists = e.aborted = true; throw e; }
    if (w.op === 'update' && !cur) throw new Error('update of missing ' + w.p);
    if (w.op === 'update' && w.ut && cur.updateTime !== w.ut) { const e = new Error('aborted'); e.aborted = true; throw e; }
  }
  for (const w of writes) {
    if (w.op === 'delete') { store.delete(w.p); continue; }
    const cur = getDoc(w.p);
    put(w.p, (w.op === 'update' || w.o.merge) && cur ? { ...cur.data, ...clone(w.data) } : w.data);
  }
};
const deps = {
  fsGet: async (env, p) => { const r = getDoc(p); return r ? { id: p.split('/').pop(), data: clone(r.data), updateTime: r.updateTime } : null; },
  fsQuery: async (env, c, filters) => rows(c).filter(([, r]) => filters.every(([f, v]) => r.data[f] === v))
    .map(([k, r]) => ({ id: k.split('/')[1], data: clone(r.data), updateTime: r.updateTime })),
  fsCommit: async (env, w) => apply(w),
  runTransaction: async (env, fn) => { const r = await fn('txn'); apply(r.writes); return r.value; },
  HttpError, requireUser: async () => ({ uid: 'admin1', email: 'a@x.com' }),
  str: (v, m) => String(v == null ? '' : v).trim().slice(0, m),
  rateLimit: () => {}, roleCache: new Map(), identityToolkit: async () => ({}), ACCOUNT_KINDS: { pupil: 'pupils' }, crypto: require('crypto').webcrypto
};
const worker = new Function(...Object.keys(deps), `
  const wSet = (env, p, data, o) => ({ op: 'set', p, data, o: o || {} });
  const wUpdate = (env, p, data, ut) => ({ op: 'update', p, data, ut });
  const wDelete = (env, p) => ({ op: 'delete', p });
  const MAX_CHAIN = 15, MAX_PAYMENT = 100000000, TERM_NAMES = ['First Term','Second Term','Third Term'];
  ${cut('Fees and payments ─', 'Teacher and pupil accounts ─')}
  ${cut('async function adminDeleteUser', 'Report card: class average and position')}
  return { financePayment, financeReverse, financeSync, outstanding, adminDeleteUser };`)(...Object.values(deps));
const ROUTES = { '/finance/payment': 'financePayment', '/finance/reverse': 'financeReverse', '/finance/sync': 'financeSync', '/admin/delete-user': 'adminDeleteUser' };
window.FahmidAPI = { post: async (p, body) => clone(await worker[ROUTES[p]]({}, {}, clone(body))) };

// ───────────── the real admin actions (js/admin.js) ─────────────
const admin = read('js/admin.js');
function fn(name) {
  if (name === 'startNewSession') {          // part of its body is not indented
    const a = admin.indexOf('async function startNewSession');
    return admin.slice(a, admin.indexOf('// Make function globally available\nwindow.confirmStartNewSession', a));
  }
  const m = admin.match(new RegExp(`^(async )?function ${name}\\([\\s\\S]*?^}`, 'm'));
  assert(m, 'admin.js function not found: ' + name); return m[0];
}
function between(from, to) {
  const a = admin.indexOf(from); assert(a >= 0, 'not found in admin.js: ' + from);
  return admin.slice(a + from.length, admin.indexOf(to, a));
}
let inputs = {}, ticked = [], confirms = [], answer = () => true, toasts = [];
const element = id => ({ querySelector: () => null, value: inputs[id] === undefined ? '' : String(inputs[id]), style: {}, dataset: {}, disabled: false, selectedOptions: [{ dataset: {}, textContent: inputs['fee-class-name'] || '' }] });
global.document = { getElementById: element, querySelectorAll: () => ticked.map(v => ({ value: v, checked: true })) };
global.confirm = msg => { confirms.push(msg); return answer(msg); };
global.prompt = () => 'START NEW SESSION';
global.navigator && Object.defineProperty(global, 'navigator', { value: { userAgent: 'test' }, configurable: true });
window.showToast = (m, type) => toasts.push([type, m]);
window.handleError = (e, m) => { throw new Error(m + ': ' + e.message); };
window.combinePupilName = (...n) => n.filter(Boolean).join(' ');
window.getCurrentSettings = async () => clone(getDoc('settings/current').data);
window.createSecondaryUser = async () => inputs.__uid;
window.rollbackNewUser = async () => {};
const resetUi = () => {};
const api = new Function('deps', `
  const { resetUi } = deps;
  const FEE_TERMS = ['First Term','Second Term','Third Term'];
  const FEE_FIELDS = [['tuition','fee-tuition']];
  const PROMOTION_FEE_LANES = 2;
  const feeNaira = n => '₦' + n;
  const feeTermBoxes = () => Array.from(document.querySelectorAll('input[name="fee-term"]'));
  const setFormOpen = resetUi, loadDashboardStats = resetUi, resetFeeForm = resetUi, cancelPupilForm = resetUi, showPupilForm = resetUi, loadFeeStructures = resetUi, loadCurrentSettings = resetUi, loadSessionHistory = resetUi,
        loadPupils = resetUi, loadAlumni = resetUi, cleanup = resetUi;
  const getOnRollPupils = async () => { const s = await db.collection('pupils').get(); return { docs: s.docs.filter(d => d.data().status !== 'alumni') }; };
  ${['feeTermsOf', 'unpricedClasses', 'classesMissingFee', 'missingFeeText', 'readFeeForm', 'saveFeeStructure', 'runFinanceSync',
     'syncPupils', 'migrateArrearsOnTermChange', 'updateSessionSettings', 'startNewSession', 'executePromotion', 'deleteAlumni'].map(fn).join('\n')}
  window.migrateArrearsOnTermChange = migrateArrearsOnTermChange;
  const savePupil = async freshForm => { let handler; freshForm.addEventListener = (n, h) => { handler = h; };
    freshForm.addEventListener('submit', async (e) => {${between("freshForm.addEventListener('submit', async (e) => {\n    e.preventDefault();\n    e.stopPropagation();\n    \n    console.log('🎯 Pupil form submitted');", '\n  });\n')}\n  });
    await handler({ preventDefault() {}, stopPropagation() {} }); };
  const bulkMove = async (pupilIds, button) => { const modalId = 'm';
    await (async function () {${between(`modal.querySelector('[data-action="confirm"]').onclick = async function() {`, '\n    };\n    \n  } catch (error) {')}
    }).call(button); };
  return { saveFeeStructure, updateSessionSettings, startNewSession, executePromotion, deleteAlumni, savePupil, bulkMove };
`)({ resetUi });

// ───────────── the school ─────────────
const CLASSES = [['n1', 'Nursery 1', 20000], ['n2', 'Nursery 2', 22000], ['p1', 'Primary 1', 26000],
  ['p2', 'Primary 2', 28000], ['p3', 'Primary 3', 30000], ['p4', 'Primary 4', 33000], ['p5', 'Primary 5', 36000]];
const className = id => (CLASSES.find(c => c[0] === id) || [])[1];
const TERMS = ['First Term', 'Second Term', 'Third Term'];
const sessionName = y => `${y}/${y + 1}`;
const FIRST = 2023, TOTAL_TERMS = 12;
let seed = Number(process.argv[2]) || 1, nextRand = seed * 7919 + 13;
const rand = () => (nextRand = (nextRand * 48271) % 2147483647) / 2147483647;
const int = n => Math.floor(rand() * n);
const some = (list, n) => { const copy = list.slice(), out = []; while (out.length < n && copy.length) out.push(copy.splice(int(copy.length), 1)[0]); return out; };

// ───────────── the test's OWN ledger (never calls finance.js) ─────────────
const L = new Map();      // pupil id -> {cls, held, joined, left, grad, away, adj, charge[], paid[]}
const price = {};         // classId -> [fee for First, Second, Third] (null = not set)
let now = 0;              // term number 0..11 since 2023/2024 First Term
const session = (t = now) => sessionName(FIRST + Math.floor(t / 3));
const term = (t = now) => TERMS[t % 3];
const enrolled = (x, t) => t >= x.joined && (x.left === null || t <= x.left) && (x.grad === null || t <= x.grad) && !x.away.has(t);
function reprice(x, t = now) {
  if (!enrolled(x, t)) { delete x.charge[t]; return; }
  const fee = price[x.held && x.held.t === t ? x.held.cls : x.cls];
  const base = fee && fee[t % 3];
  if (base == null) { delete x.charge[t]; return; }
  x.charge[t] = Math.max(0, Math.round(Math.round(base + base * (x.adj.percent / 100)) + x.adj.amount));
}
const repriceAll = () => L.forEach(x => { if (!x.grad_done && x.cls) reprice(x); });
const account = (x, upTo = now) => {
  let a = 0;
  for (let t = 0; t <= upTo; t++) a += (x.charge[t] || 0) - (x.paid[t] || 0);
  return a;                // > 0 owes, < 0 in credit
};
const departed = x => x.grad !== null;

// ───────────── checking ─────────────
let checks = 0; const failures = new Map();
function expect(actual, wanted, what, detail) {
  checks++;
  if (actual === wanted) return;
  const tid = process.env.TRACE;
  if (tid && String(detail).startsWith !== undefined && String(detail).includes(tid) && !global.traced) {
    global.traced = true; const x = L.get(tid);
    log('TRACE', what, detail, actual, wanted, JSON.stringify({ ...x, away: [...x.away] }));
    rows('payments').filter(([k]) => k.includes(tid)).forEach(([k, r]) => { const d = r.data; log(k.split('/')[1], 'cls', d.classId, 'held', d.heldClassId, 'due', d.amountDue, 'arr', d.arrears, 'cin', d.creditIn, 'paid', d.totalPaid, 'bal', d.balance, 'cr', d.credit, 'sealed', !!d.sealedAt); });
    const p = getDoc('pupils/' + tid).data; log(JSON.stringify([p.class, p.feeAdjustmentHistory, p.promotionHistory, p.exitSession, p.exitTerm]));
  }
  if (!failures.has(what)) failures.set(what, { count: 0, first: `${detail}: app ${actual}, ledger ${wanted}` });
  failures.get(what).count++;
}
const who = (id, x) => `${id} [${className(x.cls) || 'alumni'}] ${term()} ${session()} joined=${x.joined} left=${x.left} grad=${x.grad}`;

async function verify(label) {
  finance.clearFeeCache();
  const all = await finance.calculateAll(session(), term());
  let owedTotal = 0;
  for (const row of all) {
    const x = L.get(row.id); assert(x, 'unknown pupil ' + row.id);
    const want = account(x), r = row.result || {};
    expect(row.error ? row.error.message : null, null, 'calculation error', who(row.id, x));
    expect(r.balance || 0, Math.max(0, want), 'balance', `${label} ${who(row.id, x)}`);
    owedTotal += Math.max(0, want);
    // A former pupil's credit is only reported while there is a position to show
    expect(r.credit || 0, Math.max(0, -want), departed(x) ? 'credit (former pupil)' : 'credit', `${label} ${who(row.id, x)}`);
  }
  for (const id of some([...L.keys()], 25)) {
    const x = L.get(id); if (!getDoc('pupils/' + id)) continue;
    const one = (await finance.calculatePupil(id, session(), term())).result;
    expect(one.balance, Math.max(0, account(x)), 'balance (record payment screen / pupil portal)', `${label} ${who(id, x)}`);
    const server = await worker.outstanding({}, id, getDoc('pupils/' + id).data, session(), term(), 0);
    expect(server.balance, Math.max(0, account(x)), 'balance (school server)', `${label} ${who(id, x)}`);
  }
  const summary = await finance.getFinancialSummary(session(), term());
  expect(summary.totalOutstanding, owedTotal, 'summary: total outstanding', label);
  const report = await finance.getOutstandingFeesReport(null, session(), term());
  expect(report.reduce((a, r) => a + r.balance, 0), owedTotal, 'outstanding report total', label);
  const cash = [...L.values()].reduce((a, x) => a + (x.paid[now] || 0), 0);
  expect(await finance.getCashReceived(session(), term()), cash, 'cash received this term', label);
}

// ───────────── actions ─────────────
const stats = { pupils: 0, payments: 0, refused: 0, duplicates: 0, badInput: 0, cancelled: 0, promoted: 0, held: 0,
  graduated: 0, moved: 0, adjusted: 0, feeChanges: 0, left: 0, returned: 0, restored: 0, deleted: 0, formerPayments: 0 };
const receipts = new Map();          // receiptNo -> {json, id, t, amount, cancelled}

async function fees(cls, total, chosen) {
  inputs = { 'fee-config-class': cls, 'fee-tuition': total, 'fee-class-name': className(cls) }; ticked = chosen;
  price[cls] = price[cls] || [null, null, null];
  chosen.forEach(t => { price[cls][TERMS.indexOf(t)] = total; });
  answer = () => true;
  await api.saveFeeStructure();
  stats.feeChanges++;
  const bad = toasts.filter(t => t[0] === 'danger'); assert(!bad.length, bad.join());
  if (chosen.includes(term())) L.forEach(x => { if (x.cls === cls || (x.held && x.held.t === now && x.held.cls === cls)) reprice(x); });
}

async function form(id, changes) {
  const d = id && getDoc('pupils/' + id).data;
  const base = d ? { 'pupil-id': id, 'pupil-first-name': d.firstName, 'pupil-last-name': d.lastName, 'pupil-class': d.class.id,
    'pupil-email': d.email, 'pupil-admission-term': d.admissionTerm, 'pupil-exit-term': d.exitTerm,
    'pupil-fee-adjustment-percent': finance.adjustmentFor(d, session(), term()).percent,
    'pupil-fee-adjustment-amount': finance.adjustmentFor(d, session(), term()).amount } : {};
  inputs = { ...base, ...changes };
  toasts = [];
  await api.savePupil({ querySelector: () => null, reset() {} });
  const bad = toasts.filter(t => t[0] === 'danger' || t[0] === 'warning'); assert(!bad.length, 'pupil form: ' + bad.join(' | '));
}

async function newPupil(cls, extra = {}) {
  const id = 'u' + String(++stats.pupils).padStart(4, '0');
  const adj = extra.adj || { percent: 0, amount: 0 };
  await form(null, { __uid: id, 'pupil-first-name': 'Pupil', 'pupil-last-name': id, 'pupil-class': cls, 'pupil-email': id + '@x.com',
    'pupil-password': 'secret123', 'pupil-admission-term': term(), 'pupil-exit-term': 'Third Term',
    'pupil-fee-adjustment-percent': adj.percent, 'pupil-fee-adjustment-amount': adj.amount });
  const x = { cls, held: null, joined: now, left: null, grad: null, away: new Set(), adj, charge: {}, paid: {} };
  L.set(id, x); reprice(x);
  return id;
}

async function adjust(id, percent, amount) {
  const x = L.get(id);
  await form(id, { 'pupil-fee-adjustment-percent': percent, 'pupil-fee-adjustment-amount': amount });
  x.adj = { percent, amount }; reprice(x); stats.adjusted++;
}

async function move(ids, cls) {
  inputs = { 'bulk-class-select-m': cls }; toasts = [];
  await api.bulkMove(ids, {});
  const bad = toasts.filter(t => t[0] === 'danger' || t[0] === 'warning'); assert(!bad.length, 'bulk move: ' + bad.join(' | '));
  ids.forEach(id => { const x = L.get(id); x.cls = cls; reprice(x); stats.moved++; });
}

async function leave(id) {
  const x = L.get(id);
  await form(id, { 'pupil-exit-term': term() });
  x.left = now; stats.left++;
}

async function comeBack(id) {
  const x = L.get(id);
  answer = () => true;                       // "they were away"
  await form(id, { 'pupil-exit-term': 'Third Term' });
  for (let t = x.left + 1; t < now; t++) x.away.add(t);
  x.left = null; reprice(x); stats.returned++;
}

async function pay(id, amount, extra) {
  return window.FahmidAPI.post('/finance/payment', { pupilId: id, session: session(), term: term(), amountPaid: amount, ...extra });
}

async function collect(id, style) {
  const x = L.get(id); if (!getDoc('pupils/' + id)) return;
  const due = account(x);
  if (due <= 0) {
    await pay(id, 500).then(() => expect('accepted', 'refused', 'payment accepted when nothing is owed', who(id, x)), () => stats.refused++);
    return;
  }
  if (style === 'over') {
    await pay(id, due + 1 + int(5000)).then(() => expect('accepted', 'refused', 'overpayment accepted', who(id, x)), () => stats.refused++);
    return;
  }
  const amount = style === 'full' ? due : style === 'tiny' ? 1 : Math.max(1, Math.floor(due * (0.1 + rand() * 0.8)));
  const requestId = `req-${id}-${now}-${stats.payments}-${int(1e9)}`;
  const method = ['cash', 'bank', 'pos', 'online', 'cheque'][int(5)];
  let r;
  try { r = await pay(id, amount, { requestId, paymentMethod: method }); }
  catch (e) { expect('refused: ' + e.message.split('\n')[0], 'accepted', 'good payment refused', who(id, x)); return; }
  x.paid[now] = (x.paid[now] || 0) + amount; stats.payments++; if (departed(x)) stats.formerPayments++;
  const tx = getDoc('payment_transactions/' + r.receiptNo).data;
  expect(receipts.has(r.receiptNo), false, 'receipt number reused', r.receiptNo);
  receipts.set(r.receiptNo, { json: JSON.stringify(tx), id, t: now, amount, cancelled: false });
  expect(tx.balanceBefore, due, 'receipt: balance before', who(id, x));
  expect(tx.balanceAfter, due - amount, 'receipt: balance after', who(id, x));
  expect(tx.arrearsPayment + tx.currentTermPayment, amount, 'receipt: split adds up', who(id, x));
  expect(tx.totalDue - tx.totalPaidBefore, tx.balanceBefore, 'receipt: totals add up', who(id, x));
  if (rand() < 0.08) {                        // the same click sent twice
    const again = await pay(id, amount, { requestId, paymentMethod: method });
    expect(again.receiptNo, r.receiptNo, 'double click recorded twice', who(id, x)); stats.duplicates++;
  }
}

async function cancel(receiptNo) {
  const r = receipts.get(receiptNo);
  await window.FahmidAPI.post('/finance/reverse', { receiptNo, reason: 'entered wrongly' });
  L.get(r.id).paid[r.t] -= r.amount; r.cancelled = true; stats.cancelled++;
  await window.FahmidAPI.post('/finance/reverse', { receiptNo, reason: 'again' })
    .then(() => expect('accepted', 'refused', 'receipt cancelled twice', receiptNo), () => {});
}

async function changeTerm() {
  now++;
  const y = FIRST + Math.floor(now / 3);
  inputs = { 'session-start-year': y, 'session-end-year': y + 1, 'session-start-date': `${y}-09-01`, 'session-end-date': `${y + 1}-07-31`,
    'current-term': term(), 'resumption-date': `${y}-09-01` };
  answer = () => true; toasts = [];
  L.forEach(x => { x.held = null; });
  await api.updateSessionSettings();
  const bad = toasts.filter(t => t[0] === 'danger' || /failed/i.test(t[1])); assert(!bad.length, 'term change: ' + bad.join(' | '));
  repriceAll();
}

async function newSession() {
  now++; assert.strictEqual(now % 3, 0);
  answer = () => true; toasts = [];
  L.forEach(x => { x.held = null; });
  await api.startNewSession();
  const bad = toasts.filter(t => t[0] === 'danger'); assert(!bad.length, 'new session: ' + bad.join(' | '));
  repriceAll();
}

/** Every class moves up. `after` = run after the new session began, otherwise at the end of Third Term. */
async function promotions(fromSession, snapshot, after) {
  for (let i = CLASSES.length - 1; i >= 0; i--) {
    const [cls] = CLASSES[i], members = snapshot.get(cls) || [];
    if (!members.length) continue;
    const terminal = i === CLASSES.length - 1;
    const pool = members.slice();
    const take = n => pool.splice(0, n);
    const shuffled = some(pool, pool.length); pool.length = 0; pool.push(...shuffled);
    const held = take(2);
    const skip = !terminal && i < CLASSES.length - 2 ? take(1) : [];
    const early = !terminal && i === 3 ? take(1) : [];        // sent straight to alumni
    const promoted = pool;
    const to = terminal ? CLASSES[i] : CLASSES[i + 1];
    const id = `promo-${fromSession.replace('/', '-')}-${cls}`;
    put('promotions/' + id, { status: 'pending', fromClass: { id: cls, name: className(cls) }, toClass: { id: to[0], name: to[1] },
      fromSession, isTerminalClass: terminal });
    const overrides = skip.map(p => ({ pupilId: p, classId: CLASSES[i + 2][0] })).concat(early.map(p => ({ pupilId: p, classId: 'alumni' })));
    finance.clearFeeCache(); toasts = [];
    await api.executePromotion(id, promoted, held, overrides);
    const graduating = terminal ? promoted : early;
    const moveTo = (p, c) => {
      const x = L.get(p);
      if (!after) x.held = { t: now, cls: x.cls };
      x.cls = c;
      if (after) reprice(x);
    };
    if (!terminal) promoted.forEach(p => moveTo(p, to[0]));
    skip.forEach(p => moveTo(p, CLASSES[i + 2][0]));
    graduating.forEach(p => {
      const x = L.get(p);
      x.grad = Math.floor(now / 3) * 3 - (after ? 1 : -2);     // last term of the session they finished
      if (after) delete x.charge[now];                          // never billed for a term they do not attend
      x.cls = null; x.held = null; x.grad_done = true;
    });
    stats.promoted += promoted.length - (terminal ? promoted.length : 0) + skip.length;
    stats.held += held.length; stats.graduated += graduating.length;
  }
}
const classLists = () => {
  const m = new Map(CLASSES.map(c => [c[0], []]));
  L.forEach((x, id) => { if (!departed(x) && x.cls && getDoc('pupils/' + id)) m.get(x.cls).push(id); });
  return m;
};

// ───────────── one ordinary term ─────────────
const onRoll = () => [...L].filter(([id, x]) => !departed(x) && x.left === null && getDoc('pupils/' + id)).map(([id]) => id);

async function termActivity() {
  const t = term();
  // Money: a bit of everything
  for (const id of onRoll()) {
    const roll = rand();
    if (roll < 0.45) await collect(id, 'full');
    else if (roll < 0.70) await collect(id, 'part');
    else if (roll < 0.74) { await collect(id, 'part'); await collect(id, 'part'); await collect(id, 'full'); }
    else if (roll < 0.77) await collect(id, 'over');
    else if (roll < 0.79) await collect(id, 'tiny');
  }
  for (const bad of [0, -100, 10.5, 'abc', '', 2e9, null]) {
    await pay(onRoll()[0], bad).then(() => expect('accepted', 'refused', 'bad amount accepted', String(bad)), () => stats.badInput++);
  }
  await pay(onRoll()[0], 100, { term: TERMS[(now + 1) % 3] }).then(() => expect('accepted', 'refused', 'wrong term accepted', t), () => stats.badInput++);
  await verify('after payments');

  // Discounts, surcharges, scholarships, some after money was already paid (creates credit)
  for (const id of some(onRoll(), 12)) {
    const [p, a] = [[-10, 0], [-25, 0], [-50, 0], [-100, 0], [5, 0], [0, -3000], [0, 2500], [0, 0], [-20, 1000], [0, -999999]][int(10)];
    await adjust(id, p, a);
  }
  await verify('after fee adjustments');

  // A mid-term fee rise for one class and a cut for another
  const [up, down] = some(CLASSES, 2);
  if (now % 2 === 0) await fees(up[0], price[up[0]][now % 3] + 1500, [t]);
  if (now % 3 === 1) await fees(down[0], Math.max(1000, price[down[0]][now % 3] - 4000), [t, TERMS[(now + 1) % 3]]);
  await verify('after fee structure change');

  // Class moves in the middle of a term
  const from = CLASSES[1 + int(5)], to = CLASSES[1 + int(5)];
  const movers = some(onRoll().filter(id => L.get(id).cls === from[0]), 3);
  if (movers.length && from !== to) await move(movers, to[0]);
  await verify('after class move');

  // Cancelled receipts: from this term, and from earlier terms of this session
  const live = [...receipts].filter(([, r]) => !r.cancelled && getDoc('pupils/' + r.id));
  const current = live.filter(([, r]) => r.t === now), older = live.filter(([, r]) => r.t < now && Math.floor(r.t / 3) === Math.floor(now / 3));
  for (const [no] of some(current, 6)) await cancel(no);
  for (const [no] of some(older, 4)) await cancel(no);
  await verify('after cancellations');

  // Leavers, returners and new arrivals
  if (now % 3 !== 2) for (const id of some(onRoll(), 3)) await leave(id);
  const gone = [...L].filter(([, x]) => !departed(x) && x.left !== null && x.left < now - 1).map(([id]) => id);
  if (now % 4 === 3) for (const id of some(gone, 2)) await comeBack(id);
  for (let i = 0; i < 4; i++) await newPupil(CLASSES[int(7)][0], i === 0 ? { adj: { percent: -15, amount: 0 } } : {});
  await verify('after leavers and joiners');

  // Money from former pupils, and from leavers who still owe
  const formerOwing = [...L].filter(([, x]) => departed(x) && account(x) > 0).map(([id]) => id);
  for (const id of some(formerOwing, 8)) await collect(id, rand() < 0.5 ? 'part' : 'full');
  if (formerOwing.length) await collect(formerOwing[0], 'over');
  const leftOwing = [...L].filter(([id, x]) => !departed(x) && x.left !== null && x.left < now && account(x) > 0 && getDoc('pupils/' + id)).map(([id]) => id);
  for (const id of some(leftOwing, 6)) await collect(id, 'part');
  const formerReceipts = [...receipts].filter(([, r]) => !r.cancelled && r.t === now && L.get(r.id) && departed(L.get(r.id)));
  for (const [no] of some(formerReceipts, 2)) await cancel(no);
  await verify('after former pupils');
}

// ───────────── edge cases that need their own set-up ─────────────
async function edges() {
  // Paid for a term, then marked as having left before it: the money must stay visible as credit
  const id = some(onRoll().filter(i => account(L.get(i)) === 0 && (L.get(i).paid[now] || 0) > 0 && L.get(i).joined < now), 1)[0];
  if (id && now % 3 > 0) {
    const x = L.get(id);
    await form(id, { 'pupil-exit-term': TERMS[(now % 3) - 1] });
    x.left = now - 1; reprice(x);
    await verify('marked as left before a term already paid');
  }
  // Delete: refused for a pupil with old debt, allowed for a brand new mistake
  const debtor = onRoll().find(i => account(L.get(i)) - (L.get(i).charge[now] || 0) > 0);
  if (debtor) await window.FahmidAPI.post('/admin/delete-user', { uid: debtor, kind: 'pupil' })
    .then(() => expect('deleted', 'refused', 'pupil with old debt deleted', debtor), () => {});
  const fresh = await newPupil('p1');
  await window.FahmidAPI.post('/admin/delete-user', { uid: fresh, kind: 'pupil' });
  L.delete(fresh); stats.deleted++;
}

async function restore(n) {
  const list = [...L].filter(([, x]) => departed(x) && x.grad < now - 1);
  for (const [id, x] of some(list, n)) {
    answer = () => true; toasts = [];
    await api.deleteAlumni(id);
    for (let t = x.grad + 1; t < now; t++) x.away.add(t);    // they were not at the school: nothing to bill
    x.grad = null; x.grad_done = false; x.cls = null; x.restored = true;
    reprice(x);
    await verify('restored from alumni, not yet placed');
    inputs = { 'bulk-class-select-m': 'p4' };
    x.cls = 'p4'; await api.bulkMove([id], {}); reprice(x);
    stats.restored++;
  }
  await verify('restored from alumni and placed');
}

(async () => {
  CLASSES.forEach(([id, name]) => put('classes/' + id, { name, subjects: ['English'] }));
  put('settings/current', { session: session(0), term: term(0), currentSession: { name: session(0), startYear: FIRST, endYear: FIRST + 1 } });
  // Only First Term fees exist at the start: the other terms are set when those terms begin
  for (const [id, , fee] of CLASSES) await fees(id, fee, ['First Term']);
  for (let i = 0; i < 308; i++) {
    const adj = i % 17 === 0 ? { percent: -10, amount: 0 } : i % 29 === 0 ? { percent: 0, amount: -5000 } : i % 97 === 0 ? { percent: -100, amount: 0 } : undefined;
    await newPupil(CLASSES[i % 7][0], { adj });
  }
  await verify('set-up');

  let snapshot = null, fromSession = null;
  for (;;) {
    if (now === 1 || now === 2) {
      for (const [id, , fee] of CLASSES) await fees(id, fee + now * 500, [term()]);
      await verify('term fees set after the term began');
    }
    await termActivity();
    if (now % 3 === 1) await edges();
    if (now === 6 || now === 10) await restore(3);
    const year = Math.floor(now / 3);
    if (now === TOTAL_TERMS - 1) break;
    if (now % 3 !== 2) { await changeTerm(); await verify('after term change'); continue; }
    // End of session: promotion before the new session in odd years, after it in even years
    fromSession = session(); snapshot = classLists();
    const after = year % 2 === 0;
    if (!after) { await promotions(fromSession, snapshot, false); await verify('promoted in Third Term'); }
    await newSession(); await verify('new session');
    if (after) { await promotions(fromSession, snapshot, true); await verify('promoted after the new session began'); }
    for (let i = 0; i < 20; i++) await newPupil(CLASSES[i % 3][0]);
    for (const [id, , fee] of CLASSES) await fees(id, price[id][0] + 2000, ['First Term']);
    await verify('new session fees');
  }

  // History: every past term must still show what it showed when it closed (plus later corrections)
  finance.clearFeeCache();
  let history = 0;
  for (let t = 0; t < now; t++) {
    for (const [id, x] of L) {
      if (!enrolled(x, t) || !getDoc('pupils/' + id)) continue;
      const r = await finance.calculateCurrentOutstanding(id, session(t), term(t));
      expect(r.balance, Math.max(0, account(x, t)), 'past term balance', `${id} ${term(t)} ${session(t)}`);
      history++;
    }
  }
  for (const [no, r] of receipts) expect(JSON.stringify(getDoc('payment_transactions/' + no).data), r.json, 'issued receipt was changed', no);
  expect(rows('payment_transactions').length, receipts.size, 'number of receipts', 'end');

  const bad = [...failures.values()].reduce((a, f) => a + f.count, 0);
  log(`seed ${seed}: ${stats.pupils} pupils, ${now + 1} terms, ${checks} checks, ${history} past-term views, ${bad} mismatches`);
  log(JSON.stringify(stats));
  failures.forEach((f, k) => log(`  FAIL ${k} x${f.count}\n       first: ${f.first}`));
  process.exit(bad ? 1 : 0);
})().catch(e => { log('CRASH', `term ${now}`, e.stack); process.exit(1); });
