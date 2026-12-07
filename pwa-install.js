/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * "Install the app" pop-up for phones that have not installed the app yet.
 *
 * - Android (Chrome, Edge, Samsung Internet, Opera): shows an Install button that
 *   opens the real browser install box.
 * - iPhone / iPad (Safari): iOS has no install button for websites, so the pop-up
 *   shows the 2 taps needed (Share, then Add to Home Screen).
 * - Never shows if the app is already installed / already open as an app.
 * - If someone taps "Not now", it stays away for 3 days.
 */
(function () {
  'use strict';

  var DISMISS_KEY = 'fahmid-install-dismissed-at';
  var INSTALLED_KEY = 'fahmid-app-installed';
  var HIDE_DAYS = 3;
  var SHOW_DELAY_MS = 1500;

  var ua = navigator.userAgent || '';
  var isIOS = /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var isAndroid = /Android/i.test(ua);

  // Phones and tablets only
  if (!isIOS && !isAndroid) return;

  function isStandalone() {
    try {
      if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) return true;
    } catch (e) {}
    return window.navigator.standalone === true;
  }

  // Already running as an installed app: nothing to do
  if (isStandalone()) return;

  function store(action, key, value) {
    try {
      if (action === 'get') return window.localStorage.getItem(key);
      if (action === 'set') window.localStorage.setItem(key, value);
    } catch (e) {}
    return null;
  }

  function recentlyDismissed() {
    var t = parseInt(store('get', DISMISS_KEY), 10);
    if (!t) return false;
    return (Date.now() - t) < HIDE_DAYS * 24 * 60 * 60 * 1000;
  }

  // Installed earlier on this phone (Android only; Chrome also stops sending the
  // install event once installed, so this is just a safety net)
  if (store('get', INSTALLED_KEY) === '1' && isAndroid) return;

  var deferredPrompt = null;
  var banner = null;

  function injectStyles() {
    if (document.getElementById('fahmid-install-styles')) return;
    var css =
      '#fahmid-install{position:fixed;left:12px;right:12px;bottom:12px;z-index:99998;' +
      'max-width:460px;margin:0 auto;background:#fff;color:#1C1F2A;border-radius:16px;' +
      'box-shadow:0 10px 40px rgba(0,0,0,.35);padding:16px;' +
      'font-family:"DM Sans",-apple-system,BlinkMacSystemFont,Arial,sans-serif;' +
      'transform:translateY(140%);opacity:0;transition:transform .35s ease,opacity .35s ease;' +
      'margin-bottom:env(safe-area-inset-bottom,0px);}' +
      '#fahmid-install.show{transform:translateY(0);opacity:1;}' +
      '#fahmid-install .fi-row{display:flex;gap:12px;align-items:center;}' +
      '#fahmid-install img{width:52px;height:52px;border-radius:12px;flex:none;' +
      'border:1px solid #EDEEF3;background:#fff;object-fit:contain;}' +
      '#fahmid-install .fi-title{font-size:16px;font-weight:700;line-height:1.25;margin:0 0 2px;}' +
      '#fahmid-install .fi-text{font-size:13.5px;line-height:1.4;color:#4B5268;margin:0;}' +
      '#fahmid-install .fi-steps{font-size:14px;line-height:1.5;color:#2E3347;margin:12px 0 0;' +
      'padding:10px 12px;background:#F6F7FA;border-radius:10px;}' +
      '#fahmid-install .fi-actions{display:flex;gap:8px;margin-top:14px;}' +
      '#fahmid-install button{font:inherit;font-size:15px;font-weight:600;border-radius:10px;' +
      'padding:11px 16px;cursor:pointer;border:0;min-height:44px;}' +
      '#fahmid-install .fi-install{flex:1;background:#1B3A7A;color:#fff;}' +
      '#fahmid-install .fi-later{background:#EDEEF3;color:#2E3347;}' +
      '#fahmid-install button:focus-visible{outline:3px solid #C89F4D;outline-offset:2px;}';
    var style = document.createElement('style');
    style.id = 'fahmid-install-styles';
    style.textContent = css;
    document.head.appendChild(style);
  }

  function hide(rememberDismiss) {
    if (rememberDismiss) store('set', DISMISS_KEY, String(Date.now()));
    if (!banner) return;
    banner.classList.remove('show');
    var el = banner;
    banner = null;
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 400);
  }

  function build(contentHtml, showInstallButton) {
    injectStyles();
    var el = document.createElement('div');
    el.id = 'fahmid-install';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Install the Fahmid School app');
    el.innerHTML =
      '<div class="fi-row">' +
        '<img src="/icons/icon-192.png" alt="" width="52" height="52">' +
        '<div>' +
          '<p class="fi-title">Install the Fahmid School app</p>' +
          '<p class="fi-text">Open the school portal in one tap from your home screen.</p>' +
        '</div>' +
      '</div>' +
      (contentHtml || '') +
      '<div class="fi-actions">' +
        (showInstallButton ? '<button type="button" class="fi-install">Install</button>' : '') +
        '<button type="button" class="fi-later">' + (showInstallButton ? 'Not now' : 'Got it') + '</button>' +
      '</div>';
    return el;
  }

  function show(el) {
    if (banner || document.getElementById('fahmid-install')) return;
    banner = el;
    document.body.appendChild(el);
    // Next frame so the slide-up animation plays
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { el.classList.add('show'); });
    });
  }

  function showAndroidBanner() {
    if (!deferredPrompt || recentlyDismissed()) return;
    var el = build('', true);
    el.querySelector('.fi-later').addEventListener('click', function () { hide(true); });
    el.querySelector('.fi-install').addEventListener('click', function () {
      var promptEvent = deferredPrompt;
      if (!promptEvent) { hide(false); return; }
      deferredPrompt = null; // an install prompt can only be used once
      hide(false);
      promptEvent.prompt();
      if (promptEvent.userChoice && promptEvent.userChoice.then) {
        promptEvent.userChoice.then(function (choice) {
          if (choice && choice.outcome !== 'accepted') store('set', DISMISS_KEY, String(Date.now()));
        });
      }
    });
    show(el);
  }

  function showIOSBanner() {
    if (recentlyDismissed()) return;
    var steps =
      '<p class="fi-steps"><strong>1.</strong> Tap the <strong>Share</strong> button ' +
      '(the square with an arrow, at the bottom or top of Safari).<br>' +
      '<strong>2.</strong> Scroll down and tap <strong>Add to Home Screen</strong>.<br>' +
      '<strong>3.</strong> Tap <strong>Add</strong>.</p>';
    var el = build(steps, false);
    el.querySelector('.fi-later').addEventListener('click', function () { hide(true); });
    show(el);
  }

  function whenReady(fn) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', fn);
    } else {
      fn();
    }
  }

  if (isAndroid) {
    // Chrome sends this event only when the app is installable AND not yet installed
    window.addEventListener('beforeinstallprompt', function (event) {
      event.preventDefault(); // stop the small automatic bar, we show our own pop-up
      deferredPrompt = event;
      whenReady(function () { setTimeout(showAndroidBanner, SHOW_DELAY_MS); });
    });

    window.addEventListener('appinstalled', function () {
      deferredPrompt = null;
      store('set', INSTALLED_KEY, '1');
      hide(false);
    });
  } else if (isIOS) {
    whenReady(function () { setTimeout(showIOSBanner, SHOW_DELAY_MS); });
  }
})();
