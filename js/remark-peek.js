/* Suggested remarks scroll cue.
   When the list overflows, its height is chosen so that one card is always cut
   partway, and a rail shows one segment per remark (dark = currently in view). */
(function () {
  'use strict';
  var LIMIT = 232; // tallest the list may be, in px

  function setup(list) {
    var rail = list.parentNode.querySelector('.tp-rail');
    if (!rail) return;

    function mark() {
      var view = list.getBoundingClientRect();
      Array.prototype.forEach.call(list.children, function (card, i) {
        var r = card.getBoundingClientRect();
        var shown = Math.min(r.bottom, view.bottom) - Math.max(r.top, view.top);
        if (rail.children[i]) rail.children[i].classList.toggle('is-seen', shown >= r.height * 0.75);
      });
    }

    function fit() {
      var cards = list.querySelectorAll('.tp-chip');
      var keep = list.scrollTop;
      list.style.maxHeight = '';
      rail.hidden = true;
      if (!cards.length || !list.clientHeight) return;   // loading, empty or off screen
      list.style.maxHeight = 'none';
      var full = list.scrollHeight;
      if (full <= LIMIT) return;

      var top = list.getBoundingClientRect().top, height = 0;
      Array.prototype.forEach.call(cards, function (card) {
        var r = card.getBoundingClientRect();
        var half = r.top - top + r.height * 0.5;          // cut through this card's middle
        if (half <= LIMIT) height = half;
      });
      list.style.maxHeight = Math.round(height || LIMIT) + 'px';
      list.scrollTop = keep;

      while (rail.children.length > cards.length) rail.lastChild.remove();
      while (rail.children.length < cards.length) rail.appendChild(document.createElement('i'));
      rail.hidden = false;
      mark();
    }

    list.addEventListener('scroll', mark, { passive: true });
    new MutationObserver(function () { list.scrollTop = 0; fit(); }).observe(list, { childList: true });
    var width = 0;                                        // refit when shown or rotated
    new ResizeObserver(function () {
      if (list.clientWidth !== width) { width = list.clientWidth; fit(); }
    }).observe(list);
  }

  document.querySelectorAll('.tp-peek > .tp-suggestion-chips').forEach(setup);
})();
