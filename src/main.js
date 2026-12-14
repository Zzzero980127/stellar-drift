// 星海漂流者 — 主程式
import { TAU, clamp, lerp, dist, angDiff, mulberry32, range, rgba, fmt } from './util.js';
import { GOODS, GOOD_KEYS, STATION_TYPES, UPGRADES, MAX_LV, upCost, shipStats, PLANET_TYPES } from './data.js';
import { SECTOR, getSector, nearbySectors, sectorOf, danger } from './world.js';
import { nebulaTile, starTile, planetSprite, asteroidSprite, wreckSprite, drawShip, drawDrone, drawStation } from './art.js';
import { Sfx } from './audio.js';
import { initControls } from './controls.js';

const $ = (s) => document.querySelector(s);
const cv = $('#cv'), g = cv.getContext('2d');
const radar = $('#radar'), rg = radar.getContext('2d');
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
if (isTouch) { document.body.classList.add('touch'); radar.classList.add('ctl'); }

let W = 0, H = 0, DPR = 1;
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, isTouch ? 1.75 : 2);
  W = innerWidth; H = innerHeight;
  cv.width = W * DPR; cv.height = H * DPR;
  const rs = radar.clientWidth || 170;
  radar.width = rs * DPR; radar.height = rs * DPR;
}
addEventListener('resize', resize); resize();

// ── 存檔 ──────────────────────────────────────
const SAVE_KEY = 'stellar-drift-save-v1';
const store = {
  load() { try { return JSON.parse(localStorage.getItem(SAVE_KEY)); } catch { return null; } },
  save(s) { try { localStorage.setItem(SAVE_KEY, JSON.stringify(s)); } catch {} },
};

let S = null; // 存檔狀態
let stats = null;
function newState() {
  const seed = (Math.random() * 1e9) | 0;
  const home = getSector(0, 0, seed).stations[0];
  const up = { engine: 1, tank: 1, o2: 1, hull: 1, cargo: 1, laser: 1 };
  const st = shipStats(up);
  return {
    v: 1, seed, credits: 400, time: 0,
    ship: { x: home.x + 180, y: home.y + 60, vx: 0, vy: 0, a: 0, hull: st.maxHull, fuel: st.maxFuel, o2: st.maxO2 },
    up, cargo: {}, mined: {}, salvaged: {}, killed: {}, disc: {}, visited: { '0,0': 1 }, market: {}, home: home.id,
    stat: { earned: 0, dist: 0 },
  };
}

// ── 執行期狀態 ────────────────────────────────
const R = {
  mode: 'title', cam: { x: 0, y: 0 }, zoom: 1, t: 0,
  parts: [], bullets: [], pickups: [], drones: new Map(),
  docked: null, nearSt: null, nearWreck: null, scan: null, laser: null, flame: 0, boosting: false,
  lastSector: '', warnT: {}, radarRange: 3200, saveT: 0, hit: 0, shake: 0,
};
const keys = new Set();
const touch = { jx: 0, jy: 0, fire: false, boost: false };

// ── 美術資源 ──────────────────────────────────
let BG = null;
const spr = new Map(); // id -> canvas
const sprQueue = [];
const PQ = 0.62; // 行星貼圖解析度比例
function getSprite(id, make) {
  let c = spr.get(id);
  if (c === undefined) { spr.set(id, null); sprQueue.push([id, make]); c = null; }
  return c;
}
function processSprites(budgetMs) {
  const t0 = performance.now();
  while (sprQueue.length && performance.now() - t0 < budgetMs) {
    const [id, make] = sprQueue.shift();
    spr.set(id, make());
  }
  if (spr.size > 700) { for (const [k] of spr) { if (k[0] === 'a') spr.delete(k); } }
}
function asteroidImg(a) {
  let c = spr.get(a.id);
  if (!c) { c = asteroidSprite(a); spr.set(a.id, c); }
  return c;
}

