/* Fake Firebase for the local preview only (injected by tests/dev-server.mjs, never published as part of the pages).
   URL parameters: scene=signin|verify|denied|ready (default ready), admin=1 (signed-in user is admin), seed=1 (load the
   private backup from the dev server), reset=1 (forget the stored fake data). Data lives in sessionStorage. */
(function () {
  'use strict';
  const p = new URLSearchParams(location.search);
  const scene = p.get('scene') || 'ready';
  const KEY = 'lumen-fake-store';
  if (p.get('reset')) sessionStorage.removeItem(KEY);
  let store = {};
  try { store = JSON.parse(sessionStorage.getItem(KEY) || '{}'); } catch (e) { store = {}; }
  const save = function () { sessionStorage.setItem(KEY, JSON.stringify(store)); };
  const isObj = function (v) { return !!v && typeof v === 'object' && !Array.isArray(v); };
  function merge(base, patch) {
    const out = isObj(base) ? Object.assign({}, base) : {};
    Object.keys(patch).forEach(function (k) { out[k] = isObj(patch[k]) ? merge(out[k], patch[k]) : patch[k]; });
    return out;
  }
  const clone = function (o) { return o === undefined ? undefined : JSON.parse(JSON.stringify(o)); };
  const err = function (code) { const e = new Error(code); e.code = code; return e; };
  const delay = function (v) { return new Promise(function (r) { setTimeout(function () { r(v); }, 60); }); };

  const UID = 'fake-uid-1';
  function mkUser(email, verified) {
    return {
      uid: UID, email: email, displayName: p.get('name') || 'Test', emailVerified: verified,
      reload: function () { return delay(); }, getIdToken: function () { return delay('t'); },
      sendEmailVerification: function () { return delay(); },
      updateProfile: function (x) { Object.assign(this, x); return delay(); }
    };
  }
  let user = scene === 'signin' ? null : mkUser('test@example.com', scene !== 'verify');
  const authCbs = [];
  const fire = function () { authCbs.forEach(function (cb) { cb(user); }); };
  const auth = {
    get currentUser() { return user; },
    onAuthStateChanged: function (cb) { authCbs.push(cb); setTimeout(function () { cb(user); }, 80); return function () {}; },
    signInWithEmailAndPassword: function (email, pw) {
      if (pw !== 'testtest') return Promise.reject(err('auth/invalid-credential'));
      user = mkUser(email, true); setTimeout(fire, 0); return delay({ user: user });
    },
    createUserWithEmailAndPassword: function (email) { user = mkUser(email, false); setTimeout(fire, 0); return delay({ user: user }); },
    sendPasswordResetEmail: function () { return delay(); },
    signOut: function () { user = null; setTimeout(fire, 0); return delay(); }
  };

  const allowed = function (path) {
    if (scene === 'denied') return false;
    if (/^config\/access/.test(path) || /^(members|digest)$/.test(path)) return p.get('admin') === '1';
    return true;
  };
  const listeners = [];
  function notify() { listeners.forEach(function (l) { l(); }); }
  function snapOfCollection(path) {
    const prefix = path + '/';
    const docs = Object.keys(store).filter(function (k) { return k.indexOf(prefix) === 0 && k.slice(prefix.length).indexOf('/') === -1; })
      .sort().map(function (k) { const d = clone(store[k]); return { id: k.slice(prefix.length), data: function () { return d; } }; });
    return { docs: docs, size: docs.length, metadata: { fromCache: false } };
  }
  const db = {
    doc: function (path) {
      return {
        id: path.split('/').pop(),
        get: function () {
          if (!allowed(path)) return Promise.reject(err('permission-denied'));
          const d = clone(store[path]);
          return delay({ exists: d !== undefined, id: path.split('/').pop(), data: function () { return d; } });
        },
        set: function (data, opts) {
          if (!allowed(path)) return Promise.reject(err('permission-denied'));
          store[path] = opts && (opts.merge || opts.mergeFields) ? merge(store[path], clone(data)) : clone(data);
          save();
          return delay().then(notify);
        },
        delete: function () { delete store[path]; save(); return delay().then(notify); },
        onSnapshot: function (next, onErr) {
          if (!allowed(path)) { setTimeout(function () { if (onErr) onErr(err('permission-denied')); }, 60); return function () {}; }
          const l = function () { const d = clone(store[path]); next({ exists: d !== undefined, id: path.split('/').pop(), data: function () { return d; }, metadata: { fromCache: false } }); };
          listeners.push(l);
          setTimeout(l, 60);
          return function () { const i = listeners.indexOf(l); if (i !== -1) listeners.splice(i, 1); };
        }
      };
    },
    collection: function (path) {
      return {
        get: function () { return allowed(path) ? delay(snapOfCollection(path)) : Promise.reject(err('permission-denied')); },
        // Only ">=" on the document id (page views of the last days) is needed.
        where: function (field, op, value) {
          return { get: function () {
            const snap = snapOfCollection(path);
            snap.docs = snap.docs.filter(function (d) { return d.id >= value; });
            snap.size = snap.docs.length;
            return delay(snap);
          } };
        },
        onSnapshot: function (a, b, c) {
          const next = typeof a === 'function' ? a : b, onErr = typeof a === 'function' ? b : c;
          if (!allowed(path)) { setTimeout(function () { onErr(err('permission-denied')); }, 60); return function () {}; }
          const l = function () { next(snapOfCollection(path)); };
          listeners.push(l);
          setTimeout(l, 60);
          return function () { const i = listeners.indexOf(l); if (i !== -1) listeners.splice(i, 1); };
        }
      };
    }
  };

  let seeded = Promise.resolve();
  if (p.get('seed') && !store['seeded']) {
    seeded = fetch('/__seed').then(function (r) { return r.ok ? r.json() : null; }).then(function (b) {
      if (!b || !b.learning) return;
      Object.keys(b.learning).forEach(function (k) { store['data/users/' + UID + '/' + k] = b.learning[k]; });
      if (b.digest) store['digest/' + UID] = b.digest;
      // A friend circle with two people, to see "Deine Leute" in the preview.
      const vt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna' }).format(new Date());
      const vy = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna' }).format(new Date(Date.now() - 86400000));
      const mon = (function () { const d = new Date(vt + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); })();
      store['circles/TESTRUND'] = { name: 'WG', owner: 'other-2', createdAt: new Date().toISOString() };
      store['circles/TESTRUND/people/other-2'] = { name: 'Anna', streak: 12, best: 20, week: 9, weekOf: mon, weekDays: [3, 2, 0, 4, 0, 0, 0], learned: 140, sure: 61, pct: 86, strongest: 'geld', lastDay: vt,
        today: { day: vt, read: 5, done: 3, of: 3, quiz: true }, updatedAt: new Date().toISOString() };
      store['circles/TESTRUND/people/other-3'] = { name: 'Ben', streak: 4, best: 9, week: 4, weekOf: mon, weekDays: [2, 2, 0, 0, 0, 0, 0], learned: 55, sure: 12, pct: 71, strongest: 'tech', lastDay: vy,
        today: { day: vy, read: 4, done: 2, of: 3, quiz: true }, updatedAt: new Date(Date.now() - 86400000).toISOString() };
      const sk = 'data/users/' + UID + '/settings', st = store[sk] || {};
      store[sk] = Object.assign({}, st, { circles: ['TESTRUND'] });
      store['seeded'] = true;
      save();
    }).catch(function () {});
  }
  if (p.get('admin') === '1' && !store['config/access']) {
    store['config/access'] = { adminEmails: ['test@example.com'], invited: ['anna@example.com'] };
    store['members/' + UID] = { email: 'test@example.com', name: 'Test', lastSeen: '2026-11-12' };
    store['members/other-2'] = { email: 'anna@example.com', name: 'Anna', lastSeen: '2026-11-10' };
    // Lumen's own operation count for the tab "Auslastung" (key: Pacific date of today).
    const opsDay = 'd' + new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()).replace(/-/g, '');
    store['members/other-2'].ops = { xtest123: {} };
    store['members/other-2'].ops.xtest123[opsDay] = { r: 812, w: 64, d: 2 };
    const nowIso = new Date().toISOString(), vday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna' }).format(new Date());
    store['chats/other-2'] = { name: 'Anna', email: 'anna@example.com', lastAt: nowIso, lastFrom: 'u', notify: 'admin',
      msgs: [{ from: 'u', text: 'Hallo! Wie kann ich die Erinnerungen am Abend später stellen?', at: nowIso }] };
    store['inbox/q1'] = { text: 'Gibt es Lumen auch für Schulklassen?', contact: 'lehrerin@example.com', page: 'info', notified: true };
    store['stats/' + vday] = { app: 14, info: 9, recht: 2, chat: 3 };
    store['digest/other-2'] = { activeDays: [new Date().toISOString().slice(0, 10)], practiceDays: [new Date().toISOString().slice(0, 10)], seenCount: 12, streak: 2, lastDay: '2026-11-10', knownIds: ['2026-11-11-1'],
      areaAccuracy: { geld: { read: 3, answered: 4, pct: 75 } }, reports: [{ factId: '2026-11-12-2', note: 'Zahl stimmt nicht', reportedAt: '2026-11-11T08:00:00.000Z' }], updatedAt: '2026-11-10T19:00:00.000Z' };
    save();
  }
  // billing=trial|over|locked|open|due: the payment state of the signed-in person (lumen-billing.js).
  const bill = p.get('billing');
  if (bill) {
    const hours = function (n) { return new Date(Date.now() + n * 3600000).toISOString(); };
    const day = function (n) { return new Date(Date.now() + n * 86400000).toISOString().slice(0, 10); };
    store['billing/' + UID] = {
      trial: { status: 'trial', trialStart: hours(-60), trialDays: 3 },
      over: { status: 'trial', trialStart: hours(-80), trialDays: 3 },
      locked: { status: 'locked', message: 'Bitte überweise 1 €, dann schalte ich dich wieder frei.', amount: 1 },
      open: { status: 'open', amount: 1, payDay: 1, nextPay: day(20) },
      due: { status: 'open', amount: 1.5, payDay: 1, nextPay: day(-2) }
    }[bill];
    store['config/billing'] = { trialDays: 3, contactEmail: 'admin@example.com', holder: 'Max Muster', iban: 'AT61 1904 3002 3457 3201', showBank: true };
    save();
  }
  if (p.get('admin') === '1' && !store['billing/other-2']) {
    store['billing/other-2'] = { status: 'trial', trialStart: new Date(Date.now() - 80 * 3600000).toISOString(), trialDays: 3 };
    store['members/other-3'] = { email: 'berta@example.com', name: 'Berta', lastSeen: '2026-11-20' };
    store['billing/other-3'] = { status: 'open', amount: 2, payDay: 20, nextPay: '2026-11-20' };
    save();
  }
  const origOn = auth.onAuthStateChanged;
  auth.onAuthStateChanged = function (cb) { seeded.then(function () { origOn(cb); }); return function () {}; };

  window.LumenCloud = { fake: true, ready: true, auth: auth, db: db, firebase: null };
})();
