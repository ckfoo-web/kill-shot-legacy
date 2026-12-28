// =====================================================================
//  Audio "inspector": every sound effect, voice line and the BGM has a
//  slot here. Leave `url` null to use the built-in procedural sound, or
//  point it at a file (or a list of files for random variations), e.g.
//      url: '_asset/audio/revolver_shot.ogg'
//      url: ['_asset/audio/death_1.wav', '_asset/audio/death_2.wav']
//  Files load when the player presses START; any that fail to load fall
//  back to the procedural sound automatically.
//
//  volume  : 0..1+ gain for this sound
//  pitch   : [min, max] random playback-rate range per play
//  bus     : 'sfx' | 'voice' | 'music' (each has its own mixer level)
//  maxVoices: cap on how many copies may overlap (extra plays are dropped)
//  cooldown: minimum seconds between plays
// =====================================================================

export const AUDIO_MIX = { master: 0.9, sfx: 1.0, voice: 1.0, music: 0.42 };

export const SOUNDS = {
  // ---- player weapons: transient crack + mechanical click + low-end punch ----
  // trimSilence: cut lead-in silence so the bang lands on the click
  shot_handgun: { url: '_sound/sound_pistol.mp3',  volume: 0.9, pitch: [0.96, 1.04], trimSilence: true },
  shot_mg:      { url: '_sound/sound_mg.mp3',      volume: 0.75, pitch: [0.96, 1.04], trimSilence: true, maxVoices: 6 },
  shot_shotgun: { url: '_sound/sound_shotgun.mp3', volume: 1.0, pitch: [0.96, 1.04], trimSilence: true },
  shot_grenade: { url: '_sound/sound_grenade.mp3', volume: 0.9, pitch: [0.96, 1.04], trimSilence: true },
  dryFire:      { url: null, volume: 0.9, pitch: [0.97, 1.03] },   // empty-chamber click
  // reload: plays when the magazine refills in cover; reload_<weapon> wins, `reload` is the fallback
  reload:         { url: null, volume: 0.9, pitch: [0.97, 1.03] },   // 0.18 s procedural slide rack
  reload_handgun: { url: '_sound/sound_pistol_reload.mp3',  volume: 0.9, pitch: [0.98, 1.02], trimSilence: true, maxVoices: 1 },
  reload_mg:      { url: '_sound/sound_mg_reload.mp3',      volume: 0.9, pitch: [0.98, 1.02], trimSilence: true, maxVoices: 1 },
  reload_shotgun: { url: '_sound/sound_shotgun_reload.mp3', volume: 0.9, pitch: [0.98, 1.02], trimSilence: true, maxVoices: 1 },
  reload_grenade: { url: '_sound/sound_grenade_reload.mp3', volume: 0.9, pitch: [0.98, 1.02], trimSilence: true, maxVoices: 1 },
  weaponSwitch: { url: null, volume: 0.6, pitch: [0.95, 1.05] },
  hitConfirm:   { url: null, volume: 0.8, pitch: [0.98, 1.02] },

  // ---- cover foley ----
  coverEnter:   { url: null, volume: 0.9, pitch: [0.92, 1.08] },   // cloth/gear rustle + heavy thud
  coverExit:    { url: null, volume: 0.55, pitch: [0.92, 1.08] },  // lighter rustle popping out

  // ---- incoming fire / impacts ----
  enemyShot:    { url: null, volume: 0.6, pitch: [0.92, 1.08] },   // procedural low bang (also the thump when an outlaw drops)
  enemyGunshot: { url: '_sound/sound_pistol.mp3', volume: 0.55, pitch: [0.86, 0.94], trimSilence: true, maxVoices: 4 },   // outlaws firing at you: same pistol, a touch lower/quieter so it reads as "theirs"
  whiz:         { url: null, volume: 0.8, pitch: [0.9, 1.15], maxVoices: 4 },   // near-miss supersonic crack + whoosh
  ricochet:     { url: null, volume: 0.7, pitch: [0.85, 1.2], maxVoices: 6 },   // metal ping
  chip:         { url: null, volume: 0.7, pitch: [0.85, 1.15], maxVoices: 6 },  // wood / stone / concrete hit
  thud:         { url: null, volume: 0.7, pitch: [0.9, 1.1] },
  clang:        { url: '_sound/sound_shieldblock.mp3', volume: 0.8, pitch: [0.95, 1.05], trimSilence: true, maxVoices: 3 },   // bullet blocked by an outlaw's shield
  boom:         { url: null, volume: 1.0, pitch: [0.9, 1.05] },
  fuse:         { url: null, volume: 0.5, pitch: [0.95, 1.05] },
  hurt:         { url: '_asset/character_hurt.mp3', volume: 2.0, pitch: [0.95, 1.05],
                  trimSilence: true },   // player takes damage (clip peaks at ~0.35, so it is doubled; the limiter catches overs)
  telegraph:    { url: null, volume: 0.8, pitch: [1, 1] },
  pickup:       { url: null, volume: 0.8, pitch: [1, 1] },
  combo:        { url: null, volume: 0.6, pitch: [1, 1] },
  clear:        { url: null, volume: 0.9, pitch: [1, 1] },
  // ---- boss stage (url null = built-in procedural sound; point them at files to replace) ----
  bossWarning:   { url: null, volume: 1.0, pitch: [1, 1] },          // alarm bell + showdown brass sting under "WARNING! BOSS APPROACHING!"
  bossTelegraph: { url: null, volume: 1.0, pitch: [0.97, 1.03] },    // spur clink + hawk screech: the boss's 0.5 s Crisis_Telegraph
  smokeBomb:     { url: null, volume: 0.8, pitch: [0.9, 1.1] },      // Rattlesnake Jack's relocation puff
  knifeThrow:    { url: null, volume: 0.8, pitch: [0.95, 1.05] },    // bowie knife spread whoosh
  steam:         { url: null, volume: 0.6, pitch: [0.95, 1.05] },    // gatling barrel cooling / reload pause          // AREA CLEAR fanfare

  // ---- voices ----
  // Metal Slug-style death screams: one random clip per kill. Drop files named
  //   _asset/audio/enemy_die_01.wav ... enemy_die_06.wav   (.ogg / .mp3 also work under the same names)
  // and they load automatically on START; missing numbers are skipped, and with no files
  // at all a synthesized scream plays instead.
  enemyDeathScreams: {
    folder: '_asset/audio/', prefix: 'enemy_die_', count: 6, extensions: ['.wav', '.ogg', '.mp3'],
    url: ['_asset/Minecraft Damage - Sound Effect - Sounds for Creator.mp3'],   // explicit list wins over the numbered files; null = use enemy_die_NN
    volume: 1.1, pitch: [0.95, 1.05], bus: 'voice',
    trimSilence: true,         // cut lead-in silence (0.2 s in this file) and the quiet tail so the sound lands on the kill
    maxVoices: 3,              // overlap cap (multi-kills)
    streakWindow: 0.8,         // kills this close together count as a multi-kill...
    streakStagger: 0.05,       // ...and each extra scream is delayed by this much
  },
  // the townswoman you must not shoot
  civilianAppear: { url: '_sound/woman_say_no.mp3', volume: 1.6, pitch: [0.98, 1.03], bus: 'voice', trimSilence: true, maxVoices: 1 },   // she steps out: "no!"
  civilianHit:    { url: '_sound/woman_scream.mp3', volume: 1.6, pitch: [0.98, 1.03], bus: 'voice', trimSilence: true, maxVoices: 1 },   // she is shot or blown up
  // weapon-unlock announcer ("Machine Gun!" / "Shotgun!" / "Grenade!"); give a clip per weapon or leave null for the speech voice
  voice_mg:      { url: null, volume: 1.0, pitch: [1, 1], bus: 'voice' },
  voice_shotgun: { url: null, volume: 1.0, pitch: [1, 1], bus: 'voice' },
  voice_grenade: { url: null, volume: 1.0, pitch: [1, 1], bus: 'voice' },
  reloadVoice:  { url: null, volume: 1.0, pitch: [1, 1], bus: 'voice', cooldown: 1.5,
                  useSpeech: true, speechText: 'Reload!' },          // no clip -> browser SpeechSynthesis -> synth voice
};

