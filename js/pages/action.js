    'use strict';

    // ── Firebase config ──
    const firebaseConfig = {
      apiKey: "AIzaSyD0A1zJ9bGCwk_UioAbgsNWrV2M9C51aDo",
      authDomain: "fahmid-school.firebaseapp.com",
      projectId: "fahmid-school",
      storageBucket: "fahmid-school.firebasestorage.app",
      messagingSenderId: "48604608508",
      appId: "1:48604608508:web:5b387a2de260b9851a6479"
    };

    // Stays null if the sign-in library did not download.
    let auth = null;
    if (window.firebase) {
      if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
      auth = firebase.auth();
    }
    document.getElementById('copyright-year').textContent = new Date().getFullYear();

    // ── Toast ──
    function showToast(message, type = 'info', duration = 4000) {
      const container = document.getElementById('toast-container');
      const svg = d => `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
      const shapes = {
        success: '<circle cx="10" cy="10" r="8.2"/><path d="M6.4 10.3l2.4 2.4 4.8-5"/>',
        danger:  '<circle cx="10" cy="10" r="8.2"/><path d="M10 5.8v5M10 14v.1"/>',
        warning: '<path d="M10 2.8l8 14H2z"/><path d="M10 8v3.8M10 14.3v.1"/>',
        info:    '<circle cx="10" cy="10" r="8.2"/><path d="M10 9.2v5M10 6v.1"/>'
      };
      const toast = document.createElement('div');
      toast.className = `toast toast-${type}`;
      toast.setAttribute('role', type === 'danger' ? 'alert' : 'status');
      const icon = document.createElement('span');
      icon.className = 'toast-icon';
      icon.innerHTML = svg(shapes[type] || shapes.info);
      const msg = document.createElement('span');
      msg.className = 'toast-body';
      msg.textContent = message;
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'toast-close';
      close.setAttribute('aria-label', 'Dismiss notification');
      close.innerHTML = svg('<path d="M4 4l12 12M16 4L4 16"/>');
      toast.append(icon, msg, close);
      container.appendChild(toast);
      requestAnimationFrame(() => toast.classList.add('show'));
      const dismiss = () => {
        toast.classList.remove('show');
        toast.classList.add('hide');
        setTimeout(() => toast.remove(), 350);
      };
      let timer = setTimeout(dismiss, duration);
      close.addEventListener('click', () => { clearTimeout(timer); dismiss(); });
      toast.addEventListener('mouseenter', () => clearTimeout(timer));
      toast.addEventListener('mouseleave', () => { timer = setTimeout(dismiss, duration); });
    }

    // ── State switcher ──
    function showState(id) {
      document.querySelectorAll('.state-panel').forEach(p => p.classList.toggle('active', p.id === id));
      const heading = document.querySelector('#' + id + ' h1');
      if (heading && heading.tabIndex === -1) heading.focus({ preventScroll: true });
    }

    // A dead link, or (with retry) a problem that may pass, such as no network.
    function showProblem(reason, title, retry) {
      document.querySelector('#state-invalid h1').textContent = title || 'This link no longer works';
      document.getElementById('invalid-reason').textContent = reason;
      document.getElementById('retry-btn').hidden = !retry;
      showState('state-invalid');
    }
    document.getElementById('retry-btn').addEventListener('click', () => location.reload());

    // ── Password toggle ──
    function setupToggle(toggleId, inputId) {
      const btn = document.getElementById(toggleId);
      const input = document.getElementById(inputId);
      if (!btn || !input) return;
      btn.addEventListener('click', () => {
        const isHidden = input.type === 'password';
        input.type = isHidden ? 'text' : 'password';
        btn.querySelector('.icon-eye').style.display = isHidden ? 'none' : '';
        btn.querySelector('.icon-eye-off').style.display = isHidden ? '' : 'none';
        btn.setAttribute('aria-label', isHidden ? 'Hide password' : 'Show password');
        btn.setAttribute('aria-pressed', String(isHidden));
      });
    }

    setupToggle('toggle-new', 'new-password');
    setupToggle('toggle-confirm', 'confirm-password');

    // ── Password strength ──
    const segments = [1, 2, 3, 4].map(n => document.getElementById('seg-' + n));
    const strengthLabel = document.getElementById('strength-label');

    function getStrength(password) {
      if (password.length < 8) return password ? 1 : 0;
      let score = 1;
      if (password.length >= 12) score++;
      if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score++;
      if (/[0-9]/.test(password) && /[^A-Za-z0-9]/.test(password)) score++;
      return score;
    }

    function setFieldError(input, message) {
      input.classList.toggle('input-error', !!message);
      input.setAttribute('aria-invalid', message ? 'true' : 'false');
      document.getElementById(input.id + '-error').textContent = message;
    }

    document.getElementById('new-password').addEventListener('input', function () {
      const score = getStrength(this.value);
      segments.forEach((seg, i) => seg.classList.toggle('on', i < score));
      strengthLabel.textContent = !this.value ? '' : this.value.length < 8 ? 'Too short' : ['Weak', 'Fair', 'Good', 'Strong'][score - 1];
      setFieldError(this, '');
    });
    document.getElementById('confirm-password').addEventListener('input', function () { setFieldError(this, ''); });

    // ── Read URL parameters ──
    const params = new URLSearchParams(window.location.search);
    const mode = params.get('mode');
    const oobCode = params.get('oobCode');

    // ── Verify the code with Firebase ──
    const isOffline = err => err && err.code === 'auth/network-request-failed';
    const offline = () => showProblem('Check your internet connection, then try again.', 'We could not check this link', true);

    async function init() {
      const emailMode = mode === 'verifyEmail' || mode === 'verifyAndChangeEmail';

      if (!oobCode) {
        showProblem('The link is incomplete. Open it again from the email, or request a new one from the sign-in page.');
        return;
      }
      if (!emailMode && mode !== 'resetPassword') {
        showProblem('This link is not recognised. Please return to the sign-in page.');
        return;
      }
      if (!auth) {
        showProblem('The page did not load completely. Check your connection, then try again.', 'We could not check this link', true);
        return;
      }

      // Email confirmation links (no form needed)
      if (emailMode) {
        try {
          await auth.applyActionCode(oobCode);
          document.querySelector('#state-success h1').textContent = 'Email confirmed';
          document.querySelector('#state-success p').textContent = 'Thank you. You can now sign in to your school account.';
          showState('state-success');
        } catch (err) {
          if (isOffline(err)) offline();
          else showProblem('This link has expired or has already been used. Please sign in and ask for a new one.');
        }
        return;
      }

      try {
        // Verify the code is still valid before showing the form
        const email = await auth.verifyPasswordResetCode(oobCode);
        if (email) {
          document.getElementById('reset-username').value = email;
          document.getElementById('reset-for').textContent = 'For the account ' + email;
        }
        showState('state-reset-form');
        document.getElementById('new-password').focus();
      } catch (err) {
        if (isOffline(err)) offline();
        else showProblem(err.code === 'auth/expired-action-code'
          ? 'This reset link has expired. Please request a new one from the sign-in page.'
          : 'This reset link has already been used or is not valid. Please request a new one from the sign-in page.');
      }
    }

    init();

    // ── Handle form submission ──
    let saving = false;
    document.getElementById('reset-form').addEventListener('submit', async e => {
      e.preventDefault();
      if (saving) return;
      const newInput = document.getElementById('new-password');
      const confirmInput = document.getElementById('confirm-password');
      const submitBtn = document.getElementById('reset-submit-btn');
      const newPass = newInput.value;

      setFieldError(newInput, newPass.length >= 8 ? '' : 'Use at least 8 characters.');
      if (newPass.length < 8) { newInput.focus(); return; }
      setFieldError(confirmInput, newPass === confirmInput.value ? '' : 'The two passwords do not match.');
      if (newPass !== confirmInput.value) { confirmInput.focus(); return; }

      saving = true;
      submitBtn.disabled = true;
      submitBtn.textContent = 'Saving…';

      try {
        await auth.confirmPasswordReset(oobCode, newPass);
        showState('state-success');
      } catch (err) {
        if (err.code === 'auth/expired-action-code' || err.code === 'auth/invalid-action-code') {
          showProblem('This reset link has expired or has already been used. Please request a new one from the sign-in page.');
        } else if (err.code === 'auth/weak-password') {
          setFieldError(newInput, 'That password is too easy to guess. Choose a longer one.');
          newInput.focus();
        } else {
          showToast(isOffline(err)
            ? 'No connection. Your password was not changed. Please try again.'
            : 'Something went wrong. Please try again or contact the school office.', 'danger', 6000);
        }
      } finally {
        saving = false;
        submitBtn.disabled = false;
        submitBtn.textContent = 'Save new password';
      }
    });
