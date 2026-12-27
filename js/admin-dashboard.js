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

  /* The clock and the lessons in session sit on the dashboard and only run while on screen. */
  var live = false;
  function mountClock() {
    var host = $('dx-live'); if (!host) return;
    host.innerHTML =
      '<section class="dxl-clock" aria-label="Current time">' +
        '<div class="dxc-face-wrap">' + faceSvg() + '</div>' +
        '<div class="dxc-digital"><b id="dxc-digital" role="timer"></b><span id="dxc-date"></span><small id="dxc-sub"></small></div>' +
      '</section>' +
      '<section class="dxc-session" aria-labelledby="dxc-h">' +
        '<header class="dxc-session-head"><h2 id="dxc-h">In session now</h2><p id="dxc-count"></p></header>' +
        '<div id="dxc-body"></div>' +
      '</section>';
    wireDeck(host.querySelector('#dxc-body'));
    deck.paused = reduced();
    fitDigits();
    paintClockText(new Date());
    if (!window.IntersectionObserver) return startLive();
    new IntersectionObserver(function (es) {
      if (es[es.length - 1].isIntersecting) startLive(); else stopClock();
    }).observe(host);
  }
  async function startLive() {
    if (live) return;
    live = true;
    clk.minuteKey = '';
    clk.raf = requestAnimationFrame(tickHands);
    if (deck.items.length) startDeck();
    whenReady(async function () {
      try { await Promise.all([loadCalendar(false).catch(function () {}), loadTimetables(false)]); } catch (e) {}
      clk.minuteKey = '';
    });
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
    live = false;
    if (clk.raf) cancelAnimationFrame(clk.raf);
    clk.raf = 0; clk.minuteKey = '';
    clearInterval(deck.timer); deck.timer = 0;
    deck.held = false; clearPeel(); endFlip(true);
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
        : 'Timetables could not be loaded. Check your connection and reload the page.');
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
  }

  /* ───────────── one class at a time: a top-bound jotter ─────────────
     A turning page is SLICES thin strips, each hinged to the one above, so it can bend.
     angle 0 = lying flat, 180 = turned over the binding. */
  var SLICES = 14, CURL = 58;
  var flip = null, peel = null;   /* flip: { dir, from, to, angle, el, raf } */

  function reduced() { return !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches); }
  function cardInner(it, i, total) {
    return '<div class="dxd-top"><h3>' + esc(it.name) + '</h3><span>' + (i + 1) + ' of ' + total + '</span></div>' +
      '<div class="dxd-mid"><p class="dxd-label">' + esc(it.label) + '</p><p class="dxd-meta">' + esc(it.meta) + '</p></div>' +
      '<div class="dxd-foot">' +
        (it.pct != null ? '<div class="dxd-track" role="progressbar" aria-label="Lesson progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + it.pct + '"><i style="width:' + it.pct + '%"></i></div>' : '') +
        '<div class="dxd-line"><span>' + (it.next ? 'Next: <b>' + esc(it.next) + '</b>' : '') + '</span>' + (it.left ? '<b>' + it.left + '</b>' : '') + '</div>' +
      '</div>';
  }
  function tone(it) { return it.kind === 'live' ? '--s-deep:' + TT.subjectTone(it.label).deep + ';' : ''; }
  function pageHTML(i) {
    var it = deck.items[i];
    return '<article class="dxp is-' + it.kind + '" style="' + tone(it) + '">' + cardInner(it, i, deck.items.length) + '</article>';
  }
  function stage() { return document.querySelector('#dxc-body .dxd-stage'); }

  function buildLeaf(i) {
    var st = stage(), h = st.clientHeight / SLICES, html = pageHTML(i), it = deck.items[i];
    var leaf = document.createElement('div');
    leaf.className = 'dxp-leaf is-' + it.kind;
    leaf.style.cssText = tone(it) + '--h:' + h + 'px';
    leaf.setAttribute('aria-hidden', 'true');
    var parent = leaf;
    for (var n = 0; n < SLICES; n++) {
      var s = document.createElement('div');
      s.className = 'dxp-slice';
      s.innerHTML = '<div class="dxp-front"><div class="dxp-window" style="top:' + (-n * h) + 'px;height:' + st.clientHeight + 'px">' + html + '</div><i></i></div><div class="dxp-back"><i></i></div>';
      parent.appendChild(s);
      parent = s;
    }
    st.appendChild(leaf);
    return leaf;
  }
  /* lay the strips along a curve: the free edge trails the binding, most at mid-turn */
  function bend(leaf, angle) {
    var curl = CURL * Math.sin(angle * Math.PI / 180), prev = 0;
    var at = function (n) { return Math.max(0, angle - curl * Math.pow(n / SLICES, 1.6)); };
    var shade = function (a) { var r = a * Math.PI / 180; return (Math.sin(r) * .34).toFixed(3); };
    var fade = angle > 140 ? Math.max(0, (178 - angle) / 38) : 1;
    var s = leaf.firstChild;
    for (var n = 0; n < SLICES; n++) {
      var a = at(n), g = 'linear-gradient(rgba(10,12,30,' + shade(a) + '),rgba(10,12,30,' + shade(at(n + 1)) + '))';
      s.style.transform = 'rotateX(' + (a - prev) + 'deg)';
      var front = s.children[0], back = s.children[1];
      front.lastChild.style.background = back.firstChild.style.background = g;
      front.style.opacity = back.style.opacity = fade;
      prev = a; s = s.children[2];
    }
    var cast = stage().querySelector('.dxp-cast');
    cast.style.opacity = Math.sin(angle * Math.PI / 180) * .8;
  }
  function setBase(i) { var b = stage() && stage().querySelector('.dxp-base'); if (b) { var h = pageHTML(i); if (b._h !== h) b.innerHTML = b._h = h; } }

  function clearPeel() {
    if (!peel) return;
    cancelAnimationFrame(peel.raf); peel.el.remove(); peel = null;
    var c = document.querySelector('.dxp-cast'); if (c) c.style.opacity = 0;
  }
  /* open a turn from the current page towards `to`; dir 1 lifts this page, -1 brings one back down */
  function beginFlip(dir, to) {
    clearPeel();
    var from = deck.index;
    flip = { dir: dir, from: from, to: to, angle: dir > 0 ? 0 : 180, raf: 0 };
    flip.el = buildLeaf(dir > 0 ? from : to);
    setBase(dir > 0 ? to : from);
    bend(flip.el, flip.angle);
  }
  function endFlip(done) {
    if (!flip) return;
    var f = flip; flip = null;
    cancelAnimationFrame(f.raf); f.el.remove();
    deck.index = done ? f.to : f.from;
    if (!stage()) return;
    stage().querySelector('.dxp-cast').style.opacity = 0;
    setBase(deck.index);
    paintPosition();
  }
  function settle(done, ms) {
    if (!flip) return;
    cancelAnimationFrame(flip.raf);
    var f = flip, start = f.angle, end = (f.dir > 0) === done ? 180 : 0, t0 = performance.now();
    var time = ms || Math.max(260, 900 * Math.abs(end - start) / 180);
    f.done = done;
    (function step(now) {
      if (flip !== f) return;
      var p = Math.min(1, Math.max(0, (now - t0) / time));
      var e = p < .5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      f.angle = start + (end - start) * e;
      bend(f.el, f.angle);
      if (p < 1) f.raf = requestAnimationFrame(step); else endFlip(done);
    })(t0);
  }
  function goTo(to, dir) {
    var total = deck.items.length; if (!total || !stage()) return;
    if (flip) {
      /* asking to go back while a page is mid-air simply lays it back */
      if (to === flip.from) return settle(false);
      endFlip(flip.done !== false);
    }
    to = (to + total) % total;
    if (to === deck.index) return;
    if (reduced()) { deck.index = to; setBase(to); paintPosition(); return; }
    beginFlip(dir, to);
    paintPosition(to);
    settle(true);
  }
  function moveDeck(step) {
    var at = flip && flip.done !== false ? flip.to : deck.index;
    goTo((at + step + deck.items.length) % deck.items.length, step);
  }

  function paintDeck(body, items) {
    deck.items = items;
    if (!body) return;
    var sig = items.map(function (x) { return x.name; }).join('|');
    if (sig !== deck.sig || !body.querySelector('.dxd')) {
      deck.sig = sig; flip = null; peel = null;
      if (deck.index >= items.length) deck.index = 0;
      var rings = new Array(12).join('<i></i>');
      body.innerHTML =
        '<div class="dxd" aria-roledescription="carousel">' +
          '<div class="dxd-book"><div class="dxd-rings" aria-hidden="true">' + rings + '</div>' +
          '<div class="dxd-stage" tabindex="0" aria-label="Classes. Drag up or down, or use the arrow keys, to turn pages"><div class="dxp-base"></div><div class="dxp-cast"></div><div class="dxp-grab"></div></div></div>' +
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
      endFlip(false);
      var first = items.findIndex(function (x) { return x.kind === 'live'; });
      deck.index = first > 0 ? first : 0;
    }
    body.querySelectorAll('[data-go]').forEach(function (b, i) { b.className = 'is-' + items[i].kind; b.style.cssText = tone(items[i]); });
    /* fresh minute: the flat page updates in place; a page in the air keeps what it shows until it lands */
    setBase(flip && flip.dir > 0 ? flip.to : deck.index);
    paintPosition(flip ? flip.to : deck.index);
    if (!deck.timer && live) startDeck();
  }
  function paintPosition(shown) {
    var body = $('dxc-body'); if (!body) return;
    var at = shown == null ? deck.index : shown;
    body.querySelectorAll('[data-go]').forEach(function (b, i) {
      b.setAttribute('aria-current', String(i === at));
      if (i === at) { var rail = b.parentNode; rail.scrollTo({ left: b.offsetLeft - rail.offsetLeft - (rail.clientWidth - b.offsetWidth) / 2, behavior: 'smooth' }); }
    });
    paintPlay();
  }
  function paintPlay() {
    var b = document.querySelector('.dxd-play'); if (!b) return;
    b.textContent = deck.paused ? 'Play' : 'Pause';
    b.setAttribute('aria-label', deck.paused ? 'Start moving through classes' : 'Stop moving through classes');
  }
  function startDeck() {
    clearInterval(deck.timer);
    deck.timer = setInterval(function () {
      if (!deck.paused && !deck.held && !document.hidden && !openModal && !flip && deck.items.length > 1) moveDeck(1);
    }, DECK_MS);
  }

  /* hovering near the free edge lifts it a little, like a thumb under the page */
  function lift(target) {
    if (flip || reduced() || deck.items.length < 2 || !stage()) return;
    if (!peel) {
      if (!target) return;
      peel = { el: buildLeaf(deck.index), angle: 0, raf: 0 };
      setBase((deck.index + 1) % deck.items.length);
    }
    var p = peel;
    cancelAnimationFrame(p.raf);
    (function step() {
      if (peel !== p) return;
      p.angle += (target - p.angle) * .18;
      bend(p.el, p.angle);
      if (Math.abs(target - p.angle) > .2) p.raf = requestAnimationFrame(step);
      else if (!target) { clearPeel(); setBase(deck.index); }
    })();
  }

  function wireDeck(body) {
    var drag = null;
    body.addEventListener('click', function (e) {
      var b = e.target.closest('[data-deck],[data-go]'); if (!b) return;
      if (b.getAttribute('data-deck') === 'play') { deck.paused = !deck.paused; paintPlay(); startDeck(); return; }
      if (b.hasAttribute('data-go')) { var to = +b.getAttribute('data-go'); goTo(to, to > deck.index ? 1 : -1); }
      else moveDeck(+b.getAttribute('data-deck'));
      startDeck();
    });
    body.addEventListener('pointerdown', function (e) {
      var st = e.target.closest('.dxd-stage');
      if (!st || drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
      drag = { id: e.pointerId, y: e.clientY, x: e.clientX, h: st.clientHeight, moved: false, v: 0, last: 0, t: e.timeStamp, start: null };
      deck.held = true;
      if (flip) { cancelAnimationFrame(flip.raf); drag.start = flip.angle; drag.moved = true; }   /* catch it mid-turn */
      try { st.setPointerCapture(e.pointerId); } catch (err) { /* optional */ }
    });
    body.addEventListener('pointermove', function (e) {
      if (!drag) {
        if (e.pointerType !== 'mouse' || !e.target.closest('.dxd-stage')) return;
        var r = stage().getBoundingClientRect(), near = (e.clientY - r.top) / r.height;
        deck.held = true;
        return lift(near > .45 ? 4 + (near - .45) * 34 : 0);
      }
      if (e.pointerId !== drag.id) return;
      var up = drag.y - e.clientY, along = Math.abs(up) > Math.abs(drag.x - e.clientX) ? up : drag.x - e.clientX;
      if (!drag.moved && Math.abs(along) < 6) return;
      if (deck.items.length < 2) return;
      drag.moved = true;
      if (!flip) {
        var dir = along > 0 ? 1 : -1, total = deck.items.length;
        beginFlip(dir, (deck.index + dir + total) % total);
        drag.start = flip.angle;
      }
      var angle = Math.max(0, Math.min(178, drag.start + along / (drag.h * 1.15) * 180));
      drag.v = (angle - flip.angle) / Math.max(1, e.timeStamp - drag.t);
      drag.t = e.timeStamp; drag.last = e.timeStamp;
      flip.angle = angle; flip.done = undefined;
      bend(flip.el, angle);
    });
    function release(e, cancelled) {
      if (!drag || e.pointerId !== drag.id) return;
      var d = drag; drag = null; deck.held = false;
      if (!d.moved) { if (!cancelled) moveDeck(1); }
      else if (flip) {
        var v = e.timeStamp - d.last < 90 ? d.v : 0;                   /* degrees per ms */
        var turned = flip.dir > 0 ? flip.angle : 180 - flip.angle;
        var done = !cancelled && (v * flip.dir > .25 || (turned > 70 && v * flip.dir > -.25));
        paintPosition(done ? flip.to : flip.from);
        settle(done);
      }
      startDeck();
    }
    body.addEventListener('pointerup', function (e) { release(e, false); });
    body.addEventListener('pointercancel', function (e) { release(e, true); });
    body.addEventListener('pointerout', function (e) {
      var st = e.target.closest('.dxd-stage');
      if (!st || drag || e.pointerType !== 'mouse' || st.contains(e.relatedTarget)) return;
      deck.held = false; lift(0);
    });
    body.addEventListener('keydown', function (e) {
      var step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
      if (step) { e.preventDefault(); moveDeck(step); startDeck(); }
    });
    var width = window.innerWidth;
    window.addEventListener('resize', function () {
      if (window.innerWidth === width) return;   /* phone toolbars change only the height */
      width = window.innerWidth; clearPeel(); endFlip(true);
    });
  }


  /* Close the modal and jump when a link inside it asks to */
  document.addEventListener('click', function (e) {
    var go = e.target.closest && e.target.closest('[data-dx-go]');
    if (go) { var sec = go.getAttribute('data-dx-go'); close(true); if (typeof window.showSection === 'function') window.showSection(sec); return; }
    var t = e.target.closest && e.target.closest('[data-dx-open]');
    if (!t) return;
    var which = t.getAttribute('data-dx-open');
    if (which === 'calendar') openCalendar();
  });

  /* ───────────── start ───────────── */

  function init() {
    paintHero();
    mountClock();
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
