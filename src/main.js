// 星海漂流者 3D — 主程式（全 3D 自由飛行）
import * as THREE from 'three';
import { TAU, clamp, lerp, mulberry32, range, fmt } from './util.js';
import { GOODS, GOOD_KEYS, STATION_TYPES, UPGRADES, MAX_LV, upCost, shipStats, PLANET_TYPES } from './data.js';
import { SECTOR, getSector, nearbySectors, sectorOf, danger } from './world.js';
import { starTile } from './art.js';
import { createRenderer3D } from './render3d.js';
import { Sfx } from './audio.js';
import { initControls } from './controls.js';

const V3 = THREE.Vector3, Q = THREE.Quaternion;
const $ = (s) => document.querySelector(s);
const glCv = $('#gl'), cv = $('#cv'), g = cv.getContext('2d');
const radar = $('#radar'), rg = radar.getContext('2d');
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
if (isTouch) { document.body.classList.add('touch'); radar.classList.add('ctl'); }

const GL = createRenderer3D(glCv, { lowPower: isTouch });
if (!GL) { $('#loading').textContent = '這台裝置或瀏覽器不支援 WebGL，無法執行 3D 版。'; throw new Error('no webgl'); }

let W = 0, H = 0, DPR = 1;
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, isTouch ? 1.5 : 2);
  W = innerWidth; H = innerHeight;
  cv.width = W * DPR; cv.height = H * DPR;
  const rs = radar.clientWidth || 190;
  radar.width = rs * DPR; radar.height = rs * DPR;
  GL.resize(W, H, DPR);
}
addEventListener('resize', resize); resize();

let mapStarImg = null;
const MAPSTARS = () => (mapStarImg ||= starTile(5, 1024, 380, 1.5, false));

// ── 存檔 ──────────────────────────────────────
const SAVE_KEY = 'stellar-drift-save-v1';
const store = {
  load() { try { return JSON.parse(localStorage.getItem(SAVE_KEY)); } catch { return null; } },
  save(s) { try { localStorage.setItem(SAVE_KEY, JSON.stringify(s)); } catch {} },
};
function migrate(s) {
  if (!s) return null;
  if (s.v === 1) { s.v = 2; Object.assign(s.ship, { h: 0, vh: 0, q: [0, 0, 0, 1] }); delete s.ship.a; }
  return s.v === 2 ? s : null;
}

let S = null, stats = null;
function newState() {
  const seed = (Math.random() * 1e9) | 0;
  const home = getSector(0, 0, seed).stations[0];
  const up = { engine: 1, tank: 1, o2: 1, hull: 1, cargo: 1, laser: 1 };
  const st = shipStats(up);
  const s = {
    v: 2, seed, credits: 400, time: 0,
    ship: { x: 0, y: 0, h: 0, vx: 0, vy: 0, vh: 0, q: [0, 0, 0, 1], hull: st.maxHull, fuel: st.maxFuel, o2: st.maxO2 },
    up, cargo: {}, mined: {}, salvaged: {}, killed: {}, disc: {}, visited: { '0,0': 1 }, market: {}, home: home.id,
    stat: { earned: 0, dist: 0 },
  };
  placeNear(s.ship, home);
  return s;
}
// 把船放在太空站外側，機頭朝外
function placeNear(sh, st) {
  sh.x = st.x + 210; sh.y = st.y; sh.h = (st.h || 0) + 20; sh.vx = sh.vy = sh.vh = 0;
  const q = new Q().setFromAxisAngle(new V3(0, 1, 0), -Math.PI / 2); // 機頭朝 +X
  sh.q = q.toArray();
}
function undock(st) { placeNear(S.ship, st); }

// ── 執行期狀態 ────────────────────────────────
const R = {
  mode: 'title', zoom: 1, t: 0,
  parts: [], bullets: [], pickups: [], drones: new Map(),
  docked: null, nearSt: null, nearWreck: null, scan: null, laser: null, target: null, flame: 0, boosting: false,
  lastSector: '', warnT: {}, radarRange: 3200, saveT: 0, hit: 0, shake: 0,
};
const keys = new Set();
const touch = { jx: 0, jy: 0, fire: false, boost: false, brake: false, throttle: 0, lookYaw: 0, lookPitch: 0, looking: false };
const mouse = { x: 0, y: 0, on: false, down: false };

// ── 向量工具 ──────────────────────────────────
const P = (o, out = new V3()) => out.set(o.x, o.h || 0, o.y);
const shipPos = () => new V3(S.ship.x, S.ship.h, S.ship.y);
const shipQ = () => new Q().fromArray(S.ship.q);
const fwd = () => new V3(0, 0, -1).applyQuaternion(shipQ());
const dist3 = (a, b) => Math.hypot(a.x - b.x, (a.h || 0) - (b.h || 0), a.y - b.y);
function shipYaw() { const f = fwd(); return Math.atan2(f.z, f.x); }

// ── 工具 ──────────────────────────────────────
const cargoUsed = () => GOOD_KEYS.reduce((s, k) => s + (S.cargo[k] || 0), 0);
const cargoFree = () => stats.cargo - cargoUsed();
function addCargo(k, n) {
  const add = Math.min(n, cargoFree());
  if (add > 0) S.cargo[k] = (S.cargo[k] || 0) + add;
  return add;
}
function toast(text, color) {
  const el = document.createElement('div');
  el.className = 'toast'; el.textContent = text;
  if (color) el.style.boxShadow = `inset 0 0 0 1px ${color}`;
  const box = $('#toasts'); box.appendChild(el);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 450); }, 3200);
}
function warnOnce(key, text, every = 8, color = '#ff4a5e') {
  if ((R.warnT[key] || -99) + every < R.t) { R.warnT[key] = R.t; toast(text, color); Sfx.warn(); }
}
function burst(x, y, h, n, col, spd = 180, life = 0.8, size = 3) {
  for (let i = 0; i < n; i++) {
    const v = new V3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(Math.random() * spd);
    R.parts.push({ x, y, h, vx: v.x, vy: v.z, vh: v.y, life: life * (0.5 + Math.random() * 0.7), max: life, col, size: size * (0.5 + Math.random()) });
  }
}
function stationById(id) {
  const m = /^st(-?\d+)_(-?\d+)$/.exec(id);
  if (!m) return null;
  return getSector(+m[1], +m[2], S.seed).stations[0] || null;
}

// ── 市場 ──────────────────────────────────────
function pressure(st, k) {
  const m = S.market[st.id]?.[k];
  if (!m) return 0;
  return Math.max(0, m.p - (S.time - m.t) * 0.0004);
}
const priceNoise = (st, k) => 0.92 + ((Math.abs(Math.round(st.x * 7 + st.y * 13) + k.length * 101) % 100) / 100) * 0.16;
function sellPrice(st, k) {
  const f = STATION_TYPES[st.type].f[k] ?? 1;
  return Math.max(1, Math.round(GOODS[k].base * f * priceNoise(st, k) * 0.94 * (1 - pressure(st, k))));
}
function buyPrice(st, k) {
  const f = STATION_TYPES[st.type].f[k] ?? 1;
  if (k === 'relic' || f > 1.15) return null;
  return Math.round(GOODS[k].base * f * priceNoise(st, k) * 1.08);
}
function sell(st, k, n) {
  n = Math.min(n, S.cargo[k] || 0);
  let total = 0;
  for (let i = 0; i < n; i++) {
    total += sellPrice(st, k);
    const m = (S.market[st.id] ||= {});
    m[k] = { p: Math.min(0.45, pressure(st, k) + 0.012), t: S.time };
  }
  if (!n) return;
  S.cargo[k] -= n; S.credits += total; S.stat.earned += total;
  Sfx.coin();
  toast(`售出 ${GOODS[k].name} ×${n}，獲得 ₡${fmt(total)}`, '#ffd36e');
}
function buy(st, k, n) {
  const p = buyPrice(st, k);
  if (p == null) return;
  n = Math.min(n, cargoFree(), Math.floor(S.credits / p));
  if (n <= 0) { toast(cargoFree() <= 0 ? '貨艙已滿' : '信用點不足', '#ff4a5e'); return; }
  S.credits -= n * p; addCargo(k, n); Sfx.coin();
}

// ── 遊戲開始 ──────────────────────────────────
function start(fresh) {
  if (S && S._demo) { S = null; fresh = true; }
  if (fresh || !S) S = newState();
  stats = shipStats(S.up);
  R.drones.clear(); R.pickups = []; R.bullets = []; R.parts = [];
  R.mode = 'play';
  document.body.classList.add('playing');
  $('#title').hidden = true;
  Sfx.init();
  store.save(S);
  const sec = getSector(...sectorOf(S.ship.x, S.ship.y), S.seed);
  R.lastSector = sec.key;
  toast(fresh ? '歡迎來到曙光貿易港。飛去小行星帶採礦，再回來賣掉吧。' : `歡迎回來，指揮官。目前位於 ${sec.name}`, '#5ce1c6');
  if (!isTouch) setTimeout(() => toast('移動滑鼠控制機頭方向，W 推進、空白鍵或左鍵採礦', '#5ce1c6'), 1500);
  else setTimeout(() => toast('左搖桿轉向，點「推進」開關巡航，按住「採礦」發射雷射', '#5ce1c6'), 1500);
}

