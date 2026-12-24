// =====================================================================
//  Tuning data for every gameplay system. Change numbers here, not in code.
//  Times are seconds; distances are metres (multiplied by the world `unit`).
// =====================================================================

export const PLAYER = {
  maxLives: 5,
  coverReloadDelay: 0.1,        // ducking refills the magazine after this animation delay (short: reloading in cover is quick)
  coverBlend: 0.14,             // camera move time between cover and exposed
  exposedOffset: { forward: 0.25, up: 0.08 }, // pop out: lean forward / up a little
  coverOffset: { forward: -0.15, up: -0.78 },  // duck: drop behind the cover crate
  hurtInvuln: 0.6,              // brief mercy window after taking a hit
};

// fire: 'semi' = one shot per press, 'auto' = repeats while held
export const WEAPONS = {
  // mag = magazine size; maxAmmo = cap on total ammo carried (mag + reserve). Special weapons start locked and empty:
  // they are unlocked and refilled only by enemy drops (WEAPON_DROP below).
  handgun:  { key: 'handgun',  name: 'HANDGUN',  slot: 1, mag: 8,  reserve: Infinity, maxAmmo: Infinity, startUnlocked: true, fire: 'semi', interval: 0.11, damage: 1, pellets: 1, spread: 0,    splash: 0 },
  mg:       { key: 'mg',       name: 'MACHINE GUN', slot: 2, mag: 30, reserve: 0, maxAmmo: 120, fire: 'auto', interval: 0.085, damage: 1, pellets: 1, spread: 0.018, splash: 0,
              bossMult: 0.6 },   // bullet hose: 60% damage against bosses (outlaws unchanged)
  shotgun:  { key: 'shotgun',  name: 'SHOTGUN',  slot: 3, mag: 6,  reserve: 0, maxAmmo: 16,  fire: 'semi', interval: 0.55, damage: 3, pellets: 9, spread: 0.075, splash: 0, breaksShield: true },
  grenade:  { key: 'grenade',  name: 'GRENADE LAUNCHER', slot: 4, mag: 3, reserve: 0, maxAmmo: 5, fire: 'semi', interval: 0.7, damage: 5, pellets: 1, spread: 0, splash: 3.2, breaksShield: true },
};
// Shot feel per weapon (viewmodel kick in metres/radians, camera punch in radians, crosshair bloom in px)
//   z: gun slides back   pitch: barrel flips up   roll: random twist
//   cam / camRoll: camera punch   jitter: random spread of the punch (MG)   dur: punch length (s)
//   shell: ejected casing ('brass' | 'hull' | null)   tracer: tracer style
export const KICK = {
  handgun: { z: 0.05,  pitch: 0.16, roll: 0.04, cam: 0.010, camRoll: 0.004, jitter: 0.3, dur: 0.08, bloom: 10, shell: null,    tracer: 'player' },
  mg:      { z: 0.025, pitch: 0.06, roll: 0.05, cam: 0.005, camRoll: 0.007, jitter: 1.6, dur: 0.06, bloom: 5,  shell: 'brass', tracer: 'player' },
  shotgun: { z: 0.12,  pitch: 0.38, roll: 0.08, cam: 0.030, camRoll: 0.010, jitter: 0.3, dur: 0.12, bloom: 24, shell: 'hull',  tracer: 'pellet' },
  grenade: { z: 0.10,  pitch: 0.30, roll: 0.06, cam: 0.026, camRoll: 0.008, jitter: 0.3, dur: 0.12, bloom: 18, shell: null,    tracer: 'grenade' },
};
export const WEAPON_ORDER = ['handgun', 'mg', 'shotgun', 'grenade'];
// Weapon drops from gold supply outlaws: the only way to unlock / refill special weapons.
//   amount: ammo per pickup   weight: how often this weapon is the drop   label: popup text
//   voice:  announcer callout when the weapon is first unlocked (it is also auto-equipped then)
export const WEAPON_DROP = {
  mg:      { amount: 45, weight: 0.45, label: 'ROUNDS',   voice: 'Machine Gun!', color: 0x8fa6c0 },
  shotgun: { amount: 6,  weight: 0.35, label: 'SHELLS',   voice: 'Shotgun!',     color: 0xd8482c },
  grenade: { amount: 2,  weight: 0.20, label: 'GRENADES', voice: 'Grenade!',     color: 0x6cc04a },
};
// Health pickups: a floating red heart, shoot / tap it (or let it float into your hands) for +1 life.
//   chance:    an ordinary outlaw drops one when you are missing a life
//   chanceLow: the same when you are down to 1-2 lives
//   bossEvery: during a boss fight a heart drifts in this often (seconds) while you are missing a life
export const HEALTH_DROP = {
  lives: 1, chance: 0.18, chanceLow: 0.35, bossEvery: 13, autoCollect: 2.5, color: 0xff3a4a,
};
export const DROP = {
  autoCollect: 1.5,             // an unshot drop floats this long, then collects itself
  fallbackDelay: 0.2,           // special weapon fully empty -> back to the pistol after this
};

