// 美術：程序生成的星雲、星空、行星、小行星，以及向量繪製的船艦與太空站
import { makePeriodicFbm, makeNoise, fbm, mulberry32, hex, clamp, TAU, range } from './util.js';
import { PLANET_TYPES } from './data.js';

const mk = (w, h = w) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const ss = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// ── 星雲貼圖（無縫） ─────────────────────────────
export function nebulaTile(seed, size, cols) {
  const c = mk(size), g = c.getContext('2d');
  const img = g.createImageData(size, size), D = img.data;
  const P = 4;
  const f1 = makePeriodicFbm(seed, P, 5), f2 = makePeriodicFbm(seed + 17, P, 5), f3 = makePeriodicFbm(seed + 33, P, 4);
  const A = hex(cols[0]), B = hex(cols[1]), C = hex(cols[2]);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = (x / size) * P, v = (y / size) * P;
    const a = ss(0.42, 0.78, f1(u, v));
    const b = ss(0.48, 0.82, f2(u + 1.3, v + 2.1));
    const dust = ss(0.5, 0.7, f3(u * 1.0, v * 1.0));
    const hot = a * b;
    const i = (y * size + x) * 4;
    let r = A[0] * a + B[0] * b + C[0] * hot * 1.5;
    let gg = A[1] * a + B[1] * b + C[1] * hot * 1.5;
    let bb = A[2] * a + B[2] * b + C[2] * hot * 1.5;
    const al = clamp((a * 0.55 + b * 0.5 + hot * 0.4) * (1 - dust * 0.65), 0, 1);
    const m = Math.max(r, gg, bb, 1);
    D[i] = (r / m) * 255; D[i + 1] = (gg / m) * 255; D[i + 2] = (bb / m) * 255; D[i + 3] = al * 200;
  }
  g.putImageData(img, 0, 0);
  // 柔化：以 3×3 平鋪後模糊，避免接縫
  const big = mk(size * 3), bg = big.getContext('2d');
  bg.filter = `blur(${Math.round(size / 90)}px)`;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) bg.drawImage(c, i * size, j * size);
  const out = mk(size);
  out.getContext('2d').drawImage(big, size, size, size, size, 0, 0, size, size);
  return out;
}

// ── 星空貼圖 ─────────────────────────────────
export function starTile(seed, size, count, maxR, bright) {
  const c = mk(size), g = c.getContext('2d'), rng = mulberry32(seed);
  const tints = ['#ffffff', '#ffe9c4', '#c8dcff', '#ffd0d8', '#d6fff4'];
  const dot = (x, y, r, col, a) => {
    for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
      const px = x + ox, py = y + oy;
      if (px < -20 || py < -20 || px > size + 20 || py > size + 20) continue;
      g.globalAlpha = a; g.fillStyle = col; g.beginPath(); g.arc(px, py, r, 0, TAU); g.fill();
      if (bright && r > maxR * 0.7) {
        const gr = g.createRadialGradient(px, py, 0, px, py, r * 7);
        gr.addColorStop(0, col); gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.globalAlpha = a * 0.35; g.fillStyle = gr; g.beginPath(); g.arc(px, py, r * 7, 0, TAU); g.fill();
        g.globalAlpha = a * 0.5; g.fillRect(px - r * 9, py - 0.5, r * 18, 1); g.fillRect(px - 0.5, py - r * 9, 1, r * 18);
      }
    }
  };
  for (let i = 0; i < count; i++) {
    const r = Math.pow(rng(), 3) * maxR + 0.4;
    dot(rng() * size, rng() * size, r, tints[Math.floor(rng() * tints.length)], 0.35 + rng() * 0.65);
  }
  g.globalAlpha = 1;
  return c;
}

