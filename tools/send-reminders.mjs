// Sends Lumen reminders through Firebase Cloud Messaging. Run by .github/workflows/reminders.yml every 15 minutes.
// Needs the GitHub secret FIREBASE_SA (the JSON key of the Firebase service account). Without it, it does nothing.
// Per person (Firestore push/<uid>): at each stage time (morgen, mittag, abend) one notification, only while that stage
// is still open today, at most one per run, never twice for the same stage on the same day.
// Also: a test reminder when the person asks for one in the app (push/<uid>.test), and nobody whose access is closed
// (free days over or locked, see lumen-billing.js) gets reminders. Each send is noted in push/<uid>.last.
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
const Billing = createRequire(import.meta.url)('../lumen-billing.js');
import { typed } from './fb-rest.mjs';
import { targetsOf, afterSend } from './push-targets.mjs';

const SITE = 'https://kalyptooo.github.io/lumen/';
const DEFAULT_TIMES = { morgen: '07:00', mittag: '12:00', abend: '18:00' };
const TEXT = {
  morgen: 'Guten Morgen. Die Wiederholung und dein erster Fakt warten.',
  mittag: 'Mittag: Ein neuer Fakt wartet auf dich.',
  abend: 'Abend: Die letzten Fakten des Tages warten auf dich.'
};
const LATE = 180; // minutes after the stage time in which a reminder still makes sense

if (!process.env.FIREBASE_SA) { console.log('FIREBASE_SA fehlt: keine Erinnerungen gesendet.'); process.exit(0); }
const sa = JSON.parse(process.env.FIREBASE_SA);
const project = sa.project_id;
const DB = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents`;

const b64url = (s) => Buffer.from(s).toString('base64url');
async function accessToken() {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({
    iss: sa.client_email, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3000,
    scope: 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging'
  }));
  const sig = crypto.createSign('RSA-SHA256').update(`${head}.${claims}`).sign(sa.private_key).toString('base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claims}.${sig}` })
  });
  if (!res.ok) throw new Error('Anmeldung beim Dienstkonto fehlgeschlagen: ' + res.status);
  return (await res.json()).access_token;
}
function plain(v) {
  if (!v || typeof v !== 'object') return v;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(plain);
  if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, plain(x)]));
  return v;
}
function vienna() {
  const p = {};
  for (const x of new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date())) p[x.type] = x.value;
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}
const minutesOf = (hhmm) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

const token = await accessToken();
const auth = { authorization: `Bearer ${token}` };
const now = vienna();

let factsToday = true;
try {
  const m = await (await fetch(SITE + 'data/manifest.json?t=' + Date.now())).json();
  factsToday = Array.isArray(m.days) && m.days.includes(now.date);
} catch (e) { /* if the manifest is unreachable, remind anyway */ }

