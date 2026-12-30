/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * "Get the app" card on the sign-in page.
 *
 * It sits in the page, under the sign-in form (#install-slot), so it can never
 * cover a field or a button.
 *
 * - Android, and Chrome/Edge on computers: "Install" opens the browser's own box.
 * - iPhone / iPad and Safari on Mac have no install button for websites, so
 *   "Show me how" opens the steps for the browser being used.
 * - Never shows inside the installed app. Closing it hides it for 14 days.
 */
(function () {
  'use strict';

  var DISMISS_KEY = 'fahmid-install-dismissed-at';
  var HIDE_DAYS = 14;

  var ua = navigator.userAgent || '';
  var isIPad = /iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var isIOS = isIPad || /iPhone|iPod/.test(ua);
  var isAndroid = /Android/i.test(ua);
  var safari = /Version\/(\d+).*Safari/.exec(ua);
  var safariVersion = safari ? parseInt(safari[1], 10) : 0;
  var isMacSafari = !isIOS && /Macintosh/.test(ua) && safariVersion >= 17 && !/Chrome|Chromium|Edg|Firefox/.test(ua);
  var inApp = /FBAN|FBAV|FB_IAB|Instagram|Line\/|MicroMessenger|Snapchat|; wv\)/.test(ua);

  try {
    if (window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true) return;
    var dismissed = parseInt(localStorage.getItem(DISMISS_KEY), 10);
    if (dismissed && Date.now() - dismissed < HIDE_DAYS * 86400000) return;
  } catch (e) {}

  var deferredPrompt = null;
  var card = null;

  // Small inline pictures of the buttons the person has to look for
  function icon(paths) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>';
  }
  var DOTS = icon('<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>');
  var SHARE = icon('<path d="M12 15V3M8 7l4-4 4 4"/><path d="M8 10H6v11h12V10h-2"/>');
  var ADD = icon('<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/>');
  var MENU = icon('<circle cx="12" cy="5" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="12" cy="19" r="1.2"/>');

  function iosSteps() {
    if (inApp) {
      return [[DOTS, 'Open this app’s menu and choose <b>Open in Safari</b> (or in your browser).'],
              [ADD, 'In Safari, tap <b>Show me how</b> on this page again.']];
    }
    var first;
    if (/CriOS|EdgiOS|FxiOS|OPiOS/.test(ua)) first = [SHARE, 'Tap <b>Share</b> near the address bar, or find it in the browser menu.'];
    else if (isIPad) first = [SHARE, 'Tap <b>Share</b> at the top of the screen.'];
    else if (safariVersion >= 26) first = [DOTS, 'Tap <b>•••</b> beside the address bar, then tap <b>Share</b>.'];
    else first = [SHARE, 'Tap <b>Share</b> in the bar at the bottom.'];
    return [first,
            [ADD, 'Scroll down and tap <b>Add to Home Screen</b>. If it is missing, tap <b>View More</b> first.'],
            [null, 'Keep <b>Open as Web App</b> on if you see it, then tap <b>Add</b>.']];
  }

  function steps() {
    if (isIOS) return iosSteps();
    if (isMacSafari) return [[SHARE, 'In the menu bar, open <b>File</b> (or the Share button).'], [ADD, 'Choose <b>Add to Dock</b>, then <b>Add</b>.']];
    return [[MENU, 'Open the browser menu.'], [ADD, 'Choose <b>Install</b> or <b>Add to Home screen</b>.']];
  }

  function injectStyles() {
    var css =
      '#fahmid-install{margin-top:24px;border:1px solid #dcdde3;border-radius:12px;background:#fff;color:#121826;text-align:left;animation:fi-in .3s ease both;}' +
      '@keyframes fi-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}' +
      '@media (prefers-reduced-motion:reduce){#fahmid-install{animation:none}}' +
      '#fahmid-install .fi-row{display:flex;align-items:center;gap:12px;padding:10px 6px 10px 12px;}' +
      '#fahmid-install img{width:36px;height:36px;border-radius:9px;flex:none;border:1px solid #e8e9ee;}' +
      '#fahmid-install .fi-copy{flex:1;min-width:0;line-height:1.35;}' +
      '#fahmid-install .fi-copy b{display:block;font-size:14px;font-weight:600;}' +
      '#fahmid-install .fi-copy span{display:block;font-size:12px;color:#5b6275;}' +
      '#fahmid-install button{font:inherit;cursor:pointer;background:none;border:0;min-height:44px;flex:none;}' +
      '#fahmid-install .fi-go{font-size:13px;font-weight:600;color:#152c5b;padding:0;}' +
      '#fahmid-install .fi-go span{display:inline-block;padding:7px 12px;border:1px solid #152c5b;border-radius:8px;white-space:nowrap;}' +
      '#fahmid-install .fi-close{width:36px;color:#6b7183;display:grid;place-items:center;}' +
      '#fahmid-install .fi-close svg{width:16px;height:16px;}' +
      '#fahmid-install button:focus-visible{outline:2px solid #c89f4d;outline-offset:1px;border-radius:8px;}' +
      '#fahmid-install ol{list-style:none;margin:0;padding:4px 14px 10px;border-top:1px solid #ececf0;}' +
      '#fahmid-install li{display:flex;gap:12px;align-items:flex-start;padding:8px 0;font-size:13px;line-height:1.5;}' +
      '#fahmid-install .fi-ic{width:28px;height:28px;flex:none;display:grid;place-items:center;border-radius:8px;background:#eef0f6;color:#152c5b;font-size:14px;font-weight:700;}' +
      '#fahmid-install .fi-ic svg{width:17px;height:17px;}' +
      '#fahmid-install b{font-weight:600;}' +
      '@media (max-width:359px){#fahmid-install img{display:none}#fahmid-install .fi-row{gap:6px}#fahmid-install .fi-copy b{font-size:13px}#fahmid-install .fi-copy span{font-size:11px}}';
    var style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);
  }

  function remove(remember) {
    if (remember) { try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch (e) {} }
    if (card) card.remove();
    card = null;
  }

  function show() {
    var slot = document.getElementById('install-slot');
    if (card || !slot) return;
    injectStyles();
    card = document.createElement('section');
    card.id = 'fahmid-install';
    card.setAttribute('aria-label', 'Install the Fahmid School app');
    card.innerHTML =
      '<div class="fi-row">' +
        '<img src="/icons/icon-192.png" alt="" width="36" height="36">' +
        '<div class="fi-copy"><b>Get the app</b><span>One-tap sign in</span></div>' +
        '<button type="button" class="fi-go"><span>' + (deferredPrompt ? 'Install' : 'Show me how') + '</span></button>' +
        '<button type="button" class="fi-close" aria-label="Dismiss">' + icon('<path d="M6 6l12 12M18 6L6 18"/>') + '</button>' +
      '</div>';
    var go = card.querySelector('.fi-go');
    card.querySelector('.fi-close').addEventListener('click', function () { remove(true); });
    if (!deferredPrompt) go.setAttribute('aria-expanded', 'false');

    go.addEventListener('click', function () {
      if (deferredPrompt) {
        var prompt = deferredPrompt;
        deferredPrompt = null; // can only be used once
        prompt.prompt();
        prompt.userChoice.then(function (choice) { remove(choice.outcome !== 'accepted'); });
        return;
      }
      var list = card.querySelector('ol');
      if (list) {
        list.remove();
      } else {
        list = document.createElement('ol');
        list.innerHTML = steps().map(function (s, i) {
          return '<li><span class="fi-ic">' + (s[0] || i + 1) + '</span><span>' + s[1] + '</span></li>';
        }).join('');
        card.appendChild(list);
        list.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
      go.setAttribute('aria-expanded', String(!!card.querySelector('ol')));
      go.firstChild.textContent = card.querySelector('ol') ? 'Hide steps' : 'Show me how';
    });
    slot.appendChild(card);
  }

  // Sent by Android browsers and desktop Chrome/Edge when the app can be installed
  window.addEventListener('beforeinstallprompt', function (event) {
    event.preventDefault();
    deferredPrompt = event;
    remove(false);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', show);
    else show();
  });
  window.addEventListener('appinstalled', function () { remove(false); });

  // These never send that event, so they get the written steps
  if (isIOS || isMacSafari || (isAndroid && /Firefox/.test(ua))) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', show);
    else show();
  }
})();
