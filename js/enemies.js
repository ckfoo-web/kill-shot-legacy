// =====================================================================
//  Enemy Crisis-Shot AI
//  Spawning -> Aiming -> Critical_Telegraph -> Firing -> Recovering -> (Spawning ...)
//                 \__ shot during telegraph but not killed: Staggered -> Aiming
//  Plus thrown dynamite (destructible projectile) and gold-outlaw weapon drops.
// =====================================================================
import * as THREE from 'three';
import { ENEMY, ARCHETYPES, WEAPON_DROP, DROP, HEALTH_DROP, PLAYER } from './config.js';
import { sfx } from './audio.js';
import { walkAt, walkLength } from './walkPath.js';
import { shieldModel } from './posse.js';
import { crateModel } from './crate.js';

const { lerp, clamp, randFloat } = THREE.MathUtils;
const UP = new THREE.Vector3(0, 1, 0);
const ease = k => k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
const easeOut = k => 1 - Math.pow(1 - k, 3);
const faceYaw = (from, to) => Math.atan2(to.x - from.x, to.z - from.z);
function lerpAngle(a, b, t) { let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI; if (d < -Math.PI) d += Math.PI * 2; return a + d * t; }
const randInt = ([a, b]) => a + Math.floor(Math.random() * (b - a + 1));

export const ES = {
  SPAWNING: 'Spawning', AIMING: 'Aiming', CRITICAL: 'Critical_Telegraph', FIRING: 'Firing',
  RECOVERING: 'Recovering', STAGGERED: 'Staggered', DEAD: 'Dead',
};

// red "Crisis Sight" lock-on reticle
export const crisisTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'); g.strokeStyle = '#fff'; g.fillStyle = '#fff'; g.lineWidth = 9;
  g.beginPath(); g.arc(64, 64, 50, 0, Math.PI * 2); g.stroke();
  for (let i = 0; i < 4; i++) {
    g.save(); g.translate(64, 64); g.rotate(i * Math.PI / 2);
    g.beginPath(); g.moveTo(0, -30); g.lineTo(-11, -56); g.lineTo(11, -56); g.closePath(); g.fill(); g.restore();
  }
  g.beginPath(); g.arc(64, 64, 7, 0, Math.PI * 2); g.fill();
  return new THREE.CanvasTexture(c);
})();
export const glowTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,240,180,1)'); gr.addColorStop(0.4, 'rgba(255,200,60,.7)'); gr.addColorStop(1, 'rgba(255,160,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c);
})();
export const sprite = (map, color, opacity = 1) => {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, color, transparent: true, depthTest: false, depthWrite: false, opacity }));
  s.renderOrder = 10; return s;
};

// ---------------------------------------------------------------------
export class Enemy {
  constructor(ctx, mgr, spec, spotObj, difficulty) {
    this.ctx = ctx; this.mgr = mgr;
    this.type = spec.type; this.arch = ARCHETYPES[spec.type]; this.carrier = !!spec.carrier;
    this.spotObj = spotObj; this.spot = spotObj.p; this.difficulty = difficulty;
    // Up on a balcony / porch roof there is a floor under him: he never ducks down through it to hide.
    // He crouches behind the railing on the way in, then stays up between shots.
    const eye = ctx.encounterEye?.(); this.onBalcony = !!eye && this.spot.y - (eye.y - 1.6 * ctx.unit) > 1.2 * ctx.unit;
    const G = ctx.GANG;
    let def = { ...G[this.arch.base ?? Math.floor(Math.random() * 4)], ...(this.arch.look || {}) };
    if (this.carrier) def = { ...def, band: 0xf0c040, hatStar: true };
    // rigged cowboy (js/posse.js); the old built-in figure is only a fallback if the model file is missing
    const c = this.c = ctx.buildOutlaw?.(mgr.pickModel(this.arch.models)) || ctx.buildCowboy(def);
    this.hp = this.arch.hp; this.shieldHp = this.arch.shieldHp || 0;
    if (this.shieldHp) this.buildShield();
    this.baseEmissive = this.carrier ? 0x5a3800 : 0x000000;
    c.mats.forEach(m => m.emissive.setHex(this.baseEmissive));
    // telegraph sprites (in metres, the root is scaled by unit)
    this.ring = sprite(ctx.ringTex, 0xffd040, 0); this.ring.position.set(0, 1.25, 0); c.root.add(this.ring);
    this.crisis = sprite(crisisTex, 0xff2a1a, 0); this.crisis.position.set(0, 1.3, 0); this.crisis.visible = false; c.root.add(this.crisis);
    if (this.carrier) { this.glint = sprite(glowTex, 0xffd040, 0.9); this.glint.position.set(0, 2.35, 0); this.glint.scale.setScalar(0.45); c.root.add(this.glint); }
    ctx.scene.add(c.root);
    const cam = ctx.camera.position, chest = this.spot.clone().addScaledVector(UP, 1.3 * ctx.unit);
    this.pitch = Math.atan2(cam.y - chest.y, Math.hypot(cam.x - chest.x, cam.z - chest.z));
    this.toCamYaw = faceYaw(this.spot, cam);
    this.recoil = 0; this.flash = 0; this.phase = 0;
    this.enter();
  }