// ── 行星 ────────────────────────────────────
const lerpCol = (pal, t) => {
  t = clamp(t, 0, 0.999) * (pal.length - 1);
  const i = Math.floor(t), f = t - i;
  const a = pal[i], b = pal[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
};

export function planetSprite(p) {
  const T = PLANET_TYPES[p.type];
  const pal = T.pal.map(hex), atmo = hex(T.atmo);
  const r = p.r, pad = p.ring ? r * 1.25 : r * 0.28;
  const S = Math.ceil((r + pad) * 2), cx = S / 2, cy = S / 2;
  const body = mk(S), g = body.getContext('2d');
  const img = g.createImageData(S, S), D = img.data;
  const n1 = makeNoise(p.seed % 100000), n2 = makeNoise((p.seed >> 3) % 100000 + 7);
  let lx = Math.cos(p.light), ly = Math.sin(p.light), lz = 0.45;
  const ll = Math.hypot(lx, ly, lz); lx /= ll; ly /= ll; lz /= ll;
  const atR = r * 1.24;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = x + 0.5 - cx, dy = y + 0.5 - cy, d = Math.hypot(dx, dy);
    const i = (y * S + x) * 4;
    if (d > atR) continue;
    const lit2d = (dx * lx + dy * ly) / (d || 1);
    if (d > r) {
      // 大氣輝光
      const t = 1 - (d - r) / (atR - r);
      const a = t * t * (0.15 + 0.85 * clamp(lit2d * 0.6 + 0.45, 0, 1)) * 0.75;
      D[i] = atmo[0]; D[i + 1] = atmo[1]; D[i + 2] = atmo[2]; D[i + 3] = a * 255;
      continue;
    }
    const nx = dx / r, ny = dy / r, nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
    const lon = Math.atan2(nx, nz), lat = Math.asin(clamp(ny, -1, 1));
    const u = lon * 1.6 + 10, v = lat * 1.6 + 10;
    let col, emissive = 0;
    const t = fbm(n1, u * 2, v * 2, 6);
    if (T.bands) {
      const w = fbm(n2, u * 1.5, v * 6, 4);
      const band = 0.5 + 0.5 * Math.sin(lat * 9 + w * 7 + t * 2);
      col = lerpCol(pal, band * 0.85 + t * 0.15);
    } else if (p.type === 'ocean') {
      const land = ss(0.5, 0.56, t);
      const sea = lerpCol(pal, 0.15 + t * 0.45), gr = lerpCol(pal, 0.55 + t * 0.6);
      col = sea.map((c, k) => c + (gr[k] - c) * land);
      const cl = ss(0.55, 0.72, fbm(n2, u * 3 + 3, v * 5, 5));
      col = col.map((c) => c + (245 - c) * cl * 0.85);
    } else if (p.type === 'lava') {
      col = lerpCol(pal, t * 0.6);
      const crack = 1 - ss(0.0, 0.045, Math.abs(fbm(n2, u * 3, v * 3, 5) - 0.5));
      emissive = crack;
      col = col.map((c, k) => c + (pal[3][k] - c) * crack);
    } else if (p.type === 'ice') {
      col = lerpCol(pal, 0.35 + t * 0.75);
      const cr = 1 - ss(0, 0.03, Math.abs(fbm(n2, u * 4, v * 4, 4) - 0.5));
      col = col.map((c, k) => c - cr * 50);
    } else {
      col = lerpCol(pal, ss(0.25, 0.8, t));
      // 隕石坑感
      const cr = fbm(n2, u * 6, v * 6, 3);
      col = col.map((c) => c * (0.85 + cr * 0.3));
    }
    const diff = Math.max(0, nx * lx + ny * ly + nz * lz);
    const shade = 0.06 + 0.94 * Math.pow(diff, 0.75);
    const rim = Math.pow(1 - nz, 2.5) * clamp(diff * 1.6 + 0.1, 0, 1);
    let R = col[0] * shade + atmo[0] * rim * 0.8;
    let G = col[1] * shade + atmo[1] * rim * 0.8;
    let B = col[2] * shade + atmo[2] * rim * 0.8;
    if (emissive) { R += 255 * emissive * 0.6 * (1 - diff * 0.5); G += 120 * emissive * 0.5 * (1 - diff * 0.5); }
    const edge = clamp((r - d) * 1.5, 0, 1);
    D[i] = R; D[i + 1] = G; D[i + 2] = B; D[i + 3] = 255 * edge + (1 - edge) * 0;
  }
  g.putImageData(img, 0, 0);
  if (!p.ring) return body;

  const out = mk(S), o = out.getContext('2d');
  const tilt = ((p.seed % 60) - 30) / 100;
  const ringRng = mulberry32(p.seed);
  const drawRing = (front) => {
    o.save(); o.translate(cx, cy); o.rotate(tilt); o.scale(1, 0.28);
    o.beginPath();
    if (front) o.rect(-S, 0, S * 2, S); else o.rect(-S, -S, S * 2, S);
    o.clip();
    const rr = mulberry32(p.seed + 5);
    for (let k = 0; k < 26; k++) {
      const rad = r * (1.35 + k * 0.032);
      o.strokeStyle = `rgba(${pal[2][0]},${pal[2][1]},${pal[2][2]},${0.12 + rr() * 0.35})`;
      o.lineWidth = r * 0.03 / 0.28 * 0.28 + rr() * 3;
      o.beginPath(); o.arc(0, 0, rad, 0, TAU); o.stroke();
    }
    o.restore();
  };
  ringRng();
  drawRing(false);
  o.drawImage(body, 0, 0);
  drawRing(true);
  return out;
}

