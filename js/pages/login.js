  'use strict';

  // ── AUTO-REDIRECT: only if a valid session was recorded within the
  // login timeframe. Uses window.authReadyPromise so we're checking
  // against the SDK's confirmed auth state, not a race-prone read of
  // auth.currentUser. ──
  (async function checkSessionAndRedirect() {
    if (!window.auth || !window.authReadyPromise) return;

    const user = await window.authReadyPromise;
    if (!user) return;

    if (window.isSessionWithinTimeframe()) {
      window.location.replace('portal.html');
    } else {
      window.clearLoginTimestamp();
      window.auth.signOut().catch(function() {});
    }
  })();

  // script.js is loaded with defer, so showToast may not exist yet if someone
  // clicks very early. Never let a missing helper silently kill a click.
  function notify(message, type) {
    if (typeof window.showToast === 'function') {
      window.showToast(message, type);
    } else {
      alert(message);
    }
  }

  // The sign-in service is loaded from vendor/ (Firebase). If it did not load,
  // say so plainly instead of failing silently.
  function authServiceReady() {
    return !!(window.auth && window.db);
  }

  // Puts the problem under the field it belongs to ('' clears it).
  function setFieldError(input, message) {
    input.classList.toggle('input-error', !!message);
    input.setAttribute('aria-invalid', message ? 'true' : 'false');
    document.getElementById(input.id + '-error').textContent = message;
  }

  // The button says what is happening while the request is in progress.
  function setBusy(button, busyLabel) {
    if (busyLabel) button.dataset.label = button.textContent;
    button.textContent = busyLabel || button.dataset.label;
    button.disabled = !!busyLabel;
    button.setAttribute('aria-busy', busyLabel ? 'true' : 'false');
  }

  // Each view has its own address: login.html, login.html#register, login.html#forgot
  const VIEWS = {
    signin:   ['login',    'Welcome back', 'Sign in to see results, reports and school notices.', 'Sign in'],
    register: ['register', 'Get an account', 'The school sets up every portal account.', 'Register'],
    forgot:   ['forgot',   'Reset password', 'We will email a reset link to your account address.', 'Reset password']
  };

  function showView() {
    const name = location.hash.slice(1);
    const view = VIEWS[name] || VIEWS.signin;
    ['login', 'register', 'forgot'].forEach(k => {
      document.getElementById('panel-' + k).style.display = k === view[0] ? 'block' : 'none';
    });
    document.getElementById('auth-heading').textContent = view[1];
    document.getElementById('auth-subheading').textContent = view[2];
    document.title = view[3] + ' | Fahmid School portal';
    document.getElementById('forgot-form-wrap').style.display = 'block';
    document.getElementById('forgot-success').style.display = 'none';
    const typed = document.getElementById('login-identifier').value.trim();
    if (view[0] === 'forgot' && typed.includes('@')) document.getElementById('forgot-email').value = typed;
  }
  window.addEventListener('hashchange', showView);

  // Admission number sign-in: the school server checks the number and password together
  // and returns a one-time sign-in token. The pupil's email is never looked up here.
  async function signInWithAdmissionNumber(admissionNo, password) {
    const res = await window.FahmidAPI.post('/auth/admission-login',
      { identifier: admissionNo, password: password }, { anonymous: true });
    return window.auth.signInWithCustomToken(res.token);
  }

  async function handleLogin(identifier, password) {
    if (!authServiceReady()) {
      const unavailable = new Error('Sign-in service unavailable');
      unavailable.code = 'app/service-unavailable';
      throw unavailable;
    }

    const id = identifier.trim();
    const result = id.includes('@')
      ? await window.auth.signInWithEmailAndPassword(id, password)
      : await signInWithAdmissionNumber(id, password);

    // Record login timestamp for the login-timeframe auto-login window.
    // Set this as soon as sign-in resolves, so any session-timeframe
    // check that runs on this page (firebase-init.js) never sees a
    // signed-in user with no timestamp.
    window.recordLoginTimestamp();

    await new Promise((resolve) => {
      if (window.auth.currentUser && window.auth.currentUser.uid === result.user.uid) {
        resolve();
        return;
      }
      const unsubscribe = window.auth.onAuthStateChanged((user) => {
        if (user && user.uid === result.user.uid) {
          unsubscribe();
          resolve();
        }
      });
      // Safety net: don't wait forever
      setTimeout(resolve, 2000);
    });

    // Keeps the name card for teachers and admins, and clears it after a pupil.
    if (window.Passkeys) await window.Passkeys.remember(result.user);

    notify('Login successful! Redirecting…', 'success');
    setTimeout(() => {
      window.location.href = 'portal.html';
    }, 400);
  }

  // Handlers are attached as soon as this script runs (it sits at the end of
  // <body>, so every element above already exists). Waiting for DOMContentLoaded
  // would also wait for every deferred script, so one slow or blocked file
  // would leave the Sign In button dead.
  function initLoginPage() {
    const form = document.getElementById('login-form');
    const btn = document.getElementById('login-btn');
    const identifierInput = document.getElementById('login-identifier');
    const passwordInput = document.getElementById('login-password');

    // Password visibility toggle
    const passwordToggle = document.getElementById('password-toggle');

    passwordToggle.addEventListener('click', () => {
      const eyeIcon = passwordToggle.querySelector('.icon-eye');
      const eyeOffIcon = passwordToggle.querySelector('.icon-eye-off');
      const isHidden = passwordInput.type === 'password';
      passwordInput.type = isHidden ? 'text' : 'password';
      eyeIcon.style.display = isHidden ? 'none' : '';
      eyeOffIcon.style.display = isHidden ? '' : 'none';
      passwordToggle.setAttribute('aria-label', isHidden ? 'Hide password' : 'Show password');
      passwordToggle.setAttribute('aria-pressed', String(isHidden));
    });

    showView();

    // ── FORGOT PASSWORD FORM SUBMIT ──
    document.getElementById('forgot-form').addEventListener('submit', async e => {
      e.preventDefault();
      const emailInput = document.getElementById('forgot-email');
      const submitBtn = document.getElementById('forgot-submit-btn');
      const email = emailInput.value.trim();

      if (!email) {
        setFieldError(emailInput, 'Enter your email address.');
        emailInput.focus();
        return;
      }

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        setFieldError(emailInput, 'That email address is not complete.');
        emailInput.focus();
        return;
      }

      if (!authServiceReady()) {
        notify('The sign-in service could not load. Please refresh the page (press Ctrl + F5).', 'danger');
        return;
      }

      setFieldError(emailInput, '');
      setBusy(submitBtn, 'Sending link…');

      try {
        // The reply is the same whether or not the address has an account,
        // so nobody can use this form to find out who is registered.
        try {
          await window.FahmidAPI.post('/email/password-reset', { email }, { anonymous: true });
        } catch (mailError) {
          if (mailError.status === 429) throw mailError;
          try {
            await window.auth.sendPasswordResetEmail(email);
          } catch (e) {
            if (e.code !== 'auth/user-not-found') throw e;
          }
        }
        document.getElementById('forgot-sent-to').textContent = email;
        document.getElementById('forgot-form-wrap').style.display = 'none';
        document.getElementById('auth-heading').textContent = 'Check your inbox';
        document.getElementById('auth-subheading').textContent = '';
        document.getElementById('forgot-success').style.display = 'block';

      } catch (err) {
        notify('Something went wrong. Please try again or contact the school.', 'danger');
        console.error('Forgot password error:', err);
      } finally {
        setBusy(submitBtn, null);
      }
    });

    // Login form submit
    form.addEventListener('submit', async e => {
      e.preventDefault();

      const identifier = identifierInput.value.trim();
      const password = passwordInput.value;

      setFieldError(identifierInput, identifier ? '' : 'Enter your email or admission number.');
      setFieldError(passwordInput, password.length >= 6 ? '' : 'Enter your password (at least 6 characters).');

      const firstInvalid = form.querySelector('.input-error');
      if (firstInvalid) { firstInvalid.focus(); return; }

      const alertBox = document.getElementById('login-alert');
      alertBox.hidden = true;
      setBusy(btn, 'Signing in…');

      try {
        await handleLogin(identifier, password);
      } catch (err) {
        let msg = 'Login failed. Please check your details and try again.';
        if (err.code === 'auth/user-not-found') msg = 'No account found with this email.';
        if (err.code === 'auth/wrong-password') msg = 'Incorrect password. Please try again.';
        if (err.code === 'auth/too-many-requests') msg = 'Too many attempts. Please wait a moment and try again.';
        if (err.code === 'auth/network-request-failed' || err.code === 'unavailable') msg = 'Network error. Please check your internet connection and try again.';
        if (err.code === 'app/service-unavailable') msg = 'The sign-in service could not load. Please refresh the page (press Ctrl + F5). If it keeps happening, tell your teacher.';

        // Messages from the school server are already written for pupils and parents.
        if (typeof err.status === 'number') msg = err.message;

        if (err.code === 'auth/invalid-credential' || err.code === 'auth/invalid-login-credentials') msg = 'That email or password is not correct.';
        alertBox.textContent = msg;
        alertBox.hidden = false;
      } finally {
        setBusy(btn, null);
      }
    });

    // Clear error styling on input
    [identifierInput, passwordInput].forEach(input => {
      input.addEventListener('input', () => setFieldError(input, ''));
    });
    document.getElementById('forgot-email').addEventListener('input', e => setFieldError(e.target, ''));

    const capsNote = document.getElementById('caps-note');
    const checkCaps = e => { if (e.getModifierState) capsNote.hidden = !e.getModifierState('CapsLock'); };
    passwordInput.addEventListener('keydown', checkCaps);
    passwordInput.addEventListener('keyup', checkCaps);
    passwordInput.addEventListener('blur', () => { capsNote.hidden = true; });
  }

  initLoginPage();

  // Photographs: each one is downloaded and decoded only shortly before it is
  // shown, then faded in over the last. A picture that fails to load is skipped.
  function initSlides() {
    const slides = Array.from(document.querySelectorAll('#login-slides img'));
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');
    const saveData = !!(navigator.connection && navigator.connection.saveData);
    const HOLD = 6000;
    let shown = 0, cursor = 0, timer = 0, busy = false;

    function schedule() {
      clearTimeout(timer);
      if (slides.length < 2 || document.hidden || still.matches || saveData) return;
      timer = setTimeout(next, HOLD);
    }

    async function next() {
      if (busy) return;
      busy = true;
      cursor = (cursor + 1) % slides.length;
      if (cursor === shown) cursor = (cursor + 1) % slides.length;
      const img = slides[cursor];
      try {
        if (!img.getAttribute('src') || (img.complete && !img.naturalWidth)) {
          img.srcset = img.dataset.srcset || img.srcset;
          img.src = img.dataset.src || img.src;
        }
        await img.decode();
        slides.forEach(s => s.classList.remove('is-prev'));
        slides[shown].classList.replace('is-on', 'is-prev');
        img.classList.add('is-on');
        shown = cursor;
      } catch (e) {
        // offline or missing: keep the current picture and try the following one later
      }
      busy = false;
      schedule();
    }

    document.addEventListener('visibilitychange', schedule);
    if (still.addEventListener) still.addEventListener('change', schedule);
    schedule();
  }
  window.addEventListener('load', initSlides);

  document.addEventListener('DOMContentLoaded', () => {
    if (typeof lucide !== 'undefined') lucide.createIcons();
  });