  get alive() { return this.state !== ES.DEAD; }
  get threatening() { return this.state === ES.CRITICAL; }

  /** Simple riveted plate, only used when models/posse/shield.glb did not load. */
  plainShield() {
    const g = new THREE.Group();
    const iron = new THREE.MeshStandardMaterial({ color: 0x8b8f98, roughness: 0.55, metalness: 0.3, flatShading: true });
    const rim = new THREE.MeshStandardMaterial({ color: 0x4a4a52, roughness: 0.5, metalness: 0.4, flatShading: true });
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.74, 0.05), iron); g.add(plate);
    const slot = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.05, 0.06), new THREE.MeshBasicMaterial({ color: 0x111111 })); slot.position.set(0, 0.24, 0.002); g.add(slot);
    for (const [x, y] of [[-0.26, 0.32], [0.26, 0.32], [-0.26, -0.32], [0.26, -0.32], [0, -0.32]]) {
      const r = new THREE.Mesh(new THREE.SphereGeometry(0.025, 6, 4), rim); r.position.set(x, y, 0.03); g.add(r);
    }
    // behind it: an iron grip for the fist and a leather strap round the forearm
    const leather = new THREE.MeshStandardMaterial({ color: 0x5a3518, roughness: 0.9, flatShading: true });
    const part = (geo, m, x, y, z) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); g.add(o); return o; };
    part(new THREE.CylinderGeometry(0.016, 0.016, 0.2, 8), leather, 0.06, 0, -0.095);
    for (const y of [-0.1, 0.1]) part(new THREE.BoxGeometry(0.03, 0.025, 0.09), rim, 0.06, y, -0.06);
    for (const y of [-0.075, 0.075]) part(new THREE.BoxGeometry(0.05, 0.02, 0.13), leather, 0.23, y, -0.085);
    part(new THREE.BoxGeometry(0.05, 0.17, 0.018), leather, 0.23, 0, -0.15);
    return g;
  }
  buildShield() { // carried on the left arm, in front of the chest: head and legs stay exposed
    const g = shieldModel() || this.plainShield();
    g.traverse(o => { if (o.isMesh) { o.userData.shield = true; o.castShadow = true; } });
    if (this.c.takeShield) this.c.takeShield(g); else { g.position.set(0, 0.2, 0.32); this.c.torso.add(g); }      // built-in fallback figure: on the chest
    this.shield = g;
  }

  // ---- state helpers ----
  setState(s) { this.state = s; this.t = 0; }
  /** How far he sinks out of sight for a 'rise' entry: never on a balcony (there is a floor under him). */
  drop() { return this.onBalcony ? 0 : (this.entry.drop || 0); }
  enter() {
    const e = this.spotObj.entries;
    this.entry = e[Math.floor(Math.random() * e.length)];
    const o = this.c.root;
    o.rotation.set(0, 0, 0);
    if (this.entry.type === 'side') {
      this.from = this.entry.from; this.via = this.entry.via || null;      // via: through a doorway
      o.position.copy(this.from); o.rotation.y = faceYaw(this.from, this.via || this.spot);
      this.appearDur = Math.max(0.45, walkLength(this.from, this.via, this.spot) / (2.6 * this.ctx.unit));
    } else {
      o.position.copy(this.spot).addScaledVector(UP, -this.drop()); o.rotation.y = this.toCamYaw;
      this.appearDur = 0.45; this.ctx.pose(this.c, { crouch: 1 });
    }
    this.setState(ES.SPAWNING); this.sub = 'enter';
  }
  startAiming(scale = 1) {
    const a = this.arch;
    this.aimDur = (lerp(a.aim[0], a.aim[1], this.difficulty) + (a.aim[0] ? Math.random() * 0.4 : 0)) * scale;
    const n = scale < 1 ? 0 : randInt(a.regularShots);
    this.shotTimes = [...Array(n)].map(() => randFloat(0.35, 0.85) * this.aimDur).sort((x, y) => x - y);
    this.ring.visible = true;
    if (this.aimDur <= 0.01) return this.startTelegraph();
    this.setState(ES.AIMING);
  }
  startTelegraph() {
    this.setState(ES.CRITICAL);
    this.teleDur = this.arch.telegraph ?? ENEMY.telegraph;
    this.ring.visible = false; this.crisis.visible = true;
    sfx.telegraph();
    this.ctx.bus.emit('telegraph', { enemy: this });
  }
  endTelegraphFx() { this.crisis.visible = false; this.c.mats.forEach(m => m.emissive.setHex(this.baseEmissive)); }

  // ---- combat ----
  /** Muzzle_Point world position (first gun; dual-wielders alternate barrels). */
  muzzlePoint() {
    const mz = this.c.muzzles[(this.shotCount = (this.shotCount || 0) + 1) % this.c.muzzles.length];
    return mz.getWorldPosition(new THREE.Vector3());
  }
  /**
   * Every enemy shot: muzzle flash + light + gunshot, then a visible tracer.
   * Damage is resolved when the tracer ARRIVES, so ducking while a bullet is
   * in the air makes it smack into the cover instead.
   */
  shootAtPlayer(guaranteed) {
    const { player: p, fx, encounter } = this.ctx;
    const muzzle = this.muzzlePoint();
    fx.muzzleFlash(muzzle, guaranteed ? 0xff8060 : 0xffe08a);
    sfx.enemyShot(guaranteed ? 0.5 : 0.35, guaranteed ? 0.6 : 0.7); this.recoil = 1;
    const kind = guaranteed ? 'crisis' : 'standard';
    const chance = lerp(ENEMY.hitChanceRegular[0], ENEMY.hitChanceRegular[1], this.difficulty);
    const resolveAt = (coverPt) => () => {            // on arrival
      if (p.isVulnerable()) p.hurt(this, { critical: guaranteed });
      else fx.coverImpact(coverPt || encounter.coverPoint());
    };
    if (p.inCover) {                                   // ducked: bullet hits the crates
      const pt = encounter.coverPoint();
      fx.spawnBulletTracer(muzzle, pt, { kind, onArrive: () => fx.coverImpact(pt) });
    } else if (guaranteed || Math.random() < chance) { // lethal line straight at the camera
      fx.spawnBulletTracer(muzzle, fx.playerHitPoint(), { kind, onArrive: resolveAt(null) });
    } else {                                           // a miss that whizzes past your head
      fx.spawnBulletTracer(muzzle, fx.nearMissPoint(), { kind: 'standard', overshoot: 8 });
    }
  }
  throwDynamite() {
    const hand = this.c.arms[0].hand.getWorldPosition(new THREE.Vector3());
    this.mgr.addProjectile(new Dynamite(this.ctx, this.mgr, hand, this.arch));
  }

  /** Apply a player hit. info: { point, object, viaHitbox, weapon, splash } */
  takeHit(dmg, info) {
    if (!this.alive) return null;
    const local = this.c.root.worldToLocal(info.point.clone());
    const shieldHit = this.shieldHp > 0 && !info.splash && (info.object?.userData.shield || info.viaHitbox);
    const quickDraw = this.state === ES.CRITICAL && this.t <= ENEMY.quickDrawWindow;
    const wasTelegraphing = this.state === ES.CRITICAL;
    if (shieldHit) {
      this.shieldHp -= info.weapon.breaksShield ? 99 : dmg;
      sfx.clang(); this.ctx.puff(info.point, 0xfff0c0, 0.35, 0.12);
      if (this.c.guard) this.c.guard.kick = 1;                                   // the plate is knocked back against his arm
      if (this.shieldHp <= 0) this.breakShield();
      this.flinch(wasTelegraphing);
      this.ctx.bus.emit('enemyHit', { enemy: this, killed: false, shield: true, point: info.point });
      return { killed: false, shield: true };
    }
    const headshot = info.object?.userData.head || local.y > (this.c.headY ?? 1.55);
    this.hp -= dmg;
    if (this.hp > 0) {
      this.flinch(wasTelegraphing);
      this.ctx.bus.emit('enemyHit', { enemy: this, killed: false, point: info.point });
      return { killed: false };
    }
    this.ctx.bus.emit('enemyHit', { enemy: this, killed: true, headshot, quickDraw, point: info.point });
    this.die(info.point, headshot);
    this.ctx.bus.emit('enemyKilled', { enemy: this, base: this.arch.points, headshot, quickDraw, point: info.point.clone() });
    return { killed: true, headshot, quickDraw };
  }
  flinch(wasTelegraphing) {
    this.flash = 0.1; this.c.mats.forEach(m => m.emissive.setHex(0xff3020));    if (wasTelegraphing) { this.endTelegraphFx(); this.setState(ES.STAGGERED); this.ctx.callout?.('INTERRUPTED!'); }
    else this.recoil = 1;
  }
  /** The shield flies off his arm: shot to pieces, or let go when he dies behind it. */
  breakShield(dying = false) {
    const s = this.shield; if (!s) return;
    this.ctx.scene.attach(s); this.shield = null; this.shieldHp = 0; this.c.dropShield?.();
    const away = new THREE.Vector3().subVectors(this.c.root.position, this.ctx.camera.position).setY(0).normalize();
    this.ctx.debris.push({ hat: s, v: away.multiplyScalar((dying ? -0.6 : -1.5) * this.ctx.unit).add(new THREE.Vector3(0, (dying ? 1.2 : 3) * this.ctx.unit, 0)),
      spin: new THREE.Vector3(randFloat(-6, 6), randFloat(-3, 3), randFloat(-6, 6)), floor: this.spot.y, t: 0 });
    if (!dying) this.ctx.callout?.('ARMOR BROKEN!');
  }
  die(point, headshot) {
    this.endTelegraphFx(); this.breakShield(true);
    this.setState(ES.DEAD); this.ring.visible = false; if (this.glint) this.glint.visible = false;
    const o = this.c.root;
    this.deathPos = o.position.clone();   // fall from wherever he is (mid-entrance, crouched, ...)
    this.deathYaw = o.rotation.y;
    this.death = headshot || Math.random() < 0.5 ? 0 : 1 + Math.floor(Math.random() * 2);    this.flash = 0.12; this.c.mats.forEach(m => m.emissive.setHex(0xff3020));
    this.ctx.puff(point, 0xff4020, 0.6); sfx.bang(0.15, 0.5);
    const hat = this.c.hat; this.ctx.scene.attach(hat);
    const away = new THREE.Vector3().subVectors(o.position, this.ctx.camera.position).setY(0).normalize();
    this.ctx.debris.push({ hat, v: away.multiplyScalar(2.5 * this.ctx.unit).add(new THREE.Vector3(0, (headshot ? 6 : 3.5) * this.ctx.unit, 0)),
      spin: new THREE.Vector3(randFloat(-8, 8), randFloat(-6, 6), randFloat(-8, 8)), floor: this.spot.y, t: 0 });
    // gold supply outlaws always drop a weapon pickup (MG / shotgun / grenade launcher, decided now)
    // (dropped at his own spot if he fell behind the on-screen display)
    const dropAt = this.ctx.encounter?.stage?.clear?.(this.deathPos, { lo: 0.6, hi: 1.7 }) === false ? this.spot : this.deathPos;
    if (this.carrier) this.mgr.addPickup(new WeaponDrop(this.ctx, this.mgr, dropAt.clone().setY(this.spot.y), this.ctx.player.rollDrop()));
    else maybeDropHealth(this.ctx, this.mgr, dropAt.clone().setY(this.spot.y));
  }

  // ---- per-frame ----
  update(dt) {
    this.t += dt;
    const c = this.c, o = c.root, P = this.ctx.pose, u = this.ctx.unit;
    c.animate?.(dt); for (const a of c.arms) a.manual = 0;                       // manual: how far an arm follows the joints below instead of the clip
    if (this.flash > 0) { this.flash -= dt; if (this.flash <= 0 && this.state !== ES.CRITICAL) c.mats.forEach(m => m.emissive.setHex(this.baseEmissive)); }
    this.recoil = Math.max(0, this.recoil - dt * 4);
    if (this.glint) { this.glint.material.opacity = 0.6 + 0.4 * Math.sin(this.t * 6); }
    const aimPose = (extra = {}) => P(c, { aim: 1, pitch: this.pitch + Math.sin(this.t * 3) * 0.03, recoil: this.recoil, t: this.t, ...extra });

    switch (this.state) {
      case ES.SPAWNING: {
        if (this.sub === 'enter') {
          const k = Math.min(1, this.t / this.appearDur);
          if (this.entry.type === 'side') {
            const yaw = walkAt(this.from, this.via, this.spot, ease(k), o.position); if (this.via) o.rotation.y = lerpAngle(o.rotation.y, yaw, Math.min(1, dt * 12)); this.phase += dt * 11;
            P(c, { walk: this.phase, walkAmt: 1 - Math.max(0, k - 0.8) / 0.2, aim: Math.max(0, k - 0.6) * 0.8, pitch: this.pitch, t: this.t });
          } else {
            const kk = easeOut(k);
            o.position.copy(this.spot).addScaledVector(UP, -(1 - kk) * this.drop());
            P(c, { crouch: 1 - kk, aim: kk * 0.5, pitch: this.pitch, t: this.t });
          }
          if (k >= 1) { this.sub = 'draw'; this.t = 0; this.startYaw = o.rotation.y; this.startAim = this.entry.type === 'side' ? 0.32 : 0.5; }
        } else { // turn to face the player and finish the draw
          const k = Math.min(1, this.t / 0.25);
          o.rotation.y = lerpAngle(this.startYaw, this.toCamYaw, easeOut(Math.min(1, k * 1.5)));
          P(c, { aim: lerp(this.startAim, 1, easeOut(k)), pitch: this.pitch, t: this.t });
          if (k >= 1) this.startAiming();
        }
        break;
      }
      case ES.AIMING: {
        const k = this.t / this.aimDur;
        aimPose();
        this.ring.material.opacity = Math.min(1, k * 1.5);
        this.ring.scale.setScalar(lerp(1.6, 0.6, k));
        if (this.shotTimes.length && this.t >= this.shotTimes[0]) { this.shotTimes.shift(); this.shootAtPlayer(false); }
        if (k >= 1) this.startTelegraph();
        break;
      }
      case ES.CRITICAL: {
        const k = this.t / this.teleDur;
        aimPose();
        const pulse = 0.5 + 0.5 * Math.sin(this.t * 40);
        this.crisis.material.opacity = 0.75 + 0.25 * pulse;
        this.crisis.scale.setScalar(lerp(1.5, 0.75, easeOut(Math.min(1, k * 1.6))));
        this.crisis.material.rotation = k * 1.5;
        c.mats.forEach(m => m.emissive.setRGB(0.45 * pulse, 0.02, 0));
        if (this.type === 'grenadier') { c.arms[0].sh.rotation.x = lerp(c.arms[0].sh.rotation.x, -2.8, k); c.arms[0].manual = Math.min(1, k * 2); } // wind-up
        if (k >= 1) {
          this.endTelegraphFx(); this.setState(ES.FIRING);
          if (this.arch.throws) sfx.fuse(); else this.shootAtPlayer(true); // the Crisis Shot
        }
        break;
      }
      case ES.FIRING: {
        if (this.arch.throws) {
          const k = Math.min(1, this.t / 0.3);
          P(c, { aim: 1, pitch: this.pitch, t: this.t });
          c.arms[0].sh.rotation.x = lerp(-2.8, -0.6, easeOut(k)); c.arms[0].manual = 1 - ease(clamp((this.t - 0.2) / 0.3, 0, 1));
          if (!this.thrown && this.t >= 0.15) { this.thrown = true; this.throwDynamite(); }
        } else aimPose();
        if (this.t >= 0.5) { this.thrown = false; this.setState(ES.RECOVERING); this.sub = this.onBalcony ? 'hold' : 'retreat'; if (this.onBalcony) this.hideDur = randFloat(...ENEMY.recoverHide); }
        break;
      }
      case ES.RECOVERING: {
        if (this.sub === 'retreat') {
          const k = clamp(this.t / this.appearDur, 0, 1);
          if (this.entry.type === 'side') {
            const yaw = walkAt(this.spot, this.via, this.from, ease(k), o.position);
            o.rotation.y = lerpAngle(this.toCamYaw, yaw, Math.min(1, k * 4)); this.phase += dt * 11;
            P(c, { aim: 0, pitch: this.pitch, walk: this.phase, walkAmt: k < 1 ? 1 : 0, t: this.t });
          } else {
            P(c, { aim: 1 - k, pitch: this.pitch, crouch: k, t: this.t });
            o.position.copy(this.spot).addScaledVector(UP, -easeOut(k) * this.drop());
          }
          if (k >= 1) { this.sub = 'hide'; this.t = 0; this.hideDur = randFloat(...ENEMY.recoverHide); }
        } else if (this.sub === 'hold') {   // balcony: stays standing, gun lowered, then aims again
          P(c, { aim: lerp(1, 0.35, Math.min(1, this.t / 0.3)), pitch: this.pitch, t: this.t });
          o.rotation.y = this.toCamYaw;
          if (this.t >= this.hideDur) this.startAiming();
        } else if (this.t >= this.hideDur) this.enter(); // pop out again
        break;
      }
      case ES.STAGGERED: {
        const k = Math.min(1, this.t / ENEMY.stagger);
        P(c, { aim: lerp(0.3, 1, k), pitch: this.pitch, recoil: 1 - k, hit: k, t: this.t });
        if (!c.animate) c.torso.rotation.x -= 0.35 * (1 - k);
        o.rotation.y = this.toCamYaw + Math.sin(this.t * 30) * 0.08 * (1 - k);
        if (k >= 1) { o.rotation.y = this.toCamYaw; this.startAiming(0.6); }
        break;
      }
      case ES.DEAD: return this.updateDeath(dt);
    }
    return true;
  }
  updateDeath() {
    const c = this.c, o = c.root, t = this.t, P = this.ctx.pose, u = this.ctx.unit;
    const jerk = Math.max(0, 1 - t / 0.15);
    if (this.death === 0 && c.animate) {   // the Death clip: staggers, falls on his back and lies still
      P(c, { aim: 0, death: t }); o.position.copy(this.deathPos);
      if (t > 2) o.position.y -= (t - 2) * 0.6 * u;
      return t <= 2.8;
    }
    if (this.death === 0) {          // blown backwards, arms fly up
      const k = easeOut(clamp(t / 0.55, 0, 1));
      o.rotation.x = -k * Math.PI / 2 * 0.97;
      o.position.copy(this.deathPos).addScaledVector(new THREE.Vector3(Math.sin(this.toCamYaw), 0, Math.cos(this.toCamYaw)), -k * 0.5 * u);
      P(c, { aim: 0, recoil: jerk, t: 0 });
      c.arms.forEach(a => { a.sh.rotation.x = -2.6 * k; a.sh.rotation.z = a.side * 0.6 * k; });
      c.legs.forEach((l, i) => { l.leg.rotation.x = -0.3 * k * (i ? 1 : 0.4); });
    } else if (this.death === 1) {   // knees buckle, topple forward
      const k1 = easeOut(clamp(t / 0.35, 0, 1)), k2 = ease(clamp((t - 0.3) / 0.4, 0, 1));
      P(c, { crouch: k1, aim: 1 - k1, t: 0 });
      c.torso.rotation.x += k1 * 0.4;
      c.arms.forEach(a => { a.sh.rotation.x = lerp(a.sh.rotation.x, 0.2, k1); a.manual = k1; });
      o.rotation.x = k2 * 1.35; o.position.copy(this.deathPos);
    } else {                          // spins round and drops sideways
      const k1 = easeOut(clamp(t / 0.45, 0, 1)), k2 = ease(clamp((t - 0.25) / 0.45, 0, 1));
      o.rotation.y = this.deathYaw + k1 * Math.PI * 1.3; o.rotation.z = k2 * Math.PI / 2 * 0.97;
      P(c, { aim: 1 - k1, crouch: k2 * 0.3, t: 0 });
      c.arms.forEach(a => { a.sh.rotation.z = a.side * 1.2 * k1; a.manual = k1; });
      o.position.copy(this.deathPos);
    }
    if (t > 1.3) o.position.y -= (t - 1.3) * 0.6 * u;   // sink into the dust
    return t <= 2.1;
  }
  dispose() { this.ctx.scene.remove(this.c.root); if (this.shield) this.ctx.scene.remove(this.shield); this.c.dispose?.(); }
}

