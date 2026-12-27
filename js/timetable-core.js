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
    if (/^((short|long|mid ?morning) ?)?break( ?time)?$|^recess$/.test(v)) return 'BREAK';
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

  /* ───────────── merged tiles ─────────────
     One rule for the week view, the PDF and printing:
       1. Assembly, Break or Lunch at the same time on 3 or more neighbouring days is one wide tile
       2. The same thing in back-to-back periods on one day is one tall tile */

  var SHARED_MIN_DAYS = 3;

  function textKey(val) { return String(val || '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase(); }

  /* 'BREAK', 'LUNCH', an assembly key, or '' for an ordinary subject */
  function sharedKind(val) {
    var kind = breakKind(val);
    if (kind === 'BREAK' && prettyLabel(val) !== 'Break') return 'BREAK:' + prettyLabel(val);
    if (kind) return kind;
    var k = textKey(val);
    if (!/\bassembly\b/.test(k)) return '';
    return /^(morning |general |school )?assembly( ?time)?$/.test(k) ? 'ASSEMBLY' : 'ASSEMBLY:' + k;
  }

  /* grid[periodIndex][dayIndex] = the tile that starts there, or null where a tile already covers it.
     tile = { rows (periods), days, label, kind ('BREAK' | 'LUNCH' | ''), shared } */
  function mergeTiles(periods, nDays, off) {
    var list = periods || [];
    off = off || {};
    var keys = list.map(function (p) {
      var row = DAY_KEYS.slice(0, nDays).map(function (dk) {
        var v = p[dk] || '';
        if (off[DAY_KEYS.indexOf(dk)] || v === 'SKCELL' || !cellHasEvent(v)) return '';   /* empty and loading cells never merge */
        return sharedKind(v) || textKey(v);
      });
      /* all five weekdays share it and the weekend was left empty: it covers the weekend too */
      var kind = sharedKind(p.monday);
      var whole = kind && DAY_KEYS.every(function (dk, i) {
        return sharedKind(p[dk]) === kind || (i >= 5 && !cellHasEvent(p[dk]));
      });
      return whole ? row.map(function (_, i) { return off[i] ? '' : kind; }) : row;
    });
    var grid = list.map(function () { return new Array(nDays); });

    function place(r, d, rows, days, shared) {
      var val = '';
      for (var j = d; j < d + days && !val; j++) val = String(list[r][DAY_KEYS[j]] || '').trim();
      var kind = breakKind(val);
      for (var y = r; y < r + rows; y++) for (var x = d; x < d + days; x++) grid[y][x] = null;
      grid[r][d] = { rows: rows, days: days, label: kind ? prettyLabel(val) : val, kind: kind, shared: shared };
    }
    /* does row r hold exactly this run (no narrower, no wider), still free? */
    function sameRun(r, from, to, key) {
      if (keys[r][from - 1] === key || keys[r][to] === key) return false;
      for (var x = from; x < to; x++) if (keys[r][x] !== key || grid[r][x] !== undefined) return false;
      return true;
    }

    /* a closed day is one tall tile; neighbouring days closed for the same reason share it */
    for (var od = 0, last; od < nDays && list.length; od = last) {
      last = od + 1;
      var info = off[od];
      if (!info) continue;
      while (last < nDays && off[last] && off[last].type === info.type && off[last].note === info.note) last++;
      list.forEach(function (_, y) { for (var x = od; x < last; x++) grid[y][x] = null; });
      grid[0][od] = { rows: list.length, days: last - od, label: info.label, kind: '', shared: false, off: info };
    }

    list.forEach(function (p, r) {
      for (var d = 0, end; d < nDays; d = end) {
        var key = keys[r][d];
        for (end = d + 1; end < nDays && keys[r][end] === key; end++);
        if (grid[r][d] !== undefined || !sharedKind(p[DAY_KEYS[d]] || p.monday) || !key || end - d < SHARED_MIN_DAYS) continue;
        var rows = 1;
        while (r + rows < list.length && sameRun(r + rows, d, end, key)) rows++;
        place(r, d, rows, end - d, true);
      }
    });
    for (var d = 0; d < nDays; d++) {
      for (var r = 0; r < list.length; r++) {
        if (grid[r][d] !== undefined) continue;
        var rows = 1;
        while (keys[r][d] && r + rows < list.length && grid[r + rows][d] === undefined && keys[r + rows][d] === keys[r][d]) rows++;
        place(r, d, rows, 1, false);
      }
    }
    return grid;
  }

  /* the name written on a whole-row break band */
  function bandName(p) {
    var names = [];
    DAY_KEYS.forEach(function (k) {
      if (!breakKind(p[k])) return;
      var n = prettyLabel(p[k]);
      if (names.indexOf(n) < 0) names.push(n);
    });
    return names.join(' / ');
  }

  /* ───────────── holidays and exams ─────────────
     Read from the school calendar (collection school_calendar, one document per date). */
  var OFF_LABELS = { public_holiday: 'Public holiday', mid_term_break: 'Mid-term break', special_break: 'School closed', exam_period: 'Exams' };

  /* { "2027-01-06": {type, description} } for that week. Never throws: without it the lessons still show. */
  async function loadCalendarDays(db, monday) {
    var out = {};
    try {
      var sunday = new Date(monday); sunday.setDate(monday.getDate() + 6);
      var snap = await db.collection('school_calendar').where('date', '>=', toLocalISO(monday)).where('date', '<=', toLocalISO(sunday)).get();
      snap.forEach(function (d) {
        var v = d.data() || {};
        if (OFF_LABELS[v.type]) out[v.date] = { type: v.type, description: v.description || '' };
      });
    } catch (e) { console.warn('[timetable] school calendar not read', e && e.message); }
    return out;
  }

  /* Day columns with no normal lessons: { 2: {type, label, note} }.
     A week saved as an exam timetable already lists the papers, so exam days show it as entered. */
  function offDays(days, monday, isExamTimetable) {
    var off = {};
    DAY_KEYS.forEach(function (_, i) {
      var dt = new Date(monday); dt.setDate(monday.getDate() + i);
      var hit = days && days[toLocalISO(dt)];
      if (hit && !(isExamTimetable && hit.type === 'exam_period')) off[i] = { type: hit.type, label: OFF_LABELS[hit.type], note: textKey(hit.description) === textKey(OFF_LABELS[hit.type]) ? '' : hit.description };
    });
    return off;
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
    var kind = breakKind(label);
    if (kind === 'LUNCH') return 'Lunch break';
    if (kind === 'BREAK') {   /* "Long break" stays "Long break" */
      var named = up.match(/SHORT|LONG|MID/);
      return !named ? 'Break' : named[0] === 'SHORT' ? 'Short break' : named[0] === 'LONG' ? 'Long break' : 'Mid-morning break';
    }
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
    return { periods: tt.periods, note: tt.note || '', isUsingPermanent: permanent, exam: !permanent && !!tt.exam };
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
    if (own) Object.assign(own, { source: 'class', label: '' });
    if (own && !own.isUsingPermanent) return own;   /* this class's own timetable for this week */
    var shared = null;
    for (var i = 0; i < all.groupDocs.length; i++) {
      var g = all.groupDocs[i];
      if (Array.isArray(g.classIds) && g.classIds.indexOf(classId) >= 0) {
        var hit = pickTimetable(g, weekKey);
        if (hit) { shared = Object.assign(hit, { source: 'group', label: g.targetLabel || g.groupName || 'Group' }); break; }
      }
    }
    if (shared && shared.exam) return shared;   /* a group's exam week replaces a class's everyday timetable */
    return own || shared;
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
      if (value.tt) value.tt.days = await loadCalendarDays(db, weekMonday());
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

    var off = offDays(tt.days, monday, tt.exam);
    /* nothing is "Now" or "Next" on a closed day */
    var live = periods.map(function (p) {
      var row = Object.assign({}, p);
      Object.keys(off).forEach(function (i) { row[DAY_KEYS[i]] = ''; });
      return row;
    });
    var st = computeNowNext(live, todayCol, nowMin);
    var curIdx = st.cur ? st.cur.idx : -1, curDay = st.cur ? st.cur.dayIdx : -1;
    var nextIdx = st.next ? st.next.idx : -1, nextDay = st.next ? st.next.dayIdx : -1;

    function clockOf(mins) { var v = minsToHHMM(mins); return is12h ? fmt24to12(v) : v; }
    function progress(c) { return Math.max(0, Math.min(100, Math.round((c.end - c.start - c.minsLeft) / (c.end - c.start) * 100))); }

    /* one-day agenda */
    var agendas = DAY_KEYS.slice(0, cols).map(function (dk, di) {
      var any = periods.some(function (p) { return !isSpecialRow(p) && cellHasEvent(p[dk]); });
      if (off[di]) {
        return '<ol class="ftt-agenda" data-ftt-panel="' + di + '"' + (di === day ? '' : ' hidden') + ' aria-label="' + DAY_LONG[di] + '">' +
          '<li class="ftt-dayoff" data-off="' + off[di].type + '"><b>' + off[di].label + '</b><span>' + esc(off[di].note) + '</span></li></ol>';
      }
      var items = periods.map(function (p, ri) {
        var r = parseRange(p.time || '');
        var from = r ? clockOf(r.start) : (p.time || ''), to = r ? clockOf(r.end) : '';
        var time = '<div class="ftt-item-time"><span>' + (r ? esc(from) : from) + '</span>' + (to ? '<small>' + esc(to) + '</small>' : '') + '</div>';
        var special = isSpecialRow(p);
        var isCur = ri === curIdx && di === curDay, isNext = ri === nextIdx && di === nextDay;
        var val = (p[dk] || '').trim();
        if (!special) special = breakKind(val);
        var cls = 'ftt-item' + (special ? ' is-break' : '') + (isCur ? ' is-now' : '') + (isNext ? ' is-next' : '') + (!special && !cellHasEvent(val) ? ' is-empty' : '');
        var status = isCur ? '<span class="ftt-status">Now <b>' + st.cur.minsLeft + ' min left</b></span><span class="ftt-progress"><i style="width:' + progress(st.cur) + '%"></i></span>'
                   : isNext ? '<span class="ftt-status">Next <b>in ' + st.next.minsUntil + ' min</b></span>' : '';
        var label = special ? prettyLabel(val || bandName(p)) : (cellHasEvent(val) ? esc(prettyLabel(val)) : 'No lesson');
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

    /* week grid: repeated lessons and shared Assembly / Break / Lunch become one tile (see mergeTiles) */
    var tiles = mergeTiles(periods, cols, off);

    /* the tile covering a period on a day, with the row it starts on */
    function tileAt(ri, ci) {
      for (var y = ri; y >= 0; y--) {
        for (var x = ci; x >= 0; x--) {
          var t = tiles[y] && tiles[y][x];
          if (t && y + t.rows > ri && x + t.days > ci) return { tile: t, row: y, day: x };
        }
      }
      return null;
    }
    /* "Now" counts down to the end of the whole tile; "Next" is never the tile already running */
    var nowTile = curIdx >= 0 && curDay < cols ? tileAt(curIdx, curDay) : null;
    var nextTile = nextIdx >= 0 && nextDay < cols ? tileAt(nextIdx, nextDay) : null;
    var minsLeft = st.cur ? st.cur.minsLeft : 0;
    if (nowTile) {
      var lastRow = nowTile.row + nowTile.tile.rows - 1;
      var lastRange = parseRange(periods[lastRow].time || '');
      if (lastRange && lastRange.end > st.cur.end) minsLeft += lastRange.end - st.cur.end;
      if (nextTile && nextTile.tile === nowTile.tile) {
        nextTile = null;
        for (var n = lastRow + 1; n < periods.length; n++) {
          if (cellHasEvent(live[n][DAY_KEYS[curDay]])) { nextTile = tileAt(n, curDay); break; }
        }
      }
    }

    var rows = periods.map(function (p, ri) {
      var r = parseRange(p.time || '');
      var time = '<th scope="row" class="ftt-time' + (ri === curIdx && curDay < cols ? ' is-now' : '') + '">' + (r
        ? '<span>' + esc(clockOf(r.start)) + '</span><small>' + esc(clockOf(r.end)) + '</small>'
        : '<span>' + (p.time || '') + '</span>') + '</th>';
      var cells = tiles[ri].map(function (t, ci) {
        if (!t) return '';
        var span = (t.rows > 1 ? ' rowspan="' + t.rows + '"' : '') + (t.days > 1 ? ' colspan="' + t.days + '"' : '');
        if (t.off) return '<td class="ftt-cell ftt-off" data-off="' + t.off.type + '"' + span + '><span class="ftt-label"><b>' + t.label + '</b><em>' + esc(t.off.note) + '</em></span></td>';
        if (t.kind && t.days === cols) return '<td class="ftt-special' + (nowTile && nowTile.tile === t ? ' is-now' : '') + '"' + span + '><span>' + t.label + '</span></td>';
        var isCur = !!nowTile && nowTile.tile === t, isNext = !!nextTile && nextTile.tile === t;
        var isToday = todayCol >= ci && todayCol < ci + t.days;
        var c = 'ftt-cell' + (cellHasEvent(t.label) ? '' : ' is-empty') + (t.shared ? ' is-shared' : '') + (t.kind ? ' is-pause' : '') +
          (isToday ? ' is-today' : '') + (isCur ? ' is-now' : '') + (isNext ? ' is-next' : '');
        var flag = isCur ? '<small>Now, ' + minsLeft + ' min left</small>' : isNext ? '<small>Next</small>' : '';
        var body = (t.label ? esc(t.label) : '<span class="ftt-dash">–</span>') + flag;
        if (t.shared) body = '<span class="ftt-label">' + body + '</span>';
        return '<td class="' + c + '"' + span + toneStyle(t.label === 'SKCELL' ? '' : t.label) + '>' + body + '</td>';
      }).join('');
      return '<tr>' + time + cells + '</tr>';
    }).join('');

    var head = DAY_SHORT.slice(0, cols).map(function (ds, i) {
      var d = dayDates[i];
      return '<th scope="col" class="ftt-day' + (i === todayCol ? ' is-today' : '') + '"><b>' + ds + '</b><small>' + d.num + ' ' + esc(d.mon) + '</small></th>';
    }).join('');

    var tag = tt.exam ? 'Exam timetable' : tt.source === 'group' && tt.label ? 'Shared by ' + tt.label + ' classes' : tt.isUsingPermanent ? 'Every week' : 'This week only';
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
      '<div class="ftt-dayview"><div class="ftt-daystrip" role="tablist" aria-label="Day" style="--ftt-cols:' + cols + ';--ftt-day:' + day + '">' + strip + '</div>' + agendas + '</div>' +
      '<div class="ftt-weekview"><div class="ftt-scroll" tabindex="0"><table class="ftt-table" style="--ftt-cols:' + cols + '"><thead><tr><th class="ftt-corner" scope="col">Time</th>' + head + '</tr></thead><tbody>' + rows + '</tbody></table></div></div>' +
      (tt.note ? '<div class="ftt-note">' + esc(tt.note) + '</div>' : '') +
      (tt.isOfflineSnapshot ? '<div class="ftt-note">Showing your last saved timetable (you appear to be offline).</div>' : '') +
    '</div>';
  }

  /* Skeletons are the real markup with its text turned into bars, so sizes cannot drift. */
  function maskSkeleton(html) {
    var t = document.createElement('template');
    t.innerHTML = html;
    var walker = document.createTreeWalker(t.content, NodeFilter.SHOW_TEXT), nodes = [], n;
    while ((n = walker.nextNode())) if (n.nodeValue.trim() && !/^(OPTION|SELECT|TEXTAREA)$/.test(n.parentNode.nodeName)) nodes.push(n);
    nodes.forEach(function (node) {
      var s = document.createElement('ftt-bar');
      node.parentNode.insertBefore(s, node);
      s.appendChild(node);
    });
    t.content.querySelectorAll('[style*="--s-"]').forEach(function (e) { e.removeAttribute('style'); });
    return '<div class="ftt-skel" aria-hidden="true" inert>' + t.innerHTML + '</div>';
  }

  /* The last timetable this device saved for the class, else a typical school day with
     different placeholders in neighbouring cells so they do not merge into one tile. */
  function skeletonData(classId) {
    try {
      var saved = JSON.parse(localStorage.getItem('fahmid_tt_' + classId) || 'null');
      if (saved.value.tt.periods.length) return saved.value.tt;
    } catch (e) { /* first visit */ }
    var names = ['Mathematics', 'English Studies', 'Basic Science', 'Civic Education', 'Yoruba'];
    return { isUsingPermanent: true, periods: defaultPeriods().map(function (p, r) {
      if (isSpecialRow(p)) return p;
      var row = { time: p.time };
      DAY_KEYS.forEach(function (k, i) { row[k] = breakKind(p[k]) ? p[k] : i < 5 ? names[(r + i) % 5] : ''; });
      return row;
    }) };
  }
  function renderGridSkeleton(opts) {
    opts = opts || {};
    return maskSkeleton(renderGrid(skeletonData(opts.classId), opts));
  }
  function renderPeekSkeleton(opts) {
    opts = opts || {};
    return maskSkeleton('<div class="ftt-widget">' + renderPeek(skeletonData(opts.classId), opts) + '</div>');
  }

  /* Pupil summary: the running and following lessons only. */
  function renderPeek(tt, opts) {
    var now = new Date(), today = (now.getDay() + 6) % 7, min = now.getHours() * 60 + now.getMinutes();
    var off = offDays(tt.days, weekMonday(now), tt.exam), is12h = getClockPref() === '12';
    function clock(m) { var v = minsToHHMM(m); return is12h ? fmt24to12(v) : v; }
    function lessons(d) {
      var out = [];
      if (off[d]) return out;
      (tt.periods || []).forEach(function (p) {
        var r = parseRange(p.time || ''), val = (p[DAY_KEYS[d]] || '').trim();
        var label = isSpecialRow(p) ? prettyLabel(val || bandName(p)) : cellHasEvent(val) ? prettyLabel(val) : '';
        if (!r || !label) return;
        var prev = out[out.length - 1];
        if (prev && prev.label === label && prev.end === r.start) prev.end = r.end;
        else out.push({ start: r.start, end: r.end, label: label });
      });
      return out;
    }
    var day = today, list = lessons(today).filter(function (l) { return l.end > min; });
    while (!list.length && day < 6) list = lessons(++day);
    if (!list.length && tt.isUsingPermanent) { off = {}; for (day = 0; day < 7 && !(list = lessons(day)).length; day++) {} }
    var rows = list.slice(0, 2).map(function (l, i) {
      var running = day === today && l.start <= min && min < l.end;
      var first = list[0], firstRunning = day === today && first.start <= min;
      var when = running ? 'Now, ' + (l.end - min) + ' min left' : i ? (firstRunning ? 'Next' : 'Then') : day === today ? 'Next' : DAY_LONG[day];
      return '<span class="ftt-peek-row' + (running ? ' is-now' : '') + '"><span class="ftt-peek-time">' + esc(clock(l.start)) + '<small>' + esc(clock(l.end)) + '</small></span>' +
        '<span class="ftt-peek-text"><small>' + when + '</small><strong>' + esc(l.label) + '</strong></span></span>';
    }).join('');
    var closed = off[today] ? off[today].label + ' today' : '';
    return '<button type="button" class="ftt-peek" data-ftt-open aria-expanded="false">' +
      (closed ? '<span class="ftt-peek-note">' + esc(closed) + '</span>' : '') +
      (rows || '<span class="ftt-peek-note">No more lessons this week</span>') +
      '<span class="ftt-peek-more">See full timetable</span></button>';
  }

  /* Draws into `el`, keeps Now / Next fresh every 30 s, and handles the controls. */
  function mount(el, getTimetable, opts) {
    if (!el) return { stop: function () {} };
    var timer = null, last = null, dead = false;
    var ui = { view: 'day', day: null };

    /* ── moving from one period to the next ── */
    var NOW = '.ftt-item.is-now .ftt-item-body, .ftt-table td.is-now';
    var TIME = '.ftt-item-time, .ftt-table .ftt-time';
    var EASE = 'cubic-bezier(.65,0,.25,1)', MS = 800;
    function shown(sel) { return Array.prototype.filter.call(el.querySelectorAll(sel), function (n) { return n.getClientRects().length; })[0]; }
    function box(node) {
      var r = node.getBoundingClientRect(), o = el.getBoundingClientRect();
      return { left: r.left - o.left + 'px', top: r.top - o.top + 'px', width: r.width + 'px', height: r.height + 'px' };
    }
    function snap() {
      var peek = shown('.ftt-peek-row');
      if (peek) return { kind: 'peek', key: peek.querySelector('strong').textContent + peek.querySelector('.ftt-peek-time').textContent, copy: peek.cloneNode(true), at: box(peek) };
      var time = shown('.ftt-item.is-now .ftt-item-time, .ftt-time.is-now'), tile = shown(NOW), s = tile && getComputedStyle(tile);
      return { kind: shown('.ftt-weekview') ? 'week' : shown('.ftt-dayview') ? 'day' : '', key: time ? time.textContent : '',
        at: tile && box(tile), color: s && s.backgroundColor, radius: s && s.borderRadius };
    }
    function ghost(node, at) {
      el.style.position = 'relative';
      node.setAttribute('aria-hidden', 'true');
      Object.assign(node.style, { position: 'absolute', margin: 0, pointerEvents: 'none', zIndex: 3 }, at);
      el.appendChild(node);
      return node;
    }
    function glide(was) {
      var is = snap();
      if (!el.animate || was.kind !== is.kind || was.key === is.key || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      var timing = { duration: MS, easing: EASE };
      if (is.kind === 'peek') {
        /* the finished lesson leaves upwards and the next one rises into its place */
        var rows = el.querySelectorAll('.ftt-peek-row'), step = rows[0].offsetHeight + 8;
        var old = ghost(was.copy, was.at);
        old.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-' + step / 2 + 'px)' }], { duration: MS / 2, easing: 'ease-out', fill: 'forwards' }).onfinish = function () { old.remove(); };
        Array.prototype.forEach.call(rows, function (r, i) {
          r.animate([{ opacity: i ? 0 : .2, transform: 'translateY(' + step + 'px)' }, { opacity: 1, transform: 'none' }], timing);
        });
        return;
      }
      el.querySelectorAll(TIME).forEach(function (t) {
        var now = t.matches('.is-now, .ftt-item.is-now > *'), left = t.textContent === was.key;
        if (!now && !left) return;
        t.querySelectorAll('span, small').forEach(function (n) {
          n.animate([{ color: now ? '#74777f' : '#15173a' }, { color: getComputedStyle(n).color }], timing);
        });
      });
      var tile = shown(NOW);
      if (!tile || !was.at) { if (tile) tile.animate([{ opacity: .25 }, { opacity: 1 }], timing); return; }
      var s = getComputedStyle(tile), mark = ghost(document.createElement('div'), was.at);
      /* a solid marker travels to the new period, then dissolves into its tile */
      tile.animate([{ opacity: 0 }, { opacity: 0, offset: .7 }, { opacity: 1 }], { duration: MS + 250 });
      mark.animate([
        Object.assign({ backgroundColor: was.color, borderRadius: was.radius }, was.at),
        Object.assign({ backgroundColor: s.backgroundColor, borderRadius: s.borderRadius }, box(tile))
      ], { duration: MS, easing: EASE, fill: 'forwards' }).onfinish = function () {
        mark.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 250, fill: 'forwards' }).onfinish = function () { mark.remove(); };
      };
    }

    function draw(res, still) {
      if (dead) return;
      last = res || last;
      if (!last) return;
      el.setAttribute('aria-busy', 'false');
      var was = still ? null : snap();
      if (!last.tt) {
        el.innerHTML = '<div class="ftt-empty"><strong>' + (last.error === 'denied' ? 'Timetable is not available yet' : last.error === 'failed' ? 'Could not load the timetable' : 'No timetable yet') + '</strong>' +
          '<p>' + (last.error === 'denied' ? 'The school has not finished turning this feature on. Please check again later.'
                 : last.error === 'failed' ? 'Check your connection and try again.'
                 : 'Your school has not published a timetable for this class. It will appear here as soon as it is set.') + '</p></div>';
        return;
      }
      if (opts && opts.peek && !ui.open) { el.innerHTML = '<div class="ftt-widget">' + renderPeek(last.tt, opts) + '</div>'; if (was) glide(was); return; }
      var old = el.querySelector('.ftt-scroll');
      var left = old ? old.scrollLeft : 0;
      el.innerHTML = renderGrid(last.tt, opts, ui) +
        (opts && opts.peek ? '<button type="button" class="ftt-less" data-ftt-close aria-expanded="true">Show less</button>' : '');
      var scroller = el.querySelector('.ftt-scroll');
      if (scroller) scroller.scrollLeft = left;
      centreLabels();
      if (was) glide(was);
    }

    /* A tile several days wide can be partly scrolled away: centre its name in the part still showing */
    function centreLabels() {
      var sc = el.querySelector('.ftt-scroll');
      if (!sc || !sc.offsetWidth) return;
      var view = sc.getBoundingClientRect(), time = sc.querySelector('.ftt-corner').getBoundingClientRect();
      sc.querySelectorAll('.ftt-label, .ftt-special > span').forEach(function (label) {
        label.style.transform = '';
        var cell = label.parentNode.getBoundingClientRect(), box = label.getBoundingClientRect();
        var from = Math.max(cell.left, time.right), to = Math.min(cell.right, view.right);
        if (to <= from) return;
        var shift = (from + to) / 2 - (box.left + box.right) / 2;
        var room = Math.max(0, (cell.width - box.width) / 2 - 6);
        label.style.transform = 'translateX(' + Math.max(-room, Math.min(room, shift)) + 'px)';
      });
    }
    el.addEventListener('scroll', centreLabels, true);   /* scroll does not bubble, so listen on the way down */
    var sizes = window.ResizeObserver ? new ResizeObserver(centreLabels) : null;
    if (sizes) sizes.observe(el);

    function slideIn(node, from) {
      if (!node || !node.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      node.animate([{ opacity: 0, transform: 'translateX(' + from * 36 + 'px)' }, { opacity: 1, transform: 'translateX(0)' }],
        { duration: 420, easing: 'cubic-bezier(.22,.8,.24,1)' });
    }
    function showView(view) {
      var widget = el.querySelector('.ftt-widget');
      if (widget.getAttribute('data-view') === view) return;
      ui.view = view;
      widget.setAttribute('data-view', view);
      el.querySelectorAll('[data-ftt-view]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-ftt-view') === view)); });
      centreLabels();
      slideIn(el.querySelector('.ftt-' + view + 'view'), view === 'week' ? 1 : -1);
    }
    function showDay(day) {
      var strip = el.querySelector('.ftt-daystrip');
      var was = +strip.style.getPropertyValue('--ftt-day');
      if (was === day) return;
      ui.day = day;
      strip.style.setProperty('--ftt-day', day);
      strip.querySelectorAll('[data-ftt-day]').forEach(function (b) { b.setAttribute('aria-selected', String(+b.getAttribute('data-ftt-day') === day)); });
      el.querySelectorAll('[data-ftt-panel]').forEach(function (p) { p.hidden = +p.getAttribute('data-ftt-panel') !== day; });
      slideIn(el.querySelector('[data-ftt-panel="' + day + '"]'), day > was ? 1 : -1);
    }

    /* Collapse once the open timetable has been scrolled out of sight, without moving what is being read */
    var watcher = null;
    function collapse() {
      if (watcher) watcher.disconnect();
      watcher = null;
      var root = document.documentElement, above = el.getBoundingClientRect().bottom <= 0;
      var box = el.parentElement;
      while (box && box !== document.body && !(/(auto|scroll)/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight)) box = box.parentElement;
      var scroller = box && box !== document.body ? box : window;
      var before = el.getBoundingClientRect().bottom;
      root.style.overflowAnchor = 'none';
      ui = { view: 'day', day: null, open: false };
      draw();
      if (above) scroller.scrollBy({ top: el.getBoundingClientRect().bottom - before, behavior: 'instant' });
      requestAnimationFrame(function () { root.style.overflowAnchor = ''; });
    }
    function expand() {
      ui.open = true;
      draw();
      slideIn(el.querySelector('.ftt-dayview'), 0);
      if (!window.IntersectionObserver) return;
      var seen = false;
      watcher = new IntersectionObserver(function (es) {
        var visible = es[es.length - 1].isIntersecting;
        if (visible) seen = true; else if (seen) collapse();
      });
      watcher.observe(el);
    }

    function onClick(e) {
      if (opts && opts.peek && e.target.closest('[data-ftt-open]')) {
        expand();
        var less = el.querySelector('[data-ftt-close]'); if (less) less.focus({ preventScroll: true });
        return;
      }
      if (e.target.closest('[data-ftt-close]')) {
        collapse();
        el.scrollIntoView({ block: 'nearest' });
        return;
      }
      var t = e.target.closest && e.target.closest('[data-ftt-toggle],[data-ftt-view],[data-ftt-day]');
      if (!t || !el.contains(t) || !last || !last.tt) return;
      if (t.hasAttribute('data-ftt-view')) return showView(t.getAttribute('data-ftt-view'));
      if (t.hasAttribute('data-ftt-day')) return showDay(+t.getAttribute('data-ftt-day'));
      setClockPref(getClockPref() === '12' ? '24' : '12');
      draw(null, true);
      var again = el.querySelector('[data-ftt-toggle]'); if (again) again.focus({ preventScroll: true });
    }
    el.addEventListener('click', onClick);

    function load(force) {
      el.innerHTML = opts && opts.peek
        ? renderPeekSkeleton(opts)
        : opts && opts.skeleton
        ? renderGridSkeleton(opts)
        : '<div class="ftt-loading"><span class="ftt-spin"></span>Loading timetable…</div>';
      el.setAttribute('aria-busy', 'true');
      return Promise.resolve(getTimetable(force)).then(draw).catch(function () { draw({ tt: null, error: 'failed' }); });
    }

    load(false);
    var minute = new Date().getMinutes();
    timer = setInterval(function () {
      var m = new Date().getMinutes();
      if (!document.hidden && m !== minute) { minute = m; draw(); }
    }, 1000);
    return { reload: function () { return load(true); }, stop: function () { dead = true; clearInterval(timer); if (watcher) watcher.disconnect(); if (sizes) sizes.disconnect(); el.removeEventListener('scroll', centreLabels, true); el.removeEventListener('click', onClick); } };
  }

  global.FahmidTimetable = {
    COL_CLASS: COL_CLASS, COL_GROUP: COL_GROUP,
    DAY_KEYS: DAY_KEYS, DAY_SHORT: DAY_SHORT, DAY_LONG: DAY_LONG,
    esc: esc, slug: slug, groupDocId: groupDocId, toLocalISO: toLocalISO,
    isoWeekKey: isoWeekKey, weekMonday: weekMonday, weekRangeLabel: weekRangeLabel, mondayForWeekKey: mondayForWeekKey,
    defaultPeriods: defaultPeriods, blankRow: blankRow,
    parseRange: parseRange, cellHasEvent: cellHasEvent, isSpecialRow: isSpecialRow, hasWeekendLessons: hasWeekendLessons,
    breakKind: breakKind, mergeTiles: mergeTiles, bandName: bandName, offDays: offDays, loadCalendarDays: loadCalendarDays, listText: listText, subjectTone: subjectTone, toneStyle: toneStyle, computeNowNext: computeNowNext, prettyLabel: prettyLabel,
    getClockPref: getClockPref, setClockPref: setClockPref, fmt24to12: fmt24to12, convertTimeStr: convertTimeStr,
    pickTimetable: pickTimetable, loadAll: loadAll, resolveFromAll: resolveFromAll, loadForClass: loadForClass,
    renderGrid: renderGrid, renderGridSkeleton: renderGridSkeleton, renderPeekSkeleton: renderPeekSkeleton, maskSkeleton: maskSkeleton, mount: mount
  };
})(window);
