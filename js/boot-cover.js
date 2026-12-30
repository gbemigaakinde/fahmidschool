/* Keeps a loading screen over a portal until its first content has arrived. */
(function () {
  'use strict';
  var root = document.documentElement;
  var style = document.createElement('style');
  style.textContent =
    'html.fm-boot{overflow:hidden}' +
    'html.fm-boot::before{content:"Fahmid School\\A Preparing your portal\\2026";white-space:pre;position:fixed;inset:0;z-index:2147483646;' +
    'display:grid;place-content:center;text-align:center;background:#e6e2d9;color:#121826;font:400 1.25rem/2.2 "DM Serif Display",Georgia,serif}' +
    'html.fm-boot::after{content:"";position:fixed;z-index:2147483647;left:50%;top:calc(50% + 64px);width:160px;height:2px;margin-left:-80px;' +
    'background:linear-gradient(90deg,#152c5b 40%,rgba(18,24,38,.14) 0) 0 0/200% 100%;animation:fm-load 1.1s linear infinite}' +
    '@keyframes fm-load{to{background-position:-200% 0}}' +
    '@media (prefers-reduced-motion:reduce){html.fm-boot::after{animation:none}}';
  document.head.appendChild(style);
  root.classList.add('fm-boot');

  // Coming from portal.html: show its picture instead of a second loading screen.
  var shot = null, layer = null;
  try {
    shot = JSON.parse(sessionStorage.getItem('fm_cover'));
    sessionStorage.removeItem('fm_cover');
  } catch (e) {}
  if (shot && Date.now() - shot.at < 15000 && shot.w === innerWidth && shot.img) {
    layer = document.createElement('div');
    layer.id = 'fm-cover';
    layer.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:' + shot.bg;
    var put = function (tag, r, css) {
      var el = document.createElement(tag);
      el.style.cssText = 'position:absolute;left:' + r[0] + 'px;top:' + r[1] + 'px;width:' + r[2] + 'px;height:' + r[3] + 'px;' + css;
      return layer.appendChild(el);
    };
    put('img', shot.book, '').src = shot.img;
    var line = put('div', shot.line, 'text-align:center;color:' + shot.color);
    line.style.font = shot.font;
    line.textContent = shot.text;
    root.appendChild(layer);
    root.classList.remove('fm-boot');
    root.style.overflow = 'hidden';
  }

  var lastChange = Date.now();
  var watcher = new MutationObserver(function () { lastChange = Date.now(); });

  function reveal() { watcher.disconnect(); root.classList.remove('fm-boot'); root.style.overflow = ''; if (layer) layer.remove(); }

  // Is any placeholder still visible on screen?
  function stillLoading() {
    return Array.prototype.some.call(document.querySelectorAll('[class*="skeleton"]'), function (el) {
      var r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.top < innerHeight;
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    watcher.observe(document.body, { childList: true, subtree: true });
  });
  window.addEventListener('load', function () {
    var timer = setInterval(function () {
      var signedIn = window.auth && window.auth.currentUser;
      if (signedIn && !stillLoading() && Date.now() - lastChange > 600) { clearInterval(timer); reveal(); }
    }, 100);
    setTimeout(function () { clearInterval(timer); reveal(); }, 8000); // never trap anyone on a slow network
  });

  // A page restored by the Back button must pass the server check again.
  window.addEventListener('pageshow', function (e) { if (e.persisted) location.reload(); });
})();
