// =====================================================================
//  AudioManager — one place for every sound in the game.
//
//    audio.play(name, opts)   play a slot from SOUNDS (clip if assigned, else
//                             the procedural fallback), with per-play pitch
//                             randomisation, overlap caps and cooldowns
//    audio.gunshot(weapon)    layered player gunfire
//    audio.reloadPrompt()     "RELOAD!" announcer (clip -> SpeechSynthesis -> synth)
//    audio.music              BGM channel: start/stop with fades, mood + tempo
//    audio.update(dt, state)  per-frame: drives BGM mood from the game state
//
//  Signal flow:  sounds -> sfx / voice / music buses -> master -> limiter -> out
//  The limiter (a fast compressor) keeps big crowd-clears from clipping.
//
//  `sfx` at the bottom is the old API, kept so existing calls still work.
// =====================================================================
import { AUDIO_MIX, SOUNDS, MUSIC, MENU_MUSIC } from './audioConfig.js';

const rand = (a, b) => a + Math.random() * (b - a);
const pick = arr => arr[Math.floor(Math.random() * arr.length)];

// ---------------------------------------------------------------------
//  Synth building blocks (all scheduled at an explicit time `t`)
// ---------------------------------------------------------------------
function env(ac, t, peak, attack, dur, out) {
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(Math.max(0.0002, peak), t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(attack + 0.005, dur));
  g.connect(out); return g;
}
/** Filtered noise burst. */
function nz(A, t, dur, { type = 'bandpass', f = 1000, f1, Q = 1, peak = 0.5, attack = 0.002, rate = 1 }, out) {
  const ac = A.ac, s = ac.createBufferSource(); s.buffer = A.noiseBuf; s.playbackRate.value = rate;
  const bq = ac.createBiquadFilter(); bq.type = type; bq.Q.value = Q;
  bq.frequency.setValueAtTime(f, t); if (f1) bq.frequency.exponentialRampToValueAtTime(f1, t + dur);
  s.connect(bq).connect(env(ac, t, peak, attack, dur, out));
  s.start(t, Math.random() * Math.max(0, 1.9 - dur), dur + 0.05);
}
/** Oscillator blip with optional pitch sweep. */
function osc(A, t, dur, { type = 'sine', f = 440, f1, peak = 0.3, attack = 0.002 }, out) {
  const ac = A.ac, o = ac.createOscillator(); o.type = type;
  o.frequency.setValueAtTime(f, t); if (f1) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  o.connect(env(ac, t, peak, attack, dur, out)); o.start(t); o.stop(t + dur + 0.05);
}
/** Sharp metallic click (slides, hammers, empty chambers). */
function metalClick(A, t, out, peak = 0.5, f = 3200) {
  nz(A, t, 0.025, { f, Q: 9, peak }, out);
  osc(A, t, 0.012, { type: 'square', f: f * 0.5, peak: peak * 0.3 }, out);
  osc(A, t, 0.06, { type: 'triangle', f: f * 1.31, peak: peak * 0.18 }, out);
}
/** Brass/orchestra stab: detuned saws through an opening low-pass. */
function brass(A, t, out, freqs, dur, peak) {
  const ac = A.ac, lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 1.5;
  lp.frequency.setValueAtTime(500, t); lp.frequency.linearRampToValueAtTime(2600, t + 0.04); lp.frequency.exponentialRampToValueAtTime(800, t + dur);
  const g = env(ac, t, peak, 0.025, dur, out); lp.connect(g);
  for (const f of freqs) for (const d of [-7, 7]) {
    const o = ac.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = d;
    o.connect(lp); o.start(t); o.stop(t + dur + 0.05);
  }
}
/**
 * Tiny formant "voice": a buzzing source through moving vowel filters.
 * f0 = [[time, Hz], ...] pitch contour; vow = [[time, F1, F2], ...] vowel shape.
 */
function formantVoice(A, t, out, { dur, f0, vow, peak = 0.5, breath = 0.25, vib, r = 1 }) {
  const ac = A.ac, fr = 1 + (r - 1) * 0.5;
  const src = ac.createOscillator(); src.type = 'sawtooth';
  src.frequency.setValueAtTime(f0[0][1] * r, t);
  for (const [tt, f] of f0.slice(1)) src.frequency.exponentialRampToValueAtTime(f * r, t + tt);
  if (vib) { const l = ac.createOscillator(), lg = ac.createGain(); l.frequency.value = vib.rate; lg.gain.value = vib.depth * r; l.connect(lg).connect(src.frequency); l.start(t); l.stop(t + dur + 0.05); }
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(peak, t + 0.03);
  g.gain.setValueAtTime(peak, t + dur * 0.55); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  g.connect(out);
  const n = ac.createBufferSource(); n.buffer = A.noiseBuf;
  const ng = ac.createGain(); ng.gain.value = breath; n.connect(ng);
  const bands = [[1, 5, 3.2], [2, 7, 2.2], [null, 6, 0.6]];
  for (const [k, Q, amp] of bands) {
    const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = Q;
    if (k) { bp.frequency.setValueAtTime(vow[0][k] * fr, t); for (const v of vow.slice(1)) bp.frequency.linearRampToValueAtTime(v[k] * fr, t + v[0]); }
    else bp.frequency.value = 2700 * fr;
    const a = ac.createGain(); a.gain.value = amp;
    src.connect(bp); ng.connect(bp); bp.connect(a).connect(g);
  }
  src.start(t); src.stop(t + dur + 0.05); n.start(t, Math.random(), dur + 0.05);
}

