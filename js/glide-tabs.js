/* Gliding highlight for two-or-more way switches.
   The page keeps marking the chosen button with aria-selected / aria-pressed
   as before; this only draws one highlight and slides it to that button. */
(function () {
  'use strict';
  var BARS = '.att-tabs, .ftt-tabs, .tab-bar, .ttm-seg, .ttm-days, .stg-seg, .login-tabs, .cx-filters, .stg-chips, .vr-tabs';
  var CHOSEN = 'button[aria-selected="true"], button[aria-pressed="true"]';
  var last = {};   // where each switch's highlight was, for bars that get redrawn
  var done = new WeakSet();

  function enhance(bar) {
    if (done.has(bar)) return;
    done.add(bar);
    var key = bar.getAttribute('aria-label') || bar.id || bar.className;
    var thumb = document.createElement('i');
    thumb.className = 'gt-thumb';
    thumb.setAttribute('aria-hidden', 'true');
    var at = '', scrolled = 0, sizes = null;
    bar.addEventListener('scroll', function () { scrolled = bar.scrollLeft; }, { passive: true });

    function put(box) {
      thumb.style.width = box.w + 'px';
      thumb.style.height = box.h + 'px';
      thumb.style.transform = 'translate3d(' + box.x + 'px,' + box.y + 'px,0)';
    }
    // A rebuilt button is born in its chosen colour, so ease it in with the highlight
    function fadeText(btn) {
      var idle = bar.querySelector(':scope > button:not([aria-selected="true"]):not([aria-pressed="true"])');
      if (!idle || !btn.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      btn.animate([{ color: getComputedStyle(idle).color }, { color: getComputedStyle(btn).color }], { duration: 300 });
    }
    function place() {
      var rebuilt = thumb.parentNode !== bar;  // first run, or the buttons were redrawn
      if (rebuilt) {
        if (!bar.querySelector(':scope > button')) return;
        bar.classList.add('gt');
        bar.insertBefore(thumb, bar.firstChild);
        bar.scrollLeft = scrolled;             // a redraw must not jump back to the start
        if (sizes) bar.querySelectorAll(':scope > button').forEach(function (b) { sizes.observe(b); });
        at = '';
      }
      var btn = bar.querySelector(CHOSEN);
      if (!btn || !btn.offsetWidth) return;    // hidden for now; the observer calls again
      var box = { x: btn.offsetLeft, y: btn.offsetTop, w: btn.offsetWidth, h: btn.offsetHeight };
      var id = [box.x, box.y, box.w, box.h].join();
      if (id === at) return;
      if (!at) {
        var from = last[key];
        thumb.classList.remove('gt-move');
        put(from || box);
        bar.classList.add('gt-on');
        void thumb.offsetWidth;                // apply the start position first
        thumb.classList.add('gt-move');
        if (from && (from.x !== box.x || from.y !== box.y)) fadeText(btn);
      }
      at = id;
      last[key] = box;
      put(box);
    }

    if (window.ResizeObserver) { sizes = new ResizeObserver(place); sizes.observe(bar); }
    new MutationObserver(place).observe(bar, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-selected', 'aria-pressed'] });
    place();
    if (sizes) bar.querySelectorAll(':scope > button').forEach(function (b) { sizes.observe(b); });
  }

  // As in the test screen, the opened panel slides in from the side it sits on
  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('.gt > button[aria-controls]');
    if (!btn || btn.getAttribute('aria-selected') === 'true') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var buttons = Array.prototype.slice.call(btn.parentNode.querySelectorAll(':scope > button'));
    var current = btn.parentNode.querySelector(':scope > ' + 'button[aria-selected="true"]');
    var from = buttons.indexOf(btn) > buttons.indexOf(current) ? 1 : -1;
    var id = btn.getAttribute('aria-controls');
    requestAnimationFrame(function () {
      var panel = document.getElementById(id);
      if (panel && panel.animate) panel.animate(
        [{ opacity: 0, transform: 'translateX(' + from * 36 + 'px)' }, { opacity: 1, transform: 'translateX(0)' }],
        { duration: 420, easing: 'cubic-bezier(.22,.8,.24,1)' });
    });
  }, true);

  function scan() { document.querySelectorAll(BARS).forEach(enhance); }
  new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true });
  scan();
})();
