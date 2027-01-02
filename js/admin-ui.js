/* ==========================================================================
   FAHMID ADMIN: shared empty states + pagination
   admin-ui.js  ·  load BEFORE js/admin.js. Styles live in css/admin-empty-states.css.

   window.AdminUI
     .esc(text)                       HTML-escape a value
     .emptyState(opts)                -> HTML string for the illustrated empty state
     .emptyRow(colspan, opts)         -> <tr> HTML holding an empty state
     .errorRow(colspan, opts)         -> <tr> HTML holding an error state
     .showEmpty(target, opts)         paint an empty state into a <tbody> or list element
     .showError(target, opts)         paint an error state into a <tbody> or list element
     .paginate(config)                paginate a <tbody> or a list element
     .clearPagination(target)         remove the footer for a target

   emptyState opts: { art, title, desc, tone, flush, compact, action }
     art     one of AdminUI.arts (names below)
     desc    HTML string. Escape any dynamic value with AdminUI.esc().
     tone    'success' | 'error'
     action  { label, act, args, secondary }   (act is a name listed in js/actions.js)

   paginate config: { target, items, pageSize, render, empty, colspan,
                      label, keepPage, afterRender }
     render(item, target, index, pageStartIndex) may append to target itself,
     or return an Element / HTML string to be appended.
   ========================================================================== */