// ── 輸入 ──────────────────────────────────────
addEventListener('keydown', (e) => {
  keys.add(e.code);
  if (e.repeat) return;
  if (R.mode === 'title' || R.mode === 'dead') return;
  if (e.code === 'Escape') { closeAll(); return; }
  if (R.mode === 'play') {
    if (e.code === 'KeyF' && e.shiftKey) return;
    if (e.code === 'KeyE' || e.code === 'Enter') act();
    if (e.code === 'KeyM') openMap();
    if (e.code === 'KeyC' || e.code === 'Tab') { e.preventDefault(); openCargo(); }
    if (e.code === 'KeyR') useItem('ice');
    if (e.code === 'KeyF') useItem('fuelcell');
    if (e.code === 'KeyV') { mouse.off = !mouse.off; toast(mouse.off ? '滑鼠轉向：關閉（用方向鍵操控）' : '滑鼠轉向：開啟'); }
    if (e.code === 'KeyH') useItem('medical');
  } else if (R.mode === 'map' && e.code === 'KeyM') closeAll();
  else if (R.mode === 'cargo' && (e.code === 'KeyC' || e.code === 'Tab')) { e.preventDefault(); closeAll(); }
  if (e.code === 'Space') e.preventDefault();
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => { keys.clear(); mouse.on = false; mouse.down = false; });

if (!isTouch) {
  addEventListener('mousemove', (e) => {
    const r = Math.min(W, H) * 0.42;
    mouse.x = clamp((e.clientX - W / 2) / r, -1.2, 1.2); mouse.y = clamp((e.clientY - H / 2) / r, -1.2, 1.2);
    mouse.on = true;
  });
  document.addEventListener('mouseleave', () => (mouse.on = false));
  cv.addEventListener('mousedown', (e) => { if (e.button === 0) mouse.down = true; });
  addEventListener('mouseup', () => (mouse.down = false));
}

// 觸控操控（浮動搖桿與自訂按鍵）
const CTL = initControls({
  touch,
  controls: {
    fire: { el: $('#bFire'), label: '採礦', def: { x: 0.76, y: 0.8, s: 0.28 } },
    act: { el: $('#bAct'), label: '停靠', def: { x: 0.76, y: 0.5, s: 0.22 } },
    brake: { el: $('#bBrake'), label: '煞車', def: { x: 0.6, y: 0.84, s: 0.2 } },
    throttle: { el: $('#throttle'), label: '推力拉桿', aspect: 0.42, def: { x: 0.93, y: 0.73, s: 0.5 } },
    ...(isTouch ? { radar: { el: radar, label: '雷達', def: { x: 0.9, y: 0.31, s: 0.34 } } } : {}),
  },
  onLayout() { const rs = radar.clientWidth; if (rs && radar.width !== Math.round(rs * DPR)) { radar.width = radar.height = Math.round(rs * DPR); } },
  holds: { fire: 'fire', brake: 'brake' },
  version: 2,
  onEditChange(on) {
    if (on) { R.prevMode = R.mode; R.mode = 'edit'; Sfx.engine(0); Sfx.laser(false); $('#bAct').textContent = '停靠'; }
    else R.mode = R.prevMode === 'title' ? 'title' : 'play';
  },
});
$('#bAct').addEventListener('click', () => { if (!CTL.editing) act(); });
$('#ctlBtn').addEventListener('click', () => CTL.open());

// 推力拉桿：放開後停在原位，中間有段落感
const thr = $('#throttle');
function setThrottle(v) {
  v = clamp(v, 0, 1);
  if (Math.abs(v - 0.5) < 0.05) v = 0.5;
  if (v < 0.04) v = 0;
  touch.throttle = v;
  thr.querySelector('.hdl').style.top = 6 + (1 - v) * 88 + '%';
  thr.querySelector('.trk i').style.height = v * 100 + '%';
}
setThrottle(0);
{
  let id = null;
  const at = (e) => { const r = thr.getBoundingClientRect(); setThrottle(1 - (e.clientY - r.top - r.height * 0.06) / (r.height * 0.88)); };
  thr.addEventListener('pointerdown', (e) => { if (CTL.editing) return; e.preventDefault(); id = e.pointerId; thr.setPointerCapture(id); at(e); });
  thr.addEventListener('pointermove', (e) => { if (e.pointerId === id) at(e); });
  const up = (e) => { if (e.pointerId === id) id = null; };
  thr.addEventListener('pointerup', up); thr.addEventListener('pointercancel', up);
}
// 右半邊滑動：環顧四周，放開後鏡頭慢慢回到船後
{
  const z = $('#lookZone'); let id = null, lx = 0, ly = 0;
  z.addEventListener('pointerdown', (e) => { if (CTL.editing || id !== null) return; id = e.pointerId; z.setPointerCapture(id); lx = e.clientX; ly = e.clientY; touch.looking = true; });
  z.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    const k = 3.2 / Math.min(innerWidth, innerHeight);
    touch.lookYaw -= (e.clientX - lx) * k; touch.lookPitch = clamp(touch.lookPitch - (e.clientY - ly) * k, -1.3, 1.3);
    if (touch.lookYaw > Math.PI) touch.lookYaw -= TAU; if (touch.lookYaw < -Math.PI) touch.lookYaw += TAU;
    lx = e.clientX; ly = e.clientY;
  });
  const up = (e) => { if (e.pointerId === id) { id = null; touch.looking = false; } };
  z.addEventListener('pointerup', up); z.addEventListener('pointercancel', up);
}

// ── 互動 ──────────────────────────────────────
function act() {
  if (R.mode !== 'play') return;
  if (R.nearSt && R.nearSt.ok) return dock(R.nearSt.st);
  if (R.nearWreck) return salvage(R.nearWreck);
}
function useItem(k) {
  if (!(S.cargo[k] > 0)) { toast(`貨艙中沒有${GOODS[k].name}`); return; }
  if (k === 'medical') {
    if (S.ship.hull >= stats.maxHull - 1) return toast('船體完好，不需要修補');
    S.cargo.medical--; S.ship.hull = Math.min(stats.maxHull, S.ship.hull + 25); toast('使用醫療包修補船體：船體 +25', '#ff8f8f');
  } else if (k === 'ice') {
    if (S.ship.o2 >= stats.maxO2 - 1) return toast('氧氣已滿');
    S.cargo.ice--; S.ship.o2 = Math.min(stats.maxO2, S.ship.o2 + 15); toast('電解 1 冰晶：氧氣 +15', '#5ce1c6');
  } else {
    if (S.ship.fuel >= stats.maxFuel - 1) return toast('燃料已滿');
    S.cargo.fuelcell--; S.ship.fuel = Math.min(stats.maxFuel, S.ship.fuel + 30); toast('使用燃料電池：燃料 +30', '#ffb057');
  }
  Sfx.blip(); if (R.mode === 'cargo') renderCargo();
}
function salvage(w) {
  S.salvaged[w.id] = 1;
  const rng = mulberry32(w.seed);
  const pool = ['parts', 'medical', 'fuelcell', 'food', 'crystal'];
  const got = [];
  for (let i = 0; i < 3; i++) {
    const k = pool[Math.floor(rng() * pool.length)], n = 1 + Math.floor(rng() * 4);
    const a = addCargo(k, n); if (a) got.push(`${GOODS[k].name}×${a}`);
  }
  if (w.relic) { const a = addCargo('relic', 1); if (a) got.push('古代遺物×1'); }
  const cr = 40 + Math.floor(rng() * 120); S.credits += cr;
  burst(w.x, w.y, w.h, 30, '#ffd36e', 120, 1);
  Sfx.coin();
  toast(`打撈完成：${got.join('、') || '貨艙已滿，只取回'} ₡${cr}`, '#ffd36e');
}

// ── 主迴圈 ────────────────────────────────────
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  R.t += dt;
  if (R.mode === 'play') update(dt);
  const sh = S.ship;
  const secs = nearbySectors(R.mode === 'title' && S._demo ? 2000 : sh.x, R.mode === 'title' && S._demo ? 2000 : sh.y, S.seed, 1);
  GL.frame({ S, R, secs, dt, t: R.t });
  drawOverlay(secs);
  if (R.mode === 'map') drawMap();
  requestAnimationFrame(frame);
}

const _q = new Q(), _v = new V3();
function rotLocal(q, axis, ang) { _q.setFromAxisAngle(axis, ang); q.multiply(_q); }
const AX = new V3(1, 0, 0), AY = new V3(0, 1, 0), AZ = new V3(0, 0, 1);