// ---------------------------------------------------------------------
// Grenadier's dynamite: arcs toward the player. 1 HP — shoot it mid-air.
export class Dynamite {
  constructor(ctx, mgr, from, arch) {
    this.ctx = ctx; this.mgr = mgr; this.hp = 1; this.t = 0; this.dur = arch.projectileTime; this.bonus = arch.projectileBonus;
    const u = ctx.unit, g = this.obj = new THREE.Group();
    const red = new THREE.MeshStandardMaterial({ color: 0xc0261c, roughness: 0.6, emissive: 0x300000, flatShading: true });
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.26, 8), red); g.add(stick);
    for (const x of [-0.085, 0.085]) { const s = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.26, 8), red); s.position.x = x; g.add(s); }
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.04, 0.1), new THREE.MeshStandardMaterial({ color: 0x3a2a1a })); g.add(band);
    this.spark = sprite(glowTex, 0xffd070, 1); this.spark.position.y = 0.2; this.spark.scale.setScalar(0.3); g.add(this.spark);
    // big invisible target so it's fair to hit on a phone
    this.hitbox = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 6), new THREE.MeshBasicMaterial({ visible: false })); g.add(this.hitbox);
    g.scale.setScalar(u);
    this.from = from.clone();
    const cam = ctx.camera, fwd = cam.getWorldDirection(new THREE.Vector3()).setY(0).normalize();
    this.to = ctx.encounterEye().clone().addScaledVector(fwd, 0.9 * u).addScaledVector(UP, -0.35 * u);
    this.apex = Math.max(this.from.y, this.to.y) + 2.2 * u;
    g.position.copy(from); ctx.scene.add(g);
  }
  update(dt) {
    this.t += dt; const k = Math.min(1, this.t / this.dur);
    const p = this.obj.position.lerpVectors(this.from, this.to, k);
    // parabola through the apex
    const y0 = this.from.y, y1 = this.to.y, h = this.apex;
    p.y = (1 - k) * (1 - k) * y0 + 2 * (1 - k) * k * (2 * h - (y0 + y1) / 2) + k * k * y1;
    this.obj.rotation.x += dt * 9; this.obj.rotation.z += dt * 5;
    this.spark.scale.setScalar(0.25 + Math.random() * 0.15);
    if (k >= 1) { this.explodeAtPlayer(); return false; }
    return true;
  }
  explodeAtPlayer() {
    sfx.boom(); this.ctx.fx.explosion(this.obj.position, { scale: 0.55 });   // lands right in front of the lens: keep it small
    const p = this.ctx.player;
    if (p.isVulnerable()) p.hurt(this, { critical: true }); else { this.ctx.fx.coverImpact(this.ctx.encounter.coverPoint()); this.ctx.callout?.('BLOCKED!'); }
  }
  destroy(point) {
    if (this.hp <= 0) return; this.hp = 0;
    sfx.boom(); this.ctx.fx.explosion(point || this.obj.position, { scale: 0.85 });   // shot out of the air
    this.ctx.bus.emit('projectileDestroyed', { projectile: this, points: this.bonus, point: this.obj.position.clone() });
  }
  dispose() { this.ctx.scene.remove(this.obj); }
}

