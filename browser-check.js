/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Browser support check
 *
 * Written in plain ES5 on purpose: this file must be able to run in browsers
 * that cannot run the rest of the site. When the browser is too old (or is a
 * proxy browser such as Opera Mini), it shows a clear message instead of a
 * login button that silently does nothing.
 */
(function () {
  'use strict';

  var reasons = [];

  // Opera Mini (extreme / high compression mode) renders pages on a remote
  // server and cannot run the Firebase SDK that the portal depends on.
  var isOperaMini = false;
  try {
    isOperaMini = Object.prototype.toString.call(window.operamini) === '[object OperaMini]';
  } catch (e) {}
  if (isOperaMini) {
    reasons.push('Opera Mini cannot run the school portal');
  }

  // The portal and the Firebase SDK need ES2020 syntax (Chrome 80 or newer,
  // Edge 80+, Firefox 74+, Safari 13.1+).
  try {
    new Function('var a = null; return (a && a.b) ?? 1;')();
    new Function('var o = {}; return o?.x;')();
  } catch (e) {
    // Only a SyntaxError means the browser cannot read modern JavaScript.
    // Anything else (for example an EvalError, when a school security policy,
    // antivirus or browser setting blocks new Function) says nothing about the
    // browser's age, so a perfectly good browser must not get the red banner.
    if (e && e.name === 'SyntaxError') {
      reasons.push('this browser is too old for the portal');
    }
  }

  if (typeof Promise === 'undefined' || typeof fetch === 'undefined') {
    reasons.push('required web features are missing');
  }

  if (!reasons.length) {
    window.__fahmidBrowserSupported = true;
    return;
  }
  window.__fahmidBrowserSupported = false;

  function detectedBrowser() {
    var ua = navigator.userAgent || '';
    var m = ua.match(/(OPR|Opera Mini|Opera|Edg|Chrome|Firefox|Version)\/([\d.]+)/);
    if (!m) return 'Unknown browser';
    var name = m[1];
    if (name === 'OPR') name = 'Opera';
    if (name === 'Edg') name = 'Edge';
    if (name === 'Version') name = 'Safari';
    return name + ' ' + m[2].split('.')[0];
  }

  function show() {
    if (document.getElementById('fahmid-browser-warning')) return;
    var box = document.createElement('div');
    box.id = 'fahmid-browser-warning';
    box.setAttribute('role', 'alert');
    box.style.cssText =
      'position:fixed;top:0;left:0;right:0;z-index:2147483647;' +
      'background:#b91c1c;color:#fff;padding:16px 20px;' +
      'font:16px/1.5 Arial,Helvetica,sans-serif;text-align:center;' +
      'box-shadow:0 2px 12px rgba(0,0,0,.35);';
    box.innerHTML =
      '<strong style="display:block;font-size:18px;margin-bottom:4px;">' +
      'Please update your browser to use the school portal</strong>' +
      'Detected: ' + detectedBrowser() + ' (' + reasons.join('; ') + '). ' +
      'Install the latest Google Chrome, Microsoft Edge or Firefox, then open this page again. ' +
      'Opera Mini will not work, so please use Opera, Chrome or Edge instead.';
    (document.body || document.documentElement).appendChild(box);
  }

  if (document.body) {
    show();
  } else if (document.addEventListener) {
    document.addEventListener('DOMContentLoaded', show);
  } else {
    window.onload = show;
  }
})();
