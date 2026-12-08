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

  toggle.hidden = false;
  toggle.addEventListener('click', function () {
    var show = password.type === 'password';
    password.type = show ? 'text' : 'password';
    toggle.textContent = show ? 'Hide' : 'Show';
    toggle.setAttribute('aria-pressed', String(show));
  });

  form.addEventListener('submit', function () {
    submit.disabled = true;
    submit.textContent = 'Please wait…';
  });

  // Never leave typed details behind for the next person (including via the Back button).
  window.addEventListener('pageshow', function (event) {
    if (!event.persisted) return;
    form.reset();
    password.type = 'password';
    toggle.textContent = 'Show';
    submit.disabled = false;
    submit.textContent = 'Show my result';
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(function () {});
  }
})();
