/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * School Calendar Admin Module
 *
 * @version 1.0.0
 * @description Manages school calendar (public holidays, mid-term breaks, special breaks)
 *              so that attendance timesOpened is calculated against actual school days only.
 *
 * DESIGN PRINCIPLES:
 * - Zero modification to admin.js logic
 * - Reads/writes only the `school_calendar` Firestore collection
 * - Exposes window.schoolCalendar API for use by attendance-daily.js
 * - Integrates into admin portal via two safe additive hooks (see INTEGRATION NOTE below)
 *
 * FIRESTORE SCHEMA — school_calendar/{docId}
 * {
 *   date:        "2025-09-15"           // YYYY-MM-DD string (also the doc ID)
 *   type:        "public_holiday"       // "public_holiday" | "mid_term_break" | "special_break" | "school_day"
 *   description: "Nigerian Independence Day"
 *   session:     "2025/2026"           // set automatically from current settings
 *   term:        "First Term"          // set automatically from current settings
 *   createdAt:   Timestamp
 *   createdBy:   uid
 * }
 *
 * INTEGRATION NOTE (only two lines need adding to admin.js — see bottom of this file):
 *   1. In loadSectionData() switch statement, add:
 *        case 'school-calendar': loadSchoolCalendarSection(); break;
 *   2. No other changes needed. Navigation is handled via sidebar HTML (see admin-calendar-html-snippet below).
 */

'use strict';

console.log('📅 school-calendar-admin.js loading...');

/* ─────────────────────────────────────────────────────────────────
   CONSTANTS
───────────────────────────────────────────────────────────────── */

const CALENDAR_COLLECTION = 'school_calendar';

const DAY_TYPES = {
  public_holiday: { label: 'Public holiday',  icon: '', color: '#dc2626', bg: '#fef2f2' },
  mid_term_break: { label: 'Mid-term break',   icon: '', color: '#d97706', bg: '#fffbeb' },
  special_break:  { label: 'Special closure',    icon: '', color: '#7c3aed', bg: '#f5f3ff' },
  exam_period:    { label: 'Exam day',           icon: '', color: '#855400', bg: '#fbebc2' },
  school_day:     { label: 'School day',       icon: '', color: '#16a34a', bg: '#f0fdf4' }
};

// These types are NOT counted as school days for attendance
const NON_SCHOOL_TYPES = new Set(['public_holiday', 'mid_term_break', 'special_break']);

/* ─────────────────────────────────────────────────────────────────
   PUBLIC API  (window.schoolCalendar)
   Used by attendance-daily.js to determine valid school days
───────────────────────────────────────────────────────────────── */

window.schoolCalendar = {

  /**
   * Get all non-school days for a given session + term
   * Returns a Set of "YYYY-MM-DD" strings
   */
  async getNonSchoolDays(session, term) {
    try {
      const snap = await db.collection(CALENDAR_COLLECTION)
        .where('session', '==', session)
        .where('term',    '==', term)
        .get();

      const nonSchoolDays = new Set();
      snap.forEach(doc => {
        const data = doc.data();
        if (NON_SCHOOL_TYPES.has(data.type)) {
          nonSchoolDays.add(data.date);
        }
      });

      console.log(`📅 getNonSchoolDays: ${nonSchoolDays.size} non-school days for ${session} ${term}`);
      return nonSchoolDays;

    } catch (error) {
      console.error('❌ schoolCalendar.getNonSchoolDays error:', error);
      return new Set(); // Safe fallback — empty set means all days count (existing behaviour)
    }
  },

  /**
   * Check whether a specific date string is a school day
   */
  async isSchoolDay(dateString, session, term) {
    const nonSchoolDays = await this.getNonSchoolDays(session, term);
    return !nonSchoolDays.has(dateString);
  },

  /**
   * Filter an array of date strings, returning only school days
   */
  async filterSchoolDays(dateStrings, session, term) {
    const nonSchoolDays = await this.getNonSchoolDays(session, term);
    return dateStrings.filter(d => !nonSchoolDays.has(d));
  },

  /**
   * Get calendar entries for a session+term (for display in teacher UI)
   */
  async getCalendarEntries(session, term) {
    try {
      const snap = await db.collection(CALENDAR_COLLECTION)
        .where('session', '==', session)
        .where('term',    '==', term)
        .orderBy('date', 'asc')
        .get();

      const entries = [];
      snap.forEach(doc => entries.push({ id: doc.id, ...doc.data() }));
      return entries;

    } catch (error) {
      console.error('❌ schoolCalendar.getCalendarEntries error:', error);
      return [];
    }
  }
};

console.log('✅ window.schoolCalendar API ready');

/* ─────────────────────────────────────────────────────────────────
   CARRYING A CALENDAR INTO A NEW SESSION
   Every marked day of the old session is copied one year on, keeping its type,
   term and description, so the admin only has to adjust what changed.
     Public holidays   same calendar date (Easter is recalculated;
                       Muslim festivals move 11 days earlier and are flagged)
     Breaks and exams  52 weeks on, so they keep their weekdays
   A day that already has an entry is never overwritten, and each session is
   filled automatically only once, so days the admin removes stay removed.
───────────────────────────────────────────────────────────────── */

const _LUNAR_HOLIDAY = /\b(eid|sallah?|maulud|mawlid|mouloud|fitr|adha|kabir)\b/i;

function _startYearOf(session) {
  const m = /^(\d{4})\/(\d{4})$/.exec(String(session || ''));
  return m ? Number(m[1]) : null;
}

/* Easter Sunday (Gregorian), as a local date */
function _easterSunday(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  return new Date(y, Math.floor(n / 31) - 1, (n % 31) + 1);
}

