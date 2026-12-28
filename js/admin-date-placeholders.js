/* Phones show an empty date/time box as blank. This puts a hint inside it
   until a value is chosen. It never changes what the box saves. */
(function () {
  'use strict';
  var PICK = 'input[type="date"], input[type="datetime-local"], input[type="time"]';
  var TEXT = {
    'teacher-dob': 'Tap to pick date of birth',
    'pupil-dob': 'Tap to pick date of birth',
    'teacher-date-joined': 'Tap to pick date joined',
    'session-start-date': 'Tap to pick the first day',
    'session-end-date': 'Tap to pick the last day',
    'resumption-date': 'Tap to pick resumption date',
    'cal-date': 'Tap to pick a date',
    'cal-date-end': 'Tap to pick the last day',
    'announce-send-at': 'Tap to pick date and time',
    'announce-expires-at': 'Optional: never auto-delete'
  };
  var proto = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');

  function mark(input) {
    if (input.parentNode && input.parentNode.classList.contains('adp')) {
      input.parentNode.classList.toggle('has-value', !!proto.get.call(input));
    }
  }

  function enhance(input) {
    var parent = input.parentNode;
    if (!parent || input.disabled || parent.classList.contains('adp') || parent.classList.contains('fcd-date')) return;
    var box = document.createElement('span');
    box.className = 'adp';
    var hint = document.createElement('span');
    hint.className = 'adp-ph';
    hint.setAttribute('aria-hidden', 'true');
    hint.textContent = TEXT[input.id] ||
      (input.classList.contains('ttm-t-start') ? 'Start' :
       input.classList.contains('ttm-t-end') ? 'End' :
       input.type === 'time' ? 'Pick time' : 'Tap to pick a date');
    parent.insertBefore(box, input);
    box.appendChild(input);
    box.appendChild(hint);
    // Also update when other code fills or clears the box
    Object.defineProperty(input, 'value', {
      configurable: true,
      get: function () { return proto.get.call(this); },
      set: function (v) { proto.set.call(this, v); mark(this); }
    });
    input.addEventListener('input', function () { mark(input); });
    input.addEventListener('change', function () { mark(input); });
    mark(input);
  }

  function scan() { document.querySelectorAll(PICK).forEach(enhance); }

  document.addEventListener('reset', function (e) {
    setTimeout(function () { e.target.querySelectorAll(PICK).forEach(mark); });
  }, true);

  function start() {
    scan();
    new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