// ---------------------------------------------------------------------
//  Procedural fallbacks: (A, t, out, r = pitch multiplier, o = opts) -> duration
// ---------------------------------------------------------------------
const GUN = {          // crack / body / punch / room tail / mechanism, per weapon
  handgun: { crack: 0.9, crackF: 2600, body: 0.55, bodyF: 1300, bodyLen: 0.22, punch: 0.9, punchF: [150, 45], punchLen: 0.16, tail: 0.16, tailLen: 0.5, mech: 'cock', mechAt: 0.06 },
  mg:      { crack: 0.75, crackF: 3200, body: 0.42, bodyF: 1700, bodyLen: 0.12, punch: 0.7, punchF: [130, 50], punchLen: 0.1, tail: 0.1, tailLen: 0.3, mech: 'bolt', mechAt: 0.03 },
  shotgun: { crack: 1.0, crackF: 2000, body: 0.9, bodyF: 800, bodyLen: 0.42, punch: 1.15, punchF: [110, 36], punchLen: 0.3, tail: 0.26, tailLen: 0.9, mech: 'pump', mechAt: 0.34 },
  grenade: { crack: 0.35, crackF: 1500, body: 0.65, bodyF: 500, bodyLen: 0.25, punch: 1.0, punchF: [95, 40], punchLen: 0.25, tail: 0.14, tailLen: 0.5, mech: 'cock', mechAt: 0.14 },
};
function gunshot(A, t, out, r, g) {
  // 1) transient crack: very short bright noise + a click
  nz(A, t, 0.045 / r, { type: 'highpass', f: g.crackF * r, Q: 0.7, peak: g.crack, attack: 0.0008 }, out);
  osc(A, t, 0.01, { type: 'square', f: 1900 * r, peak: g.crack * 0.35 }, out);
  // 2) body: mid "bang"
  nz(A, t, g.bodyLen / r, { type: 'lowpass', f: g.bodyF * r, f1: g.bodyF * 0.35 * r, Q: 0.8, peak: g.body, attack: 0.001 }, out);
  // 3) low-end punch: sine kick sweep
  osc(A, t, g.punchLen, { f: g.punchF[0] * r, f1: g.punchF[1] * r, peak: g.punch, attack: 0.001 }, out);
  // 4) street echo tail
  nz(A, t + 0.02, g.tailLen, { type: 'lowpass', f: 900 * r, f1: 250, peak: g.tail, attack: 0.03 }, out);
  // 5) mechanism
  const m = t + g.mechAt;
  if (g.mech === 'pump') SYN.reload(A, m, out, r * 0.92, { quiet: 0.55 });
  else metalClick(A, m, out, g.mech === 'bolt' ? 0.22 : 0.2, (g.mech === 'bolt' ? 3600 : 2600) * r);
  return g.tailLen + g.mechAt;
}
// Metal Slug-style screams: high, shouted, wobbling, then a long falling sweep. Distorted for arcade grit.
const SCREAMS = [
  { dur: 0.82, f0: [[0, 420], [0.08, 530], [0.35, 440], [0.82, 130]], vow: [[0, 850, 1250], [0.5, 800, 1200], [0.82, 500, 900]], vib: { rate: 7, depth: 28 } },     // "AAAARGH!"
  { dur: 0.72, f0: [[0, 340], [0.1, 610], [0.72, 170]], vow: [[0, 400, 800], [0.12, 900, 1320], [0.72, 600, 1000]], vib: { rate: 8, depth: 20 } },                    // "WAAAHH!"
  { dur: 0.9,  f0: [[0, 260], [0.06, 390], [0.9, 95]], vow: [[0, 350, 700], [0.1, 800, 1150], [0.9, 450, 800]], vib: { rate: 6, depth: 18 } },                       // "UWAAAGH..."
  { dur: 0.76, f0: [[0, 520], [0.2, 570], [0.76, 200]], vow: [[0, 350, 2200], [0.2, 820, 1300], [0.76, 600, 1000]], vib: { rate: 9, depth: 30 } },                   // "EEEYAAGH!"
  { dur: 0.42, f0: [[0, 480], [0.05, 580], [0.42, 210]], vow: [[0, 700, 1700], [0.42, 650, 1100]] },                                                                 // "GYAH!"
];
let screamCurve;
function screamDrive(ac, out) {                 // soft-clip waveshaper: the shouted, overdriven arcade sample sound
  if (!screamCurve) {
    screamCurve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; screamCurve[i] = Math.tanh(x * 3.2) / Math.tanh(3.2); }
  }
  const ws = ac.createWaveShaper(); ws.curve = screamCurve; ws.oversample = '2x';
  const pre = ac.createGain(); pre.gain.value = 1.8; const post = ac.createGain(); post.gain.value = 0.55;
  pre.connect(ws).connect(post).connect(out); return pre;
}
const DEATH = {
  shout: { dur: 0.3, f0: [[0, 180], [0.05, 235], [0.3, 120]], vow: [[0, 620, 1150], [0.3, 520, 1000]], breath: 0.3 },
  cry:   { dur: 0.85, f0: [[0, 240], [0.1, 310], [0.5, 270], [0.85, 110]], vow: [[0, 760, 1220], [0.6, 700, 1150], [0.85, 450, 900]], vib: { rate: 6, depth: 14 }, breath: 0.22 },
  groan: { dur: 0.55, f0: [[0, 150], [0.55, 82]], vow: [[0, 520, 860], [0.55, 380, 700]], breath: 0.4 },
  yelp:  { dur: 0.34, f0: [[0, 320], [0.06, 390], [0.34, 200]], vow: [[0, 820, 1320], [0.34, 650, 1100]], breath: 0.2 },
};
const SYN = {
  shot_handgun: (A, t, out, r) => gunshot(A, t, out, r, GUN.handgun),
  shot_mg:      (A, t, out, r) => gunshot(A, t, out, r, GUN.mg),
  shot_shotgun: (A, t, out, r) => gunshot(A, t, out, r, GUN.shotgun),
  shot_grenade: (A, t, out, r) => gunshot(A, t, out, r, GUN.grenade),
  dryFire(A, t, out, r) {          // hammer falling on an empty chamber
    metalClick(A, t, out, 0.75, 4200 * r);
    osc(A, t, 0.09, { type: 'triangle', f: 2900 * r, peak: 0.12 }, out);
    return 0.12;
  },
  reload(A, t, out, r, o = {}) {   // 0.18 s slide rack: pull back, scrape, slam forward
    const q = o.quiet ?? 1;
    metalClick(A, t, out, 0.45 * q, 2800 * r);
    nz(A, t + 0.02, 0.1, { f: 5200 * r, Q: 2, peak: 0.08 * q, attack: 0.02 }, out);
    metalClick(A, t + 0.14 / r, out, 0.6 * q, 2100 * r);
    osc(A, t + 0.14 / r, 0.05, { f: 520 * r, f1: 300, peak: 0.25 * q }, out);
    return 0.18;
  },
  weaponSwitch(A, t, out, r) { metalClick(A, t, out, 0.3, 2400 * r); metalClick(A, t + 0.07, out, 0.25, 3000 * r); return 0.12; },
  hitConfirm(A, t, out, r, o = {}) {
    osc(A, t, 0.035, { type: 'square', f: (o.kill ? 1500 : 2100) * r, peak: 0.13 }, out);
    if (o.kill) osc(A, t + 0.035, 0.05, { type: 'square', f: 900 * r, peak: 0.12 }, out);
    return 0.1;
  },
  coverEnter(A, t, out, r) {       // cloth/gear rustle, then body hitting the cover
    for (let i = 0; i < 4; i++) nz(A, t + i * 0.045 + rand(0, 0.02), rand(0.05, 0.09), { f: rand(1400, 2600) * r, Q: 0.8, peak: rand(0.08, 0.16), attack: 0.01 }, out);
    metalClick(A, t + 0.05, out, 0.08, 1800 * r);                                  // gear jingle
    osc(A, t + 0.07, 0.22, { f: 95 * r, f1: 38, peak: 0.85, attack: 0.002 }, out);  // heavy thud
    nz(A, t + 0.07, 0.15, { type: 'lowpass', f: 420 * r, peak: 0.5 }, out);
    return 0.3;
  },
  coverExit(A, t, out, r) {
    for (let i = 0; i < 3; i++) nz(A, t + i * 0.04, 0.06, { f: rand(1600, 3000) * r, Q: 0.9, peak: 0.1, attack: 0.008 }, out);
    return 0.16;
  },
  enemyShot(A, t, out, r, o = {}) {  // a bit further away: duller crack, more echo
    const v = o.loud ?? 1;
    nz(A, t, 0.03, { type: 'highpass', f: 2200 * r, peak: 0.35 * v }, out);
    nz(A, t, 0.2, { type: 'lowpass', f: 1100 * r, f1: 300, peak: 0.55 * v }, out);
    osc(A, t, 0.12, { f: 120 * r, f1: 45, peak: 0.4 * v }, out);
    nz(A, t + 0.05, 0.6, { type: 'lowpass', f: 700, f1: 200, peak: 0.12 * v, attack: 0.04 }, out);
    return 0.65;
  },
  whiz(A, t, out, r) {             // supersonic snap + Doppler whoosh
    nz(A, t, 0.012, { type: 'highpass', f: 6000, peak: 0.45 }, out);
    nz(A, t, 0.22, { f: 4800 * r, f1: 1300 * r, Q: 7, peak: 0.5, attack: 0.03 }, out);
    osc(A, t + 0.01, 0.16, { type: 'sine', f: 3400 * r, f1: 1600 * r, peak: 0.06 }, out);
    return 0.25;
  },
  ricochet(A, t, out, r) {         // metal ping that whines away
    const f = rand(2200, 3100) * r;
    nz(A, t, 0.02, { type: 'highpass', f: 3500, peak: 0.3 }, out);
    osc(A, t, 0.26, { f, f1: f * 0.45, peak: 0.16 }, out);
    osc(A, t, 0.1, { type: 'triangle', f: f * 1.5, peak: 0.06 }, out);
    return 0.3;
  },
  chip(A, t, out, r) {             // wood / stone chunk, small ping
    nz(A, t, 0.06, { f: 2400 * r, Q: 1.5, peak: 0.3 }, out);
    nz(A, t, 0.1, { type: 'lowpass', f: 900 * r, peak: 0.18 }, out);
    if (Math.random() < 0.5) osc(A, t + 0.01, 0.12, { f: 1500 * r, f1: 900, peak: 0.04 }, out);
    return 0.15;
  },
  thud(A, t, out, r) { nz(A, t, 0.12, { f: 900 * r, Q: 1.2, peak: 0.5 }, out); osc(A, t, 0.1, { f: 140 * r, f1: 60, peak: 0.3 }, out); return 0.15; },
  clang(A, t, out, r) {
    osc(A, t, 0.3, { type: 'triangle', f: 520 * r, f1: 330 * r, peak: 0.25 }, out);
    osc(A, t, 0.18, { type: 'square', f: 1240 * r, peak: 0.05 }, out);
    nz(A, t, 0.03, { type: 'highpass', f: 3000, peak: 0.3 }, out);
    return 0.3;
  },
  boom(A, t, out, r) {
    nz(A, t, 0.06, { type: 'highpass', f: 1500, peak: 0.5 }, out);
    nz(A, t, 1.0, { type: 'lowpass', f: 700 * r, f1: 120, peak: 1.0, attack: 0.003 }, out);
    osc(A, t, 0.45, { f: 80 * r, f1: 28, peak: 1.0 }, out);
    return 1.0;
  },
  fuse(A, t, out, r) { nz(A, t, 0.25, { type: 'highpass', f: 3000 * r, peak: 0.12 }, out); return 0.25; },
  hurt(A, t, out, r) {             // body impact + throaty grunt
    nz(A, t, 0.25, { type: 'lowpass', f: 380, peak: 0.9 }, out);
    osc(A, t, 0.2, { f: 110, f1: 45, peak: 0.6 }, out);
    formantVoice(A, t, out, { dur: 0.26, f0: [[0, 150], [0.22, 85]], vow: [[0, 600, 1000], [0.26, 500, 900]], peak: 0.55, breath: 0.35, r });
    return 0.3;
  },
  telegraph(A, t, out) {
    osc(A, t, 0.09, { type: 'sawtooth', f: 880, peak: 0.12 }, out);
    osc(A, t + 0.1, 0.12, { type: 'sawtooth', f: 1320, peak: 0.12 }, out);
    return 0.25;
  },
  bossWarning(A, t, out) {          // fire-bell clangs over a low two-note siren, then a minor brass stab
    for (let i = 0; i < 6; i++) { const tt = t + i * 0.16; osc(A, tt, 0.3, { type: 'triangle', f: 1480, f1: 1400, peak: 0.16 }, out); osc(A, tt, 0.22, { type: 'square', f: 2960, peak: 0.03 }, out); }
    for (let i = 0; i < 2; i++) { osc(A, t + i * 0.5, 0.48, { type: 'sawtooth', f: 330, f1: 440, peak: 0.08, attack: 0.05 }, out); osc(A, t + 0.25 + i * 0.5, 0.25, { type: 'sawtooth', f: 440, f1: 330, peak: 0.06 }, out); }
    brass(A, t + 1.0, out, [110, 130.8, 164.8, 220], 1.1, 0.32);
    osc(A, t + 1.0, 0.9, { f: 55, f1: 40, peak: 0.5 }, out);
    nz(A, t + 1.0, 1.2, { type: 'highpass', f: 4500, peak: 0.1 }, out);
    return 2.1;
  },
  bossTelegraph(A, t, out, r) {     // spur jingle (two bright clinks) then a hawk's descending screech
    metalClick(A, t, out, 0.35, 4200 * r); metalClick(A, t + 0.07, out, 0.25, 5200 * r);
    const ac = A.ac, o = ac.createOscillator(), vib = ac.createOscillator(), vg = ac.createGain(), bp = ac.createBiquadFilter();
    o.type = 'sawtooth'; bp.type = 'bandpass'; bp.frequency.value = 2600 * r; bp.Q.value = 3;
    o.frequency.setValueAtTime(2900 * r, t + 0.1); o.frequency.exponentialRampToValueAtTime(3300 * r, t + 0.16); o.frequency.exponentialRampToValueAtTime(1500 * r, t + 0.5);
    vib.frequency.value = 38; vg.gain.value = 90; vib.connect(vg).connect(o.frequency);
    o.connect(bp).connect(env(ac, t + 0.1, 0.22, 0.02, 0.42, out)); o.start(t + 0.1); o.stop(t + 0.6); vib.start(t + 0.1); vib.stop(t + 0.6);
    nz(A, t + 0.1, 0.35, { f: 3000 * r, f1: 1600, Q: 4, peak: 0.08, attack: 0.02 }, out);
    return 0.6;
  },
  smokeBomb(A, t, out, r) { nz(A, t, 0.08, { type: 'lowpass', f: 600 * r, peak: 0.7 }, out); nz(A, t + 0.02, 0.6, { type: 'bandpass', f: 1200 * r, f1: 500, Q: 0.7, peak: 0.25, attack: 0.03 }, out); return 0.65; },
  knifeThrow(A, t, out, r) { for (let i = 0; i < 3; i++) nz(A, t + i * 0.08, 0.2, { f: 2600 * r, f1: 900 * r, Q: 5, peak: 0.3, attack: 0.04 }, out); return 0.45; },
  steam(A, t, out, r) { nz(A, t, 1.2, { type: 'highpass', f: 3500 * r, f1: 2200, peak: 0.2, attack: 0.05 }, out); metalClick(A, t + 0.05, out, 0.2, 2600); return 1.2; },
  pickup(A, t, out) { [660, 880, 1320].forEach((f, i) => osc(A, t + i * 0.06, 0.08, { type: 'square', f, peak: 0.12 }, out)); return 0.25; },
  combo(A, t, out, r, o = {}) { osc(A, t, 0.06, { type: 'triangle', f: 500 + (o.level || 1) * 70, peak: 0.1 }, out); return 0.07; },
  clear(A, t, out) {               // brass fanfare
    const n = [523.3, 659.3, 784, 1046.5];
    n.forEach((f, i) => brass(A, t + i * 0.11, out, [f, f / 2], 0.16, 0.22));
    brass(A, t + 0.46, out, [523.3, 659.3, 784, 261.6], 0.9, 0.3);
    nz(A, t + 0.46, 1.2, { type: 'highpass', f: 5000, peak: 0.15 }, out);
    return 1.4;
  },
  enemyDeathScreams(A, t, out, r) {   // procedural fallback scream
    const v = pick(SCREAMS), drive = screamDrive(A.ac, out);
    formantVoice(A, t, drive, { ...v, peak: 0.75, breath: 0.3, r });
    nz(A, t, 0.05, { f: 2500 * r, Q: 1, peak: 0.12 }, out);              // sharp intake at the start
    return v.dur;
  },
  deathVoice(A, t, out, r) {
    const kind = pick(['shout', 'shout', 'cry', 'cry', 'groan', 'yelp', 'radio']);
    if (kind === 'radio') {        // radio squawk cut off mid-word
      const ac = A.ac, hp = ac.createBiquadFilter(), lp = ac.createBiquadFilter();
      hp.type = 'highpass'; hp.frequency.value = 600; lp.type = 'lowpass'; lp.frequency.value = 2800; hp.connect(lp).connect(out);
      osc(A, t, 0.03, { type: 'square', f: 1250, peak: 0.08 }, out);
      formantVoice(A, t + 0.03, hp, { ...DEATH.shout, dur: 0.24, peak: 0.9, r });
      nz(A, t + 0.03, 0.26, { f: 1800, Q: 1.2, peak: 0.12 }, out);
      return 0.3;
    }
    const v = DEATH[kind];
    formantVoice(A, t, out, { ...v, peak: 0.6, r });
    return v.dur;
  },
  reloadVoice(A, t, out, r) {      // synth fallback for "re-LOAD!" (radio announcer flavour)
    const ac = A.ac, hp = ac.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 300; hp.connect(out);
    formantVoice(A, t, hp, { dur: 0.13, f0: [[0, 175], [0.13, 195]], vow: [[0, 320, 2200], [0.13, 380, 1900]], peak: 0.7, breath: 0.2, r });
    formantVoice(A, t + 0.12, hp, { dur: 0.32, f0: [[0, 225], [0.1, 230], [0.32, 140]], vow: [[0, 470, 820], [0.15, 520, 900], [0.32, 420, 780]], peak: 0.9, breath: 0.2, r });
    nz(A, t + 0.42, 0.03, { f: 3000, peak: 0.15 }, hp);
    return 0.48;
  },
};

