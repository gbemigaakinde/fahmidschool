'use strict';

/* 404 page: show the address that was asked for, and offer "Previous page"
   only when the visitor arrived from another page on this site. */
(function () {
  const path = document.getElementById('nf-path');
  if (path) {
    let asked = window.location.pathname;
    try { asked = decodeURIComponent(asked); } catch (e) { /* keep the raw form */ }
    path.textContent = asked; // textContent only: the address is untrusted input
    path.title = asked;
  }

  const back = document.getElementById('nf-back');
  if (back && window.history.length > 1 &&
      document.referrer.indexOf(window.location.origin + '/') === 0) {
    back.hidden = false;
    back.addEventListener('click', () => window.history.back());
  }

  if (window.lucide) window.lucide.createIcons();
})();
