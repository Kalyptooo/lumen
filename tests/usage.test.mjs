// Tests for lumen-usage.js (tab "Auslastung"). Run: node tests/usage.test.mjs
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mergeEvents } from '../tools/notify.mjs';
const U = createRequire(import.meta.url)('../lumen-usage.js');
let n = 0;
const test = (name, fn) => { fn(); n += 1; };
const NOW = Date.parse('2026-11-24T20:00:00Z');
const day = (date, reads, writes = 100, deletes = 0) => ({ date, reads, writes, deletes });

test('no measurement yet', () => {
  const a = U.assess(null, 20, NOW);
  assert.equal(a.verdict.level, 'ok');
  assert.ok(a.stale);
  assert.equal(a.items.find((i) => i.key === 'reads').level, 'unknown');
});
test('missing monitoring access is explained', () => {
  const a = U.assess({ at: '2026-11-24T19:30:00Z', monitoring: { ok: false, error: 'PERMISSION_DENIED' } }, 20, NOW);
  assert.ok(a.lacksAccess);
  assert.ok(!a.stale);
});
test('low use is green with a people forecast', () => {
  const a = U.assess({ at: '2026-11-24T19:30:00Z', monitoring: { ok: true }, firestore: { today: '2026-11-24', days: [day('2026-11-23', 3000), day('2026-11-24', 1200)] } }, 20, NOW);
  const r = a.items.find((i) => i.key === 'reads');
  assert.equal(r.level, 'ok');
  assert.equal(r.perPerson, 150);
  assert.match(r.forecast, /Platz für rund 266 Personen/);
  assert.equal(a.verdict.level, 'ok');
});
test('a heavy day turns the verdict', () => {
  const warn = U.assess({ at: '2026-11-24T19:30:00Z', firestore: { today: '2026-11-24', days: [day('2026-11-24', 35000)] } }, 20, NOW);
  assert.equal(warn.verdict.level, 'warn');
  const alert = U.assess({ at: '2026-11-24T19:30:00Z', firestore: { today: '2026-11-24', days: [day('2026-11-20', 46000), day('2026-11-24', 2000)] } }, 20, NOW);
  assert.equal(alert.verdict.level, 'alert');
  assert.match(alert.verdict.text, /Blaze/);
});
test('storage growth gives a time until full', () => {
  const a = U.assess({ at: '2026-11-24T19:30:00Z', storage: { bytes: 2e6, history: [{ date: '2026-11-14', bytes: 1e6 }, { date: '2026-11-24', bytes: 2e6 }] } }, 20, NOW);
  const s = a.items.find((i) => i.key === 'storage');
  assert.equal(s.level, 'ok');
  assert.match(s.forecast, /Voll in mehr als 10 Jahre|Voll in etwa \d+ Jahre/);
});
test('old measurement is flagged', () => {
  const a = U.assess({ at: '2026-11-24T10:00:00Z' }, 20, NOW);
  assert.ok(a.stale);
  assert.match(a.verdict.note, /10 Stunden/);
});
test('messages: no duplicates, newest 60 kept', () => {
  const a = mergeEvents([], [{ level: 'warn', title: 'A', key: 'k1' }, { title: 'B', key: 'k1' }, { title: '' }], NOW);
  assert.equal(a.added.length, 1);
  assert.equal(a.events[0].level, 'warn');
  const b = mergeEvents(a.events, [{ title: 'A again', key: 'k1' }, { title: 'C', key: 'k2', level: 'x' }], NOW);
  assert.equal(b.added.length, 1);
  assert.equal(b.added[0].level, 'info');
  const many = Array.from({ length: 70 }, (_, i) => ({ title: 'T' + i, key: 'm' + i, at: new Date(NOW + i * 1000).toISOString() }));
  const c = mergeEvents(b.events, many, NOW);
  assert.equal(c.events.length, 60);
  assert.equal(c.events[59].title, 'T69');
});
console.log(`Auslastung und Meldungen: ${n} Tests bestanden`);

// Lumen's own count (members/{uid}.ops.{device}.d<Pacific date> and config/access.serverOps) stands in without billing.
{
  const NOW2 = Date.parse('2026-12-08T20:00:00Z'); // 12:00 in California
  assert.equal(U.opsKey(NOW2), 'd20261208');
  assert.equal(U.opsKey(Date.parse('2026-12-08T07:00:00Z')), 'd20261207');
  const members = {
    a: { ops: { x1: { d20261208: { r: 100, w: 10, d: 1 }, d20261207: { r: 50, w: 5, d: 0 } }, x2: { d20261208: { r: 20, w: 2, d: 0 } } } },
    b: { ops: { x3: { d20261208: { r: 30, w: 3, d: 0 }, bad: { r: 9999 } } } },
    c: {}
  };
  const fs = U.countedFirestore(members, { d20261208: { r: 400, w: 73 } }, NOW2);
  assert.equal(fs.today, '2026-12-08');
  assert.equal(fs.counted, true);
  const t = fs.days.find((d) => d.date === '2026-12-08');
  assert.deepEqual([t.reads, t.writes, t.deletes], [550, 88, 1]);
  assert.equal(fs.days.find((d) => d.date === '2026-12-07').reads, 50);
  const a = U.assess({ at: '2026-12-08T19:30:00Z', monitoring: { ok: false, error: 'requires billing' }, firestore: fs }, 2, NOW2);
  assert.equal(a.lacksAccess, false);
  assert.equal(a.counted, true);
  assert.match(a.items[0].text, /550 von 50.000 heute \(von Lumen selbst gezählt\)/);
  const empty = U.countedFirestore({}, null, NOW2);
  assert.equal(empty.days.length, 1);
  console.log('ok  eigene Zählung');
}