/** Where one entry falls `years` sessions later. */
function _shiftCalendarEntry(entry, years) {
  const [y, m, d] = entry.date.split('-').map(Number);
  const from = new Date(y, m - 1, d);
  const plusDays = (date, n) => { const x = new Date(date); x.setDate(x.getDate() + n); return x; };

  if (entry.type !== 'public_holiday') return { date: _toLocalISO(plusDays(from, 364 * years)), check: false };

  const offset = Math.round((from - _easterSunday(y)) / 86400000);
  if (offset >= -2 && offset <= 1 && /easter|good friday/i.test(entry.description || '')) {
    return { date: _toLocalISO(plusDays(_easterSunday(y + years), offset)), check: false };
  }
  if (_LUNAR_HOLIDAY.test(entry.description || '')) {
    return { date: _toLocalISO(plusDays(from, 354 * years)), check: true };
  }
  const lastDay = new Date(y + years, m, 0).getDate();   // 29 February becomes 28
  return { date: _toLocalISO(new Date(y + years, m - 1, Math.min(d, lastDay))), check: false };
}

/** Copies the days of `fromSession` into `toSession`. Returns how many were added and left alone. */
async function copyCalendarToSession(fromSession, toSession) {
  const years = _startYearOf(toSession) - _startYearOf(fromSession);
  if (!_startYearOf(fromSession) || !_startYearOf(toSession) || years < 1) return { found: 0, added: 0, check: 0 };

  const snap = await db.collection(CALENDAR_COLLECTION).where('session', '==', fromSession).get();
  const source = [];
  snap.forEach(doc => source.push(doc.data()));
  // Holidays first: when a holiday and a break land on the same day, the holiday is the one kept
  source.sort((a, b) => (a.type === 'public_holiday' ? 0 : 1) - (b.type === 'public_holiday' ? 0 : 1));

  const planned = new Map();
  source.forEach(entry => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.date || '')) return;
    const to = _shiftCalendarEntry(entry, years);
    if (planned.has(to.date)) return;
    const copy = {
      date: to.date, type: entry.type, description: entry.description || '',
      session: toSession, term: entry.term || 'First Term', copiedFrom: entry.date,
      createdAt: firebase.firestore.FieldValue.serverTimestamp(), createdBy: auth.currentUser.uid
    };
    if (to.check) copy.checkDate = true;
    planned.set(to.date, copy);
  });

  const ref = iso => db.collection(CALENDAR_COLLECTION).doc(iso);
  const all = Array.from(planned.values());
  const free = [];
  for (let i = 0; i < all.length; i += 40) {
    const slice = all.slice(i, i + 40);
    const found = await Promise.all(slice.map(e => ref(e.date).get()));
    slice.forEach((e, n) => { if (!found[n].exists) free.push(e); });
  }
  for (let i = 0; i < free.length; i += 400) {
    const batch = db.batch();
    free.slice(i, i + 400).forEach(e => batch.set(ref(e.date), e));
    await batch.commit();
  }
  return { found: source.length, added: free.length, check: free.filter(e => e.checkDate).length };
}

function _copySummary(r) {
  return `${r.added} calendar day${r.added === 1 ? '' : 's'} brought over from last session.` +
    (r.check ? ` Please confirm ${r.check} moving holiday date${r.check === 1 ? '' : 's'}.` : '');
}

/* Called when a session starts. Never throws: a calendar problem must not stop the new session. */
window.restoreCalendarForNewSession = async function (fromSession, toSession) {
  try {
    const ref = db.collection('settings').doc('current');
    const done = (await ref.get()).data()?.calendarCopiedSessions || [];
    if (done.includes(toSession)) return;
    const result = await copyCalendarToSession(fromSession, toSession);
    if (!result.found) return;
    await ref.update({ calendarCopiedSessions: firebase.firestore.FieldValue.arrayUnion(toSession) });
    if (result.added) window.showToast?.(_copySummary(result), 'success', 9000);
  } catch (error) {
    console.error('Could not carry the calendar into the new session:', error);
    window.showToast?.('The new session was saved, but last session\'s calendar could not be copied. Open School Calendar to bring it over.', 'warning', 10000);
  }
};

/* For a session that was started before this existed, or whose automatic copy failed */
window.bringOverLastSessionCalendar = async function (button) {
  if (button) button.disabled = true;
  try {
    const { session } = await window.getCurrentSettings();
    const start = _startYearOf(session);
    if (!start) throw new Error('Set the session in School Settings first.');
    const previous = `${start - 1}/${start}`;
    if (!confirm(`Copy the holidays, breaks and exam days of ${previous} into ${session}?\n\nDays you have already marked stay as they are.`)) return;
    const result = await copyCalendarToSession(previous, session);
    window.showToast?.(!result.found ? `Nothing was marked in ${previous}.`
      : result.added ? _copySummary(result) : 'Every day from last session is already on this calendar.',
      result.added ? 'success' : 'info', 8000);
    if (result.added) await _loadCalendarTable();
  } catch (error) {
    console.error('bringOverLastSessionCalendar error:', error);
    window.showToast?.(`Could not copy the calendar: ${error.message}`, 'danger', 8000);
  } finally {
    if (button) button.disabled = false;
  }
};

/* ─────────────────────────────────────────────────────────────────
   SECTION LOADER  (called from admin.js loadSectionData)
───────────────────────────────────────────────────────────────── */

async function loadSchoolCalendarSection() {
  console.log('📅 Loading School Calendar section...');

  const section = document.getElementById('school-calendar');
  if (!section) {
    console.error('❌ school-calendar section element not found in HTML');
    return;
  }

  // Render the section shell on first load
  if (!section.dataset.calendarInitialized) {
    section.innerHTML = buildCalendarSectionHTML();
    section.dataset.calendarInitialized = 'true';
    _attachCalendarFormListeners();
  }

  // Always reload the table on every navigation to this section
  await _loadCalendarTable();
  await _populateCalendarSessionTerm();
}