// ── 小行星 ──────────────────────────────────
const ORE_BASE = { iron: ['#4a3f3a', '#8a776a', '#c9a68a'], ice: ['#2f4a63', '#7fa3bf', '#cfefff'], crystal: ['#2b2140', '#5e4a80', '#e0a8ff'] };
export function asteroidSprite(a) {
  const r = a.r, S = Math.ceil(r * 2 + 8), c = mk(S), g = c.getContext('2d'), rng = mulberry32(a.seed);
  const [dark, mid, hi] = ORE_BASE[a.ore];
  const N = 16, pts = [];
  for (let i = 0; i < N; i++) {
    const ang = (i / N) * TAU, rr = r * (0.72 + rng() * 0.3);
    pts.push([S / 2 + Math.cos(ang) * rr, S / 2 + Math.sin(ang) * rr]);
  }
  g.beginPath();
  for (let i = 0; i < N; i++) {
    const p = pts[i], q = pts[(i + 1) % N];
    const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2;
    if (i === 0) g.moveTo(mx, my); else g.quadraticCurveTo(p[0], p[1], mx, my);
  }
  const p0 = pts[0], p1 = pts[1];
  g.quadraticCurveTo(p0[0], p0[1], (p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2);
  g.closePath();
  g.save(); g.clip();
  const gr = g.createRadialGradient(S * 0.35, S * 0.3, r * 0.1, S / 2, S / 2, r * 1.1);
  gr.addColorStop(0, mid); gr.addColorStop(1, dark);
  g.fillStyle = gr; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 6 + r / 6; i++) {
    const x = range(rng, 0, S), y = range(rng, 0, S), cr = range(rng, 2, r * 0.28);
    g.fillStyle = 'rgba(0,0,0,0.22)'; g.beginPath(); g.arc(x, y, cr, 0, TAU); g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.10)'; g.lineWidth = 1.2; g.beginPath(); g.arc(x - 0.8, y - 0.8, cr, Math.PI, Math.PI * 1.7); g.stroke();
  }
  // 礦脈
  const vein = a.ore === 'iron' ? '#e0a070' : hi;
  for (let i = 0; i < 5 + r / 5; i++) {
    const x = range(rng, S * 0.2, S * 0.8), y = range(rng, S * 0.2, S * 0.8);
    const vr = range(rng, 1, a.ore === 'crystal' ? 4.5 : 3);
    g.fillStyle = vein; g.globalAlpha = 0.85;
    g.beginPath();
    if (a.ore === 'crystal') { g.moveTo(x, y - vr * 1.6); g.lineTo(x + vr, y); g.lineTo(x, y + vr * 1.6); g.lineTo(x - vr, y); }
    else g.arc(x, y, vr, 0, TAU);
    g.fill();
  }
  g.globalAlpha = 1;
  const sh = g.createLinearGradient(S * 0.2, S * 0.2, S, S);
  sh.addColorStop(0, 'rgba(255,240,220,0.18)'); sh.addColorStop(0.5, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,10,0.55)');
  g.fillStyle = sh; g.fillRect(0, 0, S, S);
  g.restore();
  return c;
}

