// 手機觸控操控：浮動搖桿、可自訂位置與大小的按鍵、多組方案保存
const KEY = 'stellar-drift-controls';
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function initControls({ touch, controls, holds, onEditChange, onLayout, version = 1 }) {
  // controls: { id: { el, label, def: { x, y, s } } }，x/y 為畫面比例，s 為相對短邊的大小
  const stick = document.querySelector('#stick'), knob = document.querySelector('#knob'), zone = document.querySelector('#stickZone');
  const all = { stick: { el: stick, label: '搖桿', def: { x: 0.15, y: 0.7, s: 0.42 } }, ...controls };
  const defaults = () => Object.fromEntries(Object.entries(all).map(([k, c]) => [k, { ...c.def }]));

  let cfg;
  try { cfg = JSON.parse(localStorage.getItem(KEY)); } catch {}
  if (!cfg || !cfg.presets) cfg = { active: 0, floating: true, opacity: 0.9, presets: [defaults(), defaults(), defaults()] };
  // 按鍵配置大改時重設方案（舊位置會跟新控制項重疊）
  if ((cfg.v || 1) < version) { cfg.presets = [defaults(), defaults(), defaults()]; cfg.v = version; cfg.reset = true; }
  for (const p of cfg.presets) for (const k in all) p[k] ||= { ...all[k].def };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch {} };
  const layout = () => cfg.presets[cfg.active];

  let editing = false, sel = 'fire';
  const short = () => Math.min(innerWidth, innerHeight);

  function place() {
    const L = layout(), m = short();
    document.querySelector('#touch').style.setProperty('--ctl-op', cfg.opacity);
    for (const [k, c] of Object.entries(all)) {
      const p = L[k], s = Math.round(p.s * m);
      if (k === 'stick' && stickActive) continue;
      const w = Math.round(s * (c.aspect || 1));
      c.el.style.width = w + 'px'; c.el.style.height = s + 'px';
      c.el.style.left = `calc(${p.x * 100}% - ${w / 2}px)`;
      c.el.style.top = `calc(${p.y * 100}% - ${s / 2}px)`;
      if (k !== 'stick' && c.el.tagName === 'BUTTON') c.el.style.fontSize = Math.max(11, Math.round(s * 0.2)) + 'px';
      c.el.classList.toggle('sel', editing && k === sel);
    }
    onLayout?.();
    const ks = Math.round(L.stick.s * m * 0.42);
    knob.style.width = knob.style.height = ks + 'px'; knob.style.margin = -ks / 2 + 'px';
    stick.classList.toggle('floating', cfg.floating);
  }
  addEventListener('resize', place);

  // ── 浮動搖桿 ──
  let pid = null, stickActive = false, cx = 0, cy = 0;
  const moveKnob = (e) => {
    const r = (layout().stick.s * short()) / 2;
    let dx = e.clientX - cx, dy = e.clientY - cy;
    const m = Math.hypot(dx, dy);
    if (m > r) { dx *= r / m; dy *= r / m; }
    knob.style.transform = `translate(${dx}px,${dy}px)`;
    touch.jx = dx / r; touch.jy = dy / r;
  };
  zone.addEventListener('pointerdown', (e) => {
    if (editing || pid !== null) return;
    const L = layout(), s = L.stick.s * short();
    const rx = L.stick.x * innerWidth, ry = L.stick.y * innerHeight;
    if (cfg.floating) { cx = e.clientX; cy = e.clientY; }
    else { if (Math.hypot(e.clientX - rx, e.clientY - ry) > s * 0.65) return; cx = rx; cy = ry; }
    pid = e.pointerId; zone.setPointerCapture(pid);
    stickActive = true;
    stick.style.left = cx - s / 2 + 'px'; stick.style.top = cy - s / 2 + 'px';
    stick.classList.add('active');
    moveKnob(e);
  });
  zone.addEventListener('pointermove', (e) => { if (e.pointerId === pid) moveKnob(e); });
  const end = (e) => {
    if (e.pointerId !== pid) return;
    pid = null; stickActive = false; touch.jx = touch.jy = 0; knob.style.transform = '';
    stick.classList.remove('active'); place();
  };
  zone.addEventListener('pointerup', end); zone.addEventListener('pointercancel', end);

  // ── 長按按鈕 ──
  for (const [k, key] of Object.entries(holds)) {
    const el = all[k].el;
    el.addEventListener('pointerdown', (e) => { if (editing) return; e.preventDefault(); touch[key] = true; el.classList.add('on'); });
    const off = () => { touch[key] = false; el.classList.remove('on'); };
    el.addEventListener('pointerup', off); el.addEventListener('pointercancel', off); el.addEventListener('pointerleave', off);
  }

  // ── 編輯模式 ──
  const ed = document.querySelector('#ctlEditor');
  const size = ed.querySelector('#ctlSize'), op = ed.querySelector('#ctlOp'), fl = ed.querySelector('#ctlFloat');
  const selName = ed.querySelector('#ctlSel');
  function renderEditor() {
    ed.querySelectorAll('[data-preset]').forEach((b) => b.classList.toggle('on', +b.dataset.preset === cfg.active));
    size.value = Math.round(layout()[sel].s * 100);
    op.value = Math.round(cfg.opacity * 100);
    fl.checked = cfg.floating;
    selName.textContent = all[sel].label;
  }
  function open() {
    editing = true; document.body.classList.add('editing'); ed.hidden = false;
    touch.fire = touch.boost = false; touch.jx = touch.jy = 0;
    renderEditor(); place(); onEditChange?.(true);
  }
  function close() {
    editing = false; document.body.classList.remove('editing'); ed.hidden = true;
    save(); place(); onEditChange?.(false);
  }
  ed.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.preset) { cfg.active = +b.dataset.preset; }
    else if (b.dataset.reset !== undefined) { cfg.presets[cfg.active] = defaults(); }
    else if (b.dataset.done !== undefined) { close(); return; }
    save(); renderEditor(); place();
  });
  size.addEventListener('input', () => { layout()[sel].s = +size.value / 100; place(); });
  op.addEventListener('input', () => { cfg.opacity = +op.value / 100; place(); });
  fl.addEventListener('change', () => { cfg.floating = fl.checked; place(); });

  // 拖曳調整位置
  for (const [k, c] of Object.entries(all)) {
    let drag = null;
    c.el.addEventListener('pointerdown', (e) => {
      if (!editing) return;
      e.preventDefault(); e.stopPropagation();
      sel = k; renderEditor(); place();
      const L = layout()[k];
      drag = { id: e.pointerId, ox: e.clientX - L.x * innerWidth, oy: e.clientY - L.y * innerHeight };
      c.el.setPointerCapture(e.pointerId);
    });
    c.el.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const L = layout()[k];
      L.x = clamp((e.clientX - drag.ox) / innerWidth, 0.03, 0.97);
      L.y = clamp((e.clientY - drag.oy) / innerHeight, 0.05, 0.97);
      place();
    });
    const stop = () => { if (drag) { drag = null; save(); } };
    c.el.addEventListener('pointerup', stop); c.el.addEventListener('pointercancel', stop);
  }

  place();
  const wasReset = !!cfg.reset;
  if (wasReset) { delete cfg.reset; save(); }
  return { open, close, get editing() { return editing; }, wasReset };
}
