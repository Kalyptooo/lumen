/* Preise auf der Website und in der Präsentation. Der Admin stellt sie in der Admin-Seite ein (Firestore config/public,
   ohne Anmeldung lesbar). Ist die Datenbank nicht erreichbar, bleiben die Startpreise stehen. */
(function () {
  'use strict';
  const URL_PUBLIC = 'https://firestore.googleapis.com/v1/projects/lumen-f76be/databases/(default)/documents/config/public';
  const prices = window.LUMEN_PRICES = { single: 7, extra: 5 };
  const euro = function (n) { return n.toLocaleString('de-AT', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }) + ' €'; };
  function fill() {
    document.querySelectorAll('[data-price]').forEach(function (el) {
      const key = el.getAttribute('data-price');
      el.textContent = euro(key === 'max' ? prices.single + 5 * prices.extra : prices[key]);
    });
    document.dispatchEvent(new CustomEvent('lumen-prices'));
  }
  const num = function (v) {
    const n = v ? Number(v.integerValue !== undefined ? v.integerValue : v.doubleValue) : NaN;
    return n > 0 && n <= 1000 ? n : null;
  };
  fetch(URL_PUBLIC).then(function (r) { return r.ok ? r.json() : null; }).then(function (doc) {
    const f = doc && doc.fields && doc.fields.prices && doc.fields.prices.mapValue && doc.fields.prices.mapValue.fields;
    if (!f) return;
    prices.single = num(f.single) || prices.single;
    prices.extra = num(f.extra) || prices.extra;
    fill();
  }).catch(function () {});
})();
