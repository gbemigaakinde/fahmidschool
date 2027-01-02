/* INPUT BLUR ZOOM RESET */
(function () {
  'use strict';

  var FOCUSABLE = 'input, select, textarea';

  function resetZoom() {
    var viewport = document.querySelector('meta[name="viewport"]');
    if (!viewport) return;

    var original = viewport.getAttribute('content');
    if (!original) return;

    viewport.setAttribute(
      'content',
      'width=device-width, initial-scale=1, maximum-scale=1'
    );

    requestAnimationFrame(function () {
      viewport.setAttribute('content', original);
    });
  }

  document.addEventListener(
    'blur',
    function (e) {
      if (e.target && e.target.matches(FOCUSABLE)) {
        resetZoom();
      }
    },
    true
  );

})();