// ---------------------------------------------------------------------
//  BGM channel
// ---------------------------------------------------------------------
// A-minor progression (Am F G Em): bass root + triad, one chord per bar
const CHORDS = [[110, [220, 261.6, 329.6]], [87.31, [174.6, 220, 261.6]], [98, [196, 246.9, 293.7]], [82.41, [164.8, 196, 246.9]]];
const BASS = [1, 0, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 1, 1];

class MusicChannel {
  constructor(A) {
    this.A = A; const ac = A.ac;
    this.fade = ac.createGain(); this.fade.gain.value = 0;
    this.lp = ac.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 18000; this.lp.Q.value = 0.7;
    this.level = ac.createGain(); this.level.gain.value = MUSIC.volume;
    this.fade.connect(this.lp).connect(this.level).connect(A.bus.music);
    this.tempo = 1; this.targetTempo = 1; this.intensity = 0.5; this.mood = null; this.playing = false;
  }
  /** Start the loop with a fade-in. With a track file that's still loading, it starts as soon as it's ready. */
  start(fade = MUSIC.fadeIn) {
    if (this.playing) return;
    this.playing = true;
    if (MUSIC.url && !this.A.bgmSettled) {                               // still decoding: wait instead of playing the synth loop
      const token = this.token = {};
      this.A.prefetch();
      this.A.bgmReady.then(() => { if (this.playing && this.token === token) { this.playing = false; this.start(fade); } });
      return;
    }
    const ac = this.A.ac, now = ac.currentTime, g = this.fade.gain;
    g.cancelScheduledValues(now); g.setValueAtTime(0.0001, now); g.linearRampToValueAtTime(1, now + fade);
    const clip = this.A.clips.__bgm?.[0] ?? this.A.bgmBuffer;
    if (clip) {
      this.src = ac.createBufferSource(); this.src.buffer = clip; this.src.loop = true;
      if (MUSIC.loopEnd) { this.src.loopStart = MUSIC.loopStart || 0; this.src.loopEnd = Math.min(MUSIC.loopEnd, clip.duration); }
      this.src.playbackRate.value = this.targetTempo; this.src.connect(this.fade); this.src.start();
    } else {
      this.step = 0; this.next = now + 0.08;
      this.timer = setInterval(() => this.pump(), 25);
    }
  }
  /** Fade out and stop. */
  stop(fade = MUSIC.fadeOut) {
    if (!this.playing) return;
    const ac = this.A.ac, now = ac.currentTime, g = this.fade.gain;
    this.playing = false; this.token = null;
    g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(0.0001, now + fade);
    const timer = this.timer, src = this.src; this.timer = null; this.src = null;
    setTimeout(() => { clearInterval(timer); try { src?.stop(); } catch { /* already stopped */ } }, fade * 1000 + 60);
  }
  /** Mood from MUSIC.moods: volume, low-pass cutoff and how busy the arrangement is. */
  setMood(name) {
    if (name === this.mood) return;
    this.mood = name;
    const m = MUSIC.moods[name], now = this.A.ac.currentTime;
    this.level.gain.setTargetAtTime(MUSIC.volume * m.gain, now, 0.25);
    this.lp.frequency.setTargetAtTime(m.cutoff, now, 0.2);
    this.intensity = m.intensity;
  }
  /** Urgent = timer running out: 1.12x tempo (and pitch, for a clip track). */
  setUrgent(on) {
    this.targetTempo = on ? MUSIC.urgentTempo : 1;
    this.src?.playbackRate.setTargetAtTime(this.targetTempo, this.A.ac.currentTime, 0.3);
  }
  // look-ahead scheduler: queue 16th notes slightly ahead of the audio clock
  pump() {
    const ac = this.A.ac;
    if (this.next < ac.currentTime - 0.05) this.next = ac.currentTime + 0.02;   // tab was throttled: skip, don't burst
    while (this.next < ac.currentTime + 0.15) {
      this.tempo += (this.targetTempo - this.tempo) * 0.08;
      this.playStep(this.step, this.next);
      this.next += 60 / (MUSIC.bpm * this.tempo) / 4;
      this.step = (this.step + 1) % 64;
    }
  }
  playStep(s, t) {
    const A = this.A, out = this.fade, I = this.intensity, bar = s >> 4, st = s & 15;
    const [root, tri] = CHORDS[bar];
    // drums: breakbeat kick, backbeat snare with ghosts and a fill, hats
    if ((bar === 3 ? [0, 3, 8, 10, 13] : [0, 3, 8, 10]).includes(st)) {
      osc(A, t, 0.22, { f: 150, f1: 42, peak: 0.9 }, out); nz(A, t, 0.012, { type: 'highpass', f: 4000, peak: 0.15 }, out);
    }
    const snare = v => { nz(A, t, 0.16, { f: 1800, Q: 0.7, peak: 0.45 * v }, out); osc(A, t, 0.08, { type: 'triangle', f: 210, f1: 160, peak: 0.25 * v }, out); };
    if (st === 4 || st === 12) snare(1);
    else if (I > 0.6 && (st === 7 || st === 15)) snare(0.22);
    if (bar === 3 && st >= 13) snare(0.45 + (st - 13) * 0.2);
    if (st % 2 === 0 || I > 0.5) {
      const open = st === 6 || st === 14;
      nz(A, t, open ? 0.16 : 0.03, { type: 'highpass', f: 8000, peak: (st % 4 === 2 ? 0.16 : 0.1) * (0.6 + I * 0.4) }, out);
    }
    if (s === 0) nz(A, t, 1.4, { type: 'highpass', f: 5000, peak: 0.16 }, out);          // crash at the top of the phrase
    // driving 16th bass with a filter pluck
    if (BASS[st]) {
      const ac = A.ac, f = root * (st % 4 === 2 ? 2 : 1), o = ac.createOscillator(), lp = ac.createBiquadFilter();
      o.type = 'sawtooth'; o.frequency.value = f;
      lp.type = 'lowpass'; lp.Q.value = 4; lp.frequency.setValueAtTime(1100, t); lp.frequency.exponentialRampToValueAtTime(180, t + 0.12);
      o.connect(lp).connect(env(ac, t, 0.22, 0.003, 0.13, out)); o.start(t); o.stop(t + 0.18);
      osc(A, t, 0.12, { f: f / 2, peak: 0.12 }, out);
    }
    // orchestral brass stabs: long on the downbeat, "dun-dun" pushes
    if (st === 0) brass(A, t, out, tri, 0.42, 0.2);
    if (st === 6 || st === 10) brass(A, t, out, tri, 0.12, 0.15 * (0.5 + I * 0.5));
    // lead arpeggio when the fight is on
    if (I > 0.7) {
      const n = tri[[0, 1, 2, 1][st % 4]] * (st >= 8 ? 4 : 2);
      osc(A, t, 0.09, { type: 'square', f: n, peak: 0.035 }, out);
    }
  }
}