const list = await (await fetch(`${DB}/push?pageSize=300`, { headers: auth })).json();
let sentCount = 0;
// Access per person, read only when someone is due (keeps the database reads low).
let bills = null;
async function hasAccess(uid) {
  if (!bills) {
    bills = {};
    const got = await (await fetch(`${DB}/billing?pageSize=300`, { headers: auth })).json();
    for (const d of got.documents || []) bills[d.name.split('/').pop()] = plain({ mapValue: { fields: d.fields || {} } });
  }
  return Billing.usable(Billing.access(bills[uid] || null, Date.now(), now.date));
}
async function push(token, body, tag) {
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${project}/messages:send`, {
    method: 'POST', headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ message: { token, webpush: {
      headers: { Urgency: 'high' },
      notification: { title: 'Lumen', body, icon: SITE + 'icon-180.png', tag },
      fcm_options: { link: SITE }
    } } })
  });
  return { ok: res.ok, status: res.status, error: res.ok ? '' : await res.text() };
}
/* Sends to every device of the person. Returns the summary for `last` plus the fields that keep the device list tidy. */
async function pushAll(p, body, tag) {
  const results = [];
  let first = null;
  for (const t of targetsOf(p)) {
    const r = await push(t.token, body, tag);
    const gone = !r.ok && /UNREGISTERED|NOT_FOUND|INVALID_ARGUMENT/.test(r.error);
    if (!r.ok) console.log(`Senden an ${t.label || 'Gerät'} fehlgeschlagen: ${r.status} ${r.error.slice(0, 160)}`);
    results.push({ id: t.id, ok: r.ok, gone });
    if (!first || r.ok) first = first && first.ok ? first : r;
  }
  const after = afterSend(p, results);
  return { result: first || { ok: false, status: 0, error: 'kein Gerät' }, okCount: results.filter((r) => r.ok).length, devices: after.devices, anyLeft: after.anyLeft, tried: results.length };
}
const lastOf = (r) => ({ mapValue: { fields: { at: { stringValue: new Date().toISOString() }, ok: { booleanValue: r.ok }, status: { integerValue: String(r.status) } } } });
for (const doc of list.documents || []) {
  const uid = doc.name.split('/').pop();
  const p = plain({ mapValue: { fields: doc.fields || {} } });
  if (p.test && targetsOf(p).length) {
    const all = await pushAll(p, 'Test: Die Erinnerungen funktionieren.', 'lumen-test');
    sentCount += all.okCount;
    console.log(`Test an ${uid.slice(0, 6)}…: ${all.okCount} von ${all.tried} Geräten angenommen`);
    const fields = { test: { booleanValue: false }, last: lastOf(all.result), devices: typed(all.devices) };
    let mask = 'updateMask.fieldPaths=test&updateMask.fieldPaths=last&updateMask.fieldPaths=devices';
    if (!all.anyLeft) { fields.enabled = { booleanValue: false }; mask += '&updateMask.fieldPaths=enabled'; }
    await fetch(`${DB}/push/${uid}?${mask}`, { method: 'PATCH', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ fields }) });
    continue;
  }
  if (!p.enabled || !targetsOf(p).length) continue;
  const times = Object.assign({}, DEFAULT_TIMES, p.times || {});
  const sent = p.sent && p.sent.date === now.date ? (p.sent.blocks || []) : [];
  const due = ['morgen', 'mittag', 'abend'].filter((b) => {
    if (p.counts && Number(p.counts[b]) === 0) return false; // this person has no facts at this stage
    const t = minutesOf(times[b]);
    return t !== null && now.minutes >= t && now.minutes < t + LATE && !sent.includes(b);
  });
  if (!due.length) continue;
  if (!(await hasAccess(uid))) continue;
  // Which stages are already done today?
  let done = [];
  try {
    const m = await (await fetch(`${DB}/data/users/${uid}/m_${now.date.slice(0, 7)}`, { headers: auth })).json();
    const day = plain({ mapValue: { fields: m.fields || {} } }).days?.[now.date] || {};
    done = day.blocksDone || [];
  } catch (e) { /* no month document yet */ }
  const open = due.filter((b) => !done.includes(b));
  const block = open[open.length - 1];
  let enabled = true, result = null, devices = null;
  if (block && factsToday) {
    // Expired addresses (iOS does that) are dropped; the app renews them the next time the person opens Lumen.
    const all = await pushAll(p, TEXT[block], 'lumen-' + block);
    result = all.result; devices = all.devices; enabled = all.anyLeft;
    sentCount += all.okCount;
  }
  const blocks = sent.concat(due);
  const fields = { sent: { mapValue: { fields: { date: { stringValue: now.date }, blocks: { arrayValue: { values: blocks.map((b) => ({ stringValue: b })) } } } } } };
  let mask = 'updateMask.fieldPaths=sent';
  if (result) { fields.last = lastOf(result); mask += '&updateMask.fieldPaths=last'; }
  if (devices) { fields.devices = typed(devices); mask += '&updateMask.fieldPaths=devices'; }
  if (!enabled) { fields.enabled = { booleanValue: false }; mask += '&updateMask.fieldPaths=enabled'; }
  await fetch(`${DB}/push/${uid}?${mask}`, { method: 'PATCH', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ fields }) });
}
console.log(`${now.date} ${String(Math.floor(now.minutes / 60)).padStart(2, '0')}:${String(now.minutes % 60).padStart(2, '0')} · ${sentCount} Erinnerung(en) gesendet`);