// Expose so admin.js loadSectionData can call it
window.loadSchoolCalendarSection = loadSchoolCalendarSection;

/* ─────────────────────────────────────────────────────────────────
   SECTION HTML BUILDER
───────────────────────────────────────────────────────────────── */

const _CAL_ICON_PREV   = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>';
const _CAL_ICON_NEXT   = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>';
const _CAL_ICON_REMOVE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v5"/><path d="M14 11v5"/></svg>';

function buildCalendarSectionHTML() {
  return `
    <div class="section-top-bar">
      <div class="section-title-block">
        <h1>School Calendar</h1>
        <p class="section-description">
          Mark public holidays, mid-term breaks, closures and exam days. The timetable shows them. All except exam days are left out of
          how many times school opened (<em>timesOpened</em>) in attendance.
        </p>
      </div>
      <div class="section-actions">
        <button type="button" class="btn btn-secondary" data-on-click="bringOverLastSessionCalendar" data-args='["$this"]'>Copy last session</button>
        <button type="button" class="btn btn-secondary" data-on-click="exportCalendarCSV">Export CSV</button>
      </div>
    </div>

    <div class="cx-top">
      <section class="cx-panel" aria-labelledby="cx-h-add">
        <div class="cx-panel-head">
          <div>
            <h3 id="cx-h-add">Mark a holiday, break or exam day</h3>
            <p>Attendance you have already recorded is not deleted. Holidays and closures are left out of the count; exam days still count.</p>
          </div>
        </div>

        <div class="cx-panel-body">
          <fieldset class="cx-types" role="radiogroup">
            <legend>Type <span class="required">*</span></legend>
            <div class="cx-type-row">
              <button type="button" class="cx-type" role="radio" aria-checked="false" data-type="public_holiday" data-on-click="selectCalendarType" data-args='["public_holiday"]'>Public holiday</button>
              <button type="button" class="cx-type" role="radio" aria-checked="false" data-type="mid_term_break" data-on-click="selectCalendarType" data-args='["mid_term_break"]'>Mid-term break</button>
              <button type="button" class="cx-type" role="radio" aria-checked="false" data-type="special_break" data-on-click="selectCalendarType" data-args='["special_break"]'>Special closure</button>
              <button type="button" class="cx-type" role="radio" aria-checked="false" data-type="exam_period" data-on-click="selectCalendarType" data-args='["exam_period"]'>Exam day</button>
            </div>
          </fieldset>
          <input type="hidden" id="cal-type" value="">

          <div class="cx-fields">
            <div class="form-group">
              <label for="cal-date">Date <span class="required">*</span></label>
              <input type="date" id="cal-date" class="form-control">
            </div>
            <div class="form-group">
              <label for="cal-description">Description <span class="required">*</span></label>
              <input type="text" id="cal-description" class="form-control" placeholder="e.g. Independence Day">
            </div>
          </div>

          <label class="cx-range">
            <input type="checkbox" id="cal-use-range" data-on-change="toggleCalendarRange">
            <span>This runs over several days, such as a break week</span>
          </label>

          <div id="cal-range-group" style="display:none;">
            <div class="form-group">
              <label for="cal-date-end">Last day (included)</label>
              <input type="date" id="cal-date-end" class="form-control">
              <small>Every date from the first day to this one gets the same type and description.</small>
            </div>
          </div>
        </div>

        <div class="cx-panel-foot">
          <span class="cx-save-to">Saves to <strong id="cal-session-display">—</strong> · <strong id="cal-term-display">—</strong></span>
          <button id="cal-save-btn" type="button" class="btn" data-on-click="saveCalendarEntry">Save entry</button>
        </div>
      </section>

      <section class="cx-panel cx-month" aria-label="Month view">
        <div class="cx-panel-head">
          <h3 class="cx-month-title" id="cx-month-title" aria-live="polite"></h3>
          <div class="cx-nav">
            <button type="button" aria-label="Previous month" data-on-click="shiftCalendarMonth" data-args='[-1]'>${_CAL_ICON_PREV}</button>
            <button type="button" aria-label="Next month" data-on-click="shiftCalendarMonth" data-args='[1]'>${_CAL_ICON_NEXT}</button>
          </div>
        </div>
        <div class="cx-grid" id="cx-grid"></div>
        <div class="cx-legend">
          <span data-type="public_holiday">Public holiday</span>
          <span data-type="mid_term_break">Mid-term break</span>
          <span data-type="special_break">Special closure</span>
          <span data-type="exam_period">Exam day</span>
        </div>
      </section>
    </div>

    <section class="cx-panel cx-list-panel" aria-labelledby="cx-h-list">
      <div class="cx-panel-head">
        <div>
          <h3 id="cx-h-list">Marked days</h3>
          <p id="cal-entry-count">Loading...</p>
        </div>
        <div class="cx-filters" id="cal-filters" role="group" aria-label="Filter by type"></div>
      </div>
      <div id="cal-list" class="cx-months">
        <div class="cx-loading">Loading calendar entries...</div>
      </div>
    </section>
  `;
}

/* ─────────────────────────────────────────────────────────────────
   FORM LISTENERS
───────────────────────────────────────────────────────────────── */

