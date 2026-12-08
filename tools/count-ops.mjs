// Counts the Firestore operations of the GitHub job (Google shows the real numbers only with billing).
// Loaded into every step with NODE_OPTIONS="--import ./tools/count-ops.mjs": wraps fetch, counts reads, writes and
// deletes against the Firestore REST API and adds them to a file in RUNNER_TEMP when the step ends.
// The last step runs `node tools/count-ops.mjs flush`: adds the sum to config/access.serverOps.d<Pacific date>
// (one write per run, as an increment, so no read is needed). The admin page shows it in the tab "Auslastung".
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const FILE = path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'lumen-ops.json');
const count = { r: 0, w: 0, d: 0 };
const counted = () => count.r + count.w + count.d > 0;

if (!globalThis.__lumenOps && typeof globalThis.fetch === 'function') {
  globalThis.__lumenOps = true;
  const orig = globalThis.fetch;
  globalThis.fetch = async function (url, opts) {
    const res = await orig.apply(this, arguments);
    try {
      const u = String(url && url.url ? url.url : url);
      if (!u.includes('firestore.googleapis.com') || !res.ok) return res;
      const method = String((opts && opts.method) || 'GET').toUpperCase();
      if (method === 'PATCH') count.w += 1;
      else if (method === 'DELETE') count.d += 1;
      else if (u.includes(':commit')) {
        const writes = JSON.parse((opts && opts.body) || '{}').writes || [];
        for (const w of writes) { if (w.delete) count.d += 1; else count.w += 1; }
      } else if (u.includes(':listCollectionIds')) count.r += 1;
      else {
        // A document costs one read, a list or query one per document returned (at least one).
        const body = await res.clone().json();
        let n = 1;
        if (Array.isArray(body)) n = body.filter((x) => x && x.document).length;
        else if (Array.isArray(body.documents)) n = body.documents.length;
        else if (!body.name) n = 0;
        count.r += Math.max(1, n);
      }
    } catch (e) { /* counting never breaks a step */ }
    return res;
  };
  process.on('exit', () => {
    if (!counted()) return;
    try {
      const old = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : { r: 0, w: 0, d: 0 };
      fs.writeFileSync(FILE, JSON.stringify({ r: old.r + count.r, w: old.w + count.w, d: old.d + count.d }));
    } catch (e) { /* ignore */ }
  });
}

if (String(process.argv[1] || '').endsWith('count-ops.mjs') && process.argv[2] === 'flush') {
  const { serviceAccount, accessToken } = await import('./fb-rest.mjs');
  const sa = serviceAccount();
  const sum = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : null;
  if (!sa || !sum) { console.log('Keine Datenbank-Zugriffe zu melden.'); process.exit(0); }
  fs.unlinkSync(FILE);
  const day = 'd' + new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()).replace(/-/g, '');
  const doc = `projects/${sa.project_id}/databases/(default)/documents/config/access`;
  sum.w += 1; // the flush itself
  const fieldTransforms = ['r', 'w', 'd'].filter((k) => sum[k] > 0)
    .map((k) => ({ fieldPath: `serverOps.${day}.${k}`, increment: { integerValue: String(sum[k]) } }));
  const token = await accessToken(sa);
  const res = await fetch(`https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents:commit`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ writes: [{ transform: { document: doc, fieldTransforms } }] })
  });
  count.r = count.w = count.d = 0; // do not add the flush to the next run's file
  console.log(res.ok ? `Datenbank-Zugriffe gemeldet: ${sum.r} Lesen, ${sum.w} Schreiben, ${sum.d} Löschen.` : 'Melden fehlgeschlagen: ' + res.status + ' ' + (await res.text()).slice(0, 200));
}
