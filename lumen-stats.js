/* Page views per day for the admin's Traffic tab (Firestore stats/<YYYY-MM-DD>, one counter per page).
   Counts each page once per browser session. No cookies, no IP address, no personal data: only "one more view of
   page X today". The security rules allow nothing but raising one counter by exactly 1. Also: LumenStats.ask() sends
   a question from the website to the admins (inbox). Used by index.html, info.html, recht.html and praesentation.html. */
(function () {
  'use strict';
  const PROJECT = 'lumen-f76be';
  const BASE = 'https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents';
  const key = function () { return window.LUMEN_FIREBASE && window.LUMEN_FIREBASE.apiKey ? '?key=' + encodeURIComponent(window.LUMEN_FIREBASE.apiKey) : ''; };
  const day = function () { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); };
  const PAGES = ['app', 'info', 'recht', 'praesentation', 'chat'];
  function count(page) {
    if (PAGES.indexOf(page) === -1 || /[?&]admin=1/.test(location.search) || /^(localhost|127\.)/.test(location.hostname)) return;
    try { if (sessionStorage.getItem('lumen-view-' + page)) return; sessionStorage.setItem('lumen-view-' + page, '1'); } catch (e) { /* count anyway */ }
    fetch(BASE + ':commit' + key(), {
      method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ writes: [{ transform: { document: 'projects/' + PROJECT + '/databases/(default)/documents/stats/' + day(),
        fieldTransforms: [{ fieldPath: page, increment: { integerValue: '1' } }] } }] })
    }).catch(function () { /* not important */ });
  }
  /* A question from the website: { text, contact, page }. Resolves true when it arrived. */
  function ask(q) {
    const fields = { text: { stringValue: String(q.text || '').trim().slice(0, 1000) }, contact: { stringValue: String(q.contact || '').trim().slice(0, 120) },
      page: { stringValue: String(q.page || '').slice(0, 20) }, notified: { booleanValue: false } };
    return fetch(BASE + ':commit' + key(), {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ writes: [{ update: { name: 'projects/' + PROJECT + '/databases/(default)/documents/inbox/' + Math.random().toString(36).slice(2) + Date.now().toString(36), fields: fields },
        currentDocument: { exists: false }, updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }] }] })
    }).then(function (r) { return r.ok; }, function () { return false; });
  }
  window.LumenStats = { count: count, ask: ask };
})();
