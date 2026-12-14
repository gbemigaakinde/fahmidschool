/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Old report cards stored in Backblaze (read side, used by every page that shows a report).
 *
 * Report cards that are at least 10 years old are moved out of the database into the
 * Backblaze archive by the admin (Report Archive page). This file fetches them back through
 * the school server whenever a page asks for one that is no longer in the database.
 * The browser never talks to Backblaze: the server checks who is asking first.
 */
(function () {
  'use strict';

  var YEARS = 10;                                    // must match ARCHIVE_MIN_YEARS in worker/storage.js
  var reports = new Map();                           // "pupil|session" -> Promise of the archive (or null)

  /* Only sessions this old can have been archived, so newer ones never cost a server call. */
  function mayBeArchived(session) {
    var m = /^(\d{4})\/(\d{4})$/.exec(String(session || ''));
    if (!m) return false;
    return Date.now() > Date.UTC(+m[2] + YEARS, 6, 31, 23, 59, 59);
  }

  /* Dates were saved as { $date: "..." }. Give them back the toDate() that report code expects from Firestore. */
  function revive(v) {
    if (Array.isArray(v)) return v.map(revive);
    if (v && typeof v === 'object') {
      if (typeof v.$date === 'string' && Object.keys(v).length === 1) {
        var d = new Date(v.$date);
        d.toDate = function () { return this; };
        d.toMillis = function () { return this.getTime(); };
        return d;
      }
      var o = {};
      Object.keys(v).forEach(function (k) { o[k] = revive(v[k]); });
      return o;
    }
    return v;
  }

  function getReport(pupilId, session) {
    if (!pupilId || !mayBeArchived(session)) return Promise.resolve(null);
    var key = pupilId + '|' + session;
    if (reports.has(key)) return reports.get(key);
    var job = window.FahmidAPI.post('/storage/archive/report', { pupilId: pupilId, session: session })
      .then(function (r) { return r.found ? revive(r.archive) : null; })
      .catch(function (e) { reports.delete(key); throw e; });   // a failed try is never remembered
    reports.set(key, job);
    return job;
  }

  /* The locked report card for one term, shaped exactly like a report_snapshots document. */
  async function snapshot(pupilId, session, term) {
    var a = await getReport(pupilId, session);
    var part = a && a.terms && a.terms[term];
    return part && part.snapshot ? part.snapshot : null;
  }

  /* Archived sessions of one pupil: [{ session, terms: [...] }] */
  async function sessionsFor(pupilId) {
    try {
      var r = await window.FahmidAPI.post('/storage/archive/sessions', { pupilId: pupilId });
      return r.sessions || [];
    } catch (e) { return []; }
  }

  /* The archived approved results of a session, shaped like Firestore documents ({ id, data() }). */
  async function resultDocs(pupilId, session) {
    var a = await getReport(pupilId, session);
    var out = [];
    if (!a || !a.terms) return out;
    Object.keys(a.terms).forEach(function (t) {
      (a.terms[t].results || []).forEach(function (r) {
        if (r.data && r.data.status === 'approved') out.push({ id: r.id, data: function () { return r.data; } });
      });
    });
    return out;
  }

  window.FahmidArchive = {
    mayBeArchived: mayBeArchived, getReport: getReport, snapshot: snapshot,
    sessionsFor: sessionsFor, resultDocs: resultDocs
  };
})();