// ---------------------------------------------------------------------
//  AudioManager
// ---------------------------------------------------------------------
export class AudioManager {
  constructor() {
    this.ac = null; this.clips = {}; this.active = {}; this.lastPlay = {}; this.playing = {}; this.music = null;
    // player options (Option menu), remembered in this browser
    let s = {}; try { s = JSON.parse(localStorage.getItem('killShotLegacy.audio')) || {}; } catch {}
    this.musicOn = s.music !== false; this.sfxOn = s.sfx !== false;
  }
  saveOptions() { try { localStorage.setItem('killShotLegacy.audio', JSON.stringify({ music: this.musicOn, sfx: this.sfxOn })); } catch {} }
  /** Option menu: background music (game BGM + menu theme) on / off. */
  setMusic(on) {
    this.musicOn = !!on; this.saveOptions();
    if (this.bus) this.bus.music.gain.setTargetAtTime(on ? AUDIO_MIX.music : 0, this.ac.currentTime, 0.05);
    if (this.menuMusic?.el) this.menuMusic.el.muted = !on;
  }
  /** Option menu: sound effects (gunfire, hits, explosions, announcer voice) on / off. */
  setSfx(on) {
    this.sfxOn = !!on; this.saveOptions();
    for (const k of ['sfx', 'voice']) if (this.bus) this.bus[k].gain.setTargetAtTime(on ? AUDIO_MIX[k] : 0, this.ac.currentTime, 0.05);
    if (!on && 'speechSynthesis' in window) speechSynthesis.cancel();
  }