function update(dt) {
  S.time += dt;
  const sh = S.ship;
  const secs = nearbySectors(sh.x, sh.y, S.seed, 1);
  const q = shipQ();

  // ── 操控 ──
  let pitch = 0, yaw = 0, roll = 0, thrust = 0;
  const turn = stats.turn * 0.42;
  if (keys.has('KeyA')) yaw += 1;
  if (keys.has('KeyD')) yaw -= 1;
  if (keys.has('ArrowLeft')) yaw += 1;
  if (keys.has('ArrowRight')) yaw -= 1;
  if (keys.has('ArrowUp')) pitch -= 1;
  if (keys.has('ArrowDown')) pitch += 1;
  if (keys.has('KeyQ')) roll += 1;
  if (keys.has('KeyZ')) roll -= 1;
  if (keys.has('KeyW')) thrust = 1;
  const brake = keys.has('KeyS') || keys.has('KeyX') || touch.brake;
  if (touch.brake && touch.throttle) setThrottle(0);
  if (!isTouch && mouse.on && !mouse.off) {
    const m = Math.hypot(mouse.x, mouse.y), dz = 0.07;
    if (m > dz) { const k = (m - dz) / (1 - dz) / m; yaw -= mouse.x * k; pitch -= mouse.y * k; }
  }
  if (!touch.looking) { const d = Math.exp(-dt * 2.2); touch.lookYaw *= d; touch.lookPitch *= d; }
  R.lookYaw = touch.lookYaw; R.lookPitch = touch.lookPitch;
  const jm = Math.hypot(touch.jx, touch.jy);
  if (jm > 0.12) { yaw -= touch.jx * 1.1; pitch -= touch.jy * 1.1; }
  yaw = clamp(yaw, -1.2, 1.2); pitch = clamp(pitch, -1.2, 1.2);
  _q.setFromAxisAngle(AY, yaw * turn * dt); q.premultiply(_q); // 以世界上方為軸偏航，較直覺
  rotLocal(q, AX, pitch * turn * dt);
  // 轉彎時自然側傾，否則自動回正
  const right = new V3(1, 0, 0).applyQuaternion(q);
  const fwdV = new V3(0, 0, -1).applyQuaternion(q);
  if (roll) rotLocal(q, AZ, roll * 2.2 * dt);
  else {
    const want = clamp(yaw * 0.45, -0.6, 0.6);
    const cur = Math.asin(clamp(right.y, -1, 1));
    const vertical = Math.abs(fwdV.y) > 0.92;
    if (!vertical) rotLocal(q, AZ, clamp((want - cur) * 2.5, -1.5, 1.5) * dt);
  }
  q.normalize(); sh.q = q.toArray();

  // 推力拉桿 → 目標速度：0＝懸停、0.5＝一般最高速、1＝加速極速
  let hold = false, leverBoost = false;
  if (isTouch && !thrust) {
    const tv = touch.throttle, ms = stats.maxSpeed;
    const target = tv <= 0.5 ? ms * tv / 0.5 : ms * (1 + 0.6 * (tv - 0.5) / 0.5);
    leverBoost = tv > 0.55;
    const cur = Math.hypot(sh.vx, sh.vy, sh.vh);
    if (cur < target - 8) thrust = 1;
    else if (cur > target + 20) hold = true;
  }
  if (brake) thrust = 0;
  R.braking = brake;
  R.hold = hold;
  R.boosting = (keys.has('ShiftLeft') || keys.has('ShiftRight') || touch.boost || leverBoost) && thrust > 0 && sh.fuel > 0;
  if (sh.fuel <= 0) { thrust = 0; warnOnce('nofuel', '燃料耗盡！使用燃料電池（F）或等待漂流…', 10); }
  const f = new V3(0, 0, -1).applyQuaternion(q);
  const v = new V3(sh.vx, sh.vh, sh.vy);
  const acc = stats.thrust * thrust * (R.boosting ? 1.8 : 1);
  v.addScaledVector(f, acc * dt);
  // 飛行輔助：速度方向逐漸對齊機頭
  const sp0 = v.length();
  if (sp0 > 1) v.lerp(f.clone().multiplyScalar(sp0 * Math.sign(v.dot(f) || 1)), 1 - Math.exp(-dt * 1.6));
  if (brake) {
    // 煞車：強力減速，低速時直接停住
    v.multiplyScalar(Math.max(0, 1 - 3.5 * dt));
    if (v.length() < 25) v.set(0, 0, 0);
    sh.fuel = Math.max(0, sh.fuel - 0.4 * dt);
  }
  if (R.hold && !brake) { v.multiplyScalar(Math.max(0, 1 - (touch.throttle === 0 ? 2.2 : 1.4) * dt)); if (touch.throttle === 0 && v.length() < 20) v.set(0, 0, 0); }
  v.multiplyScalar(1 - (thrust ? 0.15 : 0.45) * dt);
  const maxS = stats.maxSpeed * (R.boosting ? 1.6 : 1);
  if (v.length() > maxS) v.multiplyScalar(lerp(1, maxS / v.length(), Math.min(1, dt * 3)));
  sh.fuel = Math.max(0, sh.fuel - thrust * (R.boosting ? 3.6 : 0.9) * dt);
  sh.vx = v.x; sh.vy = v.z; sh.vh = v.y;
  sh.x += sh.vx * dt; sh.y += sh.vy * dt; sh.h += sh.vh * dt;
  const sp = v.length();
  S.stat.dist += sp * dt;
  // 星系盤面邊界
  if (Math.abs(sh.h) > 2600) { sh.vh -= Math.sign(sh.h) * 400 * dt; warnOnce('edge', '已到星系盤面邊緣，導航系統正在把你拉回', 6, '#ffb057'); }
  R.flame = lerp(R.flame, thrust, Math.min(1, dt * 10));
  Sfx.engine(R.flame, R.boosting);
  if (thrust > 0.1) {
    const b = new V3(0, 0, 26).applyQuaternion(q);
    for (const s of [-1, 1]) {
      const o = new V3(7 * s, 0, 0).applyQuaternion(q);
      R.parts.push({ x: sh.x + b.x + o.x, y: sh.y + b.z + o.z, h: sh.h + b.y + o.y, vx: sh.vx * 0.5 - f.x * 140, vy: sh.vy * 0.5 - f.z * 140, vh: sh.vh * 0.5 - f.y * 140, life: 0.45, max: 0.45, col: R.boosting ? '#ff9a5a' : '#5ce1c6', size: 2.2 });
    }
  }

  // ── 生存 ──
  sh.o2 -= stats.o2Drain * dt;
  if (sh.o2 < stats.maxO2 * 0.25) warnOnce('o2', '氧氣偏低！回到太空站補給，或電解冰晶（R）', 12);
  if (sh.fuel < stats.maxFuel * 0.2 && sh.fuel > 0) warnOnce('fuel', '燃料偏低', 15, '#ffb057');
  if (sh.hull < stats.maxHull * 0.3) warnOnce('hull', '船體嚴重受損！', 12);

  // ── 碰撞 ──
  const collide = (o, rr, dmgK, minV, sfxCol) => {
    const dx = sh.x - o.x, dy = sh.y - o.y, dh = sh.h - (o.h || 0), d = Math.hypot(dx, dy, dh);
    if (d >= rr || d === 0) return;
    const nx = dx / d, ny = dy / d, nh = dh / d, vn = sh.vx * nx + sh.vy * ny + sh.vh * nh;
    sh.x = o.x + nx * rr; sh.y = o.y + ny * rr; sh.h = (o.h || 0) + nh * rr;
    if (vn < 0) {
      sh.vx -= 1.6 * vn * nx; sh.vy -= 1.6 * vn * ny; sh.vh -= 1.6 * vn * nh;
      if (-vn > minV) { damage((-vn - minV) * dmgK); if (sfxCol) burst(sh.x - nx * 14, sh.y - ny * 14, sh.h - nh * 14, 12, sfxCol, 120, 0.6); Sfx.hit(); }
    }
  };
  for (const sec of secs) {
    for (const a of sec.asteroids) {
      if (S.mined[a.id]) continue;
      a.rot += a.spin * dt;
      collide(a, a.r * 0.85 + 12, 0.12, 90, '#c9a68a');
    }
    for (const p of sec.planets) collide(p, p.r + 14, 0.1, 120);
    for (const st of sec.stations) collide(st, 46, 0.08, 120);
    if (sec.star) {
      const st = sec.star, d = dist3(sh, st);
      if (d < st.r * 2.6) {
        const k = 1 - d / (st.r * 2.6);
        damage(k * k * 30 * dt, true);
        warnOnce('heat', '過熱警告：離恆星太近了！', 6, '#ffb057');
      }
      collide(st, st.r + 10, 1, 0);
    }
  }

  // ── 採礦雷射（機頭前方錐形自動瞄準） ──
  R.laser = null; R.target = null;
  const firing = keys.has('Space') || mouse.down || touch.fire;
  const spos = shipPos();
  {
    let best = null, bd = 1e9;
    const consider = (o, r, kind) => {
      _v.set(o.x - sh.x, (o.h || 0) - sh.h, o.y - sh.y);
      const dl = _v.length(), d = dl - r;
      if (d > stats.laserRange) return;
      const ang = f.angleTo(_v);
      if (ang > (kind === 'drone' ? 0.45 : 0.32) && d > 50) return;
      const score = d + ang * 500 - (kind === 'drone' ? 300 : 0);
      if (score < bd) { bd = score; best = { o, kind, r }; }
    };
    for (const dr of R.drones.values()) consider(dr, 14, 'drone');
    for (const sec of secs) for (const a of sec.asteroids) if (!S.mined[a.id]) consider(a, a.r * 0.8, 'ast');
    R.target = best;
    if (firing && sh.fuel > 0) {
      sh.fuel = Math.max(0, sh.fuel - 0.25 * dt);
      if (best) {
        const o = best.o, c = P(o), dir = spos.clone().sub(c).normalize();
        const hit = c.addScaledVector(dir, best.r);
        R.laser = { x: hit.x, y: hit.z, h: hit.y, hit: true };
        o.hp -= stats.laserDps * dt; o.hit = 0.08;
        if (Math.random() < 0.6) burst(hit.x, hit.z, hit.y, 1, best.kind === 'drone' ? '#ff4a5e' : GOODS[o.ore].color, 140, 0.4, 2.4);
        if (o.hp <= 0) best.kind === 'drone' ? killDrone(o) : breakAsteroid(o);
      } else {
        const e = spos.clone().addScaledVector(f, stats.laserRange * 0.7);
        R.laser = { x: e.x, y: e.z, h: e.y, hit: false };
      }
    }
  }
  Sfx.laser(!!R.laser);

  // ── 掉落物 ──
  for (let i = R.pickups.length - 1; i >= 0; i--) {
    const p = R.pickups[i];
    p.life -= dt;
    const d = dist3(sh, p);
    if (d < 300) {
      const k = (1 - d / 300) * 1000 * dt;
      p.vx += ((sh.x - p.x) / d) * k; p.vy += ((sh.y - p.y) / d) * k; p.vh += ((sh.h - p.h) / d) * k;
    }
    const damp = 1 - 2 * dt; p.vx *= damp; p.vy *= damp; p.vh *= damp;
    p.x += p.vx * dt; p.y += p.vy * dt; p.h += p.vh * dt;
    if (d < 30) {
      if (p.k === 'cr') { S.credits += p.n; Sfx.blip(); R.pickups.splice(i, 1); continue; }
      if (addCargo(p.k, 1)) { Sfx.blip(); R.pickups.splice(i, 1); continue; }
      warnOnce('full', '貨艙已滿！回太空站販售貨物', 6, '#ffb057');
    }
    if (p.life <= 0) R.pickups.splice(i, 1);
  }

  updateDrones(dt, secs);

  // ── 子彈 ──
  for (let i = R.bullets.length - 1; i >= 0; i--) {
    const b = R.bullets[i];
    b.x += b.vx * dt; b.y += b.vy * dt; b.h += b.vh * dt; b.life -= dt;
    if (dist3(b, sh) < 22) { damage(b.dmg); burst(b.x, b.y, b.h, 8, '#ff4a5e', 120, 0.4); Sfx.hit(); R.bullets.splice(i, 1); continue; }
    if (b.life <= 0) R.bullets.splice(i, 1);
  }

  // ── 粒子 ──
  for (let i = R.parts.length - 1; i >= 0; i--) {
    const p = R.parts[i];
    p.x += p.vx * dt; p.y += p.vy * dt; p.h += p.vh * dt;
    const k = 1 - 1.5 * dt; p.vx *= k; p.vy *= k; p.vh *= k; p.life -= dt;
    if (p.life <= 0) R.parts.splice(i, 1);
  }
  if (R.parts.length > 1100) R.parts.splice(0, R.parts.length - 1100);

  // ── 太空站、殘骸、掃描 ──
  R.nearSt = null; R.nearWreck = null;
  let scanT = null, scanD = 1e9;
  for (const sec of secs) {
    for (const st of sec.stations) if (dist3(sh, st) < st.r + 170) R.nearSt = { st, ok: sp < 240 };
    for (const w of sec.wrecks) if (!S.salvaged[w.id] && dist3(sh, w) < 170) R.nearWreck = w;
    for (const p of sec.planets) {
      if (S.disc[p.id]) continue;
      const d = dist3(sh, p) - p.r;
      if (d < 560 && d < scanD) { scanD = d; scanT = { id: p.id, name: p.name, kind: PLANET_TYPES[p.type].name, value: PLANET_TYPES[p.type].data }; }
    }
    if (sec.star && !S.disc[sec.star.id]) {
      const d = dist3(sh, sec.star) - sec.star.r;
      if (d < 1200 && d < scanD) { scanD = d; scanT = { id: sec.star.id, name: sec.star.name + ' 主星', kind: '恆星', value: 70 }; }
    }
  }
  if (scanT) {
    if (!R.scan || R.scan.id !== scanT.id) R.scan = { ...scanT, p: 0 };
    R.scan.p += dt / 3.2;
    if (R.scan.p >= 1) {
      S.disc[scanT.id] = { name: scanT.name, kind: scanT.kind, value: scanT.value, sold: 0 };
      toast(`發現新天體：${scanT.name}（${scanT.kind}），星圖資料價值 ₡${scanT.value}`, '#d48cff');
      Sfx.discover();
      R.scan = null;
    }
  } else R.scan = null;

  // ── 區域 ──
  const [sx, sy] = sectorOf(sh.x, sh.y);
  const key = sx + ',' + sy;
  if (key !== R.lastSector) {
    R.lastSector = key;
    const sec = getSector(sx, sy, S.seed);
    const first = !S.visited[key];
    S.visited[key] = 1;
    const dl = danger(sx, sy);
    toast(`${first ? '首次抵達' : '進入'} ${sec.name}　危險度 ${'●'.repeat(Math.min(5, Math.ceil(dl / 2)))}`, dl > 6 ? '#ff4a5e' : '#5ce1c6');
  }

  R.hit = Math.max(0, R.hit - dt); R.shake = Math.max(0, R.shake - dt * 30);

  if (sh.hull <= 0) die('船體毀損', '你的飛船在星海中化為碎片。');
  else if (sh.o2 <= 0) die('氧氣耗盡', '維生系統停止運作，你失去了意識。');

  R.saveT += dt;
  if (R.saveT > 12) { R.saveT = 0; store.save(S); }
  updateHud(sp);
}

