/* Chat window for the website pages (info, recht, praesentation and any page added later):
   a round button bottom right opens a small chat.
   - Signed in to Lumen (same site, so the same login): the real 1:1 chat with the team (chats/<uid>), the same as in the app.
   - Not signed in: the visitor writes a question and, if they want, an e-mail address; it lands in the admin's inbox.
   Firebase is only loaded when the chat is opened, so the page stays fast.
   Use: <script src="lumen-chat.js" data-page="info"></script> after firebase-config.js and lumen-stats.js. */
(function () {
  'use strict';
  const me = document.currentScript, PAGE = (me && me.dataset.page) || 'web';
  const SDK = ['app', 'auth', 'firestore'].map(function (n) { return 'https://www.gstatic.com/firebasejs/10.14.1/firebase-' + n + '-compat.js'; });
  const LOG = 'lumen-chat-guest';
  let root, panel, list, form, ta, mail, st = { mode: 'idle', msgs: [], user: null, ref: null, unsub: null, busy: false };

  const css = '' +
    '.lc-btn{position:fixed;right:16px;bottom:calc(var(--lc-bottom,18px) + env(safe-area-inset-bottom,0px));z-index:40;width:58px;height:58px;border-radius:50%;border:0;background:#ff9f0a;color:#000;box-shadow:0 8px 24px rgba(0,0,0,.3);display:grid;place-items:center;cursor:pointer;transition:transform .15s}' +
    '.lc-btn[hidden]{display:none}.lc-btn:active{transform:scale(.94)}.lc-btn svg{width:28px;height:28px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}' +
    '.lc-btn b{position:absolute;top:4px;right:4px;width:13px;height:13px;border-radius:50%;background:#ff3b30;border:2px solid #fff}' +
    '.lc-panel{position:fixed;right:12px;bottom:calc(12px + env(safe-area-inset-bottom,0px));z-index:41;width:min(380px,calc(100vw - 24px));height:min(560px,calc(100dvh - 90px));display:flex;flex-direction:column;border-radius:22px;overflow:hidden;background:#fff;color:#000;box-shadow:0 20px 60px rgba(0,0,0,.35);font:16px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}' +
    '.lc-panel[hidden]{display:none}.lc-head{display:flex;align-items:center;gap:12px;padding:14px 14px 12px 18px;border-bottom:1px solid rgba(60,60,67,.18)}' +
    '.lc-head .lc-av{width:36px;height:36px;border-radius:11px;background:#ff9f0a;display:grid;place-items:center;color:#000;font-weight:800}' +
    '.lc-head div{flex:1;min-width:0}.lc-head strong{display:block;font-size:1rem}.lc-head small{color:#6c6c70;font-size:.8125rem}' +
    '.lc-x{width:36px;height:36px;border:0;border-radius:50%;background:rgba(120,120,128,.16);color:inherit;font-size:20px;cursor:pointer}' +
    '.lc-list{flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:8px;background:#f2f2f7}' +
    '.lc-b{max-width:82%;padding:8px 12px;border-radius:18px;overflow-wrap:anywhere;white-space:pre-wrap}.lc-b small{display:block;opacity:.6;font-size:.6875rem;margin-top:2px}' +
    '.lc-them{align-self:flex-start;background:#fff;border-bottom-left-radius:6px}.lc-me{align-self:flex-end;background:#ff9f0a;color:#000;border-bottom-right-radius:6px}' +
    '.lc-note{align-self:center;text-align:center;color:#6c6c70;font-size:.8125rem;max-width:90%}' +
    '.lc-form{display:flex;flex-direction:column;gap:8px;padding:10px 12px 12px;border-top:1px solid rgba(60,60,67,.18)}' +
    '.lc-row{display:flex;gap:8px;align-items:flex-end}.lc-form textarea,.lc-form input{flex:1;min-width:0;font:inherit;font-size:16px;color:inherit;background:rgba(120,120,128,.12);border:0;border-radius:18px;padding:10px 14px;resize:none}' +
    '.lc-send{width:42px;height:42px;flex:none;border:0;border-radius:50%;background:#ff9f0a;color:#000;display:grid;place-items:center;cursor:pointer}.lc-send[disabled]{opacity:.45}' +
    '.lc-send svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round}' +
    '.lc-fine{margin:0;color:#6c6c70;font-size:.75rem}.lc-fine a{color:inherit}' +
    '@media (max-width:40rem){.lc-panel{left:8px;right:8px;width:auto;height:calc(100dvh - 76px - env(safe-area-inset-top,0px))}}' +
    '@media (prefers-color-scheme:dark){.lc-panel{background:#1c1c1e;color:#fff}.lc-list{background:#000}.lc-them{background:#2c2c2e}.lc-head small,.lc-note,.lc-fine{color:#98989f}.lc-head,.lc-form{border-color:rgba(84,84,88,.55)}}' +
    '@media (prefers-reduced-motion:no-preference){.lc-panel:not([hidden]){animation:lcin .22s ease-out}@keyframes lcin{from{opacity:0;transform:translateY(16px) scale(.98)}}}';

  const ICON_CHAT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12.2c0 4-3.6 7.3-8 7.3-1.2 0-2.3-.2-3.3-.6L4 20l1.2-3.7C4.4 15.1 4 13.7 4 12.2 4 8.2 7.6 5 12 5s8 3.2 8 7.2z"/></svg>';
  const ICON_SEND = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>';
  const el = function (tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const when = function (iso) { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('de-AT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
  const guestLog = function () { try { return JSON.parse(localStorage.getItem(LOG) || '[]'); } catch (e) { return []; } };

  function build() {
    if (panel) return;
    const style = el('style'); style.textContent = css; document.head.appendChild(style);
    root = el('button', 'lc-btn'); root.type = 'button'; root.setAttribute('aria-label', 'Chat mit dem Lumen-Team öffnen'); root.innerHTML = ICON_CHAT;
    if (document.querySelector('.dock')) document.documentElement.style.setProperty('--lc-bottom', window.matchMedia('(max-width: 40rem)').matches ? '96px' : '18px');
    root.onclick = open;
    panel = el('div', 'lc-panel'); panel.hidden = true; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Chat mit dem Lumen-Team');
    const head = el('div', 'lc-head'), av = el('span', 'lc-av', 'L'), t = el('div'), x = el('button', 'lc-x', '×');
    t.appendChild(el('strong', null, 'Lumen-Team')); t.appendChild(el('small', null, 'Meist Antwort am selben Tag'));
    x.type = 'button'; x.setAttribute('aria-label', 'Chat schließen'); x.onclick = close;
    head.appendChild(av); head.appendChild(t); head.appendChild(x);
    list = el('div', 'lc-list'); list.setAttribute('aria-live', 'polite');
    form = el('form', 'lc-form');
    mail = el('input'); mail.type = 'email'; mail.maxLength = 120; mail.autocomplete = 'email'; mail.placeholder = 'E-Mail für die Antwort (freiwillig)'; mail.setAttribute('aria-label', 'E-Mail für die Antwort');
    const row = el('div', 'lc-row'); ta = el('textarea'); ta.rows = 1; ta.maxLength = 1000; ta.placeholder = 'Deine Nachricht'; ta.setAttribute('aria-label', 'Deine Nachricht');
    ta.addEventListener('input', function () { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 120) + 'px'; });
    ta.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && window.matchMedia('(hover: hover)').matches) { e.preventDefault(); send(); } });
    const sb = el('button', 'lc-send'); sb.type = 'submit'; sb.setAttribute('aria-label', 'Senden'); sb.innerHTML = ICON_SEND;
    row.appendChild(ta); row.appendChild(sb);
    const fine = el('p', 'lc-fine'); fine.innerHTML = 'Wir speichern nur deine Nachricht und, wenn du willst, deine E-Mail-Adresse. <a href="recht.html#datenschutz">Datenschutz</a>';
    form.appendChild(mail); form.appendChild(row); form.appendChild(fine);
    form.onsubmit = function (e) { e.preventDefault(); send(); };
    panel.appendChild(head); panel.appendChild(list); panel.appendChild(form);
    document.body.appendChild(root); document.body.appendChild(panel);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !panel.hidden) close(); });
  }

  function loadSdk() {
    if (window.firebase && window.firebase.firestore) return Promise.resolve();
    return SDK.reduce(function (p, src) {
      return p.then(function () { return new Promise(function (ok, fail) { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = fail; document.head.appendChild(s); }); });
    }, Promise.resolve());
  }
  function open() {
    panel.hidden = false; root.hidden = true;
    if (st.mode === 'idle') {
      st.mode = 'loading'; draw();
      loadSdk().then(function () {
        const fb = window.firebase;
        if (!fb.apps.length) fb.initializeApp(window.LUMEN_FIREBASE);
        let first = true;
        fb.auth().onAuthStateChanged(function (u) {
          if (!first) return; first = false;
          if (u && u.emailVerified) member(u); else { st.mode = 'guest'; draw(); }
        });
      }).catch(function () { st.mode = 'guest'; draw(); });
    } else draw();
    setTimeout(function () { ta.focus(); }, 60);
  }
  function close() { panel.hidden = true; root.hidden = false; root.focus(); }

  function member(u) {
    st.mode = 'member'; st.user = u; st.ref = window.firebase.firestore().doc('chats/' + u.uid);
    st.unsub = st.ref.onSnapshot(function (s) {
      const c = s.exists ? s.data() : {}; st.msgs = c.msgs || [];
      const last = st.msgs[st.msgs.length - 1];
      if (last && last.from === 'a' && c.readUser !== last.at && !panel.hidden) st.ref.set({ readUser: last.at }, { merge: true }).catch(function () {});
      draw();
    }, function () { st.mode = 'guest'; draw(); });
    draw();
  }

  function bubble(text, mine, at, who) {
    const b = el('div', 'lc-b ' + (mine ? 'lc-me' : 'lc-them'));
    if (who) b.appendChild(el('small', null, who));
    b.appendChild(document.createTextNode(text));
    if (at) b.appendChild(el('small', null, when(at)));
    return b;
  }
  function draw() {
    list.textContent = '';
    mail.hidden = st.mode !== 'guest';
    if (st.mode === 'loading') { list.appendChild(el('p', 'lc-note', 'Einen Moment …')); return; }
    list.appendChild(bubble(st.mode === 'member' ? 'Hallo! Schreib uns, wir antworten hier im Chat und du bekommst in Lumen eine Mitteilung.'
      : 'Hallo! Was möchtest du über Lumen wissen? Gib deine E-Mail-Adresse an, dann antworten wir dir. Wenn du schon ein Lumen-Konto hast, melde dich in Lumen an: Dann antworten wir direkt hier im Chat.', false, null, 'Lumen-Team'));
    if (st.mode === 'member') st.msgs.forEach(function (m) { list.appendChild(bubble(m.text, m.from !== 'a', m.at, m.from === 'a' ? 'Lumen-Team' : null)); });
    else guestLog().forEach(function (m) {
      list.appendChild(bubble(m.text, true, m.at));
      list.appendChild(el('p', 'lc-note', m.contact ? 'Angekommen. Wir antworten an ' + m.contact + '.' : 'Angekommen. Ohne E-Mail-Adresse können wir dir leider nicht antworten.'));
    });
    list.scrollTop = list.scrollHeight;
  }

  function send() {
    const text = ta.value.trim().slice(0, 1000);
    if (!text || st.busy || st.mode === 'loading') return;
    st.busy = true;
    let job;
    if (st.mode === 'member') {
      const u = st.user, at = new Date().toISOString(), next = st.msgs.concat([{ from: 'u', text: text, at: at }]).slice(-200);
      job = st.ref.set({ msgs: next, name: String(u.displayName || '').trim().slice(0, 40), email: String(u.email || '').toLowerCase(), lastAt: at, lastFrom: 'u', notify: 'admin', pingAt: null }, { merge: true })
        .then(function () { return true; }, function () { return false; });
    } else {
      const contact = mail.value.trim();
      job = (window.LumenStats ? window.LumenStats.ask({ text: text, contact: contact, page: PAGE }) : Promise.resolve(false)).then(function (ok) {
        if (ok) { const log = guestLog().concat([{ text: text, contact: contact, at: new Date().toISOString() }]).slice(-20); try { localStorage.setItem(LOG, JSON.stringify(log)); } catch (e) { /* only for display */ } }
        return ok;
      });
    }
    job.then(function (ok) {
      st.busy = false;
      if (ok) { ta.value = ''; ta.style.height = 'auto'; draw(); }
      else { draw(); list.appendChild(el('p', 'lc-note', 'Senden hat nicht geklappt. Bitte versuch es noch einmal.')); list.scrollTop = list.scrollHeight; }
    });
  }

  window.LumenChat = { open: function () { if (!panel) build(); open(); } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
})();
