// =====================================================================
//  Player Cover / Weapon Controller
//
//  Cover state machine (one input: Space / right mouse / on-screen pedal):
//     MOVING  -- camera on the rail; invulnerable; all weapons auto-reload
//     COVER   -- default (button released): ducked behind the crate,
//                invulnerable, can't shoot, magazine refills after 0.3 s,
//                weapons can be cycled
//     EXPOSED -- button held: popped up, can aim and fire, can be hit
// =====================================================================
import * as THREE from 'three';
import { PLAYER, WEAPONS, WEAPON_ORDER, WEAPON_DROP, DROP, KICK } from './config.js';
import { sfx, audio } from './audio.js';

export const PS = { MOVING: 'MOVING', COVER: 'COVER', EXPOSED: 'EXPOSED' };

export class PlayerController {
  constructor(ctx) {
    this.ctx = ctx;
    this.coverHeld = false;     // input says "pop out"
    this.pedalLatched = false;  // touch: a quick tap on the pedal latches it
    this.trigger = null;        // { x, y } NDC while the fire button is held
    this.aim = { x: 0, y: 0 }; // crosshair (NDC)
    this.enabled = false;
    this.reset();
  }

  reset() {
    this.maxLives = PLAYER.maxLives;   // area rewards can raise it for this run
    this.lives = this.maxLives;
    this.state = PS.MOVING;
    this.expose = 0;            // 0 = in cover pose, 1 = fully exposed (camera blend)
    this.moveBlend = 1;         // 1 = standing on the rail
    this.reloadT = 0; this.cooldown = 0; this.invuln = 0;
    this.shots = 0; this.hits = 0;
    this.weapons = {};
    // pistol only: special weapons start locked with no ammo
    for (const k of WEAPON_ORDER) { const d = WEAPONS[k], on = !!d.startUnlocked; this.weapons[k] = { def: { ...d }, unlocked: on, mag: on ? d.mag : 0, reserve: d.reserve }; }
    clearTimeout(this.fallbackTimer);
    this.current = 'handgun'; this.trigger = null;
    // tell the viewmodel / HUD: a new game must show the pistol, not the gun held when the last one ended
    this.ctx?.bus?.emit('weaponChanged', { weapon: 'handgun' });
  }

  get weapon() { return this.weapons[this.current]; }
  get inCover() { return this.state === PS.COVER; }
  get exposed() { return this.state === PS.EXPOSED; }
  get reloading() { return this.reloadT > 0; }
  isVulnerable() { return this.enabled && this.state === PS.EXPOSED && this.expose > 0.4 && this.invuln <= 0; }

  // ---- rail movement (called by the Encounter Manager) ----
  setMoving(on) {
    if (on) {
      this.state = PS.MOVING; this.reloadT = 0;
      this.reloadAll();
    } else if (this.state === PS.MOVING) {
      this.state = this.wantsExposed() ? PS.EXPOSED : PS.COVER;
      this.ctx.bus.emit('coverChanged', { inCover: this.inCover });
    }
  }
  reloadAll() {
    for (const k of WEAPON_ORDER) this.refill(this.weapons[k]);
    this.ctx.bus.emit('reloaded', { weapon: this.current, fromCover: false });
  }
  refill(w) {
    const need = w.def.mag - w.mag; if (need <= 0) return 0;
    const take = Math.min(need, w.reserve);
    w.mag += take; if (w.reserve !== Infinity) w.reserve -= take;
    return take;
  }

  wantsExposed() { return this.coverHeld || this.pedalLatched; }

  // ---- per-frame ----
  update(dt) {
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.invuln = Math.max(0, this.invuln - dt);
    if (this.state !== PS.MOVING && this.enabled) {
      const want = this.wantsExposed() ? PS.EXPOSED : PS.COVER;
      if (want !== this.state) {
        this.state = want;
        if (want === PS.COVER) this.onEnterCover(); else this.reloadT = 0;   // popping out cancels a reload
        this.ctx.bus.emit('coverChanged', { inCover: this.inCover });
      }
    }
    if (this.reloadT > 0) {
      this.reloadT -= dt;
      if (this.reloadT <= 0) {
        this.reloadT = 0;
        if (this.refill(this.weapon) > 0) { sfx.reload(this.current); this.ctx.bus.emit('reloaded', { weapon: this.current, fromCover: true }); }
      }
    }
    // automatic weapons keep firing while the trigger is held
    if (this.trigger && this.weapon.def.fire === 'auto') this.tryFire(this.trigger, true);
    // camera blends
    const target = this.state === PS.EXPOSED ? 1 : 0;
    const rate = dt / PLAYER.coverBlend;
    this.expose += clampStep(target - this.expose, rate);
    this.moveBlend += clampStep((this.state === PS.MOVING ? 1 : 0) - this.moveBlend, dt / 0.35);
  }