// ---------------------------------------------------------------------
// Weapon drop from a gold outlaw: a wooden crate glowing in the weapon's colour. Shoot / tap it to grab it
// mid-fight, or it collects itself after floating for DROP.autoCollect seconds.
export class WeaponDrop {
  constructor(ctx, mgr, at, weapon) {
    this.ctx = ctx; this.mgr = mgr; this.t = 0; this.taken = false; this.weapon = weapon;
    const tint = WEAPON_DROP[weapon].color;
    const g = this.obj = new THREE.Group();
    this.box = crateModel() || this.plainBox(tint); this.box.scale.setScalar(1.3); g.add(this.box);
    g.rotation.set(0.32, faceYaw(at, ctx.camera.position), 0, 'YXZ');                   // leans toward the player, so the lid shows
    const glow = sprite(glowTex, tint, 1); glow.scale.setScalar(1.9); glow.position.z = -0.4; glow.material.depthTest = true;   // a halo behind the crate, not over it
    g.add(glow); this.glow = glow;
    this.hitbox = new THREE.Mesh(new THREE.SphereGeometry(0.5, 8, 6), new THREE.MeshBasicMaterial({ visible: false })); g.add(this.hitbox);
    g.scale.setScalar(ctx.unit);
    this.base = at.clone().addScaledVector(UP, 1.1 * ctx.unit);
    g.position.copy(at); ctx.scene.add(g);
  }
  /** Simple banded box, only used when models/weapon_crate.glb did not load. */
  plainBox(tint) {
    const g = new THREE.Group(), wood = new THREE.MeshStandardMaterial({ color: 0x9a6a3a, roughness: 0.8, flatShading: true });
    const gold = new THREE.MeshStandardMaterial({ color: tint, emissive: new THREE.Color(tint).multiplyScalar(0.45), metalness: 0.6, roughness: 0.3 });
    g.add(new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.28, 0.28), wood), new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.06, 0.3), gold)); return g;
  }
  update(dt) {
    this.t += dt;
    const rise = Math.min(1, this.t / 0.4);
    this.obj.position.copy(this.base).addScaledVector(UP, (Math.sin(this.t * 3) * 0.08 - (1 - easeOut(rise)) * 1.0) * this.ctx.unit);
    this.box.rotation.y += dt * 2;
    if (this.t >= DROP.autoCollect) this.collect();
    return !this.taken;
  }
  collect() {
    if (this.taken) return; this.taken = true;
    const drop = this.ctx.player.collectDrop(this.weapon);
    sfx.pickup();
    this.ctx.bus.emit('pickup', { ...drop, label: WEAPON_DROP[this.weapon].label, point: this.obj.position.clone() });
  }
  dispose() { this.ctx.scene.remove(this.obj); }
}

