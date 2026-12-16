/* ==========================================================================
   Teacher portal: pagination + empty states. Needs js/admin-ui.js first.

   TeacherKit.paginate(items, opts)
     items  elements already in the page (or arrays of elements that belong to
            one record, e.g. a table row and its phone card).
     opts   { key, pageSize, after | into, label, keepPage }
   Rows are only HIDDEN, never removed or rebuilt, so typed scores, ticks and
   selects on other pages stay in place and are saved with the rest.
   TeacherKit.reveal(el)  jumps to the page that holds el.
   TeacherKit.empty(opts) -> HTML of the shared empty state.
   ========================================================================== */
(function () {
  'use strict';
  var pagers = {};

  function empty(o) { return window.AdminUI.emptyState(o); }

  /* A shimmering stand-in for a piece of text that is still loading (width in em). */
  function sk(w, cls) {
    return '<span class="tp-sk' + (cls ? ' ' + cls : '') + '" style="width:' + (w || 6) + 'em" aria-hidden="true">&nbsp;</span>';
  }

  function paginate(items, o) {
    var key = o.key, size = o.pageSize || 10;
    var prev = pagers[key];
    var page = o.keepPage && prev ? prev.page : 1;
    var old = document.getElementById('tpg-' + key);
    if (old) old.remove();
    delete pagers[key];
    if (!items.length) return null;

    var groups = items.map(function (i) { return Array.isArray(i) ? i : [i]; });
    var pages = Math.ceil(groups.length / size);

    var nav = document.createElement('nav');
    nav.id = 'tpg-' + key;
    nav.className = 'pg' + (o.into ? '' : ' pg--list');
    nav.setAttribute('aria-label', 'Pagination for ' + (o.label || 'items'));
    if (o.into) o.into.appendChild(nav);
    else o.after.parentNode.insertBefore(nav, o.after.nextSibling);

    function draw(n) {
      page = Math.min(Math.max(n, 1), pages);
      var start = (page - 1) * size;
      groups.forEach(function (g, i) {
        var off = i < start || i >= start + size;
        g.forEach(function (el) { el.classList.toggle('tp-off', off); });
      });
      pagers[key].page = page;
      nav.hidden = pages < 2;
      var nums = '', last = 0, p;
      for (p = 1; p <= pages; p++) {
        if (p !== 1 && p !== pages && Math.abs(p - page) > 1) continue;
        if (last && p - last > 1) nums += '<span class="pg-gap" aria-hidden="true">…</span>';
        nums += '<button type="button" class="pg-num' + (p === page ? ' is-active' : '') + '" data-page="' + p + '"' +
          (p === page ? ' aria-current="page"' : '') + ' aria-label="Page ' + p + '">' + p + '</button>';
        last = p;
      }
      nav.innerHTML =
        '<p class="pg-info" role="status">Showing <strong>' + (start + 1) + '–' + Math.min(start + size, groups.length) +
        '</strong> of <strong>' + groups.length + '</strong> ' + window.AdminUI.esc(o.label || 'items') + '</p>' +
        '<div class="pg-btns">' +
        '<button type="button" class="pg-btn" data-page="' + (page - 1) + '"' + (page === 1 ? ' disabled' : '') + ' aria-label="Previous page">‹ Prev</button>' +
        nums + '<span class="pg-here">Page ' + page + ' of ' + pages + '</span>' +
        '<button type="button" class="pg-btn" data-page="' + (page + 1) + '"' + (page === pages ? ' disabled' : '') + ' aria-label="Next page">Next ›</button></div>';
    }

    pagers[key] = {
      page: page, nav: nav,
      indexOf: function (el) {
        for (var i = 0; i < groups.length; i++)
          if (groups[i].some(function (g) { return g === el || g.contains(el); })) return i;
        return -1;
      },
      showIndex: function (i) { draw(Math.floor(i / size) + 1); }
    };

    nav.addEventListener('click', function (e) {
      var b = e.target.closest('[data-page]');
      if (!b || b.disabled) return;
      draw(Number(b.getAttribute('data-page')));
      var top = groups[(page - 1) * size][0];
      // phone card and table row share a group: scroll to whichever is on screen
      groups[(page - 1) * size].forEach(function (el) { if (el.offsetParent) top = el; });
      if (top.getBoundingClientRect().top < 0) {
        top.style.scrollMarginTop = '96px';
        top.scrollIntoView({ block: 'start' });
      }
    });

    draw(page);
    return pagers[key];
  }

  function reveal(el) {
    Object.keys(pagers).forEach(function (k) {
      var p = pagers[k], i = p.nav.isConnected ? p.indexOf(el) : -1;
      if (i > -1) p.showIndex(i);
    });
  }

  window.TeacherKit = { paginate: paginate, reveal: reveal, empty: empty, sk: sk };
})();
