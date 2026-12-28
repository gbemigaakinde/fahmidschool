/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Admin pages for Backblaze storage:
 *   1. School Documents - upload, find, view, download, edit and delete the school's scanned documents
 *   2. Report Archive   - move report cards older than 10 years out of the database into Backblaze,
 *                         then find, export or restore them.
 *
 * Every action goes through the school server (worker/storage.js). This file never contacts Backblaze.
 * Styles live in css/admin-storage.css.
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
  var $ = function (id) { return document.getElementById(id); };
  var ic = function (name, extra) { return '<i data-lucide="' + name + '"' + (extra ? ' ' + extra : '') + '></i>'; };

  function fmtSize(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
    if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
    return (n / 1073741824).toFixed(2) + ' GB';
  }
  function fmtDate(iso) {
    if (!iso) return '-';
    var d = new Date(iso);
    return isNaN(d) ? '-' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function fmtShort(iso) {
    var d = new Date(iso); if (isNaN(d)) return '-';
    var o = { day: 'numeric', month: 'short' }; if (d.getFullYear() !== new Date().getFullYear()) o.year = '2-digit';
    return d.toLocaleDateString('en-GB', o);
  }
  function initials(name) {
    var p = String(name || '?').trim().split(/\s+/);
    return ((p[0] || '?')[0] + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
  }
  var extOf = function (n) { return (String(n || '').split('.').pop() || '').toLowerCase(); };
  var tile = function (ext, small) { return '<span class="stg-tile t-' + esc(ext) + (small ? ' is-sm' : '') + '" aria-hidden="true">' + esc(ext.slice(0, 4)) + '</span>'; };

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

  /* ───────────────────────── document previews ───────────────────────── */

  var BACKFILL_MAX = 12 * 1048576;      // older files above this are not downloaded just for a preview
  var NO_STORE_MAX = 3 * 1048576;       // if the server cannot keep previews yet, only small files are read
  var T = { url: {}, queued: {}, jobs: [], active: 0, watch: null };

  function setThumb(id, blob) {
    if (T.url[id]) URL.revokeObjectURL(T.url[id]);
    T.url[id] = blob ? URL.createObjectURL(blob) : null;
    Array.prototype.forEach.call(document.querySelectorAll('[data-thumb="' + id + '"]'), paintThumb);
  }
  function paintThumb(box) {
    var url = T.url[box.getAttribute('data-thumb')];
    box.classList.remove('is-loading');
    if (!url || box.querySelector('img')) return;
    var img = new Image();
    img.alt = '';
    img.onload = function () { box.classList.add('has-img'); };
    img.onerror = function () { img.remove(); };
    img.src = url;
    box.appendChild(img);
  }
  function storeThumb(id, blob) {
    return (async function () {
      var res = await fetch(api().baseUrl + '/storage/docs/thumb?id=' + encodeURIComponent(id), {
        method: 'PUT', headers: { 'Content-Type': 'image/jpeg', 'Authorization': 'Bearer ' + (await idToken()) },
        body: blob || new Blob([])
      });
      if (!res.ok) throw new Error('Preview not saved.');
    })();
  }

  function canBackfill(d) {
    if (!window.DocThumbs || !window.DocThumbs.supports(d.ext) || d.thumb === 'none') return false;
    if (d.thumb === 'ready') return true;
    if (navigator.connection && navigator.connection.saveData) return false;
    return d.size <= (D.previews ? BACKFILL_MAX : NO_STORE_MAX);
  }

  async function loadThumb(d) {
    if (d.thumb === 'ready') {
      try { return setThumb(d.id, await postForFile('/storage/docs/thumb', { id: d.id })); }
      catch (e) { delete T.queued[d.id]; return setThumb(d.id, null); }
    }
    try {
      var file = await postForFile('/storage/docs/download', { id: d.id, inline: true, preview: true });
      var picture = await window.DocThumbs.make(file, d.ext);
      setThumb(d.id, picture);
      if (D.previews) { await storeThumb(d.id, picture); d.thumb = picture ? 'ready' : 'none'; }
    } catch (e) {
      console.warn('Preview not made for', d.name, e.message);
      if (!T.url[d.id]) setThumb(d.id, null);      // the type label stays; a reload tries again
    }
  }

  function pumpThumbs() {
    while (T.active < 2 && T.jobs.length) {
      var d = T.jobs.shift();
      T.active++;
      loadThumb(d).finally(function () { T.active--; pumpThumbs(); });
    }
  }

  /* Only the documents actually on screen are fetched */
  function watchThumbs(root) {
    if (T.watch) T.watch.disconnect();
    var want = function (box) {
      var id = box.getAttribute('data-thumb');
      var d = D.docs.find(function (x) { return x.id === id; });
      if (!d || T.queued[id]) return;
      T.queued[id] = 1; T.jobs.push(d); pumpThumbs();
    };
    T.watch = window.IntersectionObserver ? new IntersectionObserver(function (seen) {
      seen.forEach(function (s) { if (s.isIntersecting) { T.watch.unobserve(s.target); want(s.target); } });
    }, { rootMargin: '200px' }) : null;
    Array.prototype.forEach.call(root.querySelectorAll('[data-thumb]'), function (box) {
      var id = box.getAttribute('data-thumb');
      if (id in T.url) return paintThumb(box);
      var d = D.docs.find(function (x) { return x.id === id; });
      if (!d || !canBackfill(d)) return box.classList.remove('is-loading');
      if (T.watch) T.watch.observe(box); else want(box);
    });
  }

  function thumbHtml(d, viewable) {
    var open = viewable ? 'view' : 'download';
    return '<button type="button" class="stg-thumb t-' + esc(d.ext) + ' is-loading" data-thumb="' + esc(d.id) + '" data-act="' + open + '" ' +
      'aria-label="' + (viewable ? 'View ' : 'Download ') + esc(d.name) + '">' +
      '<span class="stg-thumb-ext" aria-hidden="true">' + esc(d.ext) + '</span></button>';
  }

  /* Pagination: "Showing 11-20 of 34" with Previous, page numbers and Next. */
  function pagerHtml(total, page, size, noun) {
    var pages = Math.ceil(total / size);
    if (pages <= 1) return '';
    var from = (page - 1) * size + 1, to = Math.min(total, page * size);
    var nums = [], last = 0;
    for (var p = 1; p <= pages; p++) {
      if (p === 1 || p === pages || Math.abs(p - page) <= 1) {
        if (last && p - last > 1) nums.push('<span class="stg-pager-gap" aria-hidden="true">…</span>');
        nums.push('<button type="button" class="stg-page' + (p === page ? ' is-on' : '') + '" data-page="' + p + '"' +
          (p === page ? ' aria-current="page"' : '') + ' aria-label="Page ' + p + '">' + p + '</button>');
        last = p;
      }
    }
    return '<nav class="stg-pager" aria-label="Pagination"><span class="stg-pager-info">Showing ' + from + '–' + to + ' of ' + total + ' ' + noun + '</span>' +
      '<div class="stg-pager-btns"><button type="button" class="stg-page stg-page-nav" data-page="' + (page - 1) + '"' + (page <= 1 ? ' disabled' : '') + ' aria-label="Previous page">' + ic('chevron-left') + '</button>' +
      nums.join('') +
      '<button type="button" class="stg-page stg-page-nav" data-page="' + (page + 1) + '"' + (page >= pages ? ' disabled' : '') + ' aria-label="Next page">' + ic('chevron-right') + '</button></div></nav>';
  }

  /* ───────────────────────── dialogs (replace alert/confirm/prompt) ───────────────────────── */

  function openDialog(html, opts) {
    opts = opts || {};
    var prev = document.activeElement;
    var ov = document.createElement('div');
    ov.className = 'stg-overlay stg';
    ov.innerHTML = '<div class="stg-dialog" role="dialog" aria-modal="true">' + html + '</div>';
    document.body.appendChild(ov);
    icons();
    var close = function (v) {
      document.removeEventListener('keydown', onKey, true);
      ov.remove();
      if (prev && prev.focus) { try { prev.focus(); } catch (e) { /* ignore */ } }
      if (opts.onClose) opts.onClose(v);
    };
    var onKey = function (e) { if (e.key === 'Escape') { e.stopPropagation(); close(false); } };
    document.addEventListener('keydown', onKey, true);
    ov.addEventListener('mousedown', function (e) { if (e.target === ov) close(false); });
    var first = ov.querySelector('[data-autofocus]') || ov.querySelector('button.btn-primary, button.btn-danger');
    if (first) setTimeout(function () { first.focus(); if (first.select) first.select(); }, 30);
    return { el: ov, close: close };
  }

  function confirmDialog(o) {
    return new Promise(function (resolve) {
      var d = openDialog(
        '<div class="stg-dialog-ico' + (o.danger ? ' is-danger' : '') + '">' + ic(o.icon || (o.danger ? 'trash-2' : 'archive')) + '</div>' +
        '<h3>' + esc(o.title) + '</h3><p class="lead">' + o.message + '</p>' +
        '<div class="stg-dialog-actions"><button type="button" class="btn btn-secondary" data-x="no">Cancel</button>' +
        '<button type="button" class="btn ' + (o.danger ? 'btn-danger' : 'btn-primary') + '" data-x="yes">' + esc(o.confirm || 'Confirm') + '</button></div>',
        { onClose: function (v) { resolve(v === true); } });
      d.el.addEventListener('click', function (e) {
        var x = e.target.closest('[data-x]'); if (!x) return;
        d.close(x.getAttribute('data-x') === 'yes');
      });
    });
  }

  /* ═══════════════════════════ 1. DOCUMENTS ═══════════════════════════ */

  var D = { docs: [], categories: [], maxMB: 50, types: [], busy: false, queue: [], view: 'list', cat: '', q: '', sort: 'new', loaded: false, page: 1 };

  var EMPTY_ART = '<svg class="art" viewBox="0 0 132 100" fill="none" aria-hidden="true">' +
    '<rect x="18" y="26" width="96" height="62" rx="10" fill="#eceefb"/><path d="M18 40a10 10 0 0 1 10-10h22l8 9h46a10 10 0 0 1 10 10v39a10 10 0 0 1-10 10H28a10 10 0 0 1-10-10V40z" fill="#cfd3f3"/>' +
    '<rect x="30" y="14" width="46" height="58" rx="6" fill="#fff" stroke="#cdd0e0"/><rect x="38" y="26" width="30" height="4" rx="2" fill="#cdd0e0"/><rect x="38" y="36" width="22" height="4" rx="2" fill="#e3e5ee"/><rect x="38" y="46" width="26" height="4" rx="2" fill="#e3e5ee"/>' +
    '<rect x="18" y="48" width="96" height="40" rx="10" fill="#3a3da0"/><circle cx="66" cy="68" r="9" fill="#fff" fill-opacity=".18"/><path d="M66 73v-9m0 0-4 4m4-4 4 4" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function docsShell() {
    return '' +
    '<div class="section-top-bar"><div class="section-title-block">' +
      '<h1>School Documents</h1>' +
      '<p class="section-description">A private vault for the school\'s scanned documents. Only admins can see, download or delete them.</p>' +
    '</div><div class="section-actions"><button type="button" class="btn" id="doc-pick">' + ic('upload') + ' Upload documents</button></div></div>' +

    '<div class="stg-stats" id="doc-stats"></div>' +

    '<div>' +
      '<label class="stg-drop" id="doc-drop" for="doc-files">' +
        '<span class="stg-drop-ico">' + ic('cloud-upload') + '</span>' +
        '<span class="stg-drop-text"><span class="stg-drop-title" style="display:block">Drag files here or <u>browse</u></span>' +
        '<span class="stg-drop-sub" id="doc-limits" style="display:block"></span></span>' +
        '<input type="file" id="doc-files" multiple aria-label="Choose documents to upload">' +
      '</label>' +
      '<div id="doc-queue"></div>' +
    '</div>' +

    '<div class="stg-toolbar">' +
      '<div class="stg-search">' + ic('search') + '<input type="search" id="doc-search" placeholder="Search documents" aria-label="Search documents"></div>' +
      '<div class="stg-toolbar-right">' +
        '<select id="doc-sort" aria-label="Sort documents"><option value="new">Newest first</option><option value="old">Oldest first</option><option value="name">Name A to Z</option><option value="size">Largest first</option></select>' +
        '<div class="stg-seg" role="group" aria-label="Layout">' +
          '<button type="button" id="doc-v-list" aria-pressed="true" title="List">' + ic('list') + '</button>' +
          '<button type="button" id="doc-v-grid" aria-pressed="false" title="Grid">' + ic('layout-grid') + '</button>' +
        '</div></div></div>' +
    '<div class="stg-chips" id="doc-chips" role="group" aria-label="Filter by category"></div>' +
    '<div id="doc-list" aria-live="polite"></div>';
  }

  function renderStats() {
    var total = D.docs.reduce(function (a, d) { return a + (d.size || 0); }, 0);
    var last = D.docs.length ? D.docs[0].uploadedAt : null;
    var used = {}; D.docs.forEach(function (d) { used[d.category] = 1; });
    $('doc-stats').innerHTML = [
      ['files', 'Documents', D.docs.length, ''],
      ['hard-drive', 'Space used', fmtSize(total), 'is-sky'],
      ['folders', 'Categories in use', Object.keys(used).length, 'is-ok'],
      ['clock', 'Last upload', last ? fmtShort(last) : 'None yet', 'is-warn']
    ].map(function (s) {
      return '<div class="stg-card stg-stat"><span class="stg-stat-ico ' + s[3] + '">' + ic(s[0]) + '</span>' +
        '<div><div class="stg-stat-val">' + esc(s[2]) + '</div><div class="stg-stat-lbl">' + s[1] + '</div></div></div>';
    }).join('');
  }

  function renderChips() {
    var counts = {}; D.docs.forEach(function (d) { counts[d.category] = (counts[d.category] || 0) + 1; });
    var chips = ['<button type="button" class="stg-chip" data-cat="" aria-pressed="' + (D.cat === '') + '">All <b>' + D.docs.length + '</b></button>'];
    D.categories.forEach(function (c) {
      if (!counts[c] && D.cat !== c) return;
      chips.push('<button type="button" class="stg-chip" data-cat="' + esc(c) + '" aria-pressed="' + (D.cat === c) + '">' + esc(c) + ' <b>' + (counts[c] || 0) + '</b></button>');
    });
    $('doc-chips').innerHTML = chips.join('');
  }

  function visibleDocs() {
    var q = D.q.trim().toLowerCase();
    var rows = D.docs.filter(function (d) {
      return (!D.cat || d.category === D.cat) && (!q || (d.name + ' ' + d.description + ' ' + d.category).toLowerCase().indexOf(q) !== -1);
    });
    var by = {
      new: function (a, b) { return String(b.uploadedAt || '').localeCompare(String(a.uploadedAt || '')); },
      old: function (a, b) { return String(a.uploadedAt || '').localeCompare(String(b.uploadedAt || '')); },
      name: function (a, b) { return a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }); },
      size: function (a, b) { return (b.size || 0) - (a.size || 0); }
    }[D.sort];
    return rows.sort(by);
  }

  function renderDocs() {
    renderStats(); renderChips();
    var box = $('doc-list');
    if (!D.loaded) { box.innerHTML = '<div class="stg-docs"><div class="stg-skel"></div><div class="stg-skel"></div><div class="stg-skel"></div></div>'; return; }
    var all = visibleDocs();
    var size = D.view === 'grid' ? 12 : 10;
    var pages = Math.max(1, Math.ceil(all.length / size));
    if (D.page > pages) D.page = pages;
    var rows = all.slice((D.page - 1) * size, D.page * size);
    if (!rows.length) {
      box.innerHTML = D.docs.length
        ? '<div class="stg-empty"><h3>No matches</h3><p>Nothing matches your search or filter. Try a different word or choose All.</p></div>'
        : '<div class="stg-empty">' + EMPTY_ART + '<h3>Your vault is empty</h3><p>Drop your first scanned document above. Deeds, certificates, receipts and letters are all welcome.</p></div>';
      icons(); return;
    }
    var canView = { pdf: 1, jpg: 1, jpeg: 1, png: 1, webp: 1 };
    box.innerHTML = '<div class="stg-docs ' + (D.view === 'grid' ? 'is-grid' : '') + '">' + rows.map(function (d) {
      return '<article class="stg-doc" data-id="' + esc(d.id) + '">' +
        '<div class="stg-doc-top">' + thumbHtml(d, !!canView[d.ext]) +
          '<div class="stg-doc-main"><div class="stg-doc-name" title="' + esc(d.name) + '">' + esc(d.name) + '</div>' +
          (d.description ? '<div class="stg-doc-desc" title="' + esc(d.description) + '">' + esc(d.description) + '</div>' : '') +
          '<div class="stg-doc-meta"><span class="stg-pill">' + esc(d.category) + '</span><span>' + fmtSize(d.size) + '</span><span class="dot"></span><span>' + fmtDate(d.uploadedAt) + '</span>' +
          (d.uploadedByName ? '<span class="dot"></span><span>' + esc(d.uploadedByName) + '</span>' : '') + '</div></div></div>' +
        '<div class="stg-doc-actions">' +
          '<button type="button" class="stg-dl" data-act="download">' + ic('download') + ' Download</button>' +
          (canView[d.ext] ? '<button type="button" class="stg-btn-icon" data-act="view" title="View" aria-label="View ' + esc(d.name) + '">' + ic('eye') + '</button>' : '<span class="stg-spacer" aria-hidden="true"></span>') +
          '<button type="button" class="stg-btn-icon" data-act="edit" title="Edit details" aria-label="Edit ' + esc(d.name) + '">' + ic('pencil') + '</button>' +
          '<button type="button" class="stg-btn-icon is-danger" data-act="delete" title="Delete" aria-label="Delete ' + esc(d.name) + '">' + ic('trash-2') + '</button>' +
        '</div></article>';
    }).join('') + '</div>' + pagerHtml(all.length, D.page, size, all.length === 1 ? 'document' : 'documents');
    icons();
    watchThumbs(box);
  }

  async function refreshDocs() {
    try {
      var r = await api().post('/storage/docs/list', {});
      D.docs = r.documents || []; D.categories = r.categories || []; D.maxMB = r.maxMB || 50; D.types = r.types || [];
      D.previews = r.previews === true;
      D.loaded = true;
      $('doc-limits').textContent = 'Up to ' + D.maxMB + ' MB each. ' + D.types.map(function (t) { return t.toUpperCase(); }).join(', ') + '.';
      renderDocs();
      renderQueue();
    } catch (e) {
      D.loaded = true;
      $('doc-list').innerHTML = '<div class="stg-empty"><h3>Could not load documents</h3><p>' + esc(e.message) + '</p>' +
        '<p style="margin-top:1rem"><button type="button" class="btn btn-secondary" id="doc-retry">Try again</button></p></div>';
      var b = $('doc-retry'); if (b) b.onclick = function () { D.loaded = false; renderDocs(); refreshDocs(); };
    }
  }

  /* Upload queue ---------------------------------------------------------- */

  function addToQueue(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    files.forEach(function (f) {
      var ext = extOf(f.name), err = '';
      if (D.types.indexOf(ext) === -1) err = 'This file type is not allowed';
      else if (f.size === 0) err = 'The file is empty';
      else if (f.size > D.maxMB * 1048576) err = 'Larger than ' + D.maxMB + ' MB';
      var dup = D.queue.some(function (q) { return q.file.name === f.name && q.file.size === f.size; });
      if (dup) return;
      var item = { file: f, ext: ext, err: err, state: err ? 'bad' : 'wait', pct: 0, msg: err };
      D.queue.push(item);
      if (!err && window.DocThumbs && window.DocThumbs.supports(ext)) {
        // made from the copy on this device, so it costs no data
        item.making = window.DocThumbs.make(f, ext).then(function (picture) {
          item.picture = picture;
          if (picture && D.queue.indexOf(item) !== -1) { item.url = URL.createObjectURL(picture); renderQueue(); }
          return true;
        }).catch(function () { return false; });
      }
    });
    renderQueue();
  }

  function renderQueue() {
    var box = $('doc-queue'); if (!box) return;
    if ($('doc-desc')) D.lastDesc = $('doc-desc').value;
    if ($('doc-category')) D.lastCat = $('doc-category').value;
    if (!D.queue.length) { box.innerHTML = ''; return; }
    var rows = D.queue.map(function (q, i) {
      var meta = q.state === 'bad' ? '<span class="stg-qmeta is-bad">' + ic('circle-alert', 'style="width:14px;height:14px"') + esc(q.msg) + '</span>'
        : q.state === 'done' ? '<span class="stg-qmeta is-ok">' + ic('circle-check', 'style="width:14px;height:14px"') + 'Uploaded</span>'
        : q.state === 'up' ? '<span class="stg-qmeta">Uploading ' + Math.round(q.pct * 100) + '%</span>'
        : '<span class="stg-qmeta">' + fmtSize(q.file.size) + ' · ready</span>';
      return '<div class="stg-qrow" data-i="' + i + '">' +
        (q.url ? '<img class="stg-qthumb" src="' + q.url + '" alt="">' : tile(q.ext, true)) +
        '<div class="stg-qmain"><div class="stg-qname" title="' + esc(q.file.name) + '">' + esc(q.file.name) + '</div>' + meta +
          (q.state === 'up' || q.state === 'done' ? '<div class="stg-bar ' + (q.state === 'done' ? 'is-ok' : '') + '"><i style="width:' + Math.round((q.state === 'done' ? 1 : q.pct) * 100) + '%"></i></div>' : '') + '</div>' +
        (D.busy ? '' : '<button type="button" class="stg-btn-icon" data-qrm="' + i + '" aria-label="Remove ' + esc(q.file.name) + '">' + ic('x') + '</button>') + '</div>';
    }).join('');
    var ready = D.queue.filter(function (q) { return q.state === 'wait'; }).length;
    box.innerHTML = '<div class="stg-card stg-qwrap"><div class="stg-queue">' + rows + '</div>' +
      '<div class="stg-qform">' +
        '<div class="form-group"><label for="doc-category">Category</label><select id="doc-category">' +
          D.categories.map(function (c) { return '<option' + (c === D.lastCat ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></div>' +
        '<div class="form-group"><label for="doc-desc">Description <span class="stg-muted">(optional)</span></label>' +
          '<input type="text" id="doc-desc" maxlength="300" placeholder="e.g. Land title deed, certified copy" value="' + esc(D.lastDesc || '') + '"></div>' +
        '<div class="stg-qform-actions">' +
          '<button type="button" class="btn btn-secondary" id="doc-clear"' + (D.busy ? ' disabled' : '') + '>Clear</button>' +
          '<button type="button" class="btn" id="doc-upload-btn"' + (D.busy || !ready ? ' disabled' : '') + '>' + ic('upload') + ' Upload ' + (ready || '') + (ready === 1 ? ' file' : ' files') + '</button>' +
        '</div></div></div>';
    icons();
  }

  async function doUpload() {
    if (D.busy) return;
    var jobs = D.queue.filter(function (q) { return q.state === 'wait'; });
    if (!jobs.length) return;
    var category = $('doc-category').value, description = $('doc-desc').value;
    D.lastCat = category; D.lastDesc = description;
    D.busy = true; renderQueue();
    var ok = 0;
    for (var i = 0; i < jobs.length; i++) {
      var q = jobs[i]; q.state = 'up'; q.pct = 0; renderQueue();
      try {
        var sent = await uploadFile(q.file, { category: category, description: description }, function (p) {
          q.pct = p;
          var row = document.querySelector('.stg-qrow[data-i="' + D.queue.indexOf(q) + '"]');
          if (row) {
            var bar = row.querySelector('.stg-bar > i'), meta = row.querySelector('.stg-qmeta');
            if (bar) bar.style.width = Math.round(p * 100) + '%';
            if (meta) meta.textContent = 'Uploading ' + Math.round(p * 100) + '%';
          }
        });
        q.state = 'done'; ok++;
        if (D.previews && q.making && sent.document && await q.making) {
          try {
            await storeThumb(sent.document.id, q.picture);
            if (q.picture) { T.queued[sent.document.id] = 1; setThumb(sent.document.id, q.picture); }
          } catch (e) { /* made again the next time the list is opened */ }
        }
      } catch (e) { q.state = 'bad'; q.msg = e.message; }
      renderQueue();
    }
    D.busy = false;
    if (ok) { toast(ok + (ok === 1 ? ' document' : ' documents') + ' uploaded.', 'success'); await refreshDocs(); }
    D.queue = D.queue.filter(function (q) { return q.state === 'bad'; });   // finished ones leave; failed ones stay for a retry
    D.queue.forEach(function (q) { if (!q.err) q.state = 'wait'; });
    renderQueue();
  }

  /* Row actions ------------------------------------------------------------- */

  async function docAction(act, id) {
    var d = D.docs.find(function (x) { return x.id === id; });
    if (!d) return;
    if (act === 'download' || act === 'view') {
      var win = act === 'view' ? window.open('', '_blank') : null;   // opened now so the browser does not block it
      try {
        toast(act === 'view' ? 'Opening…' : 'Preparing your download…', 'info');
        var blob = await postForFile('/storage/docs/download', { id: id, inline: act === 'view' });
        if (act === 'view') { if (win) win.location = URL.createObjectURL(blob); else saveBlob(blob, d.name); }
        else saveBlob(blob, d.name);
      } catch (e) { if (win) win.close(); toast(e.message, 'danger'); }
    } else if (act === 'delete') {
      var yes = await confirmDialog({
        title: 'Delete this document?', danger: true, confirm: 'Delete permanently',
        message: '<strong>' + esc(d.name) + '</strong> will be removed from storage for good. This cannot be undone.'
      });
      if (!yes) return;
      try { await api().post('/storage/docs/delete', { id: id }); setThumb(id, null); delete T.url[id]; toast('Document deleted.', 'success'); await refreshDocs(); }
      catch (e) { toast(e.message, 'danger'); }
    } else if (act === 'edit') {
      var base = d.name.replace(/\.[^.]+$/, '');
      var dlg = openDialog(
        '<div class="stg-dialog-ico">' + ic('pencil') + '</div><h3>Edit details</h3><p class="lead">Change how this document is named and filed. The file itself is not touched.</p>' +
        '<div class="form-group"><label for="stg-name">Name</label><div class="stg-namebox"><input type="text" id="stg-name" maxlength="190" data-autofocus value="' + esc(base) + '"><span>.' + esc(d.ext) + '</span></div></div>' +
        '<div class="form-group"><label for="stg-cat">Category</label><select id="stg-cat">' + D.categories.map(function (c) {
          return '<option' + (c === d.category ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></div>' +
        '<div class="form-group" style="margin-bottom:0"><label for="stg-desc">Description</label><input type="text" id="stg-desc" maxlength="300" value="' + esc(d.description) + '"></div>' +
        '<div class="stg-dialog-actions"><button type="button" class="btn btn-secondary" data-x="no">Cancel</button><button type="button" class="btn" data-x="save">Save changes</button></div>');
      dlg.el.addEventListener('click', async function (e) {
        var x = e.target.closest('[data-x]'); if (!x) return;
        if (x.getAttribute('data-x') === 'no') return dlg.close(false);
        x.disabled = true;
        try {
          await api().post('/storage/docs/update', {
            id: id, name: dlg.el.querySelector('#stg-name').value.trim() + '.' + d.ext,
            category: dlg.el.querySelector('#stg-cat').value, description: dlg.el.querySelector('#stg-desc').value
          });
          dlg.close(true); toast('Changes saved.', 'success'); await refreshDocs();
        } catch (err) { toast(err.message, 'danger'); x.disabled = false; }
      });
    }
  }

  function bindDocs(el) {
    var drop = $('doc-drop'), input = $('doc-files');
    input.addEventListener('change', function () { addToQueue(input.files); input.value = ''; });
    ['dragenter', 'dragover'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('is-over'); }); });
    ['dragleave', 'drop'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('is-over'); }); });
    drop.addEventListener('drop', function (e) { if (e.dataTransfer && e.dataTransfer.files) addToQueue(e.dataTransfer.files); });
    $('doc-pick').addEventListener('click', function () { input.click(); });
    $('doc-search').addEventListener('input', function (e) { D.q = e.target.value; D.page = 1; renderDocs(); });
    $('doc-sort').addEventListener('change', function (e) { D.sort = e.target.value; D.page = 1; renderDocs(); });
    var setView = function (v) {
      D.view = v; D.page = 1;
      $('doc-v-list').setAttribute('aria-pressed', v === 'list'); $('doc-v-grid').setAttribute('aria-pressed', v === 'grid'); renderDocs();
    };
    $('doc-v-list').addEventListener('click', function () { setView('list'); });
    $('doc-v-grid').addEventListener('click', function () { setView('grid'); });
    $('doc-chips').addEventListener('click', function (e) {
      var b = e.target.closest('[data-cat]'); if (!b) return; D.cat = b.getAttribute('data-cat'); D.page = 1; renderDocs();
    });
    $('doc-list').addEventListener('click', function (e) {
      var pg = e.target.closest('button[data-page]');
      if (pg && !pg.disabled) { D.page = +pg.getAttribute('data-page'); renderDocs(); var top = $('doc-chips'); if (top && top.scrollIntoView) top.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
      var b = e.target.closest('button[data-act]'); if (!b) return;
      docAction(b.getAttribute('data-act'), b.closest('.stg-doc').getAttribute('data-id'));
    });
    $('doc-queue').addEventListener('click', function (e) {
      var rm = e.target.closest('[data-qrm]');
      if (rm) { D.queue.splice(+rm.getAttribute('data-qrm'), 1); return renderQueue(); }
      if (e.target.closest('#doc-clear')) { D.queue = []; return renderQueue(); }
      if (e.target.closest('#doc-upload-btn')) doUpload();
    });
  }

  window.loadDocumentsSection = async function () {
    var el = $('documents');
    if (!el) return;
    if (!el.dataset.ready) {
      el.classList.add('stg');
      el.innerHTML = docsShell(); el.dataset.ready = '1';
      bindDocs(el); renderDocs(); icons();
    }
    await refreshDocs(); icons();
  };

  /* ═══════════════════════════ 2. REPORT ARCHIVE ═══════════════════════════ */

  var A = { running: false, stop: false, sessions: null, archived: [], minYears: 10, firstSession: '2025/2026', eligibleFrom: null, shown: [], run: null, sel: '', cls: '', page: 1, pageSize: 15 };

  function archiveShell() {
    return '' +
    '<div class="section-top-bar"><div class="section-title-block">' +
      '<h1>Report Archive</h1>' +
      '<p class="section-description">Keep the database lean without losing a single report card.</p>' +
    '</div></div>' +

    '<section class="stg-hero"><div class="stg-hero-top"><div>' +
        '<span class="stg-eyebrow">Long-term storage</span>' +
        '<h2>Old report cards, safely filed away</h2>' +
        '<p>Report cards older than 10 years move from the database into secure, low-cost storage. Pupils, teachers, the print page and the public result checker still open them exactly as before.</p>' +
      '</div><div class="stg-hero-badge"><div><b>10+</b><span>years old</span></div></div></div>' +
      '<ol class="stg-flow">' +
        '<li><span class="stg-flow-ico">' + ic('copy') + '</span><div><b>1. Copy</b>Each pupil\'s results and locked reports are saved to storage as one file.</div></li>' +
        '<li><span class="stg-flow-ico">' + ic('shield-check') + '</span><div><b>2. Verify</b>The saved file is read back and checked against its fingerprint.</div></li>' +
        '<li><span class="stg-flow-ico">' + ic('database') + '</span><div><b>3. Clear</b>Only then are the originals removed from the database. Always reversible.</div></li>' +
      '</ol></section>' +

    '<div id="arc-run"></div>' +

    '<div class="stg-card" style="margin-bottom:1.25rem"><div class="stg-card-head"><div><h2>Ready to archive</h2><p>Sessions old enough to be moved and still held in the database.</p></div></div>' +
      '<div class="stg-card-body" id="arc-candidates"><div class="stg-skel"></div></div></div>' +

    '<div class="stg-card" id="arc-browse"><div class="stg-card-head"><div><h2>Archived report cards</h2><p>Find, open, download or restore a pupil\'s archived records.</p></div></div>' +
      '<div id="arc-empty" hidden></div>' +
      '<div id="arc-find-wrap" hidden>' +
        '<div class="stg-find">' +
          '<div class="form-group sess"><label for="arc-session">Session</label><select id="arc-session"></select></div>' +
          '<div class="form-group cls"><label for="arc-class">Class</label><select id="arc-class"></select></div>' +
          '<div class="form-group grow"><label for="arc-search">Search</label><div class="stg-search" style="max-width:none">' + ic('search') + '<input type="search" id="arc-search" placeholder="Name or admission number"></div></div>' +
        '</div>' +
        '<div class="stg-recs" id="arc-recs"></div><div id="arc-pager"></div><div class="stg-count" id="arc-count" hidden></div>' +
      '</div>' +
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

  function renderRun() {
    var box = $('arc-run'); if (!box) return;
    var r = A.run;
    if (!r) { box.innerHTML = ''; return; }
    var pct = r.total ? Math.round(r.done / r.total * 100) : 0;
    var cls = 'stg-card stg-run' + (r.finished && !r.failed.length ? ' is-done' : '') + (r.finished && r.failed.length ? ' is-warn' : '');
    var title = r.finished
      ? (r.stopped ? 'Stopped' : r.failed.length ? 'Finished with some left behind' : 'All done') + ' · ' + r.session
      : 'Archiving ' + r.session;
    var sub = r.finished
      ? r.done + ' of ' + r.total + ' pupils moved' + (r.failed.length ? '. ' + r.failed.length + ' stayed in the database untouched. Run it again to retry them.' : '.')
      : (r.msg || 'Working…') + ' · ' + r.done + ' of ' + r.total + ' pupils moved';
    box.innerHTML = '<div class="' + cls + '" style="margin-bottom:1.25rem"><div class="stg-run-top">' +
      '<div class="stg-ring" style="--p:' + (r.finished && !r.failed.length ? 100 : pct) + '"><span>' + (r.finished && !r.failed.length ? '✓' : pct + '%') + '</span></div>' +
      '<div class="stg-run-main"><div class="stg-run-title">' + esc(title) + '</div><div class="stg-run-sub">' + esc(sub) + '</div>' +
        '<div class="stg-bar ' + (r.finished && !r.failed.length ? 'is-ok' : '') + '"><i style="width:' + pct + '%"></i></div></div>' +
      (r.finished ? '<button type="button" class="btn btn-secondary" id="arc-dismiss">Dismiss</button>'
                  : '<button type="button" class="btn btn-secondary" id="arc-stop"' + (A.stop ? ' disabled' : '') + '>' + (A.stop ? 'Stopping…' : 'Stop') + '</button>') +
      '</div>' +
      (r.failed.length ? '<details class="stg-run-fail"><summary>' + r.failed.length + ' need attention</summary><div class="stg-run-fail-list">' +
        r.failed.slice(-30).map(function (f) { return esc(f); }).join('<br>') + '</div></details>' : '') + '</div>';
    var s = $('arc-stop'); if (s) s.onclick = function () { A.stop = true; renderRun(); };
    var d = $('arc-dismiss'); if (d) d.onclick = function () { A.run = null; renderRun(); };
  }

  async function archiveSession(session) {
    if (A.running) return;
    var yes = await confirmDialog({
      icon: 'archive', title: 'Move ' + session + ' to the archive?', confirm: 'Start archiving',
      message: 'Every pupil is copied to storage and verified <strong>before</strong> anything leaves the database. You can stop at any time and restore any record later. Please keep this page open while it runs.'
    });
    if (!yes) return;
    A.running = true; A.stop = false;
    var r = A.run = { session: session, done: 0, total: 0, failed: [], msg: 'Looking up pupils…', finished: false, stopped: false };
    renderRun(); renderCandidates();
    try {
      var plan = await api().post('/storage/archive/plan', { session: session });
      var ids = plan.pupilIds || [], batchMax = plan.batchMax || 5;
      r.total = ids.length;
      if (!r.total) { r.finished = true; r.msg = ''; renderRun(); return; }
      renderRun();

      for (var i = 0; i < ids.length && !A.stop; i += batchMax) {
        var batch = ids.slice(i, i + batchMax), ready = [];
        for (var j = 0; j < batch.length && !A.stop; j++) {
          r.msg = 'Preparing pupil ' + (i + j + 1) + ' of ' + r.total; renderRun();
          try { await lockPupil(batch[j], session); ready.push(batch[j]); }
          catch (e) { r.failed.push(batch[j] + ': could not prepare (' + (e.message || e) + ')'); }
        }
        if (!ready.length) continue;
        r.msg = 'Saving and verifying pupils ' + (i + 1) + ' to ' + Math.min(i + batchMax, r.total); renderRun();
        var res;
        for (var attempt = 0; ; attempt++) {
          try { res = await api().post('/storage/archive/run', { session: session, pupilIds: ready }); break; }
          catch (e) {
            if (attempt >= 3 || e.status === 403 || e.status === 400) throw e;
            await sleep(3000 * (attempt + 1));
          }
        }
        (res.results || []).forEach(function (x) {
          if (x.status === 'archived' || x.status === 'nothing') r.done++;
          else r.failed.push(x.pupilId + ': ' + (x.status === 'needs_lock' ? 'report not locked for ' + (x.terms || []).join(', ') : (x.error || x.status)));
        });
        renderRun();
      }
      r.finished = true; r.stopped = A.stop;
      toast(A.stop ? 'Archiving stopped.' : 'Archiving finished.', r.failed.length ? 'warning' : 'success');
    } catch (e) {
      r.failed.push(e.message || String(e)); r.finished = true;
      toast(e.message || 'Archiving failed.', 'danger');
    } finally {
      A.running = false; renderRun(); loadCandidates();
    }
  }

  var longDate = function (iso) { return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }); };

  function renderCandidates() {
    var box = $('arc-candidates'); if (!box) return;
    if (A.sessions === null) { box.innerHTML = '<div class="stg-skel"></div>'; return; }
    if (A.sessions === false) return;
    if (!A.sessions.length) {
      box.innerHTML = A.archived.length
        ? '<div class="stg-ready">' + ic('circle-check') + '<span>All clear. Every session older than ' + A.minYears + ' years has been archived.</span></div>'
        : '<div class="stg-ready is-wait">' + ic('hourglass') + '<span>Nothing to archive yet. The first online session (' + esc(A.firstSession) + ') becomes eligible on <strong>' + esc(longDate(A.eligibleFrom)) + '</strong>, ' + A.minYears + ' years after it ends.</span></div>';
      icons(); return;
    }
    box.innerHTML = '<div class="stg-sessions">' + A.sessions.map(function (s) {
      var busy = A.running && A.run && A.run.session === s;
      return '<div class="stg-card stg-sess"><div class="stg-sess-top"><div><div class="stg-sess-year">' + esc(s) + '</div>' +
        '<div class="stg-sess-sub">Report cards still in the database</div></div><span class="stg-pill is-warn">' + ic('hourglass', 'style="width:14px;height:14px"') + 'Ready</span></div>' +
        '<button type="button" class="btn" data-arc="' + esc(s) + '"' + (A.running ? ' disabled' : '') + '>' + ic('archive') + (busy ? ' Archiving…' : ' Move to archive') + '</button></div>';
    }).join('') + '</div>';
    icons();
  }

  async function loadCandidates() {
    var box = $('arc-candidates');
    if (!box) return;
    try {
      var r = await api().post('/storage/archive/candidates', {});
      A.sessions = r.sessions || []; A.archived = r.archived || []; A.minYears = r.minYears || 10;
      A.firstSession = r.firstSession || '2025/2026'; A.eligibleFrom = r.eligibleFrom;
      renderCandidates(); renderBrowse();
    } catch (e) {
      A.sessions = false;
      box.innerHTML = '<div class="stg-empty" style="border:0;padding:1.5rem"><h3>Could not check for old sessions</h3><p>' + esc(e.message) + '</p></div>';
    }
  }

  /* The browse card only offers sessions that really hold archived data. */
  function renderBrowse() {
    var empty = $('arc-empty'), wrap = $('arc-find-wrap'), sel = $('arc-session');
    if (!A.archived.length) {
      wrap.hidden = true; empty.hidden = false;
      empty.innerHTML = '<div class="stg-empty" style="border:0"><svg class="art" viewBox="0 0 132 100" fill="none" aria-hidden="true"><rect x="22" y="30" width="88" height="58" rx="10" fill="#eceefb"/><rect x="14" y="20" width="104" height="26" rx="8" fill="#cfd3f3"/><rect x="50" y="56" width="32" height="7" rx="3.5" fill="#3a3da0"/></svg>' +
        '<h3>Nothing archived yet</h3><p>Archived report cards will appear here once a session is ' + A.minYears + ' years old and has been moved. ' +
        'The first one, <strong>' + esc(A.firstSession) + '</strong>, is eligible from <strong>' + esc(longDate(A.eligibleFrom)) + '</strong>.</p></div>';
      A.shown = []; A.sel = ''; return;
    }
    empty.hidden = true; wrap.hidden = false;
    var keep = A.archived.some(function (x) { return x.session === A.sel; }) ? A.sel : A.archived[0].session;
    sel.innerHTML = A.archived.map(function (x) {
      return '<option value="' + esc(x.session) + '">' + esc(x.session) + ' · ' + x.count + (x.count === 1 ? ' pupil' : ' pupils') + '</option>';
    }).join('');
    sel.value = keep;
    if (keep !== A.sel || !A.shown.length) { A.sel = keep; loadArchived(); }
  }

  function classKey(x) { return x.className || 'No class recorded'; }

  function renderClassFilter() {
    var seen = {}; A.shown.forEach(function (x) { seen[classKey(x)] = (seen[classKey(x)] || 0) + 1; });
    var names = Object.keys(seen).sort(function (a, b) { return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }); });
    if (A.cls && !seen[A.cls]) A.cls = '';
    $('arc-class').innerHTML = '<option value="">All classes (grouped)</option>' + names.map(function (n) {
      return '<option value="' + esc(n) + '">' + esc(n) + ' · ' + seen[n] + '</option>'; }).join('');
    $('arc-class').value = A.cls;
  }

  function renderArchived() {
    var box = $('arc-recs'), count = $('arc-count');
    var q = ($('arc-search').value || '').trim().toLowerCase();
    var rows = A.shown.filter(function (x) {
      return (!A.cls || classKey(x) === A.cls) && (!q || (x.pupilName + ' ' + x.admissionNo).toLowerCase().indexOf(q) !== -1);
    }).sort(function (a, b) {
      return classKey(a).localeCompare(classKey(b), undefined, { numeric: true, sensitivity: 'base' }) || (a.pupilName || '').localeCompare(b.pupilName || '');
    });
    if (!rows.length) {
      box.innerHTML = '<div class="stg-recs-empty">' + ic('archive') + '<div>' + (A.shown.length ? 'No pupils match these filters.' : 'Nothing is archived for this session.') + '</div></div>';
      $('arc-pager').innerHTML = ''; count.hidden = true; icons(); return;
    }
    var size = A.pageSize, pages = Math.max(1, Math.ceil(rows.length / size));
    if (A.page > pages) A.page = pages;
    var pageRows = rows.slice((A.page - 1) * size, A.page * size);
    var totals = {}; rows.forEach(function (x) { totals[classKey(x)] = (totals[classKey(x)] || 0) + 1; });
    var session = A.sel, lastClass = null, html = '';
    pageRows.forEach(function (x) {
      var k = classKey(x);
      if (!A.cls && k !== lastClass) {
        html += '<div class="stg-group"><span>' + esc(k) + '</span><b>' + totals[k] + (totals[k] === 1 ? ' pupil' : ' pupils') + '</b></div>';
        lastClass = k;
      }
      html += '<div class="stg-rec" data-pupil="' + esc(x.pupilId) + '">' +
        '<span class="stg-avatar" aria-hidden="true">' + esc(initials(x.pupilName)) + '</span>' +
        '<div class="stg-rec-main"><div class="stg-rec-name">' + esc(x.pupilName || x.pupilId) + '</div>' +
          '<div class="stg-rec-sub">' + esc(x.admissionNo || '-') + '</div></div>' +
        '<div class="stg-terms" title="Terms archived">' + ['First Term', 'Second Term', 'Third Term'].map(function (t, i) {
          return '<span class="stg-term' + ((x.terms || []).indexOf(t) !== -1 ? ' on' : '') + '" title="' + t + '">' + (i + 1) + '</span>'; }).join('') + '</div>' +
        '<div class="stg-rec-size">' + fmtSize(x.bytes) + '</div>' +
        '<div class="stg-rec-actions">' +
          '<a class="stg-dl" target="_blank" rel="noopener" href="print-results.html?pupilId=' + encodeURIComponent(x.pupilId) + '&session=' + encodeURIComponent(session) + '">' + ic('file-text') + ' View report</a>' +
          '<button type="button" class="stg-btn-icon" data-arc-act="export" title="Download JSON" aria-label="Download JSON">' + ic('file-down') + '</button>' +
          '<button type="button" class="stg-btn-icon is-danger" data-arc-act="restore" title="Restore to database" aria-label="Restore to database">' + ic('rotate-ccw') + '</button>' +
        '</div></div>';
    });
    box.innerHTML = html;
    $('arc-pager').innerHTML = pagerHtml(rows.length, A.page, size, rows.length === 1 ? 'pupil' : 'pupils');
    count.hidden = false;
    count.textContent = A.shown.length + (A.shown.length === 1 ? ' pupil' : ' pupils') + ' archived for ' + session + (rows.length !== A.shown.length ? ' · ' + rows.length + ' match your filters' : '');
    icons();
  }

  async function loadArchived() {
    var session = $('arc-session').value; A.sel = session; A.page = 1;
    $('arc-recs').innerHTML = '<div style="padding:1rem 1.5rem"><div class="stg-skel"></div></div>';
    $('arc-pager').innerHTML = ''; $('arc-count').hidden = true;
    try {
      var items = (await api().post('/storage/archive/list', { session: session })).items || [];
      if ($('arc-session').value !== session) return;      // the admin has already picked another session
      A.shown = items; A.cls = ''; renderClassFilter(); renderArchived();
    } catch (e) { $('arc-recs').innerHTML = '<div class="stg-recs-empty">' + esc(e.message) + '</div>'; }
  }

  async function archivedAction(act, pupilId) {
    var session = A.sel;
    var item = A.shown.find(function (x) { return x.pupilId === pupilId; }) || {};
    try {
      if (act === 'export') {
        var r = await api().post('/storage/archive/export', { pupilId: pupilId, session: session });
        saveBlob(new Blob([JSON.stringify(r.archive, null, 2)], { type: 'application/json' }),
          (item.admissionNo || pupilId) + '_' + session.replace('/', '-') + '.json');
      } else if (act === 'restore') {
        var yes = await confirmDialog({
          icon: 'rotate-ccw', title: 'Restore to the database?', confirm: 'Restore',
          message: esc(item.pupilName || 'This pupil') + '\'s ' + esc(session) + ' report cards go back into the database so they can be edited. They will be moved to the archive again next time you archive this session.'
        });
        if (!yes) return;
        await api().post('/storage/archive/restore', { pupilId: pupilId, session: session });
        toast('Restored to the database.', 'success');
        A.shown = []; await loadCandidates();           // refreshes the session list, then the records
        if (A.archived.length) await loadArchived();
      }
    } catch (e) { toast(e.message, 'danger'); }
  }

  window.loadReportArchiveSection = async function () {
    var el = $('report-archive');
    if (!el) return;
    if (!el.dataset.ready) {
      el.classList.add('stg');
      el.innerHTML = archiveShell(); el.dataset.ready = '1';
      $('arc-session').addEventListener('change', loadArchived);
      $('arc-class').addEventListener('change', function (e) { A.cls = e.target.value; A.page = 1; renderArchived(); });
      $('arc-search').addEventListener('input', function () { A.page = 1; renderArchived(); });
      $('arc-candidates').addEventListener('click', function (e) {
        var b = e.target.closest('button[data-arc]'); if (b) archiveSession(b.getAttribute('data-arc'));
      });
      $('arc-recs').addEventListener('click', function (e) {
        var b = e.target.closest('button[data-arc-act]'); if (!b) return;
        archivedAction(b.getAttribute('data-arc-act'), b.closest('.stg-rec').getAttribute('data-pupil'));
      });
      $('arc-pager').addEventListener('click', function (e) {
        var pg = e.target.closest('button[data-page]'); if (!pg || pg.disabled) return;
        A.page = +pg.getAttribute('data-page'); renderArchived();
        var top = $('arc-find-wrap'); if (top && top.scrollIntoView) top.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      renderRun(); icons();
    }
    await loadCandidates();
    icons();
  };
})();
