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
        <button type="button" class="btn btn-secondary" onclick="window.exportCalendarCSV()">Export CSV</button>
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
              <button type="button" class="cx-type" role="radio" aria-checked="false" data-type="public_holiday" onclick="window.selectCalendarType('public_holiday')">Public holiday</button>
              <button type="button" class="cx-type" role="radio" aria-checked="false" data-type="mid_term_break" onclick="window.selectCalendarType('mid_term_break')">Mid-term break</button>
              <button type="button" class="cx-type" role="radio" aria-checked="false" data-type="special_break" onclick="window.selectCalendarType('special_break')">Special closure</button>
              <button type="button" class="cx-type" role="radio" aria-checked="false" data-type="exam_period" onclick="window.selectCalendarType('exam_period')">Exam day</button>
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
            <input type="checkbox" id="cal-use-range" onchange="window.toggleCalendarRange()">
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
          <button id="cal-save-btn" type="button" class="btn" onclick="window.saveCalendarEntry()">Save entry</button>
        </div>
      </section>

      <section class="cx-panel cx-month" aria-label="Month view">
        <div class="cx-panel-head">
          <h3 class="cx-month-title" id="cx-month-title" aria-live="polite"></h3>
          <div class="cx-nav">
            <button type="button" aria-label="Previous month" onclick="window.shiftCalendarMonth(-1)">${_CAL_ICON_PREV}</button>
            <button type="button" aria-label="Next month" onclick="window.shiftCalendarMonth(1)">${_CAL_ICON_NEXT}</button>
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
        <br><button type="button" class="btn btn-secondary btn-small" onclick="window.loadSchoolCalendarSection()">Try again</button>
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
            onclick="window.applyCalendarFilter('${c.value}')">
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
            ` aria-label="${_escapeHTML(label)}" onclick="window.pickCalendarDay('${iso}')">${d}</button>`;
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
          <span class="type-chip">${_escapeHTML(typeInfo.label)}</span>
          <button type="button" class="cx-remove" aria-label="Remove ${_escapeHTML(entry.date)} from the calendar"
                  onclick="window.deleteCalendarEntry('${_escapeHTML(entry.id)}', '${_escapeHTML(entry.date)}')">${_CAL_ICON_REMOVE}</button>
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
  const entry = _allCalendarEntries.find(e => e.date === iso);

  if (entry) {
    // Already marked: show it in the list
    const row = document.querySelector(`#cal-list [data-row-date="${iso}"]`);
    if (row) {
      row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else if (_calFilter) {
      window.showToast?.('That day is hidden by the current filter. Choose All to see it.', 'info');
    }
    return;
  }

  // Free day: use it as the date in the form
  const input = document.getElementById('cal-date');
  if (!input) return;
  input.value = iso;
  input.dispatchEvent(new Event('change', { bubbles: true }));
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
