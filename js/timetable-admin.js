/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Admin timetable manager
 *
 * @version 2.0.0
 * @description Ported from the Vertex timetable manager (grid editor, Permanent or
 *              week-specific timetables, draft autosave, saved list). Vertex assigns a
 *              timetable to a class, a student or a student group. Here it is a CLASS or
 *              a GROUP OF CLASSES, so Nursery classes can share one timetable and
 *              Primary classes another. A class timetable overrides its group.
 *
 * Needs: js/timetable-core.js, window.db, window.showToast
 * Hook:  admin.js loadSectionData() calls window.loadTimetableSection()
 */
(function () {
  'use strict';

  var TT = window.FahmidTimetable;
  if (!TT) { console.error('timetable-admin.js needs timetable-core.js'); return; }

  var esc = TT.esc;
  var DAY_KEYS = TT.DAY_KEYS;
  var DAY_SHORT = TT.DAY_SHORT;

  var S = {
    ready: false,
    classes: [],                 // [{id, name}] in school order
    subjects: [],                // names, for the suggestion list
    all: { classDocs: {}, groupDocs: [] },
    scope: 'class',              // 'group' | 'class'
    classId: '',
    groupId: '',                 // document id, e.g. group_nursery
    week: 'permanent',
    weekend: false,
    day: null,                   // day shown by the editor on narrow screens
    creating: false              // "new group" form is open
  };

  var draftTimer = null;

  function db() { return window.db; }
  function $(id) { return document.getElementById(id); }
  function toast(msg, type) { if (window.showToast) window.showToast(msg, type || 'info'); }
  function FV() { return window.firebase.firestore.FieldValue; }

  /* ═══════════════ loading ═══════════════ */

  async function loadClasses() {
    var list = [];
    try {
      if (typeof getAllClassesInOrder === 'function') list = await getAllClassesInOrder();
    } catch (e) { list = []; }
    if (!list || !list.length) {
      var snap = await db().collection('classes').get();
      snap.forEach(function (d) { list.push({ id: d.id, name: (d.data() || {}).name || 'Unnamed class' }); });
      list.sort(function (a, b) { return a.name.localeCompare(b.name); });
    }
    S.classes = list;
  }

  async function loadSubjects() {
    try {
      var snap = await db().collection('subjects').get();
      var seen = {}, out = [];
      snap.forEach(function (d) {
        var n = ((d.data() || {}).name || '').trim();
        if (n && !seen[n.toLowerCase()]) { seen[n.toLowerCase()] = 1; out.push(n); }
      });
      out.sort(function (a, b) { return a.localeCompare(b); });
      S.subjects = out;
    } catch (e) { S.subjects = []; }
  }

  async function loadTimetables() {
    S.all = await TT.loadAll(db());
    S.all.groupDocs.sort(function (a, b) { return String(a.targetLabel || a.groupName || '').localeCompare(String(b.targetLabel || b.groupName || '')); });
  }

  function classById(id) { return S.classes.find(function (c) { return c.id === id; }); }
  function groupById(id) { return S.all.groupDocs.find(function (g) { return g._id === id; }); }

  function target() {
    if (S.scope === 'class') {
      var c = classById(S.classId);
      return c ? { col: TT.COL_CLASS, docId: c.id, label: c.name, data: S.all.classDocs[c.id] || null } : null;
    }
    var g = groupById(S.groupId);
    return g ? { col: TT.COL_GROUP, docId: g._id, label: g.targetLabel || g.groupName, data: g } : null;
  }

  /* Same outline as the loaded page: target picker, editor, lists */
  /* The last rendered screen (same markup, so same size), or the same structure on a first visit. */
  var SKEL_KEY = 'fahmid_ttm_skeleton';
  function skeleton() {
    var html = '';
    try { html = localStorage.getItem(SKEL_KEY) || ''; } catch (e) { /* optional */ }
    if (!html) {
      var btn = function (t, c) { return '<button type="button" class="btn ' + (c || 'btn-secondary btn-small') + '">' + t + '</button>'; };
      var head = function (h, p, side) { return '<div class="ttm-panel-head"><div><h3>' + h + '</h3><p>' + p + '</p></div>' + (side || '') + '</div>'; };
      var field = function (l) { return '<label class="ttm-field"><span>' + l + '</span><select></select></label>'; };
      var rows = TT.defaultPeriods().map(function () {
        var days = ''; for (var i = 0; i < 5; i++) days += '<td class="ttm-daycell' + (i ? '' : ' is-shown') + '"><input class="ttm-in" disabled></td>';
        return '<tr><td class="ttm-timecell"><div class="ttm-timepick"><input disabled><input disabled></div></td>' + days + '<td class="ttm-rmcell"></td></tr>';
      }).join('');
      html =
        '<section class="ttm-panel">' + head('Who is this timetable for?', 'Every class in the group shows this timetable, unless the class has its own.',
          '<div class="ttm-seg"><button type="button">Group of classes</button><button type="button">Single class</button></div>') +
          '<div class="ttm-fields">' + field('Group') + field('Week') + '</div></section>' +
        '<section class="ttm-panel ttm-editor">' + head('Class timetable · Permanent', 'Pupils see this every week unless a week-specific timetable exists.',
          '<div class="ttm-export">' + btn('Download PDF') + btn('Print') + '</div>') +
          '<div class="ttm-panel-body"><p class="ttm-covers">Shown to the classes in this group</p><div class="ttm-gridwrap"><table class="ttm-table no-weekend">' +
          '<thead><tr><th class="ttm-timehead">Time</th><th>Monday</th><th>Tuesday</th><th>Wednesday</th><th>Thursday</th><th>Friday</th><th class="ttm-rmhead"></th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
          '<div class="ttm-addrow">' + btn('Add period') + btn('Add break') + btn('Add lunch') + '</div></div>' +
          '<div class="ttm-panel-foot"><span></span><div class="ttm-actions">' + btn('Reset to defaults', 'btn-secondary') + btn('Save permanent timetable', ' ') + '</div></div></section>' +
        '<section class="ttm-panel">' + head('Saved timetables', 'Every timetable stored for the selected target.') + '<div class="ttm-saved"><p class="ttm-muted">Nothing saved yet for this class.</p></div></section>' +
        '<section class="ttm-panel">' + head('Who sees what', 'The timetable each class shows this week. A class timetable overrides its group.',
          '<div class="ttm-export">' + btn('All classes PDF') + btn('Print all') + '</div>') +
          '<table class="ttm-cover"><thead><tr><th>Class</th><th>Showing</th><th></th></tr></thead><tbody><tr><th>Primary 1</th><td>Nothing yet</td><td></td></tr></tbody></table></section>';
    }
    return TT.maskSkeleton(html);
  }

  async function loadTimetableSection() {
    var root = $('timetable');
    if (!root) return;

    if (!root.dataset.ttInit) {
      root.dataset.ttInit = '1';
      root.innerHTML =
        '<div class="section-top-bar">' +
          '<div class="section-title-block">' +
            '<h1>Timetable</h1>' +
            '<p class="section-description">Set the weekly timetable for a whole group of classes at once, such as all Nursery classes, ' +
            'or for one class. Teachers and pupils see it on their own portals, and the dashboard clock uses it to show the lesson in session.</p>' +
          '</div>' +
        '</div>' +
        '<div class="ttm" id="ttm-root">' + skeleton() + '</div>';
    }

    var mount = $('ttm-root');
    try {
      await Promise.all([loadClasses(), loadTimetables(), loadSubjects()]);
    } catch (err) {
      console.error('[timetable] load failed', err);
      var denied = err && (err.code === 'permission-denied' || /permission/i.test(err.message || ''));
      mount.innerHTML = denied ? rulesNotice() :
        AdminUI.emptyState({
          tone: 'error', art: 'alert', title: 'Could not load timetables',
          desc: esc(err && err.message || 'Please check your connection.'),
          action: { label: 'Try again', onclick: 'window.loadTimetableSection()', secondary: true }
        });
      return;
    }

    if (S.classes.length === 0) {
      mount.innerHTML = AdminUI.emptyState({
        art: 'classes', title: 'No classes yet',
        desc: 'Add your classes under Academic Setup first. Then come back here to build their timetables.',
        action: { label: 'Go to Classes', onclick: "showSection('classes')" }
      });
      return;
    }

    if (!S.ready) {
      S.ready = true;
      S.scope = S.all.groupDocs.length ? 'group' : 'class';
      S.classId = S.classes[0].id;
      S.groupId = S.all.groupDocs.length ? S.all.groupDocs[0]._id : '';
      S.week = 'permanent';
    }
    if (S.scope === 'group' && !groupById(S.groupId)) S.groupId = S.all.groupDocs.length ? S.all.groupDocs[0]._id : '';
    if (S.scope === 'group' && !S.groupId && !S.creating) S.scope = 'class';
    if (!classById(S.classId)) S.classId = S.classes[0].id;

    renderAll();
  }
  window.loadTimetableSection = loadTimetableSection;

  function rulesNotice() {
    return '<div class="ttm-panel ttm-rules">' +
      '<h3>One more step: allow the timetable in Firestore</h3>' +
      '<p>Firestore blocked the timetable collections. In the Firebase console open <strong>Firestore Database, Rules</strong> and add these two blocks ' +
      'next to your other rules, then press Publish. Pupils and teachers can read; only admins can change.</p>' +
      '<pre class="ttm-code">match /weeklyTimetable/{id} {\n  allow read: if request.auth != null;\n  allow write: if get(/databases/$(database)/documents/users/$(request.auth.uid)).data.role == \'admin\';\n}\nmatch /weeklyTimetable_custom/{id} {\n  allow read: if request.auth != null;\n  allow write: if get(/databases/$(database)/documents/users/$(request.auth.uid)).data.role == \'admin\';\n}</pre>' +
      '<button type="button" class="btn" onclick="window.loadTimetableSection()">I have added them, try again</button></div>';
  }

  /* ═══════════════ render ═══════════════ */

  function renderAll() {
    var mount = $('ttm-root');
    if (!mount) return;
    mount.innerHTML =
      '<div id="ttm-banner"></div>' +
      '<section class="ttm-panel" id="ttm-target" aria-labelledby="ttm-h-target"></section>' +
      '<div id="ttm-members"></div>' +
      '<div id="ttm-editor"></div>' +
      '<section class="ttm-panel" aria-labelledby="ttm-h-saved"><div class="ttm-panel-head"><div><h3 id="ttm-h-saved">Saved timetables</h3>' +
        '<p>Every timetable stored for the selected target.</p></div></div><div id="ttm-saved" class="ttm-saved"></div></section>' +
      '<section class="ttm-panel" aria-labelledby="ttm-h-cover"><div class="ttm-panel-head"><div><h3 id="ttm-h-cover">Who sees what</h3>' +
        '<p>The timetable each class shows this week. A class timetable overrides its group.</p></div>' +
        '<div class="ttm-export"><button type="button" class="btn btn-secondary btn-small" data-all="pdf"><i data-lucide="download"></i>All classes PDF</button>' +
        '<button type="button" class="btn btn-secondary btn-small" data-all="print"><i data-lucide="printer"></i>Print all</button></div></div><div id="ttm-cover"></div></section>' +
      '<datalist id="ttm-subjects">' + S.subjects.map(function (n) { return '<option value="' + esc(n) + '"></option>'; }).join('') + '</datalist>';
    renderBanner();
    renderTarget();
    renderMembers();
    renderEditor();
    renderSaved();
    renderCoverage();
    mount.querySelectorAll('[data-all]').forEach(function (b) {
      b.addEventListener('click', function () { exportAll(b.getAttribute('data-all'), b); });
    });
    refreshIcons();
    try { localStorage.setItem(SKEL_KEY, mount.innerHTML); } catch (e) { /* optional */ }
  }

  /* ═══════════════ download and print ═══════════════ */

  function classNames(ids) {
    return (ids || []).map(function (id) { var c = classById(id); return c ? c.name : ''; }).filter(Boolean);
  }

  function sheetFor(title, data, weekKey, who) {
    var isP = weekKey === 'permanent';
    return {
      title: title,
      who: who || '',
      weekKey: weekKey, exam: !isP && !!data.exam,
      week: isP ? 'Permanent timetable' : (data.exam ? 'Exam timetable, week of ' : 'Week of ') + TT.weekRangeLabel(TT.mondayForWeekKey(weekKey)),
      periods: data.periods, note: data.note || ''
    };
  }

  function sheetForTarget(weekKey, data) {
    var t = target();
    var who = S.scope === 'group' ? TT.listText(classNames((t.data || {}).classIds)) : '';
    return sheetFor(t.label + (S.scope === 'group' ? ' group' : ''), data, weekKey, who);
  }

  async function runExport(mode, sheets, button) {
    if (!window.FahmidTimetableExport) { toast('Export tools did not load. Reload the page and try again.', 'danger'); return; }
    if (button) button.disabled = true;
    try {
      /* a dated timetable shows that week's holidays and exam days */
      await Promise.all(sheets.map(async function (s) {
        if (s.weekKey !== 'permanent') s.days = await TT.loadCalendarDays(db(), TT.mondayForWeekKey(s.weekKey));
      }));
      if (mode === 'print') await window.FahmidTimetableExport.print(sheets);
      else await window.FahmidTimetableExport.download(sheets);
    } catch (err) {
      console.error('[timetable] export', err);
      if (err && err.code === 'arabic-text') { toast('The PDF cannot draw Arabic script. Use Print instead, then choose Save as PDF.', 'warning'); return; }
      toast(mode === 'print' ? 'Could not open printing.' : 'Could not create the PDF. Check your connection and try again.', 'danger');
    } finally { if (button) button.disabled = false; }
  }

  function examTicked() { var c = $('ttm-exam'); return !!(c && c.checked); }

  /* What the editor shows right now, including edits not yet saved */
  function exportEditor(mode, button) {
    var periods = readPeriods();
    if (!periods.length) { toast('There are no periods to export.', 'warning'); return; }
    runExport(mode, [sheetForTarget(S.week, { periods: periods, note: ($('ttm-note').value || '').trim(), exam: examTicked() })], button);
  }

  function exportAll(mode, button) {
    var week = TT.isoWeekKey();
    var sheets = [];
    S.classes.forEach(function (c) {
      var r = TT.resolveFromAll(S.all, c.id, week);
      if (r) sheets.push(sheetFor(c.name, r, r.isUsingPermanent ? 'permanent' : week));
    });
    if (!sheets.length) { toast('No class has a saved timetable yet.', 'warning'); return; }
    runExport(mode, sheets, button);
  }

  /* - setup banner (only while no groups exist) — */

  function suggestGroups() {
    var nurseryRe = /\b(nursery|creche|crèche|kg|kindergarten|reception|playgroup|pre[\s-]?school|pre[\s-]?nursery)\b/i;
    var primaryRe = /\b(primary|basic|grade|year)\b/i;
    var nursery = S.classes.filter(function (c) { return nurseryRe.test(c.name); });
    var primary = S.classes.filter(function (c) { return primaryRe.test(c.name) && nursery.indexOf(c) < 0; });
    var out = [];
    if (nursery.length) out.push({ name: 'Nursery', ids: nursery.map(function (c) { return c.id; }), names: nursery.map(function (c) { return c.name; }) });
    if (primary.length) out.push({ name: 'Primary', ids: primary.map(function (c) { return c.id; }), names: primary.map(function (c) { return c.name; }) });
    return out;
  }

  function renderBanner() {
    var el = $('ttm-banner');
    if (!el) return;
    if (S.all.groupDocs.length) { el.innerHTML = ''; return; }
    var sug = suggestGroups();
    if (sug.length) {
      el.innerHTML = '<div class="ttm-banner">' +
        '<div class="ttm-banner-icon"><i data-lucide="layers"></i></div>' +
        '<div class="ttm-banner-text"><strong>Save time: one timetable for a whole group</strong>' +
        '<p>Classes that share a timetable can sit in one group. We found:</p>' +
        '<ul>' + sug.map(function (g) { return '<li><b>' + esc(g.name) + '</b> · ' + esc(TT.listText(g.names)) + '</li>'; }).join('') + '</ul></div>' +
        '<button type="button" class="btn" id="ttm-create-suggested">Create these groups</button></div>';
      $('ttm-create-suggested').addEventListener('click', function () { createSuggested(sug); });
    } else {
      el.innerHTML = '<div class="ttm-banner">' +
        '<div class="ttm-banner-icon"><i data-lucide="layers"></i></div>' +
        '<div class="ttm-banner-text"><strong>Save time: one timetable for a whole group</strong>' +
        '<p>Put classes that follow the same timetable into one group, for example every Nursery class. Each class can still have its own timetable later.</p></div>' +
        '<button type="button" class="btn" id="ttm-start-group">Create a group</button></div>';
      $('ttm-start-group').addEventListener('click', function () { S.scope = 'group'; S.creating = true; renderBanner(); renderTarget(); renderMembers(); renderEditor(); renderSaved(); });
    }
    refreshIcons();
  }

  async function createSuggested(list) {
    var btn = $('ttm-create-suggested');
    if (btn) { btn.disabled = true; btn.textContent = 'Creating…'; }
    try {
      for (var i = 0; i < list.length; i++) await writeGroup(list[i].name, list[i].ids);
      toast('Groups created. Now choose a week and fill in the timetable.', 'success');
      await loadTimetables();
      S.scope = 'group';
      S.groupId = TT.groupDocId(list[0].name);
      S.creating = false;
      renderAll();
    } catch (err) {
      console.error(err);
      toast(failMsg(err, 'Could not create the groups.'), 'danger');
      if (btn) { btn.disabled = false; btn.textContent = 'Create these groups'; }
    }
  }

  function failMsg(err, fallback) {
    if (err && (err.code === 'permission-denied' || /permission/i.test(err.message || ''))) return 'Firestore blocked this. Reload the Timetable page for the two rules to add.';
    return fallback;
  }

  /* - target picker — */

  function weekOptions() {
    var thisWeek = TT.isoWeekKey();
    var opts = [];
    for (var i = 0; i <= 12; i++) {
      var d = new Date(); d.setDate(d.getDate() + i * 7);
      var key = TT.isoWeekKey(d);
      if (!opts.find(function (w) { return w.key === key; })) opts.push({ key: key, label: TT.weekRangeLabel(TT.weekMonday(d)), current: key === thisWeek });
    }
    if (S.week !== 'permanent' && !opts.find(function (w) { return w.key === S.week; })) {
      opts.push({ key: S.week, label: TT.weekRangeLabel(TT.mondayForWeekKey(S.week)), current: false });
    }
    opts.sort(function (a, b) { return a.key.localeCompare(b.key); });
    return opts;
  }

  function renderTarget() {
    var el = $('ttm-target');
    if (!el) return;
    var groups = S.all.groupDocs;

    var groupSelect = '<label class="ttm-field"><span>Group</span><select id="ttm-group">' +
      groups.map(function (g) { return '<option value="' + esc(g._id) + '"' + (g._id === S.groupId && !S.creating ? ' selected' : '') + '>' + esc(g.targetLabel || g.groupName) + ' (' + ((g.classIds || []).length) + ')</option>'; }).join('') +
      '<option value="__new"' + (S.creating ? ' selected' : '') + '>New group…</option></select></label>';

    var classSelect = '<label class="ttm-field"><span>Class</span><select id="ttm-class">' +
      S.classes.map(function (c) { return '<option value="' + esc(c.id) + '"' + (c.id === S.classId ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') +
      '</select></label>';

    var weeks = weekOptions();
    var weekSelect = '<label class="ttm-field"><span>Week</span><select id="ttm-week">' +
      '<option value="permanent"' + (S.week === 'permanent' ? ' selected' : '') + '>Permanent (active until changed)</option>' +
      '<optgroup label="Week by week">' + weeks.map(function (w) {
        return '<option value="' + esc(w.key) + '"' + (w.key === S.week ? ' selected' : '') + '>' + (w.current ? 'This week: ' : '') + esc(w.label) + '</option>';
      }).join('') + '</optgroup></select></label>';

    el.innerHTML =
      '<div class="ttm-panel-head"><div><h3 id="ttm-h-target">Who is this timetable for?</h3>' +
      '<p>' + (S.scope === 'group' ? 'Every class in the group shows this timetable, unless the class has its own.' : 'Only this class shows this timetable. It overrides any group timetable.') + '</p></div>' +
      '<div class="ttm-seg" role="tablist" aria-label="Timetable target">' +
        '<button type="button" role="tab" aria-selected="' + (S.scope === 'group') + '" data-scope="group">Group of classes</button>' +
        '<button type="button" role="tab" aria-selected="' + (S.scope === 'class') + '" data-scope="class">Single class</button>' +
      '</div></div>' +
      '<div class="ttm-fields">' + (S.scope === 'group' ? groupSelect : classSelect) + weekSelect + '</div>';

    el.querySelectorAll('[data-scope]').forEach(function (b) {
      b.addEventListener('click', function () {
        var sc = b.getAttribute('data-scope');
        if (sc === S.scope) return;
        S.scope = sc; S.creating = false;
        if (sc === 'group' && !S.groupId && S.all.groupDocs.length) S.groupId = S.all.groupDocs[0]._id;
        if (sc === 'group' && !S.all.groupDocs.length) S.creating = true;
        renderTarget(); renderMembers(); renderEditor(); renderSaved();
      });
    });
    var gsel = $('ttm-group');
    if (gsel) gsel.addEventListener('change', function () {
      if (gsel.value === '__new') S.creating = true; else { S.creating = false; S.groupId = gsel.value; }
      renderTarget(); renderMembers(); renderEditor(); renderSaved();
    });
    var csel = $('ttm-class');
    if (csel) csel.addEventListener('change', function () { S.classId = csel.value; renderEditor(); renderSaved(); });
    $('ttm-week').addEventListener('change', function (e) { S.week = e.target.value; renderEditor(); });
  }

  /* - group members — */

  function groupOf(classId, exceptId) {
    return S.all.groupDocs.find(function (g) { return g._id !== exceptId && Array.isArray(g.classIds) && g.classIds.indexOf(classId) >= 0; });
  }

  function renderMembers() {
    var el = $('ttm-members');
    if (!el) return;
    if (S.scope !== 'group') { el.innerHTML = ''; return; }

    var g = S.creating ? null : groupById(S.groupId);
    var members = g && Array.isArray(g.classIds) ? g.classIds : [];

    var rows = S.classes.map(function (c) {
      var other = groupOf(c.id, g && g._id);
      return '<label class="ttm-check"><input type="checkbox" class="ttm-member" value="' + esc(c.id) + '"' + (members.indexOf(c.id) >= 0 ? ' checked' : '') + '>' +
        '<span>' + esc(c.name) + '</span>' +
        (other ? '<em class="ttm-chip ttm-chip--warn">Now in ' + esc(other.targetLabel || other.groupName) + '</em>' : '') + '</label>';
    }).join('');

    el.innerHTML = '<section class="ttm-panel" aria-labelledby="ttm-h-members">' +
      '<div class="ttm-panel-head"><div><h3 id="ttm-h-members">' + (S.creating ? 'Create a group' : 'Classes in ' + esc(g ? (g.targetLabel || g.groupName) : 'this group')) + '</h3>' +
      '<p>' + (S.creating ? 'Name the group and tick the classes that follow the same timetable.' : 'Tick the classes that follow this timetable. A class can be in one group at a time.') + '</p></div>' +
      '<div class="ttm-linkrow"><button type="button" class="ttm-link" id="ttm-all">All</button><span>·</span><button type="button" class="ttm-link" id="ttm-none">None</button></div></div>' +
      '<div class="ttm-panel-body">' +
        (S.creating ? '<label class="ttm-field ttm-field--wide"><span>Group name</span><input type="text" id="ttm-group-name" maxlength="40" placeholder="e.g. Nursery"></label>' : '') +
        '<div class="ttm-checks">' + rows + '</div>' +
      '</div>' +
      '<div class="ttm-panel-foot"><span id="ttm-member-count"></span>' +
        '<div class="ttm-actions">' +
          (!S.creating && g ? '<button type="button" class="btn btn-secondary" id="ttm-del-group">Delete group</button>' : '') +
          (S.creating && S.all.groupDocs.length ? '<button type="button" class="btn btn-secondary" id="ttm-cancel-new">Cancel</button>' : '') +
          '<button type="button" class="btn" id="ttm-save-members">' + (S.creating ? 'Create group' : 'Save classes') + '</button>' +
        '</div></div></section>';

    function count() {
      var n = el.querySelectorAll('.ttm-member:checked').length;
      $('ttm-member-count').textContent = n + ' class' + (n === 1 ? '' : 'es') + ' selected';
    }
    el.querySelectorAll('.ttm-member').forEach(function (cb) { cb.addEventListener('change', count); });
    $('ttm-all').addEventListener('click', function () { el.querySelectorAll('.ttm-member').forEach(function (cb) { cb.checked = true; }); count(); });
    $('ttm-none').addEventListener('click', function () { el.querySelectorAll('.ttm-member').forEach(function (cb) { cb.checked = false; }); count(); });
    $('ttm-save-members').addEventListener('click', saveMembers);
    var del = $('ttm-del-group'); if (del) del.addEventListener('click', deleteGroup);
    var cancel = $('ttm-cancel-new'); if (cancel) cancel.addEventListener('click', function () {
      S.creating = false; if (!S.groupId && S.all.groupDocs.length) S.groupId = S.all.groupDocs[0]._id;
      renderTarget(); renderMembers(); renderEditor(); renderSaved();
    });
    count();
  }

  /* Writes one group and takes its classes out of any other group (a class sits in one group). */
  async function writeGroup(name, classIds) {
    var docId = TT.groupDocId(name);
    var names = classIds.map(function (id) { var c = classById(id); return c ? c.name : id; });
    var batch = db().batch();
    batch.set(db().collection(TT.COL_GROUP).doc(docId), {
      targetScope: 'group', targetLabel: name, groupName: name,
      classIds: classIds, classNames: names,
      updatedAt: FV().serverTimestamp()
    }, { merge: true });
    S.all.groupDocs.forEach(function (g) {
      if (g._id === docId) return;
      var keep = (g.classIds || []).filter(function (id) { return classIds.indexOf(id) < 0; });
      if (keep.length !== (g.classIds || []).length) {
        batch.set(db().collection(TT.COL_GROUP).doc(g._id), {
          classIds: keep, classNames: keep.map(function (id) { var c = classById(id); return c ? c.name : id; })
        }, { merge: true });
      }
    });
    await batch.commit();
  }

  async function saveMembers() {
    var checked = Array.prototype.map.call(document.querySelectorAll('.ttm-member:checked'), function (cb) { return cb.value; });
    var name;
    if (S.creating) {
      name = ($('ttm-group-name').value || '').trim();
      if (!name || !TT.slug(name)) { toast('Type a name for the group first.', 'warning'); return; }
      if (groupById(TT.groupDocId(name))) { toast('A group with that name already exists.', 'warning'); return; }
    } else {
      var g = groupById(S.groupId); if (!g) return;
      name = g.targetLabel || g.groupName;
    }
    if (!checked.length) { toast('Tick at least one class.', 'warning'); return; }

    var btn = $('ttm-save-members'); btn.disabled = true;
    try {
      await writeGroup(name, checked);
      await loadTimetables();
      S.groupId = TT.groupDocId(name); S.creating = false;
      toast('Group "' + name + '" saved with ' + checked.length + ' class' + (checked.length === 1 ? '' : 'es') + '.', 'success');
      renderAll();
    } catch (err) {
      console.error('[timetable] save group', err);
      toast(failMsg(err, 'Could not save the group.'), 'danger');
      btn.disabled = false;
    }
  }

  async function deleteGroup() {
    var g = groupById(S.groupId); if (!g) return;
    var n = Object.keys(g.timetables || {}).length;
    if (!window.confirm('Delete the group "' + (g.targetLabel || g.groupName) + '"?\n\n' +
        (n ? 'Its ' + n + ' saved timetable' + (n === 1 ? '' : 's') + ' will be deleted too. ' : '') +
        'The classes keep any timetable of their own.')) return;
    try {
      await db().collection(TT.COL_GROUP).doc(g._id).delete();
      await loadTimetables();
      S.groupId = S.all.groupDocs.length ? S.all.groupDocs[0]._id : '';
      if (!S.groupId) { S.scope = 'class'; }
      toast('Group deleted.', 'success');
      renderAll();
    } catch (err) { console.error(err); toast(failMsg(err, 'Could not delete the group.'), 'danger'); }
  }

  /* ═══════════════ editor ═══════════════ */

  function draftKey() {
    var t = target();
    return 'fahmid_tt_draft::' + (t ? t.col + '::' + t.docId : 'none') + '::' + S.week;
  }
  function saveDraft() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(function () {
      try {
        var note = $('ttm-note') ? $('ttm-note').value : '';
        localStorage.setItem(draftKey(), JSON.stringify({ periods: readPeriods(), note: note, exam: examTicked(), savedAt: Date.now() }));
        var st = $('ttm-draft'); if (st) st.textContent = 'Draft autosaved ' + new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
      } catch (e) { /* storage unavailable */ }
    }, 400);
  }
  function loadDraft() {
    try {
      var raw = localStorage.getItem(draftKey()); if (!raw) return null;
      var p = JSON.parse(raw);
      return p && Array.isArray(p.periods) && p.periods.length ? p : null;
    } catch (e) { return null; }
  }
  function clearDraft() { try { localStorage.removeItem(draftKey()); } catch (e) {} }

  function parseTimeParts(t) {
    var m = String(t || '').replace(/\s*[–—−\-]\s*/g, '-').match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);
    if (!m) return ['', ''];
    var p = function (x) { return String(+x).padStart(2, '0'); };
    return [p(m[1]) + ':' + m[2], p(m[3]) + ':' + m[4]];
  }

  function rowHtml(p) {
    var parts = parseTimeParts(p.time);
    var special = TT.isSpecialRow(p);
    var cells = DAY_KEYS.map(function (dk, i) {
      return '<td class="ttm-daycell' + (i >= 5 ? ' ttm-wk' : '') + (i === S.day ? ' is-shown' : '') + '" data-d="' + i + '"' + TT.toneStyle(p[dk]) + '>' +
        '<input class="ttm-in" data-field="' + dk + '" list="ttm-subjects" title="' + esc(p[dk] || '') + '" value="' + esc(p[dk] || '') + '" placeholder="Subject" aria-label="' + esc(TT.DAY_LONG[i]) + '"></td>';
    }).join('');
    return '<tr data-row class="' + (special ? 'is-special' : '') + '">' +
      '<td class="ttm-timecell"><input type="hidden" class="ttm-t-hidden" value="' + esc(p.time || '') + '">' +
        '<div class="ttm-timepick"><input type="time" class="ttm-t-start" value="' + esc(parts[0]) + '" aria-label="Start time">' +
        '<input type="time" class="ttm-t-end" value="' + esc(parts[1]) + '" aria-label="End time"></div></td>' +
      cells +
      '<td class="ttm-specialcell" colspan="' + (S.weekend ? 7 : 5) + '">' + esc(special ? TT.bandName(p) : '') + '</td>' +
      '<td class="ttm-rmcell"><button type="button" class="ttm-rm" title="Remove period" aria-label="Remove period"><i data-lucide="x"></i></button></td></tr>';
  }

  function readPeriods() {
    var out = [];
    document.querySelectorAll('#ttm-body tr[data-row]').forEach(function (tr) {
      var o = {};
      var hidden = tr.querySelector('.ttm-t-hidden');
      var s = tr.querySelector('.ttm-t-start').value, e = tr.querySelector('.ttm-t-end').value;
      o.time = (s && e) ? s + ' – ' + e : (hidden ? hidden.value.trim() : '') || s || e || '';
      DAY_KEYS.forEach(function (dk) {
        var inp = tr.querySelector('input[data-field="' + dk + '"]');
        o[dk] = inp ? inp.value.trim() : '';
      });
      if (o.time || DAY_KEYS.some(function (k) { return o[k]; })) out.push(o);
    });
    return out;
  }

  function appendRow(p) {
    var body = $('ttm-body'); if (!body) return;
    var tmp = document.createElement('tbody');
    tmp.innerHTML = rowHtml(p);
    body.appendChild(tmp.firstElementChild);
    refreshIcons();
    saveDraft();
  }

  function renderEditor() {
    var el = $('ttm-editor');
    if (!el) return;
    var t = target();
    if (!t) {
      el.innerHTML = S.scope === 'group' && S.creating ? '' :
        '<section class="ttm-panel">' + AdminUI.emptyState({
          art: 'calendar', compact: true, flush: true,
          title: 'Choose a ' + (S.scope === 'group' ? 'group' : 'class') + ' above',
          desc: 'The timetable editor appears here.'
        }) + '</section>';
      return;
    }

    var isPermanent = S.week === 'permanent';
    var thisWeek = TT.isoWeekKey();
    var isThisWeek = S.week === thisWeek;
    var monday = isPermanent ? TT.weekMonday(new Date()) : TT.mondayForWeekKey(S.week);
    var weekLabel = isPermanent ? 'Permanent timetable' : TT.weekRangeLabel(monday);

    var periods = TT.defaultPeriods(), note = '', hasSaved = false;
    var saved = t.data && t.data.timetables && t.data.timetables[S.week];
    if (saved && Array.isArray(saved.periods) && saved.periods.length) { periods = saved.periods; note = saved.note || ''; hasSaved = true; }

    var draft = loadDraft();
    var draftRestored = false;
    var exam = !!(saved && saved.exam);
    if (draft) { periods = draft.periods; note = draft.note || ''; exam = !!draft.exam; draftRestored = true; }

    S.weekend = TT.hasWeekendLessons(periods);
    var lastDay = S.weekend ? 6 : 4;
    var today = (new Date().getDay() + 6) % 7;
    if (S.day == null || S.day > lastDay) S.day = today <= lastDay ? today : 0;

    var dayDates = DAY_KEYS.map(function (_, i) {
      var dt = new Date(monday); dt.setDate(monday.getDate() + i);
      return dt.getDate() + ' ' + dt.toLocaleDateString('en-GB', { month: 'short' });
    });
    var heads = DAY_SHORT.map(function (d, i) {
      return '<th scope="col" class="' + (i >= 5 ? 'ttm-wk' : '') + '">' + esc(d) + (isPermanent ? '' : '<small>' + esc(dayDates[i]) + '</small>') + '</th>';
    }).join('');

    var covers = '';
    if (S.scope === 'group') {
      var g = t.data || {};
      var names = (g.classIds || []).map(function (id) { var c = classById(id); return c ? c.name : ''; }).filter(Boolean);
      covers = names.length ? 'Shown to ' + esc(TT.listText(names)) + '.' : 'No classes are in this group yet. Tick some above.';
    } else {
      var grp = groupOf(t.docId);
      covers = grp ? 'This overrides the "' + esc(grp.targetLabel || grp.groupName) + '" group timetable for this class.' : 'This class has no group.';
    }

    el.innerHTML = '<section class="ttm-panel ttm-editor" aria-labelledby="ttm-h-edit">' +
      '<div class="ttm-panel-head"><div>' +
        '<h3 id="ttm-h-edit">' + esc(t.label) + ' · ' + esc(weekLabel) + '</h3>' +
        '<p>' + (isPermanent ? 'Pupils see this every week unless a week-specific timetable exists. Week-specific always wins.' :
                 isThisWeek ? 'This is the week pupils see right now.' : esc(S.week) + ', not yet current.') + '</p></div>' +
        '<div class="ttm-export"><button type="button" class="btn btn-secondary btn-small" id="ttm-pdf"><i data-lucide="download"></i>Download PDF</button>' +
        '<button type="button" class="btn btn-secondary btn-small" id="ttm-print"><i data-lucide="printer"></i>Print</button></div></div>' +
      '<div class="ttm-panel-body">' +
        '<p class="ttm-covers">' + covers + '</p>' +
        (draftRestored ? '<div class="ttm-alert"><span><strong>Unsaved changes restored.</strong> These edits were kept on this device and are not saved yet. Press <strong>Save</strong> to keep them, or discard them.</span>' +
          '<button type="button" class="btn btn-secondary btn-small" id="ttm-discard">Discard draft</button></div>' : '') +
        (isPermanent ? '' : '<label class="ttm-check ttm-exam"><input type="checkbox" id="ttm-exam"' + (exam ? ' checked' : '') + '><span>This is an exam timetable. Enter each paper in its period; pupils see it instead of the usual lessons.</span></label>') +
        '<div class="ttm-days" role="tablist" aria-label="Day being edited">' + DAY_SHORT.map(function (d, i) {
          return '<button type="button" role="tab" data-day="' + i + '" aria-selected="' + (i === S.day) + '"' + (i >= 5 && !S.weekend ? ' hidden' : '') + '>' + d + '</button>';
        }).join('') + '</div>' +
        '<div class="ttm-gridwrap"><table class="ttm-table ' + (S.weekend ? 'has-weekend' : 'no-weekend') + '" id="ttm-table">' +
          '<thead><tr><th class="ttm-timehead" scope="col">Time</th>' + heads + '<th class="ttm-rmhead" aria-label="Remove"></th></tr></thead>' +
          '<tbody id="ttm-body">' + periods.map(rowHtml).join('') + '</tbody></table></div>' +
        '<div class="ttm-addrow">' +
          '<button type="button" class="btn btn-secondary btn-small" id="ttm-add-period">Add period</button>' +
          '<button type="button" class="btn btn-secondary btn-small" id="ttm-add-break">Add break</button>' +
          '<button type="button" class="btn btn-secondary btn-small" id="ttm-add-lunch">Add lunch</button>' +
          '<label class="ttm-toggle"><input type="checkbox" id="ttm-weekend"' + (S.weekend ? ' checked' : '') + '><span>Show Saturday and Sunday</span></label>' +
        '</div>' +
        '<label class="ttm-field ttm-field--wide"><span>Optional note <small>shown under the timetable</small></span>' +
          '<input type="text" id="ttm-note" maxlength="200" placeholder="e.g. Assembly at 7:45 on Mondays. Bring PE kit on Wednesdays." value="' + esc(note) + '"></label>' +
      '</div>' +
      '<div class="ttm-panel-foot"><span id="ttm-draft" class="ttm-draft"></span><div class="ttm-actions">' +
        (hasSaved ? '<button type="button" class="btn btn-secondary" id="ttm-delete">' + (isPermanent ? 'Delete permanent' : 'Delete this week') + '</button>' : '') +
        '<button type="button" class="btn btn-secondary" id="ttm-reset">Reset to defaults</button>' +
        '<button type="button" class="btn" id="ttm-save">' + (isPermanent ? 'Save permanent timetable' : 'Save timetable') + '</button>' +
      '</div></div></section>';

    var body = $('ttm-body');
    function sync(e) {
      var tr = e.target.closest && e.target.closest('tr[data-row]');
      if (tr && (e.target.classList.contains('ttm-t-start') || e.target.classList.contains('ttm-t-end'))) {
        var s = tr.querySelector('.ttm-t-start').value, en = tr.querySelector('.ttm-t-end').value;
        tr.querySelector('.ttm-t-hidden').value = (s && en) ? s + ' – ' + en : (s || en || '');
      }
      /* merge a row into a single Break / Lunch band once the typing is finished */
      if (tr && e.type === 'change' && e.target.dataset && e.target.dataset.field) {
        var row = {};
        DAY_KEYS.forEach(function (dk) { var i = tr.querySelector('input[data-field="' + dk + '"]'); row[dk] = i ? i.value : ''; });
        var band = TT.isSpecialRow(row);
        tr.classList.toggle('is-special', !!band);
        if (band) tr.querySelector('.ttm-specialcell').textContent = TT.bandName(row);
      }
      if (e.target.dataset && e.target.dataset.field) {
        var td = e.target.parentNode, val = e.target.value;
        td.removeAttribute('style');
        if (TT.cellHasEvent(val) && !TT.breakKind(val)) {
          var tone = TT.subjectTone(val);
          td.style.setProperty('--s-tint', tone.tint);
          td.style.setProperty('--s-ink', tone.ink);
        }
        e.target.title = val;
      }
      saveDraft();
    }
    body.addEventListener('input', sync);
    body.addEventListener('change', sync);
    body.addEventListener('click', function (e) {
      if (e.target.closest('.ttm-rm')) { e.target.closest('tr').remove(); saveDraft(); }
    });
    $('ttm-note').addEventListener('input', saveDraft);
    if ($('ttm-exam')) $('ttm-exam').addEventListener('change', saveDraft);
    $('ttm-add-period').addEventListener('click', function () { appendRow(TT.blankRow('')); });
    $('ttm-add-break').addEventListener('click', function () { appendRow(TT.blankRow('', 'BREAK')); });
    $('ttm-add-lunch').addEventListener('click', function () { appendRow(TT.blankRow('', 'LUNCH')); });
    $('ttm-weekend').addEventListener('change', function (e) {
      var on = e.target.checked;
      S.weekend = on;
      $('ttm-table').classList.toggle('no-weekend', !on);
      $('ttm-table').classList.toggle('has-weekend', on);
      el.querySelectorAll('.ttm-specialcell').forEach(function (td) { td.colSpan = on ? 7 : 5; });
      el.querySelectorAll('.ttm-days [data-day]').forEach(function (b) { if (+b.getAttribute('data-day') >= 5) b.hidden = !on; });
      if (!on && S.day > 4) showDay(0);
    });
    function showDay(i) {
      S.day = i;
      el.querySelectorAll('.ttm-days [data-day]').forEach(function (b) { b.setAttribute('aria-selected', String(+b.getAttribute('data-day') === i)); });
      el.querySelectorAll('.ttm-daycell').forEach(function (td) { td.classList.toggle('is-shown', +td.getAttribute('data-d') === i); });
    }
    el.querySelectorAll('.ttm-days [data-day]').forEach(function (b) { b.addEventListener('click', function () { showDay(+b.getAttribute('data-day')); }); });
    $('ttm-pdf').addEventListener('click', function () { exportEditor('pdf', this); });
    $('ttm-print').addEventListener('click', function () { exportEditor('print', this); });
    $('ttm-save').addEventListener('click', saveTimetable);
    $('ttm-reset').addEventListener('click', function () {
      $('ttm-body').innerHTML = TT.defaultPeriods().map(rowHtml).join('');
      $('ttm-note').value = ''; refreshIcons(); saveDraft();
    });
    var d = $('ttm-delete'); if (d) d.addEventListener('click', function () { deleteWeek(S.week); });
    var dd = $('ttm-discard'); if (dd) dd.addEventListener('click', function () { clearDraft(); renderEditor(); });
    if (draftRestored) { var st = $('ttm-draft'); if (st) st.textContent = 'Draft restored'; }
    refreshIcons();
  }

  async function saveTimetable() {
    var t = target(); if (!t) { toast('Choose a class or group first.', 'warning'); return; }
    var periods = readPeriods();
    if (!periods.length) { toast('Add at least one period before saving.', 'warning'); return; }
    var bad = periods.find(function (p) { return !TT.parseRange(p.time); });
    if (bad) {
      toast('Every row needs a start and end time. Check the row' + (bad.time ? ' "' + bad.time + '"' : 's with no time') + '.', 'warning');
      return;
    }
    if (S.scope === 'group' && !((t.data && t.data.classIds) || []).length) {
      if (!window.confirm('No classes are in this group yet, so nobody will see this timetable. Save it anyway?')) return;
    }

    var isPermanent = S.week === 'permanent';
    var note = ($('ttm-note').value || '').trim();
    var btn = $('ttm-save'); btn.disabled = true; var label = btn.textContent; btn.textContent = 'Saving…';

    var base = S.scope === 'class'
      ? { targetScope: 'class', targetLabel: t.label, classId: t.docId, className: t.label }
      : { targetScope: 'group', targetLabel: t.label, groupName: t.label };
    var tts = {}; tts[S.week] = { periods: periods, note: note, exam: !isPermanent && examTicked(), isPermanent: isPermanent, savedAt: FV().serverTimestamp() };

    try {
      await db().collection(t.col).doc(t.docId).set(Object.assign({}, base, { timetables: tts, updatedAt: FV().serverTimestamp() }), { merge: true });
      clearDraft();
      toast((isPermanent ? 'Permanent timetable' : 'Timetable for ' + S.week) + ' saved for ' + t.label + '.', 'success');
      await loadTimetables();
      renderEditor(); renderSaved(); renderCoverage();
    } catch (err) {
      console.error('[timetable] save', err);
      toast(failMsg(err, 'Could not save the timetable.'), 'danger');
      btn.disabled = false; btn.textContent = label;
    }
  }

  async function deleteWeek(weekKey) {
    var t = target(); if (!t) return;
    var isP = weekKey === 'permanent';
    if (!window.confirm('Delete ' + (isP ? 'the permanent timetable' : 'the timetable for ' + TT.weekRangeLabel(TT.mondayForWeekKey(weekKey))) + ' for ' + t.label + '?\n\nThis cannot be undone.')) return;
    try {
      var snap = await db().collection(t.col).doc(t.docId).get();
      var tts = Object.assign({}, ((snap.data() || {}).timetables) || {});
      delete tts[weekKey];
      await db().collection(t.col).doc(t.docId).update({ timetables: tts, updatedAt: FV().serverTimestamp() });
      try { localStorage.removeItem('fahmid_tt_draft::' + t.col + '::' + t.docId + '::' + weekKey); } catch (e) {}
      toast('Timetable deleted.', 'success');
      await loadTimetables();
      renderEditor(); renderSaved(); renderCoverage();
    } catch (err) { console.error(err); toast(failMsg(err, 'Could not delete the timetable.'), 'danger'); }
  }

  /* ═══════════════ saved list ═══════════════ */

  function renderSaved() {
    var el = $('ttm-saved'); if (!el) return;
    var t = target();
    var tts = (t && t.data && t.data.timetables) || {};
    var keys = Object.keys(tts).filter(function (k) { return tts[k] && Array.isArray(tts[k].periods); });
    if (!t) { el.innerHTML = '<p class="ttm-muted">Choose a class or group above.</p>'; return; }
    if (!keys.length) { el.innerHTML = '<p class="ttm-muted">Nothing saved yet for ' + esc(t.label) + '.</p>'; return; }

    var thisWeek = TT.isoWeekKey();
    var weekKeys = keys.filter(function (k) { return k !== 'permanent'; }).sort().reverse();
    var ordered = keys.indexOf('permanent') >= 0 ? ['permanent'].concat(weekKeys) : weekKeys;

    el.innerHTML = ordered.map(function (wk) {
      var tt = tts[wk], isP = wk === 'permanent', cur = wk === thisWeek;
      var lessons = tt.periods.filter(function (p) { return !TT.isSpecialRow(p) && DAY_KEYS.some(function (k) { return TT.cellHasEvent(p[k]); }); }).length;
      var name = isP ? 'Permanent timetable' : TT.weekRangeLabel(TT.mondayForWeekKey(wk));
      var btn = function (attr, text) { return '<button type="button" class="btn btn-secondary btn-small" data-' + attr + '="' + esc(wk) + '" aria-label="' + text + ' ' + esc(name) + '">' + text + '</button>'; };
      return '<div class="ttm-row"><div class="ttm-row-text"><strong>' + esc(name) +
        (cur ? '<span class="ttm-chip ttm-chip--solid">This week</span>' : '') + '</strong>' +
        '<small>' + lessons + ' lesson period' + (lessons === 1 ? '' : 's') + ', ' + tt.periods.length + ' rows' + (tt.note ? '. ' + esc(tt.note) : '') + '</small></div>' +
        '<div class="ttm-export">' + btn('edit', 'Edit') + btn('pdf', 'PDF') + btn('print', 'Print') + btn('del', 'Delete') + '</div></div>';
    }).join('');

    ['pdf', 'print'].forEach(function (mode) {
      el.querySelectorAll('[data-' + mode + ']').forEach(function (b) {
        b.addEventListener('click', function () {
          var wk = b.getAttribute('data-' + mode);
          runExport(mode, [sheetForTarget(wk, tts[wk])], b);
        });
      });
    });
    el.querySelectorAll('[data-edit]').forEach(function (b) {
      b.addEventListener('click', function () { S.week = b.getAttribute('data-edit'); renderTarget(); renderEditor(); var e = $('ttm-editor'); if (e) e.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    });
    el.querySelectorAll('[data-del]').forEach(function (b) { b.addEventListener('click', function () { deleteWeek(b.getAttribute('data-del')); }); });
  }

  /* ═══════════════ coverage ═══════════════ */

  function renderCoverage() {
    var el = $('ttm-cover'); if (!el) return;
    var week = TT.isoWeekKey();
    var rows = S.classes.map(function (c) {
      var r = TT.resolveFromAll(S.all, c.id, week);
      var chip = !r ? '<span class="ttm-chip ttm-chip--bad">Not set</span>'
        : r.source === 'class' ? '<span class="ttm-chip ttm-chip--solid">Own timetable</span>'
        : '<span class="ttm-chip">' + esc(r.label) + ' group</span>';
      var grp = groupOf(c.id);
      return '<tr><th scope="row">' + esc(c.name) + '</th><td>' + chip + '</td><td class="ttm-hide-sm">' + (grp ? esc(grp.targetLabel || grp.groupName) : '<span class="ttm-muted">No group</span>') + '</td>' +
        '<td class="ttm-r"><button type="button" class="ttm-link" data-cover="' + esc(c.id) + '">' + (r && r.source === 'class' ? 'Edit' : 'Give its own') + '</button></td></tr>';
    }).join('');
    el.innerHTML = '<div class="ttm-tablewrap"><table class="ttm-cover"><thead><tr><th>Class</th><th>Showing</th><th class="ttm-hide-sm">Group</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>';
    el.querySelectorAll('[data-cover]').forEach(function (b) {
      b.addEventListener('click', function () {
        S.scope = 'class'; S.creating = false; S.classId = b.getAttribute('data-cover'); S.week = 'permanent';
        renderTarget(); renderMembers(); renderEditor(); renderSaved();
        var e = $('ttm-editor'); if (e) e.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
  }

  function refreshIcons() { if (window.lucide) { try { window.lucide.createIcons(); } catch (e) {} } }
})();