  /** Lazily create the graph (browsers require a user gesture before audio can start). */
  init() {
    if (this.ac) return;
    const ac = this.ac = new (window.AudioContext || window.webkitAudioContext)();
    this.limiter = ac.createDynamicsCompressor();
    this.limiter.threshold.value = -8; this.limiter.knee.value = 6; this.limiter.ratio.value = 12;
    this.limiter.attack.value = 0.002; this.limiter.release.value = 0.15;
    this.master = ac.createGain(); this.master.gain.value = AUDIO_MIX.master;
    this.master.connect(this.limiter).connect(ac.destination);
    this.bus = {};
    for (const k of ['sfx', 'voice', 'music']) { this.bus[k] = ac.createGain(); this.bus[k].gain.value = (k === 'music' ? this.musicOn : this.sfxOn) ? AUDIO_MIX[k] : 0; this.bus[k].connect(this.master); }
    this.noiseBuf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
    const d = this.noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.music = new MusicChannel(this);
  }
  /** Call from a click/tap: resumes the context and starts loading any assigned clips. */
  /**
   * Download and decode the BGM at page load, so it starts the moment START is pressed.
   * Decoding uses an OfflineAudioContext, which browsers allow before any click.
   */
  prefetch() {
    if (!MUSIC.url || this.bgmReady) return;
    this.bgmReady = fetch(encodeURI(MUSIC.url))
      .then(r => (r.ok ? r.arrayBuffer() : Promise.reject(new Error('HTTP ' + r.status))))
      .then(bytes => new OfflineAudioContext(2, 1, 48000).decodeAudioData(bytes))
      .then(buf => (MUSIC.loopEnd ? this.bakeLoopSeam(buf, MUSIC.loopStart || 0, Math.min(MUSIC.loopEnd, buf.duration)) : buf))
      .catch(e => { console.warn('[audio] BGM unavailable:', MUSIC.url, e.message, '- using procedural music'); return null; })
      .then(buf => { this.bgmBuffer = buf; this.bgmSettled = true; return buf; });   // kept synchronously so START can use it at once
  }
  unlock() {
    this.init(); this.ac.resume?.();
    if ('speechSynthesis' in window) speechSynthesis.getVoices();   // warm up the voice list
    if (!this.loading) this.loading = this.loadClips().then(() => { this.loaded = true; });
  }
  async loadClips() {
    const jobs = await Promise.all(Object.entries(SOUNDS).map(async ([name, s]) => [name, s.url ?? (s.prefix ? await this.numberedFiles(s) : null)]));
    if (MUSIC.url) jobs.push(['__bgm', null]);   // handled below (uses the prefetched bytes)
    const bgm = MUSIC.url && (async () => {
      this.prefetch();
      const buf = await this.bgmReady;
      if (buf) { this.clips.__bgm = [buf]; console.log(`[audio] BGM loaded (${buf.duration.toFixed(1)} s)`); }
    })();
    await Promise.all(jobs.map(async ([name, url]) => {
      const urls = [url].flat().filter(Boolean); if (!urls.length) return;
      const bufs = [];
      for (const u of urls) {
        const alts = Array.isArray(u) ? u : [u];            // numbered slots: try .wav, then .ogg, then .mp3
        for (const a of alts) {
          try {
            const res = await fetch(encodeURI(a)); if (!res.ok) continue;     // encodeURI: file names may contain spaces
            const buf = await this.ac.decodeAudioData(await res.arrayBuffer());
            bufs.push(SOUNDS[name]?.trimSilence ? this.trimSilence(buf) : buf); break;
          } catch (e) { console.warn('[audio] could not decode', a); }
        }
      }
      if (bufs.length) { this.clips[name] = bufs; console.log(`[audio] ${name}: ${bufs.length} clip(s) loaded`); }
    }));
    await bgm;
  }
  /**
   * Trim a clip: drop silence before the sound starts (so it lands on the frame it's triggered),
   * and cut at the first ~0.25 s of near-silence after it (stray clicks in a long silent tail
   * are dropped too), keeping a 60 ms fade so the cut isn't audible.
   */
  trimSilence(buf, threshold = 0.01, gap = 0.25) {
    const sr = buf.sampleRate, win = Math.round(sr * 0.02), ch = [...Array(buf.numberOfChannels)].map((_, i) => buf.getChannelData(i));
    let firstLoud = -1, lastLoud = -1, quiet = 0, end = buf.length;
    for (let i = 0; i + win <= buf.length; i += win) {
      let e = 0; for (const d of ch) for (let j = i; j < i + win; j++) e += d[j] * d[j];
      if (Math.sqrt(e / (win * ch.length)) > threshold) { if (firstLoud < 0) firstLoud = i; lastLoud = i + win; quiet = 0; }
      else if (lastLoud >= 0 && (quiet += win) >= gap * sr) { end = lastLoud; break; }
    }
    if (firstLoud < 0) return buf;                                   // all silent: leave it alone
    const start = Math.max(0, firstLoud - Math.round(sr * 0.005));    // keep 5 ms before the onset
    const fade = Math.round(sr * 0.06), stop = Math.min(buf.length, end + fade), len = stop - start;
    if (start === 0 && stop >= buf.length) return buf;
    const out = this.ac.createBuffer(ch.length, len, sr);
    ch.forEach((d, c) => { const o = out.getChannelData(c); o.set(d.subarray(start, stop)); for (let i = 0; i < Math.min(fade, len); i++) o[len - 1 - i] *= i / fade; });
    return out;
  }

