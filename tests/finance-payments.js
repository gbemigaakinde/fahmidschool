// Payment safety: rejected payments must not keep records locked, a retry must never record money
// twice, and cancelling a former pupil's receipt must be all-or-nothing.
// Run: node tests/finance-payments.js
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
  // runTransaction is the real one from the server, talking to a stand-in for Firestore's REST calls.
  const txSrc = wsrc.join('\n');
  const runSrc = txSrc.slice(txSrc.indexOf('async function runTransaction'), txSrc.indexOf('sign-in helpers'));
  const real = runSrc.slice(0, runSrc.lastIndexOf('}') + 1);
  const harness = commit => {
    const calls = []; let n = 0;
    const run = new Function('fsFetch', 'fsCommit', 'docBase', real + '\nreturn runTransaction;')(
      async (env, url) => { calls.push(url.split(':').pop()); return { transaction: 't' + (++n) }; },
      async () => { calls.push('commit'); await commit(); }, () => 'db');
    return { run, calls };
  };

  await test('a refused payment releases its locks straight away', async () => {
    const h = harness(async () => {});
    await rejects(h.run({}, async () => { throw new HttpError(400, 'Overpayment'); }), /Overpayment/);
    assert.deepStrictEqual(h.calls, ['beginTransaction', 'rollback']);
  });
  await test('a clash releases the old attempt before trying again', async () => {
    let first = true;
    const h = harness(async () => { if (first) { first = false; throw Object.assign(new Error('ABORTED'), { aborted: true }); } });
    await h.run({}, async () => ({ writes: [], value: 1 }));
    assert.deepStrictEqual(h.calls, ['beginTransaction', 'commit', 'rollback', 'beginTransaction', 'commit']);
  });

  // The browser side: the request id must survive any answer that says nothing about the money.
  for (const status of [401, 403, 408, 429, 500, 0]) {
    await test(`retry id is kept when a retry is answered with ${status || 'no connection'}`, async () => {
      const ids = []; let answer = 0; finance._pending = {};
      window.FahmidAPI = { post: async (p, b) => { ids.push(b.requestId); if (answer !== 200) throw Object.assign(new Error('x'), { status: answer }); return {}; } };
      const press = () => finance.recordPayment('p1', 'P', 'c1', 'P1', '2025/2026', 'First Term', { amountPaid: 5000 }).catch(() => {});
      answer = 0; await press();          // saved on the server, but the reply was lost
      answer = status; await press();     // for example the sign-in expired
      answer = 200; await press();
      assert.strictEqual(new Set(ids).size, 1, 'a new id would record the money a second time');
    });
  }
  await test('a clear refusal still starts a fresh id', async () => {
    const ids = []; finance._pending = {};
    window.FahmidAPI = { post: async (p, b) => { ids.push(b.requestId); throw Object.assign(new Error('x'), { status: 400 }); } };
    for (let i = 0; i < 2; i++) await finance.recordPayment('p1', 'P', 'c1', 'P1', '2025/2026', 'First Term', { amountPaid: 5000 }).catch(() => {});
    assert.strictEqual(new Set(ids).size, 2);
  });

  await test('cancelling a former pupil\'s receipt is all or nothing', async () => {
    seedPupil('p1'); const r = await pay('p1', 20000); await rollTo('2025/2026', 'Second Term', ['p1']); await pay('p1', 5000);
    put('pupils/p1', { ...getDoc('pupils/p1').data, status: 'alumni', isActive: false, graduationSession: '2025/2026' });
    const before = (await both('p1')).balance;
    // the server dies after its first successful save
    const commit = deps.fsCommit, run = deps.runTransaction; let saves = 0;
    const once = () => { if (saves++) throw new Error('connection lost'); };
    const dying = W({ ...deps, fsCommit: async (e, w) => { once(); apply(w); },
      runTransaction: async (e, fn) => { const x = await fn('txn'); once(); apply(x.writes); return x.value; } });
    await dying.financeReverse({}, {}, { receiptNo: r.receiptNo, reason: 'typing mistake' });
    assert.strictEqual((await both('p1')).balance, before + 20000, 'receipt cancelled but the balance did not change');
  });

  const failed = results.filter(r => !r[1]);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();
