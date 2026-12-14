// 2.5D 繪圖層：以 Three.js 即時 3D 渲染，遊戲邏輯仍在 XY 平面（3D 中的 XZ 平面）
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { TAU, clamp, mulberry32, hex, makeNoise3, fbm3 } from './util.js';
import { PLANET_TYPES, STATION_TYPES, GOODS } from './data.js';

const V3 = THREE.Vector3;
const col = (c) => new THREE.Color(c);
const ss = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// ── 共用貼圖 ──────────────────────────────────
function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.2, 'rgba(255,255,255,0.55)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.12)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// 行星等距長方投影貼圖（無縫）
function planetTextures(p) {
  const T = PLANET_TYPES[p.type];
  const pal = T.pal.map(hex);
  const W = 512, H = 256;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), img = g.createImageData(W, H), D = img.data;
  let e = null, E = null;
  if (p.type === 'lava') { e = document.createElement('canvas'); e.width = W; e.height = H; E = e.getContext('2d').createImageData(W, H); }
  const n1 = makeNoise3(p.seed % 99991), n2 = makeNoise3((p.seed >> 4) % 99991 + 3);
  const lerpCol = (t) => {
    t = clamp(t, 0, 0.999) * (pal.length - 1);
    const i = Math.floor(t), f = t - i, a = pal[i], b = pal[i + 1];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
  };
  for (let y = 0; y < H; y++) {
    const lat = (y / H - 0.5) * Math.PI, cl = Math.cos(lat), sl = Math.sin(lat);
    for (let x = 0; x < W; x++) {
      const lon = (x / W) * TAU;
      const px = cl * Math.cos(lon) * 1.6 + 7, py = sl * 1.6 + 7, pz = cl * Math.sin(lon) * 1.6 + 7;
      const t = fbm3(n1, px, py, pz, 6);
      let C, em = 0;
      if (T.bands) {
        const w = fbm3(n2, px * 1.2, py * 4, pz * 1.2, 4);
        C = lerpCol((0.5 + 0.5 * Math.sin(sl * 11 + w * 7 + t * 2)) * 0.85 + t * 0.15);
      } else if (p.type === 'ocean') {
        const land = ss(0.5, 0.55, t);
        const sea = lerpCol(0.12 + t * 0.4), gr = lerpCol(0.55 + (t - 0.5) * 1.6);
        C = sea.map((v, k) => v + (gr[k] - v) * land);
        const cloud = ss(0.55, 0.72, fbm3(n2, px * 2, py * 3, pz * 2, 5));
        C = C.map((v) => v + (245 - v) * cloud * 0.85);
        if (Math.abs(sl) > 0.9) C = C.map((v) => v + (240 - v) * ss(0.9, 0.96, Math.abs(sl)));
      } else if (p.type === 'lava') {
        C = lerpCol(t * 0.55);
        em = 1 - ss(0, 0.05, Math.abs(fbm3(n2, px * 2, py * 2, pz * 2, 5) - 0.5));
      } else if (p.type === 'ice') {
        C = lerpCol(0.35 + t * 0.75);
        const cr = 1 - ss(0, 0.03, Math.abs(fbm3(n2, px * 3, py * 3, pz * 3, 4) - 0.5));
        C = C.map((v) => v - cr * 60);
      } else {
        C = lerpCol(ss(0.25, 0.8, t));
        const cr = fbm3(n2, px * 4, py * 4, pz * 4, 3);
        C = C.map((v) => v * (0.8 + cr * 0.4));
      }
      const i = (y * W + x) * 4;
      D[i] = C[0]; D[i + 1] = C[1]; D[i + 2] = C[2]; D[i + 3] = 255;
      if (E) { E.data[i] = 255 * em; E.data[i + 1] = 120 * em; E.data[i + 2] = 30 * em; E.data[i + 3] = 255; }
    }
  }
  g.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  let emissiveMap = null;
  if (e) { e.getContext('2d').putImageData(E, 0, 0); emissiveMap = new THREE.CanvasTexture(e); emissiveMap.colorSpace = THREE.SRGBColorSpace; }
  return { map, emissiveMap };
}

