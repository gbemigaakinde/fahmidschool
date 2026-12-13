/**
 * Check Result page: comfort features only (show password, "please wait").
 * No results, grades or password checks happen in the browser.
 * The form still works if this file does not load.
 */
(function () {
  'use strict';
  var form = document.getElementById('cr-form');
  var password = document.getElementById('cr-password');
  var toggle = document.getElementById('cr-toggle');
  var submit = document.getElementById('cr-submit');
  var label = document.getElementById('cr-submit-text');

  toggle.hidden = false;
  toggle.addEventListener('click', function () {
    var show = password.type === 'password';
    password.type = show ? 'text' : 'password';
    toggle.textContent = show ? 'Hide' : 'Show';
    toggle.setAttribute('aria-pressed', String(show));
    toggle.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  });

  form.addEventListener('submit', function () {
    submit.disabled = true;
    label.textContent = 'Opening your result…';
  });

  // Never leave typed details behind for the next person (including via the Back button).
  window.addEventListener('pageshow', function (event) {
    if (!event.persisted) return;
    form.reset();
    password.type = 'password';
    toggle.textContent = 'Show';
    toggle.setAttribute('aria-pressed', 'false');
    toggle.setAttribute('aria-label', 'Show password');
    submit.disabled = false;
    label.textContent = 'View result';
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(function () {});
  }
})();