(function () {
  'use strict';

  var B = '#3a3da0', M = '#cfd3f3', S = '#eceefb', LINE = '#cdd0e0', LINE2 = '#e3e5ee';

  function svg(inner) {
    return '<svg class="es-art" viewBox="0 0 132 100" fill="none" aria-hidden="true" focusable="false">' + inner + '</svg>';
  }

  /* One illustration per kind of content, all drawn in the same palette as the
     School Documents vault and the Report Archive. */
  var ARTS = {
    /* The two originals */
    vault: svg(
      '<rect x="18" y="26" width="96" height="62" rx="10" fill="' + S + '"/>' +
      '<path d="M18 40a10 10 0 0 1 10-10h22l8 9h46a10 10 0 0 1 10 10v39a10 10 0 0 1-10 10H28a10 10 0 0 1-10-10V40z" fill="' + M + '"/>' +
      '<rect x="30" y="14" width="46" height="58" rx="6" fill="#fff" stroke="' + LINE + '"/>' +
      '<rect x="38" y="26" width="30" height="4" rx="2" fill="' + LINE + '"/><rect x="38" y="36" width="22" height="4" rx="2" fill="' + LINE2 + '"/><rect x="38" y="46" width="26" height="4" rx="2" fill="' + LINE2 + '"/>' +
      '<rect x="18" y="48" width="96" height="40" rx="10" fill="' + B + '"/><circle cx="66" cy="68" r="9" fill="#fff" fill-opacity=".18"/>' +
      '<path d="M66 73v-9m0 0-4 4m4-4 4 4" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>'),
    archive: svg(
      '<rect x="22" y="30" width="88" height="58" rx="10" fill="' + S + '"/><rect x="14" y="20" width="104" height="26" rx="8" fill="' + M + '"/>' +
      '<rect x="50" y="56" width="32" height="7" rx="3.5" fill="' + B + '"/>'),

    /* Money */
    receipt: svg(
      '<path d="M34 18a8 8 0 0 1 8-8h48a8 8 0 0 1 8 8v70l-8-5-8 5-8-5-8 5-8-5-8 5-8-5-8 5z" fill="#fff" stroke="' + LINE + '"/>' +
      '<rect x="44" y="22" width="30" height="4" rx="2" fill="' + LINE + '"/><rect x="44" y="32" width="46" height="4" rx="2" fill="' + LINE2 + '"/>' +
      '<rect x="44" y="42" width="38" height="4" rx="2" fill="' + LINE2 + '"/><rect x="44" y="52" width="26" height="4" rx="2" fill="' + LINE2 + '"/>' +
      '<circle cx="90" cy="68" r="17" fill="' + B + '"/><circle cx="90" cy="68" r="12" fill="#fff" fill-opacity=".14"/>' +
      '<path d="M84 76V60l12 16V60M82 66h16M82 70h16" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>'),
    coins: svg(
      '<rect x="30" y="64" width="72" height="20" rx="10" fill="' + M + '"/>' +
      '<rect x="30" y="46" width="72" height="20" rx="10" fill="' + S + '" stroke="' + LINE + '"/>' +
      '<rect x="30" y="28" width="72" height="20" rx="10" fill="' + B + '"/>' +
      '<rect x="42" y="35" width="30" height="5" rx="2.5" fill="#fff" fill-opacity=".85"/><circle cx="90" cy="38" r="4" fill="#fff" fill-opacity=".3"/>' +
      '<rect x="42" y="53" width="22" height="5" rx="2.5" fill="' + LINE + '"/><rect x="42" y="71" width="26" height="5" rx="2.5" fill="#fff" fill-opacity=".7"/>'),

    /* Review / workflow */
    inbox: svg(
      '<rect x="20" y="48" width="92" height="40" rx="10" fill="' + M + '"/>' +
      '<rect x="34" y="12" width="64" height="58" rx="7" fill="#fff" stroke="' + LINE + '"/>' +
      '<rect x="44" y="24" width="30" height="4" rx="2" fill="' + LINE + '"/><rect x="44" y="34" width="44" height="4" rx="2" fill="' + LINE2 + '"/><rect x="44" y="44" width="36" height="4" rx="2" fill="' + LINE2 + '"/>' +
      '<rect x="20" y="58" width="92" height="30" rx="10" fill="' + B + '"/>' +
      '<circle cx="66" cy="73" r="9" fill="#fff" fill-opacity=".18"/><path d="M61.5 73l3.5 3.5 6-7" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>'),
    promote: svg(
      '<rect x="18" y="62" width="30" height="26" rx="6" fill="' + M + '"/><rect x="50" y="44" width="30" height="44" rx="6" fill="' + M + '"/>' +
      '<rect x="82" y="24" width="32" height="64" rx="6" fill="' + B + '"/>' +
      '<path d="M98 54V38m0 0-6 6m6-6 6 6" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<rect x="24" y="70" width="18" height="4" rx="2" fill="#fff" fill-opacity=".8"/><rect x="56" y="54" width="18" height="4" rx="2" fill="#fff" fill-opacity=".8"/>'),
    link: svg(
      '<rect x="12" y="28" width="44" height="44" rx="11" fill="' + M + '"/><circle cx="34" cy="45" r="8" fill="#fff"/><path d="M20 66a14 12 0 0 1 28 0z" fill="#fff"/>' +
      '<rect x="76" y="28" width="44" height="44" rx="11" fill="' + S + '" stroke="' + LINE + '"/>' +
      '<rect x="84" y="38" width="28" height="5" rx="2.5" fill="' + LINE + '"/><rect x="84" y="49" width="20" height="5" rx="2.5" fill="' + LINE2 + '"/><rect x="84" y="60" width="24" height="5" rx="2.5" fill="' + LINE2 + '"/>' +
      '<path d="M56 50h20" stroke="' + B + '" stroke-width="4" stroke-linecap="round" stroke-dasharray="1 8"/><circle cx="56" cy="50" r="5" fill="' + B + '"/><circle cx="76" cy="50" r="5" fill="' + B + '"/>'),

    /* People and school structure */
    people: svg(
      '<circle cx="90" cy="34" r="12" fill="' + M + '"/><path d="M66 84a24 22 0 0 1 48 0z" fill="' + M + '"/>' +
      '<circle cx="50" cy="38" r="14" fill="' + B + '"/><path d="M20 88a30 26 0 0 1 60 0z" fill="' + B + '"/>' +
      '<circle cx="50" cy="38" r="14" fill="#fff" fill-opacity=".12"/>'),
    cap: svg(
      '<path d="M38 54v14c0 7 12 13 28 13s28-6 28-13V54L66 66z" fill="' + M + '"/>' +
      '<path d="M66 20L116 42 66 64 16 42z" fill="' + B + '"/><path d="M66 20L116 42 66 53 16 42z" fill="#fff" fill-opacity=".12"/>' +
      '<path d="M108 46v24" stroke="' + B + '" stroke-width="3" stroke-linecap="round"/><circle cx="108" cy="74" r="5" fill="' + M + '"/>'),
    classes: svg(
      '<rect x="18" y="12" width="96" height="24" rx="8" fill="#fff" stroke="' + LINE + '"/><rect x="26" y="19" width="10" height="10" rx="3" fill="' + B + '"/><rect x="44" y="21" width="42" height="5" rx="2.5" fill="' + LINE + '"/><rect x="44" y="28" width="26" height="3" rx="1.5" fill="' + LINE2 + '"/>' +
      '<rect x="18" y="38" width="96" height="24" rx="8" fill="#fff" stroke="' + LINE + '"/><rect x="26" y="45" width="10" height="10" rx="3" fill="' + M + '"/><rect x="44" y="47" width="34" height="5" rx="2.5" fill="' + LINE + '"/><rect x="44" y="54" width="22" height="3" rx="1.5" fill="' + LINE2 + '"/>' +
      '<rect x="18" y="64" width="96" height="24" rx="8" fill="#fff" stroke="' + LINE + '"/><rect x="26" y="71" width="10" height="10" rx="3" fill="' + S + '" stroke="' + LINE + '"/><rect x="44" y="73" width="38" height="5" rx="2.5" fill="' + LINE + '"/><rect x="44" y="80" width="24" height="3" rx="1.5" fill="' + LINE2 + '"/>'),
    book: svg(
      '<path d="M66 28c-11-8-28-10-44-6v54c16-4 33-2 44 6z" fill="' + M + '"/><path d="M66 28c11-8 28-10 44-6v54c-16-4-33-2-44 6z" fill="' + B + '"/>' +
      '<rect x="30" y="36" width="26" height="4" rx="2" fill="#fff" fill-opacity=".85"/><rect x="30" y="46" width="22" height="4" rx="2" fill="#fff" fill-opacity=".6"/><rect x="30" y="56" width="26" height="4" rx="2" fill="#fff" fill-opacity=".6"/>' +
      '<rect x="78" y="36" width="24" height="4" rx="2" fill="#fff" fill-opacity=".5"/><rect x="78" y="46" width="20" height="4" rx="2" fill="#fff" fill-opacity=".3"/><rect x="78" y="56" width="24" height="4" rx="2" fill="#fff" fill-opacity=".3"/>' +
      '<path d="M66 28v54" stroke="#fff" stroke-width="2" stroke-opacity=".7"/>'),
    notes: svg(
      '<rect x="32" y="10" width="70" height="80" rx="9" fill="#fff" stroke="' + LINE + '"/><rect x="32" y="10" width="16" height="80" rx="9" fill="' + B + '"/><rect x="40" y="10" width="8" height="80" fill="' + B + '"/>' +
      '<circle cx="40" cy="26" r="3" fill="#fff"/><circle cx="40" cy="45" r="3" fill="#fff"/><circle cx="40" cy="64" r="3" fill="#fff"/>' +
      '<rect x="56" y="24" width="32" height="5" rx="2.5" fill="' + LINE + '"/><rect x="56" y="36" width="38" height="4" rx="2" fill="' + LINE2 + '"/><rect x="56" y="46" width="30" height="4" rx="2" fill="' + LINE2 + '"/><rect x="56" y="56" width="36" height="4" rx="2" fill="' + LINE2 + '"/>' +
      '<path d="M90 80l14-14 6 6-14 14-8 2z" fill="' + M + '"/><path d="M104 66l3-3a2.8 2.8 0 0 1 4 0l2 2a2.8 2.8 0 0 1 0 4l-3 3z" fill="' + B + '"/>'),

    /* Announcements, time, records */
    megaphone: svg(
      '<path d="M30 42L84 20v62L30 60z" fill="' + B + '"/><path d="M30 42L84 20v14L30 50z" fill="#fff" fill-opacity=".14"/>' +
      '<rect x="16" y="40" width="20" height="22" rx="6" fill="' + M + '"/><rect x="38" y="60" width="13" height="20" rx="5" fill="' + M + '"/>' +
      '<path d="M94 38c7 4 7 20 0 24" stroke="' + M + '" stroke-width="4" stroke-linecap="round"/><path d="M104 28c11 8 11 36 0 44" stroke="' + LINE2 + '" stroke-width="4" stroke-linecap="round"/>'),
    calendar: svg(
      '<rect x="20" y="18" width="92" height="70" rx="10" fill="#fff" stroke="' + LINE + '"/><path d="M20 28a10 10 0 0 1 10-10h72a10 10 0 0 1 10 10v12H20z" fill="' + B + '"/>' +
      '<rect x="40" y="10" width="6" height="16" rx="3" fill="' + M + '"/><rect x="86" y="10" width="6" height="16" rx="3" fill="' + M + '"/>' +
      '<rect x="32" y="50" width="14" height="10" rx="3" fill="' + S + '"/><rect x="59" y="50" width="14" height="10" rx="3" fill="' + M + '"/><rect x="86" y="50" width="14" height="10" rx="3" fill="' + S + '"/>' +
      '<rect x="32" y="68" width="14" height="10" rx="3" fill="' + S + '"/><rect x="59" y="68" width="14" height="10" rx="3" fill="' + S + '"/>'),
    log: svg(
      '<path d="M66 10l34 12v26c0 20-15 33-34 40-19-7-34-20-34-40V22z" fill="' + B + '"/><path d="M66 10l34 12v10L66 22 32 32V22z" fill="#fff" fill-opacity=".14"/>' +
      '<rect x="50" y="38" width="32" height="4" rx="2" fill="#fff" fill-opacity=".9"/><rect x="50" y="48" width="24" height="4" rx="2" fill="#fff" fill-opacity=".6"/><rect x="50" y="58" width="28" height="4" rx="2" fill="#fff" fill-opacity=".6"/>'),
    chart: svg(
      '<rect x="24" y="54" width="16" height="34" rx="4" fill="' + M + '"/><rect x="48" y="34" width="16" height="54" rx="4" fill="' + B + '"/>' +
      '<rect x="72" y="46" width="16" height="42" rx="4" fill="' + M + '"/><rect x="96" y="24" width="16" height="64" rx="4" fill="' + S + '" stroke="' + LINE + '"/>' +
      '<rect x="16" y="88" width="100" height="2" rx="1" fill="' + LINE + '"/>'),

    /* States */
    search: svg(
      '<rect x="18" y="14" width="62" height="72" rx="9" fill="' + S + '"/><rect x="28" y="28" width="34" height="4" rx="2" fill="' + M + '"/><rect x="28" y="40" width="26" height="4" rx="2" fill="' + M + '"/><rect x="28" y="52" width="30" height="4" rx="2" fill="' + M + '"/>' +
      '<circle cx="76" cy="50" r="22" fill="#fff" fill-opacity=".92" stroke="' + B + '" stroke-width="6"/>' +
      '<path d="M92 66l18 18" stroke="' + B + '" stroke-width="7" stroke-linecap="round"/><path d="M68 50h16" stroke="' + M + '" stroke-width="4" stroke-linecap="round"/>'),
    check: svg(
      '<circle cx="66" cy="50" r="38" fill="#e4f4ec"/><circle cx="66" cy="50" r="27" fill="#12795a"/>' +
      '<path d="M53 51l9 9 17-19" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>'),
    alert: svg(
      '<path d="M66 16L111 84H21z" fill="#fcebed" stroke="#c0262f" stroke-width="5" stroke-linejoin="round"/>' +
      '<rect x="63" y="40" width="6" height="24" rx="3" fill="#c0262f"/><circle cx="66" cy="74" r="3.6" fill="#c0262f"/>')
  };

  /* ── helpers ─────────────────────────────────────────────────────────── */

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function extend(a, b) {
    var o = {}, k;
    for (k in a) if (Object.prototype.hasOwnProperty.call(a, k)) o[k] = a[k];
    for (k in b) if (Object.prototype.hasOwnProperty.call(b, k)) o[k] = b[k];
    return o;
  }

  function el(t) { return typeof t === 'string' ? document.getElementById(t) : t; }

  /* ── empty / error states ────────────────────────────────────────────── */

  function emptyState(o) {
    o = o || {};
    var cls = 'es' + (o.flush ? ' es--flush' : '') + (o.compact ? ' es--compact' : '') + (o.tone ? ' es--' + o.tone : '');
    var h = '<div class="' + cls + '"' + (o.tone === 'error' ? ' role="alert"' : '') + '>';
    if (o.art && ARTS[o.art]) h += ARTS[o.art];
    if (o.title) h += '<h3 class="es-title">' + esc(o.title) + '</h3>';
    if (o.desc) h += '<p class="es-desc">' + o.desc + '</p>';
    if (o.action && o.action.label) {
      h += '<div class="es-actions"><button type="button" class="btn' + (o.action.secondary ? ' btn-secondary' : '') + '"' +
        (o.action.act ? ' data-on-click="' + esc(o.action.act) + '"' : '') +
        (o.action.args ? ' data-args="' + window.actArgs.apply(null, o.action.args) + '"' : '') + '>' + esc(o.action.label) + '</button></div>';
    }
    return h + '</div>';
  }

  function errorOpts(o) {
    o = o || {};
    return extend({
      art: 'alert', tone: 'error', title: 'Something went wrong',
      desc: 'Please check your connection and try again.'
    }, o);
  }

  function row(colspan, inner) {
    return '<tr class="es-row"><td colspan="' + (colspan || 1) + '">' + inner + '</td></tr>';
  }

  function emptyRow(colspan, o) { return row(colspan, emptyState(extend(o, { flush: true }))); }
  function errorRow(colspan, o) { return row(colspan, emptyState(extend(errorOpts(o), { flush: true }))); }

  function colspanOf(tbody) {
    var table = tbody.closest('table');
    var hr = table && table.querySelector('thead tr');
    return hr ? hr.children.length : 1;
  }

  function showState(target, o, isError) {
    var t = el(target);
    if (!t) return;
    clearPagination(t);
    if (t.tagName === 'TBODY') {
      var n = o && o.colspan ? o.colspan : colspanOf(t);
      t.innerHTML = isError ? errorRow(n, o) : emptyRow(n, o);
    } else {
      t.innerHTML = emptyState(extend(isError ? errorOpts(o) : o, {}));
    }
  }
  function showEmpty(target, o) { showState(target, o, false); }
  function showError(target, o) { showState(target, o, true); }

  /* ── pagination ──────────────────────────────────────────────────────── */

  var registry = {}, uid = 0;

  function footerId(t) { return 'pg-' + t.id; }

  function clearPagination(target) {
    var t = el(target);
    if (!t) return;
    var f = t.id && document.getElementById(footerId(t));
    if (f) f.remove();
    if (t.id) delete registry[t.id];
  }

  function pageList(page, pages) {
    var set = {}, out = [], i;
    [1, pages, page - 1, page, page + 1].forEach(function (p) { if (p >= 1 && p <= pages) set[p] = true; });
    var nums = Object.keys(set).map(Number).sort(function (a, b) { return a - b; });
    for (i = 0; i < nums.length; i++) {
      if (i && nums[i] - nums[i - 1] > 1) out.push('gap');
      out.push(nums[i]);
    }
    return out;
  }

  function paginate(cfg) {
    var target = el(cfg.target);
    if (!target) { console.error('AdminUI.paginate: target not found'); return null; }

    var isBody = target.tagName === 'TBODY';
    if (!target.id) target.id = 'pg-auto-' + (++uid);
    var key = target.id;

    var prev = registry[key];
    var items = Array.isArray(cfg.items) ? cfg.items : [];
    var size = cfg.pageSize || 20;
    var page = prev && cfg.keepPage ? prev.page : 1;
    var label = cfg.label || 'items';

    clearPagination(target);

    var footer = document.createElement('nav');
    footer.id = footerId(target);
    footer.className = 'pg' + (isBody ? '' : ' pg--list');
    footer.setAttribute('aria-label', 'Pagination');
    footer.hidden = true;

    if (isBody) {
      var host = target.closest('.table-container') || target.closest('table').parentNode;
      host.appendChild(footer);
    } else {
      target.parentNode.insertBefore(footer, target.nextSibling);
    }

    var ctl = { page: 1, items: items };
    registry[key] = ctl;

    function drawFooter(pages, start, shown) {
      if (items.length <= size) { footer.hidden = true; footer.innerHTML = ''; return; }
      var nums = pageList(page, pages).map(function (p) {
        if (p === 'gap') return '<span class="pg-gap" aria-hidden="true">…</span>';
        return '<button type="button" class="pg-num' + (p === page ? ' is-active' : '') + '" data-page="' + p + '"' +
          (p === page ? ' aria-current="page"' : '') + ' aria-label="Page ' + p + '">' + p + '</button>';
      }).join('');
      footer.innerHTML =
        '<p class="pg-info" role="status" aria-live="polite">Showing <strong>' + (start + 1) + '–' + (start + shown) +
        '</strong> of <strong>' + items.length + '</strong> ' + esc(label) + '</p>' +
        '<div class="pg-btns">' +
          '<button type="button" class="pg-btn" data-page="' + (page - 1) + '"' + (page === 1 ? ' disabled' : '') + ' aria-label="Previous page">‹ Prev</button>' +
          nums + '<span class="pg-here">Page ' + page + ' of ' + pages + '</span>' +
          '<button type="button" class="pg-btn" data-page="' + (page + 1) + '"' + (page === pages ? ' disabled' : '') + ' aria-label="Next page">Next ›</button>' +
        '</div>';
      footer.hidden = false;
    }

    function draw() {
      var pages = Math.max(1, Math.ceil(items.length / size));
      if (page > pages) page = pages;
      if (page < 1) page = 1;
      ctl.page = page;

      target.innerHTML = '';

      if (!items.length) {
        var eo = cfg.empty || { art: 'search', title: 'Nothing to show', desc: 'There are no ' + esc(label) + ' to display yet.' };
        target.innerHTML = isBody ? emptyRow(cfg.colspan || colspanOf(target), eo) : emptyState(eo);
        footer.hidden = true; footer.innerHTML = '';
        if (cfg.afterRender) cfg.afterRender([], 1);
        return;
      }

      var start = (page - 1) * size;
      var slice = items.slice(start, start + size);
      slice.forEach(function (it, i) {
        try {
          var out = cfg.render(it, target, start + i, start);
          if (out && out.nodeType === 1) target.appendChild(out);
          else if (typeof out === 'string') target.insertAdjacentHTML('beforeend', out);
        } catch (e) { console.error('AdminUI.paginate: row failed to render', e); }
      });

      drawFooter(pages, start, slice.length);
      if (cfg.afterRender) cfg.afterRender(slice, page);
    }

    ctl.goTo = function (p, scroll) {
      var pages = Math.max(1, Math.ceil(items.length / size));
      if (p < 1 || p > pages || p === page) return;
      page = p;
      draw();
      if (scroll !== false) {
        var anchor = isBody ? (target.closest('.table-container') || target) : target;
        if (anchor.getBoundingClientRect().top < 0) {
          anchor.style.scrollMarginTop = '88px';
          anchor.scrollIntoView({ block: 'start', behavior: 'auto' });
        }
      }
    };

    footer.addEventListener('click', function (e) {
      var b = e.target.closest('[data-page]');
      if (b && !b.disabled) ctl.goTo(parseInt(b.getAttribute('data-page'), 10));
    });

    draw();
    return ctl;
  }

  /* Static placeholders in the HTML:
       <div data-es-art="chart" data-es-title="..." data-es-desc="..."></div>
     Optional: data-es-flush, data-es-compact. */
  function hydrate(root) {
    (root || document).querySelectorAll('[data-es-title]').forEach(function (n) {
      n.innerHTML = emptyState({
        art: n.getAttribute('data-es-art'),
        title: n.getAttribute('data-es-title'),
        desc: n.getAttribute('data-es-desc'),
        flush: n.hasAttribute('data-es-flush'),
        compact: n.hasAttribute('data-es-compact')
      });
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { hydrate(); });
  else hydrate();

  window.AdminUI = {
    hydrate: hydrate,
    arts: ARTS, esc: esc,
    emptyState: emptyState, emptyRow: emptyRow, errorRow: errorRow,
    showEmpty: showEmpty, showError: showError,
    paginate: paginate, clearPagination: clearPagination,
    getPagination: function (t) { t = el(t); return t && registry[t.id] || null; }
  };
})();
