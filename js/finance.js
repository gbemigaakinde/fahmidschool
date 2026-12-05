/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Finance Management Module
 * @version 5.0.0
 * @date 2026-11-30
 *
 * This file is the ONE place where fees, arrears, balances and payments are
 * calculated. The admin portal, the pupil portal and the receipt page all
 * call into it, so they can never disagree with each other.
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

  getClassIdSafely(pupilData) {
    if (!pupilData || !pupilData.class) return null;
    if (typeof pupilData.class === 'object' && pupilData.class.id) return pupilData.class.id;
    return null;
  },

  getPreviousSessionName(currentSession) {
    const match = String(currentSession || '').match(/(\d{4})\/(\d{4})/);
    if (!match) return null;
    return `${parseInt(match[1], 10) - 1}/${parseInt(match[2], 10) - 1}`;
  },

  /**
   * Was this pupil a pupil of the school in the given session and term?
   * Looks at admission session + term and at exit term (and exit session when stored).
   */
  isEnrolled(pupilData, session, term) {
    if (!pupilData) return false;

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

    const percent = Number(pupilData.feeAdjustmentPercent) || 0;
    const fixed   = Number(pupilData.feeAdjustmentAmount)  || 0;

    // Percent first (negative = discount), then the fixed naira amount
    const afterPercent = Math.round(base + base * (percent / 100));
    return Math.max(0, Math.round(afterPercent + fixed));
  },

  // ───────────────────────── balances and arrears ─────────────────────────

  /**
   * Full position of one pupil for one term.
   * Never throws for "normal" problems (no class, no fee); returns a `reason` instead.
   */
  async calculateCurrentOutstanding(pupilId, session, term, _depth = 0) {
    const pupilDoc = await db.collection('pupils').doc(pupilId).get();
    if (!pupilDoc.exists) throw new Error('Pupil not found');
    const pupilData = pupilDoc.data();

    const empty = (reason, extra) => Object.assign({
      pupilId, pupilName: pupilData.name, session, term,
      amountDue: 0, arrears: 0, totalDue: 0, totalPaid: 0,
      balance: 0, credit: 0, reason
    }, extra || {});

    if (pupilData.status === 'alumni' || pupilData.isActive === false) {
      return empty('Alumni, not an active pupil');
    }

    const classId = this.getClassIdSafely(pupilData);
    if (!classId) return empty('Invalid class data - contact admin');

    const className = pupilData.class?.name || 'Unknown';

    const feeDoc = await db.collection('fee_structures').doc(`fee_${classId}`).get();
    if (!feeDoc.exists) {
      return empty('No fee structure configured for this class', { classId, className });
    }

    const baseFee   = Math.max(0, Math.round(Number(feeDoc.data().total) || 0));
    const enrolled  = this.isEnrolled(pupilData, session, term);
    const amountDue = enrolled ? this.calculateAdjustedFee(pupilData, baseFee, term, session) : 0;

    const arrears = await this.calculateCompleteArrears(pupilId, session, term, _depth);

    // A pupil who is not enrolled and owes nothing from before has no position at all
    if (!enrolled && arrears === 0) {
      return empty('Not enrolled for this term', { classId, className });
    }

    let totalPaid = 0;
    try {
      const paymentDoc = await db.collection('payments').doc(this.paymentDocId(pupilId, session, term)).get();
      if (paymentDoc.exists) {
        totalPaid = Math.max(0, Math.round(Number(paymentDoc.data().totalPaid) || 0));
      }
    } catch (e) { /* no payment doc yet */ }

    const totalDue   = amountDue + arrears;
    const rawBalance = totalDue - totalPaid;
    const balance    = Math.max(0, rawBalance);
    const credit     = rawBalance < 0 ? -rawBalance : 0;

    return {
      pupilId, pupilName: pupilData.name, classId, className, session, term,
      baseFee, amountDue, arrears, totalDue, totalPaid, balance, credit,
      enrolled,
      status: this.computeStatus(totalDue, totalPaid, arrears)
    };
  },

  /**
   * What the pupil still owed at the END of one earlier term.
   * Uses the stored balance when it is a valid number, otherwise works it out.
   */
  async _balanceAtEndOfTerm(pupilId, session, term, pupilData, depth) {
    if (depth > FINANCE_MAX_CHAIN) return 0;
    if (pupilData && !this.isEnrolled(pupilData, session, term)) {
      // Not a pupil that term, but they may still be carrying older arrears
      // only if a payment record says so.
      try {
        const d = await db.collection('payments').doc(this.paymentDocId(pupilId, session, term)).get();
        if (d.exists) {
          const stored = Number(d.data().balance);
          if (!isNaN(stored) && stored > 0) return Math.round(stored);
        }
      } catch (e) { /* ignore */ }
      return 0;
    }

    try {
      const d = await db.collection('payments').doc(this.paymentDocId(pupilId, session, term)).get();
      if (d.exists) {
        const raw = d.data().balance;
        const n = Number(raw);
        if (raw !== undefined && raw !== null && raw !== '' && !isNaN(n)) {
          return Math.max(0, Math.round(n));
        }
      }
    } catch (e) { /* fall through to calculation */ }

    // No usable stored balance: work it out from fees, payments and the term before it
    try {
      const r = await this.calculateCurrentOutstanding(pupilId, session, term, depth + 1);
      return Math.max(0, r.balance || 0);
    } catch (e) {
      return 0;
    }
  },

  /**
   * Money carried in from the term just before this one.
   * Term 2 and 3 look at the previous term of the same session.
   * Term 1 looks at the Third Term of the previous session.
   * Each term's balance already includes the terms before it, so nothing is counted twice.
   */
  async calculateCompleteArrears(pupilId, currentSession, currentTerm, _depth = 0) {
    try {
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

      const doc = await db.collection('pupils').doc(pupilId).get();
      const pupilData = doc.exists ? doc.data() : null;
      if (!pupilData) return 0;

      // Nothing can be carried from before the pupil joined
      if (pupilData.admissionSession && this.sessionStartYear(pupilData.admissionSession) &&
          this.periodIndex(prevSession, prevTerm) < this.periodIndex(pupilData.admissionSession, pupilData.admissionTerm || 'First Term')) {
        return 0;
      }

      return await this._balanceAtEndOfTerm(pupilId, prevSession, prevTerm, pupilData, _depth + 1);
    } catch (error) {
      console.error('calculateCompleteArrears error:', error);
      return 0;
    }
  },

  /** What a pupil owed at the end of a whole session (the Third Term position). */
  async calculateSessionBalanceSafe(pupilId, session) {
    try {
      const doc = await db.collection('pupils').doc(pupilId).get();
      const pupilData = doc.exists ? doc.data() : null;
      if (!pupilData) return 0;
      return await this._balanceAtEndOfTerm(pupilId, session, 'Third Term', pupilData, 0);
    } catch (error) {
      return 0;
    }
  },

  /** Works a term balance out from fee, payments and earlier arrears (ignores any stored balance). */
  async _recalculateTermBalance(pupilId, session, term) {
    try {
      const r = await this.calculateCurrentOutstanding(pupilId, session, term, 1);
      return Math.max(0, r.balance || 0);
    } catch (error) {
      return 0;
    }
  },

  // ───────────────────────── recording a payment ─────────────────────────

  async recordPayment(pupilId, pupilName, classId, className, session, term, paymentData) {
    const parsed = this.parseAmount(paymentData && paymentData.amountPaid);
    if (!isFinite(parsed) || parsed <= 0) {
      throw new Error('Invalid payment amount. Enter a number greater than zero.');
    }
    if (!Number.isInteger(parsed)) {
      throw new Error('Please enter a whole naira amount (no kobo).');
    }
    if (parsed > FINANCE_MAX_PAYMENT) {
      throw new Error('That amount is too large. Please check it and try again.');
    }
    const amountPaid = parsed;

    if (!session || !term) throw new Error('Session and term are required');
    const user = (typeof auth !== 'undefined' && auth.currentUser) ? auth.currentUser : null;
    if (!user) throw new Error('You are signed out. Please sign in again.');

    const paymentRecordId = this.paymentDocId(pupilId, session, term);

    // Arrears come from earlier terms, which a payment made now never changes
    const arrears = await this.calculateCompleteArrears(pupilId, session, term);
    // Receipt number is reserved first (its own safe counter)
    const receiptNo = await this.generateReceiptNumber();

    const paymentRef     = db.collection('payments').doc(paymentRecordId);
    const transactionRef = db.collection('payment_transactions').doc(receiptNo);
    const pupilRef       = db.collection('pupils').doc(pupilId);

    // Everything that decides "how much is owed" is read INSIDE the transaction,
    // so two people recording payments at the same moment cannot overpay a pupil.
    return await db.runTransaction(async (transaction) => {
      const pupilDoc = await transaction.get(pupilRef);
      if (!pupilDoc.exists) throw new Error('Pupil profile not found');
      const pupilData = pupilDoc.data();

      const realClassId = this.getClassIdSafely(pupilData) || classId;
      const realClassName = pupilData.class?.name || className || '';
      if (!realClassId) throw new Error('This pupil has no class. Please fix the pupil record first.');

      const feeDoc = await transaction.get(db.collection('fee_structures').doc(`fee_${realClassId}`));
      if (!feeDoc.exists) {
        throw new Error(`Fee structure not configured for class: ${realClassName}`);
      }
      const baseFee   = Math.max(0, Math.round(Number(feeDoc.data().total) || 0));
      const amountDue = this.calculateAdjustedFee(pupilData, baseFee, term, session);

      const existing = await transaction.get(paymentRef);
      const currentTotalPaid = existing.exists
        ? Math.max(0, Math.round(Number(existing.data().totalPaid) || 0)) : 0;

      const totalDue = amountDue + arrears;
      if (totalDue <= 0) {
        throw new Error('Nothing is owed for this pupil in this term, so no payment can be recorded.');
      }

      const remainingBalance = totalDue - currentTotalPaid;
      if (remainingBalance <= 0) {
        throw new Error('This pupil has already paid in full for this term.');
      }

      const newTotalPaid = currentTotalPaid + amountPaid;
      if (amountPaid > remainingBalance) {
        throw new Error(
          `PAYMENT REJECTED: Overpayment\n\n` +
          `Current term fee: ₦${amountDue.toLocaleString()}\n` +
          `Arrears: ₦${arrears.toLocaleString()}\n` +
          `Total due: ₦${totalDue.toLocaleString()}\n` +
          `Already paid: ₦${currentTotalPaid.toLocaleString()}\n` +
          `Remaining balance: ₦${remainingBalance.toLocaleString()}\n\n` +
          `Your payment of ₦${amountPaid.toLocaleString()} is ₦${(amountPaid - remainingBalance).toLocaleString()} too much.\n` +
          `Maximum you can pay: ₦${remainingBalance.toLocaleString()}`
        );
      }

      // Payments clear arrears first, then the current term
      const arrearsStillOwed = Math.max(0, arrears - currentTotalPaid);
      const arrearsPayment = Math.min(amountPaid, arrearsStillOwed);
      const currentTermPayment = amountPaid - arrearsPayment;

      const balanceBefore = remainingBalance;
      const balanceAfter  = totalDue - newTotalPaid;
      const paymentStatus = this.computeStatus(totalDue, newTotalPaid, arrears);
      const now = firebase.firestore.FieldValue.serverTimestamp();
      const name = pupilData.name || pupilName;

      transaction.set(transactionRef, {
        pupilId, pupilName: name,
        classId: realClassId, className: realClassName,
        session, term, baseFee,
        adjustedFee: amountDue,
        feeAdjustment: baseFee - amountDue,
        amountDue, arrears, totalDue, amountPaid,
        arrearsPayment, currentTermPayment,
        totalPaidBefore: currentTotalPaid,
        totalPaidAfter: newTotalPaid,
        balanceBefore, balanceAfter,
        status: paymentStatus,
        paymentMethod: (paymentData && paymentData.paymentMethod) || 'Cash',
        notes: (paymentData && paymentData.notes) || '',
        paymentDate: now,
        receiptNo,
        recordedBy: user.uid,
        recordedByEmail: user.email
      });

      transaction.set(paymentRef, {
        pupilId, pupilName: name,
        classId: realClassId, className: realClassName,
        session, term, baseFee,
        adjustedFee: amountDue,
        amountDue, arrears, totalDue,
        totalPaid: newTotalPaid,
        balance: balanceAfter,
        status: paymentStatus,
        lastPaymentDate: now,
        lastPaymentAmount: amountPaid,
        lastReceiptNo: receiptNo,
        updatedAt: now
      }, { merge: true });

      return {
        success: true,
        receiptNo, amountPaid, arrearsPayment, currentTermPayment,
        newBalance: balanceAfter,
        totalPaid: newTotalPaid,
        status: paymentStatus,
        baseFee, adjustedFee: amountDue
      };
    });
  },

  async generateReceiptNumber() {
    const date = new Date();
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');

    const counterRef = db.collection('counters').doc(`receipt_counter_${year}${month}${day}`);

    let counter = 0;
    try {
      await db.runTransaction(async (transaction) => {
        const doc = await transaction.get(counterRef);
        if (doc.exists) {
          counter = (Number(doc.data().count) || 0) + 1;
          transaction.update(counterRef, {
            count: counter,
            lastUpdated: firebase.firestore.FieldValue.serverTimestamp()
          });
        } else {
          counter = 1;
          transaction.set(counterRef, {
            count: 1,
            date: firebase.firestore.FieldValue.serverTimestamp()
          });
        }
      });
    } catch (error) {
      // Counter unavailable: use the time of day in seconds so numbers stay unique and increasing
      counter = (date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds()) + 10000;
    }

    const random = Math.random().toString(36).substring(2, 8).toUpperCase();
    return `RCT${year}${month}${day}${String(counter).padStart(4, '0')}${random}`;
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
        try { results[i] = await worker(items[i], i); }
        catch (e) { results[i] = null; }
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

  async getOutstandingFeesReport(classId = null, session, term = null) {
    try {
      const useTerm = await this._resolveTerm(term);
      let pupilQuery = db.collection('pupils');
      if (classId) pupilQuery = pupilQuery.where('class.id', '==', classId);

      const pupilsSnap = await pupilQuery.get();
      const results = await this._mapLimit(pupilsSnap.docs, 8,
        (d) => this.calculateCurrentOutstanding(d.id, session, useTerm));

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
    } catch (error) {
      return [];
    }
  },

  async getFinancialSummary(session, term = null) {
    try {
      const useTerm = await this._resolveTerm(term);
      const pupilsSnap = await db.collection('pupils').get();

      const results = await this._mapLimit(pupilsSnap.docs, 8,
        (d) => this.calculateCurrentOutstanding(d.id, session, useTerm));

      let totalExpected = 0, totalCollected = 0, totalOutstanding = 0;
      let paidInFull = 0, partialPayments = 0, noPayment = 0, totalPupils = 0;

      results.forEach((result) => {
        if (!result || result.reason) return;
        totalPupils++;
        totalExpected += result.totalDue;
        totalCollected += result.totalPaid;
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
    } catch (error) {
      return null;
    }
  }

};

window.finance = finance;
window.calculateCurrentOutstanding = finance.calculateCurrentOutstanding.bind(finance);
window.calculateAdjustedFee = finance.calculateAdjustedFee.bind(finance);
window.calculateCompleteArrears = finance.calculateCompleteArrears.bind(finance);
window.calculateSessionBalanceSafe = finance.calculateSessionBalanceSafe.bind(finance);
window._recalculateTermBalance = finance._recalculateTermBalance.bind(finance);
window.getClassIdSafely = finance.getClassIdSafely.bind(finance);
window.getPreviousSessionName = finance.getPreviousSessionName.bind(finance);
window.isPupilEnrolled = finance.isEnrolled.bind(finance);