function sunTexture() {
  const W = 256, H = 128, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), img = g.createImageData(W, H), n = makeNoise3(77);
  for (let y = 0; y < H; y++) {
    const lat = (y / H - 0.5) * Math.PI;
    for (let x = 0; x < W; x++) {
      const lon = (x / W) * TAU;
      const v = fbm3(n, Math.cos(lat) * Math.cos(lon) * 4 + 9, Math.sin(lat) * 4 + 9, Math.cos(lat) * Math.sin(lon) * 4 + 9, 5);
      const k = 0.7 + v * 0.5, i = (y * W + x) * 4;
      img.data[i] = 255 * Math.min(1, k); img.data[i + 1] = 255 * Math.min(1, k * 0.95); img.data[i + 2] = 255 * Math.min(1, k * 0.9); img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// ── 著色器 ────────────────────────────────────
const atmoMat = (color) => new THREE.ShaderMaterial({
  uniforms: { color: { value: col(color) }, lightPos: { value: new V3() } },
  vertexShader: `varying vec3 vN; varying vec3 vW;
    void main(){ vec4 wp = modelMatrix*vec4(position,1.); vW = wp.xyz; vN = normalize(mat3(modelMatrix)*normal); gl_Position = projectionMatrix*viewMatrix*wp; }`,
  fragmentShader: `uniform vec3 color; uniform vec3 lightPos; varying vec3 vN; varying vec3 vW;
    void main(){ vec3 V = normalize(cameraPosition - vW); float f = pow(clamp(-dot(vN, V) * 1.6, 0.0, 1.0), 2.2);
      float l = clamp(dot(vN, normalize(lightPos - vW)) * 0.9 + 0.35, 0.0, 1.0);
      gl_FragColor = vec4(color * f * l * 1.8, f * l); }`,
  transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.BackSide,
});

const pointsMat = (tex) => new THREE.ShaderMaterial({
  uniforms: { map: { value: tex }, scale: { value: 1 } },
  vertexShader: `attribute float size; attribute vec3 color; varying vec3 vC;
    uniform float scale;
    void main(){ vC = color; vec4 mv = modelViewMatrix*vec4(position,1.); gl_PointSize = size * scale / -mv.z; gl_Position = projectionMatrix*mv; }`,
  fragmentShader: `uniform sampler2D map; varying vec3 vC;
    void main(){ vec4 t = texture2D(map, gl_PointCoord); gl_FragColor = vec4(vC * t.a, t.a); }`,
  transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
});

// 天空球：以 3D 雜訊生成無縫星雲（等距長方投影）
function skyTexture() {
  const W = 768, H = 384, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), img = g.createImageData(W, H), D = img.data;
  const n1 = makeNoise3(11), n2 = makeNoise3(29), n3 = makeNoise3(47);
  const A = hex('#2a8f9a'), B = hex('#9a2f7a'), C = hex('#ffb08a'), Dk = hex('#3a2a8a');
  for (let y = 0; y < H; y++) {
    const lat = (y / H - 0.5) * Math.PI, cl = Math.cos(lat), sl = Math.sin(lat);
    // 銀河帶：靠近赤道較亮
    const band = Math.exp(-Math.pow(sl / 0.38, 2));
    for (let x = 0; x < W; x++) {
      const lon = (x / W) * TAU, px = cl * Math.cos(lon) * 2.2 + 9, py = sl * 2.2 + 9, pz = cl * Math.sin(lon) * 2.2 + 9;
      const a = ss(0.4, 0.78, fbm3(n1, px, py, pz, 5)) * (0.35 + band * 0.8);
      const b = ss(0.46, 0.8, fbm3(n2, px + 3, py, pz, 5)) * (0.25 + band * 0.9);
      const d = ss(0.45, 0.75, fbm3(n3, px * 1.5, py * 1.5, pz * 1.5, 4));
      const hot = a * b;
      const i = (y * W + x) * 4, dim = 1 - d * 0.7;
      D[i] = (A[0] * a + B[0] * b + C[0] * hot * 1.4 + Dk[0] * band * 0.25) * dim * 0.75 + 7;
      D[i + 1] = (A[1] * a + B[1] * b + C[1] * hot * 1.4 + Dk[1] * band * 0.25) * dim * 0.75 + 4;
      D[i + 2] = (A[2] * a + B[2] * b + C[2] * hot * 1.4 + Dk[2] * band * 0.25) * dim * 0.75 + 15;
      D[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.mapping = THREE.EquirectangularReflectionMapping;
  return t;
}

// 遠方恆星（跟隨相機的球殼）
function farStars(count, R, seed) {
  const rng = mulberry32(seed);
  const pos = new Float32Array(count * 3), colr = new Float32Array(count * 3), sz = new Float32Array(count);
  const tints = ['#ffffff', '#ffe9c4', '#c8dcff', '#ffd0d8', '#d6fff4'].map(col);
  for (let i = 0; i < count; i++) {
    const u = rng() * 2 - 1, th = rng() * TAU, r = Math.sqrt(1 - u * u);
    // 偏向銀河帶
    const yy = rng() < 0.55 ? u * 0.3 : u;
    const rr = Math.sqrt(1 - yy * yy);
    pos[i * 3] = Math.cos(th) * rr * R; pos[i * 3 + 1] = yy * R; pos[i * 3 + 2] = Math.sin(th) * rr * R;
    const c = tints[Math.floor(rng() * tints.length)], b = 0.35 + rng() * 0.65;
    colr[i * 3] = c.r * b; colr[i * 3 + 1] = c.g * b; colr[i * 3 + 2] = c.b * b;
    sz[i] = 1 + Math.pow(rng(), 6) * 4.5;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colr, 3));
  geo.setAttribute('size', new THREE.BufferAttribute(sz, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { px: { value: 1 } },
    vertexShader: `attribute float size; attribute vec3 color; varying vec3 vC; uniform float px;
      void main(){ vC = color; gl_PointSize = size * px; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `varying vec3 vC; void main(){ vec2 d = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.05, length(d)); gl_FragColor = vec4(vC * a * 1.4, a); }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const p = new THREE.Points(geo, mat); p.frustumCulled = false; p.renderOrder = -9;
  return p;
}

// 太空塵：在相機周圍立方體中循環，提供速度感
function dustLayer(count, L, seed) {
  const rng = mulberry32(seed);
  const pos = new Float32Array(count * 3);
  for (let i = 0; i < count * 3; i++) pos[i] = rng() * L;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.ShaderMaterial({
    uniforms: { cam: { value: new V3() }, L: { value: L }, px: { value: 1 } },
    vertexShader: `uniform vec3 cam; uniform float L; uniform float px; varying float vA;
      void main(){ vec3 p = mod(position - cam + L*0.5, L) + cam - L*0.5;
        vec4 mv = modelViewMatrix*vec4(p,1.); float d = -mv.z; vA = smoothstep(L*0.5, L*0.15, d) * smoothstep(20.0, 120.0, d);
        gl_PointSize = max(1.0, 2.2 * px * 300.0 / d); gl_Position = projectionMatrix*mv; }`,
    fragmentShader: `varying float vA; void main(){ vec2 d = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.0, length(d)) * vA * 0.7; gl_FragColor = vec4(vec3(0.75,0.85,1.0) * a, a); }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const p = new THREE.Points(geo, mat); p.frustumCulled = false;
  return p;
}

// ── 模型 ──────────────────────────────────────
function buildShip() {
  const grp = new THREE.Group();
  const hullShape = new THREE.Shape();
  hullShape.moveTo(26, 0); hullShape.quadraticCurveTo(14, -10, -4, -11); hullShape.lineTo(-18, -10); hullShape.lineTo(-16, 0); hullShape.lineTo(-18, 10); hullShape.lineTo(-4, 11); hullShape.quadraticCurveTo(14, 10, 26, 0);
  const ex = (shape, depth, bevel) => {
    const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 12 });
    geo.rotateX(Math.PI / 2); geo.translate(0, depth / 2, 0); return geo;
  };
  const hullMat = new THREE.MeshStandardMaterial({ color: '#d0c9bf', metalness: 0.3, roughness: 0.62 });
  const darkMat = new THREE.MeshStandardMaterial({ color: '#3a3f52', metalness: 0.5, roughness: 0.5 });
  const accMat = new THREE.MeshStandardMaterial({ color: '#ff7a59', metalness: 0.2, roughness: 0.5, emissive: '#ff7a59', emissiveIntensity: 0.15 });
  const hull = new THREE.Mesh(ex(hullShape, 7, 2.5), hullMat); grp.add(hull);
  for (const s of [-1, 1]) {
    const w = new THREE.Shape();
    w.moveTo(4, 6 * s); w.lineTo(-14, 22 * s); w.lineTo(-20, 20 * s); w.lineTo(-14, 6 * s); w.closePath();
    const wing = new THREE.Mesh(ex(w, 2, 0.8), darkMat); wing.position.y = -1; grp.add(wing);
    const tip = new THREE.Mesh(new THREE.BoxGeometry(5, 3, 3), accMat); tip.position.set(-16.5, -1, 19.5 * s); grp.add(tip);
  }
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(4, 9.5, 22), accMat); stripe.position.set(-8, 0, 0); grp.add(stripe);
  const glass = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshStandardMaterial({ color: '#1f8c86', emissive: '#5ce1c6', emissiveIntensity: 0.55, metalness: 0.1, roughness: 0.1 }));
  glass.scale.set(7.5, 3.6, 4.2); glass.position.set(9, 4.2, 0); grp.add(glass);
  for (const s of [-1, 1]) {
    const eng = new THREE.Mesh(new THREE.CylinderGeometry(3.5, 4.2, 6, 16), darkMat); eng.rotation.z = Math.PI / 2; eng.position.set(-19, 0, 7 * s); grp.add(eng);
  }
  // 引擎火焰
  const flames = [];
  for (const s of [-1, 1]) {
    const fm = new THREE.MeshBasicMaterial({ color: '#5ce1c6', transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
    const f = new THREE.Mesh(new THREE.ConeGeometry(3.4, 1, 16, 1, true), fm);
    f.geometry.translate(0, -0.5, 0); f.rotation.z = Math.PI / 2; f.position.set(-22, 0, 7 * s);
    const core = new THREE.Mesh(new THREE.ConeGeometry(1.8, 1, 12, 1, true), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    core.geometry.translate(0, -0.5, 0); core.rotation.z = Math.PI / 2; core.position.copy(f.position);
    grp.add(f, core); flames.push(f, core);
  }
  const light = new THREE.PointLight('#5ce1c6', 0, 260, 1); light.position.set(-120, -30, 0); grp.add(light);
  grp.rotation.y = Math.PI / 2; // 機頭由 +X 轉向 -Z
  const outer = new THREE.Group(); outer.add(grp);
  outer.userData = { flames, light, hullMat };
  return outer;
}

function buildStation(st, glowTex) {
  const accent = STATION_TYPES[st.type].color;
  const grp = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: '#b9b6b8', metalness: 0.6, roughness: 0.35 });
  const dark = new THREE.MeshStandardMaterial({ color: '#4a4c58', metalness: 0.6, roughness: 0.5 });
  const panel = new THREE.MeshStandardMaterial({ color: '#2b4a8a', metalness: 0.8, roughness: 0.25, emissive: '#10204a', emissiveIntensity: 0.6 });
  const acc = new THREE.MeshStandardMaterial({ color: accent, emissive: accent, emissiveIntensity: 1.6 });
  const hub = new THREE.Mesh(new THREE.SphereGeometry(28, 32, 20), metal); grp.add(hub);
  const band = new THREE.Mesh(new THREE.TorusGeometry(29, 2.2, 10, 48), acc); band.rotation.x = Math.PI / 2; grp.add(band);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(4, 6, 80, 12), dark); grp.add(mast);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(4, 12, 8), acc); beacon.position.y = 42; grp.add(beacon);
  const ring = new THREE.Group(); grp.add(ring);
  const torus = new THREE.Mesh(new THREE.TorusGeometry(78, 8, 16, 72), metal); torus.rotation.x = Math.PI / 2; ring.add(torus);
  const lights = [];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU;
    const spoke = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 50, 8), dark);
    spoke.rotation.z = Math.PI / 2; spoke.rotation.y = -a; spoke.position.set(Math.cos(a) * 50, 0, Math.sin(a) * 50); ring.add(spoke);
    const mod = new THREE.Mesh(new THREE.BoxGeometry(26, 20, 26), metal); mod.position.set(Math.cos(a) * 78, 0, Math.sin(a) * 78); mod.rotation.y = -a; ring.add(mod);
    const l = new THREE.Mesh(new THREE.SphereGeometry(3.2, 10, 8), acc.clone()); l.position.set(Math.cos(a) * 78, 12, Math.sin(a) * 78); ring.add(l); lights.push(l);
  }
  // 窗戶燈帶
  const winMat = new THREE.MeshBasicMaterial({ color: '#ffe6aa' });
  for (let i = 0; i < 36; i++) {
    if (i % 3 === 0) continue;
    const a = (i / 36) * TAU, w = new THREE.Mesh(new THREE.BoxGeometry(3, 3, 3), winMat);
    w.position.set(Math.cos(a) * 86.5, 2, Math.sin(a) * 86.5); ring.add(w);
  }
  // 太陽能板
  const arms = new THREE.Group(); grp.add(arms);
  for (const s of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(120, 4, 4), dark); arm.position.x = s * 100; arms.add(arm);
    for (let k = 0; k < 4; k++) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(20, 1.5, 54), panel); p.position.set(s * (62 + k * 23), 0, 0); p.rotation.x = 0.35; arms.add(p);
    }
  }
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: accent, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.35 }));
  glow.scale.set(160, 160, 1); grp.add(glow);
  grp.rotation.x = 0.12; grp.rotation.z = -0.1;
  grp.userData = { ring, arms, lights, beacon, spin: st.spin };
  return grp;
}

// 小行星幾何（共用變體）
function asteroidGeos() {
  const out = [];
  for (let v = 0; v < 10; v++) {
    const geo = new THREE.IcosahedronGeometry(1, 3);
    const n = makeNoise3(500 + v), p = geo.attributes.position;
    const tmp = new V3();
    for (let i = 0; i < p.count; i++) {
      tmp.fromBufferAttribute(p, i);
      const k = 0.72 + fbm3(n, tmp.x * 1.6 + 5, tmp.y * 1.6 + 5, tmp.z * 1.6 + 5, 4) * 0.55;
      tmp.multiplyScalar(k); p.setXYZ(i, tmp.x, tmp.y * 0.85, tmp.z);
    }
    geo.computeVertexNormals();
    // 頂點色：明暗與礦脈
    const cols = new Float32Array(p.count * 3), n2 = makeNoise3(900 + v);
    for (let i = 0; i < p.count; i++) {
      tmp.fromBufferAttribute(p, i);
      const m = fbm3(n2, tmp.x * 3 + 2, tmp.y * 3 + 2, tmp.z * 3 + 2, 3);
      const vein = m > 0.62 ? 1 : 0;
      const b = 0.75 + m * 0.4;
      cols[i * 3] = vein ? 1.35 : b; cols[i * 3 + 1] = vein ? 1.3 : b; cols[i * 3 + 2] = vein ? 1.25 : b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    out.push(geo);
  }
  return out;
}

// ── 主物件 ──────────────────────────────────
export const wp = (o, out = new V3()) => out.set(o.x, o.h || 0, o.y);

export function createRenderer3D(canvas, { lowPower = false } = {}) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: !lowPower, powerPreference: 'high-performance' });
  } catch { return null; }
  if (!renderer.getContext()) return null;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(62, 1, 2, 80000);
  const glowTex = glowTexture();

  // 天空
  const skyTex = skyTexture();
  const sky = new THREE.Mesh(new THREE.SphereGeometry(60000, 48, 24), new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, depthWrite: false }));
  // 以天空作為環境反射，讓金屬表面映出星雲
  try { const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromEquirectangular(skyTex).texture; scene.environmentIntensity = 1.0; pm.dispose(); } catch {}
  sky.renderOrder = -10; scene.add(sky);
  const far = farStars(5000, 50000, 3); scene.add(far);
  const dust = dustLayer(1600, 2400, 9); scene.add(dust);

  // 燈光（固定數量，避免著色器重編）
  scene.add(new THREE.AmbientLight('#3a2c5a', 0.7));
  scene.add(new THREE.HemisphereLight('#8fb8ff', '#2a1030', 0.45));
  const fill = new THREE.DirectionalLight('#c8d8ff', 0.9); fill.position.set(-1, 1.5, -0.6); scene.add(fill);
  const sunLights = [0, 1].map(() => { const l = new THREE.PointLight('#fff', 0, 0, 0); scene.add(l); return l; });

  // 玩家
  const ship = buildShip(); scene.add(ship);

  // 粒子
  const MAXP = 1200;
  const pPos = new Float32Array(MAXP * 3), pCol = new Float32Array(MAXP * 3), pSize = new Float32Array(MAXP);
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  pGeo.setAttribute('size', new THREE.BufferAttribute(pSize, 1));
  const pMat = pointsMat(glowTex);
  const parts = new THREE.Points(pGeo, pMat); parts.frustumCulled = false; scene.add(parts);

  // 雷射
  const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true); beamGeo.translate(0, 0.5, 0);
  const beamGlow = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: '#ff7a59', transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false }));
  const beamCore = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: '#ffe0d0', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  const hitGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: '#ff9a7a', blending: THREE.AdditiveBlending, depthWrite: false }));
  scene.add(beamGlow, beamCore, hitGlow);

  // 物件池
  const pickGeo = new THREE.OctahedronGeometry(5);
  const pickPool = [], bulletPool = [];
  const pickMats = {};
  const pickMat = (k) => (pickMats[k] ||= new THREE.MeshBasicMaterial({ color: k === 'cr' ? '#ffd36e' : GOODS[k].color }));
  const bulletMat = new THREE.SpriteMaterial({ map: glowTex, color: '#ff4a5e', blending: THREE.AdditiveBlending, depthWrite: false });
  const pool = (arr, make, n) => { while (arr.length < n) { const o = make(); scene.add(o); arr.push(o); } arr.forEach((o, i) => (o.visible = i < n)); };

  // 無人機
  const droneGeo = new THREE.OctahedronGeometry(14, 0);
  const spikeGeo = new THREE.ConeGeometry(3, 14, 6); spikeGeo.translate(0, 14, 0);
  const coreMat = new THREE.MeshBasicMaterial({ color: '#ff6070' });
  const drones = new Map();
  function makeDrone() {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: '#3a2230', metalness: 0.7, roughness: 0.3, emissive: '#ff2a40', emissiveIntensity: 0.25, flatShading: true });
    const body = new THREE.Mesh(droneGeo, mat); body.scale.y = 0.5; g.add(body);
    for (let i = 0; i < 6; i++) { const w = new THREE.Group(); w.rotation.y = (i / 6) * TAU; const s = new THREE.Mesh(spikeGeo, mat); s.rotation.z = -Math.PI / 2; w.add(s); g.add(w); }
    const core = new THREE.Mesh(new THREE.SphereGeometry(5, 12, 8), coreMat); core.position.y = 5; g.add(core);
    const gl = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: '#ff4a5e', blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.8 })); gl.scale.set(60, 60, 1); g.add(gl);
    g.userData.mat = mat;
    scene.add(g); return g;
  }

  // 區塊物件
  const astGeos = asteroidGeos();
  const astMats = {
    iron: new THREE.MeshStandardMaterial({ color: '#8a7466', roughness: 0.92, metalness: 0.05, vertexColors: true, flatShading: true }),
    ice: new THREE.MeshStandardMaterial({ color: '#9fc0da', roughness: 0.3, metalness: 0.15, vertexColors: true, flatShading: true, emissive: '#1a3a5a', emissiveIntensity: 0.4 }),
    crystal: new THREE.MeshStandardMaterial({ color: '#6a52a0', roughness: 0.25, metalness: 0.4, vertexColors: true, flatShading: true, emissive: '#7a2ad0', emissiveIntensity: 0.55 }),
  };
  const sunTex = sunTexture();
  const sectors = new Map();
  const texQueue = [];

  function buildSector(sec) {
    const grp = new THREE.Group(); scene.add(grp);
    const o = { grp, asts: new Map(), planets: [], stations: [], wrecks: new Map(), disposables: [] };
    if (sec.star) {
      const st = sec.star;
      const sm = new THREE.MeshBasicMaterial({ map: sunTex, color: col(st.core).multiplyScalar(3) });
      const sun = new THREE.Mesh(new THREE.SphereGeometry(st.r, 48, 32), sm); wp(st, sun.position); grp.add(sun);
      for (const [c, k, op] of [[st.glow, 6, 0.6], [st.core, 2.8, 0.7]]) {
        const h = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: c, blending: THREE.AdditiveBlending, depthWrite: false, opacity: op }));
        h.scale.set(st.r * k, st.r * k, 1); h.position.copy(sun.position); grp.add(h); o.disposables.push(h.material);
      }
      o.sun = sun; o.disposables.push(sun.geometry, sm);
    }
    for (const p of sec.planets) {
      const T = PLANET_TYPES[p.type];
      const mat = new THREE.MeshStandardMaterial({ color: T.pal[2], roughness: p.type === 'ocean' ? 0.55 : 0.85, metalness: 0.0 });
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(p.r, 64, 40), mat);
      wp(p, mesh.position); mesh.rotation.z = 0.3 + (p.seed % 40) / 100; grp.add(mesh);
      const atmo = new THREE.Mesh(new THREE.SphereGeometry(p.r * 1.1, 48, 32), atmoMat(T.atmo)); atmo.position.copy(mesh.position); grp.add(atmo);
      if (sec.star) wp(sec.star, atmo.material.uniforms.lightPos.value);
      else atmo.material.uniforms.lightPos.value.set(p.x - 5000, 6000, p.y - 3000);
      o.disposables.push(mesh.geometry, mat, atmo.geometry, atmo.material);
      if (p.ring) {
        const rc = document.createElement('canvas'); rc.width = 256; rc.height = 4;
        const rg = rc.getContext('2d'), rr = mulberry32(p.seed + 5);
        for (let x = 0; x < 256; x++) { rg.fillStyle = `rgba(${hex(T.pal[2]).join(',')},${(0.15 + rr() * 0.6) * Math.sin((x / 256) * Math.PI)})`; rg.fillRect(x, 0, 1, 4); }
        const rt = new THREE.CanvasTexture(rc); rt.colorSpace = THREE.SRGBColorSpace;
        const rgeo = new THREE.RingGeometry(p.r * 1.35, p.r * 2.2, 128, 1);
        const pos = rgeo.attributes.position, uv = rgeo.attributes.uv, v3 = new V3();
        for (let i = 0; i < pos.count; i++) { v3.fromBufferAttribute(pos, i); uv.setXY(i, (v3.length() - p.r * 1.35) / (p.r * 0.85), 1); }
        const rm = new THREE.MeshStandardMaterial({ map: rt, transparent: true, side: THREE.DoubleSide, depthWrite: false, roughness: 1 });
        const ring = new THREE.Mesh(rgeo, rm); ring.rotation.x = -Math.PI / 2 + 0.45; ring.rotation.y = ((p.seed % 60) - 30) / 100; ring.position.copy(mesh.position); grp.add(ring);
        o.disposables.push(rgeo, rm, rt);
      }
      o.planets.push({ p, mesh });
      texQueue.push(() => {
        if (!sectors.has(sec.key)) return;
        const { map, emissiveMap } = planetTextures(p);
        mat.map = map; mat.color.set('#ffffff');
        if (emissiveMap) { mat.emissiveMap = emissiveMap; mat.emissive.set('#ffffff'); mat.emissiveIntensity = 1.4; }
        mat.needsUpdate = true; o.disposables.push(map); if (emissiveMap) o.disposables.push(emissiveMap);
      });
    }
    for (const st of sec.stations) {
      const m = buildStation(st, glowTex); wp(st, m.position); grp.add(m);
      o.stations.push(m);
      m.traverse((c) => { if (c.geometry) o.disposables.push(c.geometry); if (c.material && c.material.map !== glowTex) o.disposables.push(c.material); });
    }
    for (const a of sec.asteroids) {
      const m = new THREE.Mesh(astGeos[a.seed % astGeos.length], astMats[a.ore]);
      const s = a.r * 0.95; m.scale.set(s, s, s);
      wp(a, m.position); m.rotation.set(a.seed % 7, a.rot, (a.seed >> 3) % 5);
      grp.add(m); o.asts.set(a.id, { a, m });
    }
    for (const w of sec.wrecks) {
      const g = new THREE.Group(), rng = mulberry32(w.seed);
      const mt = new THREE.MeshStandardMaterial({ color: '#6b6f7a', metalness: 0.7, roughness: 0.5 });
      const em = new THREE.MeshStandardMaterial({ color: '#ff7a59', emissive: '#ff7a59', emissiveIntensity: 1.2 });
      for (let k = 0; k < 4; k++) {
        const b = new THREE.Mesh(new THREE.BoxGeometry(30 + rng() * 50, 10 + rng() * 14, 14 + rng() * 22), mt);
        b.position.set((rng() - 0.5) * 70, (rng() - 0.5) * 30, (rng() - 0.5) * 70); b.rotation.set(rng() * 3, rng() * 3, rng() * 3); g.add(b);
        const l = new THREE.Mesh(new THREE.BoxGeometry(8, 2, 2), em); l.position.copy(b.position); l.position.y += 8; g.add(l);
        o.disposables.push(b.geometry, l.geometry);
      }
      const ring = new THREE.Mesh(new THREE.TorusGeometry(108, 1.6, 6, 64), new THREE.MeshBasicMaterial({ color: '#ffd36e', transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false }));
      g.add(ring);
      o.disposables.push(mt, em, ring.geometry, ring.material);
      wp(w, g.position); grp.add(g);
      o.wrecks.set(w.id, { w, g, ring });
    }
    return o;
  }
  function disposeSector(key) {
    const o = sectors.get(key); if (!o) return;
    scene.remove(o.grp); o.disposables.forEach((d) => d.dispose?.()); sectors.delete(key);
  }

  // 後製光暈
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.7, 0.5, 0.82);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  let W = 1, H = 1, DPR = 1;
  function resize(w, h, dpr) {
    W = w; H = h; DPR = dpr;
    renderer.setPixelRatio(dpr); renderer.setSize(w, h, false);
    composer.setPixelRatio(dpr); composer.setSize(w, h);
    bloom.resolution.set(w * dpr * 0.5, h * dpr * 0.5);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    pMat.uniforms.scale.value = (h * dpr) / (2 * Math.tan((camera.fov * Math.PI) / 360)) / 60;
    far.material.uniforms.px.value = dpr;
    dust.material.uniforms.px.value = dpr;
  }

  const tmpV = new V3();
  function project(x, y, h = 0) {
    tmpV.set(x, h, y).project(camera);
    return [(tmpV.x * 0.5 + 0.5) * W, (-tmpV.y * 0.5 + 0.5) * H, tmpV.z < 1 && tmpV.z > -1];
  }
  function projectV(v) {
    tmpV.copy(v).applyMatrix4(camera.matrixWorldInverse);
    const behind = tmpV.z > 0;
    tmpV.copy(v).project(camera);
    return { x: (tmpV.x * 0.5 + 0.5) * W, y: (-tmpV.y * 0.5 + 0.5) * H, behind };
  }

  // 追尾鏡頭
  const camOff = new V3(0, 30, 112), lookOff = new V3(0, 12, -60);
  const camTarget = new V3(), lookTarget = new V3(), shipQ = new THREE.Quaternion(), shipPos = new V3();
  let camInit = false;
  const lookQ = new THREE.Quaternion(), lookE = new THREE.Euler();
  function updateCamera(S, R, dt) {
    const sh = S.ship;
    shipPos.set(sh.x, sh.h, sh.y); shipQ.fromArray(sh.q);
    const speed = Math.hypot(sh.vx, sh.vy, sh.vh);
    // 環顧：以船為中心繞行（右半邊滑動）
    const ly = R.lookYaw || 0, lp = R.lookPitch || 0, looking = Math.abs(ly) + Math.abs(lp) > 0.01;
    const viewQ = shipQ.clone();
    if (looking) viewQ.multiply(lookQ.setFromEuler(lookE.set(lp, ly, 0, 'YXZ')));
    const back = camOff.clone(); back.z += Math.min(speed, 900) * 0.03; back.applyQuaternion(viewQ);
    camTarget.copy(shipPos).add(back);
    if (!camInit || R.mode === 'title') { camera.position.copy(camTarget); camInit = true; }
    const k = 1 - Math.exp(-dt * 7);
    camera.position.lerp(camTarget, k);
    // 保持在船後方（避免高速時鏡頭落後太多）
    const rel = camera.position.clone().sub(camTarget); if (rel.length() > 140) camera.position.copy(camTarget).add(rel.setLength(140));
    if (looking) camera.position.lerp(camTarget, 1 - Math.exp(-dt * 14));
    lookTarget.copy(lookOff).applyQuaternion(viewQ).add(shipPos);
    const up = new V3(0, 1, 0).applyQuaternion(shipQ);
    camera.up.lerp(up, k).normalize();
    camera.lookAt(lookTarget);
    if (R.shake) camera.position.add(new V3((Math.random() - 0.5) * R.shake, (Math.random() - 0.5) * R.shake, 0));
    const fov = 62 + (R.boosting ? 10 : 0) + Math.min(speed / 900, 1) * 4;
    camera.fov += (fov - camera.fov) * Math.min(1, dt * 3); camera.updateProjectionMatrix();
    pMat.uniforms.scale.value = (H * DPR) / (2 * Math.tan((camera.fov * Math.PI) / 360)) / 60;
  }
  function titleCamera(t, secs) {
    // 標題畫面：繞著第一顆行星緩慢運鏡，讓恆星在畫面一側
    const sec = secs.find((s) => s.planets.length) || secs[0];
    const p = sec.planets[0];
    const c = p ? wp(p) : new V3(2000, 0, 2000), r = p ? p.r : 300;
    const a = t * 0.03 + 2.2;
    camera.position.set(c.x + Math.cos(a) * r * 3.4, c.y + r * 0.6 + Math.sin(t * 0.1) * r * 0.2, c.z + Math.sin(a) * r * 3.4);
    camera.up.set(0, 1, 0);
    // 看向行星偏右，讓左側留給標題文字
    const look = c.clone().add(new V3(Math.cos(a + Math.PI / 2), 0, Math.sin(a + Math.PI / 2)).multiplyScalar(r * 1.1));
    camera.lookAt(look);
    camera.fov = 50; camera.updateProjectionMatrix();
  }

  const c3 = new THREE.Color();
  function frame({ S, R, secs, dt, t }) {
    if (R.mode === 'title' && S._demo) titleCamera(t, secs); else updateCamera(S, R, dt);
    camera.updateMatrixWorld();
    sky.position.copy(camera.position); far.position.copy(camera.position);
    dust.material.uniforms.cam.value.copy(camera.position);

    // 區塊管理
    const want = new Set(secs.map((s) => s.key));
    for (const k of [...sectors.keys()]) if (!want.has(k)) disposeSector(k);
    for (const sec of secs) if (!sectors.has(sec.key)) sectors.set(sec.key, buildSector(sec));
    const t0 = performance.now();
    while (texQueue.length && performance.now() - t0 < 8) texQueue.shift()();

    // 恆星光源：最近的兩顆
    const cp = camera.position;
    const suns = secs.filter((s) => s.star).map((s) => s.star).sort((a, b) => Math.hypot(a.x - cp.x, a.y - cp.z) - Math.hypot(b.x - cp.x, b.y - cp.z));
    sunLights.forEach((l, i) => {
      const st = suns[i];
      if (st) { wp(st, l.position); l.color.set(st.core); l.intensity = 1.7; l.decay = 0; }
      else l.intensity = 0;
    });
    fill.intensity = suns.length ? 0.25 : 0.7;

    for (const sec of secs) {
      const o = sectors.get(sec.key);
      if (o.sun) o.sun.rotation.y += dt * 0.03;
      for (const { mesh } of o.planets) mesh.rotation.y += dt * 0.015;
      o.stations.forEach((m) => { m.userData.ring.rotation.y += dt * 0.12 * m.userData.spin; m.userData.arms.rotation.y -= dt * 0.03 * m.userData.spin; m.userData.lights.forEach((l, i) => (l.visible = Math.floor(t * 2 + i) % 2 === 0)); });
      for (const [id, { a, m }] of o.asts) {
        if (S.mined?.[id]) { if (m.parent) o.grp.remove(m); continue; }
        m.rotation.y = a.rot; m.rotation.x += a.spin * dt * 0.3;
        if (a.hit > 0) { a.hit -= dt; m.position.set(a.x + (Math.random() - 0.5) * 3, a.h, a.y); } else wp(a, m.position);
      }
      for (const { w, g, ring } of o.wrecks.values()) {
        g.rotation.y = w.rot + t * 0.05; g.rotation.x = Math.sin(t * 0.1) * 0.2;
        ring.visible = !S.salvaged?.[w.id];
        ring.material.opacity = 0.25 + Math.sin(t * 3) * 0.15;
      }
    }

    // 玩家
    const sh = S.ship;
    const alive = R.mode !== 'dead' && R.mode !== 'title';
    ship.visible = alive;
    if (alive) {
      ship.position.set(sh.x, sh.h, sh.y); ship.quaternion.fromArray(sh.q);
      const f = R.flame, boost = R.boosting;
      ship.userData.flames.forEach((m, i) => {
        const L = (f > 0.02 ? 14 + f * 26 + (boost ? 26 : 0) : 0) * (0.85 + Math.sin(t * 60 + i) * 0.15) * (i % 2 ? 0.6 : 1);
        m.visible = L > 0.5; m.scale.set(1, Math.max(L, 0.01), 1);
        if (i % 2 === 0) m.material.color.set(boost ? '#ff8a4a' : '#5ce1c6');
      });
      ship.userData.light.intensity = f * (boost ? 14 : 8);
      ship.userData.light.color.set(boost ? '#ff8a4a' : '#5ce1c6');
      ship.userData.hullMat.emissive.set(R.hit > 0 ? '#ff2a40' : '#000000');
      ship.userData.hullMat.emissiveIntensity = R.hit * 4;
    }

    // 雷射
    const L = R.laser;
    const showBeam = !!(L && R.mode === 'play');
    beamGlow.visible = beamCore.visible = showBeam; hitGlow.visible = showBeam && L.hit;
    if (showBeam) {
      const from = new V3(0, -2, -30).applyQuaternion(ship.quaternion).add(ship.position);
      const to = new V3(L.x, L.h, L.y), dir = to.clone().sub(from), len = dir.length();
      dir.normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(new V3(0, 1, 0), dir);
      const w = 1 + Math.random() * 0.5;
      for (const [m, r] of [[beamGlow, 4 * w], [beamCore, 1.1 * w]]) { m.position.copy(from); m.quaternion.copy(q); m.scale.set(r, len, r); }
      hitGlow.position.copy(to); const hs = 60 + Math.random() * 20; hitGlow.scale.set(hs, hs, 1);
    }

    // 掉落物、子彈
    pool(pickPool, () => new THREE.Mesh(pickGeo, pickMat('iron')), R.pickups.length);
    R.pickups.forEach((p, i) => { const m = pickPool[i]; m.material = pickMat(p.k); m.position.set(p.x, p.h, p.y); m.rotation.set(t * 2 + i, t * 3, 0); });
    pool(bulletPool, () => new THREE.Sprite(bulletMat), R.bullets.length);
    R.bullets.forEach((b, i) => { const m = bulletPool[i]; m.position.set(b.x, b.h, b.y); m.scale.set(34, 34, 1); });

    // 無人機
    for (const [id, g] of drones) if (!R.drones.has(id)) { scene.remove(g); g.userData.mat.dispose(); drones.delete(id); }
    for (const dr of R.drones.values()) {
      let g = drones.get(dr.id); if (!g) { g = makeDrone(); drones.set(dr.id, g); }
      g.position.set(dr.x, dr.h, dr.y); g.rotation.y = t * 2 + dr.ph; g.rotation.x = Math.sin(t + dr.ph) * 0.4;
      g.userData.mat.emissiveIntensity = dr.hit > 0 ? 2 : 0.25;
    }

    // 粒子
    const n = Math.min(R.parts.length, MAXP);
    for (let i = 0; i < n; i++) {
      const p = R.parts[R.parts.length - 1 - i], k = p.life / p.max;
      c3.set(p.col);
      pPos[i * 3] = p.x; pPos[i * 3 + 1] = p.h; pPos[i * 3 + 2] = p.y;
      pCol[i * 3] = c3.r * k; pCol[i * 3 + 1] = c3.g * k; pCol[i * 3 + 2] = c3.b * k;
      pSize[i] = p.size * 6 * (0.4 + k * 0.6);
    }
    pGeo.setDrawRange(0, n);
    pGeo.attributes.position.needsUpdate = pGeo.attributes.color.needsUpdate = pGeo.attributes.size.needsUpdate = true;

    composer.render();
  }

  return { frame, resize, project, projectV, camera, renderer };
}