function _attachCalendarFormListeners() {
  // Date input → auto-check if it falls on weekend and warn
  const dateInput = document.getElementById('cal-date');
  if (dateInput) {
    dateInput.addEventListener('change', function () {
      _checkWeekendWarning(this.value, 'cal-date-warning');

      // Keep the month view on the chosen date
      _calSelected = this.value || '';
      if (_calSelected) {
        const [sy, sm] = _calSelected.split('-').map(Number);
        _calMonth = { y: sy, m: sm - 1 };
      }
      _renderMonthGrid();
    });
  }
}

function _checkWeekendWarning(dateStr, warningId) {
  const existing = document.getElementById(warningId);
  if (existing) existing.remove();
  if (!dateStr) return;
  const d = new Date(dateStr + 'T00:00:00');

  if (d.getDay() === 0 || d.getDay() === 6) {
    const input = document.getElementById('cal-date');
    if (!input) return;
    const warn = document.createElement('p');
    warn.id = warningId;
    warn.className = 'form-warning';
    warn.textContent = 'This is a weekend. School is already closed on weekends.';
    input.insertAdjacentElement('afterend', warn);
  }
}

/* ─────────────────────────────────────────────────────────────────
   POPULATE SESSION/TERM FROM SETTINGS
───────────────────────────────────────────────────────────────── */

async function _populateCalendarSessionTerm() {
  try {
    const settings = await window.getCurrentSettings();
    const sessionEl = document.getElementById('cal-session-display');
    const termEl    = document.getElementById('cal-term-display');
    if (sessionEl) sessionEl.textContent = settings.session || '—';
    if (termEl)    termEl.textContent    = settings.term    || '—';
  } catch (error) {
    console.error('❌ Could not load session/term for calendar:', error);
  }
}

/* ─────────────────────────────────────────────────────────────────
   TOGGLE DATE RANGE
───────────────────────────────────────────────────────────────── */

window.toggleCalendarRange = function () {
  const checkbox  = document.getElementById('cal-use-range');
  const rangeGroup = document.getElementById('cal-range-group');
  if (!rangeGroup) return;
  rangeGroup.style.display = checkbox?.checked ? 'block' : 'none';
};

/* ─────────────────────────────────────────────────────────────────
   SAVE ENTRY (single date or range)
───────────────────────────────────────────────────────────────── */

