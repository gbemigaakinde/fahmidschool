/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Finance Management Module
 * @version 6.4.0
 * @date 2026-12-29
 *
 * This file is the ONE place where fees, arrears, balances and payments are
 * calculated. The admin portal, the pupil portal and the receipt page all
 * call into it, so they can never disagree with each other.
 *
 * FEES ARE PER CLASS AND PER TERM (6.0.0). fee_structures/fee_<classId> holds
 *   terms: { 'First Term': {fees, total}, 'Second Term': {...}, 'Third Term': {...} }
 * with no session in it, so a term's fee is reused every year until changed.
 * A record saved before 6.0.0 has one top-level `total`; it counts for all terms.
 */

'use strict';

const FINANCE_TERMS = { 'First Term': 1, 'Second Term': 2, 'Third Term': 3 };
const FINANCE_TERM_NAMES = ['First Term', 'Second Term', 'Third Term'];
const FINANCE_MAX_CHAIN = 15;            // never walk back more than 15 terms (5 years)
const FINANCE_MAX_PAYMENT = 100000000;   // N100 million, a typing-mistake guard

const finance = {

  // ───────────────────────── small helpers ─────────────────────────

  termNumber(term) {
    return FINANCE_TERMS[term] || 1;
  },

  sessionStartYear(session) {
    const m = String(session || '').match(/(\d{4})\s*\/\s*(\d{4})/);
    return m ? parseInt(m[1], 10) : 0;
  },

  /** One number that orders every (session, term) pair on a single timeline. */
  periodIndex(session, term) {
    return this.sessionStartYear(session) * 3 + this.termNumber(term);
  },

  paymentDocId(pupilId, session, term) {
    return `${pupilId}_${String(session).replace(/\//g, '-')}_${term}`;
  },

  /** Turns anything a person might type ("20,000", "₦20000", 20000) into a number, or NaN. */
  parseAmount(value) {
    if (typeof value === 'number') return value;
    const cleaned = String(value === undefined || value === null ? '' : value)
      .replace(/[₦,\s]/g, '').replace(/^N(?=\d)/i, '');
    if (cleaned === '' || !/^-?\d+(\.\d+)?$/.test(cleaned)) return NaN;
    return Number(cleaned);
  },

  computeStatus(totalDue, totalPaid, arrears) {
    const raw = totalDue - totalPaid;
    if (raw < 0) return 'overpaid';
    if (raw === 0) return 'paid';
    if (totalPaid > 0) return 'partial';
    return arrears > 0 ? 'owing_with_arrears' : 'owing';
  },

  // Money carried between terms is ONE signed number: above zero is a debt (arrears), below zero
  // is a credit (more was paid than the term finally cost). Same as position() in worker/index.js.
  _position(amountDue, carry, totalPaid) {
    const arrears = Math.max(0, carry), creditIn = Math.max(0, -carry);
    const totalDue = Math.max(0, amountDue + carry);
    return {
      amountDue, arrears, creditIn, totalDue, totalPaid,
      balance: Math.max(0, totalDue - totalPaid), credit: Math.max(0, totalPaid - amountDue - carry)
    };
  },

  getClassIdSafely(pupilData) {
    if (!pupilData || !pupilData.class) return null;
    if (typeof pupilData.class === 'object' && pupilData.class.id) return pupilData.class.id;
    return null;
  },

  /**
   * The class a term is billed at. A record can be held to the class the pupil was in at the time:
   * either promotion pinned it (heldClassId), or the pupil has since been promoted out of the class
   * this session's record was billed in (the school term was set back after promotion).
   * Same rule as billedClass() in worker/index.js.
   */
  billedClass(pupilData, record, session) {
    const now = { id: this.getClassIdSafely(pupilData), name: pupilData.class?.name };
    if (!record) return now;
    if (record.heldClassId) return { id: record.heldClassId, name: record.className };
    const movedOn = record.classId && record.classId !== now.id &&
      (pupilData.promotionHistory || []).some(h => h && h.promoted && h.session === session && h.fromClass === record.className);
    return movedOn ? { id: record.classId, name: record.className } : now;
  },

  /** Money counted against a bill. Anything paid over it is a credit, not payment of another bill. */
  paidOnBill(r) {
    return Math.min(r.totalPaid || 0, r.totalDue || 0);
  },

  getPreviousSessionName(currentSession) {
    const match = String(currentSession || '').match(/(\d{4})\s*\/\s*(\d{4})/);
    if (!match) return null;
    return `${parseInt(match[1], 10) - 1}/${parseInt(match[2], 10) - 1}`;
  },

  /**
   * The break a term falls in, or null. A pupil who left (or graduated) and later came back was not
   * a pupil in between, so those terms are never billed. Same rule as awayAt() in worker/index.js.
   */
  awayAt(pupilData, session, term) {
    const at = this.periodIndex(session, term);
    return ((pupilData && pupilData.awayPeriods) || []).find(a => a &&
      at >= this.periodIndex(a.fromSession, a.fromTerm) && at <= this.periodIndex(a.toSession, a.toTerm)) || null;
  },

  /** The break to save when someone comes back during `now`, or null if no whole term was missed. */
  awayPeriod(lastSession, lastTerm, now) {
    if (!this.sessionStartYear(lastSession) || !FINANCE_TERMS[lastTerm]) return null;
    const first = this.periodIndex(lastSession, lastTerm) + 1, last = this.periodIndex(now.session, now.term) - 1;
    if (first > last) return null;
    const name = i => {
      const n = ((i - 1) % 3) + 1, year = (i - n) / 3;
      return { session: `${year}/${year + 1}`, term: FINANCE_TERM_NAMES[n - 1] };
    };
    const from = name(first), to = name(last);
    return { fromSession: from.session, fromTerm: from.term, toSession: to.session, toTerm: to.term };
  },

  /**
   * Was this pupil a pupil of the school in the given session and term?
   * Looks at admission session + term and at exit term (and exit session when stored).
   */
  isEnrolled(pupilData, session, term) {
    if (!pupilData) return false;
    if (this.awayAt(pupilData, session, term)) return false;

    const checkNum = this.termNumber(term);
    const checkIdx = this.periodIndex(session, term);

    // Joined later than this term
    const admissionTerm = pupilData.admissionTerm || 'First Term';
    if (pupilData.admissionSession) {
      const admIdx = this.periodIndex(pupilData.admissionSession, admissionTerm);
      if (this.sessionStartYear(pupilData.admissionSession) && checkIdx < admIdx) return false;
    } else if (checkNum < this.termNumber(admissionTerm)) {
      // Old records with no admission session: only the term can be compared
      return false;
    }

    // Left before this term
    const exitTerm = pupilData.exitTerm || 'Third Term';
    if (pupilData.exitSession && this.sessionStartYear(pupilData.exitSession)) {
      if (checkIdx > this.periodIndex(pupilData.exitSession, exitTerm)) return false;
    } else if (checkNum > this.termNumber(exitTerm)) {
      return false;
    }

    return true;
  },

  // ───────────────────── prices that start from a term ─────────────────────
  // A class fee or a pupil's fee adjustment applies from the term it was changed in, never earlier.
  // Each change is kept as {session, term, ...}; the first entry (no session) is what applied before.
  // Same rules as inForce() and adjustmentFor() in worker/index.js.

  _from(entry) {
    return this.sessionStartYear(entry.session) ? this.periodIndex(entry.session, entry.term) : 0;
  },

  inForce(history, session, term) {
    if (!Array.isArray(history) || !history.length || !this.sessionStartYear(session)) return null;
    const at = this.periodIndex(session, term);
    return history.filter(e => this._from(e) <= at).sort((a, b) => this._from(a) - this._from(b)).pop() || null;
  },

  adjustmentFor(pupilData, session, term) {
    const e = this.inForce(pupilData.feeAdjustmentHistory, session, term);
    return {
      percent: Number(e ? e.percent : pupilData.feeAdjustmentPercent) || 0,
      amount:  Number(e ? e.amount  : pupilData.feeAdjustmentAmount)  || 0
    };
  },

  /** The fields to save when an admin changes a pupil's adjustment during the term `now`. */
  adjustmentChange(pupilData, percent, amount, now) {
    const old = this.adjustmentFor(pupilData, now.session, now.term);
    if (old.percent === percent && old.amount === amount) return {};     // nothing changed
    const history = (pupilData.feeAdjustmentHistory || []).length ? pupilData.feeAdjustmentHistory : [{
      session: null, term: null,
      percent: Number(pupilData.feeAdjustmentPercent) || 0, amount: Number(pupilData.feeAdjustmentAmount) || 0
    }];
    const at = this.periodIndex(now.session, now.term);
    return {
      feeAdjustmentPercent: percent,
      feeAdjustmentAmount: amount,
      feeAdjustmentHistory: history.filter(e => this._from(e) < at)
        .concat({ session: now.session, term: now.term, percent, amount })
    };
  },

  /**
   * The fields to save when an admin sets `entry` for the `chosen` terms during the term `now`.
   * `oldTerms` is what the class record holds today ({} for a new record).
   */
  feeChange(oldData, oldTerms, chosen, entry, now) {
    const history = (oldData && oldData.feeHistory) || [{ session: null, term: null, terms: oldTerms }];
    const at = this.periodIndex(now.session, now.term);
    const set = terms => {
      const out = { ...terms };
      chosen.forEach(t => { out[t] = { fees: { ...entry.fees }, total: entry.total }; });
      return out;
    };
    const current = this.inForce(history, now.session, now.term);
    const next = history.filter(e => this._from(e) < at)
      .concat({ session: now.session, term: now.term, terms: set(current ? current.terms : oldTerms) },
        // the school term was set back: later changes stay, with the new amounts for the ticked terms
        history.filter(e => this._from(e) > at).map(e => ({ ...e, terms: set(e.terms) })));
    return { terms: next[next.length - 1].terms, feeHistory: next };
  },

  // ───────────────────── cancelled receipts ─────────────────────
  // An issued receipt is never changed. A cancellation is noted on the pupil's term record instead.
  // (`reversed` on a receipt is only found on ones cancelled before this rule.)

  async cancelledReceipts(filters) {
    let query = db.collection('payments');
    Object.entries(filters).forEach(([field, value]) => { query = query.where(field, '==', value); });
    const snap = await this._fromServer(query);
    const map = new Map();
    snap.docs.forEach(d => Object.entries(d.data().cancelledReceipts || {}).forEach(([no, info]) => map.set(no, info)));
    return map;
  },

  /**
   * The fee a pupil owes for one term after discount / surcharge.
   * Pass the session as the 4th value so admission and exit are judged properly.
   * Returns 0 when the pupil is not enrolled.
   */
  calculateAdjustedFee(pupilData, baseFee, currentTerm, session) {
    const base = Math.max(0, Math.round(Number(baseFee) || 0));
    if (!pupilData) return base;

    const enrolled = session
      ? this.isEnrolled(pupilData, session, currentTerm)
      : (() => {
          const t = this.termNumber(currentTerm);
          return t >= this.termNumber(pupilData.admissionTerm || 'First Term') &&
                 t <= this.termNumber(pupilData.exitTerm || 'Third Term');
        })();
    if (!enrolled) return 0;

    const { percent, amount: fixed } = this.adjustmentFor(pupilData, session, currentTerm);

    // Percent first (negative = discount), then the fixed naira amount
    const afterPercent = Math.round(base + base * (percent / 100));
    return Math.max(0, Math.round(afterPercent + fixed));
  },

  // ───────────────────────── balances and arrears ─────────────────────────

  /** Graduated or otherwise no longer a pupil. */
  isDeparted(pupilData) {
    return !!pupilData && (pupilData.status === 'alumni' || pupilData.isActive === false);
  },

  /**
   * What a former pupil still owes. Worked out ONLY from saved payment records, so no term
   * after they left (and no term that was never recorded) can ever be billed to them.
   * Same rule as departedPosition() in worker/index.js. Returns null when nothing applies.
   */
  departedPosition(records, pupil, session, term, current) {
    const usable = v => v !== undefined && v !== null && v !== '' && !isNaN(Number(v));
    const num = v => Math.max(0, Math.round(Number(v) || 0));
    const at = (s, t) => this.periodIndex(s, t);
    const reqIdx = at(session, term);
    // The last term they can be billed for: the year they graduated, or their exit term.
    const exitIdx = this.sessionStartYear(pupil.graduationSession) ? at(pupil.graduationSession, 'Third Term')
      : this.sessionStartYear(pupil.exitSession) ? at(pupil.exitSession, pupil.exitTerm || 'Third Term') : Infinity;
    const limit = current && reqIdx < at(current.session, current.term) ? reqIdx : Infinity;
    const rows = records
      .filter(r => this.sessionStartYear(r.session) && FINANCE_TERMS[r.term])
      .map(r => ({ r, i: at(r.session, r.term) }))
      .filter(x => x.i <= limit);
    const last = rows.filter(x => !x.r.debtOnly && x.i <= exitIdx && x.i <= reqIdx && !this.awayAt(pupil, x.r.session, x.r.term)).sort((a, b) => b.i - a.i)[0];
    if (!last) return null;          // nothing was ever billed, so nothing can be shown as owed

    const owed = usable(last.r.balance) ? num(last.r.balance) : num(num(last.r.totalDue) - num(last.r.totalPaid));
    const now = rows.find(x => x.i === reqIdx);
    const totalPaid = now ? num(now.r.totalPaid) : 0;
    let amountDue = 0, arrears, totalDue, balance, credit;
    const isLast = now === last;
    const lastCredit = owed > 0 ? 0 : num(last.r.credit);
    if (isLast) {
      arrears = num(last.r.arrears);
      totalDue = num(owed + totalPaid - lastCredit);
      amountDue = lastCredit || last.r.creditIn ? num(last.r.amountDue) : num(totalDue - arrears);
      balance = owed;
      credit = lastCredit;
    } else {
      // Money paid in any later term (other than this one) has already reduced the debt.
      const paidElsewhere = rows.filter(x => x.i > last.i && x !== now).reduce((a, x) => a + num(x.r.totalPaid), 0);
      arrears = totalDue = num(owed - paidElsewhere);
      balance = num(totalDue - totalPaid);
      // e.g. they paid for a new term before their graduation was approved: that money is theirs.
      credit = lastCredit + num(paidElsewhere + totalPaid - owed);
    }
    if (totalDue === 0 && totalPaid === 0 && credit === 0) return null;
    return {
      amountDue, arrears, totalDue, totalPaid, balance, isLast, credit, creditIn: isLast ? num(last.r.creditIn) : 0,
      baseFee: isLast ? num(last.r.baseFee) : 0,
      classId: last.r.classId || null, className: last.r.className || pupil.finalClass || '',
      lastBilled: { session: last.r.session, term: last.r.term }
    };
  },

  /** The class fee for one term, or null when none has been set for it. */
  feeForTerm(feeData, term, session) {
    if (!feeData) return null;
    // For a named session, use the fee that was in force then, not today's.
    const version = this.inForce(feeData.feeHistory, session, term);
    if (version) feeData = { terms: version.terms };
    // Once a record has per-term fees, only those count: a missing term is "not set".
    const source = feeData.terms ? feeData.terms[term] : feeData;
    const total = Math.round(Number(source && source.total) || 0);
    return total > 0 ? total : null;
  },

  // Fee structures change rarely, but reports ask for the same class's fee once per pupil.
  // Remember each one for 30 seconds so a report reads it once, not hundreds of times.
  _feeMemo: {},
  async _feeData(classId) {
    const hit = this._feeMemo[classId];
    if (hit && Date.now() - hit.at < 30000) return hit.value;
    const feeDoc = await db.collection('fee_structures').doc(`fee_${classId}`).get();
    const value = feeDoc.exists ? feeDoc.data() : null;
    this._feeMemo[classId] = { value, at: Date.now() };
    return value;
  },
  clearFeeCache() { this._feeMemo = {}; this._periodMemo = null; },

  // Reads one record. "No record" gives null. A failed read throws, so it can never be shown as
  // zero. "permission-denied" counts as no record, because the database rules may answer that
  // way for a record that does not exist.
  async _read(collection, id) {
    try {
      const d = await db.collection(collection).doc(id).get();
      return d.exists ? d.data() : null;
    } catch (e) {
      if (e && e.code === 'permission-denied') return null;
      throw e;
    }
  },

  async _pupil(pupilId) {
    const d = await db.collection('pupils').doc(pupilId).get();
    return d.exists ? d.data() : null;
  },

  async _paymentsOf(pupilId) {
    const snap = await db.collection('payments').where('pupilId', '==', pupilId).get();
    return snap.docs.map(d => d.data());
  },

  // The term the school is in right now (30 second memory). Terms before it are CLOSED.
  _periodMemo: null,
  async _currentPeriod() {
    const hit = this._periodMemo;
    if (hit && Date.now() - hit.at < 30000) return hit.value;
    let value = null;
    const x = await this._read('settings', 'current');
    if (x && this.sessionStartYear(x.session) && FINANCE_TERMS[x.term]) {
      value = { session: x.session, term: x.term };
    }
    this._periodMemo = { value, at: Date.now() };
    return value;
  },

  /**
   * Full position of one pupil for one term.
   * Never throws for "normal" problems (no class, no fee); returns a `reason` instead.
   */
  async calculateCurrentOutstanding(pupilId, session, term, _depth = 0) {
    const pupilData = await this._pupil(pupilId);
    if (!pupilData) throw new Error('Pupil not found');

    const empty = (reason, extra) => Object.assign({
      pupilId, pupilName: pupilData.name, session, term,
      amountDue: 0, arrears: 0, totalDue: 0, totalPaid: 0,
      balance: 0, credit: 0, reason
    }, extra || {});

    const cur = await this._currentPeriod();

    if (this.isDeparted(pupilData)) {
      // A failed read must not look like "owes nothing", so errors are left to the caller.
      const pos = this.departedPosition(await this._paymentsOf(pupilId), pupilData, session, term, cur);
      if (!pos) return empty('Alumni, nothing owed', { departed: true });
      return {
        pupilId, pupilName: pupilData.name, session, term, ...pos,
        className: pos.className || 'Unknown', departed: true, enrolled: false,
        status: this.computeStatus(pos.totalDue, pos.totalPaid, pos.arrears)
      };
    }

    // A CLOSED term is frozen: show what was recorded for it, not today's class, fee or discount.
    // This is the same number that was carried forward as arrears, so history can never disagree with it.
    if (cur && this.periodIndex(session, term) < this.periodIndex(cur.session, cur.term) &&
        !this.isAfterExit(pupilData, session, term) && !this.awayAt(pupilData, session, term)) {
      {
        const x = await this._read('payments', this.paymentDocId(pupilId, session, term));
        if (x) {
          const ok = v => v !== undefined && v !== null && v !== '' && !isNaN(Number(v));
          if (ok(x.balance) && ok(x.totalDue) && ok(x.totalPaid)) {
            const totalDue = Math.max(0, Math.round(Number(x.totalDue)));
            const totalPaid = Math.max(0, Math.round(Number(x.totalPaid)));
            const arrears = ok(x.arrears) ? Math.max(0, Math.round(Number(x.arrears))) : 0;
            const creditIn = Math.max(0, Math.round(Number(x.creditIn) || 0));
            return {
              pupilId, pupilName: pupilData.name, classId: x.classId || null,
              className: x.className || pupilData.class?.name || 'Unknown', session, term,
              baseFee: ok(x.baseFee) ? Math.round(Number(x.baseFee)) : 0,
              amountDue: creditIn ? Math.max(0, Math.round(Number(x.amountDue) || 0)) : Math.max(0, totalDue - arrears),
              arrears, creditIn, totalDue, totalPaid,
              balance: Math.max(0, totalDue - totalPaid), credit: Math.max(0, Math.round(Number(x.credit) || 0)),
              enrolled: this.isEnrolled(pupilData, session, term), closedTerm: true,
              status: this.computeStatus(totalDue, totalPaid, arrears)
            };
          }
        }
      }
    }

    const record = await this._read('payments', this.paymentDocId(pupilId, session, term));

    const billed = this.billedClass(pupilData, record, session);
    const classId = billed.id;
    if (!classId) {
      // No class (e.g. a restored graduate not yet placed): nothing new is billed, but an old
      // debt or credit must stay visible.
      const carry = await this.calculateCompleteArrears(pupilId, session, term, _depth);
      const paid = record ? Math.max(0, Math.round(Number(record.totalPaid) || 0)) : 0;
      if (carry === 0 && paid === 0) return empty('Invalid class data - contact admin');
      const owing = this._position(0, carry, paid);
      return {
        pupilId, pupilName: pupilData.name, classId: null, className: 'No class assigned', session, term,
        baseFee: 0, ...owing, noClass: true, enrolled: this.isEnrolled(pupilData, session, term),
        status: this.computeStatus(owing.totalDue, paid, owing.arrears)
      };
    }

    const className = billed.name || 'Unknown';

    const feeData   = await this._feeData(classId);
    const termFee   = this.feeForTerm(feeData, term, session);
    const baseFee   = termFee || 0;
    const enrolled  = this.isEnrolled(pupilData, session, term);
    const feeMissing = enrolled && termFee === null;
    const amountDue = enrolled && !feeMissing ? this.calculateAdjustedFee(pupilData, baseFee, term, session) : 0;

    // Worked out even when this term has no fee yet: an old debt or credit must never disappear.
    const carry = await this.calculateCompleteArrears(pupilId, session, term, _depth);

    const totalPaid = record ? Math.max(0, Math.round(Number(record.totalPaid) || 0)) : 0;

    // A pupil who is not enrolled, owes nothing from before and paid nothing has no position at all.
    // Money already paid for the term must stay visible: it is theirs, as a credit.
    if (!enrolled && carry === 0 && totalPaid === 0) {
      return empty('Not enrolled for this term', { classId, className });
    }
    if (feeMissing && carry === 0 && totalPaid === 0) {
      return empty(feeData ? `No ${term} fee has been set for this class` : 'No fee structure configured for this class',
        { classId, className, feeMissing: true });
    }

    const pos = this._position(amountDue, carry, totalPaid);

    return {
      pupilId, pupilName: pupilData.name, classId, className, session, term,
      baseFee, ...pos,
      enrolled, feeMissing,
      status: this.computeStatus(pos.totalDue, totalPaid, pos.arrears)
    };
  },

  /** True for a term after the one a pupil (still on the register) was marked as leaving in. */
  isAfterExit(pupilData, session, term) {
    if (!pupilData || !this.sessionStartYear(pupilData.exitSession)) return false;
    const exit = this.periodIndex(pupilData.exitSession, pupilData.exitTerm || 'Third Term');
    const joined = this.sessionStartYear(pupilData.admissionSession)
      ? this.periodIndex(pupilData.admissionSession, pupilData.admissionTerm || 'First Term') : -Infinity;
    return this.periodIndex(session, term) > exit && exit >= joined;
  },

  /**
   * After a pupil left (or while they were away) nothing is billed, so what is carried is the figure
   * of the last term they attended less whatever was paid since. Stored balances of the unbilled
   * terms are not trusted: the last attended term can still be corrected after they were written.
   * Same rule as carryUnbilled() in worker/index.js.
   */
  async _carryUnbilled(pupilId, session, term, pupilData, lastSession, lastTerm, depth) {
    const from = this.periodIndex(lastSession, lastTerm), to = this.periodIndex(session, term);
    const joined = this.sessionStartYear(pupilData.admissionSession)
      ? this.periodIndex(pupilData.admissionSession, pupilData.admissionTerm || 'First Term') : -Infinity;
    const atLast = from < joined ? 0
      : await this._balanceAtEndOfTerm(pupilId, lastSession, lastTerm, pupilData, depth + 1);
    const paid = (await this._paymentsOf(pupilId))
      .filter(r => this.sessionStartYear(r.session) && FINANCE_TERMS[r.term])
      .filter(r => this.periodIndex(r.session, r.term) > from && this.periodIndex(r.session, r.term) <= to)
      .reduce((a, r) => a + Math.max(0, Math.round(Number(r.totalPaid) || 0)), 0);
    return atLast - paid;
  },

  /**
   * What was carried out of one earlier term: a debt (above zero) or a credit (below zero).
   * Uses the stored balance when it is a valid number, otherwise works it out.
   */
  async _balanceAtEndOfTerm(pupilId, session, term, pupilData, depth) {
    if (depth > FINANCE_MAX_CHAIN) return 0;
    const away = this.awayAt(pupilData, session, term);
    if (away) {
      const first = this.termNumber(away.fromTerm);
      return await this._carryUnbilled(pupilId, session, term, pupilData,
        first === 1 ? this.getPreviousSessionName(away.fromSession) : away.fromSession,
        first === 1 ? 'Third Term' : FINANCE_TERM_NAMES[first - 2], depth);
    }
    if (this.isAfterExit(pupilData, session, term)) {
      return await this._carryUnbilled(pupilId, session, term, pupilData,
        pupilData.exitSession, pupilData.exitTerm || 'Third Term', depth);
    }
    if (pupilData && !this.isEnrolled(pupilData, session, term)) {
      // Not a pupil that term, but they may still be carrying older arrears.
      const x = await this._read('payments', this.paymentDocId(pupilId, session, term));
      if (x) {
        const stored = Number(x.balance);
        if (!isNaN(stored)) return stored > 0 ? Math.round(stored) : 0 - Math.max(0, Math.round(Number(x.credit) || 0));
      }
      return await this.calculateCompleteArrears(pupilId, session, term, depth + 1);
    }

    const x = await this._read('payments', this.paymentDocId(pupilId, session, term));
    if (x) {
      const raw = x.balance;
      const n = Number(raw);
      if (raw !== undefined && raw !== null && raw !== '' && !isNaN(n)) {
        return n > 0 ? Math.round(n) : 0 - Math.max(0, Math.round(Number(x.credit) || 0));
      }
    }

    // No usable stored balance: work it out from fees, payments and the term before it
    const r = await this.calculateCurrentOutstanding(pupilId, session, term, depth + 1);
    return r.balance > 0 ? r.balance : 0 - Math.max(0, r.credit || 0);
  },

  /**
   * Money carried in from the term just before this one.
   * Term 2 and 3 look at the previous term of the same session.
   * Term 1 looks at the Third Term of the previous session.
   * Each term's balance already includes the terms before it, so nothing is counted twice.
   */
  async calculateCompleteArrears(pupilId, currentSession, currentTerm, _depth = 0) {
    {
      if (_depth > FINANCE_MAX_CHAIN) return 0;

      const num = this.termNumber(currentTerm);
      let prevSession, prevTerm;
      if (num === 1) {
        prevSession = this.getPreviousSessionName(currentSession);
        prevTerm = 'Third Term';
        if (!prevSession) return 0;
      } else {
        prevSession = currentSession;
        prevTerm = FINANCE_TERM_NAMES[num - 2];
      }

      const pupilData = await this._pupil(pupilId);
      if (!pupilData) return 0;

      // Nothing can be carried from before the pupil joined
      if (pupilData.admissionSession && this.sessionStartYear(pupilData.admissionSession) &&
          this.periodIndex(prevSession, prevTerm) < this.periodIndex(pupilData.admissionSession, pupilData.admissionTerm || 'First Term')) {
        return 0;
      }
      if (!this.sessionStartYear(pupilData.admissionSession) &&
          await this._beforeRecords(pupilId, prevSession, prevTerm)) {
        return 0;
      }

      return await this._balanceAtEndOfTerm(pupilId, prevSession, prevTerm, pupilData, _depth + 1);
    }
  },

  /**
   * For a pupil with no admission session on file: true when (session, term) is older than the last
   * closed term AND nothing was ever recorded for them that far back. Such terms are never billed,
   * or a pupil with an incomplete profile would be charged for years before they joined.
   * Same rule as beforeRecords() in worker/index.js.
   */
  async _beforeRecords(pupilId, session, term) {
    const cur = await this._currentPeriod();
    if (!cur) return false;
    const at = this.periodIndex(session, term);
    if (at >= this.periodIndex(cur.session, cur.term) - 1) return false;
    if (await this._read('payments', this.paymentDocId(pupilId, session, term))) return false;
    const rows = await this._paymentsOf(pupilId);
    return !rows.some(r => this.sessionStartYear(r.session) && FINANCE_TERMS[r.term] &&
      this.periodIndex(r.session, r.term) <= at);
  },

  // ───────────────────────── recording a payment ─────────────────────────
  // Payments are now recorded by the school server (Cloudflare Worker), which
  // does the arrears maths, blocks overpayment and issues the receipt number
  // in one safe step. The browser can no longer write payment receipts itself.

  async recordPayment(pupilId, pupilName, classId, className, session, term, paymentData) {
    const parsed = this.parseAmount(paymentData && paymentData.amountPaid);
    if (!isFinite(parsed) || parsed <= 0) {
      throw new Error('Invalid payment amount. Enter a number greater than zero.');
    }
    if (!Number.isInteger(parsed)) {
      throw new Error('Please enter a whole naira amount (no kobo).');
    }
    if (!session || !term) throw new Error('Session and term are required');
    if (!window.FahmidAPI) {
      throw new Error('The school server connection is not loaded. Please refresh the page.');
    }

    const key = `payreq_${pupilId}_${session}_${term}_${parsed}`;
    let requestId = null;
    try { requestId = localStorage.getItem(key); } catch (e) { /* storage blocked */ }
    requestId = requestId || (this._pending[key] || crypto.randomUUID());
    this._pending[key] = requestId;
    try { localStorage.setItem(key, requestId); } catch (e) { /* kept in memory */ }
    const forget = () => {
      delete this._pending[key];
      try { localStorage.removeItem(key); } catch (e) { /* nothing to remove */ }
    };

    try {
      const result = await window.FahmidAPI.post('/finance/payment', {
        pupilId,
        session,
        term,
        requestId,
        amountPaid: parsed,
        paymentMethod: (paymentData && paymentData.paymentMethod) || 'Cash',
        notes: (paymentData && paymentData.notes) || ''
      });
      forget();
      return result;
    } catch (error) {
      // Only a refusal of the payment itself (400, 404, 409) proves nothing was saved. No answer,
      // a server fault, an expired sign-in or "too many requests" say nothing about an earlier
      // try with this id, so it is kept and the retry cannot record the money twice.
      if ([400, 404, 409].includes(error.status)) forget();
      throw error;
    }
  },
  _pending: {},

  /** Cancels a wrongly entered receipt. The server keeps it, marked as cancelled. */
  async reversePayment(receiptNo, reason) {
    return await window.FahmidAPI.post('/finance/reverse', { receiptNo, reason });
  },

  /** Money actually received in a session (and term, if given). Cancelled receipts are left out. */
  async getCashReceived(session, term = null) {
    let query = db.collection('payment_transactions').where('session', '==', session);
    if (term) query = query.where('term', '==', term);
    const [snap, cancelled] = await Promise.all([
      this._fromServer(query), this.cancelledReceipts(term ? { session, term } : { session })
    ]);
    return snap.docs.map(d => d.data()).filter(t => !t.reversed && !cancelled.has(t.receiptNo))
      .reduce((a, t) => a + Math.max(0, Math.round(Number(t.amountPaid) || 0)), 0);
  },

  /** How much of this term's own fee is covered. Money that cleared old debt does not count. */
  currentFeeCovered(r) {
    const towardFee = (r.totalPaid || 0) + (r.creditIn || 0) - (r.arrears || 0);
    return Math.min(r.amountDue || 0, Math.max(0, towardFee));
  },

  async getReceiptData(receiptNo) {
    try {
      const doc = await db.collection('payment_transactions').doc(receiptNo).get();

      if (!doc.exists) {
        throw new Error('Receipt not found');
      }

      return doc.data();

    } catch (error) {
      throw error;
    }
  },

  async getPupilPaymentSummary(pupilId, session, term) {
    try {
      if (!pupilId || !session || !term) {
        throw new Error('pupilId, session, and term are required');
      }

      const result = await this.calculateCurrentOutstanding(pupilId, session, term);

      if (result.reason) {
        return {
          pupilId,
          session,
          term,
          amountDue: 0,
          arrears: 0,
          totalDue: 0,
          totalPaid: 0,
          balance: 0,
          status: 'no_payment',
          reason: result.reason
        };
      }

      return {
        pupilId: result.pupilId,
        pupilName: result.pupilName,
        classId: result.classId,
        className: result.className,
        session: result.session,
        term: result.term,
        baseFee: result.baseFee,
        adjustedFee: result.amountDue,
        amountDue: result.amountDue,
        arrears: result.arrears,
        totalDue: result.totalDue,
        totalPaid: result.totalPaid,
        balance: result.balance,
        status: result.status,
        lastPaymentDate: null,
        lastPaymentAmount: 0,
        lastReceiptNo: null
      };

    } catch (error) {
      return null;
    }
  },

  async getPupilPaymentHistory(pupilId, session = null, term = null) {
    try {
      let query = db.collection('payment_transactions')
        .where('pupilId', '==', pupilId);

      if (session) {
        query = query.where('session', '==', session);
      }

      if (term) {
        query = query.where('term', '==', term);
      }

      const snapshot = await query.orderBy('paymentDate', 'desc').get();

      const transactions = [];
      snapshot.forEach(doc => {
        transactions.push({ id: doc.id, ...doc.data() });
      });

      return transactions;

    } catch (error) {
      return [];
    }
  },
  /** Runs `worker` over `items` a few at a time, so big schools do not take minutes. */
  async _mapLimit(items, limit, worker) {
    const results = new Array(items.length);
    let next = 0;
    const runners = new Array(Math.min(limit, items.length)).fill(0).map(async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await worker(items[i], i);
      }
    });
    await Promise.all(runners);
    return results;
  },

  async _resolveTerm(term) {
    if (term) return term;
    try {
      const s = await db.collection('settings').doc('current').get();
      if (s.exists && s.data().term) return s.data().term;
    } catch (e) { /* fall through */ }
    return 'First Term';
  },

  // ───────────────────────── whole-school reports ─────────────────────────

  /**
   * Works out every pupil for one term. Pupils, payments, fees and settings are read ONCE, together,
   * and the normal calculation above then runs on that copy, so there is no second set of fee rules.
   * The copy lives only for this call: the next report reads fresh data again.
   * A failed bulk read, or one answered offline, throws, so a report is never built from missing records.
   */
  async calculateAll(session, term, classId = null) {
    let pupilQuery = db.collection('pupils');
    if (classId) pupilQuery = pupilQuery.where('class.id', '==', classId);
    const [pupilsSnap, paymentsSnap, feesSnap, settings] = await Promise.all([
      this._fromServer(pupilQuery),
      this._fromServer(db.collection('payments')),
      this._fromServer(db.collection('fee_structures')),
      this._read('settings', 'current')
    ]);

    const pupils = new Map(pupilsSnap.docs.map(d => [d.id, d.data()]));
    const fees = new Map(feesSnap.docs.map(d => [d.id, d.data()]));
    const payments = new Map(paymentsSnap.docs.map(d => [d.id, d.data()]));

    const calc = this._onCopy({
      pupils, payments, fees, settings,
      readMissing: async () => null        // every record was loaded, so "not here" means "no record"
    });

    return await this._mapLimit(pupilsSnap.docs, 25, async (d) => {
      const data = pupils.get(d.id);
      try {
        return { id: d.id, data, result: await calc.calculateCurrentOutstanding(d.id, session, term), error: null };
      } catch (error) {
        console.error(`Could not calculate fees for pupil ${d.id}:`, error.message);
        return { id: d.id, data, result: null, error };
      }
    });
  },

  /**
   * The normal calculation, running on records that were loaded beforehand instead of reading them
   * one at a time. `readMissing(id)` answers for a payment record that is not among them.
   */
  _onCopy({ pupils, payments, fees, settings, readMissing }) {
    const byPupil = new Map();
    payments.forEach(data => {
      if (!data) return;
      if (!byPupil.has(data.pupilId)) byPupil.set(data.pupilId, []);
      byPupil.get(data.pupilId).push(data);
    });
    const period = settings && this.sessionStartYear(settings.session) && FINANCE_TERMS[settings.term]
      ? { session: settings.session, term: settings.term } : null;

    return Object.assign(Object.create(this), {
      _pupil: async id => pupils.get(id) || null,
      _paymentsOf: async id => byPupil.get(id) || [],
      _read: async (collection, id) => {
        if (collection !== 'payments') throw new Error(`${collection} is not loaded for this calculation`);
        if (!payments.has(id)) payments.set(id, await readMissing(id));
        return payments.get(id);
      },
      _feeData: async id => fees.get(`fee_${id}`) || null,
      _currentPeriod: async () => period
    });
  },

  // Offline, a query answers from an empty local cache instead of failing. That must never be
  // taken to mean "no payments", so anything that did not come from the server is refused.
  async _fromServer(query) {
    const snap = await query.get();
    if (snap.metadata && snap.metadata.fromCache) {
      throw new Error('Could not reach the database. Check your internet and try again.');
    }
    return snap;
  },

  /**
   * One pupil for one term, the same answer as calculateCurrentOutstanding, but with the records
   * asked for together instead of one after another. Nothing is kept: every call reads afresh.
   * Returns { pupil, result }.
   */
  async calculatePupil(pupilId, session, term) {
    const previous = this.termNumber(term) === 1
      ? { session: this.getPreviousSessionName(session), term: 'Third Term' }
      : { session, term: FINANCE_TERM_NAMES[this.termNumber(term) - 2] };
    const likely = [this.paymentDocId(pupilId, session, term)];
    if (previous.session) likely.push(this.paymentDocId(pupilId, previous.session, previous.term));

    const [pupil, paymentsSnap, feesSnap, settings, ...direct] = await Promise.all([
      this._pupil(pupilId),
      this._fromServer(db.collection('payments').where('pupilId', '==', pupilId)),
      this._fromServer(db.collection('fee_structures')),
      this._read('settings', 'current'),
      ...likely.map(id => this._read('payments', id))
    ]);
    if (!pupil) throw new Error('Pupil record not found');

    // This term's and last term's records are also read by name, in case an old one has no pupilId.
    const payments = new Map(likely.map((id, i) => [id, direct[i]]));
    paymentsSnap.docs.forEach(d => payments.set(d.id, d.data()));

    const calc = this._onCopy({
      pupils: new Map([[pupilId, pupil]]),
      payments,
      fees: new Map(feesSnap.docs.map(d => [d.id, d.data()])),
      settings,
      readMissing: id => this._read('payments', id)
    });
    return { pupil, result: await calc.calculateCurrentOutstanding(pupilId, session, term) };
  },

  /**
   * Every graduate who still owes. Their pupil records and payment records are read in a few
   * large requests (30 pupils per request), not pupil by pupil.
   * Returns { owing, failed }.
   */
  async calculateFormer(session, term) {
    const [pupilsSnap, settings] = await Promise.all([
      this._fromServer(db.collection('pupils').where('status', '==', 'alumni')),
      this._read('settings', 'current')
    ]);
    const ids = pupilsSnap.docs.map(d => d.id);
    const groups = [];
    for (let i = 0; i < ids.length; i += 30) groups.push(ids.slice(i, i + 30));
    const snaps = await this._mapLimit(groups, 6,
      group => this._fromServer(db.collection('payments').where('pupilId', 'in', group)));

    const payments = new Map();
    snaps.forEach(snap => snap.docs.forEach(d => payments.set(d.id, d.data())));
    const calc = this._onCopy({
      pupils: new Map(pupilsSnap.docs.map(d => [d.id, d.data()])),
      payments, fees: new Map(), settings,   // a graduate's debt comes only from their own records
      readMissing: async () => null
    });

    const owing = [];
    let failed = 0;
    await this._mapLimit(ids, 25, async id => {
      try {
        const r = await calc.calculateCurrentOutstanding(id, session, term);
        if (!r.reason && r.balance > 0) owing.push(r);
      } catch (error) {
        console.error('Could not check former pupil:', id, error);
        failed++;
      }
    });
    return { owing, failed };
  },

  async getOutstandingFeesReport(classId = null, session, term = null) {
    {
      const useTerm = await this._resolveTerm(term);
      const rows = await this.calculateAll(session, useTerm, classId);
      const results = rows.map(r => { if (r.error) throw r.error; return r.result; });

      const outstanding = [];
      results.forEach((result) => {
        if (!result || result.reason || result.balance <= 0) return;
        outstanding.push({
          pupilId: result.pupilId,
          pupilName: result.pupilName,
          classId: result.classId,
          className: result.className,
          session: result.session,
          term: result.term,
          baseFee: result.baseFee,
          adjustedFee: result.amountDue,
          amountDue: result.amountDue,
          arrears: result.arrears,
          totalDue: result.totalDue,
          totalPaid: result.totalPaid,
          balance: result.balance,
          status: result.status
        });
      });

      outstanding.sort((a, b) => b.balance - a.balance);
      return outstanding;
    }
  },

  async getFinancialSummary(session, term = null) {
    {
      const useTerm = await this._resolveTerm(term);
      const rows = await this.calculateAll(session, useTerm);
      const results = rows.map(r => { if (r.error) throw r.error; return r.result; });

      let totalExpected = 0, totalCollected = 0, totalOutstanding = 0;
      let paidInFull = 0, partialPayments = 0, noPayment = 0, totalPupils = 0;

      results.forEach((result) => {
        if (!result || result.reason) return;
        totalPupils++;
        totalExpected += result.totalDue;
        totalCollected += this.paidOnBill(result);
        totalOutstanding += result.balance;

        if (result.balance === 0 && (result.totalPaid > 0 || result.totalDue === 0)) {
          paidInFull++;
        } else if (result.totalPaid > 0 && result.balance > 0) {
          partialPayments++;
        } else {
          noPayment++;
        }
      });

      const collectionRate = totalExpected > 0
        ? parseFloat(((totalCollected / totalExpected) * 100).toFixed(1))
        : 0;

      return {
        totalExpected, totalCollected, totalOutstanding, collectionRate,
        paidInFull, partialPayments, noPayment, totalPupils
      };
    }
  }

};

window.finance = finance;
window.calculateCurrentOutstanding = finance.calculateCurrentOutstanding.bind(finance);
window.calculateAdjustedFee = finance.calculateAdjustedFee.bind(finance);
window.calculateCompleteArrears = finance.calculateCompleteArrears.bind(finance);
window.getClassIdSafely = finance.getClassIdSafely.bind(finance);
window.getPreviousSessionName = finance.getPreviousSessionName.bind(finance);
window.isPupilEnrolled = finance.isEnrolled.bind(finance);
