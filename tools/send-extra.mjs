// Messages beyond the stage reminders. Run by .github/workflows/reminders.yml after send-reminders.mjs (every 15 minutes).
// 1. Admin messages (config/access.outbox): the admin writes a text for chosen people, for example everyone away for
//    more than a week. Sent on the next run, the result is written back to the item.
// 2. Chat (chats/<uid>): a new message from a person pings all admins, again every hour while nobody has read it.
//    An answer from an admin pings the person.
// 3. Questions from the info website (inbox/<id>) ping all admins once.
// 4. Once a day from 19:00 (Vienna): "your streak ends tonight" for a streak of 2+ days without learning today, and a
//    friendly "come back" for people away 3 to 60 days (at most every 4 days). Only with reminders switched on.
import { createRequire } from 'node:module';
import { serviceAccount, accessToken, fieldsOf, patchFields } from './fb-rest.mjs';
import { targetsOf, afterSend } from './push-targets.mjs';
const Billing = createRequire(import.meta.url)('../lumen-billing.js');

const sa = serviceAccount();
if (!sa) { console.log('FIREBASE_SA fehlt: keine Zusatz-Mitteilungen.'); process.exit(0); }
const project = sa.project_id;
const DB = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents`;
const SITE = 'https://kalyptooo.github.io/lumen/';
const token = await accessToken(sa);
const auth = { authorization: `Bearer ${token}` };
const json = { ...auth, 'content-type': 'application/json' };

function vienna(ms) {
  const p = {};
  for (const x of new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms))) p[x.type] = x.value;
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}
const now = vienna(Date.now());
const addDays = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000);
const idOf = (doc) => doc.name.split('/').pop();
let sent = 0;

async function getDoc(path) {
  const res = await fetch(`${DB}/${path}`, { headers: auth });
  return res.ok ? fieldsOf(await res.json()) : null;
}
async function query(collection, field, op, value) {
  const where = { fieldFilter: { field: { fieldPath: field }, op, value } };
  const res = await fetch(`${DB}:runQuery`, { method: 'POST', headers: json, body: JSON.stringify({ structuredQuery: { from: [{ collectionId: collection }], where, limit: 100 } }) });
  if (!res.ok) return [];
  return (await res.json()).filter((r) => r.document).map((r) => ({ id: idOf(r.document), data: fieldsOf(r.document) }));
}
async function list(collection) {
  const out = [];
  let page = '';
  do {
    const res = await fetch(`${DB}/${collection}?pageSize=300${page ? '&pageToken=' + page : ''}`, { headers: auth });
    const body = await res.json();
    for (const d of body.documents || []) out.push({ id: idOf(d), data: fieldsOf(d) });
    page = body.nextPageToken || '';
  } while (page);
  return out;
}
/* One notification to one device. Returns 'ok', 'gone' (address expired) or 'error'. */
async function push(tok, body, tag, link, opts = {}) {
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${project}/messages:send`, {
    method: 'POST', headers: json,
    body: JSON.stringify({ message: { token: tok, webpush: {
      headers: { Urgency: 'high' },
      notification: { title: opts.title || 'Lumen', body, icon: SITE + 'icon-180.png', tag, requireInteraction: !!opts.sticky },
      fcm_options: { link: link || SITE }
    } } })
  });
  if (res.ok) { sent += 1; return 'ok'; }
  const err = await res.text();
  console.log(`Senden fehlgeschlagen: ${res.status} ${err.slice(0, 120)}`);
  return /UNREGISTERED|NOT_FOUND|INVALID_ARGUMENT/.test(err) ? 'gone' : 'error';
}
const pushDocs = {};
async function pushOf(uid) {
  if (!(uid in pushDocs)) pushDocs[uid] = await getDoc(`push/${uid}`);
  return pushDocs[uid];
}
/* To every device of the person; 'ok' if at least one took it. Expired devices are dropped from push/<uid>. */
async function pushAll(uid, p, body, tag, link, opts) {
  const results = [];
  for (const t of targetsOf(p)) { const r = await push(t.token, body, tag, link, opts); results.push({ id: t.id, ok: r === 'ok', gone: r === 'gone' }); }
  if (!results.length) return 'off';
  const after = afterSend(p, results);
  if (results.some((r) => r.gone)) {
    const patch = { devices: after.devices };
    if (!after.anyLeft) patch.enabled = false;
    await patchFields(`${DB}/push/${uid}`, auth, patch).catch(() => {});
    pushDocs[uid] = { ...p, ...patch };
  }
  return results.some((r) => r.ok) ? 'ok' : (after.anyLeft ? 'error' : 'gone');
}
async function toPerson(uid, body, tag, link, opts) {
  const p = await pushOf(uid);
  if (!p || !targetsOf(p).length || p.enabled === false) return 'off';
  return pushAll(uid, p, body, tag, link, opts);
}

