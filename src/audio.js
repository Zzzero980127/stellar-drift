// 以 Web Audio 即時合成的音效（不需要音檔）
let ac = null, master = null, eng = null, las = null, noiseBuf = null;

function noise() {
  if (noiseBuf) return noiseBuf;
  noiseBuf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return noiseBuf;
}
function tone(freq, dur, type = 'sine', vol = 0.2, slide = 0) {
  if (!ac) return;
  const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master); o.start(t); o.stop(t + dur + 0.02);
}

export const Sfx = {
  init() {
    if (ac) { ac.resume?.(); return; }
    try {
      ac = new (window.AudioContext || window.webkitAudioContext)();
      master = ac.createGain(); master.gain.value = 0.5; master.connect(ac.destination);
      // 引擎：濾波噪音
      const src = ac.createBufferSource(); src.buffer = noise(); src.loop = true;
      const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 300;
      const g = ac.createGain(); g.gain.value = 0;
      src.connect(f).connect(g).connect(master); src.start();
      eng = { f, g };
      // 雷射：鋸齒波
      const o = ac.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 180;
      const lf = ac.createBiquadFilter(); lf.type = 'bandpass'; lf.frequency.value = 900; lf.Q.value = 3;
      const lg = ac.createGain(); lg.gain.value = 0;
      o.connect(lf).connect(lg).connect(master); o.start();
      las = { o, g: lg };
      // 環境音：低頻持續音
      const pad = ac.createOscillator(), pg = ac.createGain(); pad.type = 'sine'; pad.frequency.value = 55; pg.gain.value = 0.05;
      const pad2 = ac.createOscillator(); pad2.type = 'sine'; pad2.frequency.value = 82.4;
      const pg2 = ac.createGain(); pg2.gain.value = 0.03;
      pad.connect(pg).connect(master); pad2.connect(pg2).connect(master); pad.start(); pad2.start();
    } catch { ac = null; }
  },
  engine(v, boost) {
    if (!eng) return;
    const t = ac.currentTime;
    eng.g.gain.setTargetAtTime(v * (boost ? 0.32 : 0.18), t, 0.08);
    eng.f.frequency.setTargetAtTime(200 + v * (boost ? 900 : 450), t, 0.1);
  },
  laser(on) {
    if (!las) return;
    const t = ac.currentTime;
    las.g.gain.setTargetAtTime(on ? 0.05 : 0, t, 0.03);
    if (on) las.o.frequency.setTargetAtTime(160 + Math.random() * 40, t, 0.05);
  },
  blip() { tone(880 + Math.random() * 200, 0.08, 'triangle', 0.12, 1.5); },
  coin() { tone(988, 0.08, 'square', 0.06); setTimeout(() => tone(1318, 0.14, 'square', 0.06), 70); },
  hit() { tone(140, 0.2, 'sawtooth', 0.15, 0.4); },
  zap() { tone(620, 0.12, 'square', 0.04, 0.5); },
  warn() { tone(440, 0.15, 'square', 0.06); setTimeout(() => tone(440, 0.15, 'square', 0.06), 220); },
  dock() { tone(392, 0.2, 'sine', 0.12); setTimeout(() => tone(587, 0.3, 'sine', 0.12), 150); },
  discover() { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => tone(f, 0.35, 'triangle', 0.08), i * 90)); },
  boom(k = 1) {
    if (!ac) return;
    const t = ac.currentTime, s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = noise(); f.type = 'lowpass'; f.frequency.setValueAtTime(1200 * k, t); f.frequency.exponentialRampToValueAtTime(60, t + 0.8 * k);
    g.gain.setValueAtTime(0.4 * Math.min(k, 1.2), t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9 * k);
    s.connect(f).connect(g).connect(master); s.start(t); s.stop(t + 1.2 * k);
  },
};