  /**
   * Make loopEnd -> loopStart seamless: crossfade the audio just before loopEnd into the audio
   * just before loopStart (equal-power, 50 ms), so the sample at loopEnd matches loopStart exactly.
   */
  bakeLoopSeam(buf, loopStart, loopEnd, xf = 0.05) {
    const sr = buf.sampleRate, n = Math.round(xf * sr), e = Math.round(loopEnd * sr), s = Math.round(loopStart * sr);
    if (s < n || e > buf.length || e - s < n * 4) return buf;
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < n; i++) {
        const k = i / n, a = Math.cos(k * Math.PI / 2), b = Math.sin(k * Math.PI / 2);
        d[e - n + i] = d[e - n + i] * a + d[s - n + i] * b;
      }
    }
    return buf;
  }

  /**
   * Numbered clip files: prefix + 01..count + extension, e.g. _asset/audio/enemy_die_01.wav.
   * Asks the game server which files exist (no 404 noise); if it can't list folders,
   * falls back to trying every name (.wav, then .ogg, then .mp3).
   */
  async numberedFiles(s) {
    const names = Array.from({ length: s.count }, (_, i) => s.extensions.map(ext => s.prefix + String(i + 1).padStart(2, '0') + ext));
    try {
      const res = await fetch('/__list?dir=' + encodeURIComponent(s.folder));
      if (res.ok) {
        const have = new Set((await res.json()).map(n => n.toLowerCase()));
        return names.map(alts => alts.find(n => have.has(n))).filter(Boolean).map(n => s.folder + n);
      }
    } catch { /* static host without the list endpoint */ }
    return names.map(alts => alts.map(n => s.folder + n));
  }

  /**
   * Play a sound slot. opts: { vol, pitch (extra multiplier), pan (-1..1), delay (s), ...synth opts }
   * Returns false if it was dropped by maxVoices / cooldown.
   */
  play(name, o = {}) {
    if (!this.ac) this.init();
    const slot = SOUNDS[name] || {}, ac = this.ac, now = ac.currentTime, t = now + (o.delay || 0);
    if (slot.cooldown && now - (this.lastPlay[name] ?? -1e9) < slot.cooldown) return false;
    const live = (this.active[name] || []).filter(end => end > now);
    if (slot.maxVoices && live.length >= slot.maxVoices) return false;          // prevent pile-ups / clipping
    this.lastPlay[name] = now;
    const [p0, p1] = slot.pitch || [1, 1], r = (o.pitch ?? 1) * rand(p0, p1);
    let out = ac.createGain(); out.gain.value = (slot.volume ?? 1) * (o.vol ?? 1);
    out.connect(this.bus[slot.bus || 'sfx']);
    if (o.pan) { const p = ac.createStereoPanner(); p.pan.value = o.pan; p.connect(out); out = p; }
    let dur;
    const clip = this.clips[name];
    if (clip) {
      const src = ac.createBufferSource(); src.buffer = pick(clip); src.playbackRate.value = r;
      src.connect(out); src.start(t); dur = src.buffer.duration / r; this.playing[name] = { src, out };
    } else dur = SYN[name]?.(this, t, out, r, o) ?? 0;
    live.push(t + dur); this.active[name] = live;
    return true;
  }

  /** Cut a playing clip short, with a quick fade so it doesn't click. */
  stop(name) {
    const p = this.playing[name]; if (!p) return;
    p.out.gain?.setTargetAtTime(0, this.ac.currentTime, 0.02); p.src.stop(this.ac.currentTime + 0.1);
    delete this.playing[name]; this.active[name] = [];
  }

  /**
   * Enemy death scream. A kill within streakWindow (0.8 s) of the previous one is a multi-kill:
   * its scream is staggered by streakStagger (0.05 s) per kill so up to maxVoices (3) overlap
   * like an arcade crowd; further kills in the same burst stay silent to avoid mush/clipping.
   */
  enemyDeathScream() {
    if (!this.ac) this.init();
    const s = SOUNDS.enemyDeathScreams, now = this.ac.currentTime;
    this.killTimes = (this.killTimes || []).filter(t => now - t < s.streakWindow);
    const n = this.killTimes.length; this.killTimes.push(now);
    if (n >= s.maxVoices) return false;
    if (n === 0) {                                          // a lone kill always gets its scream: older tails don't block it
      this.active.enemyDeathScreams = (this.active.enemyDeathScreams || []).slice(-(s.maxVoices - 1));
    }
    return this.play('enemyDeathScreams', { delay: n * s.streakStagger });
  }

  /** Player gunfire: crack + mechanism + punch, pitch-randomised per shot. */
  gunshot(weapon) { return this.play('shot_' + weapon); }

  /** "RELOAD!" announcer, rate-limited by SOUNDS.reloadVoice.cooldown. */
  /** Announcer callout, e.g. announce('Shotgun!'): a clip in SOUNDS.voice_<weapon> if loaded, else the speech voice. */
  announce(text) {
    if (!this.ac) this.init();
    if (!this.sfxOn) return false;
    const key = { 'Machine Gun!': 'voice_mg', 'Shotgun!': 'voice_shotgun', 'Grenade!': 'voice_grenade' }[text];
    if (key && this.clips[key]) return this.play(key);
    const voices = 'speechSynthesis' in window ? speechSynthesis.getVoices() : [];
    if (!voices.length) return false;
    this.lastPlay.reloadVoice = this.ac.currentTime;           // don't let "Reload!" talk over it
    const u = new SpeechSynthesisUtterance(text);
    u.voice = voices.find(v => /en[-_]US/i.test(v.lang) && /male|david|guy|mark/i.test(v.name)) || voices.find(v => /^en/i.test(v.lang)) || null;
    u.rate = 1.15; u.pitch = 0.55; u.volume = Math.min(1, AUDIO_MIX.voice);
    speechSynthesis.cancel(); speechSynthesis.speak(u);
    return true;
  }
  reloadPrompt() {
    const slot = SOUNDS.reloadVoice;
    if (!this.sfxOn) return false;
    if (!this.ac) this.init();
    const now = this.ac.currentTime;
    if (now - (this.lastPlay.reloadVoice ?? -1e9) < slot.cooldown) return false;
    if (this.clips.reloadVoice) return this.play('reloadVoice');
    const voices = 'speechSynthesis' in window ? speechSynthesis.getVoices() : [];
    if (slot.useSpeech && voices.length) {
      this.lastPlay.reloadVoice = now;
      const u = new SpeechSynthesisUtterance(slot.speechText);
      u.voice = voices.find(v => /en[-_]US/i.test(v.lang) && /male|david|guy|mark/i.test(v.name)) || voices.find(v => /^en/i.test(v.lang)) || null;
      u.rate = 1.25; u.pitch = 0.6; u.volume = Math.min(1, slot.volume * AUDIO_MIX.voice);
      speechSynthesis.cancel(); speechSynthesis.speak(u);
      return true;
    }
    return this.play('reloadVoice');
  }

  /** Per frame: pick the BGM mood and urgency from the game state. */
  update(dt, s) {
    if (!this.music) return;
    const mood = !s.running ? 'menu'
      : s.encounterState === 'Area_Clear' ? 'clear'
      : (s.encounterState === 'Engaged' || s.encounterState === 'Wave_Gap') ? (s.inCover ? 'cover' : 'combat')
      : 'moving';
    this.music.setMood(mood);
    const urgent = s.running && s.timer < MUSIC.urgentBelow;
    if (urgent !== this.urgent) { this.urgent = urgent; this.music.setUrgent(urgent); }
  }
}

