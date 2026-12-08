// Every device of a person that may get Lumen notifications.
// push/<uid> holds { token (the device opened last, kept for older app versions), devices: { <id>: { token, label, at, last } } }.
// Before 2026-12-08 only `token` existed, so the device opened last silently took over all notifications.

/** [{ id, token, label }] without duplicates; id is null for the old single `token`. */
export function targetsOf(p) {
  const out = [], seen = new Set();
  for (const [id, d] of Object.entries((p && p.devices) || {})) {
    if (d && d.token && !seen.has(d.token)) { seen.add(d.token); out.push({ id, token: d.token, label: d.label || '' }); }
  }
  if (p && p.token && !seen.has(p.token)) out.push({ id: null, token: p.token, label: p.device || '' });
  return out;
}

/** The devices map after a round of sending: expired devices removed, the result noted on the others.
    results: [{ id, ok, gone }]. Returns { devices, anyLeft } . */
export function afterSend(p, results, at = new Date().toISOString()) {
  const devices = { ...((p && p.devices) || {}) };
  for (const r of results) {
    if (!r.id || !devices[r.id]) continue;
    if (r.gone) delete devices[r.id];
    else devices[r.id] = { ...devices[r.id], last: { at, ok: !!r.ok } };
  }
  const legacyGone = results.some((r) => r.id === null && r.gone);
  const anyLeft = Object.keys(devices).length > 0 || (!!(p && p.token) && !legacyGone);
  return { devices, anyLeft };
}