// ── 殘骸 ────────────────────────────────────
export function wreckSprite(w) {
  const S = 200, c = mk(S), g = c.getContext('2d'), rng = mulberry32(w.seed);
  g.translate(S / 2, S / 2);
  for (let k = 0; k < 4; k++) {
    g.save();
    g.rotate(rng() * TAU); g.translate(range(rng, -30, 30), range(rng, -30, 30));
    const L = range(rng, 30, 70), H = range(rng, 12, 26);
    const gr = g.createLinearGradient(0, -H, 0, H); gr.addColorStop(0, '#8b8f99'); gr.addColorStop(1, '#2a2c33');
    g.fillStyle = gr;
    g.beginPath(); g.moveTo(-L, -H); g.lineTo(L * 0.7, -H); g.lineTo(L, -H * 0.2); g.lineTo(L * 0.6, H * 0.4); g.lineTo(L * 0.8, H); g.lineTo(-L, H); g.closePath(); g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = 1;
    for (let i = -L + 10; i < L * 0.6; i += 12) { g.beginPath(); g.moveTo(i, -H); g.lineTo(i, H); g.stroke(); }
    g.fillStyle = 'rgba(255,122,89,0.8)'; g.fillRect(-L + 6, -H + 4, 10, 3);
    g.restore();
  }
  return c;
}

// ── 玩家船艦（向量） ─────────────────────────
export function drawShip(g, flame, boost, t) {
  // 引擎火焰
  if (flame > 0.02) {
    g.save(); g.globalCompositeOperation = 'lighter';
    const L = (18 + flame * 30 + (boost ? 26 : 0)) * (0.85 + Math.sin(t * 60) * 0.15);
    for (const oy of [-7, 7]) {
      const gr = g.createLinearGradient(-18, 0, -18 - L, 0);
      gr.addColorStop(0, boost ? 'rgba(255,240,220,0.95)' : 'rgba(200,250,255,0.95)');
      gr.addColorStop(0.3, boost ? 'rgba(255,140,80,0.8)' : 'rgba(92,225,198,0.75)');
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr;
      g.beginPath(); g.moveTo(-17, oy - 4); g.quadraticCurveTo(-18 - L, oy, -17, oy + 4); g.fill();
    }
    g.restore();
  }
  // 機翼
  g.fillStyle = '#3a3f52';
  g.beginPath(); g.moveTo(4, -6); g.lineTo(-14, -22); g.lineTo(-20, -20); g.lineTo(-14, -6); g.closePath(); g.fill();
  g.beginPath(); g.moveTo(4, 6); g.lineTo(-14, 22); g.lineTo(-20, 20); g.lineTo(-14, 6); g.closePath(); g.fill();
  g.fillStyle = '#ff7a59';
  g.fillRect(-19, -21, 5, 3); g.fillRect(-19, 18, 5, 3);
  // 機身
  const hull = g.createLinearGradient(0, -12, 0, 12);
  hull.addColorStop(0, '#f6f1e7'); hull.addColorStop(0.55, '#b9b4ad'); hull.addColorStop(1, '#5d5a62');
  g.fillStyle = hull;
  g.beginPath();
  g.moveTo(26, 0); g.quadraticCurveTo(14, -10, -4, -11); g.lineTo(-18, -10); g.lineTo(-16, 0); g.lineTo(-18, 10); g.lineTo(-4, 11); g.quadraticCurveTo(14, 10, 26, 0);
  g.fill();
  g.strokeStyle = 'rgba(20,16,30,0.6)'; g.lineWidth = 1; g.stroke();
  // 條紋與座艙
  g.fillStyle = '#ff7a59'; g.beginPath(); g.moveTo(-2, -10.6); g.lineTo(4, -10.2); g.lineTo(-6, 10.6 - 21); g.fill();
  g.fillRect(-10, -10.4, 4, 20.8);
  const cp = g.createLinearGradient(8, -4, 16, 4); cp.addColorStop(0, '#d9fff6'); cp.addColorStop(1, '#1f8c86');
  g.fillStyle = cp; g.beginPath(); g.ellipse(10, 0, 7, 4, 0, 0, TAU); g.fill();
  // 引擎
  g.fillStyle = '#26232e'; g.fillRect(-20, -10, 4, 6); g.fillRect(-20, 4, 4, 6);
}