function damage(n, quiet) {
  S.ship.hull -= n;
  if (!quiet) { R.hit = 0.25; R.shake = Math.min(10, R.shake + n * 0.6); }
}

function breakAsteroid(a) {
  S.mined[a.id] = 1;
  burst(a.x, a.y, a.h, 40, '#b8a89a', 220, 1.1, 3.5);
  burst(a.x, a.y, a.h, 14, GOODS[a.ore].color, 160, 1.2, 3);
  const n = Math.max(1, Math.round(a.r / 10));
  const rnd = () => (Math.random() - 0.5) * 160;
  for (let i = 0; i < n; i++) R.pickups.push({ x: a.x, y: a.y, h: a.h, vx: rnd(), vy: rnd(), vh: rnd(), k: a.ore, life: 60 });
  if (a.ore !== 'crystal' && Math.random() < 0.04 + danger(...sectorOf(a.x, a.y)) * 0.01) R.pickups.push({ x: a.x, y: a.y, h: a.h, vx: 30, vy: -30, vh: 20, k: 'crystal', life: 60 });
  Sfx.boom(0.6);
}

// ── 無人機 ────────────────────────────────────
function updateDrones(dt, secs) {
  const sh = S.ship, alive = new Set();
  for (const sec of secs) for (const d of sec.drones) {
    alive.add(d.id);
    const k = S.killed[d.id];
    if (k != null && S.time - k < 360) continue;
    if (!R.drones.has(d.id)) R.drones.set(d.id, { id: d.id, x: d.hx, y: d.hy, h: d.hh || 0, vx: 0, vy: 0, vh: 0, hx: d.hx, hy: d.hy, hh: d.hh || 0, lvl: d.lvl, hp: 30 + d.lvl * 18, cool: 1 + Math.random() * 2, hit: 0, ph: Math.random() * TAU });
  }
  for (const [id, dr] of R.drones) {
    if (!alive.has(id)) { R.drones.delete(id); continue; }
    dr.hit = Math.max(0, dr.hit - dt);
    const d = dist3(dr, sh);
    let tx, ty, th;
    if (d < 1100) {
      dr.ph += dt * 0.8;
      tx = sh.x + Math.cos(dr.ph) * 280; ty = sh.y + Math.sin(dr.ph) * 280; th = sh.h + Math.sin(dr.ph * 0.7) * 140;
      dr.cool -= dt;
      if (dr.cool <= 0 && d < 800) {
        dr.cool = Math.max(0.6, 1.6 - dr.lvl * 0.2);
        const lead = d / 520;
        const ax = sh.x + sh.vx * lead - dr.x, ay = sh.y + sh.vy * lead - dr.y, ah = sh.h + sh.vh * lead - dr.h, al = Math.hypot(ax, ay, ah);
        R.bullets.push({ x: dr.x, y: dr.y, h: dr.h, vx: (ax / al) * 520, vy: (ay / al) * 520, vh: (ah / al) * 520, life: 2.4, dmg: 4 + dr.lvl * 2 });
        Sfx.zap();
      }
    } else { dr.ph += dt * 0.3; tx = dr.hx + Math.cos(dr.ph) * 160; ty = dr.hy + Math.sin(dr.ph) * 160; th = dr.hh; }
    const ax = tx - dr.x, ay = ty - dr.y, ah = th - dr.h, al = Math.hypot(ax, ay, ah) || 1;
    const acc = 260 + dr.lvl * 30;
    dr.vx += (ax / al) * acc * dt; dr.vy += (ay / al) * acc * dt; dr.vh += (ah / al) * acc * dt;
    const s = Math.hypot(dr.vx, dr.vy, dr.vh), mx = 300 + dr.lvl * 40;
    if (s > mx) { dr.vx *= mx / s; dr.vy *= mx / s; dr.vh *= mx / s; }
    dr.x += dr.vx * dt; dr.y += dr.vy * dt; dr.h += dr.vh * dt;
  }
}
function killDrone(dr) {
  S.killed[dr.id] = S.time;
  R.drones.delete(dr.id);
  burst(dr.x, dr.y, dr.h, 50, '#ff4a5e', 260, 1, 3); burst(dr.x, dr.y, dr.h, 20, '#ffd36e', 160, 0.8, 2);
  const n = 1 + Math.floor(Math.random() * 3), rnd = () => (Math.random() - 0.5) * 160;
  for (let i = 0; i < n; i++) R.pickups.push({ x: dr.x, y: dr.y, h: dr.h, vx: rnd(), vy: rnd(), vh: rnd(), k: 'parts', life: 60 });
  R.pickups.push({ x: dr.x, y: dr.y, h: dr.h, vx: 0, vy: 0, vh: 0, k: 'cr', n: 30 + dr.lvl * 25, life: 60 });
  Sfx.boom(1);
  toast('擊落掠奪無人機', '#ff7a59');
}

