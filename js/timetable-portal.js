/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Timetable on the teacher and pupil portals (read only)
 *
 * @version 1.0.0
 * @description Same read-only grid as Vertex's student timetable, fed by
 *              js/timetable-core.js. A class timetable beats the group timetable it belongs to.
 *
 *   Pupil portal   window.mountPupilTimetable(classId, className)   (called from pupil.js)
 *   Teacher portal window.loadTeacherTimetable()                    (called when the section opens)
 */
(function () {
  'use strict';

  var TT = window.FahmidTimetable;
  if (!TT) { console.error('timetable-portal.js needs timetable-core.js'); return; }

  var handles = {};   // one live grid per mount point

  function swap(id, mountId, classId, title) {
    var el = document.getElementById(mountId);
    if (!el) return;
    if (handles[id]) { handles[id].stop(); handles[id] = null; }
    handles[id] = TT.mount(el, function (force) { return TT.loadForClass(window.db, classId, force); }, { title: title });
  }

  /* ───────────── pupil ───────────── */

  var pupilClassId = null;
  window.mountPupilTimetable = function (classId, className) {
    if (!classId || classId === pupilClassId) return;   // the profile listener can fire many times
    pupilClassId = classId;
    swap('pupil', 'pp-timetable-content', classId, (className ? className + ' timetable' : 'Class timetable'));
    var sub = document.getElementById('pp-timetable-sub');
    if (sub) sub.textContent = className ? 'Lessons for ' + className + ' this week' : 'Lessons for your class this week';
  };

  /* ───────────── teacher ───────────── */

  var teacherClassId = null;

  function teacherClasses() {
    return Array.isArray(window.assignedClasses) ? window.assignedClasses : [];
  }

  window.loadTeacherTimetable = function () {
    var root = document.getElementById('teacher-timetable-container');
    if (!root) return;
    var classes = teacherClasses();

    if (!classes.length) {
      if (handles.teacher) { handles.teacher.stop(); handles.teacher = null; }
      root.innerHTML = '<div class="tp-empty-state"><div class="tp-empty-icon"><i data-lucide="calendar-clock"></i></div>' +
        '<div class="tp-empty-text">You have no class assigned yet, so there is no timetable to show.</div></div>';
      if (window.lucide) { try { window.lucide.createIcons(); } catch (e) {} }
      return;
    }
    if (!teacherClassId || !classes.some(function (c) { return c.id === teacherClassId; })) teacherClassId = classes[0].id;

    var tabs = classes.length > 1
      ? '<div class="ftt-tabs" role="tablist" aria-label="Your classes">' + classes.map(function (c) {
          return '<button type="button" role="tab" class="ftt-tab" data-class="' + TT.esc(c.id) + '" aria-selected="' + (c.id === teacherClassId) + '">' + TT.esc(c.name) + '</button>';
        }).join('') + '</div>' : '';

    root.innerHTML = tabs + '<div id="teacher-timetable-grid"></div>';

    function show() {
      var c = classes.find(function (x) { return x.id === teacherClassId; }) || classes[0];
      swap('teacher', 'teacher-timetable-grid', c.id, c.name + ' timetable');
      root.querySelectorAll('.ftt-tab').forEach(function (b) { b.setAttribute('aria-selected', String(b.getAttribute('data-class') === teacherClassId)); });
    }
    root.querySelectorAll('.ftt-tab').forEach(function (b) {
      b.addEventListener('click', function () { teacherClassId = b.getAttribute('data-class'); show(); });
    });
    show();
  };
})();