  onEnterCover() {
    const w = this.weapon;
    if (w.mag < w.def.mag && w.reserve > 0) this.reloadT = PLAYER.coverReloadDelay;
  }

  // ---- shooting ----
  pressTrigger(aim) { this.aim = aim; this.trigger = aim; this.tryFire(aim, false); }
  moveTrigger(aim) { if (this.trigger) this.trigger = aim; }
  releaseTrigger() { this.trigger = null; }
  /** Crosshair position (NDC) — the viewmodel tracks it and the HUD draws it. */
  setAim(aim) { this.aim = aim; }

  /** FireWeapon(): one trigger pull. */
  tryFire(aim, held) {
    if (!this.enabled || this.state === PS.MOVING) return;
    if (this.state !== PS.EXPOSED) { if (!held) this.ctx.hint?.('HOLD SPACE / PEDAL TO FIRE'); return; }
    if (this.expose < 0.6 || this.cooldown > 0) return;
    const w = this.weapon;
    if (w.mag <= 0) {                                       // ---- dry fire ----
      audio.play('dryFire');                                // metallic empty-chamber click instead of a shot
      this.ctx.hud.ammoEmpty();                             // shake + red flash on the ammo counter
      if (w.reserve > 0) audio.reloadPrompt();              // "RELOAD!" (1.5 s cooldown inside)
      if (!held) this.ctx.hint?.('TAKE COVER TO RELOAD!');
      this.cooldown = 0.25;
      if (w.reserve <= 0) this.fallbackToPistol();
      return;
    }
    w.mag--; this.cooldown = w.def.interval; this.shots++;
    const k = this.current;
    audio.gunshot(k);                                       // layered crack + mechanism + bass punch, pitch 0.95-1.05
    if (w.mag === 0 && w.reserve > 0) { this.ctx.hud.ammoEmpty(); audio.reloadPrompt(); }   // just ran dry
    const res = this.ctx.combat.fire(w.def, aim);          // hitscan / splash, damage applied here

    // ---- shot feedback --------------------------------------------------------------
    const { viewmodel: vm, fx, cameraPunch, hud } = this.ctx, kick = KICK[k];
    vm.recoil(kick);                                        // procedural gun kick: slide back, barrel up, twist
    vm.muzzleFlash();                                       // flash sprite + light on the gun
    vm.ejectShell(kick.shell);                              // brass / shotgun hull
    cameraPunch.punch(kick);                                // micro camera pitch/roll punch (~0.08 s)
    hud.crosshairBloom(kick.bloom);                         // crosshair bars spread, then recover
    const muzzle = vm.muzzleWorld();                        // Muzzle_Point in world space
    fx.flashLight(muzzle);                                  // light the street around the shot
    fx.spawnPlayerTracers(muzzle, res.impacts, kick.tracer);// tracers -> surface-aware sparks / bullet holes
    if (res.enemyHit) { hud.hitMarker(res.killed); sfx.hitConfirm(res.killed); }
    // ---------------------------------------------------------------------------------

    if (res.hit) this.hits++;
    this.ctx.bus.emit('shot', { weapon: k, hit: res.hit });
    if (w.mag === 0 && w.reserve <= 0) this.fallbackToPistol();
  }