// ── 死亡與重生 ────────────────────────────────
function die(title, text) {
  R.mode = 'dead';
  burst(S.ship.x, S.ship.y, S.ship.h, 120, '#ff9a5a', 300, 1.6, 4);
  Sfx.boom(1.4); Sfx.engine(0); Sfx.laser(false);
  const lost = Math.round(S.credits * 0.1);
  const home = stationById(S.home);
  $('#deadTitle').textContent = title;
  $('#deadText').textContent = `${text} 保險公司在 ${home?.name || '曙光貿易港'} 為你準備了新船體，但貨艙清空，並扣除 ₡${fmt(lost)} 手續費。`;
  S._lost = lost;
  setTimeout(() => { $('#dead').hidden = false; }, 900);
}
$('#btnRespawn').addEventListener('click', () => {
  const home = stationById(S.home) || getSector(0, 0, S.seed).stations[0];
  S.credits = Math.max(0, S.credits - (S._lost || 0)); delete S._lost;
  S.cargo = {};
  placeNear(S.ship, home);
  Object.assign(S.ship, { hull: stats.maxHull, fuel: stats.maxFuel, o2: stats.maxO2 });
  R.pickups = []; R.bullets = []; R.drones.clear();
  $('#dead').hidden = true; R.mode = 'play'; store.save(S);
});

// ── 疊加層：準星、標籤、指示器、雷達 ──────────
function drawOverlay(secs) {
  g.setTransform(DPR, 0, 0, DPR, 0, 0);
  g.clearRect(0, 0, W, H);
  if (!S || S._demo || R.mode === 'title') return;
  const sh = S.ship, sp = shipPos(), f = fwd();
  const inView = (p) => !p.behind && p.x > -50 && p.x < W + 50 && p.y > -50 && p.y < H + 50;
  g.textAlign = 'center';
  // 標籤
  for (const sec of secs) {
    for (const st of sec.stations) {
      const d = dist3(sh, st); if (d > 6000) continue;
      const p = GL.projectV(P(st).add(new V3(0, 110, 0)));
      if (inView(p)) label(st.name, `${STATION_TYPES[st.type].name} · ${(d / 1000).toFixed(1)}k`, p.x, p.y, STATION_TYPES[st.type].color);
    }
    for (const pl of sec.planets) {
      const d = dist3(sh, pl); if (d > 7000) continue;
      const p = GL.projectV(P(pl).add(new V3(0, pl.r * 1.25, 0)));
      const disc = S.disc[pl.id];
      if (inView(p)) label(disc ? pl.name : '未知天體', disc ? PLANET_TYPES[pl.type].name : '靠近以掃描', p.x, p.y - 10, disc ? '#d8c8ff' : '#8a80a0');
    }
    for (const w of sec.wrecks) {
      if (S.salvaged[w.id]) continue;
      const d = dist3(sh, w); if (d > 3000) continue;
      const p = GL.projectV(P(w).add(new V3(0, 80, 0)));
      if (inView(p)) label('漂流殘骸', `可打撈 · ${(d / 1000).toFixed(1)}k`, p.x, p.y, '#ffd36e');
    }
    for (const a of sec.asteroids) {
      if (S.mined[a.id] || a.hp >= a.maxHp) continue;
      const p = GL.projectV(P(a).add(new V3(0, a.r + 10, 0)));
      if (!inView(p)) continue;
      g.fillStyle = 'rgba(0,0,0,.5)'; g.fillRect(p.x - 22, p.y - 3, 44, 5);
      g.fillStyle = GOODS[a.ore].color; g.fillRect(p.x - 22, p.y - 3, 44 * Math.max(0, a.hp / a.maxHp), 5);
    }
  }
  // 目標框
  if (R.target && R.mode === 'play') {
    const o = R.target.o, p = GL.projectV(P(o));
    if (inView(p)) {
      const s = 26 + Math.sin(R.t * 6) * 3, c = R.target.kind === 'drone' ? '#ff4a5e' : '#ff9a7a';
      g.strokeStyle = c; g.lineWidth = 2;
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        g.beginPath(); g.moveTo(p.x + sx * s, p.y + sy * (s - 9)); g.lineTo(p.x + sx * s, p.y + sy * s); g.lineTo(p.x + sx * (s - 9), p.y + sy * s); g.stroke();
      }
    }
  }
  // 準星（機頭前方）
  if (R.mode === 'play') {
    const a = GL.projectV(sp.clone().addScaledVector(f, 900));
    if (!a.behind) {
      g.strokeStyle = 'rgba(236,230,245,0.8)'; g.lineWidth = 1.5;
      g.beginPath(); g.arc(a.x, a.y, 14, 0, TAU); g.stroke();
      g.beginPath(); g.moveTo(a.x - 24, a.y); g.lineTo(a.x - 17, a.y); g.moveTo(a.x + 17, a.y); g.lineTo(a.x + 24, a.y); g.moveTo(a.x, a.y + 17); g.lineTo(a.x, a.y + 24); g.stroke();
    }
    // 速度方向標記
    const v = new V3(sh.vx, sh.vh, sh.vy);
    if (v.length() > 40) {
      const b = GL.projectV(sp.clone().addScaledVector(v.normalize(), 900));
      if (!b.behind) { g.strokeStyle = 'rgba(92,225,198,0.8)'; g.beginPath(); g.arc(b.x, b.y, 5, 0, TAU); g.stroke(); g.beginPath(); g.moveTo(b.x, b.y - 5); g.lineTo(b.x, b.y - 11); g.moveTo(b.x - 5, b.y); g.lineTo(b.x - 11, b.y); g.moveTo(b.x + 5, b.y); g.lineTo(b.x + 11, b.y); g.stroke(); }
    }
    // 滑鼠游標
    if (!isTouch && mouse.on && !mouse.off) {
      const r = Math.min(W, H) * 0.42, mx = W / 2 + mouse.x * r, my = H / 2 + mouse.y * r;
      g.strokeStyle = 'rgba(255,122,89,0.9)'; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(mx - 7, my); g.lineTo(mx + 7, my); g.moveTo(mx, my - 7); g.lineTo(mx, my + 7); g.stroke();
      g.strokeStyle = 'rgba(255,255,255,0.12)'; g.beginPath(); g.arc(W / 2, H / 2, r * 0.07, 0, TAU); g.stroke();
    }
    stationPointer(sp);
  }
  if (R.mode !== 'title') drawRadar(secs);
}

function label(a, b, x, y, col) {
  g.font = '700 14px "Noto Sans TC", sans-serif'; g.fillStyle = 'rgba(0,0,0,.5)'; g.fillText(a, x + 1, y + 1);
  g.fillStyle = '#f3eefa'; g.fillText(a, x, y);
  g.font = '500 12px "Noto Sans TC", sans-serif'; g.fillStyle = col; g.fillText(b, x, y + 17);
}

// 指向最近的太空站（畫面外時顯示於邊緣）
function stationPointer(sp) {
  let best = null, bd = 1e9;
  for (const sec of nearbySectors(S.ship.x, S.ship.y, S.seed, 2)) for (const st of sec.stations) {
    const d = dist3(S.ship, st);
    if (d < bd) { bd = d; best = st; }
  }
  if (!best) return;
  const p = GL.projectV(P(best));
  const m = 60;
  if (!p.behind && p.x > m && p.x < W - m && p.y > m && p.y < H - m) return;
  let dx = p.x - W / 2, dy = p.y - H / 2;
  if (p.behind) { dx = -dx; dy = -dy; if (Math.hypot(dx, dy) < 1) dy = 1; }
  const a = Math.atan2(dy, dx), rx = W / 2 - m, ry = H / 2 - m;
  const k = Math.min(rx / Math.abs(Math.cos(a) || 1e-6), ry / Math.abs(Math.sin(a) || 1e-6));
  const px = W / 2 + Math.cos(a) * k, py = H / 2 + Math.sin(a) * k;
  const col = STATION_TYPES[best.type].color;
  g.save(); g.translate(px, py);
  g.save(); g.rotate(a); g.fillStyle = col; g.beginPath(); g.moveTo(14, 0); g.lineTo(-6, -9); g.lineTo(-2, 0); g.lineTo(-6, 9); g.fill(); g.restore();
  g.textAlign = 'center'; g.font = '700 12px "Chakra Petch", sans-serif'; g.fillStyle = col;
  g.fillText(`${best.name} ${(bd / 1000).toFixed(1)}k`, -Math.cos(a) * 34, -Math.sin(a) * 26 + 4);
  g.restore();
}

