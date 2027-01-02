(function () {
  'use strict';

  var ICONS = {
    whatsapp: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" stroke="none" width="16" height="16"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/></svg>',
    email: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>',
    sms: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>'
  };

  function escapeAttr(s) { return String(s == null ? '' : s).replace(/"/g, '&quot;'); }
  function escapeHtml(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function isIOS() { return /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream; }

  function formatDate(value) {
    if (!value) return '';
    var d = new Date(value + 'T00:00:00');
    if (isNaN(d.getTime())) return value;
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  function buildWizard(root, config) {
    if (!root) return;
    var state = { answers: {} };
    var steps = config.questions;
    var total = steps.length;

    root.innerHTML =
      '<div class="fw-progress">' +
        '<div class="fw-progress-track"><div class="fw-progress-fill"></div></div>' +
        '<div class="fw-progress-label"></div>' +
      '</div>' +
      '<div class="fw-steps"></div>';

    var fill = root.querySelector('.fw-progress-fill');
    var label = root.querySelector('.fw-progress-label');
    var stepsWrap = root.querySelector('.fw-steps');

    var stepEls = steps.map(function (q, i) {
      var el = document.createElement('div');
      el.className = 'fw-step';
      el.dataset.index = i;

      var helperHtml = q.helper ? '<p class="fw-helper">' + q.helper + '</p>' : '';
      var reqHtml = q.required ? ' <span class="fw-required">*</span>' : ' <span class="fw-optional">(optional)</span>';
      var inputHtml = '';

      if (q.type === 'select') {
        var optsClass = 'fw-options' + (q.columns === 3 ? ' fw-options-3col' : '');
        inputHtml = '<div class="' + optsClass + '" role="group">' +
          q.options.map(function (opt) {
            return '<button type="button" class="fw-option-btn" data-value="' + escapeAttr(opt.value) + '" data-index="' + i + '">' + escapeHtml(opt.label) + '</button>';
          }).join('') +
          '</div>';
      } else if (q.type === 'textarea') {
        inputHtml = '<textarea class="fw-input" data-index="' + i + '" placeholder="' + escapeAttr(q.placeholder || '') + '" rows="5"></textarea>';
      } else {
        inputHtml = '<input class="fw-input" type="' + q.type + '" data-index="' + i + '" placeholder="' + escapeAttr(q.placeholder || '') + '" autocomplete="' + (q.autocomplete || 'off') + '">';
      }

      var navHtml = '<div class="fw-nav">' +
        (i > 0 ? '<button type="button" class="fw-btn fw-btn-back">Back</button>' : '<span></span>') +
        (q.type === 'select' ? '<span></span>' : '<button type="button" class="fw-btn fw-btn-next">' + (i === total - 1 ? 'Review Answers' : 'Next') + '</button>') +
        '</div>';

      el.innerHTML =
        '<p class="fw-eyebrow">' + (config.eyebrow || '') + '</p>' +
        '<h3 class="fw-question">' + q.label + reqHtml + '</h3>' +
        helperHtml +
        '<div class="fw-input-wrap">' + inputHtml + '</div>' +
        navHtml;

      stepsWrap.appendChild(el);
      return el;
    });

    var reviewEl = document.createElement('div');
    reviewEl.className = 'fw-step fw-review-step';
    reviewEl.dataset.index = total;
    reviewEl.innerHTML =
      '<p class="fw-eyebrow">Almost Done</p>' +
      '<h3 class="fw-question">Review Your Answers</h3>' +
      '<p class="fw-helper">Everything look right? Choose how you\'d like to send this to us.</p>' +
      '<div class="fw-review-list"></div>' +
      '<div class="fw-nav"><button type="button" class="fw-btn fw-btn-back">Back</button><span></span></div>' +
      '<div class="fw-send-section">' +
        '<p class="fw-send-label">Send this to Fahmid School via:</p>' +
        '<div class="fw-send-options">' +
          '<button type="button" class="fw-send-btn fw-send-whatsapp">' + ICONS.whatsapp + ' WhatsApp</button>' +
          '<button type="button" class="fw-send-btn fw-send-email">' + ICONS.email + ' Email</button>' +
          '<button type="button" class="fw-send-btn fw-send-sms">' + ICONS.sms + ' Text Message</button>' +
        '</div>' +
        '<p class="fw-send-note">This opens the app of your choice with everything already filled in — just hit send from there.</p>' +
      '</div>';
    stepsWrap.appendChild(reviewEl);

    var allSteps = stepEls.concat([reviewEl]);

    var __first = true;
    function showStep(index) {
      allSteps.forEach(function (el, i) { el.classList.toggle('fw-active', i === index); });
      var pct = Math.round((Math.min(index, total) / total) * 100);
      fill.style.width = pct + '%';
      label.textContent = index >= total ? 'Review' : ('Step ' + (index + 1) + ' of ' + total);
      var active = allSteps[index];
      var focusEl = active.querySelector('.fw-input, .fw-option-btn');
      if (focusEl && !__first) setTimeout(function () { focusEl.focus({ preventScroll: true }); }, 300);
      if (index === total) renderReview();
      if (!__first) { root.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
      __first = false;
    }

    function goNext(i) {
      var q = steps[i];
      if (q && q.required) {
        var val = state.answers[q.id];
        if (!val || !String(val).trim()) {
          var input = allSteps[i].querySelector('.fw-input');
          if (input) { input.classList.add('fw-input-error'); input.focus(); }
          return;
        }
      }
      showStep(i + 1);
    }

    function goBack(i) { showStep(Math.max(0, i - 1)); }

    stepsWrap.querySelectorAll('.fw-input').forEach(function (input) {
      var i = parseInt(input.dataset.index, 10);
      var q = steps[i];
      input.addEventListener('input', function () {
        state.answers[q.id] = input.value;
        input.classList.remove('fw-input-error');
      });
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && input.tagName !== 'TEXTAREA') { e.preventDefault(); goNext(i); }
      });
    });

    stepsWrap.querySelectorAll('.fw-option-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var i = parseInt(btn.dataset.index, 10);
        var q = steps[i];
        state.answers[q.id] = btn.dataset.value;
        allSteps[i].querySelectorAll('.fw-option-btn').forEach(function (b) { b.classList.remove('fw-option-selected'); });
        btn.classList.add('fw-option-selected');
        setTimeout(function () { goNext(i); }, 350);
      });
    });

    stepsWrap.querySelectorAll('.fw-btn-next').forEach(function (btn) {
      btn.addEventListener('click', function () { goNext(parseInt(btn.closest('.fw-step').dataset.index, 10)); });
    });

    stepsWrap.querySelectorAll('.fw-btn-back').forEach(function (btn) {
      btn.addEventListener('click', function () { goBack(parseInt(btn.closest('.fw-step').dataset.index, 10)); });
    });

    function renderReview() {
      var list = reviewEl.querySelector('.fw-review-list');
      list.innerHTML = steps.map(function (q, i) {
        var raw = state.answers[q.id];
        var display;
        if (q.type === 'select') {
          var opt = q.options.find(function (o) { return o.value === raw; });
          display = opt ? opt.label : '';
        } else if (q.type === 'date') {
          display = formatDate(raw);
        } else {
          display = raw;
        }
        var shown = display && String(display).trim()
          ? escapeHtml(display)
          : '<span class="fw-review-empty">Not answered</span>';
        return '<div class="fw-review-item">' +
          '<div class="fw-review-text"><span class="fw-review-q">' + escapeHtml(q.reviewLabel || q.label) + '</span><span class="fw-review-a">' + shown + '</span></div>' +
          '<button type="button" class="fw-review-edit" data-index="' + i + '">Edit</button>' +
        '</div>';
      }).join('');

      list.querySelectorAll('.fw-review-edit').forEach(function (btn) {
        btn.addEventListener('click', function () { showStep(parseInt(btn.dataset.index, 10)); });
      });
    }

    function buildMessage() { return config.formatMessage(state.answers, steps); }

    reviewEl.querySelector('.fw-send-whatsapp').addEventListener('click', function () {
      var url = 'https://wa.me/' + config.whatsappNumber + '?text=' + encodeURIComponent(buildMessage());
      window.open(url, '_blank', 'noopener');
      window.showToast && window.showToast('Opening WhatsApp with your answers filled in…', 'success', 5000);
    });

    reviewEl.querySelector('.fw-send-email').addEventListener('click', function () {
      var subject = config.emailSubject(state.answers, steps);
      window.location.href = 'mailto:' + config.email + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(buildMessage());
      window.showToast && window.showToast('Opening your email app with your answers filled in…', 'success', 5000);
    });

    reviewEl.querySelector('.fw-send-sms').addEventListener('click', function () {
      var sep = isIOS() ? '&' : '?';
      window.location.href = 'sms:' + config.smsNumber + sep + 'body=' + encodeURIComponent(buildMessage());
      window.showToast && window.showToast('Opening your messaging app with your answers filled in…', 'success', 5000);
    });

    showStep(0);
  }

  window.FahmidWizard = { build: buildWizard };
})();
