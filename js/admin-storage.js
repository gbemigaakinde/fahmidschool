/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Admin pages for Backblaze storage:
 *   1. Documents      - upload, find, download, rename and delete the school's physical documents (scans)
 *   2. Report Archive - move report cards older than 10 years out of the database into Backblaze,
 *                       and look them up, export them or put them back.
 *
 * Every action goes through the school server (worker/storage.js). This file never contacts Backblaze.
 */
'use strict';

(function () {
  var api = function () { return window.FahmidAPI; };
  var toast = function (m, t) { if (window.showToast) window.showToast(m, t || 'info'); else alert(m); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };
  var icons = function () { if (window.lucide && window.lucide.createIcons) window.lucide.createIcons(); };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  function fmtSize(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1048576).toFixed(1) + ' MB';
  }
  function fmtDate(iso) {
    if (!iso) return '-';
    var d = new Date(iso);
    return isNaN(d) ? '-' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  async function idToken() {
    var u = (window.auth && window.auth.currentUser) || (window.firebase && firebase.auth().currentUser);
    if (!u) throw new Error('Please sign in again.');
    return u.getIdToken();
  }

  /* A raw call that returns the file itself (the shared helper only handles JSON). */
  async function postForFile(path, body) {
    var res;
    try {
      res = await fetch(api().baseUrl + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + (await idToken()) },
        body: JSON.stringify(body)
      });
    } catch (e) { throw new Error('Could not reach the school server. Check your internet and try again.'); }
    if (!res.ok) {
      var msg = 'The school server had a problem. Please try again.';
      try { var j = await res.json(); if (j && j.error) msg = j.error; } catch (e) { /* keep the default */ }
      throw new Error(msg);
    }
    return res.blob();
  }

  function saveBlob(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  }

  /* Upload with a progress bar (fetch cannot report upload progress). */
  function uploadFile(file, meta, onProgress) {
    return new Promise(async function (resolve, reject) {
      var token;
      try { token = await idToken(); } catch (e) { return reject(e); }
      var qs = 'name=' + encodeURIComponent(file.name) + '&category=' + encodeURIComponent(meta.category) +
               '&description=' + encodeURIComponent(meta.description || '');
      var xhr = new XMLHttpRequest();
      xhr.open('PUT', api().baseUrl + '/storage/docs/upload?' + qs);
      xhr.setRequestHeader('Authorization', 'Bearer ' + token);
      xhr.upload.onprogress = function (e) { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
      xhr.onerror = function () { reject(new Error('Could not reach the school server. Check your internet and try again.')); };
      xhr.ontimeout = xhr.onerror;
      xhr.onload = function () {
        var j = null; try { j = JSON.parse(xhr.responseText); } catch (e) { /* not JSON */ }
        if (xhr.status >= 200 && xhr.status < 300 && j && j.ok) resolve(j);
        else reject(new Error((j && j.error) || 'The upload failed. Please try again.'));
      };
      xhr.send(file);
    });
  }

  function modal(title, bodyHtml, okLabel, onOk) {
    var wrap = document.createElement('div');
    wrap.style.cssText = 'position:fixed;inset:0;z-index:100001;background:rgba(15,23,42,.6);display:flex;align-items:center;justify-content:center;padding:16px;';
    wrap.innerHTML = '<div role="dialog" aria-modal="true" style="background:#fff;border-radius:12px;padding:20px 22px;width:100%;max-width:440px;box-shadow:0 10px 40px rgba(0,0,0,.3)">' +
      '<h3 style="margin:0 0 12px">' + esc(title) + '</h3><div id="stg-modal-body">' + bodyHtml + '</div>' +
      '<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px">' +
      '<button type="button" class="btn btn-secondary" data-x="cancel">Cancel</button>' +
      '<button type="button" class="btn btn-primary" data-x="ok">' + esc(okLabel) + '</button></div></div>';
    document.body.appendChild(wrap);
    var close = function () { wrap.remove(); };
    wrap.addEventListener('click', async function (e) {
      var x = e.target.getAttribute && e.target.getAttribute('data-x');
      if (e.target === wrap || x === 'cancel') return close();
      if (x === 'ok') {
        e.target.disabled = true;
        try { if (await onOk(wrap) !== false) close(); } finally { e.target.disabled = false; }
      }
    });
    return wrap;
  }

  /* ═══════════════════════════ 1. DOCUMENTS ═══════════════════════════ */

  var D = { docs: [], categories: [], maxMB: 50, types: [], busy: false };

  function docsShell() {
    return '' +
    '<div class="section-top-bar"><div class="section-title-block">' +
      '<h1>School Documents</h1>' +
      '<p class="section-description">Scan and store the school\'s physical documents safely. Only admins can see, download or delete them.</p>' +
    '</div></div>' +
    '<div class="form-container" style="margin-bottom:1rem">' +
      '<div class="form-row" style="display:flex;gap:12px;flex-wrap:wrap">' +
        '<div class="form-group" style="flex:2 1 16rem"><label for="doc-files">Files</label>' +
          '<input type="file" id="doc-files" multiple>' +
          '<small id="doc-limits"></small></div>' +
        '<div class="form-group" style="flex:1 1 12rem"><label for="doc-category">Category</label><select id="doc-category"></select></div>' +
      '</div>' +
      '<div class="form-group"><label for="doc-desc">Description (optional)</label>' +
        '<input type="text" id="doc-desc" maxlength="300" placeholder="e.g. Land title deed, 2009 certified copy"></div>' +
      '<button type="button" class="btn btn-primary" id="doc-upload-btn">Upload</button>' +
      '<div id="doc-progress" style="margin-top:10px"></div>' +
    '</div>' +
    '<div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:.75rem">' +
      '<input type="search" id="doc-search" placeholder="Search by name or description" style="flex:2 1 14rem">' +
      '<select id="doc-filter" style="flex:1 1 10rem"></select>' +
    '</div>' +
    '<div class="table-container"><table class="responsive-table"><thead><tr>' +
      '<th>Name</th><th>Category</th><th>Size</th><th>Uploaded</th><th>Actions</th>' +
    '</tr></thead><tbody id="doc-tbody"><tr><td colspan="5" class="table-loading">Loading…</td></tr></tbody></table></div>';
  }

  function renderDocs() {
    var q = (document.getElementById('doc-search').value || '').trim().toLowerCase();
    var cat = document.getElementById('doc-filter').value;
    var rows = D.docs.filter(function (d) {
      return (!cat || d.category === cat) && (!q || (d.name + ' ' + d.description).toLowerCase().indexOf(q) !== -1);
    });
    var tb = document.getElementById('doc-tbody');
    if (!rows.length) {
      tb.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:16px;color:#64748b">' +
        (D.docs.length ? 'No documents match your search.' : 'No documents stored yet. Upload your first one above.') + '</td></tr>';
      return;
    }
    var canView = { pdf: 1, jpg: 1, jpeg: 1, png: 1, webp: 1 };
    tb.innerHTML = rows.map(function (d) {
      return '<tr data-id="' + esc(d.id) + '">' +
        '<td data-label="Name"><strong>' + esc(d.name) + '</strong>' +
          (d.description ? '<br><small style="color:#64748b">' + esc(d.description) + '</small>' : '') + '</td>' +
        '<td data-label="Category">' + esc(d.category) + '</td>' +
        '<td data-label="Size">' + fmtSize(d.size) + '</td>' +
        '<td data-label="Uploaded">' + fmtDate(d.uploadedAt) + (d.uploadedByName ? '<br><small style="color:#64748b">' + esc(d.uploadedByName) + '</small>' : '') + '</td>' +
        '<td data-label="Actions"><div style="display:flex;gap:6px;flex-wrap:wrap">' +
          (canView[d.ext] ? '<button type="button" class="btn btn-secondary btn-small" data-act="view">View</button>' : '') +
          '<button type="button" class="btn btn-primary btn-small" data-act="download">Download</button>' +
          '<button type="button" class="btn btn-secondary btn-small" data-act="edit">Edit</button>' +
          '<button type="button" class="btn btn-danger btn-small" data-act="delete">Delete</button>' +
        '</div></td></tr>';
    }).join('');
  }

  async function refreshDocs() {
    try {
      var r = await api().post('/storage/docs/list', {});
      D.docs = r.documents || []; D.categories = r.categories || []; D.maxMB = r.maxMB || 50; D.types = r.types || [];
      var sel = document.getElementById('doc-category');
      sel.innerHTML = D.categories.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');
      document.getElementById('doc-filter').innerHTML = '<option value="">All categories</option>' +
        D.categories.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');
      document.getElementById('doc-limits').textContent = 'Up to ' + D.maxMB + ' MB each. Allowed: ' + D.types.join(', ') + '.';
      renderDocs();
    } catch (e) {
      document.getElementById('doc-tbody').innerHTML = '<tr><td colspan="5" style="color:#b91c1c;padding:16px">' + esc(e.message) + '</td></tr>';
    }
  }

  async function doUpload() {
    if (D.busy) return;
    var input = document.getElementById('doc-files');
    var files = Array.prototype.slice.call(input.files || []);
    if (!files.length) return toast('Choose at least one file first.', 'warning');
    var category = document.getElementById('doc-category').value;
    var description = document.getElementById('doc-desc').value;
    var box = document.getElementById('doc-progress');
    var btn = document.getElementById('doc-upload-btn');

    // Check everything first, so one bad file does not waste a long upload of the others.
    var bad = [];
    files.forEach(function (f) {
      var ext = (f.name.split('.').pop() || '').toLowerCase();
      if (D.types.indexOf(ext) === -1) bad.push('"' + f.name + '": file type not allowed');
      else if (f.size === 0) bad.push('"' + f.name + '": the file is empty');
      else if (f.size > D.maxMB * 1048576) bad.push('"' + f.name + '": larger than ' + D.maxMB + ' MB');
    });
    if (bad.length) { box.innerHTML = '<div style="color:#b91c1c">' + bad.map(esc).join('<br>') + '</div>'; return; }

    D.busy = true; btn.disabled = true;
    var ok = 0, failed = [];
    box.innerHTML = files.map(function (f, i) {
      return '<div style="margin:4px 0"><span>' + esc(f.name) + '</span> <small id="doc-st-' + i + '" style="color:#64748b">waiting</small></div>';
    }).join('');
    for (var i = 0; i < files.length; i++) {
      var st = document.getElementById('doc-st-' + i);
      try {
        st.textContent = 'uploading 0%';
        await uploadFile(files[i], { category: category, description: description }, (function (el) {
          return function (p) { el.textContent = 'uploading ' + Math.round(p * 100) + '%'; };
        })(st));
        st.textContent = 'done'; st.style.color = '#15803d'; ok++;
      } catch (e) {
        st.textContent = 'failed: ' + e.message; st.style.color = '#b91c1c'; failed.push(files[i].name);
      }
    }
    D.busy = false; btn.disabled = false;
    if (ok) { toast(ok + ' file' + (ok > 1 ? 's' : '') + ' uploaded.', 'success'); await refreshDocs(); }
    if (!failed.length) { input.value = ''; document.getElementById('doc-desc').value = ''; }
  }

  async function docAction(act, id) {
    var d = D.docs.find(function (x) { return x.id === id; });
    if (!d) return;
    if (act === 'download' || act === 'view') {
      var win = act === 'view' ? window.open('', '_blank') : null;   // opened now so the browser does not block it
      try {
        toast(act === 'view' ? 'Opening…' : 'Preparing download…', 'info');
        var blob = await postForFile('/storage/docs/download', { id: id, inline: act === 'view' });
        if (act === 'view') { if (win) win.location = URL.createObjectURL(blob); else saveBlob(blob, d.name); }
        else saveBlob(blob, d.name);
      } catch (e) { if (win) win.close(); toast(e.message, 'danger'); }
    } else if (act === 'delete') {
      if (!confirm('Delete "' + d.name + '" permanently?\n\nThis cannot be undone.')) return;
      try { await api().post('/storage/docs/delete', { id: id }); toast('Document deleted.', 'success'); await refreshDocs(); }
      catch (e) { toast(e.message, 'danger'); }
    } else if (act === 'edit') {
      var base = d.name.replace(/\.[^.]+$/, '');
      modal('Edit document',
        '<div class="form-group"><label>Name (without ".' + esc(d.ext) + '")</label><input type="text" id="stg-name" maxlength="190" value="' + esc(base) + '"></div>' +
        '<div class="form-group"><label>Category</label><select id="stg-cat">' + D.categories.map(function (c) {
          return '<option' + (c === d.category ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></div>' +
        '<div class="form-group"><label>Description</label><input type="text" id="stg-desc" maxlength="300" value="' + esc(d.description) + '"></div>',
        'Save', async function (m) {
          try {
            await api().post('/storage/docs/update', {
              id: id, name: m.querySelector('#stg-name').value.trim() + '.' + d.ext,
              category: m.querySelector('#stg-cat').value, description: m.querySelector('#stg-desc').value
            });
            toast('Saved.', 'success'); await refreshDocs();
          } catch (e) { toast(e.message, 'danger'); return false; }
        });
    }
  }

  window.loadDocumentsSection = async function () {
    var el = document.getElementById('documents');
    if (!el) return;
    if (!el.dataset.ready) {
      el.innerHTML = docsShell(); el.dataset.ready = '1';
      document.getElementById('doc-upload-btn').addEventListener('click', doUpload);
      document.getElementById('doc-search').addEventListener('input', renderDocs);
      document.getElementById('doc-filter').addEventListener('change', renderDocs);
      document.getElementById('doc-tbody').addEventListener('click', function (e) {
        var b = e.target.closest('button[data-act]'); if (!b) return;
        var tr = b.closest('tr'); docAction(b.getAttribute('data-act'), tr.getAttribute('data-id'));
      });
    }
    await refreshDocs(); icons();
  };

  /* ═══════════════════════════ 2. REPORT ARCHIVE ═══════════════════════════ */

  var A = { running: false, stop: false };

  function archiveShell() {
    return '' +
    '<div class="section-top-bar"><div class="section-title-block">' +
      '<h1>Report Archive</h1>' +
      '<p class="section-description">Report cards older than 10 years can be moved out of the database into safe, low-cost storage. ' +
      'They stay fully available: pupils, the result checker and the print page still open them as before.</p>' +
    '</div></div>' +
    '<div class="form-container" style="margin-bottom:1rem">' +
      '<h3 style="margin-top:0">Move old report cards</h3>' +
      '<p style="color:#475569;margin:0 0 .75rem">Each pupil is copied to storage, read back and checked <strong>before</strong> anything is removed from the database. ' +
      'If it stops half way, just run it again: it carries on where it stopped. Keep this page open while it runs.</p>' +
      '<div id="arc-candidates">Checking for old sessions…</div>' +
      '<div id="arc-progress" style="margin-top:12px"></div>' +
    '</div>' +
    '<div class="form-container">' +
      '<h3 style="margin-top:0">Find archived report cards</h3>' +
      '<div style="display:flex;gap:12px;flex-wrap:wrap;align-items:end">' +
        '<div class="form-group" style="flex:1 1 12rem;margin:0"><label for="arc-session">Session</label><select id="arc-session"></select></div>' +
        '<div class="form-group" style="flex:2 1 14rem;margin:0"><label for="arc-search">Search name or admission number</label><input type="search" id="arc-search"></div>' +
        '<button type="button" class="btn btn-primary" id="arc-load">Show</button>' +
      '</div>' +
      '<div class="table-container" style="margin-top:12px"><table class="responsive-table"><thead><tr>' +
        '<th>Pupil</th><th>Admission No.</th><th>Class</th><th>Terms</th><th>Actions</th>' +
      '</tr></thead><tbody id="arc-tbody"><tr><td colspan="5" style="text-align:center;padding:16px;color:#64748b">Choose a session and press Show.</td></tr></tbody></table></div>' +
    '</div>';
  }

  /* Class average and position, asked from the school server at a pace it accepts (it allows about 60 a minute). */
  var lastStats = 0;
  async function pacedStats(pupilId, session, term) {
    for (var attempt = 0; attempt < 6; attempt++) {
      var wait = 1100 - (Date.now() - lastStats);
      if (wait > 0) await sleep(wait);
      lastStats = Date.now();
      try {
        var r = await api().post('/results/class-stats', { pupilId: pupilId, session: session, term: term });
        return r.stats || {};
      } catch (e) {
        if (e.status === 429) { await sleep(20000); continue; }
        if (attempt >= 2) throw e;
        await sleep(2000);
      }
    }
    throw new Error('The server was too busy to work out class positions.');
  }

  /* Old terms that were never "locked" must be locked first, so the saved copy is a complete report card. */
  async function lockPupil(pupilId, session) {
    var RF = window.ReportFreeze;
    for (var i = 0; i < RF.TERMS.length; i++) {
      var term = RF.TERMS[i];
      await RF.freezePupil(pupilId, session, term, {
        force: false, source: 'archive', strictStats: true,
        statsFor: function () { return pacedStats(pupilId, session, term); }
      });
    }
  }

  function setProgress(html) { var p = document.getElementById('arc-progress'); if (p) p.innerHTML = html; }

  async function archiveSession(session) {
    if (A.running) return;
    if (!confirm('Move all ' + session + ' report cards to the archive?\n\nEach one is verified in storage before it is removed from the database. You can restore any of them later.')) return;
    A.running = true; A.stop = false;
    var done = 0, failed = [], total = 0;
    var render = function (msg) {
      setProgress('<div style="padding:10px 12px;border:1px solid #cbd5e1;border-radius:8px">' +
        '<div><strong>' + esc(session) + '</strong>: ' + done + ' of ' + total + ' pupils moved' + (failed.length ? ', ' + failed.length + ' need attention' : '') + '</div>' +
        '<div style="height:8px;background:#e2e8f0;border-radius:4px;margin:8px 0"><div style="height:8px;border-radius:4px;background:#16a34a;width:' + (total ? Math.round(done / total * 100) : 0) + '%"></div></div>' +
        '<small style="color:#64748b">' + esc(msg || '') + '</small> ' +
        '<button type="button" class="btn btn-secondary btn-small" id="arc-stop">Stop</button>' +
        (failed.length ? '<div style="color:#b91c1c;margin-top:8px;font-size:.9em">' + failed.slice(-8).map(function (f) { return esc(f); }).join('<br>') + '</div>' : '') +
        '</div>');
      var s = document.getElementById('arc-stop'); if (s) s.onclick = function () { A.stop = true; s.disabled = true; };
    };
    try {
      render('Looking up pupils…');
      var plan = await api().post('/storage/archive/plan', { session: session });
      var ids = plan.pupilIds || [], batchMax = plan.batchMax || 5;
      total = ids.length;
      if (!total) { setProgress('<div style="color:#15803d">Nothing left to move for ' + esc(session) + '.</div>'); return; }
      render('Starting…');

      for (var i = 0; i < ids.length && !A.stop; i += batchMax) {
        var batch = ids.slice(i, i + batchMax), ready = [];
        for (var j = 0; j < batch.length && !A.stop; j++) {
          render('Preparing pupil ' + (i + j + 1) + ' of ' + total + '…');
          try { await lockPupil(batch[j], session); ready.push(batch[j]); }
          catch (e) { failed.push(batch[j] + ': could not prepare (' + (e.message || e) + ')'); }
        }
        if (!ready.length) continue;
        render('Moving pupils ' + (i + 1) + '–' + Math.min(i + batchMax, total) + '…');
        var r;
        for (var attempt = 0; ; attempt++) {
          try { r = await api().post('/storage/archive/run', { session: session, pupilIds: ready }); break; }
          catch (e) {
            if (attempt >= 3 || e.status === 403 || e.status === 400) throw e;
            await sleep(3000 * (attempt + 1));
          }
        }
        (r.results || []).forEach(function (x) {
          if (x.status === 'archived' || x.status === 'nothing') done++;
          else failed.push(x.pupilId + ': ' + (x.status === 'needs_lock' ? 'report not locked for ' + (x.terms || []).join(', ') : (x.error || x.status)));
        });
        render('');
      }
      setProgress('<div style="padding:10px 12px;border:1px solid ' + (failed.length ? '#fca5a5' : '#86efac') + ';border-radius:8px">' +
        (A.stop ? 'Stopped. ' : 'Finished. ') + '<strong>' + done + '</strong> of ' + total + ' pupils moved for ' + esc(session) + '.' +
        (failed.length ? '<br><span style="color:#b91c1c">' + failed.length + ' could not be moved and were left untouched in the database. Run it again to retry them:</span><br><small>' +
          failed.slice(0, 20).map(esc).join('<br>') + '</small>' : '') + '</div>');
      toast(A.stop ? 'Archive stopped.' : 'Archive finished.', failed.length ? 'warning' : 'success');
    } catch (e) {
      setProgress('<div style="color:#b91c1c">' + esc(e.message || e) + '</div>');
      toast(e.message || 'Archive failed.', 'danger');
    } finally {
      A.running = false;
      loadCandidates();
    }
  }

  async function loadCandidates() {
    var box = document.getElementById('arc-candidates');
    if (!box) return;
    try {
      var r = await api().post('/storage/archive/candidates', {});
      var s = r.sessions || [];
      box.innerHTML = s.length
        ? s.map(function (x) {
            return '<div style="display:flex;gap:10px;align-items:center;margin:6px 0"><strong>' + esc(x) + '</strong>' +
              '<button type="button" class="btn btn-primary btn-small" data-arc="' + esc(x) + '">Move to archive</button></div>';
          }).join('')
        : '<span style="color:#15803d">Nothing to move: no sessions older than ' + (r.minYears || 10) + ' years are left in the database.</span>';
    } catch (e) { box.innerHTML = '<span style="color:#b91c1c">' + esc(e.message) + '</span>'; }
  }

  var shown = [];
  function renderArchived() {
    var q = (document.getElementById('arc-search').value || '').trim().toLowerCase();
    var rows = shown.filter(function (x) { return !q || (x.pupilName + ' ' + x.admissionNo).toLowerCase().indexOf(q) !== -1; });
    var tb = document.getElementById('arc-tbody');
    if (!rows.length) {
      tb.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:16px;color:#64748b">' + (shown.length ? 'No match.' : 'Nothing archived for this session.') + '</td></tr>';
      return;
    }
    var session = document.getElementById('arc-session').value;
    tb.innerHTML = rows.map(function (x) {
      return '<tr data-pupil="' + esc(x.pupilId) + '">' +
        '<td data-label="Pupil"><strong>' + esc(x.pupilName || x.pupilId) + '</strong></td>' +
        '<td data-label="Admission No.">' + esc(x.admissionNo || '-') + '</td>' +
        '<td data-label="Class">' + esc(x.className || '-') + '</td>' +
        '<td data-label="Terms">' + esc((x.terms || []).join(', ') || '-') + '</td>' +
        '<td data-label="Actions"><div style="display:flex;gap:6px;flex-wrap:wrap">' +
          '<a class="btn btn-primary btn-small" target="_blank" rel="noopener" href="print-results.html?pupilId=' + encodeURIComponent(x.pupilId) + '&session=' + encodeURIComponent(session) + '">View report</a>' +
          '<button type="button" class="btn btn-secondary btn-small" data-arc-act="export">Download JSON</button>' +
          '<button type="button" class="btn btn-danger btn-small" data-arc-act="restore">Restore</button>' +
        '</div></td></tr>';
    }).join('');
  }

  async function loadArchived() {
    var session = document.getElementById('arc-session').value;
    var tb = document.getElementById('arc-tbody');
    tb.innerHTML = '<tr><td colspan="5" class="table-loading">Loading…</td></tr>';
    try { shown = (await api().post('/storage/archive/list', { session: session })).items || []; renderArchived(); }
    catch (e) { tb.innerHTML = '<tr><td colspan="5" style="color:#b91c1c;padding:16px">' + esc(e.message) + '</td></tr>'; }
  }

  async function archivedAction(act, pupilId) {
    var session = document.getElementById('arc-session').value;
    var item = shown.find(function (x) { return x.pupilId === pupilId; }) || {};
    try {
      if (act === 'export') {
        var r = await api().post('/storage/archive/export', { pupilId: pupilId, session: session });
        saveBlob(new Blob([JSON.stringify(r.archive, null, 2)], { type: 'application/json' }),
          (item.admissionNo || pupilId) + '_' + session.replace('/', '-') + '.json');
      } else if (act === 'restore') {
        if (!confirm('Put ' + (item.pupilName || 'this pupil') + '\'s ' + session + ' report cards back into the database?\n\nUse this only if you need to edit them. They will be moved to the archive again next time.')) return;
        await api().post('/storage/archive/restore', { pupilId: pupilId, session: session });
        toast('Restored to the database.', 'success'); await loadArchived(); loadCandidates();
      }
    } catch (e) { toast(e.message, 'danger'); }
  }

  window.loadReportArchiveSection = async function () {
    var el = document.getElementById('report-archive');
    if (!el) return;
    if (!el.dataset.ready) {
      el.innerHTML = archiveShell(); el.dataset.ready = '1';
      var y = new Date().getFullYear(), opts = [];
      for (var s = y - 11; s >= y - 41; s--) opts.push('<option>' + s + '/' + (s + 1) + '</option>');
      document.getElementById('arc-session').innerHTML = opts.join('');
      document.getElementById('arc-load').addEventListener('click', loadArchived);
      document.getElementById('arc-session').addEventListener('change', loadArchived);
      document.getElementById('arc-search').addEventListener('input', renderArchived);
      document.getElementById('arc-candidates').addEventListener('click', function (e) {
        var b = e.target.closest('button[data-arc]'); if (b) archiveSession(b.getAttribute('data-arc'));
      });
      document.getElementById('arc-tbody').addEventListener('click', function (e) {
        var b = e.target.closest('button[data-arc-act]'); if (!b) return;
        archivedAction(b.getAttribute('data-arc-act'), b.closest('tr').getAttribute('data-pupil'));
      });
    }
    await loadCandidates(); icons();
  };
})();
