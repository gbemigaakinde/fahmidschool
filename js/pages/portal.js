    'use strict';

    /* ── UI helpers ── */
    const statusEl  = document.getElementById('portal-status');
    const card      = document.getElementById('portal-card');
    const fill      = document.getElementById('portal-progress-fill');
    const stepAuth  = document.getElementById('step-auth');
    const stepRole  = document.getElementById('step-role');
    const stepRedir = document.getElementById('step-redirect');

    function setStatus(msg) {
      statusEl.style.opacity = '0';
      setTimeout(() => {
        statusEl.textContent = msg;
        statusEl.style.opacity = '1';
      }, 180);
    }

    function markDone(el)   { el.classList.remove('active'); el.classList.add('done'); }
    function markActive(el) { el.classList.remove('done');   el.classList.add('active'); }
    function setProgress(part) { fill.style.transform = 'scaleX(' + part + ')'; }
    /* ── Where to send each role ── */
    const HOME = { admin: 'admin.html', teacher: 'teacher.html', pupil: 'pupil.html' };
    const ALLOWED = {
      admin: ['admin', 'print-class', 'print-results', 'receipt'],
      teacher: ['teacher', 'print-results'],
      pupil: ['pupil', 'cbt', 'print-results', 'receipt']
    };

    // Returns to the page the person asked for, only if it is on this site and open to their role.
    function destination(role) {
      try {
        const next = new URL(new URLSearchParams(location.search).get('next') || '', location.origin);
        const name = next.pathname.slice(1).replace(/\.html$/, '');
        if (next.origin === location.origin && ALLOWED[role].includes(name)) return name + '.html' + next.search;
      } catch (e) {}
      return HOME[role];
    }

    // Confirms the server lets this person in, then downloads the page's files
    // while the book is still on screen.
    async function preload(url) {
      const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok || res.redirected) throw new Error('The server did not allow ' + url);
      const page = new DOMParser().parseFromString(await res.text(), 'text/html');
      const files = [...page.querySelectorAll('script[src], link[rel="stylesheet"]')]
        .map(el => new URL(el.getAttribute('src') || el.getAttribute('href'), location.origin))
        .filter(u => u.origin === location.origin);
      const all = Promise.allSettled(files.map(u => fetch(u).then(r => r.blob())));
      await Promise.race([all, new Promise(done => setTimeout(done, 8000))]);
    }

    /* ── MAIN PORTAL LOGIC ── */
    (async function initPortal() {
      setStatus('Verifying your session…');

      // Wait for Firebase's own confirmation that auth state has been
      // restored (or confirmed absent) — this is what fixes the
      // "please log in to continue" bug on a fresh/first-time load,
      // since polling auth.currentUser directly can race the restore.
      const user = await window.authReadyPromise;

      if (!user) {
        console.warn('⚠️ No auth session found — redirecting to login.');
        setStatus('Please log in to continue.');
        setTimeout(() => window.location.replace('login'), 1200);
        return;
      }

      // Double-check the login-timeframe window. firebase-init.js also
      // enforces this in the background, but checking here means we
      // never briefly flash the portal for an expired session.
      if (!window.isSessionWithinTimeframe()) {
        console.warn('⚠️ Session timeframe expired — redirecting to login.');
        setStatus('Your session has expired. Please log in again.');
        window.clearLoginTimestamp();
        await window.auth.signOut().catch(() => {});
        setTimeout(() => window.location.replace('login'), 1200);
        return;
      }

      try {
        // A fresh token compares two server times, so a wrong phone clock does not matter.
        const signIn = await user.getIdTokenResult(true).catch(() => user.getIdTokenResult());
        if (Date.parse(signIn.issuedAtTime) - Date.parse(signIn.authTime) >= window.SESSION_TIMEFRAME_MS) {
          setStatus('Your session has expired. Please log in again.');
          window.clearLoginTimestamp();
          await window.auth.signOut().catch(() => {});
          setTimeout(() => window.location.replace('login'), 1200);
          return;
        }

        markDone(stepAuth);
        markActive(stepRole);
        setProgress(0.55);
        setStatus('Checking your access level…');

        let attempts = 0;
        let userDoc  = null;

        while (attempts < 3 && !userDoc) {
          try {
            const doc = await db.collection('users').doc(user.uid).get();
            userDoc = doc; // a missing profile is an answer too: never loop on it
          } catch (error) {
            attempts++;
            console.warn(`Attempt ${attempts}/3 failed:`, error.code);
            if (attempts < 3) {
              await new Promise(resolve => setTimeout(resolve, 1000 * attempts));
            }
          }
        }

        if (!userDoc) { // could not reach the database: stay signed in
          card.classList.add('error');
          setStatus('Could not reach the school records. Check your connection and refresh this page.');
          return;
        }

        if (userDoc.exists) {
          const role = userDoc.data().role;

          if (!HOME[role]) throw new Error('Unknown role: ' + role);

          markDone(stepRole);
          markActive(stepRedir);
          setProgress(0.75);
          setStatus(`Getting your ${role} portal ready…`);

          window.setPortalPass(await user.getIdToken());
          const url = destination(role);
          try {
            await preload(url);
          } catch (error) {
            // Stay signed in and let the person retry. Never bounce in a loop.
            console.error(error);
            card.classList.add('error');
            setStatus('Could not open your portal. Check your connection and refresh this page.');
            return;
          }

          setProgress(1);
          await window.bookShown;
          if (window.closeBook) await window.closeBook();
          window.location.replace(url);

        } else {
          throw new Error('User profile not found');
        }

      } catch (error) {
        console.error('Portal redirect error:', error);
        card.classList.add('error');
        setStatus('Error loading your profile. Redirecting to login…');

        if (window.showToast) {
          window.showToast('Unable to load your profile. Please log in again.', 'danger', 5000);
        }

        await auth.signOut();

        setTimeout(() => {
          window.location.replace('login');
        }, 3000);
      }
    })();

    addEventListener('pageshow', e => { if (e.persisted) location.reload(); });

    let alreadyLoaded = false;
    auth.onAuthStateChanged((user) => {
      if (user) {
        alreadyLoaded = true;
        return;
      }
      if (alreadyLoaded) {
        setStatus('Session expired. Please log in again.');
        if (window.showToast) {
          window.showToast('Session expired. Please log in again.', 'warning');
        }
        setTimeout(() => window.location.replace('login'), 1200);
      }
    });