  // ---- weapons ----
  /** hotkey = dedicated weapon key (works anywhere); otherwise switching is only allowed in cover */
  selectWeapon(key, hotkey = false) {
    if (key === this.current || !this.weapons[key]) return false;
    if (!hotkey && this.state === PS.EXPOSED) { this.ctx.hint?.('SWITCH WEAPONS IN COVER'); return false; }
    const w = this.weapons[key];
    if (!w.unlocked) { if (hotkey) { sfx.empty(); this.ctx.hint?.(`${w.def.name} LOCKED — SHOOT GOLD OUTLAWS FOR DROPS`); } return false; }
    if (w.mag + w.reserve <= 0) { if (hotkey) { sfx.empty(); this.ctx.hint?.(`NO ${w.def.name} AMMO`); } return false; }
    this.current = key; this.cooldown = 0.2; this.reloadT = 0;
    sfx.click();
    if (this.state === PS.COVER) this.onEnterCover();
    this.ctx.bus.emit('weaponChanged', { weapon: key });
    return true;
  }
  /** Next / previous usable weapon. anywhere = also allowed while popped out (right-click). */
  cycleWeapon(dir, anywhere = false) {
    if (!anywhere && this.state === PS.EXPOSED) { this.ctx.hint?.('SWITCH WEAPONS IN COVER'); return; }
    const i = WEAPON_ORDER.indexOf(this.current);
    for (let s = 1; s < WEAPON_ORDER.length; s++) {
      const k = WEAPON_ORDER[(i + dir * s + WEAPON_ORDER.length * 4) % WEAPON_ORDER.length];
      if (this.selectWeapon(k, anywhere)) return;
    }
    if (anywhere) { sfx.empty(); this.ctx.hint?.('NO OTHER WEAPONS YET — SHOOT GOLD OUTLAWS FOR DROPS'); }
  }
  /** A special weapon with no ammo left: back to the pistol after a short beat (its slot greys out). */
  fallbackToPistol() {
    if (this.current === 'handgun') return;
    clearTimeout(this.fallbackTimer);
    this.fallbackTimer = setTimeout(() => {
      const w = this.weapon;
      if (this.current !== 'handgun' && w.mag + w.reserve <= 0) this.selectWeapon('handgun', true);
    }, DROP.fallbackDelay * 1000);
  }
  /** Add ammo up to the weapon's cap (mag + reserve <= maxAmmo); loads the magazine straight away. Returns what was added. */
  addAmmo(key, n) {
    const w = this.weapons[key];
    const add = Math.max(0, Math.min(n, w.def.maxAmmo - (w.mag + w.reserve)));
    w.reserve += add; this.refill(w);
    return add;
  }
  /** Which weapon a gold outlaw drops: weighted random, skipping weapons already at their ammo cap. */
  rollDrop() {
    const keys = Object.keys(WEAPON_DROP);
    const open = keys.filter(k => { const w = this.weapons[k]; return w.mag + w.reserve < w.def.maxAmmo; });
    const pool = open.length ? open : keys;
    let r = Math.random() * pool.reduce((s, k) => s + WEAPON_DROP[k].weight, 0);
    for (const k of pool) { r -= WEAPON_DROP[k].weight; if (r <= 0) return k; }
    return pool[pool.length - 1];
  }
  /** Collect a weapon drop: first one unlocks the weapon, equips it and the announcer calls it out. */
  collectDrop(key) {
    const w = this.weapons[key], firstTime = !w.unlocked;
    w.unlocked = true;
    const amount = this.addAmmo(key, WEAPON_DROP[key].amount);
    if (firstTime) { clearTimeout(this.fallbackTimer); this.selectWeapon(key, true); audio.announce(WEAPON_DROP[key].voice); }
    return { weapon: key, amount, unlocked: firstTime, full: amount === 0 };
  }

  /** Health pickup: +n lives, never above the maximum. Returns how many were actually restored. */
  heal(n = 1) {
    const before = this.lives; this.lives = Math.min(this.maxLives, this.lives + n);
    return this.lives - before;
  }
  /** Shot a civilian: lose a life no matter what (cover and mercy frames do not help). */
  penalty(n = 1) {
    if (!this.enabled) return;
    this.lives -= n; this.invuln = PLAYER.hurtInvuln;
    sfx.hurt(); this.ctx.triggerCameraShake?.(0.6, 0.2);
    this.ctx.bus.emit("playerHurt", { source: "civilian", critical: false });
    if (this.lives <= 0) this.ctx.bus.emit("gameOver", { reason: "lives" });
  }

  // ---- damage ----
  /** opts.critical = a Crisis Shot / explosion (heavier camera trauma).
   *  opts.throughCover = the cover crate is shattered, so ducking no longer protects (boss gatling). */
  hurt(source, { critical = false, throughCover = false } = {}) {
    const ducked = throughCover && this.enabled && this.state === PS.COVER && this.invuln <= 0;
    if (!this.isVulnerable() && !ducked) return false;
    this.lives--; this.invuln = PLAYER.hurtInvuln;
    sfx.hurt();
    // Player hit feedback: shake + roll + pitch flinch (camera) — the HUD flashes on the same event
    this.ctx.triggerCameraShake?.(critical ? 1 : 0.55, critical ? 0.25 : 0.18);
    this.ctx.bus.emit('playerHurt', { source, critical });
    if (this.lives <= 0) this.ctx.bus.emit('gameOver', { reason: 'lives' });
    return true;
  }

