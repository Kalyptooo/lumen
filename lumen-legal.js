/* Speicher-Hinweis auf allen Seiten. Lumen nutzt nur technisch notwendigen Speicher, deshalb ist es ein Hinweis
   und keine Einwilligung. Kommen je Werbung oder Statistik dazu, braucht es ein echtes Zustimmen/Ablehnen. */
(function () {
  'use strict';
  const KEY = 'lumen-hinweis';
  try { if (localStorage.getItem(KEY)) return; } catch (e) { return; }
  const bar = document.createElement('div');
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', 'Hinweis zu Cookies und Speicher');
  bar.style.cssText = 'position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom,0px));max-width:34rem;margin:0 auto;z-index:2000;background:#1d1d1f;color:#f5f5f7;border:1px solid #48484a;border-radius:18px;padding:16px;font:15px/1.45 system-ui,sans-serif;text-align:left;box-shadow:0 8px 30px rgba(0,0,0,.35)';
  const text = document.createElement('p');
  text.style.cssText = 'margin:0 0 12px';
  text.textContent = 'Lumen speichert nur, was zum Funktionieren nötig ist (Anmeldung, Einstellungen, Offline-Kopie). Keine Werbung, keine Statistik-Cookies. ';
  const link = document.createElement('a');
  link.href = 'recht.html#datenschutz';
  link.textContent = 'Datenschutz';
  link.style.cssText = 'color:#ffb340;padding:6px 0;text-underline-offset:2px';
  text.appendChild(link);
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.textContent = 'Verstanden';
  ok.style.cssText = 'min-height:44px;width:100%;border:0;border-radius:999px;background:#ff9f0a;color:#000;font:700 15px system-ui,sans-serif;cursor:pointer';
  ok.onclick = function () { try { localStorage.setItem(KEY, '1'); } catch (e) {} bar.remove(); };
  bar.append(text, ok);
  document.body.appendChild(bar);
})();
