/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Admin dashboard behaviour
 *
 * @version 1.0.0
 * @description
 *   - Fills the greeting, the date control (with today's event) and "Coming up"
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
    var txt = $('dx-date-full');
    if (txt) txt.textContent = now.getDate() + ' ' + MONTHS[now.getMonth()] + ' ' + now.getFullYear();
    paintEvent();
  }

  /* On a day with an event, the date control takes turns: event, date, event... */
  var EVENT_SWAP_MS = 3 * 60 * 1000;
  var ev = { key: '', since: 0 };
  function paintEvent() {
    var today = iso(new Date()), en = entryFor(today);
    if (en && en.type === 'school_day') en = null;
    var key = en ? today + '|' + en.type + '|' + (en.description || '') : '';
    if (key !== ev.key) { ev.key = key; ev.since = Date.now(); }
    var show = !!en && Math.floor((Date.now() - ev.since) / EVENT_SWAP_MS) % 2 === 0;
    var name = en ? en.description || TYPE_LABEL[en.type] || 'Event' : '';
    var kind = en ? TYPE_LABEL[en.type] || 'Event' : '';
    document.querySelectorAll('[data-dx-event-name]').forEach(function (e) { e.textContent = name; });
    document.querySelectorAll('[data-dx-event-type]').forEach(function (e) { e.textContent = kind + ' today'; });
    document.querySelectorAll('.dx-datectl').forEach(function (b) {
      /* is-flip turns the animation on only when the side really changes, never on a repaint */
      if (b.classList.contains('is-event') !== show) b.classList.add('is-flip');
      b.classList.toggle('is-event', show);
      var d = new Date();
      b.setAttribute('aria-label', DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + (en ? ', ' + kind + ' today: ' + name : '') + '. Open the school calendar');
    });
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
    paintEvent();
    return out;
  }

  function entryFor(dateIso) {
    for (var i = 0; i < cal.entries.length; i++) if (cal.entries[i].date === dateIso) return cal.entries[i];
    return null;
  }

  /* ───────────── loading skeletons ─────────────
     Each one uses the same elements and classes as the finished page, with placeholder words
     made invisible, so nothing moves or changes size when the data arrives. */
  var NEXT_KEY = 'fahmid_dx_next_count';
  function bone(words) { return '<span class="dx-bone" aria-hidden="true">' + words + '</span>'; }

  function comingUpSkeleton() {
    var n = 3;
    try { var saved = localStorage.getItem(NEXT_KEY); if (saved !== null) n = Math.min(3, Math.max(0, +saved || 0)); } catch (e) {}
    if (!n) return '<li class="dx-next-empty">' + bone('No holidays or breaks are marked ahead.') + '</li>';
    var row = '<li aria-hidden="true"><span class="dx-next-date dx-bone"><b>00</b><small>Mon</small></span>' +
      '<span class="dx-next-text"><strong>' + bone('Public holiday name') + '</strong><span>' + bone('Holiday, in 00 days') + '</span></span></li>';
    return new Array(n + 1).join(row);
  }

  function deckSkeleton() {
    var sw = function (words) { return '<span class="dxs-switch"><i></i>' + words + '</span>'; };
    var line = function (cls) { return '<span class="dxk ' + cls + '"></span>'; };
    return '<div class="dxs is-skel" role="status" aria-label="Loading timetables">' +
      '<div class="dxs-desk" aria-hidden="true"><div class="dxs-slot"></div><div class="dxs-stage"><div class="dxs-sheet">' +
        line('dxk-name') + line('dxk-count') + line('dxk-label') + line('dxk-meta') +
        '<div class="dxs-track"></div>' + line('dxk-when') + line('dxk-next') + line('dxk-stamp') +
      '</div></div></div>' +
      '<div class="dxs-nav" aria-hidden="true"><div class="dxs-bar"></div></div>' +
      '<div class="dxs-options" aria-hidden="true">' + sw('Auto-change') + sw('Paper movement') + '</div>' +
    '</div>';
  }

  function paintComingUp() {
    var ul = $('dx-next'); if (!ul) return;
    var today = iso(new Date());
    var upcoming = cal.entries.filter(function (e) { return e.date >= today && NON_SCHOOL[e.type]; }).slice(0, 3);
    try { localStorage.setItem(NEXT_KEY, String(upcoming.length)); } catch (e) {}
    if (!upcoming.length) {
      ul.innerHTML = '<li class="dx-next-empty">No holidays or breaks are marked ahead this session.</li>';
      return;
    }
    ul.innerHTML = upcoming.map(function (e) {
      var d = new Date(e.date + 'T00:00:00');
      var diff = Math.round((d - new Date(today + 'T00:00:00')) / 86400000);
      var when = diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : 'In ' + diff + ' days';
      var kind = e.description && e.description !== TYPE_LABEL[e.type] ? TYPE_LABEL[e.type] || '' : '';
      return '<li data-type="' + esc(e.type) + '"><span class="dx-next-date"><b>' + d.getDate() + '</b><small>' + MONTHS[d.getMonth()].slice(0, 3) + '</small></span>' +
        '<span class="dx-next-text"><strong>' + esc(e.description || TYPE_LABEL[e.type] || 'Non-school day') + '</strong><span>' + (kind ? esc(kind) + ', ' + when.toLowerCase() : when) + '</span></span></li>';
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
        var b = $('dxc-body'); if (b) renderLessons(new Date());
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

  var deck = { placed: false, items: [], index: 0, paper: null, auto: true, elapsed: 0, timer: 0, html: '', over: false, tilt: false };

  /* The clock and the lessons in session sit on the dashboard and only run while on screen. */
  var live = false;
  function mountClock() {
    var host = $('dx-live'); if (!host) return;
    host.innerHTML =
      '<section class="dxl-clock" aria-label="Current time">' +
        '<div class="dxc-face-wrap">' + faceSvg() + '</div>' +
        '<div class="dxc-digital"><b id="dxc-digital" role="timer"></b>' +
          '<button type="button" class="dxc-datebtn dx-datectl" data-dx-open="calendar" aria-haspopup="dialog">' +
            '<span class="dx-swap"><span class="dx-face is-date"><span id="dxc-date"></span></span>' +
            '<span class="dx-face is-ev"><b data-dx-event-name></b><span data-dx-event-type></span></span></span>' +
            '<i class="ph ph-calendar-dots" aria-hidden="true"></i></button>' +
          '<small id="dxc-sub"></small></div>' +
      '</section>' +
      '<section class="dxc-session" aria-labelledby="dxc-h">' +
        '<header class="dxc-session-head"><h2 id="dxc-h">In session now</h2><button type="button" class="dx-link" data-dx-go="timetable">Edit timetable</button><p id="dxc-count">' + bone('0 of 0 classes in lessons') + '</p></header>' +
        '<div id="dxc-body">' + deckSkeleton() + '</div>' +
      '</section>';
    deck.auto = !reduced();
    paintEvent();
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
    runSlip(true);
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
    runSlip(false);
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
      return;   /* the skeleton put there by mountClock stays until the data arrives */
    }
    if (clk.state !== 'ready') {
      dropSlip();
      if (count) count.textContent = '';
      if (body) body.innerHTML = deckMessage(clk.state === 'denied'
        ? 'Firestore has not been told about the timetable yet.<br><button type="button" class="dx-link" data-dx-go="timetable">Open Timetable for the two rules to add</button>'
        : 'Timetables could not be loaded. Check your connection and reload the page.');
      return;
    }
    if (!clk.classes.length) { if (body) { dropSlip(); body.innerHTML = deckMessage('No classes yet.'); } if (count) count.textContent = ''; return; }

    var todayIdx = (n.getDay() + 6) % 7, nowMin = n.getHours() * 60 + n.getMinutes();
    var en = entryFor(iso(n));
    var closedToday = en && NON_SCHOOL[en.type];
    var live = 0, anySet = 0, weekendNoLessons = true;

    var items = clk.classes.map(function (c) {
      var it = { id: c.id, name: c.name, kind: 'none', label: 'No timetable', meta: 'None saved for this class', next: '', nextAt: '', left: '', pct: null };
      var r = TT.resolveFromAll(clk.all, c.id);
      if (!r) return it;
      anySet++;
      if (todayIdx >= 5 && TT.hasWeekendLessons(r.periods)) weekendNoLessons = false;
      var examDay = !!en && en.type === 'exam_period' && !r.exam;
      var st = closedToday || examDay ? { cur: null, next: null } : TT.computeNowNext(r.periods, todayIdx, nowMin);
      if (st.next) { it.next = TT.prettyLabel(st.next.label); it.nextAt = hhmm(st.next.start); }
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

  /* ───────────── one class at a time, on a real sheet of paper (js/paper.js) ───────────── */

  var DWELL_MS = 10000;     /* how long a class stays before the next sheet, if nobody is touching it */
  var RULE = 28;            /* line spacing of the exercise-book sheet; matches the CSS */

  function reduced() { return !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches); }

  function slipHtml(it, i, total) {
    var running = it.kind === 'live' || it.kind === 'break';
    var stamp = running ? [it.kind === 'live' ? 'In lesson' : 'On break', it.left] : null;
    /* .dxs-t text is set on the ruled lines by typeset(); a state message is centred and ignores them */
    return '<h3 class="dxs-t dxs-name" data-text="' + esc(it.name) + '"></h3>' +
      '<p class="dxs-t dxs-count">' + (i + 1) + ' of ' + total + '</p>' +
      (running
        ? '<p class="dxs-t dxs-label" data-text="' + esc(it.label) + '"></p>' +
          '<p class="dxs-t dxs-meta" data-text="' + esc(it.meta) + '"></p>' +
          '<div class="dxs-track"><div class="dxs-fill" style="width:' + it.pct + '%"></div></div>'
        : '<div class="dxs-state' + (it.next ? ' has-next' : '') + '">' +
            '<p class="dxs-state-title" data-text="' + esc(it.label) + '"></p>' +
            '<p class="dxs-state-note" data-text="' + esc(it.meta) + '"></p></div>') +
      (it.next
        ? '<p class="dxs-t dxs-when" data-text="' + esc('Next at ' + it.nextAt) + '"></p>' +
          '<p class="dxs-t dxs-next" data-text="' + esc(it.next) + '"></p>'
        : '') +
      (stamp ? '<div class="dxs-stamp"><strong>' + stamp[0] + '</strong><span>' + stamp[1] + '</span></div>' : '');
  }

  /* ───── typesetting ─────
     The paper is drawn from the positions of real characters, so CSS "…" and line clamps do
     not reach it. Lines are therefore measured, broken and shortened here. */

  /* Breaks text into at most maxLines lines no wider than width. cut = something did not fit. */
  function breakLines(el, text, width, maxLines) {
    var probe = document.createElement('span');
    probe.className = 'dxs-probe';
    el.appendChild(probe);
    var fits = function (t) { probe.textContent = t; return probe.offsetWidth <= width; };
    /* a line may end at a space, or just after "/" or "-" */
    var parts = String(text).trim().match(/[^\s\/-]*[\/-]+|[^\s\/-]+|\s+/g) || [];
    var lines = [], line = '', cut = false, split = false;
    parts.forEach(function (part) {
      if (/^\s+$/.test(part)) { if (line) line += ' '; return; }
      if (fits(line + part)) { line += part; return; }
      if (line) { lines.push(line.trim()); line = ''; }
      /* one word wider than the line: hyphenate it */
      var chars = Array.from(part);
      while (chars.length > 1 && !fits(chars.join(''))) {
        var n = chars.length - 1;
        while (n > 1 && !fits(chars.slice(0, n).join('') + '-')) n--;
        lines.push(chars.slice(0, n).join('') + '-');
        chars = chars.slice(n); split = true;
      }
      line = chars.join('');
    });
    if (line) lines.push(line.trim());
    if (lines.length > maxLines) {
      cut = true;
      lines.length = maxLines;
      var last = Array.from(lines[maxLines - 1].replace(/-$/, ''));
      while (last.length && !fits(last.join('').trim() + '…')) last.pop();
      lines[maxLines - 1] = last.join('').trim() + '…';
    }
    probe.remove();
    return { lines: lines, cut: cut, split: split };
  }

  /* Uses the first (largest) style in which the whole text fits without splitting a word */
  function fitText(el, text, width, styles) {
    var out, style;
    for (var i = 0; i < styles.length; i++) {
      style = styles[i];
      el.style.fontSize = style.size + 'px';
      out = breakLines(el, text, width, style.max);
      if (!out.cut && !out.split) break;
    }
    if (out.cut) el.title = text; else el.removeAttribute('title');
    return { lines: out.lines, style: style };
  }

  /* Puts each line's baseline on the ruled line at the matching y */
  function setLines(el, lines, ys) {
    el.textContent = '';
    lines.forEach(function (words, i) {
      var row = document.createElement('span'), mark = document.createElement('i');
      row.className = 'dxs-row';
      row.textContent = words;
      mark.className = 'dxs-mark';
      row.appendChild(mark);
      el.appendChild(row);
      var baseline = mark.offsetTop;
      mark.remove();
      row.style.top = (ys[i] - 1 - baseline) + 'px';   /* the rule covers y-1 to y */
    });
  }

  function typeset() {
    var sheet = $('dxs-sheet');
    if (!sheet || !sheet.offsetWidth) return false;     /* hidden: the resize observer calls again */
    var q = function (s) { return sheet.querySelector(s); };
    var text = function (el) { return el.getAttribute('data-text'); };
    var pad = getComputedStyle(sheet), left = parseFloat(pad.paddingLeft), right = parseFloat(pad.paddingRight);
    var width = sheet.offsetWidth - left - right - 2;
    var rule = function (n) { return n * RULE; };

    var count = q('.dxs-count'), name = q('.dxs-name');
    setLines(count, [count.textContent], [rule(2)]);
    var fit = fitText(name, text(name), width - count.firstChild.offsetWidth - 12,
      [{ size: 20, max: 1 }, { size: 17, max: 1 }, { size: 17, max: 2 }]);
    setLines(name, fit.lines, fit.lines.length > 1 ? [rule(1), rule(2)] : [rule(2)]);

    var label = q('.dxs-label');
    if (label) {
      /* rules 3 to 6 belong to the subject; after a two-line class name rule 3 stays blank.
         Big writing takes two rules a line. */
      var tall = name.childNodes.length > 1, most = tall ? 3 : 4;
      fit = fitText(label, text(label), width,
        [{ size: 34, max: 2, big: true }, { size: 26, max: most }, { size: 22, max: most }, { size: 19, max: most }]);
      if (tall && fit.style.big && fit.lines.length > 1) fit = fitText(label, text(label), width, [{ size: 26, max: 3 }, { size: 22, max: 3 }, { size: 19, max: 3 }]);
      var n = fit.lines.length, first = [0, 5, 4, 4, 3][n];
      setLines(label, fit.lines, fit.lines.map(function (_, i) {
        return rule(fit.style.big ? (n === 1 ? 5 : 4 + i * 2) : first + i);
      }));
      var meta = q('.dxs-meta');
      setLines(meta, fitText(meta, text(meta), width, [{ size: 16, max: 1 }, { size: 14, max: 1 }]).lines, [rule(7)]);
    } else {
      var title = q('.dxs-state-title'), note = q('.dxs-state-note');
      [[title, [{ size: 34, max: 1 }, { size: 28, max: 1 }, { size: 24, max: 2 }]],
       [note, [{ size: 16, max: 3 }, { size: 14, max: 3 }]]].forEach(function (pair) {
        var el = pair[0], out = fitText(el, text(el), width, pair[1]);
        el.textContent = '';
        out.lines.forEach(function (words) {
          var row = document.createElement('span'); row.textContent = words; el.appendChild(row);
        });
      });
    }

    var next = q('.dxs-next'), stamp = q('.dxs-stamp');
    if (next) {
      var room = width - (stamp ? stamp.offsetWidth + 14 : 0);
      var when = q('.dxs-when');
      setLines(when, fitText(when, text(when), room, [{ size: 13, max: 1 }, { size: 12, max: 1 }]).lines, [rule(9)]);
      setLines(next, fitText(next, text(next), room, [{ size: 15, max: 2 }, { size: 13, max: 2 }]).lines, [rule(10), rule(11)]);
    }
    return true;
  }

  /* after a change of width or font */
  function retype() { if (typeset() && deck.paper && live) deck.paper.repaint(); }

  /* the blue feint lines and red margin of a school exercise book, printed on the paper itself */
  function ruled(g, w, h) {
    g.lineWidth = 1;
    g.strokeStyle = '#cfdbea';
    for (var y = RULE; y < h; y += RULE) { g.beginPath(); g.moveTo(0, y - .5); g.lineTo(w, y - .5); g.stroke(); }
    g.strokeStyle = '#e2a3a3';
    g.beginPath(); g.moveTo(38.5, 0); g.lineTo(38.5, h); g.stroke();
  }

  function buildSlip(body) {
    body.innerHTML =
      '<div class="dxs">' +
        '<div class="dxs-desk">' +
          '<div class="dxs-slot" aria-hidden="true"></div>' +
          '<div class="dxs-stage"><article class="dxs-sheet" id="dxs-sheet" aria-live="off"></article></div>' +
        '</div>' +
        '<div class="dxs-nav">' +
          '<div class="dxs-bar">' +
            '<button type="button" class="dxs-arrow" data-slip="-1" aria-label="Previous class">' + ICON_PREV + '</button>' +
            '<button type="button" class="dxs-jump" aria-haspopup="dialog" aria-expanded="false" aria-controls="dxs-picker"><i class="ph ph-squares-four" aria-hidden="true"></i>Jump to class</button>' +
            '<button type="button" class="dxs-arrow" data-slip="1" aria-label="Next class">' + ICON_NEXT + '</button>' +
          '</div>' +
          '<div class="dxs-picker" id="dxs-picker" role="dialog" aria-label="Jump to class" hidden></div>' +
        '</div>' +
        '<div class="dxs-options">' +
          '<button type="button" class="dxs-switch" role="switch" data-opt="auto"><i aria-hidden="true"></i>Auto-change</button>' +
          '<button type="button" class="dxs-switch" role="switch" data-opt="move"><i aria-hidden="true"></i>Paper movement</button>' +
          '<button type="button" class="dx-link" data-opt="tilt" hidden>Turn on tilt</button>' +
        '</div>' +
      '</div>';

    var root = body.querySelector('.dxs'), stage = root.querySelector('.dxs-stage');
    var picker = root.querySelector('.dxs-picker'), jump = root.querySelector('.dxs-jump');

    if (window.ResizeObserver) {
      var wide = 0;
      new ResizeObserver(function (es) {
        var w = Math.round(es[0].contentRect.width);
        if (w && w !== wide) { wide = w; retype(); }
      }).observe(root.querySelector('.dxs-sheet'));
    }
    root.querySelectorAll('[data-slip]').forEach(function (b) {
      b.addEventListener('click', function () { var d = +b.getAttribute('data-slip'); showClass(deck.index + d, d); });
    });
    jump.addEventListener('click', function () { pickerOpen() ? closePicker() : openPicker(); });
    picker.addEventListener('click', function (e) {
      var b = e.target.closest('[data-go]'); if (!b) return;
      var to = +b.getAttribute('data-go');
      var dir = to > deck.index ? 1 : -1;
      showClass(to, dir);   /* first, so the highlight glides across as the list folds away */
      closePicker(true);
    });
    root.querySelector('.dxs-nav').addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && pickerOpen()) { e.stopPropagation(); closePicker(true); }
    });
    root.querySelector('[data-opt="auto"]').addEventListener('click', function () { deck.auto = !deck.auto; deck.elapsed = 0; paintOptions(); });
    root.querySelector('[data-opt="move"]').addEventListener('click', function () { if (deck.paper) deck.paper.move(!deck.paper.on()); paintOptions(); });
    root.querySelector('[data-opt="tilt"]').addEventListener('click', function () {
      var b = this;
      deck.paper.askMotion().then(function (ok) { deck.tilt = ok; if (ok) paintOptions(); else b.textContent = 'Tilt is blocked'; });
    });
    stage.parentNode.addEventListener('pointerenter', function (e) { if (e.pointerType === 'mouse') deck.over = true; });
    stage.parentNode.addEventListener('pointerleave', function () { deck.over = false; });
  }

  function paintOptions() {
    var root = document.querySelector('.dxs'); if (!root) return;
    var p = deck.paper, moving = !!p && p.on();
    root.querySelector('[data-opt="auto"]').setAttribute('aria-checked', deck.auto);
    var move = root.querySelector('[data-opt="move"]');
    move.hidden = !p || !p.available();
    move.setAttribute('aria-checked', moving);
    root.querySelector('[data-opt="tilt"]').hidden = !(moving && p.needsMotionPermission() && !deck.tilt);
  }
  window.addEventListener('paper-motion', paintOptions);

  var pickerAnim = null;
  function pickerOpen() { var j = document.querySelector('.dxs-jump'); return !!j && j.getAttribute('aria-expanded') === 'true'; }

  /* The list starts as a patch exactly the size of the words "Jump to class", lying on them,
     then lifts and opens out to full size. Closing is the same journey backwards. */
  function glide(picker, jump, opening) {
    var from = null, inside = Array.prototype.slice.call(picker.children), seen = null;
    if (pickerAnim) {   /* turned round half-way: carry on from what is on screen */
      var cs = getComputedStyle(picker);
      from = { transform: cs.transform, opacity: cs.opacity };
      if (inside[0]) seen = getComputedStyle(inside[0]).opacity;
      pickerAnim.cancel(); pickerAnim = null;
    }
    inside.forEach(function (el) { el.getAnimations && el.getAnimations().forEach(function (x) { if (x.id === 'dxs-ink') x.cancel(); }); });
    if (reduced() || !picker.animate) return null;

    var words = document.createRange(); words.selectNodeContents(jump);
    var w = words.getBoundingClientRect(), box = jump.getBoundingClientRect();
    /* offset* ignores transforms, so these are right even in the middle of a move */
    var dx = jump.offsetLeft + (w.left - box.left) + w.width / 2 - (picker.offsetLeft + picker.offsetWidth / 2);
    var dy = jump.offsetTop + (w.top - box.top) + w.height / 2 - (picker.offsetTop + picker.offsetHeight / 2);
    var shut = { transform: 'translate(' + dx + 'px, ' + dy + 'px) scale(' + (w.width / picker.offsetWidth) + ', ' + (w.height / picker.offsetHeight) + ')', opacity: 0 };
    var open = { transform: 'translate(0px, 0px) scale(1, 1)', opacity: 1 };
    var time = { duration: opening ? 400 : 300, easing: opening ? 'cubic-bezier(.3,.7,.2,1)' : 'cubic-bezier(.45,0,.25,1)', fill: 'both' };

    /* the names stay out of sight while the patch is still small, so they are never seen squashed */
    inside.forEach(function (el) {
      var ink = el.animate(opening
        ? [{ opacity: seen === null ? 0 : seen }, { opacity: seen === null ? 0 : seen, offset: .2 }, { opacity: 1, offset: .75 }, { opacity: 1 }]
        : [{ opacity: seen === null ? 1 : seen }, { opacity: 0, offset: .6 }, { opacity: 0 }], time);
      ink.id = 'dxs-ink';
      if (opening) ink.onfinish = function () { ink.cancel(); };
    });
    pickerAnim = picker.animate(opening
      ? [from || shut, { opacity: 1, offset: .12 }, open]
      : [from || open, { opacity: 1, offset: .8 }, shut], time);
    return pickerAnim;
  }

  /* The dark highlight is a second copy of the list, in white writing, cut down to one cell.
     Moving the cut glides the highlight, and the names stay readable all the way across. */
  function markCurrent(instant) {
    var picker = $('dxs-picker'); if (!picker || picker.hidden) return;
    var lit = picker.querySelector('.dxs-lit'), buttons = picker.querySelectorAll('[data-go]');
    var cur = buttons[deck.index]; if (!lit || !cur) return;
    buttons.forEach(function (b, i) {
      if (i === deck.index) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
      var s = lit.children[i];
      s.style.left = b.offsetLeft + 'px'; s.style.top = b.offsetTop + 'px';
      s.style.width = b.offsetWidth + 'px'; s.style.height = b.offsetHeight + 'px';
    });
    var last = buttons[buttons.length - 1];
    var w = picker.clientWidth, h = last.offsetTop + last.offsetHeight + 6;
    lit.style.width = w + 'px'; lit.style.height = h + 'px';
    if (instant) lit.style.transition = 'none';
    lit.style.clipPath = 'inset(' + cur.offsetTop + 'px ' + (w - cur.offsetLeft - cur.offsetWidth) + 'px ' +
      (h - cur.offsetTop - cur.offsetHeight) + 'px ' + cur.offsetLeft + 'px round 8px)';
    if (instant) { void lit.offsetWidth; lit.style.transition = ''; }
    /* bring the class into view by scrolling the list only, so the page stays put */
    var top = cur.offsetTop, bottom = top + cur.offsetHeight;
    if (instant) picker.scrollTop = Math.max(0, top - (picker.clientHeight - cur.offsetHeight) / 2);
    else if (top < picker.scrollTop + 6 || bottom > picker.scrollTop + picker.clientHeight - 6) {
      picker.scrollTo({ top: Math.max(0, top - (picker.clientHeight - cur.offsetHeight) / 2), behavior: reduced() ? 'auto' : 'smooth' });
    }
  }
  window.addEventListener('resize', function () { if (pickerOpen()) markCurrent(true); });

  function openPicker() {
    var picker = $('dxs-picker'), jump = document.querySelector('.dxs-jump');
    var tone = function (it) { return it.kind === 'live' ? '--s-deep:' + TT.subjectTone(it.label).deep : ''; };
    picker.innerHTML = deck.items.map(function (it, i) {
      return '<button type="button" data-go="' + i + '" class="is-' + it.kind + '" style="' + tone(it) + '">' + esc(it.name) + '</button>';
    }).join('') + '<div class="dxs-lit" aria-hidden="true">' + deck.items.map(function (it) {
      return '<span class="is-' + it.kind + '">' + esc(it.name) + '</span>';
    }).join('') + '</div>';
    picker.hidden = false;
    picker.inert = false;
    jump.setAttribute('aria-expanded', 'true');
    markCurrent(true);
    var cur = picker.querySelector('[aria-current]');
    if (cur) cur.focus({ preventScroll: true });
    /* offsetTop, not the on-screen box, which may still be shrunk by a closing move */
    if (picker.offsetParent.getBoundingClientRect().top + picker.offsetTop < 72) picker.scrollIntoView({ block: 'nearest' });
    var a = glide(picker, jump, true);
    if (a) a.onfinish = function () { a.cancel(); pickerAnim = null; };
  }
  function closePicker(refocus) {
    var picker = $('dxs-picker'), jump = document.querySelector('.dxs-jump');
    if (!picker || !pickerOpen()) return;
    deck.elapsed = 0;
    jump.setAttribute('aria-expanded', 'false');
    if (refocus) jump.focus({ preventScroll: true });
    picker.inert = true;   /* nothing in it can be pressed while it folds away */
    var done = function () {
      picker.hidden = true;
      if (pickerAnim) { pickerAnim.cancel(); pickerAnim = null; }
    };
    var a = glide(picker, jump, false);
    if (a) a.onfinish = done; else done();
  }
  document.addEventListener('pointerdown', function (e) { if (!e.target.closest || !e.target.closest('.dxs-nav')) closePicker(); });

  function printSheet() {
    var sheet = $('dxs-sheet'), it = deck.items[deck.index];
    if (!sheet || !it) return false;
    var html = slipHtml(it, deck.index, deck.items.length);
    var style = it.kind === 'live' ? '--s-deep:' + TT.subjectTone(it.label).deep : '';
    if (html + style === deck.html) return false;
    deck.html = html + style;
    sheet.className = 'dxs-sheet is-' + it.kind;
    sheet.setAttribute('style', style + (sheet.style.transform ? ';transform:' + sheet.style.transform : ''));
    sheet.innerHTML = html;
    typeset();
    return true;
  }

  /* take the sheet off and hang the next one */
  function showClass(i, dir) {
    var total = deck.items.length; if (!total) return;
    var to = ((i % total) + total) % total;
    deck.elapsed = 0;
    if (to === deck.index) return;
    var p = deck.paper, old = p && !reduced() ? p.snapshot() : null;
    deck.index = to;
    markCurrent();
    printSheet();
    if (!p) return;
    p.fresh(dir < 0 ? -3.5 : 3.5);
    p.repaint();
    if (old) {
      var desk = document.querySelector('.dxs-stage');
      desk.querySelectorAll('.dxs-leaving').forEach(function (x) { x.remove(); });
      old.className = 'dxs-leaving' + (dir < 0 ? ' is-back' : '');
      desk.appendChild(old);
      old.addEventListener('animationend', function () { old.remove(); });
    }
  }

  function runSlip(on) {
    clearInterval(deck.timer);
    if (deck.paper) {
      deck.paper.sleep(!on);
      if (on) deck.paper.repaint();   /* also builds the paper if it was hidden until now */
    }
    if (!on) return;
    deck.timer = setInterval(function () {
      var p = deck.paper;
      if (!deck.auto || deck.over || document.hidden || openModal || pickerOpen() || (p && p.held()) || document.querySelector('dialog[open]')) return;
      deck.elapsed += 500;
      if (deck.elapsed >= DWELL_MS) showClass(deck.index + 1, 1);
    }, 500);
  }

  function dropSlip() {
    if (deck.paper) deck.paper.sleep(true);
    deck.paper = null; deck.items = []; deck.html = '';
  }

  function paintDeck(body, items) {
    if (!body) return;
    var keepId = deck.items[deck.index] && deck.items[deck.index].id;
    deck.items = items;
    var fresh = !body.querySelector('.dxs:not(.is-skel)');
    if (fresh) { buildSlip(body); deck.html = ''; deck.paper = null; }
    var at = items.findIndex(function (x) { return x.id === keepId; });
    if (!deck.placed) {   /* open on the first class that has something running */
      deck.placed = true;
      at = items.findIndex(function (x) { return x.kind === 'live'; });
    }
    deck.index = Math.max(0, at);
    var changed = printSheet();
    if (!deck.paper && window.FahmidPaper) {
      var sheet = $('dxs-sheet');
      deck.paper = window.FahmidPaper(sheet.parentNode, sheet, { tear: false, fit: false, shadow: false, fills: true, underlay: ruled, bounds: body.closest('.dxc-session') });
      runSlip(live);
    } else if (changed && deck.paper && live) deck.paper.repaint();
    paintOptions();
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
    var next = $('dx-next'); if (next) next.innerHTML = comingUpSkeleton();
    mountClock();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitDigits);
    if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', retype);
    setInterval(function () { if (!document.hidden) paintHero(); }, 5000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) paintHero(); });
    whenReady(function () {
      loadCalendar(false).then(paintComingUp).catch(function (err) {
        console.warn('[dashboard] calendar preview skipped', err && err.message);
        var ul = $('dx-next'); if (ul) ul.innerHTML = '<li class="dx-next-empty">Dates could not be loaded. Check your connection.</li>';
      });
      loadTimetables(false).then(function () { renderLessons(new Date()); }).catch(function () {});
      /* keep the tile status fresh without opening the clock */
      setInterval(function () { if (!document.hidden && !openModal && clk.state === 'ready') renderLessons(new Date()); }, 60000);
    });
    icons();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