// 雷達：俯視圓盤，船在中心、機頭朝上；▲▼ 表示目標在上方或下方
function drawRadar(secs) {
  if (R.radarRange > 3200) secs = nearbySectors(S.ship.x, S.ship.y, S.seed, 2);
  const s = radar.width, c = s / 2, rng = R.radarRange, rad = c - 3 * DPR, k = rad / rng;
  rg.setTransform(1, 0, 0, 1, 0, 0);
  rg.clearRect(0, 0, s, s);
  rg.save(); rg.translate(c, c);
  rg.fillStyle = 'rgba(14,9,28,0.72)'; rg.beginPath(); rg.arc(0, 0, rad, 0, TAU); rg.fill();
  // 視野扇形
  rg.fillStyle = 'rgba(92,225,198,0.08)'; rg.beginPath(); rg.moveTo(0, 0); rg.arc(0, 0, rad, -Math.PI / 2 - 0.55, -Math.PI / 2 + 0.55); rg.fill();
  rg.strokeStyle = 'rgba(92,225,198,0.22)'; rg.lineWidth = DPR;
  for (const fr of [1, 0.5]) { rg.beginPath(); rg.arc(0, 0, rad * fr, 0, TAU); rg.stroke(); }
  rg.restore();
  // 機頭的水平方向
  const f = new V3(0, 0, -1).applyQuaternion(shipQ());
  let hx = f.x, hz = f.z; const hl = Math.hypot(hx, hz);
  if (hl < 0.05) { hx = 0; hz = -1; } else { hx /= hl; hz /= hl; }
  const sp = shipPos(), r2 = rng * rng;
  rg.save(); rg.beginPath(); rg.arc(c, c, rad, 0, TAU); rg.clip();
  const dot = (o, size, col, shape, faint) => {
    const dx = o.x - sp.x, dz = o.y - sp.z, dh = (o.h || 0) - sp.y;
    if (dx * dx + dz * dz > r2) return;
    // 轉到機頭朝上的座標：right = (-hz, hx)
    const px = (dx * -hz + dz * hx) * k, py = -(dx * hx + dz * hz) * k;
    const x = c + px, y = c + py, r = size * DPR;
    rg.globalAlpha = faint ? 0.45 : Math.abs(dh) > 600 ? 0.6 : 1;
    rg.fillStyle = col;
    if (shape === 'sq') rg.fillRect(x - r, y - r, r * 2, r * 2);
    else { rg.beginPath(); rg.arc(x, y, r, 0, TAU); rg.fill(); }
    if (!faint && Math.abs(dh) > 250) {
      const u = dh > 0 ? -1 : 1, ty = y + u * (r + 2.5 * DPR), w = 3 * DPR;
      rg.beginPath(); rg.moveTo(x, ty + u * w); rg.lineTo(x - w, ty); rg.lineTo(x + w, ty); rg.fill();
    }
  };
  for (const sec of secs) {
    for (const a of sec.asteroids) if (!S.mined[a.id]) dot(a, 0.9, a.ore === 'crystal' ? '#d48cff' : '#b8afc6', 0, true);
  }
  for (const sec of secs) {
    if (sec.star) dot(sec.star, 5, '#ffd27a');
    for (const p of sec.planets) dot(p, 3.5, S.disc[p.id] ? '#d8a8ff' : '#7a6f90');
    for (const w of sec.wrecks) if (!S.salvaged[w.id]) dot(w, 2.6, '#ffd36e');
    for (const st of sec.stations) dot(st, 3.6, STATION_TYPES[st.type].color, 'sq');
  }
  for (const dr of R.drones.values()) dot(dr, 2.6, '#ff4a5e');
  rg.restore(); rg.globalAlpha = 1;
  rg.fillStyle = '#fff'; rg.beginPath(); rg.moveTo(c, c - 7 * DPR); rg.lineTo(c - 5 * DPR, c + 5 * DPR); rg.lineTo(c, c + 2 * DPR); rg.lineTo(c + 5 * DPR, c + 5 * DPR); rg.fill();
  rg.fillStyle = 'rgba(239,233,247,.7)'; rg.font = `700 ${10 * DPR}px "Chakra Petch", sans-serif`; rg.textAlign = 'center';
  rg.fillText(`${(rng / 1000).toFixed(1)}k`, c, s - 8 * DPR);
}

// ── HUD ───────────────────────────────────────
const speedo = { root: $('#speedo'), b: $('#speedo b'), i: $('#speedo i'), em: $('#speedo em'), small: $('#speedo small') };
const barEls = {};
document.querySelectorAll('.bar').forEach((b) => (barEls[b.dataset.k] = { el: b, i: b.querySelector('i'), b: b.querySelector('b') }));
let hudCache = '';
function updateHud(sp) {
  const sh = S.ship;
  const vals = { hull: [sh.hull, stats.maxHull], fuel: [sh.fuel, stats.maxFuel], o2: [sh.o2, stats.maxO2] };
  for (const k in vals) {
    const [v, m] = vals[k], e = barEls[k];
    e.i.style.width = clamp((v / m) * 100, 0, 100) + '%';
    e.b.textContent = Math.max(0, Math.ceil(v));
    e.el.classList.toggle('low', v / m < 0.25);
  }
  // 速度表
  {
    const max = stats.maxSpeed * 1.6, el = speedo;
    el.b.textContent = Math.round(sp);
    el.i.style.height = clamp(sp / max, 0, 1) * 100 + '%';
    el.em.style.bottom = (stats.maxSpeed / max) * 100 + '%';
    el.root.classList.toggle('boost', R.boosting);
    el.root.classList.toggle('fast', sp > 300);
    el.small.textContent = R.braking ? (sp < 1 ? '已停止' : '煞車中') : isTouch ? (touch.throttle === 0 ? (sp < 1 ? '懸停' : '減速中') : touch.throttle > 0.55 ? '加速' : '巡航') : '';
  }
  const sec = getSector(...sectorOf(sh.x, sh.y), S.seed);
  const h = `${S.credits}|${cargoUsed()}|${stats.cargo}|${sec.key}|${Math.round(sp)}|${Math.round(sh.h / 10)}`;
  if (h !== hudCache) {
    hudCache = h;
    $('#credits').textContent = '₡ ' + fmt(S.credits);
    $('#cargoBtn').textContent = `貨艙 ${cargoUsed()}/${stats.cargo}`;
    $('#loc').innerHTML = '';
    const s = document.createElement('strong'); s.textContent = sec.name;
    $('#loc').append(s, ` · 速度 ${Math.round(sp)} · 高度 ${Math.round(sh.h)}`);
  }
  let pr = '', actLabel = '';
  if (R.nearSt) { pr = R.nearSt.ok ? `按 <kbd>E</kbd> 停靠 ${R.nearSt.st.name}` : '減速以停靠（按 S 或 X 煞車）'; actLabel = R.nearSt.ok ? '停靠' : ''; }
  else if (R.nearWreck) { pr = '按 <kbd>E</kbd> 打撈殘骸'; actLabel = '打撈'; }
  if (isTouch) pr = pr.replace(/按 <kbd>E<\/kbd> /, '').replace('（按 S 或 X 煞車）', '（拉桿拉到底或按煞車）');
  const pe = $('#prompt'); if (pe.innerHTML !== pr) pe.innerHTML = pr;
  const ba = $('#bAct'); ba.textContent = actLabel || '　'; ba.classList.toggle('off', !actLabel);
  const sc = $('#scan');
  if (R.scan) { sc.classList.add('on'); sc.querySelector('span').textContent = `掃描中：未知天體 ${Math.round(R.scan.p * 100)}%`; sc.querySelector('i').style.width = R.scan.p * 100 + '%'; }
  else sc.classList.remove('on');
}