function buildBG() {
  BG = {
    neb: [
      { img: nebulaTile(11, 384, ['#2a7f8f', '#8a2f6a', '#ff9a6a']), par: 0.04, sc: 4.2, a: 0.85 },
      { img: nebulaTile(57, 384, ['#4a2a9a', '#1f8a8a', '#ffd0a0']), par: 0.09, sc: 3.2, a: 0.55 },
    ],
    stars: [
      { img: starTile(3, 1024, 700, 1.1, false), par: 0.12 },
      { img: starTile(5, 1024, 260, 1.7, false), par: 0.25 },
      { img: starTile(9, 1024, 55, 2.4, true), par: 0.45 },
    ],
  };
}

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
  while (box.children.length > 4) box.firstChild.remove();
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 450); }, 3200);
}
function warnOnce(key, text, every = 8, color = '#ff4a5e') {
  if ((R.warnT[key] || -99) + every < R.t) { R.warnT[key] = R.t; toast(text, color); Sfx.warn(); }
}
function burst(x, y, n, col, spd = 180, life = 0.8, size = 3) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * TAU, s = Math.random() * spd;
    R.parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: life * (0.5 + Math.random() * 0.7), max: life, col, size: size * (0.5 + Math.random()) });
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
function sellPrice(st, k) {
  const f = STATION_TYPES[st.type].f[k] ?? 1;
  const noise = 0.92 + (((st.x * 7 + st.y * 13 + k.length * 101) % 100) / 100) * 0.16;
  return Math.max(1, Math.round(GOODS[k].base * f * noise * 0.94 * (1 - pressure(st, k))));
}
function buyPrice(st, k) {
  const f = STATION_TYPES[st.type].f[k] ?? 1;
  if (k === 'relic' || f > 1.15) return null;
  const noise = 0.92 + (((st.x * 7 + st.y * 13 + k.length * 101) % 100) / 100) * 0.16;
  return Math.round(GOODS[k].base * f * noise * 1.08);
}
function sell(st, k, n) {
  n = Math.min(n, S.cargo[k] || 0);
  let total = 0;
  for (let i = 0; i < n; i++) {
    total += sellPrice(st, k);
    const m = (S.market[st.id] ||= {});
    const p = pressure(st, k);
    m[k] = { p: Math.min(0.45, p + 0.012), t: S.time };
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
  R.cam.x = S.ship.x; R.cam.y = S.ship.y;
  R.drones.clear(); R.pickups = []; R.bullets = []; R.parts = [];
  R.mode = 'play';
  document.body.classList.add('playing');
  $('#title').hidden = true;
  Sfx.init();
  store.save(S);
  const sec = getSector(...sectorOf(S.ship.x, S.ship.y), S.seed);
  R.lastSector = sec.key;
  toast(fresh ? '歡迎來到曙光貿易港。去小行星帶採礦，再回來賣掉吧。' : `歡迎回來，指揮官。目前位於 ${sec.name}`, '#5ce1c6');
}

// ── 輸入 ──────────────────────────────────────
addEventListener('keydown', (e) => {
  if (e.repeat) { keys.add(e.code); return; }
  keys.add(e.code);
  if (R.mode === 'title' || R.mode === 'dead') return;
  if (e.code === 'Escape') { closeAll(); return; }
  if (R.mode === 'play') {
    if (e.code === 'KeyE' || e.code === 'Enter') act();
    if (e.code === 'KeyM') openMap();
    if (e.code === 'KeyC' || e.code === 'Tab') { e.preventDefault(); openCargo(); }
    if (e.code === 'KeyR') useItem('ice');
    if (e.code === 'KeyF') useItem('fuelcell');
    if (e.code === 'KeyH') useItem('medical');
  } else if (R.mode === 'map' && e.code === 'KeyM') closeAll();
  else if (R.mode === 'cargo' && (e.code === 'KeyC' || e.code === 'Tab')) { e.preventDefault(); closeAll(); }
  if (e.code === 'Space') e.preventDefault();
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

// 觸控操控（浮動搖桿與自訂按鍵）
const CTL = initControls({
  touch,
  controls: {
    fire: { el: $('#bFire'), label: '採礦', def: { x: 0.9, y: 0.78, s: 0.3 } },
    boost: { el: $('#bBoost'), label: '加速', def: { x: 0.74, y: 0.84, s: 0.22 } },
    act: { el: $('#bAct'), label: '停靠', def: { x: 0.74, y: 0.55, s: 0.22 } },
    ...(isTouch ? { radar: { el: radar, label: '雷達', def: { x: 0.92, y: 0.36, s: 0.34 } } } : {}),
  },
  onLayout() { const rs = radar.clientWidth; if (rs && radar.width !== Math.round(rs * DPR)) { radar.width = radar.height = Math.round(rs * DPR); } },
  holds: { fire: 'fire', boost: 'boost' },
  onEditChange(on) {
    if (on) { R.prevMode = R.mode; R.mode = 'edit'; Sfx.engine(0); Sfx.laser(false); $('#bAct').textContent = '停靠'; }
    else R.mode = R.prevMode === 'title' ? 'title' : 'play';
  },
});
$('#bAct').addEventListener('click', () => { if (!CTL.editing) act(); });
$('#ctlBtn').addEventListener('click', () => CTL.open());
// 點雷達切換偵測範圍
radar.addEventListener('click', () => {
  if (CTL.editing) return;
  const r = [1600, 3200, 6400], i = (r.indexOf(R.radarRange) + 1) % r.length;
  R.radarRange = r[i]; toast(`雷達範圍：${['近', '中', '遠'][i]}（${r[i] / 1000}k）`, '#5ce1c6');
});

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
  burst(w.x, w.y, 30, '#ffd36e', 120, 1);
  Sfx.coin();
  toast(`打撈完成：${got.join('、') || '貨艙已滿，只取回'} ₡${cr}`, '#ffd36e');
}

// ── 主迴圈 ────────────────────────────────────
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  R.t += dt;
  processSprites(R.mode === 'play' ? 6 : 30);
  if (R.mode === 'play') update(dt);
  else if (R.mode === 'title') { R.cam.x += 22 * dt; R.cam.y += 8 * dt; R.zoom = clamp(Math.min(W, H) / 820, 0.55, 1.05); }
  render(dt);
  if (R.mode === 'map') drawMap();
  requestAnimationFrame(frame);
}

function update(dt) {
  S.time += dt;
  const sh = S.ship;
  const secs = nearbySectors(sh.x, sh.y, S.seed, 1);

  // 操控
  const left = keys.has('KeyA') || keys.has('ArrowLeft'), right = keys.has('KeyD') || keys.has('ArrowRight');
  const up = keys.has('KeyW') || keys.has('ArrowUp'), down = keys.has('KeyS') || keys.has('ArrowDown');
  let thrust = 0, brake = down;
  if (left) sh.a -= stats.turn * dt;
  if (right) sh.a += stats.turn * dt;
  if (up) thrust = 1;
  const jm = Math.hypot(touch.jx, touch.jy);
  if (jm > 0.18) {
    const ta = Math.atan2(touch.jy, touch.jx), d = angDiff(sh.a, ta);
    sh.a += clamp(d, -stats.turn * 1.25 * dt, stats.turn * 1.25 * dt);
    if (Math.abs(d) < 1.3) thrust = Math.max(thrust, clamp((jm - 0.18) / 0.7, 0, 1));
  }
  R.boosting = (keys.has('ShiftLeft') || keys.has('ShiftRight') || touch.boost) && thrust > 0 && sh.fuel > 0;
  if (sh.fuel <= 0) { thrust = 0; brake = false; warnOnce('nofuel', '燃料耗盡！使用燃料電池（F）或等待漂流…', 10); }
  const acc = stats.thrust * thrust * (R.boosting ? 1.8 : 1);
  sh.vx += Math.cos(sh.a) * acc * dt; sh.vy += Math.sin(sh.a) * acc * dt;
  if (brake) { const k = Math.max(0, 1 - 2.2 * dt); sh.vx *= k; sh.vy *= k; sh.fuel -= 0.6 * dt; }
  sh.fuel = Math.max(0, sh.fuel - thrust * (R.boosting ? 3.6 : 0.9) * dt);
  const damp = 1 - 0.18 * dt; sh.vx *= damp; sh.vy *= damp;
  const sp = Math.hypot(sh.vx, sh.vy), maxS = stats.maxSpeed * (R.boosting ? 1.6 : 1);
  if (sp > maxS) { const k = lerp(1, maxS / sp, Math.min(1, dt * 3)); sh.vx *= k; sh.vy *= k; }
  sh.x += sh.vx * dt; sh.y += sh.vy * dt;
  S.stat.dist += sp * dt;
  R.flame = lerp(R.flame, thrust, Math.min(1, dt * 10));
  Sfx.engine(R.flame, R.boosting);
  if (thrust > 0.1 && Math.random() < 0.9) {
    const bx = sh.x - Math.cos(sh.a) * 22, by = sh.y - Math.sin(sh.a) * 22;
    R.parts.push({ x: bx + range(Math.random, -4, 4), y: by + range(Math.random, -4, 4), vx: sh.vx * 0.6 - Math.cos(sh.a) * 120, vy: sh.vy * 0.6 - Math.sin(sh.a) * 120, life: 0.5, max: 0.5, col: R.boosting ? '#ff9a5a' : '#5ce1c6', size: 2.6 });
  }

  // 生存
  sh.o2 -= stats.o2Drain * dt;
  if (sh.o2 < stats.maxO2 * 0.25) warnOnce('o2', '氧氣偏低！回到太空站補給，或電解冰晶（R）', 12);
  if (sh.fuel < stats.maxFuel * 0.2 && sh.fuel > 0) warnOnce('fuel', '燃料偏低', 15, '#ffb057');
  if (sh.hull < stats.maxHull * 0.3) warnOnce('hull', '船體嚴重受損！', 12);

  // 碰撞：小行星
  for (const sec of secs) {
    for (const a of sec.asteroids) {
      if (S.mined[a.id]) continue;
      a.rot += a.spin * dt;
      const dx = sh.x - a.x, dy = sh.y - a.y, d = Math.hypot(dx, dy), rr = a.r * 0.82 + 14;
      if (d < rr && d > 0) {
        const nx = dx / d, ny = dy / d, vn = sh.vx * nx + sh.vy * ny;
        sh.x = a.x + nx * rr; sh.y = a.y + ny * rr;
        if (vn < 0) {
          sh.vx -= 1.6 * vn * nx; sh.vy -= 1.6 * vn * ny;
          if (-vn > 90) { damage((-vn - 90) * 0.12); burst(sh.x - nx * 14, sh.y - ny * 14, 12, '#c9a68a', 120, 0.6); Sfx.hit(); }
        }
      }
    }
    // 恆星輻射
    if (sec.star) {
      const st = sec.star, d = dist(sh.x, sh.y, st.x, st.y);
      if (d < st.r * 2.6) {
        const k = 1 - d / (st.r * 2.6);
        damage(k * k * 30 * dt, true);
        warnOnce('heat', '過熱警告：離恆星太近了！', 6, '#ffb057');
      }
    }
    for (const p of sec.planets) {
      const dx = sh.x - p.x, dy = sh.y - p.y, d = Math.hypot(dx, dy), rr = p.r + 12;
      if (d < rr) {
        const nx = dx / d, ny = dy / d, vn = sh.vx * nx + sh.vy * ny;
        sh.x = p.x + nx * rr; sh.y = p.y + ny * rr;
        if (vn < 0) { sh.vx -= 1.5 * vn * nx; sh.vy -= 1.5 * vn * ny; if (-vn > 120) damage((-vn - 120) * 0.1); }
      }
    }
  }

  // 雷射採礦
  R.laser = null;
  const firing = keys.has('Space') || touch.fire;
  if (firing && sh.fuel > 0) {
    let best = null, bd = 1e9;
    const consider = (o, r, kind) => {
      const d = dist(sh.x, sh.y, o.x, o.y) - r;
      if (d > stats.laserRange) return;
      const ad = Math.abs(angDiff(sh.a, Math.atan2(o.y - sh.y, o.x - sh.x)));
      if (ad > 0.75 && d > 60) return;
      const score = d + ad * 200 - (kind === 'drone' ? 300 : 0);
      if (score < bd) { bd = score; best = { o, kind, r }; }
    };
    for (const dr of R.drones.values()) consider(dr, 14, 'drone');
    for (const sec of secs) for (const a of sec.asteroids) if (!S.mined[a.id]) consider(a, a.r * 0.8, 'ast');
    sh.fuel = Math.max(0, sh.fuel - 0.25 * dt);
    if (best) {
      const o = best.o, ang = Math.atan2(o.y - sh.y, o.x - sh.x);
      const hx = o.x - Math.cos(ang) * best.r, hy = o.y - Math.sin(ang) * best.r;
      R.laser = { x: hx, y: hy, hit: true };
      o.hp -= stats.laserDps * dt; o.hit = 0.08;
      if (Math.random() < 0.6) burst(hx, hy, 1, best.kind === 'drone' ? '#ff4a5e' : GOODS[o.ore].color, 140, 0.4, 2.4);
      if (o.hp <= 0) best.kind === 'drone' ? killDrone(o) : breakAsteroid(o);
    } else {
      R.laser = { x: sh.x + Math.cos(sh.a) * stats.laserRange * 0.6, y: sh.y + Math.sin(sh.a) * stats.laserRange * 0.6, hit: false };
    }
  }
  Sfx.laser(!!R.laser);

  // 掉落物
  for (let i = R.pickups.length - 1; i >= 0; i--) {
    const p = R.pickups[i];
    p.life -= dt;
    const d = dist(sh.x, sh.y, p.x, p.y);
    if (d < 280) {
      const k = (1 - d / 280) * 900 * dt;
      p.vx += ((sh.x - p.x) / d) * k; p.vy += ((sh.y - p.y) / d) * k;
    }
    p.vx *= 1 - 2 * dt; p.vy *= 1 - 2 * dt;
    p.x += p.vx * dt; p.y += p.vy * dt;
    if (d < 26) {
      if (p.k === 'cr') { S.credits += p.n; Sfx.blip(); R.pickups.splice(i, 1); continue; }
      if (addCargo(p.k, 1)) { Sfx.blip(); R.pickups.splice(i, 1); continue; }
      warnOnce('full', '貨艙已滿！回太空站販售貨物', 6, '#ffb057');
    }
    if (p.life <= 0) R.pickups.splice(i, 1);
  }

  updateDrones(dt, secs);

  // 子彈
  for (let i = R.bullets.length - 1; i >= 0; i--) {
    const b = R.bullets[i];
    b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
    if (dist(b.x, b.y, sh.x, sh.y) < 18) { damage(b.dmg); burst(b.x, b.y, 8, '#ff4a5e', 120, 0.4); Sfx.hit(); R.bullets.splice(i, 1); continue; }
    if (b.life <= 0) R.bullets.splice(i, 1);
  }

  // 粒子
  for (let i = R.parts.length - 1; i >= 0; i--) {
    const p = R.parts[i];
    p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 1 - 1.5 * dt; p.vy *= 1 - 1.5 * dt; p.life -= dt;
    if (p.life <= 0) R.parts.splice(i, 1);
  }
  if (R.parts.length > 900) R.parts.splice(0, R.parts.length - 900);

  // 太空站、殘骸、掃描
  R.nearSt = null; R.nearWreck = null;
  let scanT = null, scanD = 1e9;
  for (const sec of secs) {
    for (const st of sec.stations) {
      const d = dist(sh.x, sh.y, st.x, st.y);
      if (d < st.r + 160) R.nearSt = { st, ok: sp < 220 };
    }
    for (const w of sec.wrecks) if (!S.salvaged[w.id] && dist(sh.x, sh.y, w.x, w.y) < 150) R.nearWreck = w;
    for (const p of sec.planets) {
      if (S.disc[p.id]) continue;
      const d = dist(sh.x, sh.y, p.x, p.y) - p.r;
      if (d < 520 && d < scanD) { scanD = d; scanT = { id: p.id, name: p.name, kind: PLANET_TYPES[p.type].name, value: PLANET_TYPES[p.type].data }; }
    }
    if (sec.star && !S.disc[sec.star.id]) {
      const d = dist(sh.x, sh.y, sec.star.x, sec.star.y) - sec.star.r;
      if (d < 1100 && d < scanD) { scanD = d; scanT = { id: sec.star.id, name: sec.star.name + ' 主星', kind: '恆星', value: 70 }; }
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

  // 區域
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

  // 相機
  R.cam.x += (sh.x + sh.vx * 0.35 - R.cam.x) * Math.min(1, dt * 4);
  R.cam.y += (sh.y + sh.vy * 0.35 - R.cam.y) * Math.min(1, dt * 4);
  const base = clamp(Math.min(W, H) / 820, 0.5, 1.05);
  R.zoom = lerp(R.zoom, base * (1 - Math.min(sp / stats.maxSpeed, 1.5) * 0.1), Math.min(1, dt * 2));
  R.hit = Math.max(0, R.hit - dt); R.shake = Math.max(0, R.shake - dt * 30);

  // 死亡
  if (sh.hull <= 0) die('船體毀損', '你的飛船在星海中化為碎片。');
  else if (sh.o2 <= 0) die('氧氣耗盡', '維生系統停止運作，你失去了意識。');

  R.saveT += dt;
  if (R.saveT > 12) { R.saveT = 0; store.save(S); }
  updateHud();
}

function damage(n, quiet) {
  S.ship.hull -= n;
  if (!quiet) { R.hit = 0.25; R.shake = Math.min(14, R.shake + n * 0.8); }
}

function breakAsteroid(a) {
  S.mined[a.id] = 1;
  burst(a.x, a.y, 40, '#b8a89a', 220, 1.1, 3.5);
  burst(a.x, a.y, 14, GOODS[a.ore].color, 160, 1.2, 3);
  const n = Math.max(1, Math.round(a.r / 10));
  for (let i = 0; i < n; i++) {
    const ang = Math.random() * TAU, s = 40 + Math.random() * 90;
    R.pickups.push({ x: a.x, y: a.y, vx: Math.cos(ang) * s, vy: Math.sin(ang) * s, k: a.ore, life: 60 });
  }
  if (a.ore !== 'crystal' && Math.random() < 0.04 + danger(...sectorOf(a.x, a.y)) * 0.01) R.pickups.push({ x: a.x, y: a.y, vx: 30, vy: -30, k: 'crystal', life: 60 });
  Sfx.boom(0.6);
}

// ── 無人機 ────────────────────────────────────
function updateDrones(dt, secs) {
  const sh = S.ship, alive = new Set();
  for (const sec of secs) for (const d of sec.drones) {
    alive.add(d.id);
    const k = S.killed[d.id];
    if (k != null && S.time - k < 360) continue;
    if (!R.drones.has(d.id)) R.drones.set(d.id, { id: d.id, x: d.hx, y: d.hy, vx: 0, vy: 0, hx: d.hx, hy: d.hy, lvl: d.lvl, hp: 30 + d.lvl * 18, cool: 1 + Math.random() * 2, hit: 0, ph: Math.random() * TAU });
  }
  for (const [id, dr] of R.drones) {
    if (!alive.has(id)) { R.drones.delete(id); continue; }
    dr.hit = Math.max(0, dr.hit - dt);
    const d = dist(dr.x, dr.y, sh.x, sh.y);
    let tx, ty;
    if (d < 1000) {
      dr.ph += dt * 0.8;
      tx = sh.x + Math.cos(dr.ph) * 280; ty = sh.y + Math.sin(dr.ph) * 280;
      dr.cool -= dt;
      if (dr.cool <= 0 && d < 750) {
        dr.cool = Math.max(0.6, 1.6 - dr.lvl * 0.2);
        const lead = d / 520;
        const ax = sh.x + sh.vx * lead - dr.x, ay = sh.y + sh.vy * lead - dr.y, al = Math.hypot(ax, ay);
        R.bullets.push({ x: dr.x, y: dr.y, vx: (ax / al) * 520, vy: (ay / al) * 520, life: 2.2, dmg: 4 + dr.lvl * 2 });
        Sfx.zap();
      }
    } else { dr.ph += dt * 0.3; tx = dr.hx + Math.cos(dr.ph) * 160; ty = dr.hy + Math.sin(dr.ph) * 160; }
    const ax = tx - dr.x, ay = ty - dr.y, al = Math.hypot(ax, ay) || 1;
    const acc = 260 + dr.lvl * 30;
    dr.vx += (ax / al) * acc * dt; dr.vy += (ay / al) * acc * dt;
    const s = Math.hypot(dr.vx, dr.vy), mx = 300 + dr.lvl * 40;
    if (s > mx) { dr.vx *= mx / s; dr.vy *= mx / s; }
    dr.x += dr.vx * dt; dr.y += dr.vy * dt;
  }
}
function killDrone(dr) {
  S.killed[dr.id] = S.time;
  R.drones.delete(dr.id);
  burst(dr.x, dr.y, 50, '#ff4a5e', 260, 1, 3); burst(dr.x, dr.y, 20, '#ffd36e', 160, 0.8, 2);
  const n = 1 + Math.floor(Math.random() * 3);
  for (let i = 0; i < n; i++) R.pickups.push({ x: dr.x, y: dr.y, vx: range(Math.random, -80, 80), vy: range(Math.random, -80, 80), k: 'parts', life: 60 });
  R.pickups.push({ x: dr.x, y: dr.y, vx: 0, vy: 0, k: 'cr', n: 30 + dr.lvl * 25, life: 60 });
  Sfx.boom(1);
  toast('擊落掠奪無人機', '#ff7a59');
}

// ── 死亡與重生 ────────────────────────────────
function die(title, text) {
  R.mode = 'dead';
  burst(S.ship.x, S.ship.y, 120, '#ff9a5a', 300, 1.6, 4);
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
  Object.assign(S.ship, { x: home.x + 180, y: home.y + 60, vx: 0, vy: 0, hull: stats.maxHull, fuel: stats.maxFuel, o2: stats.maxO2 });
  R.cam.x = S.ship.x; R.cam.y = S.ship.y; R.pickups = []; R.bullets = []; R.drones.clear();
  $('#dead').hidden = true; R.mode = 'play'; store.save(S);
});

// ── 繪圖 ──────────────────────────────────────
function render() {
  g.setTransform(DPR, 0, 0, DPR, 0, 0);
  g.fillStyle = '#0a0714'; g.fillRect(0, 0, W, H);
  const cam = R.cam;
  // 背景星雲與星空
  for (const L of [...BG.neb, ...BG.stars]) {
    const sc = L.sc || 1, tw = L.img.width * sc;
    const ox = -((cam.x * L.par) % tw + tw) % tw, oy = -((cam.y * L.par) % tw + tw) % tw;
    g.globalAlpha = L.a ?? 1;
    for (let x = ox; x < W; x += tw) for (let y = oy; y < H; y += tw) g.drawImage(L.img, x, y, tw, tw);
  }
  g.globalAlpha = 1;
  if (!S) return;

  const z = R.zoom;
  const shx = R.shake ? (Math.random() - 0.5) * R.shake : 0, shy = R.shake ? (Math.random() - 0.5) * R.shake : 0;
  g.setTransform(DPR * z, 0, 0, DPR * z, DPR * (W / 2 + shx - cam.x * z), DPR * (H / 2 + shy - cam.y * z));
  const vw = W / z / 2 + 300, vh = H / z / 2 + 300;
  const vis = (x, y, r) => Math.abs(x - cam.x) < vw + r && Math.abs(y - cam.y) < vh + r;
  const secs = nearbySectors(cam.x, cam.y, S.seed, 1);
  const t = R.t;

  // 恆星
  for (const sec of secs) {
    const st = sec.star;
    if (!st || !vis(st.x, st.y, st.r * 8)) continue;
    g.save(); g.globalCompositeOperation = 'lighter';
    let gr = g.createRadialGradient(st.x, st.y, 0, st.x, st.y, st.r * 8);
    gr.addColorStop(0, rgba(st.glow, 0.32)); gr.addColorStop(0.2, rgba(st.glow, 0.1)); gr.addColorStop(1, rgba(st.glow, 0));
    g.fillStyle = gr; g.beginPath(); g.arc(st.x, st.y, st.r * 8, 0, TAU); g.fill();
    g.globalCompositeOperation = 'source-over';
    gr = g.createRadialGradient(st.x - st.r * 0.15, st.y - st.r * 0.15, st.r * 0.1, st.x, st.y, st.r);
    gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.45, st.core); gr.addColorStop(1, st.glow);
    g.fillStyle = gr; g.beginPath(); g.arc(st.x, st.y, st.r, 0, TAU); g.fill();
    // 日冕
    gr = g.createRadialGradient(st.x, st.y, st.r * 0.95, st.x, st.y, st.r * 1.9);
    gr.addColorStop(0, rgba(st.core, 0.55)); gr.addColorStop(0.3, rgba(st.glow, 0.25)); gr.addColorStop(1, rgba(st.glow, 0));
    g.fillStyle = gr; g.beginPath(); g.arc(st.x, st.y, st.r * 1.9, 0, TAU); g.fill();
    // 光芒
    g.globalAlpha = 0.14;
    for (let i = 0; i < 6; i++) {
      const a = i * (TAU / 6) + t * 0.03, L = st.r * (3.5 + Math.sin(t + i) * 0.4);
      const lg = g.createLinearGradient(st.x, st.y, st.x + Math.cos(a) * L, st.y + Math.sin(a) * L);
      lg.addColorStop(0, st.core); lg.addColorStop(1, rgba(st.glow, 0));
      g.strokeStyle = lg; g.lineWidth = 6; g.beginPath(); g.moveTo(st.x, st.y); g.lineTo(st.x + Math.cos(a) * L, st.y + Math.sin(a) * L); g.stroke();
    }
    g.restore();
  }
  // 行星
  for (const sec of secs) for (const p of sec.planets) {
    if (!vis(p.x, p.y, p.r * 2.4)) continue;
    const img = getSprite(p.id, () => planetSprite({ ...p, r: p.r * PQ }));
    if (img) { const s = img.width / PQ; g.drawImage(img, p.x - s / 2, p.y - s / 2, s, s); }
    else { g.fillStyle = PLANET_TYPES[p.type].pal[1]; g.beginPath(); g.arc(p.x, p.y, p.r, 0, TAU); g.fill(); }
  }
  // 殘骸
  for (const sec of secs) for (const w of sec.wrecks) {
    if (!vis(w.x, w.y, 120)) continue;
    const img = getSprite(w.id, () => wreckSprite(w));
    if (!img) continue;
    g.save(); g.translate(w.x, w.y); g.rotate(w.rot + t * 0.03);
    g.globalAlpha = S.salvaged[w.id] ? 0.45 : 1;
    g.drawImage(img, -100, -100); g.restore();
    if (!S.salvaged[w.id]) {
      g.save(); g.globalCompositeOperation = 'lighter';
      g.strokeStyle = rgba('#ffd36e', 0.35 + Math.sin(t * 3) * 0.2); g.lineWidth = 2; g.setLineDash([10, 12]);
      g.beginPath(); g.arc(w.x, w.y, 110, t * 0.4, t * 0.4 + TAU); g.stroke(); g.restore();
    }
  }
  // 太空站
  for (const sec of secs) for (const st of sec.stations) {
    if (!vis(st.x, st.y, 200)) continue;
    g.save(); g.translate(st.x, st.y); drawStation(g, st, t, STATION_TYPES[st.type].color); g.restore();
  }
  // 小行星
  for (const sec of secs) for (const a of sec.asteroids) {
    if (S.mined[a.id] || !vis(a.x, a.y, a.r)) continue;
    const img = asteroidImg(a), s = img.width;
    g.save(); g.translate(a.x, a.y); g.rotate(a.rot);
    g.drawImage(img, -s / 2, -s / 2);
    if (a.hit > 0) { a.hit -= 0.016; g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.25; g.drawImage(img, -s / 2, -s / 2); }
    g.restore();
    if (a.hp < a.maxHp) {
      g.fillStyle = 'rgba(0,0,0,.5)'; g.fillRect(a.x - 20, a.y - a.r - 14, 40, 4);
      g.fillStyle = GOODS[a.ore].color; g.fillRect(a.x - 20, a.y - a.r - 14, 40 * Math.max(0, a.hp / a.maxHp), 4);
    }
  }
  // 掉落物
  g.save(); g.globalCompositeOperation = 'lighter';
  for (const p of R.pickups) {
    if (!vis(p.x, p.y, 20)) continue;
    const col = p.k === 'cr' ? '#ffd36e' : GOODS[p.k].color, s = 5 + Math.sin(t * 6 + p.x) * 1;
    const gr = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, 16); gr.addColorStop(0, rgba(col, 0.7)); gr.addColorStop(1, rgba(col, 0));
    g.fillStyle = gr; g.beginPath(); g.arc(p.x, p.y, 16, 0, TAU); g.fill();
    g.fillStyle = col; g.beginPath(); g.moveTo(p.x, p.y - s); g.lineTo(p.x + s * 0.7, p.y); g.lineTo(p.x, p.y + s); g.lineTo(p.x - s * 0.7, p.y); g.fill();
  }
  // 子彈
  for (const b of R.bullets) {
    const gr = g.createRadialGradient(b.x, b.y, 0, b.x, b.y, 10); gr.addColorStop(0, '#fff'); gr.addColorStop(0.4, '#ff4a5e'); gr.addColorStop(1, 'rgba(255,74,94,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(b.x, b.y, 10, 0, TAU); g.fill();
  }
  g.restore();
  // 無人機
  for (const dr of R.drones.values()) {
    if (!vis(dr.x, dr.y, 30)) continue;
    g.save(); g.translate(dr.x, dr.y); drawDrone(g, t + dr.ph, dr.hit); g.restore();
  }
  // 雷射
  const sh = S.ship;
  if (R.laser && R.mode === 'play') {
    const nx = sh.x + Math.cos(sh.a) * 24, ny = sh.y + Math.sin(sh.a) * 24;
    g.save(); g.globalCompositeOperation = 'lighter'; g.lineCap = 'round';
    const w = 1 + Math.random() * 0.6;
    g.strokeStyle = 'rgba(255,122,89,0.35)'; g.lineWidth = 12 * w; g.beginPath(); g.moveTo(nx, ny); g.lineTo(R.laser.x, R.laser.y); g.stroke();
    g.strokeStyle = 'rgba(255,200,170,0.9)'; g.lineWidth = 3 * w; g.stroke();
    if (R.laser.hit) {
      const gr = g.createRadialGradient(R.laser.x, R.laser.y, 0, R.laser.x, R.laser.y, 26); gr.addColorStop(0, '#fff'); gr.addColorStop(0.3, 'rgba(255,122,89,0.8)'); gr.addColorStop(1, 'rgba(255,122,89,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(R.laser.x, R.laser.y, 26, 0, TAU); g.fill();
    }
    g.restore();
  }
  // 粒子
  g.save(); g.globalCompositeOperation = 'lighter';
  for (const p of R.parts) {
    const k = p.life / p.max;
    g.globalAlpha = k; g.fillStyle = p.col;
    g.beginPath(); g.arc(p.x, p.y, p.size * (0.4 + k * 0.6), 0, TAU); g.fill();
  }
  g.restore();
  // 玩家
  if (R.mode !== 'dead' && R.mode !== 'title') {
    g.save(); g.translate(sh.x, sh.y); g.rotate(sh.a);
    g.save(); g.globalCompositeOperation = 'lighter';
    const gl = g.createRadialGradient(0, 0, 0, 0, 0, 60); gl.addColorStop(0, 'rgba(92,225,198,0.12)'); gl.addColorStop(1, 'rgba(92,225,198,0)');
    g.fillStyle = gl; g.beginPath(); g.arc(0, 0, 60, 0, TAU); g.fill(); g.restore();
    drawShip(g, R.flame, R.boosting, t);
    if (R.hit > 0) { g.globalAlpha = R.hit * 2; g.fillStyle = '#ff4a5e'; g.beginPath(); g.arc(0, 0, 28, 0, TAU); g.fill(); }
    g.restore();
  }

  // 標籤（螢幕座標）
  g.setTransform(DPR, 0, 0, DPR, 0, 0);
  const toS = (x, y) => [W / 2 + (x - cam.x) * z, H / 2 + (y - cam.y) * z];
  g.textAlign = 'center'; g.font = '500 13px "Noto Sans TC", sans-serif';
  for (const sec of secs) {
    for (const st of sec.stations) if (vis(st.x, st.y, 0)) {
      const [x, y] = toS(st.x, st.y + 120);
      label(st.name, STATION_TYPES[st.type].name, x, y, STATION_TYPES[st.type].color);
    }
    for (const p of sec.planets) if (vis(p.x, p.y, 0)) {
      const [x, y] = toS(p.x, p.y + p.r * 1.3 + 20);
      const d = S.disc[p.id];
      label(d ? p.name : '未知天體', d ? PLANET_TYPES[p.type].name : '靠近以掃描', x, y, d ? '#d8c8ff' : '#8a80a0');
    }
  }
  if (R.mode === 'play') offscreenArrows(secs, toS);
  if (R.mode === 'play' || R.mode === 'map' || R.mode === 'cargo' || R.mode === 'dock' || R.mode === 'edit') drawRadar(secs);
}

function label(a, b, x, y, col) {
  g.globalAlpha = 0.95;
  g.font = '700 14px "Noto Sans TC", sans-serif'; g.fillStyle = '#f3eefa'; g.fillText(a, x, y);
  g.font = '500 12px "Noto Sans TC", sans-serif'; g.fillStyle = col; g.fillText(b, x, y + 17);
  g.globalAlpha = 1;
}

function offscreenArrows(secs, toS) {
  // 指向最近的太空站
  let best = null, bd = 1e9;
  const sh = S.ship;
  for (const sec of nearbySectors(sh.x, sh.y, S.seed, 2)) for (const st of sec.stations) {
    const d = dist(sh.x, sh.y, st.x, st.y);
    if (d < bd) { bd = d; best = st; }
  }
  if (!best) return;
  const [x, y] = toS(best.x, best.y);
  const m = 70;
  if (x > m && x < W - m && y > m && y < H - m) return;
  const cx = W / 2, cy = H / 2, a = Math.atan2(y - cy, x - cx);
  const rx = (W / 2 - m), ry = (H / 2 - m);
  const k = Math.min(rx / Math.abs(Math.cos(a) || 1e-6), ry / Math.abs(Math.sin(a) || 1e-6));
  const px = cx + Math.cos(a) * k, py = cy + Math.sin(a) * k;
  const col = STATION_TYPES[best.type].color;
  g.save(); g.translate(px, py);
  g.save(); g.rotate(a); g.fillStyle = col; g.beginPath(); g.moveTo(14, 0); g.lineTo(-6, -9); g.lineTo(-2, 0); g.lineTo(-6, 9); g.fill(); g.restore();
  g.textAlign = 'center'; g.font = '700 12px "Chakra Petch", sans-serif'; g.fillStyle = col;
  g.fillText(`${best.name} ${(bd / 1000).toFixed(1)}k`, -Math.cos(a) * 30, -Math.sin(a) * 26 + 4);
  g.restore();
}

function drawRadar(secs) {
  if (R.radarRange > 3200) secs = nearbySectors(S.ship.x, S.ship.y, S.seed, 2);
  const s = radar.width, c = s / 2, range_ = R.radarRange, k = (c - 6) / range_;
  rg.setTransform(1, 0, 0, 1, 0, 0);
  rg.clearRect(0, 0, s, s);
  rg.fillStyle = 'rgba(14,9,28,0.72)'; rg.beginPath(); rg.arc(c, c, c - 1, 0, TAU); rg.fill();
  rg.strokeStyle = 'rgba(255,255,255,0.14)'; rg.lineWidth = DPR;
  for (const f of [1, 0.66, 0.33]) { rg.beginPath(); rg.arc(c, c, (c - 2) * f, 0, TAU); rg.stroke(); }
  // 掃描扇
  const sw = R.t * 1.4;
  const gr = rg.createConicGradient ? rg.createConicGradient(sw, c, c) : null;
  if (gr) { gr.addColorStop(0, 'rgba(92,225,198,0.25)'); gr.addColorStop(0.12, 'rgba(92,225,198,0)'); gr.addColorStop(1, 'rgba(92,225,198,0)'); rg.fillStyle = gr; rg.beginPath(); rg.arc(c, c, c - 2, 0, TAU); rg.fill(); }
  const sh = S.ship;
  const P = (x, y) => [c + (x - sh.x) * k, c + (y - sh.y) * k];
  const inR = (x, y) => (x - sh.x) ** 2 + (y - sh.y) ** 2 < range_ * range_;
  const dot = (x, y, r, col) => { if (!inR(x, y)) return; const [px, py] = P(x, y); rg.fillStyle = col; rg.beginPath(); rg.arc(px, py, r * DPR, 0, TAU); rg.fill(); };
  for (const sec of secs) {
    if (sec.star) dot(sec.star.x, sec.star.y, 5, '#ffd27a');
    for (const p of sec.planets) dot(p.x, p.y, 3.5, S.disc[p.id] ? '#d8a8ff' : '#7a6f90');
    for (const a of sec.asteroids) if (!S.mined[a.id]) dot(a.x, a.y, 1.2, a.ore === 'crystal' ? '#d48cff' : 'rgba(200,190,180,.6)');
    for (const w of sec.wrecks) if (!S.salvaged[w.id]) dot(w.x, w.y, 3, '#ffd36e');
    for (const st of sec.stations) if (inR(st.x, st.y)) { const [px, py] = P(st.x, st.y); rg.fillStyle = STATION_TYPES[st.type].color; rg.fillRect(px - 4 * DPR, py - 4 * DPR, 8 * DPR, 8 * DPR); }
  }
  for (const dr of R.drones.values()) dot(dr.x, dr.y, 2.5, '#ff4a5e');
  rg.save(); rg.translate(c, c); rg.rotate(sh.a); rg.fillStyle = '#fff';
  rg.beginPath(); rg.moveTo(7 * DPR, 0); rg.lineTo(-5 * DPR, -4.5 * DPR); rg.lineTo(-3 * DPR, 0); rg.lineTo(-5 * DPR, 4.5 * DPR); rg.fill(); rg.restore();
}

// ── HUD ───────────────────────────────────────
const barEls = {};
document.querySelectorAll('.bar').forEach((b) => (barEls[b.dataset.k] = { el: b, i: b.querySelector('i'), b: b.querySelector('b') }));
let hudCache = '';
function updateHud() {
  const sh = S.ship;
  const vals = { hull: [sh.hull, stats.maxHull], fuel: [sh.fuel, stats.maxFuel], o2: [sh.o2, stats.maxO2] };
  for (const k in vals) {
    const [v, m] = vals[k], e = barEls[k];
    e.i.style.width = clamp((v / m) * 100, 0, 100) + '%';
    e.b.textContent = Math.max(0, Math.ceil(v));
    e.el.classList.toggle('low', v / m < 0.25);
  }
  const sec = getSector(...sectorOf(sh.x, sh.y), S.seed);
  const sp = Math.round(Math.hypot(sh.vx, sh.vy));
  const h = `${S.credits}|${cargoUsed()}|${stats.cargo}|${sec.key}|${sp}`;
  if (h !== hudCache) {
    hudCache = h;
    $('#credits').textContent = '₡ ' + fmt(S.credits);
    $('#cargoBtn').textContent = `貨艙 ${cargoUsed()}/${stats.cargo}`;
    $('#loc').innerHTML = '';
    const s = document.createElement('strong'); s.textContent = sec.name;
    $('#loc').append(s, ` · 速度 ${sp}`);
  }
  // 提示
  let pr = '', actLabel = '';
  if (R.nearSt) { pr = R.nearSt.ok ? `按 <kbd>E</kbd> 停靠 ${R.nearSt.st.name}` : '減速以停靠'; actLabel = R.nearSt.ok ? '停靠' : ''; }
  else if (R.nearWreck) { pr = '按 <kbd>E</kbd> 打撈殘骸'; actLabel = '打撈'; }
  if (isTouch) pr = pr.replace(/按 <kbd>E<\/kbd> /, '');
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
  S.ship.vx = S.ship.vy = 0;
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
  { const L = BG.neb[0], tw = 900; mg.globalAlpha = 0.35; for (let x = 0; x < w; x += tw) for (let y = 0; y < h; y += tw) mg.drawImage(L.img, x, y, tw, tw);
    const st = BG.stars[1].img; mg.globalAlpha = 0.6; for (let x = 0; x < w; x += 1024) for (let y = 0; y < h; y += 1024) mg.drawImage(st, x, y); mg.globalAlpha = 1; }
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
  mg.save(); mg.translate(px, py); mg.rotate(S.ship.a); mg.fillStyle = '#fff';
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
  if (R.docked) { const st = R.docked; S.ship.x = st.x + 200; S.ship.y = st.y + 40; R.docked = null; }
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

window.__sd = { get S() { return S; }, R, dock, openMap, openCargo, closeAll };

// ── 標題畫面 ──────────────────────────────────
const saved = store.load();
if (saved && saved.v === 1) { S = saved; $('#btnContinue').hidden = false; }
$('#btnContinue').addEventListener('click', () => start(false));
$('#btnNew').addEventListener('click', () => {
  if (S && !$('#btnNew').dataset.confirm && saved) { $('#btnNew').dataset.confirm = 1; $('#btnNew').textContent = '再按一次：覆蓋存檔'; return; }
  start(true);
});
addEventListener('beforeunload', () => { if (S && R.mode !== 'title') store.save(S); });
document.addEventListener('visibilitychange', () => { if (document.hidden && S && R.mode !== 'title') store.save(S); });

// 啟動：先讓文字顯示，再生成星雲
$('#btnContinue').disabled = $('#btnNew').disabled = true;
requestAnimationFrame(() => setTimeout(() => {
  buildBG();
  if (!S) { S = null; }
  // 標題畫面用一個展示宇宙
  if (!S) { R.cam.x = 2000; R.cam.y = 2000; }
  else { R.cam.x = S.ship.x - 400; R.cam.y = S.ship.y - 200; }
  $('#loading').remove();
  $('#btnContinue').disabled = $('#btnNew').disabled = false;
  if (!S) { S = { seed: 7, mined: {}, salvaged: {}, disc: {}, ship: { x: 2000, y: 2000, a: 0, vx: 0, vy: 0 }, _demo: 1 }; }
  requestAnimationFrame(frame);
}, 30));

