/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Report-card freezing ("locked records")
 *
 * Version: 1.1.0
 * (1.1.0: buildModel / freezePupil accept an optional `statsFor` so the bulk class print
 *  can supply class averages and positions from one query. Nothing else changed.)
 *
 * WHY THIS EXISTS
 * A report card is an academic record: once a term is over, it must never
 * change. Before this file, the print page rebuilt every report from LIVE data
 * each time it was opened, so later changes leaked into old terms: a promoted
 * pupil's old report showed the NEW class, a changed teacher signature
 * appeared on old reports, "Next term begins" showed the newest date, and an
 * alumnus's last report lost its class, teacher and signature.
 *
 * HOW IT WORKS
 *  - The CURRENT term is always rendered live (teachers can keep editing).
 *  - The moment the admin moves to another term/session, every report of the
 *    outgoing term is frozen into  report_snapshots/{pupil}_{session}_{term}:
 *    scores, class average/position, class + class teacher, attendance, traits,
 *    skills, remarks, "next term begins", the third-term cumulative sheet and
 *    the signatures that were in use.
 *  - Signature images are archived by content hash in report_signatures/{hash},
 *    so replacing a signature file later never touches an old report.
 *  - Any past term that was never frozen (data from before this feature) is
 *    frozen the first time an admin opens it, and again just before pupils are
 *    promoted / moved to alumni.
 *  - A snapshot is only used while its term is NOT the current term.
 */
