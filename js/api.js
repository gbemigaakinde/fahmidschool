/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Connection to the school server (Cloudflare Worker)
 *
 * To move to the new address later, change API_BASE below and nothing else.
 */
(function () {
  'use strict';

  var API_BASE = 'https://api.fahmidschool.com.ng';

  function makeError(message, status, data) {
    var e = new Error(message);
    e.status = status || 0;
    e.data = data || null;
    return e;
  }

  async function post(path, body, options) {
    options = options || {};
    var headers = { 'Content-Type': 'application/json' };

    if (!options.anonymous) {
      var user = (window.auth && window.auth.currentUser) ||
                 (window.firebase && window.firebase.auth && window.firebase.auth().currentUser);
      if (!user) throw makeError('Please sign in again.', 401);
      headers['Authorization'] = 'Bearer ' + (await user.getIdToken());
    }

    var res;
    try {
      res = await fetch(API_BASE + path, {
        method: 'POST',
        headers: headers,
        body: JSON.stringify(body || {})
      });
    } catch (netErr) {
      throw makeError('Could not reach the school server. Check your internet and try again.', 0);
    }

    var data = null;
    try { data = await res.json(); } catch (e) { data = null; }

    if (!res.ok || !data || data.ok === false) {
      throw makeError((data && data.error) || 'The school server had a problem. Please try again.', res.status, data);
    }
    return data;
  }

  // Sends one file (used for test pictures).
  async function upload(path, file) {
    var user = window.auth && window.auth.currentUser;
    if (!user) throw makeError('Please sign in again.', 401);
    var res;
    try {
      res = await fetch(API_BASE + path, {
        method: 'PUT',
        headers: { 'Content-Type': file.type, 'Authorization': 'Bearer ' + (await user.getIdToken()) },
        body: file
      });
    } catch (netErr) {
      throw makeError('Could not reach the school server. Check your internet and try again.', 0);
    }
    var data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok || !data || data.ok === false) {
      throw makeError((data && data.error) || 'The upload failed. Please try again.', res.status, data);
    }
    return data;
  }

  window.FahmidAPI = { baseUrl: API_BASE, post: post, upload: upload };
})();