// ---------------------------------------------------------------------
// Health pickup: a glowing red heart. Shoot / tap it to grab it mid-fight, or it floats into your hands
// after HEALTH_DROP.autoCollect seconds. +1 life (up to the maximum).
const heartGeo = (() => {
  const s = new THREE.Shape(); s.moveTo(0, -0.18);
  s.bezierCurveTo(-0.05, -0.12, -0.2, -0.04, -0.2, 0.06); s.bezierCurveTo(-0.2, 0.16, -0.08, 0.2, 0, 0.11);
  s.bezierCurveTo(0.08, 0.2, 0.2, 0.16, 0.2, 0.06); s.bezierCurveTo(0.2, -0.04, 0.05, -0.12, 0, -0.18);
  return new THREE.ExtrudeGeometry(s, { depth: 0.09, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.025, bevelSegments: 2, curveSegments: 10 }).translate(0, 0, -0.045);
})();
export class HealthDrop {
  constructor(ctx, mgr, at) {
    this.ctx = ctx; this.mgr = mgr; this.t = 0; this.taken = false; this.isHealth = true;
    const g = this.obj = new THREE.Group();
    const red = new THREE.MeshStandardMaterial({ color: HEALTH_DROP.color, emissive: 0x7a0812, roughness: 0.35, metalness: 0.1 });
    const heart = new THREE.Mesh(heartGeo, red); heart.scale.setScalar(1.25); g.add(heart);
    const glow = sprite(glowTex, 0xff5a6a, 0.75); glow.scale.setScalar(1.2); g.add(glow); this.glow = glow;
    this.hitbox = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 6), new THREE.MeshBasicMaterial({ visible: false })); g.add(this.hitbox);
    g.scale.setScalar(ctx.unit);
    this.base = at.clone().addScaledVector(UP, 1.2 * ctx.unit);
    g.position.copy(at); ctx.scene.add(g);
  }
  update(dt) {
    this.t += dt;
    const rise = Math.min(1, this.t / 0.4);
    this.obj.position.copy(this.base).addScaledVector(UP, (Math.sin(this.t * 3) * 0.1 - (1 - easeOut(rise)) * 1.0) * this.ctx.unit);
    this.obj.rotation.y += dt * 2.2;
    this.glow.material.opacity = 0.55 + 0.25 * Math.sin(this.t * 6);
    if (this.t >= HEALTH_DROP.autoCollect) this.collect();
    return !this.taken;
  }
  collect() {
    if (this.taken) return; this.taken = true;
    const gained = this.ctx.player.heal(HEALTH_DROP.lives);
    sfx.pickup();
    this.ctx.bus.emit('healthPickup', { lives: gained, point: this.obj.position.clone() });
  }
  dispose() { this.ctx.scene.remove(this.obj); }
}
/** Roll for a heart where an outlaw fell (only while the player is missing a life; likelier when low). */
export function maybeDropHealth(ctx, mgr, at) {
  const lives = ctx.player.lives;
  if (lives >= ctx.player.maxLives || mgr.pickups.some(p => p.isHealth && !p.taken)) return false;
  if (Math.random() >= (lives <= 2 ? HEALTH_DROP.chanceLow : HEALTH_DROP.chance) * (ctx.perks?.heartMult || 1)) return false;
  mgr.addPickup(new HealthDrop(ctx, mgr, at)); return true;
}