// ── 掠奪無人機 ──────────────────────────────
export function drawDrone(g, t, hit) {
  g.save();
  g.rotate(t * 2);
  g.fillStyle = hit > 0 ? '#ffffff' : '#3a2230';
  g.beginPath();
  for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; g.lineTo(Math.cos(a) * 18, Math.sin(a) * 18); g.lineTo(Math.cos(a + 0.52) * 9, Math.sin(a + 0.52) * 9); }
  g.closePath(); g.fill();
  g.strokeStyle = '#ff4a5e'; g.lineWidth = 1.5; g.stroke();
  g.restore();
  const gl = g.createRadialGradient(0, 0, 0, 0, 0, 14);
  gl.addColorStop(0, '#fff0f0'); gl.addColorStop(0.3, '#ff4a5e'); gl.addColorStop(1, 'rgba(255,74,94,0)');
  g.fillStyle = gl; g.beginPath(); g.arc(0, 0, 14, 0, TAU); g.fill();
}

// ── 太空站 ──────────────────────────────────
export function drawStation(g, st, t, accent) {
  const rot = t * 0.12 * st.spin;
  // 太陽能板
  g.save(); g.rotate(-rot * 0.3);
  for (const s of [-1, 1]) {
    g.fillStyle = '#5a6070'; g.fillRect(s > 0 ? 40 : -150, -3, 110, 6);
    for (let k = 0; k < 4; k++) {
      const x = s > 0 ? 60 + k * 23 : -150 + k * 23;
      const gr = g.createLinearGradient(x, -26, x + 20, 26);
      gr.addColorStop(0, '#2b4a8a'); gr.addColorStop(0.5, '#5c8fd6'); gr.addColorStop(1, '#1b2a55');
      g.fillStyle = gr; g.fillRect(x, -26, 20, 52);
      g.strokeStyle = 'rgba(200,230,255,0.25)'; g.lineWidth = 1; g.strokeRect(x, -26, 20, 52);
    }
  }
  g.restore();
  // 外環
  g.save(); g.rotate(rot);
  g.lineWidth = 14; g.strokeStyle = '#3d4050'; g.beginPath(); g.arc(0, 0, 78, 0, TAU); g.stroke();
  g.lineWidth = 10; g.strokeStyle = '#a9a6a8'; g.beginPath(); g.arc(0, 0, 78, 0, TAU); g.stroke();
  for (let i = 0; i < 4; i++) {
    g.rotate(TAU / 4);
    g.fillStyle = '#7c7a84'; g.fillRect(20, -4, 52, 8);
    g.fillStyle = '#d8d3cb'; g.fillRect(66, -12, 24, 24);
    g.fillStyle = (Math.floor(t * 2 + i) % 2) ? accent : '#3a3640'; g.beginPath(); g.arc(78, 0, 3, 0, TAU); g.fill();
  }
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * TAU;
    g.fillStyle = (i % 3) ? 'rgba(255,230,170,0.9)' : 'rgba(255,230,170,0.25)';
    g.fillRect(Math.cos(a) * 78 - 1.2, Math.sin(a) * 78 - 1.2, 2.4, 2.4);
  }
  g.restore();
  // 核心
  const hub = g.createRadialGradient(-8, -8, 2, 0, 0, 30);
  hub.addColorStop(0, '#f4efe6'); hub.addColorStop(1, '#55525c');
  g.fillStyle = hub; g.beginPath(); g.arc(0, 0, 28, 0, TAU); g.fill();
  g.strokeStyle = accent; g.lineWidth = 3; g.beginPath(); g.arc(0, 0, 20, 0, TAU); g.stroke();
  g.save(); g.globalCompositeOperation = 'lighter';
  const gl = g.createRadialGradient(0, 0, 0, 0, 0, 22);
  gl.addColorStop(0, accent); gl.addColorStop(1, 'rgba(0,0,0,0)');
  g.globalAlpha = 0.5 + Math.sin(t * 3) * 0.2; g.fillStyle = gl; g.beginPath(); g.arc(0, 0, 22, 0, TAU); g.fill();
  g.restore();
}