export const MUSIC = {
  url: '_asset/Copper_Horizon_Duel.mp3',   // looping track file; null = built-in procedural breakbeat / synth-orchestral loop
  // The track (181 s) ends with ~2.6 s of silence, so loop from the first note to where the ending dies away
  // (a 50 ms crossfade is baked into the seam). null = loop the whole file.
  loopStart: 0.07, loopEnd: 178.6,
  volume: 0.8,            // the track is mastered hot (peaks at full scale), so it sits a bit lower than the synth loop
  bpm: 152,
  fadeIn: 1.5, fadeOut: 1.2,
  urgentBelow: 7.0,       // stage timer (s) under which the music speeds up
  urgentTempo: 1.12,
  // mood per game state: gain, low-pass cutoff (Hz) and arrangement intensity (0..1)
  moods: {
    menu:   { gain: 0.7,  cutoff: 6000,  intensity: 0.4 },
    moving: { gain: 0.85, cutoff: 12000, intensity: 0.55 },
    combat: { gain: 1.0,  cutoff: 18000, intensity: 1.0 },   // active gunfight: slight boost
    cover:  { gain: 0.82, cutoff: 3200,  intensity: 1.0 },   // hiding: ducked + muffled
    clear:  { gain: 0.55, cutoff: 1500,  intensity: 0.4 },   // AREA CLEAR fanfare on top
  },
};

// Main-menu theme: loops while the title screen is up, fades out when the game starts.
// Browsers block sound until the player first clicks or presses a key, so it starts on that first input.
export const MENU_MUSIC = {
  url: '_asset/The_Long_Shadow.mp3',
  volume: 0.5,            // 0..1
  fadeIn: 1.5, fadeOut: 0.6,
};
