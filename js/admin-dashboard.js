/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Admin dashboard behaviour
 *
 * @version 1.0.0
 * @description
 *   - Fills the hero (greeting, big date, session chip) and the "Coming up" card
 *   - Date tile  -> month calendar modal. Same grid and colours as School Calendar,
 *                   holidays included, swipe or buttons to change month
 *   - Time tile  -> analogue clock modal with the lesson in session for every class,
 *                   read from the timetable (js/timetable-core.js)
 *
 * Needs: window.db, window.getCurrentSettings, js/timetable-core.js (optional, the clock
 *        degrades to just the clock face without it)
 * The digits in the tiles are still driven by the inline clock script in admin.html.
 */
(function () {
  'use strict';

  var TT = window.FahmidTimetable || null;
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var TYPE_LABEL = { public_holiday: 'Public holiday', mid_term_break: 'Mid-term break', special_break: 'Special closure', school_day: 'School day' };
  var NON_SCHOOL = { public_holiday: 1, mid_term_break: 1, special_break: 1 };
  var ICON_PREV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>';
  var ICON_NEXT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>';
  var ICON_X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';

  var cal = { entries: [], loadedAt: 0, session: '', y: 0, m: 0 };
  var clk = { classes: [], all: null, loadedAt: 0, raf: 0, minuteKey: '', timer: 0, state: 'idle' };
  var openModal = null, lastFocus = null;

  function $(id) { return document.getElementById(id); }
  function esc(s) { return TT ? TT.esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function iso(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function icons() { if (window.lucide) { try { window.lucide.createIcons(); } catch (e) {} } }

  /* Wait for the Firebase handle and settings loader (they arrive after sign-in) */
  function whenReady(fn, tries) {
    tries = tries || 0;
    if (window.db && typeof window.getCurrentSettings === 'function') return fn();
    if (tries > 80) return;
    setTimeout(function () { whenReady(fn, tries + 1); }, 250);
  }

  /* ───────────── hero ───────────── */

  function paintHero() {
    var now = new Date(), h = now.getHours();
    var g = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
    var el = $('dx-greeting'); if (el) el.textContent = g;
    var wd = $('dx-weekday'); if (wd) wd.textContent = DAYS[now.getDay()];
    var dn = $('dx-daynum'); if (dn) dn.textContent = now.getDate();
    var txt = $('dashboard-date-text');
    if (txt) txt.textContent = now.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  function paintSessionChip() {
    window.getCurrentSettings().then(function (s) {
      var chip = $('dx-session-chip');
      if (chip && s && (s.session || s.term)) chip.textContent = [s.session, s.term].filter(Boolean).join(' · ');
    }).catch(function () {});
  }

  /* ───────────── calendar data ───────────── */

  async function loadCalendar(force) {
    if (!force && cal.entries.length && Date.now() - cal.loadedAt < 5 * 60 * 1000) return cal.entries;
    var settings = await window.getCurrentSettings();
    cal.session = settings.session || '';
    var snap = await window.db.collection('school_calendar').where('session', '==', cal.session).get();
    var out = [];
    snap.forEach(function (d) { out.push(Object.assign({ id: d.id }, d.data())); });
    out.sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
    cal.entries = out; cal.loadedAt = Date.now();
    return out;
  }

  function entryFor(dateIso) {
    for (var i = 0; i < cal.entries.length; i++) if (cal.entries[i].date === dateIso) return cal.entries[i];
    return null;
  }

  function paintComingUp() {
    var ul = $('dx-next'); if (!ul) return;
    var today = iso(new Date());
    var upcoming = cal.entries.filter(function (e) { return e.date >= today && NON_SCHOOL[e.type]; }).slice(0, 4);
    if (!upcoming.length) {
      ul.innerHTML = '<li class="dx-next-empty">No holidays or breaks are marked ahead this session.</li>';
      return;
    }
    ul.innerHTML = upcoming.map(function (e) {
      var d = new Date(e.date + 'T00:00:00');
      var diff = Math.round((d - new Date(today + 'T00:00:00')) / 86400000);
      var when = diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : 'In ' + diff + ' days';
      return '<li data-type="' + esc(e.type) + '"><span class="dx-next-date"><b>' + d.getDate() + '</b><small>' + MONTHS[d.getMonth()].slice(0, 3) + '</small></span>' +
        '<span class="dx-next-text"><strong>' + esc(e.description || TYPE_LABEL[e.type] || 'Non-school day') + '</strong><span>' + esc(TYPE_LABEL[e.type] || '') + ' · ' + when + '</span></span></li>';
    }).join('');
  }

  /* ───────────── modal shell ───────────── */

  function buildModal(id, label, wide, bodyHtml) {
    var m = document.createElement('div');
    m.className = 'dxm'; m.id = id; m.setAttribute('aria-hidden', 'true');
    m.innerHTML = '<div class="dxm-dialog' + (wide ? ' dxm-dialog--wide' : '') + '" role="dialog" aria-modal="true" aria-label="' + esc(label) + '" tabindex="-1">' +
      '<button type="button" class="dxm-close" aria-label="Close">' + ICON_X + '</button>' + bodyHtml + '</div>';
    document.body.appendChild(m);
    m.addEventListener('click', function (e) { if (e.target === m) close(); });
    m.querySelector('.dxm-close').addEventListener('click', close);
    return m;
  }

  function open(m) {
    if (openModal) close(true);
    lastFocus = document.activeElement;
    openModal = m;
    m.setAttribute('aria-hidden', 'false');
    m.classList.add('is-open');
    document.body.classList.add('dxm-lock');
    setTimeout(function () { var c = m.querySelector('.dxm-close'); if (c) c.focus({ preventScroll: true }); }, 30);
  }

  function close(keepFocus) {
    if (!openModal) return;
    var m = openModal; openModal = null;
    m.classList.remove('is-open');
    m.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('dxm-lock');
    stopClock();
    if (keepFocus !== true && lastFocus && lastFocus.focus) { try { lastFocus.focus({ preventScroll: true }); } catch (e) {} }
  }

  document.addEventListener('keydown', function (e) {
    if (!openModal) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (openModal.id === 'dxm-calendar') {
      if (e.key === 'ArrowLeft') { e.preventDefault(); shiftMonth(-1); }
      if (e.key === 'ArrowRight') { e.preventDefault(); shiftMonth(1); }
    }
    if (e.key === 'Tab') {   /* keep focus inside the dialog */
      var f = openModal.querySelectorAll('button:not([disabled]):not([hidden]), a[href], [tabindex="0"]');
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });

  /* ───────────── calendar modal ───────────── */

  function ensureCalendarModal() {
    var m = $('dxm-calendar'); if (m) return m;
    m = buildModal('dxm-calendar', 'School calendar', false,
      '<div class="dxm-head"><h2>School calendar</h2><p id="dxm-cal-sub">Holidays and breaks for the session</p></div>' +
      '<section class="cx-panel cx-month" aria-label="Month view">' +
        '<div class="cx-panel-head">' +
          '<h3 class="cx-month-title" id="dxm-cal-title" aria-live="polite"></h3>' +
          '<div class="dxm-cal-nav"><button type="button" class="dxm-today-btn" id="dxm-cal-today" hidden>Today</button>' +
          '<div class="cx-nav"><button type="button" aria-label="Previous month" id="dxm-cal-prev">' + ICON_PREV + '</button>' +
          '<button type="button" aria-label="Next month" id="dxm-cal-next">' + ICON_NEXT + '</button></div></div>' +
        '</div>' +
        '<div class="cx-grid" id="dxm-cal-grid"></div>' +
        '<div class="cx-legend">' +
          '<span data-type="public_holiday">Public holiday</span><span data-type="mid_term_break">Mid-term break</span><span data-type="special_break">Special closure</span>' +
        '</div>' +
      '</section>' +
      '<ul class="dxm-events" id="dxm-cal-events"></ul>' +
      '<p class="dxm-hint">Swipe left or right to change month</p><div style="height:1rem"></div>');

    m.querySelector('#dxm-cal-prev').addEventListener('click', function () { shiftMonth(-1); });
    m.querySelector('#dxm-cal-next').addEventListener('click', function () { shiftMonth(1); });
    m.querySelector('#dxm-cal-today').addEventListener('click', function () {
      var n = new Date(), dir = (n.getFullYear() * 12 + n.getMonth()) > (cal.y * 12 + cal.m) ? 1 : -1;
      goToMonth(n.getFullYear(), n.getMonth(), dir);
    });

    /* swipe: horizontal movement that beats vertical movement */
    var grid = m.querySelector('#dxm-cal-grid'), sx = 0, sy = 0, tracking = false;
    grid.addEventListener('pointerdown', function (e) { if (e.pointerType === 'mouse' && e.button !== 0) return; sx = e.clientX; sy = e.clientY; tracking = true; });
    grid.addEventListener('pointerup', function (e) {
      if (!tracking) return; tracking = false;
      var dx = e.clientX - sx, dy = e.clientY - sy;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.4) shiftMonth(dx < 0 ? 1 : -1);
    });
    grid.addEventListener('pointercancel', function () { tracking = false; });
    return m;
  }

  function renderMonth() {
    var grid = $('dxm-cal-grid'), title = $('dxm-cal-title'); if (!grid) return;
    var y = cal.y, mo = cal.m;
    title.textContent = MONTHS[mo] + ' ' + y;

    var byDate = {};
    cal.entries.forEach(function (e) { byDate[e.date] = e; });
    var today = iso(new Date());
    var offset = (new Date(y, mo, 1).getDay() + 6) % 7;
    var days = new Date(y, mo + 1, 0).getDate();

    var html = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(function (d) { return '<span class="cx-dow">' + d + '</span>'; }).join('');
    for (var i = 0; i < offset; i++) html += '<span class="cx-day is-pad" aria-hidden="true"></span>';
    var events = [];
    for (var d = 1; d <= days; d++) {
      var key = y + '-' + String(mo + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0');
      var dow = new Date(y, mo, d).getDay();
      var en = byDate[key];
      var cls = ['cx-day'];
      if (dow === 0 || dow === 6) cls.push('is-weekend');
      if (key === today) cls.push('is-today');
      if (en && NON_SCHOOL[en.type]) { cls.push('is-marked'); events.push({ d: d, en: en }); }
      var label = d + ' ' + MONTHS[mo] + ' ' + y + (en && NON_SCHOOL[en.type] ? ': ' + (TYPE_LABEL[en.type] || en.type) + ', ' + (en.description || '') : '');
      html += '<span class="' + cls.join(' ') + '"' + (en && NON_SCHOOL[en.type] ? ' data-type="' + esc(en.type) + '" title="' + esc(en.description || '') + '"' : '') +
        ' role="img" aria-label="' + esc(label) + '">' + d + '</span>';
    }
    grid.innerHTML = html;

    var ev = $('dxm-cal-events');
    ev.innerHTML = events.map(function (x) {
      return '<li data-type="' + esc(x.en.type) + '"><b>' + x.d + '</b><span><small>' + esc(TYPE_LABEL[x.en.type] || '') + '</small>' + esc(x.en.description || '') + '</span></li>';
    }).join('');

    var n = new Date();
    var tb = $('dxm-cal-today'); if (tb) tb.hidden = (n.getFullYear() === y && n.getMonth() === mo);
    var sub = $('dxm-cal-sub'); if (sub) sub.textContent = (cal.session ? 'Session ' + cal.session + ' · ' : '') + (events.length ? events.length + ' non-school day' + (events.length === 1 ? '' : 's') + ' this month' : 'No holidays marked this month');
  }

  function goToMonth(y, m, dir) {
    var grid = $('dxm-cal-grid');
    if (!grid) return;
    var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    var side = dir > 0 ? 'left' : 'right';
    var apply = function () { cal.y = y; cal.m = m; renderMonth(); };
    if (reduce) { apply(); return; }
    grid.classList.add('is-out-' + side);
    setTimeout(function () {
      apply();
      grid.classList.remove('is-out-' + side);
      grid.classList.add('is-in-' + side);
      void grid.offsetWidth;
      grid.classList.remove('is-in-' + side);
    }, 180);
  }

  function shiftMonth(delta) {
    var d = new Date(cal.y, cal.m + delta, 1);
    goToMonth(d.getFullYear(), d.getMonth(), delta);
  }
  window.dashboardShiftMonth = shiftMonth;

  async function openCalendar() {
    var m = ensureCalendarModal();
    var n = new Date(); cal.y = n.getFullYear(); cal.m = n.getMonth();
    renderMonth();      /* paint straight away with whatever is cached */
    open(m);
    try { await loadCalendar(true); renderMonth(); paintComingUp(); }
    catch (err) {
      console.error('[dashboard] calendar load failed', err);
      var sub = $('dxm-cal-sub'); if (sub) sub.textContent = 'Could not load holidays. Check your connection.';
    }
  }

  /* ───────────── clock modal ───────────── */

  function faceSvg() {
    var ticks = '', nums = '';
    for (var i = 0; i < 60; i++) {
      var major = i % 5 === 0, a = i * 6 * Math.PI / 180;
      var r1 = major ? 76 : 80, r2 = 85;
      ticks += '<line x1="' + (100 + r1 * Math.sin(a)).toFixed(2) + '" y1="' + (100 - r1 * Math.cos(a)).toFixed(2) + '" x2="' + (100 + r2 * Math.sin(a)).toFixed(2) + '" y2="' + (100 - r2 * Math.cos(a)).toFixed(2) +
        '" stroke="' + (major ? '#2c2f88' : '#b9bdd6') + '" stroke-width="' + (major ? 2.2 : 1) + '" stroke-linecap="round"/>';
    }
    for (var h = 1; h <= 12; h++) {
      var b = h * 30 * Math.PI / 180;
      nums += '<text x="' + (100 + 63 * Math.sin(b)).toFixed(2) + '" y="' + (100 - 63 * Math.cos(b)).toFixed(2) + '" text-anchor="middle" dominant-baseline="central" font-size="15" font-weight="700" fill="#15173a" font-family="Bricolage Grotesque Variable, Bricolage Grotesque, system-ui, sans-serif">' + h + '</text>';
    }
    return '<svg class="dxc-face" viewBox="0 0 200 200" role="img" aria-label="Analogue clock" id="dxc-face">' +
      '<defs><linearGradient id="dxc-bez" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4a4db8"/><stop offset="1" stop-color="#1f2263"/></linearGradient>' +
      '<radialGradient id="dxc-pl" cx=".35" cy=".3" r=".9"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#eef0fb"/></radialGradient></defs>' +
      '<circle cx="100" cy="100" r="98" fill="url(#dxc-bez)"/><circle cx="100" cy="100" r="93" fill="none" stroke="rgba(255,255,255,.22)" stroke-width="1"/>' +
      '<circle cx="100" cy="100" r="89" fill="url(#dxc-pl)"/>' + ticks + nums +
      '<text x="100" y="138" text-anchor="middle" font-size="7.5" font-weight="800" letter-spacing="2.2" fill="#8b90b4" font-family="system-ui, sans-serif">FAHMID</text>' +
      '<g id="dxc-hour"><line x1="100" y1="108" x2="100" y2="56" stroke="#15173a" stroke-width="5.2" stroke-linecap="round"/></g>' +
      '<g id="dxc-min"><line x1="100" y1="112" x2="100" y2="32" stroke="#2c2f88" stroke-width="3.6" stroke-linecap="round"/></g>' +
      '<g id="dxc-sec"><line x1="100" y1="120" x2="100" y2="24" stroke="#d97706" stroke-width="1.6" stroke-linecap="round"/><circle cx="100" cy="100" r="4.4" fill="#d97706"/></g>' +
      '<circle cx="100" cy="100" r="2" fill="#fff"/></svg>';
  }

  function ensureClockModal() {
    var m = $('dxm-clock'); if (m) return m;
    m = buildModal('dxm-clock', 'Clock and lessons in session', true,
      '<div class="dxm-head"><h2>Clock</h2><p id="dxc-sub"></p></div>' +
      '<div class="dxc"><div class="dxc-face-wrap">' + faceSvg() + '</div>' +
        '<div class="dxc-digital"><b id="dxc-digital">--:--</b><span id="dxc-date"></span></div>' +
        '<div class="dxc-section"><h3>In session now <small id="dxc-count"></small></h3><div id="dxc-body"></div></div>' +
      '</div>');
    return m;
  }

  function tickHands() {
    var n = new Date();
    var ms = n.getMilliseconds(), s = n.getSeconds() + ms / 1000, mi = n.getMinutes() + s / 60, h = (n.getHours() % 12) + mi / 60;
    var set = function (id, deg) { var g = $(id); if (g) g.setAttribute('transform', 'rotate(' + deg.toFixed(2) + ' 100 100)'); };
    set('dxc-hour', h * 30); set('dxc-min', mi * 6); set('dxc-sec', s * 6);
    var key = n.getHours() + ':' + n.getMinutes();
    if (key !== clk.minuteKey) { clk.minuteKey = key; paintClockText(n); renderLessons(n); }
    clk.raf = requestAnimationFrame(tickHands);
  }

  function stopClock() { if (clk.raf) cancelAnimationFrame(clk.raf); clk.raf = 0; clk.minuteKey = ''; }

  function paintClockText(n) {
    var h = n.getHours(), mi = n.getMinutes();
    var d = $('dxc-digital'); if (d) {
      var cells = function (v) { return String(v).padStart(2, '0').replace(/\d/g, '<i class="dx-digit">$&</i>'); };
      d.innerHTML = cells((h % 12) || 12) + ':' + cells(mi) + ' ' + (h >= 12 ? 'PM' : 'AM');
    }
    var dt = $('dxc-date'); if (dt) dt.textContent = DAYS[n.getDay()] + ', ' + n.getDate() + ' ' + MONTHS[n.getMonth()] + ' ' + n.getFullYear();
    var sub = $('dxc-sub'); if (sub) sub.textContent = 'West Africa Time (Lagos)';
  }

  async function loadTimetables(force) {
    if (!TT) { clk.state = 'unavailable'; return; }
    if (!force && clk.all && Date.now() - clk.loadedAt < 2 * 60 * 1000) return;
    clk.state = 'loading';
    try {
      var classes = [];
      try { if (typeof window.getAllClassesInOrder === 'function') classes = await window.getAllClassesInOrder(); } catch (e) { classes = []; }
      if (!classes || !classes.length) {
        var snap = await window.db.collection('classes').get();
        snap.forEach(function (d) { classes.push({ id: d.id, name: (d.data() || {}).name || 'Class' }); });
        classes.sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
      }
      clk.classes = classes;
      clk.all = await TT.loadAll(window.db);
      clk.loadedAt = Date.now();
      clk.state = 'ready';
    } catch (err) {
      console.error('[dashboard] timetable load failed', err);
      clk.state = (err && (err.code === 'permission-denied' || /permission/i.test(err.message || ''))) ? 'denied' : 'failed';
    }
  }

  function renderLessons(n) {
    var body = $('dxc-body'), count = $('dxc-count'); if (!body) return;
    n = n || new Date();
    if (clk.state === 'loading' || clk.state === 'idle') { body.innerHTML = '<div class="dxc-empty">Loading timetables…</div>'; return; }
    if (clk.state === 'denied') { body.innerHTML = '<div class="dxc-empty">Firestore has not been told about the timetable yet.<br><button type="button" class="dx-link" data-dx-go="timetable">Open Timetable for the two rules to add</button></div>'; return; }
    if (clk.state !== 'ready') { body.innerHTML = '<div class="dxc-empty">Timetables could not be loaded. Check your connection and reopen the clock.</div>'; return; }
    if (!clk.classes.length) { body.innerHTML = '<div class="dxc-empty">No classes yet.</div>'; return; }

    var todayIdx = (n.getDay() + 6) % 7, nowMin = n.getHours() * 60 + n.getMinutes();
    var banner = '';
    var en = entryFor(iso(n));
    var closedToday = en && NON_SCHOOL[en.type];
    if (closedToday) banner = '<div class="dxc-banner dxc-banner--off"><i data-lucide="party-popper"></i><span>No school today: ' + esc(en.description || TYPE_LABEL[en.type]) + '</span></div>';

    var rows = [], live = 0, anySet = 0, weekendNoLessons = true;
    clk.classes.forEach(function (c) {
      var r = TT.resolveFromAll(clk.all, c.id);
      if (!r) { rows.push('<li class="dxc-item"><span class="dxc-item-dot"></span><span class="dxc-item-class">' + esc(c.name) + '</span><span class="dxc-item-subject" style="color:var(--text-3);font-weight:500">No timetable set</span></li>'); return; }
      anySet++;
      if (todayIdx >= 5 && TT.hasWeekendLessons(r.periods)) weekendNoLessons = false;
      var st = closedToday ? { cur: null, next: null } : TT.computeNowNext(r.periods, todayIdx, nowMin);
      if (st.cur) {
        var special = /^(break|lunch)$/i.test(st.cur.label);
        if (!special) live++;
        rows.push('<li class="dxc-item ' + (special ? 'is-break' : 'is-live') + '"><span class="dxc-item-dot"></span><span class="dxc-item-class">' + esc(c.name) + '</span>' +
          '<span class="dxc-item-subject">' + esc(TT.prettyLabel(st.cur.label)) + '</span><span class="dxc-item-left">' + st.cur.minsLeft + ' min left</span></li>');
      } else {
        var nx = st.next ? '<span class="dxc-item-next">Next: ' + esc(TT.prettyLabel(st.next.label)) + ' at ' + esc(TT.fmt24to12(String(Math.floor(st.next.start / 60)).padStart(2, '0') + ':' + String(st.next.start % 60).padStart(2, '0'))) + '</span>' : '';
        rows.push('<li class="dxc-item"><span class="dxc-item-dot"></span><span class="dxc-item-class">' + esc(c.name) + '</span>' +
          '<span class="dxc-item-subject"><span style="color:var(--text-3);font-weight:500">No lesson right now</span>' + nx + '</span></li>');
      }
    });

    if (!closedToday && todayIdx >= 5 && anySet && weekendNoLessons) banner = '<div class="dxc-banner dxc-banner--wk"><i data-lucide="sun"></i><span>It is the weekend. No lessons are timetabled.</span></div>';
    if (count) count.textContent = closedToday ? 'School closed' : live + ' of ' + clk.classes.length + ' classes in lessons';

    body.innerHTML = banner + '<ul class="dxc-list">' + rows.join('') + '</ul>' +
      '<p class="dxc-note"><button type="button" class="dx-link" data-dx-go="timetable">Manage timetable</button></p>';
    icons();
    paintTileStatus(closedToday ? 'School closed today' : live ? live + (live === 1 ? ' class' : ' classes') + ' in lessons' : (todayIdx >= 5 && weekendNoLessons ? 'Weekend' : 'No lessons right now'));
  }

  function paintTileStatus(text) { var el = $('dx-clock-status'); if (el) el.textContent = text || 'West Africa Time'; }

  async function openClock() {
    var m = ensureClockModal();
    var n = new Date();
    paintClockText(n);
    clk.minuteKey = '';
    open(m);
    cancelAnimationFrame(clk.raf);
    clk.raf = requestAnimationFrame(tickHands);
    try { await Promise.all([loadCalendar(false).catch(function () {}), loadTimetables(true)]); } catch (e) {}
    clk.minuteKey = '';   /* repaint lessons with the fresh data */
  }

  /* Close the modal and jump when a link inside it asks to */
  document.addEventListener('click', function (e) {
    var go = e.target.closest && e.target.closest('[data-dx-go]');
    if (go) { var sec = go.getAttribute('data-dx-go'); close(true); if (typeof window.showSection === 'function') window.showSection(sec); return; }
    var t = e.target.closest && e.target.closest('[data-dx-open]');
    if (!t) return;
    var which = t.getAttribute('data-dx-open');
    if (which === 'calendar') openCalendar(); else if (which === 'clock') openClock();
  });

  /* ───────────── start ───────────── */

  function init() {
    paintHero();
    setInterval(function () { if (!document.hidden) paintHero(); }, 30000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) paintHero(); });
    whenReady(function () {
      paintSessionChip();
      loadCalendar(false).then(paintComingUp).catch(function (err) { console.warn('[dashboard] calendar preview skipped', err && err.message); });
      loadTimetables(false).then(function () { renderLessons(new Date()); }).catch(function () {});
      /* keep the tile status fresh without opening the clock */
      setInterval(function () { if (!document.hidden && !openModal && clk.state === 'ready') renderLessons(new Date()); }, 60000);
    });
    icons();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