export const audio = new AudioManager();

// ---------------------------------------------------------------------
//  Old API (kept so existing calls keep working; all routed through `audio`)
// ---------------------------------------------------------------------
export const sfx = {
  unlock: () => audio.unlock(),
  bang: (vol = 0.5, pitch = 1) => audio.play('enemyShot', { loud: vol * 1.6, pitch }),
  /** Outlaw firing at the player: the enemyGunshot clip if loaded, else the procedural bang. */
  enemyShot: (vol = 0.5, pitch = 1) => audio.clips.enemyGunshot ? audio.play('enemyGunshot', { vol: vol * 2 }) : audio.play('enemyShot', { loud: vol * 1.6, pitch }),
  click: () => audio.play('weaponSwitch'),
  empty: () => audio.play('dryFire'),
  reload: weapon => audio.play(audio.clips['reload_' + weapon] ? 'reload_' + weapon : 'reload'),
  telegraph: () => audio.play('telegraph'),
  ricochet: () => audio.play('ricochet'),
  clang: () => audio.play('clang'),
  boom: () => audio.play('boom'),
  pickup: () => audio.play('pickup'),
  combo: level => audio.play('combo', { level }),
  clear: () => audio.play('clear'),
  hurt: () => audio.play('hurt'),
  civilianAppear: () => audio.play('civilianAppear'),
  civilianHit: () => { audio.stop('civilianAppear'); audio.play(audio.clips.civilianHit ? 'civilianHit' : 'hurt'); },   // her scream cuts off her "no!"
  thud: () => audio.play('thud'),
  hitConfirm: (kill = false) => audio.play('hitConfirm', { kill }),
  chip: () => audio.play('chip'),
  whiz: () => audio.play('whiz', { pan: rand(-0.8, 0.8) }),
  fuse: () => audio.play('fuse'),
};

