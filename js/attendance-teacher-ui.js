/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Teacher Attendance UI: attendance-teacher-ui.js
 *
 * @version 4.0.0
 *
 * WHAT CHANGED IN 4.0.0
 * ----------------------------------------------------------------------
 * Look and feel
 *  - Every emoji and symbol glyph replaced by Lucide icons.
 *  - Weekly register rebuilt: one solid sticky name column (name and
 *    gender in one cell), no overlapping columns, names wrap instead of
 *    being cut off, compact mobile layout that fits a phone screen.
 *  - "Mark attendance" editor (bottom sheet on phones) now uses large
 *    Present / Absent toggles with a live count, instead of tiny radios.
 *  - Any day of the week can be opened from its column header, not only
 *    today.
 *
 * Legacy manual totals
 *  - One shared "Times school opened" field for the whole class.
 *  - Type Present and Absent is calculated. Type Absent and Present is
 *    calculated. Change Opened and every row recalculates.
 *  - All entries live in memory, so nothing is lost while typing.
 *    (The old paginated table threw away unsaved rows on page change and
 *    only saved the rows on the visible page.)
 *  - Digits only, validated before saving, nothing saved half-way.
 *
 * Bugs fixed
 *  - Changing the date inside the editor did not reload that date's
 *    records, so saving could overwrite another day with wrong data.
 *  - Weekend and future dates could be saved but never appeared in the
 *    register. They are now blocked.
 *  - A teacher with more than one class saw every pupil of every class
 *    in the register of the first class. Pupils are now filtered by
 *    class and a class picker appears when needed.
 *  - Quick toggles re-fetched the whole week and could not be repeated
 *    safely. They now update instantly and block double taps.
 *  - Fast week navigation could show an older week's data (out-of-order
 *    responses). Stale responses are now ignored.
 *  - Pupil names and error text were injected into HTML unescaped.
 *  - Unknown gender was shown as "F".
 *  - Print: popup was opened after an await (blocked by Safari), weekly
 *    summary groups were wrong when a week had fewer than 5 marked days.
 *  - Re-saving a date that belonged to another term now also refreshes
 *    the totals of the term it was moved away from.
 *  - Manual totals are flagged as no longer derived from the register.
 */

