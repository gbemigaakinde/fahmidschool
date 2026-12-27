/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Timetable core (shared by the admin, teacher and pupil portals)
 *
 * @version 2.0.0
 * @description Ported from the Vertex weekly timetable. Same data shape, same
 *              Now / Next logic, same grid. Changes for Fahmid:
 *                - timetables belong to a CLASS (by class id) or to a GROUP OF
 *                  CLASSES (for example "Nursery" or "Primary"), not to a student
 *                - a class timetable beats a group timetable, so a group sets the
 *                  baseline and one class can still have its own
 *
 * FIRESTORE
 *   weeklyTimetable/{classId}
 *     { targetScope:'class', targetLabel, classId, className, timetables:{ permanent | "2026-W51": {periods, note} } }
 *   weeklyTimetable_custom/group_{slug}
 *     { targetScope:'group', targetLabel, groupName, classIds:[...], classNames:[...], timetables:{...} }
 *
 * PERIOD ROW   { time:"08:00 – 08:40", monday:"English", ... sunday:"" }   (24-hour times)
 *              A whole row of BREAK or LUNCH is shown as a break row.
 */
(function (global) {
  'use strict';

  var COL_CLASS = 'weeklyTimetable';
  var COL_GROUP = 'weeklyTimetable_custom';

  var DAY_KEYS  = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
  var DAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  var DAY_LONG  = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

  /* ───────────── small helpers ───────────── */

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function slug(name) {
    return String(name || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
  }

  function groupDocId(name) { return 'group_' + slug(name); }

  function toLocalISO(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  /* ───────────── weeks ───────────── */

  function isoWeekKey(date) {
    var d = date ? new Date(date) : new Date();
    var thursday = new Date(d);
    thursday.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));
    var yearStart = new Date(thursday.getFullYear(), 0, 4);
    var weekNum = Math.round(((thursday - yearStart) / 86400000 + 1) / 7);
    return thursday.getFullYear() + '-W' + String(weekNum).padStart(2, '0');
  }

  function weekMonday(date) {
    var d = date ? new Date(date) : new Date();
    var dow = d.getDay();
    var diff = dow === 0 ? -6 : 1 - dow;
    var monday = new Date(d);
    monday.setDate(d.getDate() + diff);
    monday.setHours(0, 0, 0, 0);
    return monday;
  }

  function weekRangeLabel(monday) {
    var sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    return monday.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ' – ' +
           sunday.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  var _mondayCache = {};
  function mondayForWeekKey(weekKey) {
    if (_mondayCache[weekKey]) return _mondayCache[weekKey];
    var year = +String(weekKey).split('-W')[0];
    for (var i = -5; i <= 60; i++) {
      var d = new Date(year, 0, 4 + i * 7);
      if (isoWeekKey(d) === weekKey) { _mondayCache[weekKey] = weekMonday(d); return _mondayCache[weekKey]; }
    }
    return weekMonday(new Date());
  }

  /* ───────────── periods ───────────── */

  function blankRow(time, fill) {
    var o = { time: time };
    DAY_KEYS.forEach(function (k) { o[k] = fill || ''; });
    return o;
  }

  /* 24-hour on purpose: "12:45 – 1:30" would read as an overnight period. */
  function defaultPeriods() {
    return [
      blankRow('07:30 – 08:00'),
      blankRow('08:00 – 08:45'),
      blankRow('08:45 – 09:30'),
      blankRow('09:30 – 09:45', 'BREAK'),
      blankRow('09:45 – 10:30'),
      blankRow('10:30 – 11:15'),
      blankRow('11:15 – 12:00'),
      blankRow('12:00 – 12:45', 'LUNCH'),
      blankRow('12:45 – 13:30'),
      blankRow('13:30 – 14:15'),
      blankRow('14:15 – 15:00')
    ];
  }

  /* "08:00 – 08:45" -> {start, end, overnight} in minutes, or null */
  function parseRange(t) {
    if (!t) return null;
    var normalized = String(t).replace(/\s*[–—−\-]\s*/g, '-');
    var m = normalized.match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    var start = +m[1] * 60 + +m[2];
    var end = +m[3] * 60 + +m[4];
    if (+m[1] > 24 || +m[3] > 24 || +m[2] > 59 || +m[4] > 59 || start >= 1440) return null;
    if (end === start) return null;
    if (end < start) end += 1440;
    return { start: start, end: end, overnight: end > 1440 };
  }

  /* A cell is a real lesson only if it holds text that is not a filler dash or "none" */
  function cellHasEvent(val) {
    var v = (val || '').toString().trim();
    if (!v) return false;
    return !/^([\-–—−_.\/\\]+|none|nil|n\/a|na|free|no class|no classes|empty)$/i.test(v);
  }

  /* True when Saturday or Sunday holds a real lesson (BREAK and LUNCH fillers do not count) */
  function hasWeekendLessons(periods) {
    return (periods || []).some(function (p) {
      return ['saturday', 'sunday'].some(function (k) {
        var v = (p[k] || '').trim();
        return cellHasEvent(v) && !breakKind(v);
      });
    });
  }

  /* 'BREAK', 'LUNCH' or '' for the ways people type it: "Break", "Short break", "Lunch time"... */
  function breakKind(val) {
    var v = String(val || '').trim().replace(/[\s\-]+/g, ' ').toLowerCase();
    if (/^lunch( ?break| ?time)?$/.test(v)) return 'LUNCH';
    if (/^((short|long|mid morning) )?break( ?time)?$|^recess$/.test(v)) return 'BREAK';
    return '';
  }

  /* A whole-row break: every weekday says the same, and the weekend agrees or is left empty */
  function isSpecialRow(p) {
    var kind = breakKind(p.monday);
    if (!kind) return '';
    var ok = DAY_KEYS.every(function (k, i) {
      return breakKind(p[k]) === kind || (i >= 5 && !cellHasEvent(p[k]));
    });
    return ok ? kind : '';
  }

  /* "A", "A and B", "A, B, and C" */
  function listText(items) {
    var a = (items || []).filter(Boolean);
    if (a.length < 3) return a.join(' and ');
    return a.slice(0, -1).join(', ') + ', and ' + a[a.length - 1];
  }

  /* Which period is running now and which comes next.
     todayIdx is 0..6, Monday first. A period belongs to the day it STARTS on. */
  function computeNowNext(periods, todayIdx, nowMin) {
    var cur = null, next = null;
    if (todayIdx < 0 || !Array.isArray(periods)) return { cur: cur, next: next };
    var todayKey = DAY_KEYS[todayIdx];
    var prevKey = DAY_KEYS[(todayIdx + 6) % 7];
    periods.forEach(function (p, i) {
      var r = parseRange(p.time || '');
      if (!r) return;
      if (cellHasEvent(p[todayKey])) {
        if (nowMin >= r.start && nowMin < r.end) {
          cur = { idx: i, dayIdx: todayIdx, start: r.start, end: r.end, minsLeft: r.end - nowMin, label: (p[todayKey] || '').trim(), time: p.time };
        } else if (r.start > nowMin && (!next || r.start < next.start)) {
          next = { idx: i, dayIdx: todayIdx, start: r.start, end: r.end, minsUntil: r.start - nowMin, label: (p[todayKey] || '').trim(), time: p.time };
        }
      }
      if (r.overnight && !cur && cellHasEvent(p[prevKey])) {
        var m = nowMin + 1440;
        if (m >= r.start && m < r.end) {
          cur = { idx: i, dayIdx: (todayIdx + 6) % 7, start: r.start, end: r.end, minsLeft: r.end - m, label: (p[prevKey] || '').trim(), time: p.time };
        }
      }
    });
    return { cur: cur, next: next };
  }

  /* "BREAK" -> "Break", "LUNCH" -> "Lunch break", anything else untouched */
  function prettyLabel(label) {
    var up = String(label || '').trim().toUpperCase();
    if (up === 'LUNCH') return 'Lunch break';
    if (up === 'BREAK') return 'Break';
    return String(label || '').trim();
  }

  /* ───────────── 12 / 24 hour ───────────── */

  function getClockPref() {
    try { return localStorage.getItem('fahmid_clock_pref') === '24' ? '24' : '12'; } catch (e) { return '12'; }
  }
  function setClockPref(p) { try { localStorage.setItem('fahmid_clock_pref', p); } catch (e) {} }

  function fmt24to12(hhmm) {
    var m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return hhmm;
    var h = parseInt(m[1], 10) % 24;
    var period = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return h + ':' + m[2] + ' ' + period;
  }

  function convertTimeStr(raw, pref) {
    if (!raw) return raw;
    if ((pref || getClockPref()) === '24') return raw;
    var parts = String(raw).replace(/[–—−]/g, '-').split('-');
    if (parts.length !== 2) return raw;
    var a = parts[0].trim(), b = parts[1].trim();
    if (!a || !b) return raw;
    return fmt24to12(a) + ' – ' + fmt24to12(b);
  }

  /* ───────────── subject colours ─────────────
     One flat colour per subject family, the same on every screen and on paper.
     tint = soft fill, ink = text on the tint, deep = solid fill that carries white text. */
  var TONES = {
    blue:  { tint: '#dce9fa', ink: '#153e75', deep: '#1d4e8f' },
    clay:  { tint: '#fae1d5', ink: '#7c2d12', deep: '#a2431f' },
    teal:  { tint: '#d3eeec', ink: '#0f4c52', deep: '#146670' },
    green: { tint: '#dcf0dc', ink: '#1c5224', deep: '#2b6e35' },
    olive: { tint: '#ebeecb', ink: '#46500f', deep: '#5c6916' },
    plum:  { tint: '#eee0f2', ink: '#5b2166', deep: '#74317f' },
    ochre: { tint: '#fbebc2', ink: '#664000', deep: '#855400' },
    rose:  { tint: '#f9dee7', ink: '#831843', deep: '#9d2a55' },
    brick: { tint: '#f8dcdc', ink: '#7f1d1d', deep: '#9b2c2c' },
    slate: { tint: '#e0e6f0', ink: '#283550', deep: '#3c4a68' },
    sky:   { tint: '#d8eff9', ink: '#0b4a6b', deep: '#0f6290' },
    sand:  { tint: '#f1e7d6', ink: '#5c3d1e', deep: '#77512b' }
  };
  var SUBJECT_TONES = [           // first match wins
    [/assembly|devotion|registration/, 'sand'],
    [/physical|sport|\bgames?\b|\bp\.?h?\.?e\b/, 'green'],
    [/math|numer|quantitative|arithmetic|number work/, 'blue'],
    [/verbal|reasoning/, 'rose'],
    [/qur|tahfee?z|tahfi|islam|arabic|hadith|tajwe?i|tauhee?d|fiqh|sirah|relig|bible|christian|moral|\b[ci]\.?r\.?[ks]\b|[\u0600-\u06ff]/, 'olive'],
    [/english|phonic|literacy|grammar|spelling|writing|\breading|composition|comprehension|literat|diction|dictation|vocabulary|rhyme/, 'clay'],
    [/comput|\bict\b|coding|digital|techn/, 'slate'],
    [/social|civic|histor|geograph|citizen|security|national/, 'ochre'],
    [/yor[uù]b|hausa|igbo|french|language/, 'brick'],
    [/science|nature|agric|health|biology/, 'teal'],
    [/\barts?\b|craft|music|creative|drawing|colou?ring/, 'plum'],
    [/vocation|home ec|handwork|practical/, 'sky']
  ];

  function hslHex(h, s, l) {
    var a = s * Math.min(l, 1 - l);
    var f = function (n) {
      var k = (n + h / 30) % 12;
      return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0');
    };
    return '#' + f(0) + f(8) + f(4);
  }

  /* Any subject not listed above still gets its own steady colour, worked out from its name */
  function subjectTone(label) {
    var v = String(label || '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
    for (var i = 0; i < SUBJECT_TONES.length; i++) if (SUBJECT_TONES[i][0].test(v)) return TONES[SUBJECT_TONES[i][1]];
    var h = 2166136261;
    for (var j = 0; j < v.length; j++) h = Math.imul(h ^ v.charCodeAt(j), 16777619) >>> 0;
    var hue = h % 360;
    return { tint: hslHex(hue, .52, .9), ink: hslHex(hue, .62, .2), deep: hslHex(hue, .55, .28) };
  }
  function toneStyle(label) {
    if (!cellHasEvent(label) || breakKind(label)) return '';
    var t = subjectTone(label);
    return ' style="--s-tint:' + t.tint + ';--s-ink:' + t.ink + ';--s-deep:' + t.deep + '"';
  }

  /* ───────────── choosing the timetable to show ───────────── */

  /* From one Firestore document, the week's timetable or the permanent one */
  function pickTimetable(docData, weekKey) {
    if (!docData) return null;
    var all = docData.timetables || {};
    var tt = all[weekKey];
    var permanent = false;
    if (!tt || !Array.isArray(tt.periods) || tt.periods.length === 0) { tt = all.permanent; permanent = true; }
    if (!tt || !Array.isArray(tt.periods) || tt.periods.length === 0) return null;
    return { periods: tt.periods, note: tt.note || '', isUsingPermanent: permanent };
  }

  /* Everything the admin side needs in one go (used by the editor and the clock). */
  async function loadAll(db) {
    var out = { classDocs: {}, groupDocs: [] };
    var results = await Promise.all([
      db.collection(COL_CLASS).get(),
      db.collection(COL_GROUP).get()
    ]);
    results[0].forEach(function (d) { out.classDocs[d.id] = d.data() || {}; });
    results[1].forEach(function (d) {
      var data = d.data() || {};
      if (data.targetScope === 'group' || String(d.id).indexOf('group_') === 0) out.groupDocs.push(Object.assign({ _id: d.id }, data));
    });
    return out;
  }

  /* all = result of loadAll. Class first, then the group the class belongs to. */
  function resolveFromAll(all, classId, weekKey) {
    weekKey = weekKey || isoWeekKey();
    var own = pickTimetable(all.classDocs[classId], weekKey);
    if (own) return Object.assign(own, { source: 'class', label: '' });
    for (var i = 0; i < all.groupDocs.length; i++) {
      var g = all.groupDocs[i];
      if (Array.isArray(g.classIds) && g.classIds.indexOf(classId) >= 0) {
        var hit = pickTimetable(g, weekKey);
        if (hit) return Object.assign(hit, { source: 'group', label: g.targetLabel || g.groupName || 'Group' });
      }
    }
    return null;
  }

  /* One class only (pupil and teacher portals). Quietly returns {error} when rules block the read. */
  var _cache = {};
  async function loadForClass(db, classId, force) {
    if (!classId) return { tt: null };
    var weekKey = isoWeekKey();
    var hit = _cache[classId];
    if (!force && hit && hit.weekKey === weekKey && Date.now() - hit.at < 5 * 60 * 1000) return hit.value;
    var value;
    try {
      var all = { classDocs: {}, groupDocs: [] };
      var snap = await db.collection(COL_CLASS).doc(classId).get();
      if (snap && snap.exists) all.classDocs[classId] = snap.data() || {};
      var gs = await db.collection(COL_GROUP).where('classIds', 'array-contains', classId).get();
      gs.forEach(function (d) { all.groupDocs.push(Object.assign({ _id: d.id }, d.data() || {})); });
      value = { tt: resolveFromAll(all, classId, weekKey) };
      try { localStorage.setItem('fahmid_tt_' + classId, JSON.stringify({ weekKey: weekKey, value: value })); } catch (e) {}
    } catch (err) {
      var denied = err && (err.code === 'permission-denied' || /permission/i.test(err.message || ''));
      var saved = null;
      try { saved = JSON.parse(localStorage.getItem('fahmid_tt_' + classId) || 'null'); } catch (e) {}
      if (saved && saved.value && saved.value.tt && (saved.value.tt.isUsingPermanent || saved.weekKey === weekKey)) {
        value = { tt: Object.assign({}, saved.value.tt, { isOfflineSnapshot: true }) };
      } else {
        value = { tt: null, error: denied ? 'denied' : 'failed' };
      }
    }
    _cache[classId] = { weekKey: weekKey, at: Date.now(), value: value };
    return value;
  }

  /* ───────────── the read-only timetable (teacher and pupil portals) ─────────────
     Two layouts from one render, chosen by the width of the card (CSS container query):
       narrow  a day picker and a one-day agenda, with the week grid one tap away
       wide    the full week grid
     ui = {view:'day'|'week', day:0..6|null} is kept by the caller so redraws do not reset it. */

  function minsToHHMM(m) {
    m = m % 1440;
    return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  }

  function renderGrid(tt, opts, ui) {
    opts = opts || {};
    ui = ui || {};
    var now = new Date();
    var monday = weekMonday(now);
    var todayStr = toLocalISO(now);
    var pref = getClockPref();
    var is12h = pref === '12';
    var periods = tt.periods || [];

    var dayDates = DAY_KEYS.map(function (_, i) {
      var dt = new Date(monday); dt.setDate(monday.getDate() + i);
      return { num: dt.getDate(), mon: dt.toLocaleDateString('en-GB', { month: 'short' }), iso: toLocalISO(dt) };
    });
    var todayCol = dayDates.findIndex(function (d) { return d.iso === todayStr; });
    var nowMin = now.getHours() * 60 + now.getMinutes();

    var showWeekend = opts.weekend === true || (opts.weekend !== false && hasWeekendLessons(periods));
    var cols = showWeekend ? 7 : 5;
    var day = (ui.day != null && ui.day < cols) ? ui.day : (todayCol >= 0 && todayCol < cols ? todayCol : 0);
    var view = ui.view === 'week' ? 'week' : 'day';

    var st = computeNowNext(periods, todayCol, nowMin);
    var curIdx = st.cur ? st.cur.idx : -1, curDay = st.cur ? st.cur.dayIdx : -1;
    var nextIdx = st.next ? st.next.idx : -1, nextDay = st.next ? st.next.dayIdx : -1;

    function clockOf(mins) { var v = minsToHHMM(mins); return is12h ? fmt24to12(v) : v; }
    function progress(c) { return Math.max(0, Math.min(100, Math.round((c.end - c.start - c.minsLeft) / (c.end - c.start) * 100))); }

    /* one-day agenda */
    var agendas = DAY_KEYS.slice(0, cols).map(function (dk, di) {
      var any = periods.some(function (p) { return !isSpecialRow(p) && cellHasEvent(p[dk]); });
      var items = periods.map(function (p, ri) {
        var r = parseRange(p.time || '');
        var from = r ? clockOf(r.start) : (p.time || ''), to = r ? clockOf(r.end) : '';
        var time = '<div class="ftt-item-time"><span>' + (r ? esc(from) : from) + '</span>' + (to ? '<small>' + esc(to) + '</small>' : '') + '</div>';
        var special = isSpecialRow(p);
        var isCur = ri === curIdx && di === curDay, isNext = ri === nextIdx && di === nextDay;
        var val = (p[dk] || '').trim();
        var cls = 'ftt-item' + (special ? ' is-break' : '') + (isCur ? ' is-now' : '') + (isNext ? ' is-next' : '') + (!special && !cellHasEvent(val) ? ' is-empty' : '');
        var status = isCur ? '<span class="ftt-status">Now <b>' + st.cur.minsLeft + ' min left</b></span><span class="ftt-progress"><i style="width:' + progress(st.cur) + '%"></i></span>'
                   : isNext ? '<span class="ftt-status">Next <b>in ' + st.next.minsUntil + ' min</b></span>' : '';
        var label = special ? (special === 'LUNCH' ? 'Lunch break' : 'Break') : (cellHasEvent(val) ? esc(val) : 'No lesson');
        return '<li class="' + cls + '"' + (special ? '' : toneStyle(val.indexOf('SKCELL') >= 0 ? '' : val)) + '>' + time + '<div class="ftt-item-body"><span class="ftt-item-title">' + label + '</span>' + status + '</div></li>';
      }).join('');
      return '<ol class="ftt-agenda" data-ftt-panel="' + di + '"' + (di === day ? '' : ' hidden') + ' aria-label="' + DAY_LONG[di] + '">' +
        (any ? items : '<li class="ftt-noday">No lessons on ' + DAY_LONG[di] + '.</li>') + '</ol>';
    }).join('');

    var strip = DAY_SHORT.slice(0, cols).map(function (ds, i) {
      return '<button type="button" role="tab" class="ftt-daytab' + (i === todayCol ? ' is-today' : '') + '" aria-selected="' + (i === day) + '" data-ftt-day="' + i + '"' +
        ' aria-label="' + DAY_LONG[i] + ' ' + dayDates[i].num + ' ' + dayDates[i].mon + (i === todayCol ? ', today' : '') + '">' +
        '<span>' + ds + '</span><b>' + dayDates[i].num + '</b></button>';
    }).join('');

    /* week grid */
    var rows = periods.map(function (p, ri) {
      var r = parseRange(p.time || '');
      var special = isSpecialRow(p);
      var time = '<th scope="row" class="ftt-time">' + (r
        ? '<span>' + esc(clockOf(r.start)) + '</span><small>' + esc(clockOf(r.end)) + '</small>'
        : '<span>' + (p.time || '') + '</span>') + '</th>';
      if (special) {
        return '<tr class="is-break">' + time + '<td class="ftt-special" colspan="' + cols + '"><span>' + (special === 'LUNCH' ? 'Lunch break' : 'Break') + '</span></td></tr>';
      }
      var cells = DAY_KEYS.slice(0, cols).map(function (dk, ci) {
        var val = (p[dk] || '').trim();
        var isCur = ri === curIdx && ci === curDay, isNext = ri === nextIdx && ci === nextDay;
        var c = 'ftt-cell' + (cellHasEvent(val) ? '' : ' is-empty') + (ci === todayCol ? ' is-today' : '') + (isCur ? ' is-now' : '') + (isNext ? ' is-next' : '');
        var flag = isCur ? '<small>Now, ' + st.cur.minsLeft + ' min left</small>' : isNext ? '<small>Next</small>' : '';
        return '<td class="' + c + '"' + toneStyle(val === 'SKCELL' ? '' : val) + '>' + (val ? esc(val) : '<span class="ftt-dash">–</span>') + flag + '</td>';
      }).join('');
      return '<tr>' + time + cells + '</tr>';
    }).join('');

    var head = DAY_SHORT.slice(0, cols).map(function (ds, i) {
      var d = dayDates[i];
      return '<th scope="col" class="ftt-day' + (i === todayCol ? ' is-today' : '') + '"><b>' + ds + '</b><small>' + d.num + ' ' + esc(d.mon) + '</small></th>';
    }).join('');

    var tag = tt.source === 'group' && tt.label ? 'Shared by ' + tt.label + ' classes' : tt.isUsingPermanent ? 'Every week' : 'This week only';
    var clockLabel = is12h ? 'Switch to 24-hour clock' : 'Switch to 12-hour clock';

    return '<div class="ftt-widget" data-view="' + view + '">' +
      '<div class="ftt-head">' +
        '<div class="ftt-head-text"><strong>' + esc(opts.title || 'Class timetable') + '</strong><span>' + esc(weekRangeLabel(monday)) + '<em>' + esc(tag) + '</em></span></div>' +
        '<div class="ftt-tools">' +
          '<div class="ftt-viewswitch" role="group" aria-label="Layout">' +
            '<button type="button" data-ftt-view="day" aria-pressed="' + (view === 'day') + '">Day</button>' +
            '<button type="button" data-ftt-view="week" aria-pressed="' + (view === 'week') + '">Week</button>' +
          '</div>' +
          '<button type="button" class="ftt-iconbtn" data-ftt-toggle title="' + clockLabel + '" aria-label="' + clockLabel + '">' + (is12h ? '24h' : '12h') + '</button>' +
        '</div>' +
      '</div>' +
      '<div class="ftt-dayview"><div class="ftt-daystrip" role="tablist" aria-label="Day" style="--ftt-cols:' + cols + '">' + strip + '</div>' + agendas + '</div>' +
      '<div class="ftt-weekview"><div class="ftt-scroll" tabindex="0"><table class="ftt-table" style="--ftt-cols:' + cols + '"><thead><tr><th class="ftt-corner" scope="col">Time</th>' + head + '</tr></thead><tbody>' + rows + '</tbody></table></div></div>' +
      (tt.note ? '<div class="ftt-note">' + esc(tt.note) + '</div>' : '') +
      (tt.isOfflineSnapshot ? '<div class="ftt-note">Showing your last saved timetable (you appear to be offline).</div>' : '') +
    '</div>';
  }

  /* The real layout with every lesson shimmering. Uses the last timetable this device saved for the
     class (so the rows match) or a typical school day. Used only while loading. */
  function renderGridSkeleton(opts) {
    opts = opts || {};
    var saved = null, periods = null;
    try { saved = JSON.parse(localStorage.getItem('fahmid_tt_' + opts.classId) || 'null'); } catch (e) {}
    var cached = saved && saved.value && saved.value.tt;
    if (cached && Array.isArray(cached.periods) && cached.periods.length) periods = cached.periods;
    if (!periods) periods = defaultPeriods();

    var fake = periods.map(function (p) {
      var special = isSpecialRow(p);
      var row = { time: (cached && periods === cached.periods) ? p.time : 'SKTIME' };
      DAY_KEYS.forEach(function (k, i) {
        row[k] = special ? special : (i < 5 || (cellHasEvent(p[k]) && !breakKind(p[k])) ? 'SKCELL' : '');
      });
      return row;
    });
    var html = renderGrid({
      periods: fake, note: '',
      isUsingPermanent: !!(cached && cached.isUsingPermanent),
      source: cached && cached.source, label: cached && cached.label
    }, opts);
    var bar = function (w) { return '<span class="tp-sk ftt-sk" style="width:' + w + 'em" aria-hidden="true">&nbsp;</span>'; };
    return html.replace('class="ftt-widget"', 'class="ftt-widget is-loading" inert')
      .replace(/SKTIME/g, bar(3.6)).replace(/SKCELL/g, bar(5));
  }

  /* Draws into `el`, keeps Now / Next fresh every 30 s, and handles the controls. */
  function mount(el, getTimetable, opts) {
    if (!el) return { stop: function () {} };
    var timer = null, last = null, dead = false;
    var ui = { view: 'day', day: null };

    function draw(res) {
      if (dead) return;
      last = res || last;
      if (!last) return;
      el.setAttribute('aria-busy', 'false');
      if (!last.tt) {
        el.innerHTML = '<div class="ftt-empty"><strong>' + (last.error === 'denied' ? 'Timetable is not available yet' : last.error === 'failed' ? 'Could not load the timetable' : 'No timetable yet') + '</strong>' +
          '<p>' + (last.error === 'denied' ? 'The school has not finished turning this feature on. Please check again later.'
                 : last.error === 'failed' ? 'Check your connection and try again.'
                 : 'Your school has not published a timetable for this class. It will appear here as soon as it is set.') + '</p></div>';
        return;
      }
      var old = el.querySelector('.ftt-scroll');
      var left = old ? old.scrollLeft : 0;
      el.innerHTML = renderGrid(last.tt, opts, ui);
      var scroller = el.querySelector('.ftt-scroll');
      if (scroller) scroller.scrollLeft = left;
    }

    function onClick(e) {
      var t = e.target.closest && e.target.closest('[data-ftt-toggle],[data-ftt-view],[data-ftt-day]');
      if (!t || !el.contains(t) || !last || !last.tt) return;
      var sel;
      if (t.hasAttribute('data-ftt-toggle')) { setClockPref(getClockPref() === '12' ? '24' : '12'); sel = '[data-ftt-toggle]'; }
      else if (t.hasAttribute('data-ftt-view')) { ui.view = t.getAttribute('data-ftt-view'); sel = '[data-ftt-view="' + ui.view + '"]'; }
      else { ui.day = +t.getAttribute('data-ftt-day'); sel = '[data-ftt-day="' + ui.day + '"]'; }
      draw();
      var again = el.querySelector(sel); if (again) again.focus({ preventScroll: true });
    }
    el.addEventListener('click', onClick);

    function load(force) {
      el.innerHTML = opts && opts.skeleton
        ? renderGridSkeleton(opts)
        : '<div class="ftt-loading"><span class="ftt-spin"></span>Loading timetable…</div>';
      el.setAttribute('aria-busy', 'true');
      return Promise.resolve(getTimetable(force)).then(draw).catch(function () { draw({ tt: null, error: 'failed' }); });
    }

    load(false);
    timer = setInterval(function () { if (!document.hidden) draw(); }, 30000);
    return { reload: function () { return load(true); }, stop: function () { dead = true; clearInterval(timer); el.removeEventListener('click', onClick); } };
  }

  global.FahmidTimetable = {
    COL_CLASS: COL_CLASS, COL_GROUP: COL_GROUP,
    DAY_KEYS: DAY_KEYS, DAY_SHORT: DAY_SHORT, DAY_LONG: DAY_LONG,
    esc: esc, slug: slug, groupDocId: groupDocId, toLocalISO: toLocalISO,
    isoWeekKey: isoWeekKey, weekMonday: weekMonday, weekRangeLabel: weekRangeLabel, mondayForWeekKey: mondayForWeekKey,
    defaultPeriods: defaultPeriods, blankRow: blankRow,
    parseRange: parseRange, cellHasEvent: cellHasEvent, isSpecialRow: isSpecialRow, hasWeekendLessons: hasWeekendLessons,
    breakKind: breakKind, listText: listText, subjectTone: subjectTone, toneStyle: toneStyle, computeNowNext: computeNowNext, prettyLabel: prettyLabel,
    getClockPref: getClockPref, setClockPref: setClockPref, fmt24to12: fmt24to12, convertTimeStr: convertTimeStr,
    pickTimetable: pickTimetable, loadAll: loadAll, resolveFromAll: resolveFromAll, loadForClass: loadForClass,
    renderGrid: renderGrid, renderGridSkeleton: renderGridSkeleton, mount: mount
  };
})(window);
