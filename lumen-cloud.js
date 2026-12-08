/* Lumen cloud layer, shared by index.html (learning) and admin.html (admin).
   - Firebase Authentication (email and password) and Firestore for personal data.
   - The facts, "Aktuell" and the topic lists are static JSON files in data/, written by the weekly task.
   The local preview (tests/dev-server.mjs) defines window.LumenCloud with a fake auth and db first;
   this file then only adds the content loader and the messages. */
(function () {
  'use strict';
  const out = window.LumenCloud || { ready: false, auth: null, db: null, firebase: null };
  const fake = !!out.fake;

  /* ---------- static content ---------- */

  function makeContent(base) {
    let manifest = null, manifestAt = 0, manifestReq = null, overrides = {};
    const cache = {};
    // Admin corrections (config/public.overrides) are laid over the published facts: { factId: { retired, title, text, … } }.
    function patch(doc) {
      if (!doc || !doc.items) return doc;
      let out = null;
      Object.keys(doc.items).forEach(function (k) {
        const f = doc.items[k], o = f && overrides[f.id];
        if (!o) return;
        out = out || Object.assign({}, doc, { items: Object.assign({}, doc.items) });
        out.items[k] = Object.assign({}, f, o);
      });
      return out || doc;
    }
    const v = function () { return manifest && manifest.updatedAt ? '?v=' + encodeURIComponent(manifest.updatedAt) : ''; };
    function getJSON(url, fresh) {
      return fetch(url, { cache: fresh ? 'no-cache' : 'default' }).then(function (r) {
        if (r.status === 404) return null;
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      });
    }
    function loadManifest(force) {
      if (manifest && !force && Date.now() - manifestAt < 300000) return Promise.resolve(manifest);
      if (manifestReq) return manifestReq;
      manifestReq = getJSON(base + 'manifest.json?t=' + Date.now(), true).then(function (m) {
        manifest = m || { days: [], news: [], idx: [], runs: [] };
        manifestAt = Date.now();
        manifestReq = null;
        return manifest;
      }, function (e) { manifestReq = null; throw e; });
      return manifestReq;
    }
    function file(dir, name) {
      const key = dir + '/' + name;
      if (!cache[key]) {
        cache[key] = getJSON(base + key + '.json' + v()).catch(function (e) { delete cache[key]; throw e; });
      }
      return cache[key];
    }
    const has = function (list, name) { return Array.isArray(list) && list.indexOf(name) !== -1; };
    return {
      manifest: loadManifest,
      setOverrides: function (o) { overrides = o && typeof o === 'object' ? o : {}; },
      day: function (date) {
        return loadManifest().then(function (m) { return has(m.days, date) ? file('facts', date).then(patch) : null; });
      },
      range: function (from, to) {
        return loadManifest().then(function (m) {
          const dates = (m.days || []).filter(function (d) { return d >= from && d <= to; });
          return Promise.all(dates.map(function (d) { return file('facts', d); })).then(function (docs) {
            const win = {};
            docs.forEach(function (doc) { if (doc && doc.date) win[doc.date] = patch(doc); });
            return win;
          });
        });
      },
      before: function (date, n) {
        return loadManifest().then(function (m) {
          const dates = (m.days || []).filter(function (d) { return d <= date; }).sort().reverse().slice(0, n);
          return Promise.all(dates.map(function (d) { return file('facts', d).then(patch); })).then(function (docs) { return docs.filter(Boolean); });
        });
      },
      upTo: function (date) {
        return loadManifest().then(function (m) {
          const dates = (m.days || []).filter(function (d) { return d <= date; }).sort();
          return Promise.all(dates.map(function (d) { return file('facts', d).then(patch); })).then(function (docs) { return docs.filter(Boolean); });
        });
      },
      idx: function () {
        return loadManifest().then(function (m) {
          return Promise.all((m.idx || []).map(function (id) {
            return file('idx', id).then(function (doc) { return doc ? Object.assign({ id: id }, doc) : null; });
          })).then(function (docs) { return docs.filter(Boolean); });
        });
      },
      // Mythos des Tages: data/myths/<YYYY-MM>.json = { days: { "<date>": { claim, truth, area } } }, missing months are fine.
      myths: function (month) {
        return getJSON(base + 'myths/' + month + '.json?t=' + (manifest && manifest.updatedAt ? encodeURIComponent(manifest.updatedAt) : Date.now())).catch(function () { return null; });
      },
      news: function (n) {
        return loadManifest().then(function (m) {
          const dates = (m.news || []).slice().sort().reverse().slice(0, n);
          return Promise.all(dates.map(function (d) { return file('news', d); })).then(function (docs) { return docs.filter(Boolean); });
        });
      }
    };
  }

  /* ---------- Firebase ---------- */

  out.content = makeContent('data/');
  out.errorText = {
    'auth/invalid-credential': 'E-Mail oder Passwort stimmt nicht.',
    'auth/invalid-login-credentials': 'E-Mail oder Passwort stimmt nicht.',
    'auth/wrong-password': 'E-Mail oder Passwort stimmt nicht.',
    'auth/user-not-found': 'E-Mail oder Passwort stimmt nicht.',
    'auth/invalid-email': 'Diese E-Mail-Adresse ist ungültig.',
    'auth/missing-email': 'Bitte gib deine E-Mail-Adresse ein.',
    'auth/missing-password': 'Bitte gib dein Passwort ein.',
    'auth/email-already-in-use': 'Für diese E-Mail-Adresse gibt es schon ein Konto. Melde dich an oder setze das Passwort zurück.',
    'auth/weak-password': 'Das Passwort ist zu kurz. Nimm mindestens 8 Zeichen.',
    'auth/too-many-requests': 'Zu viele Versuche. Bitte warte ein paar Minuten.',
    'auth/network-request-failed': 'Keine Verbindung. Prüfe dein Internet und versuche es noch einmal.',
    'auth/user-disabled': 'Dieses Konto ist gesperrt.'
  };
  out.message = function (e) {
    return (e && out.errorText[e.code]) || 'Das hat gerade nicht geklappt. Bitte versuche es noch einmal.';
  };

  try {
    const fb = window.firebase;
    if (!fake && fb && window.LUMEN_FIREBASE) {
      const app = fb.apps.length ? fb.app() : fb.initializeApp(window.LUMEN_FIREBASE);
      out.firebase = fb;
      out.auth = app.auth();
      out.auth.languageCode = 'de';
      out.db = app.firestore();
      // One tab keeps the offline copy; further tabs work online only. (Shared tabs sent every write through one tab, and
      // when that tab slept in the background, writes such as the start of the free days got stuck.)
      out.db.enablePersistence().catch(function () { /* another tab, private mode or old browser: works online only */ });
      try { out.messaging = fb.messaging && (!fb.messaging.isSupported || fb.messaging.isSupported()) ? app.messaging() : null; } catch (e) { out.messaging = null; }
      out.ready = true;
    }
  } catch (e) { out.ready = false; }

  /* ---------- own count of database operations ----------
     Google shows the real numbers only with billing, so Lumen counts what this device reads, writes and deletes,
     per quota day (midnight in California), in localStorage. The pages store it in members/{uid}.ops.{device}. */
  const OPS_KEY = 'lumen-ops';
  const opsDay = function () {
    return 'd' + new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(new Date()).replace(/-/g, '');
  };
  let ops;
  try { ops = JSON.parse(localStorage.getItem(OPS_KEY) || 'null'); } catch (e) { ops = null; }
  if (!ops || typeof ops !== 'object' || !/^x[a-z0-9]{6,}$/.test(ops.dev || '')) ops = { dev: 'x' + Math.random().toString(36).slice(2, 10), days: {}, sent: '' };
  if (!ops.days || typeof ops.days !== 'object') ops.days = {};
  let opsTimer = 0;
  function bump(kind, n) {
    if (!(n > 0)) return;
    const k = opsDay(), d = ops.days[k] = ops.days[k] || { r: 0, w: 0, d: 0 };
    d[kind] += n;
    clearTimeout(opsTimer);
    opsTimer = setTimeout(saveOps, 1000);
  }
  function saveOps() {
    const keep = Object.keys(ops.days).sort().slice(-8), days = {};
    keep.forEach(function (k) { days[k] = ops.days[k]; });
    ops.days = days;
    try { localStorage.setItem(OPS_KEY, JSON.stringify(ops)); } catch (e) { /* private mode */ }
  }
  out.ops = {
    device: function () { return ops.dev; },
    days: function () { saveOps(); return JSON.parse(JSON.stringify(ops.days)); },
    // True when something was counted since the last time the pages stored it.
    dirty: function () { return JSON.stringify(ops.days) !== ops.sent; },
    stored: function (days) { ops.sent = JSON.stringify(days); saveOps(); }
  };
  /* Firestore bills a read per document returned (at least one per query), a write per set/update, a delete per delete.
     Answers from the offline copy cost nothing. Live listeners cost the documents that changed. The security rules
     look up config/access and the billing entry, which Firestore bills as reads too: about 1 per read, 2 per write. */
  function readsOf(snap, first) {
    if (!snap || (snap.metadata && snap.metadata.fromCache)) return 0;
    if (typeof snap.exists === 'boolean' || typeof snap.exists === 'function') return 1;
    if (first || typeof snap.docChanges !== 'function') return Math.max(1, snap.size || 0);
    return snap.docChanges().length;
  }
  function wrapListener(args) {
    let first = true;
    const count = function (snap) {
      if (!snap || (snap.metadata && (snap.metadata.fromCache || snap.metadata.hasPendingWrites))) return;
      bump('r', readsOf(snap, first) + (first ? 1 : 0));
      first = false;
    };
    let wrapped = false;
    // The first function is the snapshot handler (later ones handle errors); an observer object has next().
    return Array.prototype.map.call(args, function (a) {
      if (wrapped) return a;
      if (typeof a === 'function') {
        wrapped = true;
        return function (snap) { count(snap); return a.apply(this, arguments); };
      }
      if (a && typeof a === 'object' && typeof a.next === 'function') {
        wrapped = true;
        const o = Object.assign({}, a);
        o.next = function (snap) { count(snap); return a.next.apply(a, arguments); };
        return o;
      }
      return a;
    });
  }
  function patch(proto, name, wrap) {
    if (!proto || typeof proto[name] !== 'function' || proto[name].__lumenCounted) return;
    const orig = proto[name];
    const fn = wrap(orig);
    fn.__lumenCounted = true;
    proto[name] = fn;
  }
  function countWith(F) {
    if (!F) return;
    [F.DocumentReference, F.Query, F.CollectionReference].forEach(function (C) {
      if (!C) return;
      patch(C.prototype, 'get', function (orig) {
        // +1: the security rules look up config/access on every request, and Firestore bills that as a read.
        return function () { return orig.apply(this, arguments).then(function (snap) { const n = readsOf(snap, true); bump('r', n ? n + 1 : 0); return snap; }); };
      });
      patch(C.prototype, 'onSnapshot', function (orig) {
        return function () { return orig.apply(this, wrapListener(arguments)); };
      });
    });
    const write = function (kind) {
      return function (orig) {
        return function () { const r = orig.apply(this, arguments); if (r && typeof r.then === 'function') r.then(function () { bump(kind, 1); bump('r', 2); }, function () {}); return r; };
      };
    };
    if (F.DocumentReference) {
      patch(F.DocumentReference.prototype, 'set', write('w'));
      patch(F.DocumentReference.prototype, 'update', write('w'));
      patch(F.DocumentReference.prototype, 'delete', write('d'));
    }
    if (F.CollectionReference) patch(F.CollectionReference.prototype, 'add', write('w'));
    if (F.WriteBatch) {
      ['set', 'update', 'delete'].forEach(function (m) {
        patch(F.WriteBatch.prototype, m, function (orig) {
          return function () { (this.__lumenOps = this.__lumenOps || []).push(m === 'delete' ? 'd' : 'w'); return orig.apply(this, arguments); };
        });
      });
      patch(F.WriteBatch.prototype, 'commit', function (orig) {
        return function () {
          const list = this.__lumenOps || [];
          this.__lumenOps = [];
          return orig.apply(this, arguments).then(function (r) { list.forEach(function (k) { bump(k, 1); }); bump('r', list.length ? 2 : 0); return r; });
        };
      });
    }
  }
  try { if (out.ready && out.firebase) countWith(out.firebase.firestore); } catch (e) { /* counting is optional */ }
  out.countWith = countWith;

  /* Error reports reach the weekly task only through config/public.reports (readable without signing in, no names).
     Every page an admin opens forwards new reports from the people's digests; for everyone else the first read is refused. */
  out.forwardReports = function () {
    const db = out.db;
    if (!db) return Promise.resolve(0);
    let removed = {};
    return db.doc('config/access').get().then(function (acc) {
      // Reports the admin removed one by one (config/access.removedReports, "factId|reportedAt") are never forwarded.
      ((acc.exists && (acc.data() || {}).removedReports) || []).forEach(function (k) { removed[k] = true; });
      return Promise.all([db.doc('config/public').get(), db.collection('digest').get(), out.content.manifest(true)]);
    }).then(function (got) {
      const pub = got[0].exists ? (got[0].data() || {}) : {};
      const until = (got[2] && got[2].reportsHandledUntil) || '';
      const key = function (r) { return r.factId + '|' + r.reportedAt; };
      const open = function (r) { return !!(r && r.factId && r.reportedAt) && !(until && r.reportedAt <= until) && !removed[key(r)]; };
      const keep = (Array.isArray(pub.reports) ? pub.reports : []).filter(open);
      const seen = {};
      keep.forEach(function (r) { seen[key(r)] = true; });
      const add = [];
      got[1].docs.forEach(function (d) {
        ((d.data() || {}).reports || []).forEach(function (r) {
          if (!open(r) || seen[key(r)]) return;
          seen[key(r)] = true;
          add.push({ factId: String(r.factId), note: String(r.note || '').slice(0, 200), reportedAt: String(r.reportedAt) });
        });
      });
      if (!add.length && keep.length === (Array.isArray(pub.reports) ? pub.reports.length : 0)) return 0;
      return db.doc('config/public').set({ reports: keep.concat(add).slice(-60), updatedAt: new Date().toISOString() }, { merge: true })
        .then(function () { return add.length; });
    });
  };

  window.LumenCloud = out;
})();