const access = (await getDoc('config/access')) || {};
const adminEmails = (access.adminEmails || []).map((e) => String(e).toLowerCase());
let adminUids = null;
async function admins() {
  if (adminUids) return adminUids;
  adminUids = [];
  if (adminEmails.length) {
    const found = await query('members', 'email', 'IN', { arrayValue: { values: adminEmails.map((e) => ({ stringValue: e })) } });
    adminUids = found.map((m) => m.id);
  }
  return adminUids;
}
async function toAdmins(body, tag, link) {
  let n = 0;
  for (const uid of await admins()) if ((await toPerson(uid, body, tag, link, { title: 'Lumen Admin', sticky: true })) === 'ok') n += 1;
  return n;
}

/* ---------- 1. admin messages ---------- */
const outbox = Array.isArray(access.outbox) ? access.outbox : [];
if (outbox.some((m) => m && !m.sentAt)) {
  for (const m of outbox) {
    if (!m || m.sentAt || !m.text) continue;
    const r = { ok: 0, off: 0, failed: 0 };
    for (const uid of (m.to || []).slice(0, 300)) {
      const res = await toPerson(uid, String(m.text).slice(0, 300), 'lumen-admin-' + (m.id || ''), SITE);
      if (res === 'ok') r.ok += 1; else if (res === 'off') r.off += 1; else r.failed += 1;
    }
    Object.assign(m, { sentAt: new Date().toISOString(), result: r });
  }
  await patchFields(`${DB}/config/access`, auth, { outbox: outbox.slice(-30) });
}

/* ---------- 2. chat ---------- */
for (const c of await query('chats', 'notify', 'IN', { arrayValue: { values: [{ stringValue: 'admin' }, { stringValue: 'user' }] } })) {
  const d = c.data, last = (d.msgs || [])[d.msgs.length - 1];
  if (!last) continue;
  if (d.notify === 'user') {
    await toPerson(c.id, 'Antwort vom Lumen-Team: ' + String(last.text).slice(0, 140), 'lumen-chat', SITE + '#chat');
    await patchFields(`${DB}/chats/${c.id}`, auth, { notify: null });
    continue;
  }
  // From a person: ping the admins now and then every hour until someone opens the chat on the admin page.
  if (d.pingAt && Date.now() - Date.parse(d.pingAt) < 55 * 60000) continue;
  const who = d.name || d.email || 'Jemand';
  await toAdmins(who + ' schreibt: ' + String(last.text).slice(0, 140), 'lumen-chat-' + c.id, SITE + 'admin.html#chat/' + c.id);
  await patchFields(`${DB}/chats/${c.id}`, auth, { pingAt: new Date().toISOString() });
}

/* ---------- 3. questions from the website ---------- */
for (const q of await query('inbox', 'notified', 'EQUAL', { booleanValue: false })) {
  await toAdmins('Frage über die Website: ' + String(q.data.text || '').slice(0, 140), 'lumen-inbox', SITE + 'admin.html#chat');
  await patchFields(`${DB}/inbox/${q.id}`, auth, { notified: true });
}

/* ---------- 4. streak and come back, once a day from 19:00 ---------- */
if (now.minutes >= 19 * 60 && access.extraDay !== now.date) {
  await patchFields(`${DB}/config/access`, auth, { extraDay: now.date });
  const bills = {};
  for (const b of await list('billing')) bills[b.id] = b.data;
  const usable = (uid) => Billing.usable(Billing.access(bills[uid] || null, Date.now(), now.date));
  const yesterday = addDays(now.date, -1);
  for (const dg of await list('digest')) {
    const uid = dg.id, d = dg.data, last = d.lastDay || '';
    if (!last || last === now.date || !usable(uid)) continue;
    const p = await pushOf(uid);
    if (!p || !targetsOf(p).length || p.enabled === false || (p.extra && p.extra.date === now.date)) continue;
    let text = '', kind = '';
    if (last === yesterday && (d.streak || 0) >= 2) {
      kind = 'streak';
      text = `Deine Serie: ${d.streak} Tage. Ein Fakt heute reicht, damit sie bleibt.` + (d.freezes ? ' Ein Schutztag wäre noch da.' : '');
    } else {
      const away = daysBetween(last, now.date);
      if (away < 3 || away > 60) continue;
      if (p.comebackAt && daysBetween(p.comebackAt, now.date) < 4) continue;
      kind = 'comeback';
      text = `Du warst ${away} Tage nicht da. Zwei Minuten, ein neuer Fakt: Lumen wartet auf dich.`;
    }
    const res = await pushAll(uid, p, text, 'lumen-' + kind, SITE);
    const patch = { extra: { date: now.date, kind, ok: res === 'ok' } };
    if (kind === 'comeback') patch.comebackAt = now.date;
    await patchFields(`${DB}/push/${uid}`, auth, patch);
  }
}
console.log(`Zusatz-Mitteilungen: ${sent} gesendet.`);