(function () {
    'use strict';

    /* ══════════════════════════════════════════════════════════════
       § 1  STATE AND SMALL HELPERS
    ══════════════════════════════════════════════════════════════ */

    const S = {
        classId:     null,
        weekMonday:  null,
        renderSeq:   0,
        week:        null,          // { dates, records, pupils, term, session, nonSchool }
        busy:        new Set(),     // "pupilId|date" keys with a save in flight
        nonSchool:   {},            // cache: "session|term" -> Set of ISO dates
        settings:    null,
        modal: {
            date: null, loadSeq: 0, dirty: false, opener: null,
            existing: null, prevOverflow: ''
        },
        manual: null
    };

    const MAX_DAYS = 366;

    function esc(value) {
        return String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function icon(name, extra) {
        return `<i data-lucide="${name}" class="att-ico${extra ? ' ' + extra : ''}" aria-hidden="true"></i>`;
    }

    function refreshIcons(root) {
        if (!window.lucide || typeof window.lucide.createIcons !== 'function') return;
        try {
            const scope = root || document;
            const nodes = scope.querySelectorAll ? Array.from(scope.querySelectorAll('[data-lucide]')) : [];
            if (nodes.length) window.lucide.createIcons({ nodes });
        } catch (err) {
            console.warn('attendance: icon refresh failed', err);
        }
    }

    function toast(message, type, duration) {
        if (typeof window.showToast === 'function') window.showToast(message, type || 'info', duration);
    }

    function currentTerm() {
        return document.getElementById('attendance-term')?.value || 'First Term';
    }

    function genderOf(pupil) {
        const g = String(pupil?.gender || '').trim().toLowerCase();
        if (g === 'male' || g === 'm' || g === 'boy') return 'M';
        if (g === 'female' || g === 'f' || g === 'girl') return 'F';
        return '';
    }

    function todayISO()  { return window.dailyAttendance.getTodayISO(); }
    function fmtShort(d) { return window.dailyAttendance.formatDateDisplay(d); }

    function fmtLong(iso) {
        return new Date(iso + 'T12:00:00').toLocaleDateString('en-GB', {
            weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
        });
    }

    function isWeekday(iso) {
        const d = new Date(iso + 'T12:00:00').getDay();
        return d >= 1 && d <= 5;
    }

    function isValidISO(iso) {
        return /^\d{4}-\d{2}-\d{2}$/.test(iso || '') && !Number.isNaN(new Date(iso + 'T12:00:00').getTime());
    }

    /** Most recent weekday on or before today. */
    function latestWeekdayISO() {
        const d = new Date();
        while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() - 1);
        return window.dailyAttendance.formatDateISO(d);
    }

    function mondayISO(date) {
        return window.dailyAttendance.formatDateISO(window.dailyAttendance.getMondayOfWeek(date));
    }

    function getClasses() { return window.assignedClasses || []; }

    function getClass() {
        const classes = getClasses();
        return classes.find(c => c.id === S.classId) || classes[0] || null;
    }

    /** Pupils of the class being viewed (a teacher can have several classes). */
    function classPupils() {
        const cls = getClass();
        const all = window.allPupils || [];
        if (!cls) return [];
        const classes = getClasses();
        if (classes.length <= 1) return all;
        return all.filter(p => (p.class && p.class.id) === cls.id);
    }

    async function loadSettings() {
        S.settings = await window.getCurrentSettings();
        return S.settings;
    }

    async function getNonSchoolDays(session, term) {
        const key = `${session}|${term}`;
        if (S.nonSchool[key]) return S.nonSchool[key];
        let set = new Set();
        try {
            if (window.schoolCalendar?.getNonSchoolDays) {
                set = await window.schoolCalendar.getNonSchoolDays(session, term);
            }
        } catch (err) {
            console.warn('attendance: could not load school calendar', err);
        }
        S.nonSchool[key] = set;
        return set;
    }

    /* ══════════════════════════════════════════════════════════════
       § 2  SECTION ENTRY POINT
    ══════════════════════════════════════════════════════════════ */

    async function loadAttendanceSectionEnhanced() {
        const container = document.getElementById('attendance-form-container');
        const saveBtn   = document.getElementById('save-attendance-btn');
        const term      = currentTerm();

        if (!container) return;
        if (saveBtn) saveBtn.hidden = true;

        bindContainer(container);
        ensureModal();

        const classes = getClasses();
        if (classes.length === 0 || (window.allPupils || []).length === 0) {
            container.innerHTML = emptyState(
                'clipboard-list',
                'No pupils assigned',
                'No pupils have been assigned to your class yet. Contact the admin.'
            );
            refreshIcons(container);
            return;
        }

        if (!classes.some(c => c.id === S.classId)) S.classId = classes[0].id;

        const pupils = classPupils();

        // Draws header, tabs and both panels. Used straight away (before settings arrive) and again once they have.
        const paintShell = () => {
            container.innerHTML = `
            ${buildContextHeader(term, pupils.length)}

            <div class="att-tabs" role="tablist" aria-label="Attendance entry mode">
                <button type="button" class="att-tab att-tab--active" role="tab" id="att-tab-daily"
                        aria-selected="true" aria-controls="att-panel-daily" data-act="tab" data-tab="daily">
                    ${icon('calendar-check')}<span>Daily Register</span>
                </button>
                <button type="button" class="att-tab" role="tab" id="att-tab-manual"
                        aria-selected="false" aria-controls="att-panel-manual" data-act="tab" data-tab="manual">
                    ${icon('pencil')}<span>Manual Totals</span>
                </button>
            </div>

            <div id="att-panel-daily" class="att-panel" role="tabpanel" aria-labelledby="att-tab-daily">
                ${buildDailyShell()}
            </div>

            <div id="att-panel-manual" class="att-panel" role="tabpanel" aria-labelledby="att-tab-manual" hidden>
                <div id="manual-attendance-container">${manualSkeleton()}</div>
            </div>`;
            refreshIcons(container);
            const mlist = container.querySelector('.att-mlist');
            if (mlist) window.TeacherKit.paginate([...container.querySelectorAll('.att-mrow')],
                { key: 'manual', pageSize: 20, after: mlist, label: 'pupils', keepPage: true });
        };

        if (!S.settings) {
            // First visit: show the real layout at once; only the figures shimmer
            S.weekMonday = window.dailyAttendance.getMondayOfWeek(new Date());
            paintShell();
            const dates = window.dailyAttendance.getWeekDates(S.weekMonday);
            fillWeekHeading(dates);
            const g = document.getElementById('daily-register-grid');
            if (g) {
                g.innerHTML = registerSkeleton(pupils, dates);
                window.TeacherKit.paginate([...g.querySelectorAll('tbody tr.att-row')],
                    { key: 'register', pageSize: 20, after: g, label: 'pupils' });
                updateScrollHint();
            }
        }

        try {
            await loadSettings();
        } catch (err) {
            console.error('attendance: settings failed', err);
            container.innerHTML = emptyState(
                'triangle-alert',
                'Could not load attendance',
                'Check your connection and try again.',
                `<button type="button" class="att-btn-print" data-act="retry-load">${icon('rotate-ccw')}<span>Try again</span></button>`
            );
            refreshIcons(container);
            return;
        }

        paintShell();

        S.weekMonday = window.dailyAttendance.getMondayOfWeek(new Date());
        await Promise.all([renderWeek(), loadManualPanel()]);
    }

    /* ══════════════════════════════════════════════════════════════
       § 3  EVENT DELEGATION (bound once per container)
    ══════════════════════════════════════════════════════════════ */

    function bindContainer(container) {
        if (container.dataset.attBound === 'true') return;
        container.dataset.attBound = 'true';

        container.addEventListener('click', e => {
            const el = e.target.closest('[data-act]');
            if (!el || !container.contains(el) || el.disabled) return;
            const act = el.dataset.act;

            switch (act) {
                case 'tab':          switchTab(el.dataset.tab); break;
                case 'prev-week':    navigateWeek(-1); break;
                case 'next-week':    navigateWeek(1); break;
                case 'this-week':    goToCurrentWeek(); break;
                case 'open-day':     openDayEditor(el.dataset.date || null, el); break;
                case 'toggle-cell':  togglePupil(el.dataset.pupil, el.dataset.date); break;
                case 'print':        runWithLoader(el, printRegister, 'Preparing'); break;
                case 'retry-load':   loadAttendanceSectionEnhanced(); break;
                case 'manual-all-present': manualAllPresent(); break;
                case 'manual-save':  runWithLoader(el, saveManual, 'Saving'); break;
                default: break;
            }
        });

        container.addEventListener('change', e => {
            if (e.target.id === 'att-class-select') {
                S.classId = e.target.value;
                loadAttendanceSectionEnhanced();
            }
        });

        container.addEventListener('input', e => {
            const t = e.target;
            if (t.id === 'att-opened') { onOpenedInput(t); return; }
            if (t.dataset && t.dataset.mfield) onManualFieldInput(t);
        });
    }

    async function runWithLoader(btn, fn, label) {
        if (window.ButtonLoader && btn) {
            await window.ButtonLoader.wrap(btn, fn, label);
        } else {
            await fn();
        }
    }

    /* ══════════════════════════════════════════════════════════════
       § 4  SHARED UI PIECES
    ══════════════════════════════════════════════════════════════ */

    function emptyState(iconName, title, subtitle, extra) {
        const failed = iconName === 'triangle-alert';
        const art = failed ? 'alert' : iconName === 'users' ? 'people' : 'calendar';
        const html = window.TeacherKit.empty({ art, title, desc: esc(subtitle), tone: failed ? 'error' : '' });
        return extra ? html.replace(/<\/div>$/, `<div class="es-actions">${extra}</div></div>`) : html;
    }

    function skeleton(rows) {
        let html = '<div class="att-skel-header"></div>';
        for (let i = 0; i < rows; i++) {
            html += `<div class="att-skel-row" style="animation-delay:${i * 60}ms;">
                <div class="att-skel att-skel--name"></div>
                <div class="att-skel att-skel--cell"></div>
                <div class="att-skel att-skel--cell"></div>
                <div class="att-skel att-skel--cell"></div>
            </div>`;
        }
        return html;
    }

    /** The real weekly register (header, day columns, pupil names, totals row); marks and counts shimmer. */
    function registerSkeleton(pupils, weekDates) {
        const sk = w => window.TeacherKit.sk(w);
        const today = todayISO();
        const headCells = weekDates.map(date => {
            const isToday = date === today;
            const future  = date > today;
            const d       = new Date(date + 'T12:00:00');
            const inner = `
                <span class="att-day-name">${d.toLocaleDateString('en-GB', { weekday: 'short' })}</span>
                <span class="att-day-num">${d.getDate()} ${d.toLocaleDateString('en-GB', { month: 'short' })}</span>
                ${isToday ? '<span class="att-today-chip">Today</span>' : ''}`;
            return `<th scope="col" class="att-th-day${isToday ? ' att-th-day--today' : ''}${future ? ' att-th-day--future' : ''}">
                ${future ? `<div class="att-day-inner">${inner}</div>` : `<button type="button" class="att-day-btn" tabindex="-1" disabled>${inner}</button>`}
            </th>`;
        }).join('');

        const rows = pupils.map((pupil, idx) => {
            const g = genderOf(pupil);
            const cells = weekDates.map(() =>
                `<td class="att-cell att-cell--unmarked" aria-hidden="true">${sk(1.2)}</td>`).join('');
            return `<tr class="att-row${idx % 2 ? ' att-row--alt' : ''}">
                <th scope="row" class="att-td-name">
                    <span class="att-name-text">${esc(pupil.name || 'Unnamed pupil')}</span>
                    ${g ? `<span class="att-gen att-gen--${g}">${g}</span>` : ''}
                </th>
                ${cells}
                <td class="att-td-stat att-td-stat--pres">${sk(1)}</td>
                <td class="att-td-stat att-td-stat--abs">${sk(1)}</td>
                <td class="att-td-stat att-td-stat--pct"><span class="att-pct-main">${sk(2.2)}</span><span class="att-pct-sub">${sk(2.5)}</span></td>
            </tr>`;
        }).join('');

        const foot = weekDates.map(() => `<td>${sk(2.2)}</td>`).join('');
        return `
        <table class="att-register-table" aria-label="Weekly attendance register" aria-busy="true">
            <thead><tr>
                <th scope="col" class="att-th-name">Pupil</th>
                ${headCells}
                <th scope="col" class="att-th-stat att-th-stat--pres">Pres</th>
                <th scope="col" class="att-th-stat att-th-stat--abs">Abs</th>
                <th scope="col" class="att-th-stat att-th-stat--pct">Rate</th>
            </tr></thead>
            <tbody>${rows}</tbody>
            <tfoot><tr class="att-row-totals">
                <th scope="row" class="att-td-name">Present per day</th>
                ${foot}
                <td class="att-foot-fill" colspan="3"></td>
            </tr></tfoot>
        </table>`;
    }

    /** The Manual Totals panel with every box shimmering. */
    function manualSkeleton() {
        const pupils = classPupils();
        const rows = pupils.map(pupil => {
            const g = genderOf(pupil);
            const field = label => `
                <label class="att-mfield">
                    <span class="att-mfield__label">${label}</span>
                    <input type="text" disabled tabindex="-1" placeholder="0">
                </label>`;
            return `
            <div class="att-mrow">
                <div class="att-mrow__name">
                    <span class="att-name-text">${esc(pupil.name || 'Unnamed pupil')}</span>
                    ${g ? `<span class="att-gen att-gen--${g}">${g}</span>` : ''}
                    <span class="att-mrow__msg" role="status"></span>
                </div>
                ${field('Present')}${field('Absent')}
            </div>`;
        }).join('');
        return `
        <div class="tp-loading" aria-busy="true">
            <div class="att-legacy-banner">
                ${icon('info')}
                <div>
                    <strong>Legacy manual entry</strong>
                    <p>Type the totals directly. Saving the Daily Register later will replace these values with the register's own count.</p>
                </div>
            </div>
            <div class="att-opened-card">
                <label class="att-opened-card__label">${icon('calendar-check')}<span>Times school opened</span></label>
                <input type="text" disabled tabindex="-1" placeholder="e.g. 60">
                <p class="att-opened-card__hint"><span class="tp-sk" style="display:block;width:100%" aria-hidden="true">Every pupil shares this number. Absent is worked out from Present, and the other way round.</span></p>
            </div>
            <div class="att-manual-toolbar">
                <p class="att-manual-progress">${window.TeacherKit.sk(10)}</p>
                <button type="button" class="att-bulk-btn att-bulk-btn--present att-bulk-btn--inline" tabindex="-1" disabled>
                    ${icon('check-check')}<span>Everyone present all days</span>
                </button>
            </div>
            <div class="att-mlist">
                <div class="att-mlist__head" aria-hidden="true"><span>Pupil</span><span>Present</span><span>Absent</span></div>
                ${rows}
            </div>
            <div class="att-savebar">
                <button type="button" class="att-modal-save-btn att-savebar__btn" tabindex="-1" disabled>
                    ${icon('save')}<span>Save manual totals</span>
                </button>
            </div>
        </div>`;
    }

    function buildContextHeader(term, pupilCount) {
        const classes   = getClasses();
        const cls       = getClass();
        const session   = S.settings?.session || '';
        const today     = new Date().toLocaleDateString('en-GB', {
            weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
        });

        const title = classes.length > 1
            ? `<label class="att-class-pick">
                   <span class="att-sr-only">Class</span>
                   <select id="att-class-select" aria-label="Class">
                       ${classes.map(c => `<option value="${esc(c.id)}"${c.id === cls.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}
                   </select>
               </label>`
            : `<h2 class="att-context-header__title">${icon('book-open')}<span>${esc(cls?.name || 'Class')}</span></h2>`;

        return `
        <div class="att-context-header">
            <div class="att-context-header__left">
                ${title}
                <div class="att-context-header__badges">
                    <span class="att-badge">${icon('calendar-days')}<span>${esc(term)}</span></span>
                    ${session ? `<span class="att-badge">${icon('graduation-cap')}<span>${esc(session)}</span></span>` : (!S.settings ? `<span class="att-badge">${icon('graduation-cap')}<span>${window.TeacherKit.sk(5.5)}</span></span>` : '')}
                    <span class="att-badge">${icon('users')}<span>${pupilCount} pupil${pupilCount === 1 ? '' : 's'}</span></span>
                </div>
            </div>
            <div class="att-context-header__right">
                <span class="att-today-label">Today</span>
                <span class="att-today-date">${esc(today)}</span>
            </div>
        </div>`;
    }

    function switchTab(tabName) {
        document.querySelectorAll('.att-tab').forEach(t => {
            const active = t.dataset.tab === tabName;
            t.classList.toggle('att-tab--active', active);
            t.setAttribute('aria-selected', String(active));
        });
        ['daily', 'manual'].forEach(name => {
            const panel = document.getElementById(`att-panel-${name}`);
            if (panel) panel.hidden = name !== tabName;
        });
    }

    /* ══════════════════════════════════════════════════════════════
       § 5  DAILY REGISTER: SHELL AND WEEK NAVIGATION
    ══════════════════════════════════════════════════════════════ */

    function buildDailyShell() {
        const markDate = latestWeekdayISO();
        const isToday  = markDate === todayISO();
        return `
        <div class="att-week-nav">
            <button type="button" class="att-btn-nav" data-act="prev-week" aria-label="Previous week">
                ${icon('chevron-left')}
            </button>
            <div class="att-week-label-wrap">
                <span id="week-label" class="att-week-label" aria-live="polite">Loading</span>
                <span id="week-sub" class="att-week-sub"></span>
            </div>
            <button type="button" class="att-btn-nav" id="att-next-week" data-act="next-week" aria-label="Next week">
                ${icon('chevron-right')}
            </button>
            <button type="button" class="att-btn-today" id="att-this-week" data-act="this-week">
                ${icon('rotate-ccw')}<span>This week</span>
            </button>
        </div>

        <div class="att-cta-wrap">
            <button type="button" class="att-cta-btn" data-act="open-day" data-date="${markDate}">
                <span class="att-cta-main">${icon('clipboard-check')}<span>${isToday ? "Mark today's attendance" : 'Mark attendance'}</span></span>
                <span class="att-cta-date">${esc(fmtShort(markDate))}</span>
            </button>
        </div>

        <div class="att-register-scroll">
            <div id="daily-register-grid"></div>
        </div>
        <p class="att-scroll-hint" id="att-scroll-hint" hidden>Swipe sideways to see all columns</p>

        <div class="att-legend" aria-hidden="true">
            <span class="att-legend__item att-legend__item--present">${icon('check')}<span>Present</span></span>
            <span class="att-legend__item att-legend__item--absent">${icon('x')}<span>Absent</span></span>
            <span class="att-legend__item att-legend__item--unmarked"><b>-</b><span>Not marked</span></span>
            <span class="att-legend__hint">Tap a mark to flip it. Tap a day heading to edit that day.</span>
        </div>

        <div id="weekly-summary-panel" hidden></div>

        <div class="att-action-row">
            <button type="button" class="att-btn-print" data-act="print">
                ${icon('printer')}<span>Print register</span>
            </button>
        </div>`;
    }

    async function navigateWeek(direction) {
        if (!S.weekMonday) return;
        const d = new Date(S.weekMonday);
        d.setDate(d.getDate() + direction * 7);
        if (direction > 0 && mondayISO(d) > mondayISO(new Date())) return;
        S.weekMonday = d;
        await renderWeek();
    }

    async function goToCurrentWeek() {
        S.weekMonday = window.dailyAttendance.getMondayOfWeek(new Date());
        await renderWeek();
    }

    function updateNavState() {
        const atCurrent = mondayISO(S.weekMonday) >= mondayISO(new Date());
        const next = document.getElementById('att-next-week');
        const now  = document.getElementById('att-this-week');
        if (next) next.disabled = atCurrent;
        if (now)  now.disabled  = atCurrent;
    }

    /* ══════════════════════════════════════════════════════════════
       § 6  DAILY REGISTER: LOAD + RENDER WEEK
    ══════════════════════════════════════════════════════════════ */

    /** Writes the week range ("12 Dec to 16 Dec") and its sub-label into the week bar. */
    function fillWeekHeading(weekDates) {
        const label = document.getElementById('week-label');
        const sub   = document.getElementById('week-sub');
        if (label) label.textContent = `${fmtShort(weekDates[0])} to ${fmtShort(weekDates[4])}`;
        if (sub) {
            sub.textContent = mondayISO(S.weekMonday) === mondayISO(new Date())
                ? 'This week'
                : new Date(weekDates[0] + 'T12:00:00').getFullYear();
        }
        updateNavState();
    }

    async function renderWeek() {
        const grid = document.getElementById('daily-register-grid');
        if (!grid || !S.weekMonday) return;

        const seq       = ++S.renderSeq;
        const term      = currentTerm();
        const weekDates = window.dailyAttendance.getWeekDates(S.weekMonday);
        fillWeekHeading(weekDates);

        const pupils = classPupils();
        if (pupils.length) {
            grid.innerHTML = registerSkeleton(pupils, weekDates);
            window.TeacherKit.paginate([...grid.querySelectorAll('tbody tr.att-row')],
                { key: 'register', pageSize: 20, after: grid, label: 'pupils', keepPage: grid.dataset.cls === S.classId });
            updateScrollHint();
        } else {
            grid.innerHTML = '';
        }
        hideSummary();

        try {
            const classId = S.classId;
            if (!classId) {
                document.getElementById('tpg-register')?.setAttribute('hidden', '');
                grid.innerHTML = emptyState('clipboard-list', 'No class assigned', 'Contact the admin.');
                refreshIcons(grid);
                return;
            }

            const settings = S.settings || await loadSettings();
            const session  = settings.session;

            const [{ dailyRecords }, nonSchool] = await Promise.all([
                window.TeacherData.memo(['daily_attendance'], `week/${classId}/${session}/${term}/${weekDates[0]}`,
                    window.TeacherData.TTL.entry, () => window.dailyAttendance.fetchGrid(classId, term, session, weekDates[0], weekDates[4])),
                getNonSchoolDays(session, term)
            ]);

            if (seq !== S.renderSeq) return;   // a newer render superseded this one

            S.week = { dates: weekDates, records: dailyRecords, pupils, term, session, nonSchool };
            paintWeek();

        } catch (err) {
            if (seq !== S.renderSeq) return;
            console.error('renderWeek error:', err);
            document.getElementById('tpg-register')?.setAttribute('hidden', '');
            grid.innerHTML = emptyState(
                'triangle-alert',
                'Could not load the register',
                err.message || 'Something went wrong.',
                `<button type="button" class="att-btn-print" data-act="this-week">${icon('rotate-ccw')}<span>Try again</span></button>`
            );
            refreshIcons(grid);
        }
    }

    /** Paint the table and summary from the cached week (no network). */
    function paintWeek() {
        const grid = document.getElementById('daily-register-grid');
        if (!grid || !S.week) return;
        const { dates, records, pupils } = S.week;

        const ae = document.activeElement;
        const refocus = ae && ae.dataset && ae.dataset.act === 'toggle-cell'
            ? { p: ae.dataset.pupil, d: ae.dataset.date } : null;

        grid.innerHTML = buildRegisterTable(pupils, dates, records, S.week.nonSchool);
        const oldPage = grid.dataset.cls === S.classId;   // stay on the page while ticking or changing week
        grid.dataset.cls = S.classId;
        window.TeacherKit.paginate([...grid.querySelectorAll('tbody tr.att-row')],
            { key: 'register', pageSize: 20, after: grid, label: 'pupils', keepPage: oldPage });
        buildWeeklySummary(window.dailyAttendance.weeklySummary(dates, records, pupils), dates);
        refreshIcons(grid);
        refreshIcons(document.getElementById('weekly-summary-panel'));
        updateScrollHint();

        if (refocus) {
            const again = Array.from(grid.querySelectorAll('[data-act="toggle-cell"]'))
                .find(b => b.dataset.pupil === refocus.p && b.dataset.date === refocus.d && !b.disabled);
            if (again) again.focus();
        }
    }

    function updateScrollHint() {
        const grid = document.getElementById('daily-register-grid');
        const hint = document.getElementById('att-scroll-hint');
        if (!grid || !hint) return;
        hint.hidden = !(grid.scrollWidth > grid.clientWidth + 4);
    }

    function pctClass(pct) {
        if (pct === null) return '';
        return pct >= 75 ? 'att-pct--good' : pct >= 50 ? 'att-pct--warn' : 'att-pct--bad';
    }

    function buildRegisterTable(pupils, weekDates, dailyRecords, nonSchool) {
        if (!pupils.length) {
            return emptyState('users', 'No pupils found', 'No pupils are assigned to this class.');
        }

        const today = todayISO();

        const headCells = weekDates.map(date => {
            const isToday = date === today;
            const future  = date > today;
            const marked  = !!dailyRecords[date];
            const off     = nonSchool && nonSchool.has(date);
            const d       = new Date(date + 'T12:00:00');
            const dayName = d.toLocaleDateString('en-GB', { weekday: 'short' });
            const dayNum  = d.getDate();
            const mon     = d.toLocaleDateString('en-GB', { month: 'short' });

            const inner = `
                <span class="att-day-name">${dayName}</span>
                <span class="att-day-num">${dayNum} ${mon}</span>
                ${isToday ? '<span class="att-today-chip">Today</span>' : ''}
                ${off ? '<span class="att-off-chip">No school</span>' : ''}
                ${marked ? `<span class="att-day-mark" title="Marked">${icon('check')}</span>` : ''}`;

            return `<th scope="col" class="att-th-day${isToday ? ' att-th-day--today' : ''}${future ? ' att-th-day--future' : ''}">
                ${future
                    ? `<div class="att-day-inner">${inner}</div>`
                    : `<button type="button" class="att-day-btn" data-act="open-day" data-date="${date}"
                              aria-label="${marked ? 'Edit' : 'Mark'} attendance for ${esc(fmtLong(date))}">${inner}</button>`}
            </th>`;
        }).join('');

        const rows = pupils.map((pupil, idx) => {
            let present = 0, absent = 0;
            const g = genderOf(pupil);

            const cells = weekDates.map(date => {
                const status = dailyRecords[date]?.records?.[pupil.id];
                const key    = `${pupil.id}|${date}`;
                const busy   = S.busy.has(key);
                const label  = `${pupil.name || 'Pupil'}, ${fmtShort(date)}`;

                if (status === 'present' || status === 'absent') {
                    if (status === 'present') present++; else absent++;
                    return `<td class="att-cell att-cell--${status}${busy ? ' att-cell--busy' : ''}">
                        <button type="button" class="att-cell-btn" data-act="toggle-cell"
                                data-pupil="${esc(pupil.id)}" data-date="${date}"
                                ${busy ? 'disabled' : ''}
                                aria-label="${esc(label)}: ${status}. Tap to change to ${status === 'present' ? 'absent' : 'present'}.">
                            ${icon(status === 'present' ? 'check' : 'x')}
                        </button>
                    </td>`;
                }
                return `<td class="att-cell att-cell--unmarked" aria-label="${esc(label)}: not marked"><span aria-hidden="true">-</span></td>`;
            }).join('');

            const total = present + absent;
            const pct   = total > 0 ? Math.round((present / total) * 100) : null;
            const pc    = pctClass(pct);

            return `<tr class="att-row${idx % 2 ? ' att-row--alt' : ''}">
                <th scope="row" class="att-td-name">
                    <span class="att-name-text">${esc(pupil.name || 'Unnamed pupil')}</span>
                    ${g ? `<span class="att-gen att-gen--${g}" title="${g === 'M' ? 'Male' : 'Female'}">${g}</span>` : ''}
                </th>
                ${cells}
                <td class="att-td-stat att-td-stat--pres">${present}</td>
                <td class="att-td-stat att-td-stat--abs">${absent}</td>
                <td class="att-td-stat att-td-stat--pct ${pc}">
                    <span class="att-pct-main">${pct !== null ? pct + '%' : '-'}</span>
                    <span class="att-pct-sub">${present}P ${absent}A</span>
                </td>
            </tr>`;
        }).join('');

        const footCells = weekDates.map(date => {
            const rec = dailyRecords[date];
            return `<td>${rec ? `${rec.totalPresent ?? 0}<span class="att-foot-of">/${rec.totalPupils ?? pupils.length}</span>` : '-'}</td>`;
        }).join('');

        return `
        <table class="att-register-table" aria-label="Weekly attendance register">
            <thead>
                <tr>
                    <th scope="col" class="att-th-name">Pupil</th>
                    ${headCells}
                    <th scope="col" class="att-th-stat att-th-stat--pres">Pres</th>
                    <th scope="col" class="att-th-stat att-th-stat--abs">Abs</th>
                    <th scope="col" class="att-th-stat att-th-stat--pct">Rate</th>
                </tr>
            </thead>
            <tbody>${rows}</tbody>
            <tfoot>
                <tr class="att-row-totals">
                    <th scope="row" class="att-td-name">Present per day</th>
                    ${footCells}
                    <td class="att-foot-fill" colspan="3"></td>
                </tr>
            </tfoot>
        </table>`;
    }

    function hideSummary() {
        const panel = document.getElementById('weekly-summary-panel');
        if (panel) { panel.hidden = true; panel.innerHTML = ''; }
    }

    function buildWeeklySummary(summary, weekDates) {
        const panel = document.getElementById('weekly-summary-panel');
        if (!panel) return;

        const marked = weekDates.filter(d => summary.dailyStats[d]);
        if (!marked.length) { hideSummary(); return; }

        const cards = marked.map(date => {
            const s = summary.dailyStats[date];
            return `<div class="att-summary-card">
                <div class="att-summary-card__day">${esc(fmtShort(date))}</div>
                <div class="att-summary-card__count">${s.present}<span class="att-summary-card__of">/${s.total}</span></div>
                <div class="att-summary-card__pct ${pctClass(s.percentage)}">${s.percentage}%</div>
            </div>`;
        }).join('');

        panel.innerHTML = `
        <div class="att-summary-inner">
            <p class="att-summary-title">
                ${icon('chart-column')}<span>Weekly summary</span>
                <span class="att-summary-days-note">${marked.length} day${marked.length === 1 ? '' : 's'} marked</span>
            </p>
            <div class="att-summary-grid">${cards}</div>
        </div>`;
        panel.hidden = false;
    }

    /* ══════════════════════════════════════════════════════════════
       § 7  QUICK TOGGLE (tap a mark to flip present / absent)
    ══════════════════════════════════════════════════════════════ */

    function recountRecord(rec) {
        let present = 0, absent = 0;
        Object.values(rec.records || {}).forEach(v => { if (v === 'present') present++; else absent++; });
        rec.totalPresent = present;
        rec.totalAbsent  = absent;
        rec.totalPupils  = present + absent;
    }

    async function togglePupil(pupilId, date) {
        if (!S.week || !pupilId || !date) return;

        const key = `${pupilId}|${date}`;
        if (S.busy.has(key)) return;

        const rec     = S.week.records[date];
        const current = rec?.records?.[pupilId];
        if (current !== 'present' && current !== 'absent') return;

        const next      = current === 'present' ? 'absent' : 'present';
        const teacherId = window.currentUser?.uid;
        const classId   = S.classId;
        if (!classId || !teacherId) { toast('You are not signed in. Please refresh the page.', 'danger'); return; }

        const week      = S.week;
        const pupilName = week.pupils.find(p => p.id === pupilId)?.name || 'Pupil';

        S.busy.add(key);
        paintWeek();

        try {
            await window.dailyAttendance.updatePupil(
                classId, date, week.term, week.session, teacherId, pupilId, next, week.pupils
            );

            if (S.week === week && week.records[date]) {
                week.records[date].records[pupilId] = next;
                recountRecord(week.records[date]);
            }
            toast(`${pupilName} marked ${next} for ${fmtShort(date)}`, 'success', 2500);
        } catch (err) {
            console.error('togglePupil error:', err);
            toast(`Could not update: ${err.message}`, 'danger');
        } finally {
            S.busy.delete(key);
            if (S.week === week) paintWeek();
        }
    }

    /* ══════════════════════════════════════════════════════════════
       § 8  DAY EDITOR (modal / bottom sheet)
    ══════════════════════════════════════════════════════════════ */

    function ensureModal() {
        if (document.getElementById('mark-day-modal')) return;

        const modal = document.createElement('div');
        modal.id = 'mark-day-modal';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-labelledby', 'mark-modal-title');

        modal.innerHTML = `
        <div class="att-modal-sheet">
            <div class="att-modal-header">
                <div class="att-modal-heading">
                    <h3 id="mark-modal-title">Mark attendance</h3>
                    <p id="mark-modal-sub" class="att-modal-sub"></p>
                </div>
                <button type="button" class="att-modal-close" data-act="close-modal" aria-label="Close">
                    ${icon('x')}
                </button>
            </div>
            <div class="att-modal-body" id="mark-modal-body"></div>
            <div class="att-modal-footer" id="mark-modal-footer" hidden>
                <div class="att-modal-count" id="att-modal-count" aria-live="polite"></div>
                <div class="att-modal-actions">
                    <button type="button" class="att-modal-cancel-btn" data-act="close-modal">Cancel</button>
                    <button type="button" class="att-modal-save-btn" id="att-modal-save-btn" data-act="save-modal">
                        ${icon('save')}<span>Save attendance</span>
                    </button>
                </div>
            </div>
        </div>`;

        document.body.appendChild(modal);
        refreshIcons(modal);

        modal.addEventListener('click', e => {
            if (e.target === modal) { requestCloseModal(); return; }
            const el = e.target.closest('[data-act]');
            if (!el || el.disabled) return;
            switch (el.dataset.act) {
                case 'close-modal': requestCloseModal(); break;
                case 'save-modal':  runWithLoader(el, saveModal, 'Saving'); break;
                case 'all-present': setAllModal('present'); break;
                case 'all-absent':  setAllModal('absent'); break;
                default: break;
            }
        });

        modal.addEventListener('change', e => {
            if (e.target.id === 'modal-attendance-date') { onModalDateChange(e.target); return; }
            if (e.target.matches('input[type="radio"]')) {
                S.modal.dirty = true;
                updateModalCount();
            }
        });

        document.addEventListener('keydown', e => {
            if (!modal.classList.contains('is-open')) return;
            if (e.key === 'Escape') { e.preventDefault(); requestCloseModal(); return; }
            if (e.key === 'Tab') trapFocus(e, modal);
        });
    }

    function trapFocus(e, modal) {
        const focusable = Array.from(modal.querySelectorAll(
            'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )).filter(el => el.offsetParent !== null);
        if (!focusable.length) return;
        const first = focusable[0];
        const last  = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }

    async function openDayEditor(dateArg, opener) {
        ensureModal();

        const classId = S.classId;
        const pupils  = classPupils();
        if (!classId)       { toast('No class assigned', 'warning'); return; }
        if (!pupils.length) { toast('There are no pupils in this class', 'warning'); return; }

        let date = isValidISO(dateArg) ? dateArg : latestWeekdayISO();
        if (date > todayISO()) date = todayISO();
        if (!isWeekday(date))  date = latestWeekdayISO();

        const modal = document.getElementById('mark-day-modal');
        S.modal.opener = opener || document.activeElement;
        S.modal.date   = date;
        S.modal.dirty  = false;

        S.modal.prevOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        modal.classList.add('is-open');

        buildModalShell(date);
        await loadModalDate(date);

        requestAnimationFrame(() => modal.querySelector('.att-modal-close')?.focus());
    }

    function buildModalShell(date) {
        const body   = document.getElementById('mark-modal-body');
        const footer = document.getElementById('mark-modal-footer');
        footer.hidden = true;

        body.innerHTML = `
            <div class="att-field">
                <label for="modal-attendance-date">Date</label>
                <input type="date" id="modal-attendance-date" value="${date}" max="${todayISO()}">
            </div>
            <div id="att-modal-notices"></div>
            <div class="att-bulk-actions">
                <button type="button" class="att-bulk-btn att-bulk-btn--present" data-act="all-present">
                    ${icon('check-check')}<span>All present</span>
                </button>
                <button type="button" class="att-bulk-btn att-bulk-btn--absent" data-act="all-absent">
                    ${icon('user-x')}<span>All absent</span>
                </button>
            </div>
            <div id="att-modal-list" class="att-pupil-list" aria-live="polite">${skeleton(6)}</div>`;

        refreshIcons(body);
        setModalTitle(date);
    }

    function setModalTitle(date) {
        const title = document.getElementById('mark-modal-title');
        const sub   = document.getElementById('mark-modal-sub');
        if (title) title.textContent = 'Mark attendance';
        if (sub)   sub.textContent   = fmtLong(date);
    }

    async function loadModalDate(date) {
        const seq    = ++S.modal.loadSeq;
        const list   = document.getElementById('att-modal-list');
        const footer = document.getElementById('mark-modal-footer');
        const notes  = document.getElementById('att-modal-notices');
        const pupils = classPupils();
        const term   = currentTerm();

        if (!list) return;
        list.innerHTML = skeleton(Math.min(pupils.length, 8));
        footer.hidden = true;
        if (notes) notes.innerHTML = '';

        try {
            const settings = S.settings || await loadSettings();
            const [snap, nonSchool] = await Promise.all([
                db.collection('daily_attendance').doc(`${S.classId}_${date}`).get(),
                getNonSchoolDays(settings.session, term)
            ]);

            if (seq !== S.modal.loadSeq) return;   // user changed the date again

            const data     = snap.exists ? snap.data() : null;
            const existing = data?.records || {};
            S.modal.existing = data ? { term: data.term, session: data.session } : null;
            S.modal.dirty    = false;

            const noticeHtml = [];
            if (data) {
                noticeHtml.push(notice('info', 'info',
                    'Attendance was already saved for this day. Saving again will replace it.'));
                if (data.term && data.term !== term) {
                    noticeHtml.push(notice('warn', 'triangle-alert',
                        `This day was saved under ${data.term}. Saving here moves it to ${term}.`));
                }
            } else {
                noticeHtml.push(notice('info', 'info',
                    'Not marked yet. Everyone starts as present, so only change the pupils who are absent.'));
            }
            if (nonSchool.has(date)) {
                noticeHtml.push(notice('warn', 'calendar-off',
                    'The school calendar lists this day as a holiday or break. It will not count towards times school opened.'));
            }
            if (notes) notes.innerHTML = noticeHtml.join('');

            list.innerHTML = pupils.map((pupil, idx) => {
                const status = existing[pupil.id] === 'absent' ? 'absent' : 'present';
                const name   = pupil.name || 'Unnamed pupil';
                const g      = genderOf(pupil);
                return `
                <div class="att-pupil-row">
                    <span class="att-pupil-row__num">${idx + 1}</span>
                    <span class="att-pupil-row__name">${esc(name)}${g ? `<span class="att-gen att-gen--${g}">${g}</span>` : ''}</span>
                    <div class="att-seg" role="radiogroup" aria-label="${esc(name)} attendance">
                        <label class="att-seg__opt att-seg__opt--present">
                            <input type="radio" name="status_${esc(pupil.id)}" value="present"
                                   data-pupil="${esc(pupil.id)}" ${status === 'present' ? 'checked' : ''}>
                            <span>${icon('check')}<b>Present</b></span>
                        </label>
                        <label class="att-seg__opt att-seg__opt--absent">
                            <input type="radio" name="status_${esc(pupil.id)}" value="absent"
                                   data-pupil="${esc(pupil.id)}" ${status === 'absent' ? 'checked' : ''}>
                            <span>${icon('x')}<b>Absent</b></span>
                        </label>
                    </div>
                </div>`;
            }).join('');

            refreshIcons(document.getElementById('mark-modal-body'));
            footer.hidden = false;
            updateModalCount();

        } catch (err) {
            if (seq !== S.modal.loadSeq) return;
            console.error('loadModalDate error:', err);
            list.innerHTML = emptyState('triangle-alert', 'Could not load this day', err.message || 'Try again.');
            refreshIcons(list);
        }
    }

    function notice(kind, iconName, text) {
        return `<div class="att-notice att-notice--${kind}">${icon(iconName)}<p>${esc(text)}</p></div>`;
    }

    async function onModalDateChange(input) {
        const value = input.value;
        const prev  = S.modal.date;

        const revert = (msg) => { toast(msg, 'warning'); input.value = prev; };

        if (!isValidISO(value))      { revert('Please choose a valid date.'); return; }
        if (value > todayISO())      { revert('You cannot mark attendance for a future date.'); return; }
        if (!isWeekday(value))       { revert('The register covers Monday to Friday only.'); return; }

        if (S.modal.dirty && !window.confirm('You have unsaved changes for this day. Switch date and discard them?')) {
            input.value = prev;
            return;
        }

        S.modal.date = value;
        setModalTitle(value);
        await loadModalDate(value);
    }

    function setAllModal(status) {
        document.querySelectorAll('#att-modal-list input[type="radio"]').forEach(r => {
            if (r.value === status) r.checked = true;
        });
        S.modal.dirty = true;
        updateModalCount();
    }

    function updateModalCount() {
        const out = document.getElementById('att-modal-count');
        if (!out) return;
        const checked = document.querySelectorAll('#att-modal-list input[type="radio"]:checked');
        let present = 0, absent = 0;
        checked.forEach(r => { if (r.value === 'present') present++; else absent++; });
        out.innerHTML = `
            <span class="att-count att-count--present">${icon('check')}<b>${present}</b> present</span>
            <span class="att-count att-count--absent">${icon('x')}<b>${absent}</b> absent</span>`;
        refreshIcons(out);
    }

    function requestCloseModal() {
        if (S.modal.dirty && !window.confirm('Close without saving? Your changes for this day will be lost.')) return;
        closeModal();
    }

    function closeModal() {
        const modal = document.getElementById('mark-day-modal');
        if (!modal) return;
        modal.classList.remove('is-open');
        document.body.style.overflow = S.modal.prevOverflow || '';
        S.modal.dirty = false;
        S.modal.loadSeq++;   // drop any in-flight load
        const opener = S.modal.opener;
        S.modal.opener = null;
        if (opener && document.contains(opener) && typeof opener.focus === 'function') {
            try { opener.focus(); } catch (_) { /* ignore */ }
        }
    }

    async function saveModal() {
        const dateInput = document.getElementById('modal-attendance-date');
        const date      = dateInput?.value || S.modal.date;
        const term      = currentTerm();
        const classId   = S.classId;
        const pupils    = classPupils();
        const teacherId = window.currentUser?.uid;

        if (!isValidISO(date))   { toast('Please choose a date.', 'warning'); return; }
        if (date > todayISO())   { toast('You cannot mark attendance for a future date.', 'warning'); return; }
        if (!isWeekday(date))    { toast('The register covers Monday to Friday only.', 'warning'); return; }
        if (!classId)            { toast('No class assigned', 'danger'); return; }
        if (!teacherId)          { toast('You are not signed in. Please refresh the page.', 'danger'); return; }
        if (!pupils.length)      { toast('There are no pupils to mark.', 'warning'); return; }

        const picked = {};
        document.querySelectorAll('#att-modal-list input[type="radio"]:checked').forEach(r => {
            picked[r.dataset.pupil] = r.value;
        });

        const records = {};
        for (const pupil of pupils) {
            // Every row always has one option checked. Anything missing is a
            // rendering problem, so stop instead of silently marking absent.
            if (picked[pupil.id] !== 'present' && picked[pupil.id] !== 'absent') {
                toast(`Choose present or absent for ${pupil.name || 'every pupil'}.`, 'warning');
                return;
            }
            records[pupil.id] = picked[pupil.id];
        }

        const previous = S.modal.existing;

        try {
            const settings = S.settings || await loadSettings();
            const session  = settings.session;

            let warned = false;
            try {
                await window.dailyAttendance.mark(classId, date, term, session, teacherId, records, pupils);
            } catch (err) {
                // The day itself was saved but the running totals failed to update.
                if (String(err.message).includes('summary totals')) {
                    warned = true;
                    toast('Attendance saved, but the term totals could not be refreshed. Save again to retry.', 'warning', 7000);
                } else {
                    throw err;
                }
            }

            // If this day used to belong to another term/session, refresh that one too.
            if (previous && (previous.term !== term || previous.session !== session) && previous.term && previous.session) {
                try {
                    await window.dailyAttendance.recalculate(classId, previous.term, previous.session, teacherId, pupils);
                } catch (err) {
                    console.warn('attendance: could not refresh previous term totals', err);
                }
            }

            if (!warned) toast(`Attendance saved for ${fmtShort(date)}`, 'success');

            S.modal.dirty = false;
            closeModal();

            // Show the week that contains the saved day.
            const target = window.dailyAttendance.getMondayOfWeek(new Date(date + 'T12:00:00'));
            S.weekMonday = target;
            await renderWeek();

        } catch (err) {
            console.error('saveModal error:', err);
            toast(`Could not save: ${err.message}`, 'danger', 7000);
        }
    }

    /* ══════════════════════════════════════════════════════════════
       § 9  MANUAL TOTALS (legacy)
       - One shared "Times school opened" for the class.
       - Present and Absent calculate each other.
       - All values live in S.manual, never lost by re-rendering.
    ══════════════════════════════════════════════════════════════ */

    function digitsOnly(value) {
        let v = String(value ?? '').replace(/\D/g, '').slice(0, 3);
        if (v.length > 1) v = v.replace(/^0+/, '') || '0';
        return v;
    }

    function toInt(value) {
        return value === '' || value === null || value === undefined ? null : parseInt(value, 10);
    }

    async function loadManualPanel() {
        const wrap = document.getElementById('manual-attendance-container');
        if (!wrap) return;

        const pupils = classPupils();
        const term   = currentTerm();

        if (!pupils.length) {
            wrap.innerHTML = emptyState('users', 'No pupils', 'There are no pupils in this class.');
            refreshIcons(wrap);
            return;
        }

        try {
            const settings = S.settings || await loadSettings();
            const encoded  = settings.session.replace(/\//g, '-');

            const docs = await Promise.all(pupils.map(async pupil => {
                try {
                    const snap = await window.TeacherData.doc('attendance', `${pupil.id}_${encoded}_${term}`, window.TeacherData.TTL.entry);
                    return snap.exists ? snap.data() : null;
                } catch (err) {
                    console.warn('attendance: could not read totals for', pupil.id, err);
                    return null;
                }
            }));

            const rows = new Map();
            const openedCounts = new Map();
            let derived = false;

            pupils.forEach((pupil, i) => {
                const d = docs[i];
                const row = { pupil, present: '', absent: '', anchor: null, error: '' };
                if (d) {
                    const p = Number.isFinite(d.timesPresent) ? d.timesPresent : null;
                    const a = Number.isFinite(d.timesAbsent)  ? d.timesAbsent  : null;
                    if (p !== null) row.present = String(p);
                    if (a !== null) row.absent  = String(a);
                    if (p !== null || a !== null) row.anchor = p !== null ? 'present' : 'absent';
                    if (Number.isFinite(d.timesOpened) && d.timesOpened > 0) {
                        openedCounts.set(d.timesOpened, (openedCounts.get(d.timesOpened) || 0) + 1);
                    }
                    if (d.derivedFromDailyRecords === true) derived = true;
                }
                rows.set(pupil.id, row);
            });

            // The most common stored value becomes the shared one.
            let opened = '';
            let best = 0;
            openedCounts.forEach((count, value) => { if (count > best) { best = count; opened = String(value); } });

            S.manual = {
                term, session: settings.session, rows, opened,
                mixed: Array.from(openedCounts.keys()).sort((a, b) => a - b),
                derived
            };

            renderManualPanel();

        } catch (err) {
            console.error('loadManualPanel error:', err);
            wrap.innerHTML = emptyState('triangle-alert', 'Could not load totals', err.message || 'Try again.');
            refreshIcons(wrap);
        }
    }

    function renderManualPanel() {
        const wrap = document.getElementById('manual-attendance-container');
        const M = S.manual;
        if (!wrap || !M) return;

        const rowsHtml = Array.from(M.rows.values()).map(row => {
            const id = esc(row.pupil.id);
            const g  = genderOf(row.pupil);
            return `
            <div class="att-mrow" data-pupil="${id}">
                <div class="att-mrow__name">
                    <span class="att-name-text">${esc(row.pupil.name || 'Unnamed pupil')}</span>
                    ${g ? `<span class="att-gen att-gen--${g}">${g}</span>` : ''}
                    <span class="att-mrow__msg" role="status"></span>
                </div>
                <label class="att-mfield">
                    <span class="att-mfield__label">Present</span>
                    <input type="text" inputmode="numeric" autocomplete="off" maxlength="3" placeholder="0"
                           data-mfield="present" data-pupil="${id}" value="${esc(row.present)}"
                           aria-label="Times present for ${esc(row.pupil.name || 'pupil')}">
                </label>
                <label class="att-mfield">
                    <span class="att-mfield__label">Absent</span>
                    <input type="text" inputmode="numeric" autocomplete="off" maxlength="3" placeholder="0"
                           data-mfield="absent" data-pupil="${id}" value="${esc(row.absent)}"
                           aria-label="Times absent for ${esc(row.pupil.name || 'pupil')}">
                </label>
            </div>`;
        }).join('');

        wrap.innerHTML = `
        <div class="att-legacy-banner">
            ${icon('info')}
            <div>
                <strong>Legacy manual entry</strong>
                <p>Type the totals directly. Saving the Daily Register later will replace these values with the register's own count.</p>
            </div>
        </div>

        ${M.derived ? notice('warn', 'triangle-alert',
            'This class already has Daily Register records for this term. Totals you save here replace the register totals until the register is saved again.') : ''}

        <div class="att-opened-card">
            <label for="att-opened" class="att-opened-card__label">
                ${icon('calendar-check')}<span>Times school opened</span>
            </label>
            <input type="text" id="att-opened" inputmode="numeric" autocomplete="off" maxlength="3"
                   placeholder="e.g. 60" value="${esc(M.opened)}">
            <p class="att-opened-card__hint" id="att-opened-hint"></p>
            ${M.mixed.length > 1 ? `<p class="att-opened-card__warn">${icon('triangle-alert')}<span>Pupils currently have different values (${esc(M.mixed.join(', '))}). Saving will set every pupil you fill in to the number above.</span></p>` : ''}
        </div>

        <div class="att-manual-toolbar">
            <p class="att-manual-progress" id="att-manual-progress" aria-live="polite"></p>
            <button type="button" class="att-bulk-btn att-bulk-btn--present att-bulk-btn--inline" data-act="manual-all-present">
                ${icon('check-check')}<span>Everyone present all days</span>
            </button>
        </div>

        <div class="att-mlist">
            <div class="att-mlist__head" aria-hidden="true">
                <span>Pupil</span><span>Present</span><span>Absent</span>
            </div>
            ${rowsHtml}
        </div>

        <div class="att-savebar">
            <button type="button" class="att-modal-save-btn att-savebar__btn" data-act="manual-save">
                ${icon('save')}<span>Save manual totals</span>
            </button>
        </div>`;

        refreshIcons(wrap);
        recomputeAllManual();
        window.TeacherKit.paginate([...wrap.querySelectorAll('.att-mrow')],
            { key: 'manual', pageSize: 20, after: wrap.querySelector('.att-mlist'), label: 'pupils', keepPage: true });
    }

    function openedValue() {
        return toInt(S.manual?.opened ?? '');
    }

    /** Recalculate the "other" field of one row from its anchor and the shared opened value. */
    function computeRow(row) {
        const opened = openedValue();
        row.error = '';

        const anchorKey = row.anchor;
        if (!anchorKey) return;

        const otherKey = anchorKey === 'present' ? 'absent' : 'present';
        const anchorVal = toInt(row[anchorKey]);

        if (anchorVal === null) { row[otherKey] = ''; return; }
        if (opened === null)    { row[otherKey] = ''; return; }

        if (anchorVal > opened) {
            row.error = `More than the ${opened} days school opened`;
            row[otherKey] = '';
            return;
        }
        row[otherKey] = String(opened - anchorVal);
    }

    function paintRow(row) {
        const rowEl = document.querySelector(`.att-mrow[data-pupil="${CSS.escape(row.pupil.id)}"]`);
        if (!rowEl) return;
        ['present', 'absent'].forEach(key => {
            const input = rowEl.querySelector(`input[data-mfield="${key}"]`);
            if (!input) return;
            // Never rewrite the box the teacher is typing in.
            const typing = input === document.activeElement && key === row.anchor;
            if (!typing && input.value !== row[key]) input.value = row[key];
            input.setAttribute('aria-invalid', row.error ? 'true' : 'false');
        });
        rowEl.classList.toggle('att-mrow--error', !!row.error);
        const msg = rowEl.querySelector('.att-mrow__msg');
        if (msg) msg.textContent = row.error;
    }

    function recomputeAllManual() {
        const M = S.manual;
        if (!M) return;
        M.rows.forEach(row => {
            // Rows loaded from the database keep their stored pair until the
            // teacher changes something, unless the shared opened value is edited.
            if (row.recalc) computeRow(row);
            else validateLoadedRow(row);
            paintRow(row);
        });
        updateManualStatus();
    }

    function validateLoadedRow(row) {
        const opened = openedValue();
        row.error = '';
        const p = toInt(row.present);
        const a = toInt(row.absent);
        if (opened === null) return;
        if (p !== null && p > opened) row.error = `Present is more than the ${opened} days school opened`;
        else if (a !== null && a > opened) row.error = `Absent is more than the ${opened} days school opened`;
        else if (p !== null && a !== null && p + a > opened) row.error = `Present and absent add up to more than ${opened}`;
    }

    function onOpenedInput(input) {
        const M = S.manual;
        if (!M) return;
        const clean = digitsOnly(input.value);
        if (clean !== input.value) input.value = clean;

        const n = toInt(clean);
        if (n !== null && n > MAX_DAYS) { input.value = String(MAX_DAYS); M.opened = String(MAX_DAYS); }
        else M.opened = clean;

        M.rows.forEach(row => { row.recalc = true; });
        recomputeAllManual();
    }

    function onManualFieldInput(input) {
        const M = S.manual;
        if (!M) return;
        const row = M.rows.get(input.dataset.pupil);
        if (!row) return;

        const key   = input.dataset.mfield;           // 'present' | 'absent'
        const clean = digitsOnly(input.value);
        if (clean !== input.value) input.value = clean;

        row[key]    = clean;
        row.anchor  = clean === '' ? null : key;
        row.recalc  = true;

        if (clean === '') {
            // Clearing the field you typed in also clears the calculated one.
            const other = key === 'present' ? 'absent' : 'present';
            row[other] = '';
            row.error  = '';
        } else {
            computeRow(row);
        }

        paintRow(row);
        updateManualStatus();
    }

    function updateManualStatus() {
        const M = S.manual;
        if (!M) return;

        const hint = document.getElementById('att-opened-hint');
        const prog = document.getElementById('att-manual-progress');

        let filled = 0, errors = 0, needOpened = false;
        M.rows.forEach(row => {
            const hasData = toInt(row.present) !== null || toInt(row.absent) !== null;
            if (hasData) filled++;
            if (row.error) errors++;
            if (row.anchor && openedValue() === null) needOpened = true;
        });

        if (hint) {
            hint.textContent = openedValue() === null
                ? (needOpened
                    ? 'Enter the number of days school opened so Present and Absent can be worked out for you.'
                    : 'Every pupil shares this number. Absent is worked out from Present, and the other way round.')
                : 'Fill in either Present or Absent for a pupil. The other one is calculated for you.';
            hint.classList.toggle('is-alert', needOpened && openedValue() === null);
        }
        if (prog) {
            prog.textContent = `${filled} of ${M.rows.size} pupils filled in` + (errors ? `, ${errors} need attention` : '');
            prog.classList.toggle('is-alert', errors > 0);
        }
    }

    function manualAllPresent() {
        const M = S.manual;
        if (!M) return;
        const opened = openedValue();
        if (opened === null || opened === 0) {
            toast('Enter the number of days school opened first.', 'warning');
            document.getElementById('att-opened')?.focus();
            return;
        }

        const anyFilled = Array.from(M.rows.values()).some(r => toInt(r.present) !== null || toInt(r.absent) !== null);
        if (anyFilled && !window.confirm(`Set every pupil to ${opened} present and 0 absent? This replaces what is typed now.`)) return;

        M.rows.forEach(row => {
            row.present = String(opened);
            row.absent  = '0';
            row.anchor  = 'present';
            row.recalc  = true;
            row.error   = '';
            paintRow(row);
        });
        updateManualStatus();
    }

    async function saveManual() {
        const M = S.manual;
        if (!M) return;

        const teacherId = window.currentUser?.uid;
        if (!teacherId) { toast('You are not signed in. Please refresh the page.', 'danger'); return; }

        const opened = openedValue();
        const entries = [];
        const problems = [];
        let skipped = 0;

        M.rows.forEach(row => {
            const p = toInt(row.present);
            const a = toInt(row.absent);
            const name = row.pupil.name || 'A pupil';

            if (p === null && a === null) { skipped++; return; }

            if (row.error) { problems.push(`${name}: ${row.error}`); return; }
            if (opened === null) return;

            const presentVal = p !== null ? p : opened - a;
            const absentVal  = a !== null ? a : opened - p;

            if (presentVal < 0 || absentVal < 0)            problems.push(`${name}: values cannot be negative`);
            else if (presentVal > opened)                   problems.push(`${name}: present is more than ${opened}`);
            else if (absentVal > opened)                    problems.push(`${name}: absent is more than ${opened}`);
            else if (presentVal + absentVal > opened)       problems.push(`${name}: present and absent add up to more than ${opened}`);
            else entries.push({ pupilId: row.pupil.id, timesPresent: presentVal, timesAbsent: absentVal });
        });

        const anyData = skipped < M.rows.size;
        if (!anyData) { toast('Enter attendance for at least one pupil first.', 'warning'); return; }

        if (opened === null || opened === 0) {
            toast('Enter the number of days school opened first.', 'warning');
            document.getElementById('att-opened')?.focus();
            return;
        }

        if (problems.length) {
            const bad = Array.from(M.rows.values()).find(r => r.error);
            const badRow = bad && Array.from(document.querySelectorAll('.att-mrow')).find(el => el.dataset.pupil === bad.pupil.id);
            if (badRow) { window.TeacherKit.reveal(badRow); badRow.scrollIntoView({ block: 'center' }); }
            toast(
                `Fix ${problems.length} problem${problems.length === 1 ? '' : 's'} before saving.\n` +
                problems.slice(0, 3).join('\n') + (problems.length > 3 ? `\nand ${problems.length - 3} more` : ''),
                'danger', 8000
            );
            return;
        }

        if (skipped > 0 && !window.confirm(
            `${skipped} pupil${skipped === 1 ? ' has' : 's have'} nothing entered and will be left unchanged. Save the other ${entries.length}?`
        )) return;

        try {
            const settings = S.settings || await loadSettings();
            const session  = settings.session;
            const encoded  = session.replace(/\//g, '-');
            const term     = M.term;
            const startYear = settings.currentSession?.startYear ?? null;
            const endYear   = settings.currentSession?.endYear ?? null;

            for (let i = 0; i < entries.length; i += 400) {
                const batch = db.batch();
                entries.slice(i, i + 400).forEach(entry => {
                    const ref = db.collection('attendance').doc(`${entry.pupilId}_${encoded}_${term}`);
                    batch.set(ref, {
                        pupilId:      entry.pupilId,
                        term,
                        teacherId,
                        session,
                        sessionStartYear: startYear,
                        sessionEndYear:   endYear,
                        sessionTerm:  `${session}_${term}`,
                        timesOpened:  opened,
                        timesPresent: entry.timesPresent,
                        timesAbsent:  entry.timesAbsent,
                        derivedFromDailyRecords: false,
                        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                    }, { merge: true });
                });
                await batch.commit();
            }

            M.derived = false;
            M.mixed   = [];
            toast(`Manual totals saved for ${entries.length} pupil${entries.length === 1 ? '' : 's'}`, 'success');
            renderManualPanel();

        } catch (err) {
            console.error('saveManual error:', err);
            toast(`Could not save: ${err.message}`, 'danger', 7000);
        }
    }

    /* ══════════════════════════════════════════════════════════════
       § 10  PRINT REGISTER
    ══════════════════════════════════════════════════════════════ */

    async function printRegister() {
        const term      = currentTerm();
        const classId   = S.classId;
        const className = getClass()?.name || 'Unknown class';
        const pupils    = classPupils();

        if (!classId) { toast('No class assigned', 'warning'); return; }

        // Open the window immediately, inside the click, or Safari blocks it.
        const printWin = window.open('', '_blank', 'width=1200,height=800');
        if (!printWin) { toast('Your browser blocked the print window. Allow pop-ups for this site and try again.', 'warning', 7000); return; }
        printWin.document.write('<p style="font:16px Arial;padding:24px">Preparing register...</p>');

        try {
            const settings = S.settings || await loadSettings();
            const session  = settings.session;

            const snap = await db.collection('daily_attendance')
                .where('classId', '==', classId)
                .where('term', '==', term)
                .where('session', '==', session)
                .orderBy('date', 'asc')
                .get();

            const dailyRecords = {};
            snap.forEach(doc => { dailyRecords[doc.data().date] = doc.data(); });
            const allDates = Object.keys(dailyRecords).sort();

            if (!allDates.length) {
                printWin.close();
                toast('There are no marked days to print for this term yet.', 'info');
                return;
            }

            printWin.document.open();
            printWin.document.write(buildPrintHTML(className, term, session, pupils, allDates, dailyRecords));
            printWin.document.close();
            printWin.focus();
            setTimeout(() => { try { printWin.print(); } catch (_) { /* user can print manually */ } }, 600);

        } catch (err) {
            console.error('printRegister error:', err);
            try { printWin.close(); } catch (_) { /* ignore */ }
            toast(`Print failed: ${err.message}`, 'danger');
        }
    }

    function buildPrintHTML(className, term, session, pupils, allDates, dailyRecords) {
        const printed = new Date().toLocaleDateString('en-GB', { year: 'numeric', month: 'long', day: 'numeric' });

        // Group marked dates by the Monday of their week.
        const weekMap = new Map();
        allDates.forEach(date => {
            const key = mondayISO(new Date(date + 'T12:00:00'));
            if (!weekMap.has(key)) weekMap.set(key, []);
            weekMap.get(key).push(date);
        });
        const weeks = Array.from(weekMap.entries()).sort((a, b) => a[0].localeCompare(b[0]));

        const pupilRows = pupils.map(pupil => {
            let present = 0, absent = 0;
            const cells = allDates.map(date => {
                const status = dailyRecords[date]?.records?.[pupil.id];
                if (status === 'present') { present++; return { s: 'P', cls: 'p-cell' }; }
                if (status === 'absent')  { absent++;  return { s: 'A', cls: 'a-cell' }; }
                return { s: '', cls: '' };
            });
            const total = present + absent;
            return { pupil, cells, present, absent, pct: total ? Math.round((present / total) * 100) + '%' : '-' };
        });

        const boys  = pupils.filter(p => genderOf(p) === 'M').length;
        const girls = pupils.filter(p => genderOf(p) === 'F').length;

        const dayHead = allDates.map(date => {
            const d = new Date(date + 'T12:00:00');
            return `<th class="dc">${d.toLocaleDateString('en-GB', { weekday: 'narrow' })}<br>${d.getDate()}<br>${d.toLocaleDateString('en-GB', { month: 'short' })}</th>`;
        }).join('');

        const bodyRows = pupilRows.map(row => `<tr>
            <td class="n">${esc(row.pupil.name || '')}</td>
            <td class="g">${genderOf(row.pupil) || ''}</td>
            ${row.cells.map(c => `<td class="${c.cls}">${c.s}</td>`).join('')}
            <td class="tc">${row.present}</td><td class="tc">${row.absent}</td><td class="tc">${row.pct}</td>
        </tr>`).join('');

        const totalRow = (label, pick) => `<tr class="tr">
            <td class="n" colspan="2"><strong>${label}</strong></td>
            ${allDates.map(d => `<td>${pick(dailyRecords[d])}</td>`).join('')}
            <td></td><td></td><td></td>
        </tr>`;

        const weekRows = weeks.map(([, dates], i) => {
            let boyP = 0, girlP = 0, totA = 0;
            dates.forEach(d => {
                const r = dailyRecords[d];
                if (r) { boyP += r.boyPresent || 0; girlP += r.girlPresent || 0; totA += r.totalAbsent || 0; }
            });
            const totP = boyP + girlP;
            const poss = totP + totA;
            const start = new Date(dates[0] + 'T12:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
            return `<tr><td>Week ${i + 1} (${start})</td><td>${dates.length}</td><td>${boyP}</td><td>${girlP}</td><td>${totP}</td><td>${totA}</td><td>${poss ? Math.round((totP / poss) * 100) + '%' : '-'}</td></tr>`;
        }).join('');

        return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<title>Attendance register - ${esc(className)} - ${esc(term)} ${esc(session)}</title>
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:Arial,sans-serif;font-size:9pt;color:#000;background:#fff}
@page{size:A3 landscape;margin:10mm 8mm}
.hdr{text-align:center;border:2px solid #1565c0;padding:8px;margin-bottom:8px;background:#e3f2fd}
.hdr h1{font-size:14pt;color:#1565c0}.hdr h2{font-size:11pt}.hdr p{font-size:9pt;margin-top:4px}
.info{display:flex;justify-content:space-between;margin-bottom:6px;font-size:9pt;border-bottom:1px solid #1565c0;padding-bottom:4px}
table{width:100%;border-collapse:collapse;font-size:8pt}
th,td{border:1px solid #1565c0;padding:3px 4px;text-align:center;white-space:nowrap}
th{background:#1565c0;color:#fff;font-weight:600}
.n{text-align:left!important;min-width:120px;max-width:150px}
.g{width:24px}.dc{width:30px;font-size:7pt}
.tc{font-weight:700;background:#e3f2fd}
.p-cell{background:#dcfce7;color:#15803d;font-weight:700}
.a-cell{background:#fee2e2;color:#dc2626;font-weight:700}
.tr td{background:#dbeafe;font-weight:700}
.wk-sum{margin-top:12px;border:1px solid #1565c0;padding:8px}
.sigs{margin-top:20px;display:grid;grid-template-columns:1fr 1fr 1fr;gap:20px}
.sig{border-top:1px solid #000;padding-top:4px;font-size:8pt;text-align:center;margin-top:20px}
@media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style></head><body>
<div class="hdr">
  <h1>FAHMID NURSERY &amp; PRIMARY SCHOOL</h1>
  <h2>CLASS ATTENDANCE REGISTER</h2>
  <p>Class: <strong>${esc(className)}</strong> &nbsp;|&nbsp; Term: <strong>${esc(term)}</strong>
     &nbsp;|&nbsp; Session: <strong>${esc(session)}</strong> &nbsp;|&nbsp; Printed: ${esc(printed)}</p>
</div>
<div class="info">
  <span>Total pupils: <strong>${pupils.length}</strong></span>
  <span>Days marked: <strong>${allDates.length}</strong></span>
  <span>Boys: <strong>${boys}</strong></span>
  <span>Girls: <strong>${girls}</strong></span>
</div>
<table>
  <thead><tr>
    <th class="n">Pupil name</th><th class="g">G</th>${dayHead}
    <th class="tc">Pres</th><th class="tc">Abs</th><th class="tc">%</th>
  </tr></thead>
  <tbody>
  ${bodyRows}
  ${totalRow('DAILY TOTAL PRESENT', r => r ? (r.totalPresent ?? '-') : '-')}
  ${totalRow('DAILY TOTAL ABSENT',  r => r ? (r.totalAbsent ?? '-') : '-')}
  ${totalRow('% ATTENDANCE', r => {
        if (!r || !(r.totalPupils > 0)) return '-';
        return Math.round((r.totalPresent / r.totalPupils) * 100) + '%';
  })}
  </tbody>
</table>
<div class="wk-sum">
  <strong>WEEKLY ATTENDANCE SUMMARY</strong>
  <table style="margin-top:6px;font-size:8pt;">
    <thead><tr><th>Week</th><th>Days</th><th>Boys present</th><th>Girls present</th><th>Total present</th><th>Total absent</th><th>Average %</th></tr></thead>
    <tbody>${weekRows}</tbody>
  </table>
</div>
<div class="sigs">
  <div class="sig">_____________________________<br>Class Teacher's Signature &amp; Date</div>
  <div class="sig">_____________________________<br>Head Teacher's Signature &amp; Date</div>
  <div class="sig">_____________________________<br>School Stamp</div>
</div>
<p style="margin-top:8px;font-size:7pt;text-align:center;color:#666;">
  Key: P = Present &nbsp;|&nbsp; A = Absent &nbsp;|&nbsp; blank = Not marked<br>
  This register is a legal school document. Handle with care.
</p>
</body></html>`;
    }

    /* ══════════════════════════════════════════════════════════════
       § 11  GLOBAL EXPORTS + INSTALL
    ══════════════════════════════════════════════════════════════ */

    // Kept for any other script that calls these by name.
    window.loadAttendanceSectionEnhanced = loadAttendanceSectionEnhanced;
    window.switchAttendanceTab           = switchTab;
    window.navigateWeek                  = navigateWeek;
    window.goToCurrentWeek               = goToCurrentWeek;
    window.openMarkTodayModal            = (date) => openDayEditor(date || null);
    window.closeMarkDayModal             = requestCloseModal;
    window.printAttendanceRegister       = printRegister;

    window.addEventListener('resize', updateScrollHint);

    function installEnhancedAttendance() {
        if (window.sectionLoaders) {
            window.sectionLoaders['attendance'] = loadAttendanceSectionEnhanced;
        } else {
            setTimeout(installEnhancedAttendance, 100);
        }
    }

    installEnhancedAttendance();
})();
