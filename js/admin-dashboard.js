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
  var TYPE_LABEL = { public_holiday: 'Public holiday', mid_term_break: 'Mid-term break', special_break: 'Special closure', school_day: 'School day', exam_period: 'Exam day' };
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
    if (!openModal || document.querySelector('dialog.fcd[open]')) return;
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
          '<span data-type="public_holiday">Public holiday</span><span data-type="mid_term_break">Mid-term break</span><span data-type="special_break">Special closure</span><span data-type="exam_period">Exam day</span>' +
        '</div>' +
      '</section>' +
      '<ul class="dxm-events" id="dxm-cal-events"></ul>' +
      '<p class="dxm-hint">Select a day to view or add. Swipe to change month.</p><div style="height:1rem"></div>');

    m.querySelector('#dxm-cal-prev').addEventListener('click', function () { shiftMonth(-1); });
    m.querySelector('#dxm-cal-next').addEventListener('click', function () { shiftMonth(1); });
    m.querySelector('#dxm-cal-today').addEventListener('click', function () {
      var n = new Date(), dir = (n.getFullYear() * 12 + n.getMonth()) > (cal.y * 12 + cal.m) ? 1 : -1;
      goToMonth(n.getFullYear(), n.getMonth(), dir);
    });

    /* swipe: horizontal movement that beats vertical movement */
    var grid = m.querySelector('#dxm-cal-grid'), sx = 0, sy = 0, tracking = false, swiped = 0;
    grid.addEventListener('click', function (e) {
      var day = e.target.closest('[data-date]');
      if (!day || Date.now() - swiped < 400) return;
      window.openCalendarDay(day.getAttribute('data-date'), { onChange: async function () {
        await loadCalendar(true); renderMonth(); paintComingUp();
      } });
    });
    grid.addEventListener('pointerdown', function (e) { if (e.pointerType === 'mouse' && e.button !== 0) return; sx = e.clientX; sy = e.clientY; tracking = true; });
    grid.addEventListener('pointerup', function (e) {
      if (!tracking) return; tracking = false;
      var dx = e.clientX - sx, dy = e.clientY - sy;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.4) swiped = Date.now(), shiftMonth(dx < 0 ? 1 : -1);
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
      if (en && (NON_SCHOOL[en.type] || en.type === 'exam_period')) { cls.push('is-marked'); events.push({ d: d, en: en }); }
      var label = d + ' ' + MONTHS[mo] + ' ' + y + (en && en.type !== 'school_day' ? ': ' + (TYPE_LABEL[en.type] || en.type) + ', ' + (en.description || '') : '');
      html += '<button type="button" data-date="' + key + '" class="' + cls.join(' ') + '"' + (en && en.type !== 'school_day' ? ' data-type="' + esc(en.type) + '" title="' + esc(en.description || '') + '"' : '') +
        ' aria-label="' + esc(label) + '">' + d + '</button>';
    }
    grid.innerHTML = html;

    var ev = $('dxm-cal-events');
    ev.innerHTML = events.map(function (x) {
      return '<li data-type="' + esc(x.en.type) + '"><b>' + x.d + '</b><span><small>' + esc(TYPE_LABEL[x.en.type] || '') + '</small>' + esc(x.en.description || '') + '</span></li>';
    }).join('');

    var n = new Date();
    var tb = $('dxm-cal-today'); if (tb) tb.hidden = (n.getFullYear() === y && n.getMonth() === mo);
    var sub = $('dxm-cal-sub'); if (sub) sub.textContent = (cal.session ? 'Session ' + cal.session + ' · ' : '') + (events.length ? events.length + ' marked day' + (events.length === 1 ? '' : 's') + ' this month' : 'Nothing marked this month');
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
      var r1 = major ? 85 : 90, r2 = 94;
      ticks += '<line x1="' + (100 + r1 * Math.sin(a)).toFixed(2) + '" y1="' + (100 - r1 * Math.cos(a)).toFixed(2) + '" x2="' + (100 + r2 * Math.sin(a)).toFixed(2) + '" y2="' + (100 - r2 * Math.cos(a)).toFixed(2) +
        '" stroke="' + (major ? '#15173a' : '#b4b6c4') + '" stroke-width="' + (major ? 2.4 : .8) + '" stroke-linecap="round"/>';
    }
    for (var h = 1; h <= 12; h++) {
      var b = h * 30 * Math.PI / 180;
      nums += '<text x="' + (100 + 71 * Math.sin(b)).toFixed(2) + '" y="' + (100 - 71 * Math.cos(b)).toFixed(2) + '" text-anchor="middle" dominant-baseline="central" font-size="17" font-weight="700" fill="#15173a" font-family="Bricolage Grotesque Variable, Bricolage Grotesque, system-ui, sans-serif">' + h + '</text>';
    }
    return '<svg class="dxc-face" viewBox="0 0 200 200" role="img" aria-label="Analogue clock" id="dxc-face">' +
      '<circle cx="100" cy="100" r="98" fill="#fff" stroke="#15173a" stroke-width="3"/>' + ticks + nums +
      '<text x="100" y="138" text-anchor="middle" font-size="7" font-weight="700" letter-spacing="2.4" fill="#8d8fa3" font-family="system-ui, sans-serif">FAHMID</text>' +
      '<g id="dxc-hour"><line x1="100" y1="110" x2="100" y2="52" stroke="#15173a" stroke-width="5.6" stroke-linecap="round"/></g>' +
      '<g id="dxc-min"><line x1="100" y1="114" x2="100" y2="22" stroke="#15173a" stroke-width="3.4" stroke-linecap="round"/></g>' +
      '<g id="dxc-sec"><line x1="100" y1="122" x2="100" y2="14" stroke="#c0262f" stroke-width="1.2" stroke-linecap="round"/><circle cx="100" cy="100" r="4.2" fill="#c0262f"/></g>' +
      '<circle cx="100" cy="100" r="1.6" fill="#fff"/></svg>';
  }

  /* Every digit gets a box as wide as the widest numeral of the display font, so nothing moves */
  function fitDigits() {
    var probe = document.createElement('span');
    probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;font-size:100px;font-weight:700;letter-spacing:0;font-variant-numeric:lining-nums;font-family:var(--font-display)';
    document.body.appendChild(probe);
    var widest = 0;
    for (var i = 0; i < 10; i++) { probe.textContent = String(i); widest = Math.max(widest, probe.getBoundingClientRect().width); }
    probe.remove();
    if (widest) document.documentElement.style.setProperty('--dx-digit-w', (Math.ceil(widest) / 100) + 'em');
  }

  var deck = { index: 0, placed: false, paused: false, timer: 0, items: [], sig: '' };
  var DECK_MS = 7000;

  function ensureClockModal() {
    var m = $('dxm-clock'); if (m) return m;
    m = buildModal('dxm-clock', 'Clock and lessons in session', true,
      '<div class="dxc">' +
        '<section class="dxc-time" aria-label="Current time">' +
          '<div class="dxc-face-wrap">' + faceSvg() + '</div>' +
          '<div class="dxc-digital"><b id="dxc-digital" role="timer"></b><span id="dxc-date"></span><small id="dxc-sub"></small></div>' +
        '</section>' +
        '<section class="dxc-session" aria-labelledby="dxc-h">' +
          '<header class="dxc-session-head"><h2 id="dxc-h">In session now</h2><p id="dxc-count"></p></header>' +
          '<div id="dxc-body"></div>' +
        '</section>' +
      '</div>');
    m.classList.add('dxm--full');
    wireDeck(m.querySelector('#dxc-body'));
    return m;
  }

  function tickHands() {
    var n = new Date();
    var ms = n.getMilliseconds(), s = n.getSeconds() + ms / 1000, mi = n.getMinutes() + s / 60, h = (n.getHours() % 12) + mi / 60;
    var set = function (id, deg) { var g = $(id); if (g) g.setAttribute('transform', 'rotate(' + deg.toFixed(2) + ' 100 100)'); };
    set('dxc-hour', h * 30); set('dxc-min', mi * 6); set('dxc-sec', s * 6);
    var key = n.getHours() + ':' + n.getMinutes();
    if (key !== clk.minuteKey) { clk.minuteKey = key; paintClockText(n); renderLessons(n); }
    /* the colon is lit for the first half of every second */
    var colon = $('dxc-colon'); if (colon) colon.classList.toggle('is-off', ms >= 500);
    clk.raf = requestAnimationFrame(tickHands);
  }

  function stopClock() {
    if (clk.raf) cancelAnimationFrame(clk.raf);
    clk.raf = 0; clk.minuteKey = '';
    clearInterval(deck.timer); deck.timer = 0;
  }

  function paintClockText(n) {
    var h = n.getHours(), mi = n.getMinutes();
    var d = $('dxc-digital'); if (d) {
      var cells = function (v) { return String(v).padStart(2, '0').replace(/\d/g, '<i class="dx-digit">$&</i>'); };
      d.innerHTML = '<span class="dxc-hm">' + cells((h % 12) || 12) + '<span class="dxc-colon" id="dxc-colon">:</span>' + cells(mi) + '</span><span class="dxc-ampm">' + (h >= 12 ? 'PM' : 'AM') + '</span>';
    }
    var dt = $('dxc-date'); if (dt) dt.textContent = DAYS[n.getDay()] + ', ' + n.getDate() + ' ' + MONTHS[n.getMonth()] + ' ' + n.getFullYear();
    var sub = $('dxc-sub'); if (sub) sub.textContent = 'West Africa Time, Lagos';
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

  function hhmm(mins) {
    mins = mins % 1440;
    var v = String(Math.floor(mins / 60)).padStart(2, '0') + ':' + String(mins % 60).padStart(2, '0');
    return TT.getClockPref() === '24' ? v : TT.fmt24to12(v);
  }

  function deckMessage(text) {
    return '<div class="dxc-empty">' + text + '</div>';
  }

  function renderLessons(n) {
    var body = $('dxc-body'), count = $('dxc-count');
    n = n || new Date();
    if (clk.state === 'loading' || clk.state === 'idle') {
      if (body && !deck.items.length) { deck.sig = ''; body.innerHTML = '<div class="dxd-skel" role="status" aria-label="Loading timetables"><span></span><span></span><span></span></div>'; }
      return;
    }
    if (clk.state !== 'ready') {
      deck.sig = ''; deck.items = [];
      if (body) body.innerHTML = deckMessage(clk.state === 'denied'
        ? 'Firestore has not been told about the timetable yet.<br><button type="button" class="dx-link" data-dx-go="timetable">Open Timetable for the two rules to add</button>'
        : 'Timetables could not be loaded. Check your connection and reopen the clock.');
      return;
    }
    if (!clk.classes.length) { if (body) { deck.sig = ''; body.innerHTML = deckMessage('No classes yet.'); } return; }

    var todayIdx = (n.getDay() + 6) % 7, nowMin = n.getHours() * 60 + n.getMinutes();
    var en = entryFor(iso(n));
    var closedToday = en && NON_SCHOOL[en.type];
    var live = 0, anySet = 0, weekendNoLessons = true;

    var items = clk.classes.map(function (c) {
      var it = { name: c.name, kind: 'none', label: 'No timetable', meta: 'Nothing is saved for this class yet', next: '', left: '', pct: null };
      var r = TT.resolveFromAll(clk.all, c.id);
      if (!r) return it;
      anySet++;
      if (todayIdx >= 5 && TT.hasWeekendLessons(r.periods)) weekendNoLessons = false;
      var examDay = !!en && en.type === 'exam_period' && !r.exam;
      var st = closedToday || examDay ? { cur: null, next: null } : TT.computeNowNext(r.periods, todayIdx, nowMin);
      if (st.next) it.next = TT.prettyLabel(st.next.label) + ' at ' + hhmm(st.next.start);
      if (st.cur) {
        var special = !!TT.breakKind(st.cur.label);
        if (!special) live++;
        it.kind = special ? 'break' : 'live';
        it.label = TT.prettyLabel(st.cur.label);
        it.meta = hhmm(st.cur.start) + ' to ' + hhmm(st.cur.end);
        it.left = st.cur.minsLeft + ' min left';
        it.pct = Math.round((st.cur.end - st.cur.start - st.cur.minsLeft) / (st.cur.end - st.cur.start) * 100);
      } else {
        it.kind = 'free';
        it.label = closedToday ? 'No school' : examDay ? 'Exams' : 'No lesson';
        it.meta = closedToday || examDay ? (en.description || TYPE_LABEL[en.type] || 'Exam day') : st.next ? 'Starting later today' : 'Nothing more today';
      }
      return it;
    });

    var summary = closedToday ? 'School is closed today'
      : (todayIdx >= 5 && anySet && weekendNoLessons) ? 'Weekend: no lessons timetabled'
      : live + ' of ' + clk.classes.length + ' classes in lessons';
    if (count) count.textContent = summary;
    paintDeck(body, items);
    paintTileStatus(closedToday ? 'School closed today' : live ? live + (live === 1 ? ' class' : ' classes') + ' in lessons' : (todayIdx >= 5 && weekendNoLessons ? 'Weekend' : 'No lessons right now'));
  }

  /* ───────────── one class at a time: a swipeable card deck ───────────── */

  function cardInner(it, i, total) {
    return '<div class="dxd-top"><h3>' + esc(it.name) + '</h3><span>' + (i + 1) + ' of ' + total + '</span></div>' +
      '<div class="dxd-mid"><p class="dxd-label">' + esc(it.label) + '</p><p class="dxd-meta">' + esc(it.meta) + '</p></div>' +
      '<div class="dxd-foot">' +
        (it.pct != null ? '<div class="dxd-track" role="progressbar" aria-label="Lesson progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + it.pct + '"><i style="width:' + it.pct + '%"></i></div>' : '') +
        '<div class="dxd-line"><span>' + (it.next ? 'Next: <b>' + esc(it.next) + '</b>' : '') + '</span>' + (it.left ? '<b>' + it.left + '</b>' : '') + '</div>' +
      '</div>';
  }

  function paintDeck(body, items) {
    deck.items = items;
    if (!body) return;
    var sig = items.map(function (x) { return x.name; }).join('|');
    if (sig !== deck.sig || !body.querySelector('.dxd')) {
      deck.sig = sig;
      if (deck.index >= items.length) deck.index = 0;
      body.innerHTML =
        '<div class="dxd" aria-roledescription="carousel">' +
          '<div class="dxd-stage" tabindex="0" aria-label="Classes, use left and right arrow keys">' +
            items.map(function (_, i) { return '<article class="dxd-card" data-i="' + i + '"></article>'; }).join('') +
          '</div>' +
          '<div class="dxd-controls">' +
            '<button type="button" class="dxd-btn" data-deck="-1" aria-label="Previous class">' + ICON_PREV + '</button>' +
            '<button type="button" class="dxd-play" data-deck="play"></button>' +
            '<button type="button" class="dxd-btn" data-deck="1" aria-label="Next class">' + ICON_NEXT + '</button>' +
          '</div>' +
          '<div class="dxd-rail">' + items.map(function (it, i) { return '<button type="button" data-go="' + i + '"><i></i>' + esc(it.name) + '</button>'; }).join('') + '</div>' +
          '<p class="dxc-note"><button type="button" class="dx-link" data-dx-go="timetable">Manage timetable</button></p>' +
        '</div>';
    }
    if (!deck.placed) {   /* open on the first class that has something running */
      deck.placed = true;
      var first = items.findIndex(function (x) { return x.kind === 'live'; });
      deck.index = first > 0 ? first : 0;
    }
    body.querySelectorAll('.dxd-card').forEach(function (card, i) {
      card.className = 'dxd-card is-' + items[i].kind;
      card.innerHTML = cardInner(items[i], i, items.length);
      setTone(card, items[i]);
    });
    body.querySelectorAll('[data-go]').forEach(function (b, i) { b.className = 'is-' + items[i].kind; setTone(b, items[i]); });
    placeDeck();
    if (!deck.timer && openModal) startDeck();
  }

  /* a class in a lesson takes that subject's colour */
  function setTone(el, it) {
    if (it.kind === 'live') el.style.setProperty('--s-deep', TT.subjectTone(it.label).deep);
    else el.style.removeProperty('--s-deep');
  }

  function placeDeck() {
    var body = $('dxc-body'); if (!body) return;
    var total = deck.items.length;
    body.querySelectorAll('.dxd-card').forEach(function (card, i) {
      var off = (i - deck.index + total) % total;
      var pos = off === 0 ? '0' : off === total - 1 && total > 2 ? 'out' : off <= 2 ? String(off) : 'back';
      card.setAttribute('data-pos', pos);
      card.setAttribute('aria-hidden', String(off !== 0));
    });
    body.querySelectorAll('[data-go]').forEach(function (b, i) {
      var on = i === deck.index;
      b.setAttribute('aria-current', String(on));
      if (on) { var rail = b.parentNode; rail.scrollTo({ left: b.offsetLeft - rail.offsetLeft - (rail.clientWidth - b.offsetWidth) / 2, behavior: 'smooth' }); }
    });
    paintPlay();
  }

  function paintPlay() {
    var b = document.querySelector('.dxd-play'); if (!b) return;
    b.textContent = deck.paused ? 'Play' : 'Pause';
    b.setAttribute('aria-label', deck.paused ? 'Start moving through classes' : 'Stop moving through classes');
  }

  function moveDeck(step) {
    var total = deck.items.length; if (!total) return;
    deck.index = (deck.index + step + total) % total;
    placeDeck();
  }

  function startDeck() {
    clearInterval(deck.timer);
    deck.timer = setInterval(function () { if (!deck.paused && !document.hidden) moveDeck(1); }, DECK_MS);
  }

  function wireDeck(body) {
    var sx = 0, sy = 0, down = false;
    body.addEventListener('click', function (e) {
      var b = e.target.closest('[data-deck],[data-go]'); if (!b) return;
      if (b.getAttribute('data-deck') === 'play') { deck.paused = !deck.paused; paintPlay(); startDeck(); return; }
      if (b.hasAttribute('data-go')) { deck.index = +b.getAttribute('data-go'); placeDeck(); }
      else moveDeck(+b.getAttribute('data-deck'));
      startDeck();   /* give the chosen card its full time */
    });
    body.addEventListener('pointerdown', function (e) { if (e.target.closest('.dxd-stage')) { down = true; sx = e.clientX; sy = e.clientY; } });
    body.addEventListener('pointerup', function (e) {
      if (!down) return; down = false;
      var dx = e.clientX - sx, dy = e.clientY - sy;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.3) { moveDeck(dx < 0 ? 1 : -1); startDeck(); }
    });
    body.addEventListener('pointercancel', function () { down = false; });
    body.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft') { e.preventDefault(); moveDeck(-1); startDeck(); }
      if (e.key === 'ArrowRight') { e.preventDefault(); moveDeck(1); startDeck(); }
    });
  }

  function paintTileStatus(text) { var el = $('dx-clock-status'); if (el) el.textContent = text || 'West Africa Time'; }

  async function openClock() {
    var m = ensureClockModal();
    var n = new Date();
    fitDigits();
    paintClockText(n);
    clk.minuteKey = '';
    deck.placed = false;
    deck.paused = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
    open(m);
    if (deck.items.length) startDeck();
    cancelAnimationFrame(clk.raf);
    clk.raf = requestAnimationFrame(tickHands);
    try { await Promise.all([loadCalendar(false).catch(function () {}), loadTimetables(true)]); } catch (e) {}
    deck.placed = false;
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
    fitDigits();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitDigits);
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
