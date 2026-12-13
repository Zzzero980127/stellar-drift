// 程序生成的無限宇宙：以區塊（星區）為單位
import { mulberry32, hash2, pick, range, TAU } from './util.js';
import { PLANET_TYPES, STATION_TYPES, makeName, roman } from './data.js';

export const SECTOR = 4000;
const cache = new Map();

export const sectorOf = (x, y) => [Math.floor(x / SECTOR), Math.floor(y / SECTOR)];
export const danger = (sx, sy) => Math.hypot(sx + 0.5, sy + 0.5);

export function getSector(sx, sy, seed) {
  const key = sx + ',' + sy;
  let s = cache.get(key);
  if (!s) { s = genSector(sx, sy, seed); cache.set(key, s); }
  return s;
}

export function clearCache() { cache.clear(); }

function genSector(sx, sy, seed) {
  const rng = mulberry32(hash2(sx, sy, seed));
  const ox = sx * SECTOR, oy = sy * SECTOR;
  const d = danger(sx, sy);
  const home = sx === 0 && sy === 0;
  const sec = { sx, sy, key: sx + ',' + sy, star: null, planets: [], stations: [], asteroids: [], wrecks: [], drones: [], name: makeName(rng, 2) + '星區', danger: d };

  const hasStar = home || rng() < 0.32;
  if (hasStar) {
    const cx = ox + SECTOR / 2 + range(rng, -500, 500), cy = oy + SECTOR / 2 + range(rng, -500, 500);
    const hue = pick(rng, [['#fff3d6', '#ffb44a'], ['#e6f4ff', '#7fb8ff'], ['#ffe0d0', '#ff6a3a'], ['#fff9ee', '#ffd27a']]);
    const sysName = home ? '曙光' : makeName(rng, 2);
    sec.star = { id: `s${sx}_${sy}`, x: cx, y: cy, h: range(rng, -300, 300), r: range(rng, 140, 230), core: hue[0], glow: hue[1], name: sysName };
    sec.name = sysName + '星系';
    const n = home ? 2 : 1 + Math.floor(rng() * 3);
    let orbit = sec.star.r + range(rng, 520, 700);
    const types = Object.keys(PLANET_TYPES);
    for (let i = 0; i < n; i++) {
      const a = rng() * TAU;
      const type = home && i === 0 ? 'ocean' : pick(rng, types);
      const r = type === 'gas' ? range(rng, 170, 230) : range(rng, 70, 150);
      const p = {
        id: `p${sx}_${sy}_${i}`, type, r,
        x: sec.star.x + Math.cos(a) * orbit, y: sec.star.y + Math.sin(a) * orbit, h: sec.star.h + range(rng, -700, 700),
        name: `${sysName} ${roman(i)}`, seed: hash2(sx, sy, seed + i * 7),
        ring: type === 'gas' ? rng() < 0.7 : rng() < 0.15,
      };
      p.light = Math.atan2(sec.star.y - p.y, sec.star.x - p.x);
      sec.planets.push(p);
      orbit += r + range(rng, 420, 650);
    }
  }

  // 太空站
  const stChance = home ? 1 : hasStar ? 0.7 : 0.14;
  if (rng() < stChance) {
    const types = Object.keys(STATION_TYPES);
    let type = home ? 'hub' : pick(rng, types);
    let x, y, h;
    if (sec.planets.length) {
      const p = pick(rng, sec.planets);
      const a = rng() * TAU;
      x = p.x + Math.cos(a) * (p.r + 300); y = p.y + Math.sin(a) * (p.r + 300); h = p.h + range(rng, -120, 120);
    } else {
      x = ox + range(rng, 900, SECTOR - 900); y = oy + range(rng, 900, SECTOR - 900); h = range(rng, -400, 400);
    }
    const nm = home ? '曙光' : makeName(rng, 2);
    const suffix = { mining: '礦業站', agri: '農業站', industry: '工業站', research: '研究站', hub: '貿易港' }[type];
    sec.stations.push({ id: `st${sx}_${sy}`, type, x, y, h, r: 90, name: nm + suffix, spin: rng() < 0.5 ? 1 : -1 });
  }

  // 小行星帶
  const fields = home ? 2 : 1 + Math.floor(rng() * 3);
  let aid = 0;
  for (let f = 0; f < fields; f++) {
    let fx = ox + range(rng, 400, SECTOR - 400), fy = oy + range(rng, 400, SECTOR - 400), fh = range(rng, -900, 900);
    if (sec.star && Math.hypot(fx - sec.star.x, fy - sec.star.y) < sec.star.r * 3) {
      const a = rng() * TAU; fx = sec.star.x + Math.cos(a) * sec.star.r * 4; fy = sec.star.y + Math.sin(a) * sec.star.r * 4;
    }
    const count = 8 + Math.floor(rng() * 14);
    const spread = range(rng, 350, 750);
    for (let i = 0; i < count; i++) {
      const a = rng() * TAU, rr = Math.sqrt(rng()) * spread, el = range(rng, -1, 1) * spread * 0.5;
      const roll = rng();
      const crystalChance = Math.min(0.06 + d * 0.025, 0.3);
      const ore = roll < crystalChance ? 'crystal' : roll < crystalChance + 0.3 ? 'ice' : 'iron';
      const r = range(rng, 22, 62) * (rng() < 0.1 ? 1.6 : 1);
      sec.asteroids.push({
        id: `a${sx}_${sy}_${aid++}`, x: fx + Math.cos(a) * rr, y: fy + Math.sin(a) * rr, h: fh + el, r, ore,
        hp: r * 2.2, maxHp: r * 2.2, rot: rng() * TAU, spin: range(rng, -0.4, 0.4), seed: hash2(sx * 31 + aid, sy, seed),
      });
    }
    // 危險區域的掠奪無人機
    if (!home && d > 2.2 && rng() < Math.min(0.25 + d * 0.06, 0.8)) {
      const dn = 1 + Math.floor(rng() * Math.min(1 + d / 2.5, 4));
      for (let k = 0; k < dn; k++) sec.drones.push({ id: `d${sx}_${sy}_${f}_${k}`, hx: fx + range(rng, -200, 200), hy: fy + range(rng, -200, 200), hh: fh + range(rng, -200, 200), lvl: Math.min(1 + Math.floor(d / 3), 4) });
    }
  }

  // 殘骸
  if (!home && rng() < 0.28) {
    sec.wrecks.push({ id: `w${sx}_${sy}`, x: ox + range(rng, 500, SECTOR - 500), y: oy + range(rng, 500, SECTOR - 500), h: range(rng, -800, 800), rot: rng() * TAU, seed: hash2(sx, sy, seed + 99), relic: rng() < 0.45 });
  }
  return sec;
}

export function nearbySectors(x, y, seed, rad = 1) {
  const [cx, cy] = sectorOf(x, y);
  const out = [];
  for (let j = -rad; j <= rad; j++) for (let i = -rad; i <= rad; i++) out.push(getSector(cx + i, cy + j, seed));
  return out;
}