// ---------------------------------------------------------------------
//  Menu music: a plain looping <audio> element, separate from the game BGM.
//  play() can be called before any user gesture: if the browser blocks it,
//  it retries on the first click / key press.
// ---------------------------------------------------------------------
class MenuMusic {
  constructor(cfg) {
    this.cfg = cfg; this.want = false; this.raf = 0;
    this.el = cfg.url ? new Audio(cfg.url) : null;
    if (this.el) { this.el.loop = true; this.el.preload = 'auto'; this.el.volume = 0; }
    const retry = () => { if (this.want && this.el?.paused) this.play(); };
    for (const ev of ['pointerdown', 'keydown', 'touchstart']) addEventListener(ev, retry, true);
  }
  fadeTo(target, secs, done) {
    cancelAnimationFrame(this.raf);
    const el = this.el, from = el.volume, t0 = performance.now();
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / (secs * 1000 || 1));
      el.volume = from + (target - from) * k;
      if (k < 1) this.raf = requestAnimationFrame(step); else done?.();
    };
    step();
  }
  play() {
    this.want = true;
    if (!this.el) return;
    this.el.play().then(() => { if (this.want) this.fadeTo(this.cfg.volume, this.cfg.fadeIn); }).catch(() => { /* blocked until a user gesture */ });
  }
  stop() {
    this.want = false;
    if (!this.el || this.el.paused) return;
    this.fadeTo(0, this.cfg.fadeOut, () => { if (!this.want) this.el.pause(); });
  }
}
audio.menuMusic = new MenuMusic(MENU_MUSIC);
if (audio.menuMusic.el) audio.menuMusic.el.muted = !audio.musicOn;
