// 遊戲資料：貨物、站點類型、升級、行星類型、命名
export const GOODS = {
  iron:     { name: '鐵礦',     base: 12,  color: '#c9a68a', desc: '最常見的小行星礦物' },
  ice:      { name: '冰晶',     base: 9,   color: '#9fe3ff', desc: '可電解成氧氣（按 R）' },
  crystal:  { name: '星晶',     base: 46,  color: '#d48cff', desc: '深空小行星中的稀有晶體' },
  food:     { name: '合成食品', base: 20,  color: '#ffd36e', desc: '農業站的主要產品' },
  parts:    { name: '電子零件', base: 38,  color: '#7fffd0', desc: '工業站製造' },
  medical:  { name: '醫療包',   base: 56,  color: '#ff8f8f', desc: '緊急修補船體 +25（按 H），也是高價貿易品' },
  fuelcell: { name: '燃料電池', base: 28,  color: '#ffb057', desc: '緊急補充燃料（按 F）' },
  relic:    { name: '古代遺物', base: 240, color: '#ffe9a8', desc: '從殘骸中打撈的未知文物' },
};
export const GOOD_KEYS = Object.keys(GOODS);

// f < 1 代表該站生產（便宜、有販售），f > 1 代表需求（收購價高）
export const STATION_TYPES = {
  mining:   { name: '礦業站', color: '#ffb057', f: { iron: 0.6, ice: 0.65, crystal: 0.85, food: 1.4, parts: 1.3, medical: 1.45, fuelcell: 1.1, relic: 1.0 } },
  agri:     { name: '農業站', color: '#a6f08c', f: { food: 0.55, ice: 1.55, iron: 0.9, parts: 1.25, medical: 1.2, fuelcell: 1.0, crystal: 1.0, relic: 1.0 } },
  industry: { name: '工業站', color: '#7fd8ff', f: { parts: 0.6, fuelcell: 0.6, iron: 1.5, crystal: 1.35, food: 1.25, ice: 1.1, medical: 1.15, relic: 1.0 } },
  research: { name: '科研站', color: '#d48cff', f: { medical: 0.62, crystal: 1.6, relic: 1.55, parts: 1.25, food: 1.2, ice: 1.0, iron: 0.9, fuelcell: 1.05 } },
  hub:      { name: '貿易港', color: '#ff7a59', f: { iron: 1.0, ice: 1.0, crystal: 1.05, food: 0.95, parts: 0.95, medical: 1.0, fuelcell: 0.9, relic: 1.2 } },
};

export const UPGRADES = {
  engine: { name: '推進器',   desc: '加速度與最高速度', cost: 260 },
  tank:   { name: '燃料艙',   desc: '燃料容量',         cost: 200 },
  o2:     { name: '維生系統', desc: '氧氣容量與效率',   cost: 220 },
  hull:   { name: '裝甲',     desc: '船體耐久',         cost: 240 },
  cargo:  { name: '貨艙',     desc: '可載貨物數量',     cost: 230 },
  laser:  { name: '採礦雷射', desc: '傷害與射程',       cost: 280 },
};
export const MAX_LV = 6;
export const upCost = (k, lv) => Math.round(UPGRADES[k].cost * Math.pow(lv, 1.75));

export function shipStats(up) {
  return {
    thrust: 360 + (up.engine - 1) * 60,
    maxSpeed: 430 + (up.engine - 1) * 55,
    turn: 3.3 + (up.engine - 1) * 0.15,
    maxFuel: 100 + (up.tank - 1) * 40,
    maxO2: 100 + (up.o2 - 1) * 45,
    o2Drain: 0.5 * (1 - (up.o2 - 1) * 0.06),
    maxHull: 100 + (up.hull - 1) * 50,
    cargo: 20 + (up.cargo - 1) * 12,
    laserDps: 34 + (up.laser - 1) * 16,
    laserRange: 380 + (up.laser - 1) * 50,
  };
}

export const PLANET_TYPES = {
  rock:   { name: '岩石行星', pal: ['#3b2f2f', '#7a5c4d', '#b89a7a', '#e0cdb0'], atmo: '#ffd9b0', data: 90 },
  ice:    { name: '冰封行星', pal: ['#1d3a5c', '#4f8fb8', '#a8e0f0', '#f4fbff'], atmo: '#bff0ff', data: 110 },
  gas:    { name: '氣體巨星', pal: ['#5a2d1a', '#c26a3a', '#f0b27a', '#fbe3c2'], atmo: '#ffc89a', data: 140, bands: true },
  lava:   { name: '熔岩行星', pal: ['#1a0a0a', '#4a1410', '#d8401c', '#ffd25a'], atmo: '#ff6a3a', data: 160, glow: true },
  ocean:  { name: '海洋行星', pal: ['#06204a', '#0f5a8a', '#2fb0a0', '#e8f0c0'], atmo: '#7fe0ff', data: 180 },
  toxic:  { name: '毒霧行星', pal: ['#1e2a10', '#4f6a1c', '#a8c43a', '#e9f59a'], atmo: '#c8ff6a', data: 130, bands: true },
  violet: { name: '紫晶行星', pal: ['#1a0f33', '#4a2a8a', '#9a6ae0', '#f0d8ff'], atmo: '#d8a8ff', data: 200 },
};

const SYL = ['凱', '洛', '薩', '伊', '雷', '塔', '維', '諾', '賽', '奧', '芙', '卡', '蘭', '希', '墨', '珀', '翠', '恩', '索', '璃', '霍', '玄', '曦', '昂'];
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI'];
export function makeName(rng, len = 2) {
  let s = '';
  for (let i = 0; i < len; i++) s += SYL[Math.floor(rng() * SYL.length)];
  return s;
}
export const roman = (i) => ROMAN[i] || String(i + 1);
