// =====================================================================
//  BossData — every boss in one registry. Change numbers here, not in code.
//
//  model : .glb path (relative to index.html). Drop your file there; until it exists the boss
//          uses a built-in stand-in made from the outlaw rig (same hit zones, same moves).
//          Embedded clips are bound by name (case-insensitive, first match wins):
//            Idle | Move/Dash/Run/Walk | Aim/Telegraph | Fire/Shoot | Barrage (long bursts) | Stagger/Hit | Death/Die
//          A bone named Muzzle / CannonMuzzle is where his shots leave the gun.
//          Anything missing falls back to procedural motion (recoil kick, hit flash, death topple).
//  gunHand : bone of the hand that holds the gun (default: the right hand)
//  yaw   : extra turn (radians) if your model doesn't face +Z
//  scale : size vs a normal outlaw (1 = 1.85 m tall)
//  hp    : base health (grows by BOSS.hpGrowth for every boss already beaten this run)
//          (raised +40% from 30/34/40/16 for balance testing, after the bosses got bigger and easier to hit)
//  look  : stand-in model: GANG index + colour / prop overrides
// =====================================================================

export const BOSS = {
  introDelay: 2.6,              // "WARNING! BOSS APPROACHING!" -> boss walks in
  introTime: 25,                // seconds added to the stage timer when the warning hits
  defeatTime: 10,               // seconds added when the boss falls
  hpGrowth: 0.18,               // +18% HP per boss already beaten this run
  telegraph: 0.5,               // Crisis_Telegraph window (red glint) before a lethal shot
  zoneMult: { head: 2, torso: 1, gunHand: 0.75, legs: 0.75 },
  hitPoints: 40,                // score per boss hit (x combo, x2 on the head)
  minions: {                    // town outlaws that join the fight (the only weapon drops during it)
    first: 5,                   // first group arrives this long after the boss
    every: [10, 14],            // then a new group every 10-14 s ...
    count: [2, 3],              // ... of 2-3 outlaws
    maxAlive: 3,
    carrierChance: 0.3,         // per outlaw: gold carrier (drops MG / shotgun / grenades)
  },
  cover: { hp: 24 },            // the player's crate: gatling hits chip it; at 0 it shatters and ducking stops gatling fire
  segments: 12,                 // health bar segments
  rage: { below: 0.5, glow: [0.16, 0.02, 0] },   // second phase: below half health every boss turns nastier (and glows hot)
};

export const BOSS_ORDER = ['vance', 'kane', 'elcanon', 'jack'];

export const BOSS_DATA = {
  vance: {
    name: 'Black-Hat Vance', title: '"BLACK-HAT" VANCE', subtitle: 'Quick-draw rival',
    model: 'models/boss_vance_v3.glb', yaw: 0, scale: 1.5, hp: 42, points: 15000, gunHand: 'Hand_L',   // his gun is his left arm; 1.0 = outlaw size, bosses stand clearly taller
    look: { base: 0, hat: 0x141012, band: 0x8a1a14, coat: 0x1e1a18, coatLen: 0.95, openCoat: true, shirt: 0x302628,
      mantle: null, scarf: 0x8a1a14, gloves: 0x141012, gun: 'revolver' },
    dash: 0.45,                 // seconds per dash between cover nodes
    rest: [0.7, 1.3],           // pause at a node before the next move
    volley: [2, 3],             // regular shots per stand
    hitChance: 0.28,
    dynamite: { chance: 0.3, time: 1.4, bonus: 300, faceRange: 5, faceDamage: [8, 3] },   // shoot it near him: heavy stagger
    hatBonus: 2000,             // knocking his hat off during the quick-draw
    gatling: { below: 0.5, burst: 1.6, rate: 0.085, reload: 1.8, hitChance: 0.22, coverDamage: 1 },   // phase 2
  },
  kane: {
    name: 'Sheriff Iron-Jaw Kane', title: 'SHERIFF "IRON-JAW" KANE', subtitle: 'Armored town marshal',
    model: 'models/boss_kane_v3.glb', yaw: 0, scale: 1.56, hp: 48, points: 18000,
    look: { base: 1, coat: 0x3a3a3e, vest: 0x2a2a2e, hat: 0x8a7a5a, gun: 'rifle', width: 1.12 },
    armor: { hits: 1, pistolDamage: 0 },   // one shotgun blast / grenade on the chest shatters the plate
    walk: 1.2, rest: [0.6, 1.0],
    spray: { dur: 2.0, rate: 0.07, cool: 1.5, hitChance: 0.2, coverDamage: 0.5 },
    rifle: { interrupt: 2.5 },  // damage needed during the red glint to spoil the Deadeye shot (a head shot + one more)
  },
  elcanon: {
    name: 'El Canon', title: '"EL CAÑÓN"', subtitle: 'Cannon juggernaut',
    model: 'models/boss_el_canon_v3.glb', yaw: 0, scale: 1.72, hp: 56, points: 20000,   // (height includes the cannon on his back)
    look: { base: 3, width: 1.35, hunch: 0.08, shirt: 0x4a3a2a, pants: 0x3a2e24, poncho: 0x7a2a1c, ponchoStripe: 0xd8a860,
      ponchoDark: 0x3a1410, backpack: null, pickaxe: false, lantern: false, goggles: false, beard: 0x2a1a10, longBeard: false,
      moustache: 0x2a1a10, hair: 0x2a1a10, gun: 'shotgun' },
    armor: { hits: 2, pistolDamage: 0 },   // two heavy hits break the boiler plate
    visor: 0.9,                 // helmet visor opens this long before each cannon shot (head exposed)
    cannonball: { time: 2.0, bonus: 400 },
    tnt: { chance: 0.35, speed: 3.2, bonus: 500, blast: 3.5, bossDamage: 5 },
    rest: [1.0, 1.6],
  },
  jack: {
    name: 'Rattlesnake Jack', title: '"RATTLESNAKE" JACK', subtitle: 'Rooftop sniper',
    model: 'models/boss_rattlesnake_jack_v3.glb', yaw: 0, scale: 1.46, hp: 44, points: 17000,
    look: { base: 4, coat: 0x4a5230, coatTrim: 0xc8a040, band: 0xc8a040, hat: 0x3a3424, tie: 0x2e4a1a, gun: 'rifle' },
    relocate: 0.7,              // smoke bomb between stages (the only time he disappears)
    stages: [                   // one per quarter of his health; telegraph = laser time before the lethal shot
      { telegraph: 1.4, rest: [0.7, 1.1] },    // 1 duel
      { telegraph: 1.2, rest: [0.5, 0.9] },    // 2 knives, then the shot
      { telegraph: 1.0, rest: [0.5, 0.9] },    // 3 three Jacks
      { telegraph: 0.85, rest: [0.3, 0.6] },   // 4 last stand
    ],
    stun: { time: 1.5, damage: 1.5 },          // scope broken / real Jack found: helpless this long, and hits count x1.5
    decoys: { search: 2.6 },                   // time to spot the shining scope before the laser comes on
    knives: { count: [2, 3], time: 1.0, bonus: 200, chance: 0.45 },   // chance: last stand only (stage 2 always throws)
  },
};