// Enemy state machine timings and archetype stats
export const ENEMY = {
  telegraph: 0.6,               // red "Crisis Sight" warning before a guaranteed shot
  quickDrawWindow: 0.5,         // kill within this long of the telegraph starting = 2x points
  stagger: 0.7,
  recoverHide: [0.9, 1.8],      // time spent back in cover before popping out again
  hitChanceRegular: [0.18, 0.32], // regular (non-guaranteed) shot hit chance, easy -> hard
  carrierChance: 0.17,          // chance an outlaw is a gold supply carrier (always drops a weapon pickup)
};

// models: which rigged cowboy(s) this type wears (ids in js/posse.js). `look` / `base` only matter for the old built-in fallback figure.
export const ARCHETYPES = {
  grunt: {
    label: 'Grunt', hp: 1, points: 100, models: ['cowboy', 'gunslinger_black', 'frontiersman'],
    aim: [3.0, 2.0],            // slow aim timer (easy -> hard) before the telegraph
    regularShots: [1, 2],       // non-guaranteed shots during the aim phase
    telegraph: 0.6,
  },
  sniper: {
    label: 'Elite Sniper', hp: 1, points: 300, models: ['outlaw_red'],   // the red outfit = sniper
    aim: [0, 0], regularShots: [0, 0],
    telegraph: 0.85,            // goes straight into Critical_Telegraph, a bit longer since there's no other warning
    look: { coat: 0x8e1c16, hat: 0x3a1410, band: 0xd8382c, shirt: 0x2a1c1a }, base: 4,  },
  armored: {
    label: 'Armored', hp: 1, points: 400, shieldHp: 3, models: ['sheriff'],
    aim: [3.2, 2.2], regularShots: [1, 2], telegraph: 0.6,
    look: { vest: 0x4a4a52 }, base: 1,
  },
  grenadier: {
    label: 'Grenadier', hp: 1, points: 250, models: ['rancher'],
    aim: [2.6, 1.8], regularShots: [0, 0], telegraph: 0.6,
    throws: true, projectileTime: 1.5, projectileBonus: 150,
    look: { scarf: 0xd8382c }, base: 3,
  },
};

export const SCORE = {
  headshotMult: 1.5,
  quickDrawMult: 2,
  comboMax: 10,
  comboDecay: 2.5,
  singleMagBonus: 5000,
  speedBonusPerSecond: 100,     // per second under par
  parPerEnemy: 3.0,             // par time for an area = enemies * this
  pickupPoints: 50,
};

export const TIMER = {
  start: 40,
  waveClear: 5,
  areaClear: 15,
};

// Node / wave layout as the player moves through town (index = node number - 1, last repeats & scales)
export function waveplan(node) {
  const n = node;                                   // 1, 2, 3 ...
  const waves = n === 1 ? 2 : (n < 4 ? 2 : 3);
  const plan = [];
  for (let w = 0; w < waves; w++) {
    const size = Math.min(4 + Math.floor(n / 2) + w, 9);
    const wave = [];
    for (let i = 0; i < size; i++) {
      const r = Math.random();
      let type = 'grunt';
      if (n >= 1 && r < 0.08 + 0.03 * n) type = 'sniper';
      else if (n >= 2 && r < 0.2 + 0.03 * n) type = 'armored';
      else if (n >= 2 && r < 0.32 + 0.03 * n) type = 'grenadier';
      wave.push({ type, carrier: Math.random() < ENEMY.carrierChance });
    }
    plan.push(wave);
  }
  // the first area always has one gold supply carrier, so the player learns about drops; after that it's pure luck
  if (node === 1 && !plan.flat().some(e => e.carrier)) plan[0][Math.floor(Math.random() * plan[0].length)].carrier = true;
  return plan;
}
export const MAX_ALIVE = (node) => Math.min(3 + Math.floor(node / 2), 5);
export const difficultyOf = (node) => Math.min(1, (node - 1) * 0.15);
