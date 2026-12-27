/* Gliding highlight for two-or-more way switches.
   The page keeps marking the chosen button with aria-selected / aria-pressed
   as before; this only draws one highlight and slides it to that button. */
(function () {
  'use strict';
  var BARS = '.att-tabs, .ftt-tabs, .tab-bar, .ttm-seg, .stg-seg, .login-tabs';
  var CHOSEN = 'button[aria-selected="true"], button[aria-pressed="true"]';
  var last = {};   // where each switch's highlight was, for bars that get redrawn

  function enhance(bar) {
    if (bar.querySelector(':scope > .gt-thumb')) return;
    var key = bar.getAttribute('aria-label') || bar.id || bar.className;
    var thumb = document.createElement('i');
    thumb.className = 'gt-thumb';
    thumb.setAttribute('aria-hidden', 'true');
    bar.classList.add('gt');
    bar.insertBefore(thumb, bar.firstChild);
    var at = '';

    function put(box) {
      thumb.style.width = box.w + 'px';
      thumb.style.height = box.h + 'px';
      thumb.style.transform = 'translate3d(' + box.x + 'px,' + box.y + 'px,0)';
    }
    function settle(animate) {
      void thumb.offsetWidth;                 // apply the start position first
      thumb.classList.toggle('gt-move', animate);
    }
    function place() {
      var btn = bar.querySelector(CHOSEN);
      if (!btn || !btn.offsetWidth) return;   // hidden for now; the observer calls again
      var box = { x: btn.offsetLeft, y: btn.offsetTop, w: btn.offsetWidth, h: btn.offsetHeight };
      var id = [box.x, box.y, box.w, box.h].join();
      if (id === at) return;
      if (!at) {                              // first draw, or the bar was rebuilt
        put(last[key] || box);
        bar.classList.add('gt-on');
        settle(true);
      }
      at = id;
      last[key] = box;
      put(box);
    }

    new MutationObserver(place).observe(bar, { subtree: true, attributes: true, attributeFilter: ['aria-selected', 'aria-pressed'] });
    if (window.ResizeObserver) {
      var sizes = new ResizeObserver(place);
      sizes.observe(bar);
      bar.querySelectorAll('button').forEach(function (b) { sizes.observe(b); });
    }
    place();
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