window.saveCalendarEntry = async function () {
  const dateStart   = document.getElementById('cal-date')?.value;
  const type        = document.getElementById('cal-type')?.value;
  const description = document.getElementById('cal-description')?.value.trim();
  const useRange    = document.getElementById('cal-use-range')?.checked;
  const dateEnd     = useRange ? document.getElementById('cal-date-end')?.value : null;

  // Validation
  if (!dateStart) {
    window.showToast?.('Please select a date', 'warning');
    return;
  }
  if (!type) {
    window.showToast?.('Please select a type', 'warning');
    return;
  }
  if (!description) {
    window.showToast?.('Please enter a description', 'warning');
    return;
  }
  if (useRange && !dateEnd) {
    window.showToast?.('Please select an end date for the range', 'warning');
    return;
  }
  if (useRange && dateEnd < dateStart) {
    window.showToast?.('End date must be on or after start date', 'warning');
    return;
  }

  const btn = document.getElementById('cal-save-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'Saving...'; }

  try {
    const settings = await window.getCurrentSettings();
    const session  = settings.session;
    const term     = settings.term;

    if (!session || !term) {
      throw new Error('School session/term not configured. Please check School Settings.');
    }

    // Build list of dates to save
    const datesToSave = useRange
      ? _expandDateRange(dateStart, dateEnd)
      : [dateStart];

    // Filter out weekends (optional warn but don't block)
    const batch = db.batch();
    let savedCount = 0;
    let skippedCount = 0;

    for (const dateStr of datesToSave) {
      const docId = dateStr; // Use date string as doc ID — guarantees uniqueness per date
      const docRef = db.collection(CALENDAR_COLLECTION).doc(docId);

      // Check if already exists
      const existing = await docRef.get();
      if (existing.exists) {
        console.log(`⏭️ ${dateStr} already has an entry, skipping`);
        skippedCount++;
        continue;
      }

      batch.set(docRef, {
        date:        dateStr,
        type:        type,
        description: description,
        session:     session,
        term:        term,
        createdAt:   firebase.firestore.FieldValue.serverTimestamp(),
        createdBy:   auth.currentUser.uid
      });

      savedCount++;
    }

    if (savedCount > 0) {
      await batch.commit();
    }

    const total = datesToSave.length;
    let msg = '';
    if (savedCount > 0 && skippedCount === 0) {
      msg = savedCount === 1
        ? `${dateStart} saved as ${DAY_TYPES[type].label}`
        : `${savedCount} dates saved as ${DAY_TYPES[type].label}`;
    } else if (savedCount > 0 && skippedCount > 0) {
      msg = `${savedCount} saved, ${skippedCount} already existed (skipped)`;
    } else {
      msg = `All ${total} date(s) already have entries — nothing changed.`;
    }

    window.showToast?.(msg, savedCount > 0 ? 'success' : 'info', 6000);

    // Reset form
    document.getElementById('cal-date').value        = '';
    _setCalType('');
    document.getElementById('cal-description').value = '';
    document.getElementById('cal-date-warning')?.remove();
    _calSelected = '';
    {
      const [sy, sm] = dateStart.split('-').map(Number);
      _calMonth = { y: sy, m: sm - 1 };
    }
    if (document.getElementById('cal-use-range')) {
      document.getElementById('cal-use-range').checked = false;
      document.getElementById('cal-range-group').style.display = 'none';
    }
    if (document.getElementById('cal-date-end')) {
      document.getElementById('cal-date-end').value = '';
    }

    // Reload table
    await _loadCalendarTable();

  } catch (error) {
    console.error('❌ saveCalendarEntry error:', error);
    window.showToast?.(`Failed to save: ${error.message}`, 'danger', 8000);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Save entry'; }
  }
};

/* ─────────────────────────────────────────────────────────────────
   EXPAND DATE RANGE to array of YYYY-MM-DD strings
───────────────────────────────────────────────────────────────── */

function _expandDateRange(startStr, endStr) {
  const dates  = [];
  const cursor = new Date(startStr + 'T00:00:00');
  const end    = new Date(endStr   + 'T00:00:00');

  while (cursor <= end) {
    dates.push(_toLocalISO(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return dates;
}

/* YYYY-MM-DD in the viewer's own timezone.
   toISOString() converts to UTC first, which moves local-midnight dates back a day in
   timezones ahead of UTC (such as Nigeria, UTC+1). */
function _toLocalISO(d) {
  return d.getFullYear() + '-' +
    String(d.getMonth() + 1).padStart(2, '0') + '-' +
    String(d.getDate()).padStart(2, '0');
}

/* ─────────────────────────────────────────────────────────────────
   LOAD CALENDAR ENTRIES
───────────────────────────────────────────────────────────────── */

let _allCalendarEntries = []; // module-level cache for filter and month view
let _calFilter   = '';        // '' = all types
let _calMonth    = null;      // { y, m } month shown in the month view
let _calSelected = '';        // YYYY-MM-DD highlighted in the month view

async function _loadCalendarTable() {
  const list = document.getElementById('cal-list');
  if (!list) return;

  list.innerHTML = '<div class="cx-loading">Loading calendar entries...</div>';

  try {
    // Load current session/term to filter by default
    const settings = await window.getCurrentSettings();
    const session  = settings.session;
    const term     = settings.term;

    // Query by session + term (already have index for this via school_calendar)
    const snap = await db.collection(CALENDAR_COLLECTION)
      .where('session', '==', session)
      .where('term',    '==', term)
      .orderBy('date', 'asc')
      .get();

    _allCalendarEntries = [];
    snap.forEach(doc => _allCalendarEntries.push({ id: doc.id, ...doc.data() }));

    _renderCalendarTable(_allCalendarEntries);

  } catch (error) {
    console.error('❌ _loadCalendarTable error:', error);

    // If index missing, fall back to full collection scan
    if (error.code === 'failed-precondition') {
      console.warn('⚠️ Composite index missing — falling back to full scan');
      await _loadCalendarTableFallback();
    } else {
      list.innerHTML = `<div class="cx-error">
        Could not load the calendar: ${_escapeHTML(error.message)}
        <br><button type="button" class="btn btn-secondary btn-small" data-on-click="loadSchoolCalendarSection">Try again</button>
      </div>`;
    }
  }
}

async function _loadCalendarTableFallback() {
  const list = document.getElementById('cal-list');
  try {
    const settings = await window.getCurrentSettings();
    const snap = await db.collection(CALENDAR_COLLECTION)
      .orderBy('date', 'asc')
      .get();

    _allCalendarEntries = [];
    snap.forEach(doc => {
      const data = doc.data();
      // Filter client-side for current session+term
      if (data.session === settings.session && data.term === settings.term) {
        _allCalendarEntries.push({ id: doc.id, ...data });
      }
    });

    _renderCalendarTable(_allCalendarEntries);

  } catch (error) {
    if (list) {
      list.innerHTML = `<div class="cx-error">Could not load calendar entries. ${_escapeHTML(error.message)}</div>`;
    }
  }
}

/* ─────────────────────────────────────────────────────────────────
   RENDER  (filters, month view and the marked-day list)
   Kept under the old name so existing callers keep working.
───────────────────────────────────────────────────────────────── */

const _TYPE_PLURAL = {
  exam_period: 'Exam days', public_holiday: 'Public holidays', mid_term_break: 'Mid-term breaks', special_break: 'Special closures' };
const _MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const _WEEKDAYS_SHORT = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];

function _renderCalendarTable(entries) {
  // `entries` is accepted for compatibility; the module cache is the source of truth.
  if (Array.isArray(entries)) _allCalendarEntries = entries;

  if (!_calMonth) {
    const now = new Date();
    _calMonth = { y: now.getFullYear(), m: now.getMonth() };
  }

  _renderCalendarFilters();
  _renderMonthGrid();
  _renderCalendarList();
}

function _visibleCalendarEntries() {
  return _calFilter
    ? _allCalendarEntries.filter(e => e.type === _calFilter)
    : _allCalendarEntries;
}

/* Filter chips double as the per-type summary */
function _renderCalendarFilters() {
  const box = document.getElementById('cal-filters');
  if (!box) return;

  const counts = {};
  _allCalendarEntries.forEach(e => { counts[e.type] = (counts[e.type] || 0) + 1; });

  const chips = [{ value: '', label: 'All', count: _allCalendarEntries.length }]
    .concat(Object.keys(DAY_TYPES)
      .filter(t => t !== 'school_day')
      .map(t => ({ value: t, label: _TYPE_PLURAL[t] || DAY_TYPES[t].label, count: counts[t] || 0 })));

  box.innerHTML = chips.map(c => `
    <button type="button" class="cx-filter" aria-pressed="${_calFilter === c.value}"
            data-on-click="applyCalendarFilter" data-args="${actArgs(c.value)}">
      ${c.label} <b>${c.count}</b>
    </button>
  `).join('');
}

/* Month view: Monday-first grid. Click a free day to pick it, a marked day to jump to it. */
function _renderMonthGrid() {
  const grid  = document.getElementById('cx-grid');
  const title = document.getElementById('cx-month-title');
  if (!grid || !_calMonth) return;

  const { y, m } = _calMonth;
  if (title) title.textContent = `${_MONTH_NAMES[m]} ${y}`;

  const byDate = {};
  _allCalendarEntries.forEach(e => { byDate[e.date] = e; });

  const today  = _toLocalISO(new Date());
  const offset = (new Date(y, m, 1).getDay() + 6) % 7;   // Monday = 0
  const days   = new Date(y, m + 1, 0).getDate();

  let html = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun']
    .map(d => `<span class="cx-dow">${d}</span>`).join('');

  for (let i = 0; i < offset; i++) html += '<span class="cx-day is-pad" aria-hidden="true"></span>';

  for (let d = 1; d <= days; d++) {
    const iso   = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const dow   = new Date(y, m, d).getDay();
    const entry = byDate[iso];
    const cls   = ['cx-day'];
    if (dow === 0 || dow === 6) cls.push('is-weekend');
    if (iso === today)          cls.push('is-today');
    if (entry)                  cls.push('is-marked');
    if (iso === _calSelected && !entry) cls.push('is-selected');

    const label = `${d} ${_MONTH_NAMES[m]} ${y}` +
      (entry ? `: ${(DAY_TYPES[entry.type] || {}).label || entry.type}, ${entry.description || ''}` : '');

    html += `<button type="button" class="${cls.join(' ')}" data-date="${iso}"` +
            (entry ? ` data-type="${entry.type}" title="${_escapeHTML(entry.description || '')}"` : '') +
            ` aria-label="${_escapeHTML(label)}" data-on-click="pickCalendarDay" data-args="${actArgs(iso)}">${d}</button>`;
  }

  grid.innerHTML = html;
}

/* Marked days grouped by month */
function _renderCalendarList() {
  const list    = document.getElementById('cal-list');
  const countEl = document.getElementById('cal-entry-count');
  if (!list) return;

  const total   = _allCalendarEntries.length;
  const entries = _visibleCalendarEntries();

  if (countEl) {
    countEl.textContent = total === 0
      ? 'Nothing marked for this term yet'
      : (_calFilter
          ? `${entries.length} of ${total} marked day${total === 1 ? '' : 's'} shown`
          : `${total} marked day${total === 1 ? '' : 's'} this term`);
  }

  if (entries.length === 0) {
    list.innerHTML = AdminUI.emptyState(total === 0
      ? {
          art: 'calendar', flush: true,
          title: 'Nothing marked yet',
          desc: 'Add holidays, breaks or exam days above. The timetable shows them.'
        }
      : {
          art: 'search', flush: true,
          title: 'Nothing of this type',
          desc: 'Choose All to see every marked day for this term.'
        });
    return;
  }

  const groups = [];
  entries.forEach(e => {
    const key = (e.date || '').slice(0, 7);
    let g = groups[groups.length - 1];
    if (!g || g.key !== key) { g = { key, items: [] }; groups.push(g); }
    g.items.push(e);
  });

  list.innerHTML = groups.map(g => {
    const [gy, gm] = g.key.split('-').map(Number);
    const rows = g.items.map(entry => {
      const typeInfo  = DAY_TYPES[entry.type] || { label: entry.type };
      const dateObj   = new Date(entry.date + 'T00:00:00');
      const dow       = dateObj.getDay();
      const isWeekend = dow === 0 || dow === 6;
      return `
        <li class="cx-row" data-type="${_escapeHTML(entry.type)}" data-row-date="${_escapeHTML(entry.date)}">
          <div class="cx-date${isWeekend ? ' is-weekend' : ''}">
            <b>${dateObj.getDate()}</b><span>${_WEEKDAYS_SHORT[dow]}</span>
          </div>
          <div class="cx-desc">
            <strong>${_escapeHTML(entry.description || '—')}</strong>
            <small>${_formatDateDisplay(entry.date)}${isWeekend ? ' · weekend' : ''}</small>
          </div>
          <span class="cx-chips">
            <span class="type-chip">${_escapeHTML(typeInfo.label)}</span>
            ${entry.checkDate ? `<button type="button" class="cx-check" data-on-click="openCalendarDay" data-args="${actArgs(entry.id)}">Confirm date</button>` : ''}
          </span>
          <button type="button" class="cx-remove" aria-label="Remove ${_escapeHTML(entry.date)} from the calendar"
                  data-on-click="deleteCalendarEntry" data-args="${actArgs(entry.id, entry.date)}">${_CAL_ICON_REMOVE}</button>
        </li>`;
    }).join('');

    return `
      <div class="cx-month-head">
        <h4>${_MONTH_NAMES[gm - 1]} ${gy}</h4>
        <span>${g.items.length} day${g.items.length === 1 ? '' : 's'}</span>
      </div>
      <ul class="cx-rows">${rows}</ul>`;
  }).join('');
}

/* ─────────────────────────────────────────────────────────────────
   FILTER, TYPE PICKER, MONTH VIEW CONTROLS
───────────────────────────────────────────────────────────────── */

window.applyCalendarFilter = function (value) {
  _calFilter = (typeof value === 'string') ? value : (document.getElementById('cal-filter-type')?.value || '');
  _renderCalendarFilters();
  _renderCalendarList();
};

function _setCalType(value) {
  const hidden = document.getElementById('cal-type');
  if (hidden) hidden.value = value || '';
  document.querySelectorAll('#school-calendar .cx-type').forEach(btn => {
    btn.setAttribute('aria-checked', String(btn.dataset.type === value));
  });
}

window.selectCalendarType = function (value) {
  _setCalType(value);
};

window.shiftCalendarMonth = function (delta) {
  if (!_calMonth) return;
  const d = new Date(_calMonth.y, _calMonth.m + delta, 1);
  _calMonth = { y: d.getFullYear(), m: d.getMonth() };
  _renderMonthGrid();
};

window.pickCalendarDay = function (iso) {
  window.openCalendarDay(iso);
};

/* ─────────────────────────────────────────────────────────────────
   DELETE ENTRY
───────────────────────────────────────────────────────────────── */

window.deleteCalendarEntry = async function (docId, dateStr) {
  if (!confirm(
    `Remove ${dateStr} from calendar?\n\n` +
    `This will make it count as a school day again in attendance calculations.\n\n` +
    `Continue?`
  )) return;

  try {
    await db.collection(CALENDAR_COLLECTION).doc(docId).delete();
    window.showToast?.(`${dateStr} removed from calendar`, 'success');
    await _loadCalendarTable();
  } catch (error) {
    console.error('❌ deleteCalendarEntry error:', error);
    window.showToast?.(`Failed to remove: ${error.message}`, 'danger');
  }
};

/* ─────────────────────────────────────────────────────────────────
   EXPORT CSV
───────────────────────────────────────────────────────────────── */

window.exportCalendarCSV = async function () {
  if (_allCalendarEntries.length === 0) {
    window.showToast?.('No entries to export', 'info');
    return;
  }

  const headers = ['Date', 'Day', 'Type', 'Description', 'Session', 'Term'];
  const DAYS    = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];

  const rows = _allCalendarEntries.map(e => {
    const d = new Date(e.date + 'T00:00:00');
    return [
      e.date,
      DAYS[d.getDay()],
      DAY_TYPES[e.type]?.label || e.type,
      e.description || '',
      e.session || '',
      e.term    || ''
    ];
  });

  const csv = [headers, ...rows]
    .map(row => row.map(v => `"${String(v).replace(/"/g, '""')}"`).join(','))
    .join('\n');

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url  = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href     = url;
  link.download = `school_calendar_${new Date().toISOString().split('T')[0]}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  window.showToast?.(`Exported ${_allCalendarEntries.length} entries`, 'success');
};

/* ─────────────────────────────────────────────────────────────────
   HELPERS
───────────────────────────────────────────────────────────────── */

function _formatDateDisplay(dateStr) {
  try {
    const d = new Date(dateStr + 'T00:00:00');
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch (_) {
    return dateStr;
  }
}

function _escapeHTML(str) {
  if (!str) return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

console.log('✅ school-calendar-admin.js loaded');
console.log('   → window.schoolCalendar API: getNonSchoolDays, isSchoolDay, filterSchoolDays, getCalendarEntries');
console.log('   → Admin section: loadSchoolCalendarSection()');

/*
 ═══════════════════════════════════════════════════════════════════
   INTEGRATION INSTRUCTIONS FOR admin.js
   (TWO ADDITIVE CHANGES ONLY — nothing existing is modified)
 ═══════════════════════════════════════════════════════════════════

 1. In loadSectionData() switch statement, add ONE new case:

    case 'school-calendar':
      loadSchoolCalendarSection();
      break;

    Location: inside the switch(sectionId) block, after 'financial-reports' case.

 2. In admin.html sidebar, add a navigation link wherever appropriate:

    <a href="#" class="sidebar-link" data-section="school-calendar">
      School Calendar
    </a>

    And in main content area, add the section container:

    <div id="school-calendar" class="admin-card" style="display:none;"></div>

 3. Load this file in admin.html AFTER admin.js:

    <script src="school-calendar-admin.js"></script>

 That's it. No other changes to admin.js.
 ═══════════════════════════════════════════════════════════════════
*/


/* ─────────────────────────────────────────────────────────────────
   DAY SHEET: view, add, edit or remove one day.
   Used by the School Calendar month grid and the dashboard calendar.
───────────────────────────────────────────────────────────────── */
(function () {
  let dlg, date, entry, mode, onChange, settings, ticket = 0;
  const TYPES = ['public_holiday', 'mid_term_break', 'special_break', 'exam_period'];
  const $ = s => dlg.querySelector(s);
  const asDate = () => new Date(date + 'T00:00:00');

  function build() {
    dlg = document.createElement('dialog');
    dlg.className = 'fcd';
    dlg.setAttribute('aria-labelledby', 'fcd-title');
    document.body.appendChild(dlg);
    dlg.addEventListener('click', e => {
      if (e.target === dlg) return dlg.close();
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'close') dlg.close();
      else if (act === 'prev' || act === 'next') {
        const d = asDate();
        d.setDate(d.getDate() + (act === 'next' ? 1 : -1));
        show(_toLocalISO(d));
      }
      else if (act === 'edit') { mode = 'form'; paint(); }
      else if (act === 'cancel') { mode = 'view'; paint(); }
      else if (act === 'ask') { mode = 'remove'; paint(); }
      else if (act === 'remove') remove();
    });
    dlg.addEventListener('submit', save);
    /* a date field has no placeholder of its own, so one is shown while it is empty */
    const marked = e => { if (e.target.type === 'date') e.target.parentNode.classList.toggle('has-value', !!e.target.value); };
    dlg.addEventListener('input', marked);
    dlg.addEventListener('change', marked);
  }

  async function show(iso) {
    const mine = ++ticket;
    date = iso; entry = null; mode = 'loading';
    paint();
    try {
      const [snap, s] = await Promise.all([db.collection(CALENDAR_COLLECTION).doc(iso).get(), window.getCurrentSettings()]);
      if (mine !== ticket) return;
      settings = s;
      entry = snap.exists ? snap.data() : null;
      mode = entry ? 'view' : 'form';
    } catch (e) {
      if (mine !== ticket) return;
      mode = 'error';
    }
    paint();
  }

  function paint() {
    const d = asDate(), weekend = d.getDay() % 6 === 0;
    const term = entry || settings || {};
    let body;
    if (mode === 'loading') body = '<p class="fcd-note">Loading this day</p>';
    else if (mode === 'error') body = '<p class="fcd-note">This day could not be loaded. Check your connection and try again.</p>';
    else if (mode === 'view' || mode === 'remove') {
      body = `<div class="fcd-entry" data-type="${_escapeHTML(entry.type)}">
          <span class="fcd-kind">${_escapeHTML(DAY_TYPES[entry.type]?.label || entry.type)}</span>
          <p>${_escapeHTML(entry.description || '')}</p>
        </div>
        <p class="fcd-note">${_escapeHTML([entry.session, entry.term].filter(Boolean).join(', '))}</p>
        ${entry.checkDate ? '<p class="fcd-note">This holiday follows the moon, so its date is an estimate. If it is right, choose Edit and save. If not, remove it and mark the announced day.</p>' : ''}
        ${mode === 'view'
          ? `<div class="fcd-foot"><button type="button" class="fcd-btn is-quiet" data-act="ask">Remove</button><button type="button" class="fcd-btn" data-act="edit">Edit</button></div>`
          : `<p class="fcd-note">Remove this entry? The day will count as a school day again.</p>
             <div class="fcd-foot"><button type="button" class="fcd-btn is-quiet" data-act="cancel">Keep it</button><button type="button" class="fcd-btn is-danger" data-act="remove">Remove entry</button></div>`}`;
    } else {
      const type = entry?.type || 'public_holiday';
      body = `<form novalidate>
          <fieldset class="fcd-types"><legend>Type</legend>${TYPES.map(t => `
            <label data-type="${t}"><input type="radio" name="type" value="${t}"${t === type ? ' checked' : ''}><span>${DAY_TYPES[t].label}</span></label>`).join('')}
          </fieldset>
          <label class="fcd-field">Description
            <input name="description" maxlength="120" placeholder="e.g. Independence Day" value="${_escapeHTML(entry?.description || '')}" autocomplete="off">
          </label>
          ${entry ? '' : `<label class="fcd-field">Last day, if it runs longer<span class="fcd-date"><input type="date" name="end" min="${date}"><span class="fcd-ph" aria-hidden="true">Optional: tap to pick a date</span></span></label>`}
          <p class="fcd-error" role="alert"></p>
          <p class="fcd-note">${weekend ? 'This is a weekend, so school is already closed. ' : ''}Saves to ${_escapeHTML([term.session, term.term].filter(Boolean).join(', ') || 'the current term')}.</p>
          <div class="fcd-foot">${entry ? '<button type="button" class="fcd-btn is-quiet" data-act="cancel">Cancel</button>' : ''}<button type="submit" class="fcd-btn">${entry ? 'Save changes' : 'Add to calendar'}</button></div>
        </form>`;
    }
    dlg.innerHTML = `<div class="fcd-head">
        <b>${d.getDate()}</b>
        <div><h2 id="fcd-title">${d.toLocaleDateString('en-GB', { weekday: 'long' })}</h2><span>${_MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}</span></div>
        <nav>
          <button type="button" data-act="prev" aria-label="Previous day">${_CAL_ICON_PREV}</button>
          <button type="button" data-act="next" aria-label="Next day">${_CAL_ICON_NEXT}</button>
          <button type="button" data-act="close" aria-label="Close"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
        </nav>
      </div><div class="fcd-body">${body}</div>`;
  }

  async function done(message) {
    window.showToast?.(message, 'success');
    dlg.close();
    await _loadCalendarTable();
    await onChange?.();
  }

  async function save(e) {
    e.preventDefault();
    const form = e.target, btn = form.querySelector('[type="submit"]');
    const type = form.elements.type.value;
    const description = form.elements.description.value.trim();
    const end = form.elements.end?.value || date;
    const fail = m => { $('.fcd-error').textContent = m; btn.disabled = false; };
    if (!description) return fail('Add a short description.');
    if (end < date) return fail('The last day cannot be before the first day.');
    btn.disabled = true;
    try {
      const ref = iso => db.collection(CALENDAR_COLLECTION).doc(iso);
      if (entry) {
        await ref(date).update(entry.checkDate ? { type, description, checkDate: false } : { type, description });
        return await done('Changes saved');
      }
      if (!settings?.session || !settings?.term) return fail('Set the session and term in School Settings first.');
      const dates = _expandDateRange(date, end);
      if (dates.length > 120) return fail('Choose a range of 120 days or fewer.');
      const found = await Promise.all(dates.map(iso => ref(iso).get()));
      const free = dates.filter((_, i) => !found[i].exists);
      if (!free.length) return fail('Those days already have entries.');
      const batch = db.batch();
      free.forEach(iso => batch.set(ref(iso), {
        date: iso, type, description, session: settings.session, term: settings.term,
        createdAt: firebase.firestore.FieldValue.serverTimestamp(), createdBy: auth.currentUser.uid
      }));
      await batch.commit();
      const skipped = dates.length - free.length;
      await done(`${free.length} day${free.length === 1 ? '' : 's'} added` + (skipped ? `, ${skipped} already marked` : ''));
    } catch (err) {
      fail('Could not save: ' + err.message);
    }
  }

  async function remove() {
    try {
      await db.collection(CALENDAR_COLLECTION).doc(date).delete();
      await done('Entry removed');
    } catch (err) {
      window.showToast?.('Could not remove: ' + err.message, 'danger');
    }
  }

  window.openCalendarDay = function (iso, options) {
    if (!dlg) build();
    onChange = options?.onChange;
    if (!dlg.open) dlg.showModal();
    show(iso);
  };
})();
