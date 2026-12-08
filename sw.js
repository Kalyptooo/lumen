/* Lumen service worker.
   - Offline: pages, scripts and content are served from the network when possible and from the cache otherwise.
   - Reminders: shows the notifications that tools/send-reminders.mjs sends through Firebase Cloud Messaging.
     Every push shows a notification, also while Lumen is open: iOS cancels the reminders of apps that receive pushes without showing one. */
const CACHE = 'lumen-v31';
const SDK = 'https://www.gstatic.com/firebasejs/10.14.1/';
const SHELL = ['./', 'index.html', 'lumen-cloud.js', 'lumen-stats.js', 'lumen-billing.js', 'lumen-legal.js', 'lumen-prices.js', 'recht.html', 'lumen-touch.js', 'firebase-config.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'badge-96.png', 'icon.svg',
  SDK + 'firebase-app-compat.js', SDK + 'firebase-auth-compat.js', SDK + 'firebase-firestore-compat.js', SDK + 'firebase-messaging-compat.js'];

/* A push from Firebase Cloud Messaging carries { notification: { title, body, icon, tag }, fcmOptions: { link } }. */
self.addEventListener('push', function (event) {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = { notification: { body: event.data ? event.data.text() : '' } }; }
  const n = d.notification || {};
  const link = (d.fcmOptions && d.fcmOptions.link) || (d.data && d.data.link) || './';
  event.waitUntil(self.registration.showNotification(n.title || 'Lumen', {
    body: n.body || 'Es wartet etwas auf dich.', icon: n.icon || 'icon-192.png', badge: 'badge-96.png', tag: n.tag || 'lumen', data: { link: link }
  }));
});

self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(CACHE).then(function (cache) {
    return Promise.all(SHELL.map(function (url) { return cache.add(url).catch(function () {}); }));
  }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (event) {
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

/* One cache entry per file: the query (?t=…, ?v=…) only bypasses the browser cache and must not pile up copies. */
function keyOf(request) {
  const u = new URL(request.url);
  return u.origin === self.location.origin ? u.origin + u.pathname : request.url;
}
function networkFirst(request) {
  const key = keyOf(request);
  return fetch(request).then(function (res) {
    if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(key, copy); }); }
    return res;
  }).catch(function () {
    return caches.match(key).then(function (hit) {
      return hit || (request.mode === 'navigate' ? caches.match('index.html') : undefined) || Response.error();
    });
  });
}
function cacheFirst(request) {
  return caches.match(request).then(function (hit) {
    return hit || fetch(request).then(function (res) {
      if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(request, copy); }); }
      return res;
    });
  });
}
self.addEventListener('fetch', function (event) {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (url.pathname.indexOf('/tests/') !== -1) return;
    event.respondWith(networkFirst(req));
  } else if (url.href.indexOf(SDK) === 0) {
    event.respondWith(cacheFirst(req));
  }
  // Everything else (Firebase sign-in and database) goes straight to the network; Firestore keeps its own offline copy.
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (const c of list) { if ('focus' in c) return c.focus(); }
    return self.clients.openWindow((event.notification.data && event.notification.data.link) || './');
  }));
});