// ── 太空站介面 ────────────────────────────────
let tab = 'trade';
function dock(st) {
  R.docked = st; R.mode = 'dock';
  S.ship.vx = S.ship.vy = S.ship.vh = 0;
  Sfx.engine(0); Sfx.laser(false); Sfx.dock();
  $('#stName').textContent = st.name;
  $('#stSub').textContent = `${STATION_TYPES[st.type].name} · ${getSector(...sectorOf(st.x, st.y), S.seed).name}${S.home === st.id ? ' · 重生點' : ''}`;
  tab = 'trade';
  // 窮困救濟
  if (S.credits < 40 && (S.ship.fuel < 20 || S.ship.o2 < 30)) {
    S.ship.fuel = Math.max(S.ship.fuel, stats.maxFuel * 0.5); S.ship.o2 = Math.max(S.ship.o2, stats.maxO2 * 0.6);
    toast('站方提供了免費的緊急補給', '#5ce1c6');
  }
  renderPanel();
  $('#panel').hidden = false;
  store.save(S);
}
const TABS = { trade: '交易', supply: '補給維修', upgrade: '船艦升級', data: '星圖資料' };
function renderPanel() {
  const st = R.docked;
  $('#tabs').innerHTML = Object.entries(TABS).map(([k, v]) => `<button data-tab="${k}" class="${k === tab ? 'on' : ''}">${v}</button>`).join('');
  const body = $('#tabBody');
  if (tab === 'trade') {
    body.innerHTML = `<table class="goods"><thead><tr><th>貨物</th><th>持有</th><th>收購價</th><th>販售價</th><th></th></tr></thead><tbody>${GOOD_KEYS.map((k) => {
      const sp = sellPrice(st, k), bp = buyPrice(st, k), have = S.cargo[k] || 0;
      const f = STATION_TYPES[st.type].f[k] ?? 1;
      const cls = f > 1.15 ? 'hi' : f < 0.85 ? 'lo' : '';
      return `<tr><td class="n"><span class="dot" style="background:${GOODS[k].color}"></span>${GOODS[k].name}</td><td>${have}</td><td class="${cls}">₡${sp}${f > 1.15 ? ' ▲' : ''}</td><td>${bp == null ? '—' : '₡' + bp}</td>
      <td><div class="acts"><button class="btn" data-sell="${k}" data-n="1" ${have ? '' : 'disabled'}>賣 1</button><button class="btn p" data-sell="${k}" data-n="999" ${have ? '' : 'disabled'}>全賣</button>${bp == null ? '' : `<button class="btn" data-buy="${k}" data-n="1">買 1</button><button class="btn" data-buy="${k}" data-n="5">買 5</button>`}</div></td></tr>`;
    }).join('')}</tbody></table><p style="color:var(--dim);font-size:13px">▲ 代表本站高價收購。同一種貨物賣太多，價格會暫時下跌。</p>`;
  } else if (tab === 'supply') {
    const sh = S.ship;
    const items = [
      ['fuel', '燃料', stats.maxFuel - sh.fuel, 1.1],
      ['o2', '氧氣', stats.maxO2 - sh.o2, 0.5],
      ['hull', '船體修理', stats.maxHull - sh.hull, 1.6],
    ];
    const total = items.reduce((s, [, , n, p]) => s + Math.ceil(n * p), 0);
    body.innerHTML = `<div class="list">${items.map(([k, nm, need, p]) => `<div class="li"><div><b>${nm}</b><small>缺少 ${Math.ceil(need)} 單位 · 每單位 ₡${p}</small></div><button class="btn p" data-fill="${k}" data-p="${p}" ${need < 1 ? 'disabled' : ''}>補滿 ₡${Math.ceil(need * p)}</button></div>`).join('')}
      <div class="li"><div><b>全部補滿</b><small>一次處理燃料、氧氣與船體</small></div><button class="btn p" data-fill="all" ${total < 1 ? 'disabled' : ''}>₡${total}</button></div>
      <div class="li"><div><b>設為重生點</b><small>${S.home === st.id ? '目前的重生點就是這裡' : '船艦損毀後會在此重生'}</small></div><button class="btn" data-home ${S.home === st.id ? 'disabled' : ''}>設定</button></div></div>`;
  } else if (tab === 'upgrade') {
    body.innerHTML = `<div class="cards">${Object.entries(UPGRADES).map(([k, u]) => {
      const lv = S.up[k], c = upCost(k, lv), max = lv >= MAX_LV;
      return `<div class="card"><h4>${u.name}　<small style="color:var(--dim)">Lv.${lv}</small></h4><div class="pips">${Array.from({ length: MAX_LV }, (_, i) => `<i class="${i < lv ? 'f' : ''}"></i>`).join('')}</div><p>${u.desc}</p><button class="btn p" data-up="${k}" ${max || S.credits < c ? 'disabled' : ''}>${max ? '已達上限' : '升級 ₡' + fmt(c)}</button></div>`;
    }).join('')}</div>`;
  } else {
    const list = Object.entries(S.disc).filter(([, d]) => !d.sold);
    const mul = st.type === 'research' ? 1.5 : 1;
    const sum = list.reduce((s, [, d]) => s + Math.round(d.value * mul), 0);
    body.innerHTML = list.length ? `<div class="list">${list.map(([, d]) => `<div class="li"><div><b>${d.name}</b><small>${d.kind}</small></div><span>₡${Math.round(d.value * mul)}</span></div>`).join('')}
      <div class="li"><div><b>出售全部資料</b><small>${mul > 1 ? '研究站以 1.5 倍價格收購' : '研究站會以 1.5 倍價格收購'}</small></div><button class="btn p" data-selldata>₡${sum}</button></div></div>`
      : `<p class="empty">還沒有未出售的星圖資料。<br>靠近未知行星或恆星即可自動掃描。</p>`;
  }
  $('#pCredits').textContent = '₡ ' + fmt(S.credits);
  $('#pCargo').textContent = `貨艙 ${cargoUsed()}/${stats.cargo}`;
}
$('#panel').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const st = R.docked, sh = S.ship;
  if (b.dataset.tab) { tab = b.dataset.tab; }
  else if (b.dataset.sell) sell(st, b.dataset.sell, +b.dataset.n);
  else if (b.dataset.buy) buy(st, b.dataset.buy, +b.dataset.n);
  else if (b.dataset.fill) {
    const fills = b.dataset.fill === 'all' ? [['fuel', 1.1], ['o2', 0.5], ['hull', 1.6]] : [[b.dataset.fill, +b.dataset.p]];
    const max = { fuel: stats.maxFuel, o2: stats.maxO2, hull: stats.maxHull };
    for (const [k, p] of fills) {
      const need = max[k] - sh[k], can = Math.min(need, S.credits / p);
      if (can <= 0) continue;
      sh[k] += can; S.credits = Math.max(0, S.credits - Math.ceil(can * p));
    }
    Sfx.coin();
  } else if (b.dataset.up) {
    const k = b.dataset.up, c = upCost(k, S.up[k]);
    if (S.credits >= c && S.up[k] < MAX_LV) {
      S.credits -= c; S.up[k]++;
      const old = stats; stats = shipStats(S.up);
      sh.fuel += stats.maxFuel - old.maxFuel; sh.o2 += stats.maxO2 - old.maxO2; sh.hull += stats.maxHull - old.maxHull;
      toast(`${UPGRADES[k].name} 升級至 Lv.${S.up[k]}`, '#5ce1c6'); Sfx.discover();
    }
  } else if (b.dataset.home !== undefined) { S.home = st.id; toast('已設為重生點', '#5ce1c6'); $('#stSub').textContent += ' · 重生點'; }
  else if (b.dataset.selldata !== undefined) {
    const mul = st.type === 'research' ? 1.5 : 1; let sum = 0;
    for (const d of Object.values(S.disc)) if (!d.sold) { d.sold = 1; sum += Math.round(d.value * mul); }
    S.credits += sum; S.stat.earned += sum; Sfx.coin(); toast(`出售星圖資料，獲得 ₡${sum}`, '#d48cff');
  } else if (b.dataset.close !== undefined) { closeAll(); return; }
  renderPanel(); store.save(S);
});

// ── 貨艙 ──────────────────────────────────────
function openCargo() { R.mode = 'cargo'; renderCargo(); $('#cargoPanel').hidden = false; Sfx.engine(0); Sfx.laser(false); }
function renderCargo() {
  $('#cgSub').textContent = `${cargoUsed()} / ${stats.cargo} 單位`;
  const have = GOOD_KEYS.filter((k) => S.cargo[k] > 0);
  $('#cgBody').innerHTML = have.length ? `<div class="list">${have.map((k) => `<div class="li"><div><b><span class="dot" style="background:${GOODS[k].color}"></span>${GOODS[k].name} ×${S.cargo[k]}</b><small>${GOODS[k].desc}</small></div><div class="acts">${k === 'ice' || k === 'fuelcell' || k === 'medical' ? `<button class="btn p" data-use="${k}">使用</button>` : ''}<button class="btn" data-drop="${k}">丟棄 1</button></div></div>`).join('')}</div>`
    : '<p class="empty">貨艙是空的。對小行星使用採礦雷射來收集礦物。</p>';
}
$('#cargoPanel').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.close !== undefined) return closeAll();
  if (b.dataset.use) useItem(b.dataset.use);
  if (b.dataset.drop) { S.cargo[b.dataset.drop]--; }
  renderCargo();
});