(function () {
  'use strict';

  var TERMS = ['First Term', 'Second Term', 'Third Term'];
  var SNAP = 'report_snapshots';
  var SIGS = 'report_signatures';
  var SKIP_KEYS = new Set(['pupilId', 'term', 'teacherId', 'updatedAt', 'session',
    'sessionStartYear', 'sessionEndYear', 'sessionTerm']);

  function enc(s) { return String(s || '').replace(/\//g, '-'); }
  function snapshotId(pupilId, session, term) { return pupilId + '_' + enc(session) + '_' + term; }
  function normSubject(n) { return (n || '').trim().toLowerCase(); }
  function slugOf(name) {
    return (name || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  }
  function db() { return window.db || firebase.firestore(); }

  function formatResumption(v) {
    var date = null;
    if (v && typeof v.toDate === 'function') date = v.toDate();
    else if (v instanceof Date) date = v;
    else if (typeof v === 'string' && v.trim()) return v.trim();
    if (!date || isNaN(date)) return '-';
    var d = date.getDate();
    var months = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
      'August', 'September', 'October', 'November', 'December'];
    var suffix = d === 1 || d === 21 || d === 31 ? 'st' : d === 2 || d === 22 ? 'nd' :
      d === 3 || d === 23 ? 'rd' : 'th';
    return d + suffix + ' ' + months[date.getMonth()] + ', ' + date.getFullYear();
  }

  /* ── Signature archive ─────────────────────────────────────────── */
  var assetCache = new Map();
  var storedHashes = new Set();
  var hashCache = new Map();

  function toHex(buf) {
    return Array.prototype.map.call(new Uint8Array(buf), function (b) {
      return ('0' + b.toString(16)).slice(-2);
    }).join('');
  }
  async function sha256Hex(buf) {
    if (window.crypto && window.crypto.subtle) {
      return toHex(await window.crypto.subtle.digest('SHA-256', buf));
    }
    var h = 2166136261, a = new Uint8Array(buf);        // fallback: FNV-1a
    for (var i = 0; i < a.length; i++) { h ^= a[i]; h = Math.imul(h, 16777619) >>> 0; }
    return 'fnv' + h.toString(16) + '-' + a.length;
  }
  function blobToDataUrl(blob) {
    return new Promise(function (res, rej) {
      var r = new FileReader();
      r.onload = function () { res(r.result); };
      r.onerror = function () { rej(new Error('read failed')); };
      r.readAsDataURL(blob);
    });
  }

  /* Fetch a signature image fresh from the server (never from a stale cache).
     Returns { hash, dataUrl } or null when there is no (valid) image. */
  function fetchSignatureAsset(url) {
    if (assetCache.has(url)) return assetCache.get(url);
    var job = (async function () {
      try {
        var res = await fetch(url + (url.indexOf('?') > -1 ? '&' : '?') + '_=' + Date.now(), { cache: 'no-store' });
        if (!res.ok) return null;
        var type = (res.headers.get('content-type') || '').toLowerCase();
        if (type && type.indexOf('image/') !== 0) return null;   // e.g. an HTML 404 page
        var blob = await res.blob();
        if (!blob || blob.size < 64) return null;
        var hash = await sha256Hex(await blob.arrayBuffer());
        return { hash: hash, dataUrl: await blobToDataUrl(blob) };
      } catch (e) { return null; }
    })();
    assetCache.set(url, job);
    return job;
  }

  function shrinkDataUrl(dataUrl, maxW) {
    return new Promise(function (resolve) {
      var img = new Image();
      img.onload = function () {
        try {
          var s = Math.min(1, maxW / img.naturalWidth);
          var c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.naturalWidth * s));
          c.height = Math.max(1, Math.round(img.naturalHeight * s));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/png'));
        } catch (e) { resolve(dataUrl); }
      };
      img.onerror = function () { resolve(dataUrl); };
      img.src = dataUrl;
    });
  }

  async function storeSignature(asset) {
    if (storedHashes.has(asset.hash)) return;
    var ref = db().collection(SIGS).doc(asset.hash);
    var ex = await ref.get();
    if (!ex.exists) {
      var data = asset.dataUrl;
      if (data.length > 900000) data = await shrinkDataUrl(data, 1000);   // Firestore docs max out at 1 MB
      await ref.set({ dataUrl: data, createdAt: firebase.firestore.FieldValue.serverTimestamp() });
    }
    storedHashes.add(asset.hash);
  }

  async function loadSignatureByHash(hash) {
    if (!hash) return null;
    if (hashCache.has(hash)) return hashCache.get(hash);
    var job = (async function () {
      try {
        var d = await db().collection(SIGS).doc(hash).get();
        return d.exists ? (d.data().dataUrl || null) : null;
      } catch (e) { return null; }
    })();
    hashCache.set(hash, job);
    return job;
  }

  function signatureUrls(className) {
    var s = slugOf(className);
    return {
      teacher: s ? 'images/teacher-signature/' + s + '.png' : null,
      head: 'images/headteacher-signature/signature.png'
    };
  }

  /* ── Building a report model from LIVE data ────────────────────── */
  /* `cache` (optional) lets a whole-class print read each class once instead of once per pupil */
  function classInfo(id, cache) {
    if (!cache) return readClassInfo(id);
    if (!cache.has(id)) {
      var job = readClassInfo(id);
      cache.set(id, job);
      job.then(function (info) { if (!info) cache.delete(id); });   // a failed read is tried again
    }
    return cache.get(id);
  }

  async function readClassInfo(id) {
    try {
      var d = await db().collection('classes').doc(id).get();
      if (!d.exists) return null;
      var c = d.data(), t = c.teacherName || '';
      if (c.teacherId) {
        try {
          var td = await db().collection('teachers').doc(c.teacherId).get();
          t = td.exists ? (td.data().name || '') : '';
        } catch (e) { /* keep the name saved on the class */ }
      }
      return { name: c.name || '', teacher: t };
    } catch (e) { return null; }
  }

  /* Class resolution, most reliable first:
       1. the class stored on the pupil's approved results for THAT term
       2. the pupil's current class
       3. alumni: the class they graduated from (finalClass / finalTeacher)
     This is why promoted pupils and alumni no longer lose/alter their class. */
  async function resolveClass(p, resultClassId, resultClassName, session, cache) {
    var classId = resultClassId || null, className = '', teacher = '', classRead = false;
    if (classId) {
      var ci = await classInfo(classId, cache);
      if (ci) { className = ci.name; teacher = ci.teacher; classRead = true; } else { classId = null; }
    }
    if (!className && resultClassName) className = resultClassName;
    if (!className && p.class) {
      if (typeof p.class === 'object') {
        classId = classId || p.class.id || null;
        className = p.class.name || '';
      } else if (typeof p.class === 'string') {
        className = p.class;
      }
      if (classId && !teacher) {
        var ci2 = await classInfo(classId, cache);
        if (ci2) { className = className || ci2.name; teacher = ci2.teacher; classRead = true; }
      }
    }
    if (!className && p.finalClass) className = p.finalClass;
    // An alumnus's last class teacher was recorded when they graduated; prefer it over
    // whoever happens to teach that class today.
    if (p.finalTeacher && p.finalClass && className === p.finalClass &&
        (!p.graduationSession || p.graduationSession === session)) {
      teacher = p.finalTeacher;
    }
    if (!teacher) {
      if (p.finalClass && p.finalTeacher && className === p.finalClass) teacher = p.finalTeacher;
      else if (!classRead && p.assignedTeacher && p.assignedTeacher.name && p.class && p.class.id && p.class.id === classId) {
        teacher = p.assignedTeacher.name;
      }
    }
    return { classId: classId, className: className || '-', teacher: teacher || '-' };
  }

  async function readDoc(coll, id) {
    try { var d = await db().collection(coll).doc(id).get(); return d.exists ? d.data() : null; }
    catch (e) { return null; }
  }
  function num(v) { return typeof v === 'number' ? v : null; }

  async function attendanceOf(pupilId, session, term) {
    var d = await readDoc('attendance', snapshotId(pupilId, session, term));
    return d ? { timesOpened: num(d.timesOpened), timesPresent: num(d.timesPresent), timesAbsent: num(d.timesAbsent) } : null;
  }

  function keyed(d) {
    var out = {};
    if (!d) return out;
    Object.keys(d).forEach(function (k) {
      if (SKIP_KEYS.has(k)) return;
      var v = d[k];
      if (v === undefined) return;
      out[k] = (v && typeof v.toDate === 'function') ? null : v;
    });
    return out;
  }

  /* ── Age ───────────────────────────────────────────────────────────
     Age in completed years at the END OF THE TERM on the card, never "today",
     so a report reprinted years later still shows the same age.
     Keep these rules identical to worker/result-check.js. */
  var TERM_END = { 'First Term': [0, 12, 15], 'Second Term': [1, 4, 15], 'Third Term': [1, 7, 31] };

  // Date of birth -> [year, month, day], or null if missing or not a real date.
  function birthDate(v) {
    if (v && typeof v.toDate === 'function') v = v.toDate();
    var y, m, d, x;
    if (v instanceof Date) {                     // timestamps are read in Lagos time
      var t = new Date(v.getTime() + 60 * 60 * 1000);
      if (isNaN(t)) return null;
      y = t.getUTCFullYear(); m = t.getUTCMonth() + 1; d = t.getUTCDate();
    } else if ((x = /^\s*(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(v || ''))) {
      y = +x[1]; m = +x[2]; d = +x[3];
    } else if ((x = /^\s*(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})\s*$/.exec(v || ''))) {
      d = +x[1]; m = +x[2]; y = +x[3];           // day first
    } else return null;
    var c = new Date(Date.UTC(y, m - 1, d));
    return c.getUTCFullYear() === y && c.getUTCMonth() === m - 1 && c.getUTCDate() === d ? [y, m, d] : null;
  }

  function ageAt(dob, session, term) {
    var b = birthDate(dob), end = TERM_END[term], s = /^\s*(\d{4})/.exec(session || '');
    if (!b || !end || !s) return null;
    var y = +s[1] + end[0], m = end[1], d = end[2];
    var age = y - b[0] - (m < b[1] || (m === b[1] && d < b[2]) ? 1 : 0);
    return age >= 1 && age <= 20 ? age : null;   // anything else is a typing mistake
  }

  /* The age is written in Roman numerals on the report card (9 -> "IX years").
     Roman numerals have no zero and no fractions, so anything that is not a whole
     number from 1 to 3999 is shown as plain digits instead; no age at all shows "-". */
  function toRoman(n) {
    var out = '', map = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'],
                         [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
    map.forEach(function (p) { while (n >= p[0]) { out += p[1]; n -= p[0]; } });
    return out;
  }
  function ageText(age) {
    if (typeof age !== 'number' || !isFinite(age)) return '-';
    var shown = (Number.isInteger(age) && age >= 1 && age <= 3999) ? toRoman(age) : String(age);
    return shown + (age === 1 ? ' year' : ' years');
  }

  /* A locked report without an age (locked before ages were shown, or the date of
     birth was missing then) gets one from the pupil record. An admin's visit
     saves it into the locked record; an age already saved is never changed. */
  async function fillAge(snap, pupilId, session, term, save) {
    if (!snap || !snap.student || typeof snap.student.age === 'number') return snap;
    var p = await readDoc('pupils', pupilId);
    var age = p ? ageAt(p.dob, session, term) : null;
    if (age === null) return snap;
    snap.student.age = age;
    if (save) {
      try { await db().collection(SNAP).doc(snapshotId(pupilId, session, term)).update({ 'student.age': age }); }
      catch (e) { console.warn('Could not save age on locked report:', e && e.message); }
    }
    return snap;
  }

  /* Everything the report card shows, as plain data.
     opts.statsFor(pupilId) is optional. The bulk class print passes it so the whole
     class's averages and positions come from ONE query instead of one server call per
     pupil (the server limits those to 60 a minute). It must return the same shape as
     the server's `stats` ({ subjectKey: { classAverage, position, classSize } }) (or a promise
     of it), or null/undefined to fall back to the server for that pupil. */
  async function buildModel(pupilId, session, term, opts) {
    var given = opts && opts.pupil;        // the class print has already read the pupil record
    var first = await Promise.all([
      given ? null : db().collection('pupils').doc(pupilId).get(),
      db().collection('results')
        .where('pupilId', '==', pupilId).where('term', '==', term)
        .where('session', '==', session).where('status', '==', 'approved').get()
    ]);
    if (!given && !first[0].exists) throw new Error('Pupil record not found');
    var p = given || first[0].data();
    var snap = first[1];

    var rows = [], rClassId = null, rClassName = null;
    snap.forEach(function (doc) {
      var d = doc.data();
      if (!rClassId && d.classId) rClassId = d.classId;
      if (!rClassName && d.className) rClassName = d.className;
      rows.push({
        subject: d.subject || 'Unknown Subject',
        assignment: num(d.assignment), midterm: num(d.midterm), project: num(d.project),
        caScore: num(d.caScore) === null ? 0 : d.caScore,
        examScore: num(d.examScore) === null ? 0 : d.examScore,
        classAverage: null, position: null, classSize: null
      });
    });
    rows.sort(function (a, b) { return a.subject.localeCompare(b.subject); });

    var model = {
      pupilId: pupilId, session: session, term: term,
      student: { name: p.name || '-', gender: p.gender || '-', age: ageAt(p.dob, session, term),
        admissionNo: p.admissionNo || '-' },
      rows: rows, attendance: null, traits: {}, skills: {},
      remarks: { teacher: '-', head: '-' }, resumption: '-', cumulative: null
    };
    var classJob = resolveClass(p, rClassId, rClassName, session, opts && opts.classCache).then(function (cls) {
      model.student.className = cls.className;
      model.student.classId = cls.classId;
      model.student.teacherName = cls.teacher;
    });
    if (!rows.length) { await classJob; return model; }

    var id = snapshotId(pupilId, session, term);
    var parts = await Promise.all([
      (async function () {          // class average + position: supplied by the caller, else the school server
        if (opts && typeof opts.statsFor === 'function') {
          try { var given = await opts.statsFor(pupilId); if (given) return given; } catch (e) { if (opts.strictStats) throw e; /* otherwise use the server */ }
        }
        try {
          var r = await window.FahmidAPI.post('/results/class-stats', { pupilId: pupilId, session: session, term: term });
          return r.stats || {};
        } catch (e) { return {}; }
      })(),
      attendanceOf(pupilId, session, term),
      readDoc('behavioral_traits', id),
      readDoc('psychomotor_skills', id),
      readDoc('remarks', id),
      classJob,
      term === 'Third Term' ? cumulativeOf(pupilId, session) : null
    ]);
    var stats = parts[0];
    rows.forEach(function (r) {
      var st = stats[normSubject(r.subject)];
      if (st) { r.classAverage = Number(st.classAverage); r.position = st.position; r.classSize = st.classSize; }
    });
    model.attendance = parts[1];
    model.traits = keyed(parts[2]);
    model.skills = keyed(parts[3]);
    var rm = parts[4] || {};
    model.remarks = {
      teacher: typeof rm.teacherRemark === 'string' ? rm.teacherRemark : '-',
      head: typeof rm.headRemark === 'string' ? rm.headRemark : '-'
    };

    model.cumulative = parts[6];
    return model;
  }

  /* Whole-session summary sheet (third term only) */
  async function cumulativeOf(pupilId, session) {
    var both = await Promise.all([
      (async function () {
      var all = await db().collection('results')
        .where('pupilId', '==', pupilId).where('session', '==', session)
        .where('status', '==', 'approved').get();
      var byTerm = { 'First Term': [], 'Second Term': [], 'Third Term': [] };
      all.forEach(function (doc) {
        var d = doc.data();
        if (!byTerm[d.term]) return;
        byTerm[d.term].push({
          subject: d.subject || 'Unknown Subject',
          total: (num(d.caScore) === null ? 0 : d.caScore) + (num(d.examScore) === null ? 0 : d.examScore)
        });
      });
      return byTerm;
      })(),
      Promise.all(TERMS.map(function (t) { return attendanceOf(pupilId, session, t); }))
    ]);
    return { byTerm: both[0], attendance: both[1] };
  }

  /* ── Snapshots ─────────────────────────────────────────────────── */
  async function getSnapshot(pupilId, session, term) {
    var d = await db().collection(SNAP).doc(snapshotId(pupilId, session, term)).get();
    if (d.exists) return d.data();
    // Reports at least 10 years old are kept in the Backblaze archive instead of the database.
    if (window.FahmidArchive && window.FahmidArchive.mayBeArchived(session)) {
      try { return await window.FahmidArchive.snapshot(pupilId, session, term); }
      catch (e) { console.warn('Could not read archived report:', e && e.message); }
    }
    return null;
  }

  function clean(o) { return JSON.parse(JSON.stringify(o, function (k, v) { return v === undefined ? null : v; })); }

  async function freezePupil(pupilId, session, term, o) {
    o = o || {};
    var ref = db().collection(SNAP).doc(snapshotId(pupilId, session, term));
    var ex = await ref.get(), prev = ex.exists ? ex.data() : null;
    if (prev && !o.force) {
      await fillAge(prev, pupilId, session, term, true);
      return { status: 'exists' };
    }

    var model = await buildModel(pupilId, session, term, o);
    if (!model.rows.length) return { status: 'skipped' };
    // A re-lock never wipes a recorded age just because the date of birth has since been cleared.
    if (model.student.age === null && prev && prev.student && typeof prev.student.age === 'number') {
      model.student.age = prev.student.age;
    }

    if (o.resumption !== undefined) model.resumption = formatResumption(o.resumption);
    else if (prev && prev.resumption) model.resumption = prev.resumption;

    // Archive the signatures in use right now (a re-lock keeps the ones already recorded).
    var urls = signatureUrls(model.student.className);
    var sig = { teacher: null, head: null };
    var prevSig = (prev && prev.sigHash) || {};
    var keys = ['teacher', 'head'];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (prevSig[k]) { sig[k] = prevSig[k]; continue; }
      if (!urls[k]) continue;
      var asset = await fetchSignatureAsset(urls[k]);
      if (asset) { await storeSignature(asset); sig[k] = asset.hash; }
    }

    var user = window.auth && window.auth.currentUser;
    var data = clean(model);
    data.sigHash = sig;
    data.schema = 1;
    data.source = o.source || 'manual';
    data.revision = ((prev && prev.revision) || 0) + 1;
    data.frozenBy = user ? user.uid : null;
    data.frozenAt = firebase.firestore.FieldValue.serverTimestamp();
    await ref.set(data);
    return { status: 'frozen' };
  }

  async function pool(items, size, fn) {
    var i = 0;
    async function worker() { while (i < items.length) { var n = i++; await fn(items[n], n); } }
    await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
  }

  /* Overlay so the admin sees what is happening (and does not close the tab). */
  function overlay(text) {
    var el = document.getElementById('freeze-overlay');
    if (!el) {
      el = document.createElement('div');
      el.id = 'freeze-overlay';
      el.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(15,23,42,.72);display:flex;' +
        'align-items:center;justify-content:center;font-family:sans-serif;';
      el.innerHTML = '<div style="background:#fff;border-radius:12px;padding:24px 28px;max-width:420px;text-align:center;' +
        'box-shadow:0 10px 40px rgba(0,0,0,.3)">' +
        '<div style="font-weight:700;margin-bottom:6px">Locking report cards</div>' +
        '<div id="freeze-overlay-text" style="color:#475569;font-size:14px"></div>' +
        '<div style="color:#94a3b8;font-size:12px;margin-top:10px">Please keep this page open.</div></div>';
      document.body.appendChild(el);
    }
    var t = document.getElementById('freeze-overlay-text');
    if (t) t.textContent = text;
  }
  function overlayOff() { var el = document.getElementById('freeze-overlay'); if (el) el.remove(); }

  async function freezeTerm(session, term, o) {
    o = o || {};
    assetCache.clear();                          // always archive the signature files as they are NOW
    var q = await db().collection('results')
      .where('session', '==', session).where('term', '==', term).where('status', '==', 'approved').get();
    var ids = [];
    var seen = new Set();
    q.forEach(function (doc) {
      var pid = doc.data().pupilId;
      if (pid && !seen.has(pid)) { seen.add(pid); ids.push(pid); }
    });
    var res = { total: ids.length, frozen: 0, kept: 0, skipped: 0, failed: [] };
    var done = 0;
    await pool(ids, 4, async function (pid) {
      try {
        var r = await freezePupil(pid, session, term, {
          force: o.force !== false, resumption: o.resumption, source: o.source || 'term-change'
        });
        if (r.status === 'frozen') res.frozen++; else if (r.status === 'exists') res.kept++; else res.skipped++;
      } catch (e) {
        res.failed.push({ pupilId: pid, error: (e && e.message) || String(e) });
      }
      done++;
      if (o.progress) o.progress(done, ids.length);
    });
    return res;
  }

  async function readSettings() {
    var d = await db().collection('settings').doc('current').get();
    if (!d.exists) return null;
    var s = d.data();
    return {
      term: s.term || null,
      session: s.session || (s.currentSession && s.currentSession.name) || null,
      resumptionDate: s.resumptionDate
    };
  }

  /* Call this BEFORE writing new term/session settings. Freezes the outgoing
     term while its data (and its "next term begins" date) are still in place.
     Resolves { ok:false } only if the admin chooses to cancel after a failure. */
  async function freezeBeforeTransition(newSession, newTerm) {
    var old;
    try { old = await readSettings(); } catch (e) { old = null; }
    if (!old || !old.term || !old.session) return { ok: true, skipped: true };
    if (old.term === newTerm && old.session === newSession) return { ok: true, skipped: true };

    var res;
    try {
      overlay('Preparing…');
      res = await freezeTerm(old.session, old.term, {
        resumption: old.resumptionDate === undefined ? '-' : old.resumptionDate,
        force: true, source: 'term-change',
        progress: function (d, t) { overlay(old.term + ' ' + old.session + ': ' + d + ' of ' + t + ' report cards locked'); }
      });
    } catch (e) {
      overlayOff();
      var cont = confirm('The ' + old.term + ' report cards could not be locked:\n' + ((e && e.message) || e) +
        '\n\nThey will still be locked the first time an admin opens them, but anything edited in the meantime ' +
        'would be included.\n\nChange the term anyway?');
      return { ok: cont, error: e };
    }
    overlayOff();

    try {
      await db().collection('audit_log').add({
        action: 'freeze_term_reports', collection: 'report_snapshots', documentId: snapshotId('*', old.session, old.term),
        changes: { session: old.session, term: old.term, total: res.total, frozen: res.frozen, failed: res.failed.length },
        timestamp: firebase.firestore.FieldValue.serverTimestamp(),
        userId: window.auth && window.auth.currentUser ? window.auth.currentUser.uid : null
      });
    } catch (e) { /* the audit log is a bonus */ }

    if (res.failed.length) {
      var go = confirm('' + res.failed.length + ' of ' + res.total + ' ' + old.term + ' report card(s) could not be locked ' +
        '(e.g. the database rules for "report_snapshots" may not be published yet).\n\n' +
        'Change the term anyway? Those reports will be locked the first time an admin opens them.');
      return { ok: go, result: res };
    }
    return { ok: true, result: res };
  }

  /* Before promotion / graduation: make sure every term of the outgoing session
     is locked for these pupils (older data that was never frozen). Never blocks. */
  async function ensureSessionFrozen(pupilIds, session) {
    var out = { frozen: 0, failed: 0 };
    try {
      var cur = await readSettings();
      var ids = Array.from(new Set(pupilIds || [])).filter(Boolean);
      var jobs = [];
      ids.forEach(function (pid) {
        TERMS.forEach(function (t) {
          if (cur && cur.session === session && cur.term === t) return;   // still live
          jobs.push([pid, t]);
        });
      });
      await pool(jobs, 4, async function (j) {
        try {
          var r = await freezePupil(j[0], session, j[1], { force: false, source: 'promotion' });
          if (r.status === 'frozen') out.frozen++;
        } catch (e) { out.failed++; }
      });
    } catch (e) { out.failed++; }
    return out;
  }

  /* Admin tools for an already-locked report. */
  async function refreeze(pupilId, session, term) {
    return freezePupil(pupilId, session, term, { force: true, source: 'admin-relock' });
  }
  async function setResumption(pupilId, session, term, text) {
    await db().collection(SNAP).doc(snapshotId(pupilId, session, term)).update({
      resumption: String(text || '-').trim() || '-',
      editedAt: firebase.firestore.FieldValue.serverTimestamp()
    });
  }

  window.ReportFreeze = {
    TERMS: TERMS, snapshotId: snapshotId, formatResumption: formatResumption, slugOf: slugOf,
    ageAt: ageAt, ageText: ageText, fillAge: fillAge,
    buildModel: buildModel, getSnapshot: getSnapshot, freezePupil: freezePupil, freezeTerm: freezeTerm,
    freezeBeforeTransition: freezeBeforeTransition, ensureSessionFrozen: ensureSessionFrozen,
    refreeze: refreeze, setResumption: setResumption,
    fetchSignatureAsset: fetchSignatureAsset, loadSignatureByHash: loadSignatureByHash,
    signatureUrls: signatureUrls, readSettings: readSettings
  };
})();
