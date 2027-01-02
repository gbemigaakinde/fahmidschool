/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Announcements for teachers and pupils: school letters + phone alerts.
 *
 * The server (Cloudflare Worker) decides who sees what and sends the alerts.
 * This file only does what must happen in the browser: draw the letters and
 * ask the phone for permission to show notifications.
 *
 * Phone alerts are on by default. The phone itself insists on asking "Allow
 * notifications?" once, and only after a tap, so the question appears on the
 * person's first tap in the portal. They stay on until the person turns them off.
 *
 * Nothing is added inside the page layout, so the portal header is never pushed down:
 * a round envelope button floats in the corner and letters open on top of the page.
 *
 * This script sits at the very top of <body> so the button is there at once, before the
 * rest of the portal has loaded. Letters are fetched as soon as the sign-in is known.
 * The window grows out of the button and shrinks back into it.
 */
'use strict';

(function () {

  var SEEN_KEY = 'fahmid_letters_shown';      // letters already popped up in this tab
  var OPEN_KEY = 'fahmid_open_letter';        // letter whose phone alert was tapped
  var OFF_KEY = 'fahmid_push_off';            // this person switched alerts off here
  var ASKED_KEY = 'fahmid_push_asked';         // the phone's question was shown in this visit
  var FEED_KEY = 'fahmid_letters2_';            // the letters, remembered in this tab
  var FRESH_MS = 5 * 60 * 1000;                // ask the server again only after this long
  var COUNT_KEY = 'fahmid_unread_';            // last unread number, to show on the button at once

  var state = { role: '', uid: '', recipient: '', items: [], error: false, view: 'list', index: 0, loaded: false, closing: false, push: 'checking', lastFocus: null };
  var ui = null;
  var publicKey = null;

  function store(kind, key, value) {
    try {
      var s = window[kind];
      if (value === undefined) return s.getItem(key);
      if (value === null) s.removeItem(key); else s.setItem(key, value);
    } catch (e) {}
    return null;
  }

  // Remember a tapped alert even if the person has to sign in first.
  var fromUrl = new URLSearchParams(window.location.search).get('announcement');
  if (fromUrl) {
    store('sessionStorage', OPEN_KEY, fromUrl);
    try { history.replaceState(null, '', window.location.pathname + window.location.hash); } catch (e) {}
  }

  function api(path, body) { return window.FahmidAPI.post(path, body); }
  function toast(msg, type) { if (window.showToast) window.showToast(msg, type || 'info', 5000); }
  function esc(v) {
    return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  }
  function niceDate(iso) {
    var d = iso ? new Date(iso) : new Date();
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  }
  function unread() { return state.items.filter(function (a) { return !a.read; }); }

  var ICONS = {
    mail: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 7 8.5 6 8.5-6"/></svg>',
    close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    left: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg>',
    right: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>',
    bell: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7 2.5 7h-17S6 15 6 9"/><path d="M10 20a2.2 2.2 0 0 0 4 0"/></svg>'
  };

  /* ───────────── page elements ───────────── */

  function build() {
    if (ui) return;
    var style = document.createElement('style');
    style.id = 'ann-shared-css';
    style.textContent = CSS;
    document.head.appendChild(style);

    var root = document.createElement('div');
    root.className = 'ltr-root ltr-root--' + state.role;
    root.innerHTML =
      '<button type="button" class="ltr-fab" data-act="inbox">' + ICONS.mail + '<span class="ltr-badge" hidden></span></button>' +
      '<div class="ltr-overlay" hidden><div class="ltr-dialog" role="dialog" aria-modal="true" aria-label="School letters" tabindex="-1"></div></div>';
    document.body.appendChild(root);

    ui = {
      root: root,
      fab: root.querySelector('.ltr-fab'),
      badge: root.querySelector('.ltr-badge'),
      overlay: root.querySelector('.ltr-overlay'),
      dialog: root.querySelector('.ltr-dialog')
    };
    root.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
  }

  function refreshBadge() {
    var n = unread().length;
    ui.badge.textContent = n > 9 ? '9+' : String(n);
    ui.badge.hidden = !n;
    ui.fab.setAttribute('aria-label', 'School letters' + (n ? ', ' + n + ' unread' : ''));
    if (state.loaded) store('localStorage', COUNT_KEY + state.role, String(n));
  }

  // Before the letters arrive, the button shows the number from last time.
  function showLastCount() {
    var n = Number(store('localStorage', COUNT_KEY + state.role)) || 0;
    ui.badge.textContent = n > 9 ? '9+' : String(n);
    ui.badge.hidden = !n;
    ui.fab.setAttribute('aria-label', 'School letters' + (n ? ', ' + n + ' unread' : ''));
  }

  function paragraphs(content) {
    return content.split(/\n\s*\n/).map(function (p) {
      return '<p>' + esc(p.trim()).replace(/\n/g, '<br>') + '</p>';
    }).join('');
  }

  function letterHTML(a) {
    var hasGreeting = /^\s*(dear|hello|hi|assalam|as-salam|good (morning|afternoon|evening))\b/i.test(a.content);
    var hasSignOff = /(yours (faithfully|sincerely|truly)|(kind|best|warm) regards|\bmanagement\b\.?\s*$)/i.test(a.content.slice(-160));
    // Addressed by name, as the school has it on record; general wording if there is none.
    var greeting = 'Dear ' + (state.recipient ? esc(state.recipient) : state.role === 'teacher' ? 'Teacher' : 'Parent and Pupil') + ',';
    var stamp = a.priority === 'urgent' ? 'Urgent' : a.priority === 'important' ? 'Important' : '';
    var total = state.items.length;

    return '' +
      '<div class="ltr-bar">' +
        '<button type="button" class="ltr-link" data-act="inbox">' + ICONS.left + 'All letters</button>' +
        '<button type="button" class="ltr-x" data-act="close" aria-label="Close">' + ICONS.close + '</button>' +
      '</div>' +
      '<div class="ltr-scroll">' +
        '<article class="ltr-paper ltr-paper--' + esc(a.priority) + '">' +
          '<header class="ltr-head">' +
            '<img src="icons/icon-192.png" alt="">' +
            '<div><div class="ltr-school">Fahmid Nursery &amp; Primary School</div>' +
            '<div class="ltr-office">Office of the School Administration</div></div>' +
          '</header>' +
          '<div class="ltr-dateline">' +
            (stamp ? '<span class="ltr-stamp">' + stamp + '</span>' : '<span></span>') +
            '<time>' + niceDate(a.createdAt) + '</time>' +
          '</div>' +
          (hasGreeting ? '' : '<p class="ltr-greeting">' + greeting + '</p>') +
          '<h2 class="ltr-subject">' + esc(a.title) + '</h2>' +
          '<div class="ltr-body">' + paragraphs(a.content) + '</div>' +
          (hasSignOff ? '' : '<footer class="ltr-sign">Yours faithfully,<span>The Management</span></footer>') +
        '</article>' +
      '</div>' +
      '<div class="ltr-actions">' +
        (total > 1
          ? '<div class="ltr-pager">' +
              '<button type="button" data-act="prev" aria-label="Newer letter"' + (state.index === 0 ? ' disabled' : '') + '>' + ICONS.left + '</button>' +
              '<span>' + (state.index + 1) + ' of ' + total + '</span>' +
              '<button type="button" data-act="next" aria-label="Older letter"' + (state.index >= total - 1 ? ' disabled' : '') + '>' + ICONS.right + '</button>' +
            '</div>'
          : '<span></span>') +
        (a.read
          ? '<button type="button" class="ltr-btn ltr-btn--solid" data-act="close">Close</button>'
          : '<button type="button" class="ltr-btn ltr-btn--solid" data-act="read">I have read this</button>') +
      '</div>';
  }

  function pushHTML() {
    var p = state.push;
    var text = {
      checking: 'Checking this device...',
      on: 'On. School notices will appear in your notification bar.',
      off: 'Off. Turn on to get school notices in your notification bar.',
      blocked: 'Blocked. Allow notifications for this site in your browser settings, then reload.',
      ios: 'On iPhone or iPad: tap Share, then "Add to Home Screen", open the app from there and turn alerts on.',
      unsupported: 'This browser cannot show notifications. Try Chrome on Android.',
      unavailable: 'Phone alerts are not available yet.'
    }[p];
    var buttons = p === 'on'
      ? '<button type="button" class="ltr-btn" data-act="push-test">Send test</button><button type="button" class="ltr-btn" data-act="push-off">Turn off</button>'
      : p === 'off' ? '<button type="button" class="ltr-btn ltr-btn--solid" data-act="push-on">Turn on</button>' : '';
    return '<section class="ltr-push">' + ICONS.bell + '<div><strong>Phone alerts</strong><span>' + text + '</span>' +
      (buttons ? '<div class="ltr-push-btns">' + buttons + '</div>' : '') + '</div></section>';
  }

  function inboxHTML() {
    var list;
    if (state.error) {
      list = '<div class="ltr-empty">Letters could not be loaded.<br><button type="button" class="ltr-btn" data-act="retry">Try again</button></div>';
    } else if (!state.loaded) {
      list = '<div class="ltr-empty" role="status">Fetching your letters...</div>';
    } else if (!state.items.length) {
      list = '<div class="ltr-empty">No letters at the moment.</div>';
    } else {
      list = '<p class="ltr-hint">Tap a letter to read it in full.</p>' +
        '<ul class="ltr-list">' + state.items.map(function (a, i) {
          return '<li><button type="button" data-act="open" data-i="' + i + '" class="' + (a.read ? '' : 'is-unread') + '">' +
            '<span class="ltr-row-top"><strong>' + esc(a.title) + '</strong></span>' +
            '<span class="ltr-row-text">' + esc(a.content.slice(0, 160)) + '</span>' +
            '<span class="ltr-row-foot">' +
              '<span class="ltr-row-meta"><time>' + niceDate(a.createdAt) + '</time>' +
                (a.priority !== 'normal' ? '<em class="ltr-tag ltr-tag--' + esc(a.priority) + '">' + esc(a.priority) + '</em>' : '') + '</span>' +
              '<span class="ltr-row-open">' + (a.read ? 'Read again' : 'Open letter') + ICONS.right + '</span>' +
            '</span></button></li>';
        }).join('') + '</ul>';
    }
    return '<div class="ltr-bar ltr-bar--title"><h2>School letters</h2>' +
      '<button type="button" class="ltr-x" data-act="close" aria-label="Close">' + ICONS.close + '</button></div>' +
      '<div class="ltr-scroll">' + pushHTML() + list + '</div>';
  }

  function render() {
    if (!ui || ui.overlay.hidden) return;
    var a = state.items[state.index];
    var letter = state.view === 'letter' && a;
    ui.dialog.className = 'ltr-dialog ' + (letter ? 'ltr-dialog--letter' : 'ltr-dialog--inbox');
    ui.dialog.innerHTML = letter ? letterHTML(a) : inboxHTML();
  }

  /* ───────────── opening out of the button, closing back into it ───────────── */

  var running = [];
  function stopMotion() { running.forEach(function (a) { a.cancel(); }); running = []; }
  function calm() { return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; }

  // Scaling around the button's own centre makes the window come from, and return to, that spot.
  function fromButton() {
    var f = ui.fab.getBoundingClientRect();
    var d = ui.dialog.getBoundingClientRect();
    ui.dialog.style.transformOrigin = (f.left + f.width / 2 - d.left) + 'px ' + (f.top + f.height / 2 - d.top) + 'px';
    return 'scale(' + Math.min(0.14, f.width / (d.width || 1)) + ')';
  }

  function animate(opening) {
    stopMotion();
    if (!ui.dialog.animate) return null;
    var shade = [{ backgroundColor: 'rgba(14,18,40,0)' }, { backgroundColor: 'rgba(14,18,40,.62)' }];
    var sheet;
    if (calm()) sheet = [{ opacity: 0 }, { opacity: 1 }];
    else {
      var small = fromButton();
      sheet = [
        { transform: small, opacity: 0, borderRadius: '50%' },
        // Round like the button only at the very start, then a normal window.
        { opacity: 1, borderRadius: '28px', offset: 0.25 },
        { transform: 'none', opacity: 1, borderRadius: '16px' }
      ];
    }
    // Closing is the same path walked backwards, a little quicker.
    var timing = {
      duration: calm() ? 140 : opening ? 380 : 280,
      easing: opening ? 'cubic-bezier(.2,.85,.25,1)' : 'cubic-bezier(.45,0,.75,.35)',
      direction: 'normal', fill: 'both'
    };
    if (!opening) { sheet = reverse(sheet); shade = reverse(shade); }
    running = [ui.dialog.animate(sheet, timing), ui.overlay.animate(shade, timing)];
    return running[0];
  }

  function reverse(frames) {
    return frames.slice().reverse().map(function (f) {
      var copy = Object.assign({}, f);
      if (copy.offset !== undefined) copy.offset = 1 - copy.offset;
      return copy;
    });
  }

  function open(view, index) {
    var appearing = ui.overlay.hidden || state.closing;
    if (ui.overlay.hidden) state.lastFocus = document.activeElement;
    state.view = view;
    state.index = index || 0;
    state.closing = false;
    ui.overlay.hidden = false;
    ui.overlay.style.pointerEvents = '';
    document.documentElement.classList.add('ltr-lock');
    render();
    if (appearing) {
      var motion = animate(true);
      // Let go of the finished animation so it does not linger on the element.
      if (motion) motion.onfinish = stopMotion;
    }
    ui.dialog.focus({ preventScroll: true });
    if (view === 'letter' && state.items[state.index]) rememberShown(state.items[state.index].id);
  }

  function close() {
    if (ui.overlay.hidden || state.closing) return;
    state.closing = true;
    unread().forEach(function (a) { rememberShown(a.id); });
    ui.overlay.style.pointerEvents = 'none';       // the page is usable again straight away
    document.documentElement.classList.remove('ltr-lock');

    function done() {
      if (!state.closing) return;                  // it was opened again meanwhile
      state.closing = false;
      ui.overlay.hidden = true;
      stopMotion();
      if (state.lastFocus && state.lastFocus.focus) state.lastFocus.focus({ preventScroll: true });
      // A small "caught it" movement from the button.
      if (ui.fab.animate && !calm()) {
        ui.fab.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.12)' }, { transform: 'scale(1)' }],
          { duration: 260, easing: 'ease-out' });
      }
    }
    var motion = animate(false);
    if (motion) motion.onfinish = done; else done();
  }

  function shownList() {
    try { return JSON.parse(store('sessionStorage', SEEN_KEY + state.uid) || '[]'); } catch (e) { return []; }
  }
  function rememberShown(id) {
    var list = shownList();
    if (list.indexOf(id) === -1) list.push(id);
    store('sessionStorage', SEEN_KEY + state.uid, JSON.stringify(list));
  }

  function markRead() {
    var a = state.items[state.index];
    if (!a) return;
    a.read = true;
    var saved = cached();
    remember(saved ? saved.at : 0);
    api('/announcements/read', { ids: [a.id] }).catch(function () {});
    refreshBadge();
    var next = state.items.findIndex(function (x) { return !x.read; });
    if (next === -1) close(); else open('letter', next);
  }

  function onClick(e) {
    if (e.target === ui.overlay) return close();
    var btn = e.target.closest('[data-act]');
    if (!btn) return;
    var act = btn.getAttribute('data-act');
    if (act === 'inbox') open('list');
    else if (act === 'close') close();
    else if (act === 'open') open('letter', Number(btn.getAttribute('data-i')));
    else if (act === 'prev') open('letter', Math.max(0, state.index - 1));
    else if (act === 'next') open('letter', Math.min(state.items.length - 1, state.index + 1));
    else if (act === 'read') markRead();
    else if (act === 'retry') load(true);
    else if (act === 'push-on') turnOn(btn);
    else if (act === 'push-off') turnOff(btn);
    else if (act === 'push-test') sendTest(btn);
  }

  function onKey(e) {
    if (!ui || ui.overlay.hidden || state.closing) return;
    if (e.key === 'Escape') return close();
    if (e.key !== 'Tab') return;
    var f = ui.dialog.querySelectorAll('button:not([disabled])');
    if (!f.length) return;
    var first = f[0], last = f[f.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === ui.dialog)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  /* ───────────── loading letters ───────────── */

  function cached() {
    try { return JSON.parse(store('sessionStorage', FEED_KEY + state.uid) || 'null'); } catch (e) { return null; }
  }
  function remember(at) {
    store('sessionStorage', FEED_KEY + state.uid, JSON.stringify({ at: at, items: state.items, recipient: state.recipient }));
  }

  var loading = null;
  // Moving between pages or unlocking the phone uses the remembered letters. The server
  // is asked again after five minutes, or at once when an alert arrives or is tapped.
  function load(force) {
    if (!state.uid) return Promise.resolve();      // sign-in not known yet
    if (loading) return force ? loading.then(function () { return load(true); }) : loading;
    loading = fetchLetters(force).finally(function () { loading = null; });
    return loading;
  }

  async function fetchLetters(force) {
    var openId = store('sessionStorage', OPEN_KEY);
    var saved = cached();
    if (!force && !openId && saved && Date.now() - saved.at < FRESH_MS) {
      state.items = saved.items;
      state.recipient = saved.recipient || '';
      state.error = false;
      state.loaded = true;
    } else {
      try {
        var res = await api('/announcements/feed', { openId: openId });
        var current = state.view === 'letter' && state.items[state.index];
        state.items = res.items || [];
        state.recipient = res.recipient || '';
        state.error = false;
        state.loaded = true;
        // A newer letter must not swap the one being read.
        if (current) state.index = Math.max(0, state.items.findIndex(function (a) { return a.id === current.id; }));
        remember(Date.now());
      } catch (e) {
        state.error = true;
      }
    }
    if (state.loaded) refreshBadge();
    render();
    if (state.error) return;

    var wanted = state.items.findIndex(function (a) { return a.id === openId; });
    store('sessionStorage', OPEN_KEY, null);
    if (wanted !== -1) return open('letter', wanted);

    // Pop up a new letter once; after it is closed it waits behind the envelope button.
    var shown = shownList();
    var fresh = state.items.findIndex(function (a) { return !a.read && shown.indexOf(a.id) === -1; });
    if (fresh !== -1 && ui.overlay.hidden) open('letter', fresh);
  }

  /* ───────────── phone alerts ───────────── */

  var isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function supported() {
    return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  }
  function setPush(value) { state.push = value; render(); }

  function keyBytes(b64u) {
    var b64 = b64u.replace(/-/g, '+').replace(/_/g, '/');
    var raw = atob(b64 + '='.repeat((4 - b64.length % 4) % 4));
    return Uint8Array.from(raw, function (c) { return c.charCodeAt(0); });
  }

  function registration() {
    // .ready never settles if the service worker failed to install, so do not wait forever.
    return Promise.race([
      navigator.serviceWorker.ready,
      new Promise(function (_, reject) { setTimeout(function () { reject(new Error('Service worker not ready')); }, 10000); })
    ]);
  }

  async function register() {
    var reg = await registration();
    var sub = await reg.pushManager.getSubscription();
    var wanted = keyBytes(publicKey);
    if (sub && sub.options && sub.options.applicationServerKey) {
      var have = new Uint8Array(sub.options.applicationServerKey);
      if (have.length !== wanted.length || have.some(function (b, i) { return b !== wanted[i]; })) {
        await sub.unsubscribe();          // the school's key changed
        sub = null;
      }
    }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: wanted });
    await api('/push/subscribe', { subscription: sub.toJSON() });
  }

  async function initPush() {
    if (!supported()) return setPush(isIOS ? 'ios' : 'unsupported');
    if (Notification.permission === 'denied') return setPush('blocked');
    try {
      publicKey = (await api('/push/public-key', {})).key;
      if (!publicKey) return setPush('unavailable');
      if (Notification.permission === 'granted' && !store('localStorage', OFF_KEY + state.uid)) {
        await register();                 // keeps this device linked to whoever is signed in
        return setPush('on');
      }
      setPush('off');
      if (Notification.permission === 'default' && !store('localStorage', OFF_KEY + state.uid)) askOnFirstTap();
    } catch (e) {
      console.warn('Phone alerts:', e.message);
      setPush(publicKey ? 'off' : 'unavailable');
    }
  }

  // Default on: show the phone's own question on the first tap (phones ignore it without a tap).
  function askOnFirstTap() {
    if (store('sessionStorage', ASKED_KEY)) return;
    function onTap(e) {
      // Not while logging out or leaving the page.
      if (e.target.closest && e.target.closest('[data-on-click="logout"], [id*="logout"], a[href]:not([href^="#"])')) return;
      if (e.target.closest && e.target.closest('[data-act^="push-"]')) { document.removeEventListener('click', onTap, true); return; }
      document.removeEventListener('click', onTap, true);
      store('sessionStorage', ASKED_KEY, '1');
      turnOn();
    }
    document.addEventListener('click', onTap, true);
  }

  async function turnOn(btn) {
    if (btn) btn.disabled = true;
    try {
      // Must be asked straight from the tap, or some phones refuse to show the question.
      var permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setPush(permission === 'denied' ? 'blocked' : 'off');
        return;
      }
      store('localStorage', OFF_KEY + state.uid, null);
      await register();
      setPush('on');
      toast('Phone alerts are on.', 'success');
    } catch (e) {
      console.warn('Phone alerts:', e.message);
      setPush('off');
      toast('Could not turn on phone alerts. Please try again.', 'danger');
    }
  }

  // Unlinks this device. Used by "Turn off" and by Logout (important on shared phones).
  async function detach() {
    if (!supported()) return;
    var reg = await navigator.serviceWorker.getRegistration();
    var sub = reg && await reg.pushManager.getSubscription();
    store('localStorage', COUNT_KEY + state.role, null);      // next person on this phone starts clean
    if (!sub) return;
    try { await api('/push/unsubscribe', { endpoint: sub.endpoint }); } catch (e) {}
    await sub.unsubscribe();
  }

  async function turnOff(btn) {
    btn.disabled = true;
    store('localStorage', OFF_KEY + state.uid, '1');
    try { await detach(); setPush('off'); toast('Phone alerts are off on this device.'); }
    catch (e) { btn.disabled = false; toast('Could not turn them off. Please try again.', 'danger'); }
  }

  async function sendTest(btn) {
    btn.disabled = true;
    try {
      var reg = await registration();
      var sub = await reg.pushManager.getSubscription();
      await api('/push/test', { endpoint: sub ? sub.endpoint : '' });
      toast('Test alert sent. Check your notification bar.', 'success');
    } catch (e) { toast(e.message || 'The test did not work.', 'danger'); }
    btn.disabled = false;
  }

  window.FahmidPush = {
    detach: function () {
      return Promise.race([detach(), new Promise(function (r) { setTimeout(r, 3000); })]);
    }
  };

  /* ───────────── start ───────────── */

  async function start(userId) {
    if (state.uid === userId) return load();
    state.uid = userId;
    state.loaded = false;
    state.items = [];
    state.recipient = '';
    initPush();
    await load();
  }

  // Still called by the portals once they are ready; harmless if we already started.
  window.loadAnnouncementsForUser = function (role, userId) { return start(userId); };

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', function (e) {
      if (e.data && e.data.type === 'open-announcement') {
        store('sessionStorage', OPEN_KEY, e.data.id);
        if (ui) load(true);
      } else if (e.data && e.data.type === 'new-announcement' && ui) {
        load(true);
      }
    });
  }
  document.addEventListener('visibilitychange', function () {
    if (ui && document.visibilityState === 'visible' && ui.overlay.hidden) load();
  });

  /* ───────────── look ───────────── */

  var CSS = `
.ltr-root { --ltr-ink:#1d2340; --ltr-navy:#1B3A7A; --ltr-gold:#a8843a; --ltr-paper:#fffdf7;
  --ltr-serif:'Iowan Old Style','Palatino Linotype',Palatino,'Book Antiqua','Noto Serif',Georgia,serif;
  --ltr-sans:'DM Sans',system-ui,-apple-system,'Segoe UI',sans-serif; font-family:var(--ltr-sans); }
.ltr-root *, .ltr-root *::before, .ltr-root *::after { box-sizing:border-box; }
.ltr-root [hidden] { display:none !important; }
.ltr-root svg { width:20px; height:20px; fill:none; stroke:currentColor; stroke-width:1.8; stroke-linecap:round; stroke-linejoin:round; flex:none; }
.ltr-root button { font-family:var(--ltr-sans); cursor:pointer; }
.ltr-root button:disabled { opacity:.45; cursor:default; }
.ltr-root button:focus-visible { outline:3px solid #6b8cff; outline-offset:2px; }
html.ltr-lock, html.ltr-lock body { overflow:hidden; }

.ltr-fab { position:fixed; right:18px; bottom:calc(18px + env(safe-area-inset-bottom, 0px)); z-index:350;
  width:54px; height:54px; border-radius:50%; border:2px solid #fff; background:var(--ltr-navy); color:#fff;
  display:flex; align-items:center; justify-content:center; padding:0; box-shadow:0 8px 22px rgba(21,30,70,.34); }
.ltr-root .ltr-fab svg { width:24px; height:24px; }
.ltr-badge { position:absolute; top:-5px; right:-5px; min-width:22px; height:22px; padding:0 6px; border-radius:11px;
  background:#c4262e; color:#fff; font-size:12px; font-weight:700; line-height:22px; }
@media (max-width:1024px) { .ltr-root--pupil .ltr-fab { bottom:calc(80px + env(safe-area-inset-bottom, 0px)); } }

.ltr-btn { min-height:40px; padding:8px 16px; border-radius:10px; border:1px solid #c9cde0; background:#fff;
  color:var(--ltr-ink); font-size:14px; font-weight:600; }
.ltr-btn--solid { background:var(--ltr-navy); border-color:var(--ltr-navy); color:#fff; }

.ltr-overlay { position:fixed; inset:0; z-index:9000; display:flex; align-items:center; justify-content:center;
  padding:24px; background:rgba(14,18,40,.62); -webkit-backdrop-filter:blur(3px); backdrop-filter:blur(3px); }
.ltr-dialog { display:flex; flex-direction:column; width:100%; max-height:100%; min-height:0; outline:none;
  border-radius:16px; overflow:hidden; box-shadow:0 30px 70px rgba(0,0,0,.35); will-change:transform; }
.ltr-root .ltr-dialog:focus, .ltr-root .ltr-dialog:focus-visible { outline:none; }
.ltr-dialog--letter { max-width:640px; background:#e9e5da; }
.ltr-dialog--inbox { max-width:480px; background:#f5f6fa; }

.ltr-bar { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:10px 12px; background:#fff; border-bottom:1px solid #e3e1da; }
.ltr-bar h2 { margin:0 0 0 4px; font-size:17px; font-weight:700; color:var(--ltr-ink); }
.ltr-link { display:flex; align-items:center; gap:2px; border:0; background:none; color:var(--ltr-navy); font-size:14px; font-weight:600; padding:8px 4px; }
.ltr-x { width:38px; height:38px; display:flex; align-items:center; justify-content:center; border:0; border-radius:10px; background:#f0f1f6; color:var(--ltr-ink); padding:0; }
.ltr-scroll { flex:1 1 auto; min-height:0; overflow-y:auto; overscroll-behavior:contain; -webkit-overflow-scrolling:touch; padding:16px; }

.ltr-paper { position:relative; padding:40px 48px 36px; background:var(--ltr-paper); color:var(--ltr-ink);
  border-radius:3px; box-shadow:0 1px 2px rgba(60,48,20,.18), 0 10px 28px rgba(60,48,20,.14);
  font-family:var(--ltr-serif); overflow-wrap:anywhere;
  background-image:radial-gradient(120% 80% at 50% 0%, rgba(255,255,255,.9), rgba(255,253,247,0) 60%); }
.ltr-paper::before { content:''; position:absolute; top:0; left:0; right:0; height:6px; background:var(--ltr-navy); border-bottom:2px solid var(--ltr-gold); }
.ltr-paper::after { content:''; position:absolute; right:0; bottom:0; width:26px; height:26px;
  background:linear-gradient(315deg, #e9e5da 50%, #e6dfca 50%); box-shadow:-2px -2px 5px rgba(60,48,20,.1); }
.ltr-head { display:flex; align-items:center; gap:14px; padding-bottom:16px; border-bottom:3px double var(--ltr-gold); }
.ltr-head img { width:56px; height:56px; border-radius:50%; object-fit:cover; flex:none; }
.ltr-school { font-size:19px; font-weight:700; line-height:1.25; color:var(--ltr-navy); }
.ltr-office { margin-top:3px; font-size:13px; font-style:italic; color:#6d6655; }
.ltr-dateline { display:flex; align-items:center; justify-content:space-between; gap:12px; margin:18px 0 6px; font-size:14px; color:#5c5749; }
.ltr-stamp { padding:3px 10px; border:2px solid currentColor; border-radius:5px; font-family:var(--ltr-sans); font-size:12px; font-weight:800;
  letter-spacing:.14em; text-transform:uppercase; transform:rotate(-4deg); color:#9a6408; }
.ltr-paper--urgent .ltr-stamp { color:#b3202a; }
.ltr-paper .ltr-greeting { margin:14px 0 0; font-size:16px; }
.ltr-paper .ltr-subject { margin:16px 0 14px; font-family:var(--ltr-serif); font-size:20px; line-height:1.35; font-weight:700; text-align:center; color:var(--ltr-ink); letter-spacing:0; }
.ltr-body { font-size:16.5px; line-height:1.75; }
.ltr-body p { margin:0 0 14px; }
.ltr-sign { margin-top:26px; font-size:16px; }
.ltr-sign span { display:block; margin-top:14px; font-style:italic; font-size:20px; color:var(--ltr-navy); }

.ltr-actions { display:flex; align-items:center; justify-content:space-between; gap:10px; padding:10px 12px calc(10px + env(safe-area-inset-bottom, 0px)); background:#fff; border-top:1px solid #e3e1da; }
.ltr-pager { display:flex; align-items:center; gap:8px; font-size:13px; color:#5c6078; white-space:nowrap; }
.ltr-pager button { width:38px; height:38px; display:flex; align-items:center; justify-content:center; border:1px solid #d5d8e6; border-radius:10px; background:#fff; color:var(--ltr-ink); padding:0; }

.ltr-push { display:flex; gap:12px; padding:14px; margin-bottom:12px; background:#fff; border:1px solid #dfe2ee; border-radius:12px; color:var(--ltr-ink); }
.ltr-push > svg { color:var(--ltr-navy); margin-top:2px; }
.ltr-push strong { display:block; font-size:14px; }
.ltr-push span { display:block; font-size:13px; line-height:1.45; color:#5c6078; }
.ltr-push-btns { display:flex; flex-wrap:wrap; gap:8px; margin-top:10px; }
.ltr-list { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:8px; }
.ltr-list li { margin:0; }
/* Each row is a small sheet of paper with a turned-up corner: something to pick up and open. */
.ltr-hint { margin:2px 2px 10px; font-size:12.5px; color:#6a6f87; }
.ltr-list button { position:relative; display:block; width:100%; text-align:left; padding:14px 16px 0; background:var(--ltr-paper);
  border:1px solid #e3ddcc; border-radius:10px 10px 2px 10px; color:var(--ltr-ink); box-shadow:0 1px 2px rgba(60,48,20,.07);
  transition:border-color .18s ease, box-shadow .18s ease, transform .18s ease; -webkit-tap-highlight-color:transparent; }
.ltr-list button::after { content:''; position:absolute; right:-1px; bottom:-1px; width:14px; height:14px; border-radius:6px 0 0 0;
  background:linear-gradient(315deg, #f5f6fa 50%, #eadfbe 50%); box-shadow:-1px -1px 3px rgba(60,48,20,.12);
  transition:width .18s ease, height .18s ease; }
@media (hover:hover) {
  .ltr-list button:hover { border-color:#cbbd93; box-shadow:0 6px 16px rgba(60,48,20,.11); transform:translateY(-1px); }
  .ltr-list button:hover::after { width:20px; height:20px; }
  .ltr-list button:hover .ltr-row-open svg { transform:translateX(3px); }
}
.ltr-list button:active { transform:scale(.99); background:#fbf7ea; }
.ltr-list button:active::after { width:20px; height:20px; }
.ltr-row-top { display:flex; align-items:center; gap:8px; }
.ltr-row-top strong { font-family:var(--ltr-serif); font-size:15.5px; font-weight:600; overflow-wrap:anywhere; }
.is-unread .ltr-row-top strong { font-weight:800; }
.is-unread .ltr-row-top::before { content:''; flex:none; width:8px; height:8px; border-radius:50%; background:var(--ltr-gold); box-shadow:0 0 0 3px rgba(168,132,58,.18); }
.ltr-row-text { display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; margin:5px 0 10px; font-size:13px; line-height:1.5; color:#5c6078; overflow-wrap:anywhere; }
.ltr-row-foot { display:flex; align-items:center; justify-content:space-between; gap:10px; padding:9px 0 11px; border-top:1px solid #eee8d8; }
.ltr-row-meta { display:flex; flex-wrap:wrap; align-items:center; gap:4px 10px; min-width:0; }
.ltr-list time { font-size:12px; color:#7b7768; }
.ltr-tag { font-style:normal; font-size:10.5px; font-weight:800; text-transform:uppercase; letter-spacing:.08em; color:#9a6408; }
.ltr-tag--urgent { color:#b3202a; }
.ltr-row-open { display:flex; flex:none; align-items:center; gap:2px; margin-right:6px; font-family:var(--ltr-serif); font-style:italic; font-size:13.5px; color:var(--ltr-navy); }
.ltr-root .ltr-row-open svg { width:15px; height:15px; transition:transform .18s ease; }
.is-unread .ltr-row-open { font-weight:700; }
@media (prefers-reduced-motion:reduce) { .ltr-list button, .ltr-list button::after, .ltr-root .ltr-row-open svg { transition:none; } }
.ltr-empty { padding:32px 12px; text-align:center; color:#5c6078; font-size:14px; line-height:2.2; }

@media (max-width:560px) {
  .ltr-overlay { padding:10px; }
  .ltr-scroll { padding:10px; }
  .ltr-paper { padding:30px 20px 30px; }
  .ltr-head { gap:10px; } .ltr-head img { width:46px; height:46px; }
  .ltr-school { font-size:16px; } .ltr-office { font-size:12px; }
  .ltr-paper .ltr-subject { font-size:18px; }
  .ltr-body { font-size:15.5px; }
}
@media print { .ltr-root { display:none !important; } }
`;

  /* Last, so that everything above (including the look) is ready. */
  // The button is drawn now, while the rest of the page is still arriving.
  state.role = /teacher/i.test(window.location.pathname) ? 'teacher' : 'pupil';
  build();
  showLastCount();

  // The sign-in tools are loaded further down the page.
  document.addEventListener('DOMContentLoaded', function () {
    if (!window.auth) return;
    var stop = window.auth.onAuthStateChanged(function (user) {
      if (!user) return;
      setTimeout(function () { stop(); }, 0);
      // The server helper is another script further down; DOMContentLoaded means it is ready.
      start(user.uid);
    });
  });
}());