// ---------------------------------------------------------------------
export class EnemyManager {
  constructor(ctx) { this.ctx = ctx; this.enemies = []; this.projectiles = []; this.pickups = []; }
  get alive() { return this.enemies.filter(e => e.alive); }
  threatCount() { return this.alive.length + this.projectiles.length; }
  spawn(spec, stage, difficulty) {
    const busy = new Set(this.enemies.filter(e => e.alive).map(e => e.spotObj));
    for (const s of this.ctx.civilians?.busySpots() || []) busy.add(s);
    let free = stage.spots.filter(s => !busy.has(s));
    if (this.ctx.encounter?.boss) { const open = free.filter(s => s.barClear !== false); if (open.length) free = open; }   // not behind the boss's health bar
    if (!free.length) return null;
    const cam = this.ctx.camera.position;
    let spotObj;
    if (spec.type === 'sniper') spotObj = free.sort((a, b) => b.p.distanceTo(cam) - a.p.distanceTo(cam))[Math.floor(Math.random() * Math.min(2, free.length))];
    else spotObj = free[Math.floor(Math.random() * free.length)];
    const e = new Enemy(this.ctx, this, spec, spotObj, difficulty);
    this.enemies.push(e);
    return e;
  }
  /** One of an outlaw type's models, preferring one that nobody on screen is wearing. */
  pickModel(models = []) {
    const worn = new Set(this.alive.map(e => e.c?.posse)), fresh = models.filter(m => !worn.has(m)), from = fresh.length ? fresh : models;
    return from[Math.floor(Math.random() * from.length)];
  }
  addProjectile(p) { this.projectiles.push(p); }
  addPickup(p) { this.pickups.push(p); }
  update(dt) {
    for (const list of [this.enemies, this.projectiles, this.pickups]) {
      for (let i = list.length - 1; i >= 0; i--) {
        const x = list[i];
        const keep = (list === this.projectiles && x.hp === 0) ? false : x.update(dt);   // shot-down projectiles (dynamite, boss ordnance)
        if (!keep) { x.dispose(); list.splice(i, 1); }
      }
    }
  }
  /** Leaving an area: anything still floating is collected, not lost. */
  clearPickups() { this.pickups.forEach(p => { p.collect(); p.dispose(); }); this.pickups = []; }
  clear() {
    for (const list of [this.enemies, this.projectiles, this.pickups]) { list.forEach(x => x.dispose()); list.length = 0; }
  }
}