// ── 星圖 ──────────────────────────────────────
const mapCv = $('#mapCv'), mg = mapCv.getContext('2d');
let mapZoom = 0.05, mapPan = { x: 0, y: 0 };
function openMap() { R.mode = 'map'; mapPan = { x: S.ship.x, y: S.ship.y }; $('#map').hidden = false; Sfx.engine(0); Sfx.laser(false); }
function drawMap() {
  const w = mapCv.clientWidth, h = mapCv.clientHeight;
  if (mapCv.width !== w * DPR) { mapCv.width = w * DPR; mapCv.height = h * DPR; }
  mg.setTransform(DPR, 0, 0, DPR, 0, 0);
  mg.fillStyle = '#07040f'; mg.fillRect(0, 0, w, h);
  { const st = MAPSTARS(); mg.globalAlpha = 0.7; for (let x = 0; x < w; x += 1024) for (let y = 0; y < h; y += 1024) mg.drawImage(st, x, y); mg.globalAlpha = 1; }
  const z = mapZoom, P = (x, y) => [w / 2 + (x - mapPan.x) * z, h / 2 + (y - mapPan.y) * z];
  const span = Math.ceil(Math.max(w, h) / z / SECTOR / 2) + 1;
  const [cx, cy] = sectorOf(mapPan.x, mapPan.y);
  mg.font = '500 11px "Noto Sans TC", sans-serif'; mg.textAlign = 'center';
  let nV = 0;
  for (let j = -span; j <= span; j++) for (let i = -span; i <= span; i++) {
    const sx = cx + i, sy = cy + j, key = sx + ',' + sy;
    const [x0, y0] = P(sx * SECTOR, sy * SECTOR), sz = SECTOR * z;
    const visd = S.visited[key];
    mg.strokeStyle = 'rgba(255,255,255,0.06)'; mg.strokeRect(x0, y0, sz, sz);
    if (!visd) continue;
    nV++;
    const dl = danger(sx, sy);
    mg.fillStyle = `rgba(${dl > 6 ? '255,74,94' : dl > 3 ? '255,176,87' : '92,225,198'},0.07)`; mg.fillRect(x0 + 1, y0 + 1, sz - 2, sz - 2);
    const sec = getSector(sx, sy, S.seed);
    if (sec.star) { const [x, y] = P(sec.star.x, sec.star.y); mg.fillStyle = sec.star.glow; mg.beginPath(); mg.arc(x, y, Math.max(3, sec.star.r * z), 0, TAU); mg.fill(); }
    for (const p of sec.planets) { const [x, y] = P(p.x, p.y); mg.fillStyle = S.disc[p.id] ? PLANET_TYPES[p.type].pal[2] : '#4a4258'; mg.beginPath(); mg.arc(x, y, Math.max(2, p.r * z), 0, TAU); mg.fill(); }
    for (const st of sec.stations) {
      const [x, y] = P(st.x, st.y); mg.fillStyle = STATION_TYPES[st.type].color; mg.fillRect(x - 4, y - 4, 8, 8);
      if (z > 0.012) { mg.fillStyle = '#efe9f7'; mg.fillText(st.name, x, y - 9); }
    }
    for (const wr of sec.wrecks) if (!S.salvaged[wr.id]) { const [x, y] = P(wr.x, wr.y); mg.strokeStyle = '#ffd36e'; mg.strokeRect(x - 3, y - 3, 6, 6); }
    if (z > 0.04) {
      for (const a of sec.asteroids) { if (S.mined[a.id]) continue; const [x, y] = P(a.x, a.y); mg.fillStyle = a.ore === 'crystal' ? '#d48cff' : a.ore === 'ice' ? '#9fc0da' : '#8a7466'; mg.beginPath(); mg.arc(x, y, Math.max(1.2, a.r * z * 0.8), 0, TAU); mg.fill(); }
      mg.fillStyle = '#d8c8ff';
      for (const p of sec.planets) if (S.disc[p.id]) { const [x, y] = P(p.x, p.y); mg.fillText(p.name, x, y - Math.max(2, p.r * z) - 6); }
      for (const st of sec.stations) { const [x, y] = P(st.x, st.y); mg.fillStyle = STATION_TYPES[st.type].color; mg.fillText(STATION_TYPES[st.type].name, x, y + 18); }
    }
    if (z > 0.012) { mg.fillStyle = 'rgba(255,255,255,0.35)'; mg.fillText(sec.name, x0 + sz / 2, y0 + sz - 6); }
  }
  const [px, py] = P(S.ship.x, S.ship.y);
  mg.save(); mg.translate(px, py); mg.rotate(shipYaw()); mg.fillStyle = '#fff';
  mg.beginPath(); mg.moveTo(9, 0); mg.lineTo(-6, -6); mg.lineTo(-3, 0); mg.lineTo(-6, 6); mg.fill(); mg.restore();
  mg.strokeStyle = 'rgba(255,255,255,0.4)'; mg.beginPath(); mg.arc(px, py, 14 + Math.sin(R.t * 4) * 2, 0, TAU); mg.stroke();
  $('#mapInfo').textContent = `已探索 ${Object.keys(S.visited).length} 個星區，發現 ${Object.keys(S.disc).length} 個天體。拖曳移動，雙指或滾輪縮放，雙擊放大。`;
}
{
  const ZMIN = 0.004, ZMAX = 0.5;
  // 以螢幕上某一點為中心縮放
  const zoomAt = (k, sx, sy) => {
    const w = mapCv.clientWidth, h = mapCv.clientHeight;
    const wx = mapPan.x + (sx - w / 2) / mapZoom, wy = mapPan.y + (sy - h / 2) / mapZoom;
    mapZoom = clamp(mapZoom * k, ZMIN, ZMAX);
    mapPan.x = wx - (sx - w / 2) / mapZoom; mapPan.y = wy - (sy - h / 2) / mapZoom;
  };
  const pts = new Map();
  let pinch = null, lastTap = 0;
  mapCv.addEventListener('pointerdown', (e) => {
    mapCv.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); }
    else if (pts.size === 1) {
      const now = performance.now();
      if (now - lastTap < 300) zoomAt(2, e.clientX, e.clientY);
      lastTap = now;
    }
  });
  mapCv.addEventListener('pointermove', (e) => {
    const p = pts.get(e.pointerId); if (!p) return;
    if (pts.size === 1) { mapPan.x -= (e.clientX - p.x) / mapZoom; mapPan.y -= (e.clientY - p.y) / mapZoom; }
    p.x = e.clientX; p.y = e.clientY;
    if (pts.size === 2 && pinch) {
      const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d > 0) { zoomAt(d / pinch, (a.x + b.x) / 2, (a.y + b.y) / 2); pinch = d; }
    }
  });
  const up = (e) => { pts.delete(e.pointerId); if (pts.size < 2) pinch = null; };
  mapCv.addEventListener('pointerup', up); mapCv.addEventListener('pointercancel', up);
  mapCv.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(e.deltaY > 0 ? 0.85 : 1.18, e.clientX, e.clientY); }, { passive: false });
  const mid = () => [mapCv.clientWidth / 2, mapCv.clientHeight / 2];
  $('#mzIn').addEventListener('click', () => zoomAt(1.6, ...mid()));
  $('#mzOut').addEventListener('click', () => zoomAt(1 / 1.6, ...mid()));
  $('#mzMe').addEventListener('click', () => { mapPan = { x: S.ship.x, y: S.ship.y }; mapZoom = Math.max(mapZoom, 0.05); });
  $('#map').addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeAll(); });
}

function closeAll() {
  $('#panel').hidden = true; $('#cargoPanel').hidden = true; $('#map').hidden = true;
  if (R.docked) { undock(R.docked); R.docked = null; }
  if (R.mode !== 'dead' && R.mode !== 'title') R.mode = 'play';
  store.save(S);
}
$('#mapBtn').addEventListener('click', openMap);

// ── 全螢幕 ────────────────────────────────────
{
  const de = document.documentElement;
  const req = de.requestFullscreen || de.webkitRequestFullscreen;
  if (!req) document.body.classList.add('noFs');
  const sync = () => document.body.classList.toggle('fsOn', !!(document.fullscreenElement || document.webkitFullscreenElement));
  document.addEventListener('fullscreenchange', sync); document.addEventListener('webkitfullscreenchange', sync);
  const go = async () => {
    try { await req.call(de, { navigationUI: 'hide' }); } catch { toast('瀏覽器不允許全螢幕，可改用「加到主畫面」或隱藏網址列'); return; }
    try { await screen.orientation?.lock?.('landscape'); } catch {}
    setTimeout(resize, 300);
  };
  for (const b of document.querySelectorAll('.fs')) b.addEventListener('click', go);
}
$('#cargoBtn').addEventListener('click', openCargo);

window.__sd = { get S() { return S; }, R, touch, dock, openMap, openCargo, closeAll, GL };

// ── 標題畫面 ──────────────────────────────────
const saved = migrate(store.load());
if (saved) { S = saved; $('#btnContinue').hidden = false; }
$('#btnContinue').addEventListener('click', () => start(false));
$('#btnNew').addEventListener('click', () => {
  if (saved && !$('#btnNew').dataset.confirm) { $('#btnNew').dataset.confirm = 1; $('#btnNew').textContent = '再按一次：覆蓋存檔'; return; }
  start(true);
});
addEventListener('beforeunload', () => { if (S && !S._demo && R.mode !== 'title') store.save(S); });
document.addEventListener('visibilitychange', () => { if (document.hidden && S && !S._demo && R.mode !== 'title') store.save(S); });

if (!S) S = { seed: 7, mined: {}, salvaged: {}, disc: {}, ship: { x: 2000, y: 2000, h: 0, vx: 0, vy: 0, vh: 0, q: [0, 0, 0, 1] }, _demo: 1 };
stats = shipStats(S.up || { engine: 1, tank: 1, o2: 1, hull: 1, cargo: 1, laser: 1 });
$('#loading').remove();
requestAnimationFrame(frame);
