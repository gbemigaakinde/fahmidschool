(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var TERMS = ['First Term', 'Second Term', 'Third Term'];

  function parseGB(text) {
    var m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec((text || '').trim());
    return m ? new Date(+m[3], +m[2] - 1, +m[1]) : null;
  }
  function dayCount(from, to) { return Math.round((to - from) / 86400000); }
  function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }

  function sync() {
    var term = ($('display-current-term') || {}).textContent || '';
    var idx = TERMS.indexOf(term.trim());
    document.querySelectorAll('#sx-terms li').forEach(function (li, i) {
      li.classList.toggle('is-current', i === idx);
      li.classList.toggle('is-done', idx > -1 && i < idx);
      if (i === idx) li.setAttribute('aria-current', 'true'); else li.removeAttribute('aria-current');
    });

    var today = new Date(); today.setHours(0, 0, 0, 0);
    var start = parseGB(($('display-session-start') || {}).textContent);
    var end = parseGB(($('display-session-end') || {}).textContent);
    var fill = $('sx-fill'), track = $('sx-track'), days = $('sx-days');
    if (start && end && end > start) {
      var pct = Math.max(0, Math.min(100, ((today - start) / (end - start)) * 100));
      if (fill) fill.style.width = pct.toFixed(1) + '%';
      if (track) track.setAttribute('aria-valuenow', String(Math.round(pct)));
      if (days) {
        if (today < start) days.textContent = 'Starts in ' + plural(dayCount(today, start), 'day');
        else if (today > end) days.textContent = 'Ended ' + plural(dayCount(end, today), 'day') + ' ago';
        else days.textContent = plural(dayCount(today, end), 'day') + ' left';
      }
    } else {
      if (fill) fill.style.width = '0%';
      if (days) days.textContent = '';
    }

    var resume = parseGB(($('display-next-resumption') || {}).textContent);
    var inEl = $('sx-resume-in');
    if (inEl) {
      var d = resume ? dayCount(today, resume) : null;
      inEl.textContent = (d === null || d < 0) ? '' : (d === 0 ? 'Today' : 'In ' + plural(d, 'day'));
    }
  }

  function init() {
    sync();
    if (!window.MutationObserver) return;
    var mo = new MutationObserver(sync);
    ['display-current-term', 'display-session-start', 'display-session-end', 'display-next-resumption'].forEach(function (id) {
      var el = $(id);
      if (el) mo.observe(el, { childList: true, characterData: true, subtree: true });
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