  // ---- camera ----
  /** Offset the rail camera: lean out when exposed, drop behind the crate in cover. */
  cameraOffset(basePos, baseLook, outPos, outLook) {
    const u = this.ctx.unit;
    const fwd = baseLook.clone().sub(basePos).setY(0).normalize();
    const E = PLAYER.exposedOffset, C = PLAYER.coverOffset, e = smooth(this.expose);
    const f = THREE.MathUtils.lerp(C.forward, E.forward, e) * (1 - this.moveBlend);
    const up = THREE.MathUtils.lerp(C.up, E.up, e) * (1 - this.moveBlend);
    this.kick = Math.max(0, (this.kick || 0) - 0.25);
    outPos.copy(basePos).addScaledVector(fwd, f * u).addScaledVector(new THREE.Vector3(0, 1, 0), up * u);
    outLook.copy(baseLook).addScaledVector(new THREE.Vector3(0, 1, 0), (up * 0.55 + (this.kick || 0) * 0.04) * u);
  }

  // ---- input ----
  bindInput(canvas, pedal) {
    const toAim = (x, y) => ({ x: x / innerWidth * 2 - 1, y: -(y / innerHeight) * 2 + 1 });
    // Mouse: left = fire, right = next weapon (mousedown fires per button, unlike pointerdown)
    canvas.addEventListener('mousedown', e => {
      e.preventDefault();
      if (e.button === 0) this.pressTrigger(toAim(e.clientX, e.clientY));
      if (e.button === 2 && this.enabled) this.cycleWeapon(1, true);
    });
    addEventListener('mouseup', e => {
      if (e.button === 0) this.releaseTrigger();
    });
    addEventListener('mousemove', e => { const a = toAim(e.clientX, e.clientY); this.setAim(a); this.moveTrigger(a); });
    addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('wheel', e => { e.preventDefault(); this.cycleWeapon(Math.sign(e.deltaY)); }, { passive: false });
    // Touch: tap anywhere to fire (hold for the machine gun)
    let touchId = null;
    canvas.addEventListener('pointerdown', e => {
      if (e.pointerType === 'mouse') return;
      e.preventDefault(); touchId = e.pointerId; this.pressTrigger(toAim(e.clientX, e.clientY));
    });
    canvas.addEventListener('pointermove', e => { if (e.pointerId === touchId) { const a = toAim(e.clientX, e.clientY); this.setAim(a); this.moveTrigger(a); } });
    const endTouch = e => { if (e.pointerId === touchId) { touchId = null; this.releaseTrigger(); } };
    canvas.addEventListener('pointerup', endTouch); canvas.addEventListener('pointercancel', endTouch);
    // Pedal: hold = exposed; a quick tap latches it on/off (one-thumb play)
    if (pedal) {
      let downAt = 0, pid = null;
      pedal.addEventListener('pointerdown', e => {
        e.preventDefault(); e.stopPropagation(); pid = e.pointerId; downAt = performance.now();
        pedal.setPointerCapture?.(e.pointerId);
        if (this.pedalLatched) { this.pedalLatched = false; this.pedalTapUnlatch = true; } else this.coverHeld = true;
      });
      const up = e => {
        if (e.pointerId !== pid) return; pid = null;
        if (this.pedalTapUnlatch) { this.pedalTapUnlatch = false; this.coverHeld = false; return; }
        this.coverHeld = false;
        if (performance.now() - downAt < 200) this.pedalLatched = true;
      };
      pedal.addEventListener('pointerup', up); pedal.addEventListener('pointercancel', up);
    }
    // Keyboard: hold Space = exposed; 1-4 weapon hotkeys; Q/E cycle (cover only)
    addEventListener('keydown', e => {
      if (e.code === 'Space') { e.preventDefault(); this.coverHeld = true; }
      const n = { Digit1: 'handgun', Digit2: 'mg', Digit3: 'shotgun', Digit4: 'grenade' }[e.code];
      if (n && !e.shiftKey) this.selectWeapon(n, true);              // Shift+1-4 is the debug boss override
      if (e.code === 'KeyQ') this.cycleWeapon(-1);
      if (e.code === 'KeyE') this.cycleWeapon(1);
    });
    addEventListener('keyup', e => { if (e.code === 'Space') this.coverHeld = false; });
    addEventListener('blur', () => { this.coverHeld = false; this.releaseTrigger(); });
  }
}

const clampStep = (d, max) => Math.sign(d) * Math.min(Math.abs(d), max);
const smooth = k => k * k * (3 - 2 * k);
