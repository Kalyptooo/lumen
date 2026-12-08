/* Lumen touch layer, shared by the learning page and the admin page.
   - A tap that lands while a list is still gliding counts at once. iOS would otherwise use it only to stop the scrolling.
   - haptics() gives the admin page the same light tick on every button as the learning page. */
(function () {
  'use strict';
  const TARGET = 'button, a.btn, [role="button"]';
  const MOVE_LIMIT = 10, TAP_MS = 500, GLIDE_MS = 350, GHOST_MS = 450;
  let lastScroll = 0, start = null, ignoreClicksUntil = 0;

  document.addEventListener('scroll', function () { lastScroll = Date.now(); }, { capture: true, passive: true });
  document.addEventListener('touchstart', function (e) {
    const el = e.touches.length === 1 && e.target.closest ? e.target.closest(TARGET) : null;
    if (!el) { start = null; return; }
    const t = e.touches[0];
    start = { el: el, x: t.clientX, y: t.clientY, at: Date.now(), gliding: Date.now() - lastScroll < GLIDE_MS };
  }, { capture: true, passive: true });
  document.addEventListener('touchmove', function (e) {
    if (!start) return;
    const t = e.touches[0];
    if (Math.hypot(t.clientX - start.x, t.clientY - start.y) > MOVE_LIMIT) start = null;
  }, { capture: true, passive: true });
  document.addEventListener('touchcancel', function () { start = null; }, { capture: true, passive: true });
  document.addEventListener('touchend', function (e) {
    const s = start;
    start = null;
    if (!s || !s.gliding || s.el.disabled || !document.contains(s.el) || Date.now() - s.at > TAP_MS) return;
    if (e.cancelable) e.preventDefault();
    ignoreClicksUntil = Date.now() + GHOST_MS;
    s.el.click();
  }, { capture: true, passive: false });
  // The browser's own late click after a handled tap must not press whatever now sits under the finger.
  document.addEventListener('click', function (e) {
    if (e.isTrusted && Date.now() < ignoreClicksUntil) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);

  /* Haptics on iPhone: iOS only vibrates when the finger itself lands on a switch. So every button carries a
     transparent label with a hidden switch over its whole area. The tap hits the label, the switch toggles (that is
     the tick), and the click still reaches the button once. Scrolling over it works as usual. */
  const enabled = function () {
    try { return localStorage.getItem('lumen-haptics') !== 'off'; } catch (e) { return true; }
  };
  const stop = function (e) { e.stopPropagation(); };
  function label() {
    const l = document.createElement('label');
    l.className = 'hx';
    l.setAttribute('aria-hidden', 'true');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('switch', '');
    input.tabIndex = -1;
    input.addEventListener('click', stop);
    l.appendChild(input);
    return l;
  }
  function equip(root) {
    (root || document).querySelectorAll('button').forEach(function (b) {
      if (!b.querySelector(':scope > label.hx')) b.appendChild(label());
    });
  }
  function setEnabled(on) { document.documentElement.classList.toggle('no-hx', !on); }
  const style = document.createElement('style');
  style.textContent = 'button:has(> .hx){position:relative}' +
    '.hx{position:absolute;inset:0;z-index:1;display:block;border-radius:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent}' +
    '.hx input{position:absolute;left:0;top:0;width:1px;height:1px;margin:0;opacity:0;pointer-events:none}' +
    'button:disabled>.hx,html.no-hx .hx{display:none}';
  document.head.appendChild(style);
  setEnabled(enabled());

  /* Admin page: switches on every button already on the page, plus a vibration on Android. */
  function haptics() {
    equip(document);
    document.addEventListener('click', function (e) {
      const t = e.target && e.target.closest ? e.target.closest('button, a, [role="button"], input[type="checkbox"], select') : null;
      if (!t || t.disabled || t.closest('.hx') && t.tagName === 'INPUT' || !enabled()) return;
      if (typeof navigator.vibrate === 'function') navigator.vibrate(10);
    }, true);
  }
  window.LumenTouch = { haptics: haptics, label: label, equip: equip, setEnabled: setEnabled };

  /* Bars you can drag, like on the iPhone: put a finger on a segmented control, a filter row, the stage row or the
     tab bar and slide. A highlight ("thumb") follows the finger, the option under it lights up, and on release the
     thumb springs into place and that option is chosen. Steppers (− 3 +) count up or down while you slide sideways.
     Rows that scroll sideways keep scrolling. */
  const SEG = '.seg, .filters, .daybar, .tabs, [data-slide]';
  const SELECTED = '[aria-pressed="true"], [aria-current="page"], [aria-current="true"], .active, .on';
  let slide = null, step = null;
  const items = function (g) { return Array.prototype.filter.call(g.children, function (c) { return c.tagName === 'BUTTON' && !c.hidden; }); };
  const css2 = document.createElement('style');
  css2.textContent = '.sl-thumb{position:absolute;z-index:0;pointer-events:none;border-radius:inherit;will-change:transform;box-shadow:0 2px 10px rgba(0,0,0,.18)}' +
    '.sl-on>button{background-color:transparent!important;transition:color .15s}.sl-on>button.sl-hover{color:var(--text,inherit)!important}' +
    '.sl-ring>button.sl-hover{outline:2px solid var(--brand,#ff9f0a);outline-offset:-2px}' +
    '.tabs,.stepper{touch-action:none}.seg,.daybar,.filters{touch-action:pan-y}';
  document.head.appendChild(css2);

  document.addEventListener('pointerdown', function (e) {
    slide = null; step = null;
    if (!e.isPrimary || !e.target.closest) return;
    const st = e.target.closest('.stepper');
    if (st) { step = { el: st, x: e.clientX, y: e.clientY, done: 0, on: false }; return; }
    const g = e.target.closest(SEG);
    if (!g || g.scrollWidth > g.clientWidth + 2) return;
    const list = items(g);
    if (list.length < 2) return;
    slide = { g: g, list: list, x: e.clientX, y: e.clientY, id: e.pointerId, on: false, hover: null,
      vertical: list[1].offsetTop > list[0].offsetTop + 4 && Math.abs(list[1].offsetLeft - list[0].offsetLeft) < 4 };
  }, true);

  function startSlide(s) {
    const g = s.g, sel = s.list.filter(function (b) { return b.matches(SELECTED); })[0];
    const sample = sel || s.list[0];
    const bg = sel ? getComputedStyle(sel).backgroundColor : '';
    const other = s.list.filter(function (b) { return b !== sel; })[0];
    const otherBg = other ? getComputedStyle(other).backgroundColor : '';
    s.on = true;
    if (getComputedStyle(g).position === 'static') { g.style.position = 'relative'; s.posSet = true; }
    // A sliding thumb where the options sit on a common track; a ring where every option is its own card.
    if (bg && bg !== 'rgba(0, 0, 0, 0)' && (otherBg === 'rgba(0, 0, 0, 0)' || otherBg === 'transparent')) {
      const t = document.createElement('i');
      t.className = 'sl-thumb';
      t.style.cssText = 'left:' + sample.offsetLeft + 'px;top:' + sample.offsetTop + 'px;width:' + sample.offsetWidth + 'px;height:' + sample.offsetHeight +
        'px;background:' + bg + ';border-radius:' + getComputedStyle(sample).borderRadius + ';transition:transform .12s ease-out';
      g.insertBefore(t, g.firstChild);
      s.thumb = t; s.base = s.vertical ? sample.offsetTop : sample.offsetLeft; s.size = s.vertical ? sample.offsetHeight : sample.offsetWidth;
      g.classList.add('sl-on');
    } else g.classList.add('sl-ring');
    try { g.setPointerCapture(s.id); } catch (err) { /* not needed everywhere */ }
  }
  function nearest(s, pos) {
    let best = s.list[0], dist = Infinity;
    s.list.forEach(function (b) {
      if (b.disabled) return;
      const c = s.vertical ? b.offsetTop + b.offsetHeight / 2 : b.offsetLeft + b.offsetWidth / 2, d = Math.abs(c - pos);
      if (d < dist) { dist = d; best = b; }
    });
    return best;
  }
  document.addEventListener('pointermove', function (e) {
    if (step && e.isPrimary) {
      const dx = e.clientX - step.x, dy = e.clientY - step.y;
      if (!step.on) { if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { step = null; return; } if (Math.abs(dx) < 10) return; step.on = true; }
      const want = Math.trunc(dx / 26);
      while (step.done !== want) {
        const up = want > step.done, btns = step.el.querySelectorAll('button'), b = btns[up ? btns.length - 1 : 0];
        step.done += up ? 1 : -1;
        if (b && !b.disabled) b.click();
        step.el = document.contains(step.el) ? step.el : (document.elementFromPoint(step.x, step.y) || document.body).closest('.stepper') || step.el;
      }
      return;
    }
    const s = slide;
    if (!s || !e.isPrimary || e.pointerId !== s.id) return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y, main = s.vertical ? dy : dx, cross = s.vertical ? dx : dy;
    if (!s.on) {
      if (Math.abs(cross) > 12 && Math.abs(cross) > Math.abs(main)) { slide = null; return; }
      if (Math.abs(main) < 6) return;
      startSlide(s);
    }
    const r = s.g.getBoundingClientRect(), pos = s.vertical ? e.clientY - r.top + s.g.scrollTop : e.clientX - r.left;
    const b = nearest(s, pos);
    if (s.thumb) {
      const first = s.list[0], last = s.list[s.list.length - 1];
      const lo = s.vertical ? first.offsetTop : first.offsetLeft, hi = s.vertical ? last.offsetTop + last.offsetHeight - s.size : last.offsetLeft + last.offsetWidth - s.size;
      const at = Math.max(lo - 6, Math.min(hi + 6, pos - s.size / 2));
      s.thumb.style.transform = (s.vertical ? 'translate3d(0,' : 'translate3d(') + (at - s.base) + 'px' + (s.vertical ? ',0)' : ',0,0)') + ' scale(1.04)';
    }
    if (b !== s.hover) {
      if (s.hover) s.hover.classList.remove('sl-hover');
      b.classList.add('sl-hover');
      s.hover = b;
    }
  }, true);
  document.addEventListener('pointerup', function () {
    const s = slide;
    slide = null;
    if (step && step.on) ignoreClicksUntil = Date.now() + GHOST_MS;
    step = null;
    if (!s || !s.on) return;
    ignoreClicksUntil = Date.now() + GHOST_MS;
    const b = s.hover, g = s.g;
    const finish = function () {
      if (s.thumb && s.thumb.parentNode) s.thumb.parentNode.removeChild(s.thumb);
      g.classList.remove('sl-on', 'sl-ring');
      if (b) b.classList.remove('sl-hover');
      if (s.posSet) g.style.position = '';
    };
    if (s.thumb && b) {
      // Spring into the chosen slot, then hand over to the real selection.
      s.thumb.style.transition = 'transform .34s cubic-bezier(.3, 1.3, .5, 1)';
      s.thumb.style.transform = (s.vertical ? 'translate3d(0,' : 'translate3d(') + ((s.vertical ? b.offsetTop : b.offsetLeft) - s.base) + 'px' + (s.vertical ? ',0)' : ',0,0)');
      setTimeout(function () { finish(); if (!b.matches(SELECTED)) b.click(); }, 200);
    } else { finish(); if (b && !b.disabled && !b.matches(SELECTED)) b.click(); }
  }, true);
  document.addEventListener('pointercancel', function () {
    const s = slide; slide = null; step = null;
    if (s && s.on) { if (s.thumb && s.thumb.parentNode) s.thumb.parentNode.removeChild(s.thumb); s.g.classList.remove('sl-on', 'sl-ring'); if (s.hover) s.hover.classList.remove('sl-hover'); }
  }, true);
})();
