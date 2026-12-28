// =====================================================================
//  Encounter / Rail Node Manager
//  A level is a chain of Encounter_Nodes. Between nodes the camera walks the
//  rail (Movement_State: invulnerable, auto-reload, timer paused). At a node,
//  waves spawn one after another; when the last wave falls a random boss
//  arrives (Boss_Intro -> Boss_Fight, with outlaw minions); when he falls:
//  Area_Clear, time + boss bonus, and on to the next node.
// =====================================================================
import * as THREE from 'three';
import { waveplan, MAX_ALIVE, difficultyOf } from './config.js';
import { BOSS, BOSS_DATA } from './bossData.js';
import { sfx } from './audio.js';

const { lerp, clamp, randFloat } = THREE.MathUtils;
const randInt = ([a, b]) => a + Math.floor(Math.random() * (b - a + 1));
const ease = k => k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;

export const NS = { IDLE: 'IDLE', MOVING: 'Movement_State', ENGAGED: 'Engaged', WAVE_GAP: 'Wave_Gap',
  BOSS_INTRO: 'Boss_Intro', BOSS: 'Boss_Fight', BOSS_DOWN: 'Boss_Down', AREA_CLEAR: 'Area_Clear' };

export class EncounterManager {
  constructor(ctx) {
    this.ctx = ctx;
    this.cam = { pos: new THREE.Vector3(), look: new THREE.Vector3(), lookTarget: new THREE.Vector3() };
    this.cover = null;
    this.reset();
  }
  reset() {
    this.state = NS.IDLE; this.node = 0; this.stage = null; this.plan = []; this.wave = -1;
    this.queue = []; this.walk = null; this.delay = 0; this.after = null; this.elapsed = 0;
    this.boss = null; this.bossId = null; this.bossesBeaten = 0; this.pendingBoss = null; this.cut = null;
  }
  get waves() { return this.plan.length; }
  get remaining() { return this.queue.length + this.ctx.enemies.alive.length; }

  placeCamera(st) { this.cam.pos.copy(st.pos); this.cam.look.copy(st.look); this.cam.lookTarget.copy(st.look); }

  start() { this.reset(); this.ctx.bosses?.reset(); this.nextNode(true); }

  nextNode(first = false) {
    const ctx = this.ctx;
    this.node++;
    const place = ctx.placeFor?.(this.node) ?? 'town', stays = !ctx.isPlace || ctx.isPlace(place);
    if (first || stays) return this.goToStage(first);           // same place: walk to the next position
    // the place changes every 2 areas (random order: js/saloon.js): zoom in, black out, and you're there
    this.state = NS.MOVING; this.walk = null; const cut = this.cut = {};
    ctx.player.setMoving(true); ctx.score.running = false;
    ctx.bus.emit('moveStart', { node: this.node });
    ctx.fadeCut(place, () => {
      if (this.cut !== cut) return false;                       // a new game started, or back to the menu, meanwhile
      ctx.clearLeftovers();
      const changed = ctx.setPlace(place);
      this.goToStage(true, changed);
      if (changed) ctx.bus.emit('placeChange', { place, node: this.node });
      return true;
    });
  }
  /** Set up the next firing position: walk there, or be there at once (`cut`). */
  goToStage(first = false, newPlace = false) {
    const ctx = this.ctx;
    const st = ctx.makeStage(first ? null : this.cam.pos.clone()) || ctx.makeStage(null);
    this.stage = st; this.plan = waveplan(this.node); this.wave = -1; this.elapsed = 0; this.boss = null; this.bossId = null;
    this.areaEnemies = this.plan.flat().length;
    this.removeCover();
    ctx.barrels?.clear(); ctx.civilians?.clear();
    ctx.enemies.clearPickups();
    ctx.player.setMoving(true);
    ctx.score.running = false;
    if (first || !st.path) { this.placeCamera(st); this.arrive(newPlace ? 2.4 : 1.0); return; }
    const lens = st.path.slice(1).map((p, i) => p.distanceTo(st.path[i]));
    this.walk = { st, path: st.path, lens, total: lens.reduce((a, b) => a + b, 0), s: 0, settle: 0 };
    this.state = NS.MOVING;
    ctx.bus.emit('moveStart', { node: this.node });
  }

  arrive(wait = 1.0) {
    const ctx = this.ctx;
    this.walk = null; this.state = NS.WAVE_GAP;
    this.placeCover();
    const st = this.stage, barrels = () => ctx.barrels?.place(st);   // 1-2 powder barrels in the street
    if (st.atRest) st.atRest(barrels); else barrels();
    if (st.untilReady) wait = Math.max(wait, st.untilReady());        // train: wait until the outlaws' train is alongside
    ctx.player.setMoving(false);
    ctx.bus.emit('moveEnd', { node: this.node });
    ctx.bus.emit('nodeReached', { node: this.node, waves: this.waves });
    if (this.forceOnArrive) { this.forceOnArrive = false; this.schedule(0.6, () => this.startBoss(this.pendingBoss)); return; }
    this.schedule(wait, () => this.startWave(0));
  }

  startWave(i) {
    this.wave = i; this.queue = [...this.plan[i]]; this.spawnTimer = 0.4;
    this.state = NS.ENGAGED; this.ctx.score.running = true;
    this.ctx.bus.emit('waveStart', { node: this.node, wave: i + 1, waves: this.waves });
  }

  schedule(t, fn) { this.delay = t; this.after = fn; }

  update(dt) {
    const ctx = this.ctx;
    if (this.state === NS.MOVING) { if (this.walk) this.updateWalk(dt); return; }   // (no walk: fading to the next place)
    this.cam.look.lerp(this.cam.lookTarget, 1 - Math.exp(-8 * dt));
    if (this.delay > 0) { this.delay -= dt; if (this.delay <= 0 && this.after) { const f = this.after; this.after = null; f(); } return; }
    if (this.state === NS.BOSS) return this.updateBoss(dt);
    if (this.state !== NS.ENGAGED) return;
    this.elapsed += dt;
    const diff = difficultyOf(this.node);
    // feed the wave in, a few at a time
    if (this.queue.length && ctx.enemies.alive.length < MAX_ALIVE(this.node)) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        const spec = this.queue.shift();
        if (!ctx.enemies.spawn(spec, this.stage, diff)) this.queue.unshift(spec);   // no free spot yet
        this.spawnTimer = lerp(1.0, 0.45, diff) + Math.random() * 0.5;
      }
    }
    // wave finished? (all spawned, all dead, no dynamite in the air)
    if (!this.queue.length && ctx.enemies.threatCount() === 0) {
      ctx.score.running = false;
      ctx.bus.emit('waveClear', { node: this.node, wave: this.wave + 1 });
      if (this.wave + 1 < this.waves) { this.state = NS.WAVE_GAP; this.schedule(1.4, () => this.startWave(this.wave + 1)); }
      else this.startBoss(this.pendingBoss);
    }
  }

  // ---- boss stage ----
  /** All waves down: WARNING banner, +25 s, reload, then a random boss (or `forceId`). */
  startBoss(forceId = null) {
    const ctx = this.ctx;
    this.pendingBoss = null;
    const id = this.bossId = forceId || ctx.bosses.next();
    ctx.bosses.prepare(id);                                     // load the .glb while the banner is up
    this.state = NS.BOSS_INTRO; ctx.score.running = false;
    const p = ctx.player;
    if (p.refill(p.weapon) > 0) ctx.bus.emit('reloaded', { weapon: p.current, fromCover: false });   // auto-reload the active weapon
    ctx.bus.emit('bossIntro', { id, data: BOSS_DATA[id], node: this.node });
    this.schedule(BOSS.introDelay, () => this.spawnBoss());
  }
  spawnBoss() {
    const ctx = this.ctx, id = this.bossId;
    if (!ctx.bosses.ready(id)) { this.schedule(0.1, () => this.spawnBoss()); return; }   // model still downloading
    this.boss = ctx.bosses.spawn(id, this.stage, { beaten: this.bossesBeaten, difficulty: difficultyOf(this.node) });
    this.state = NS.BOSS; ctx.score.running = true;
    this.bossElapsed = 0; this.minionTimer = BOSS.minions.first; this.minionWaves = 0;
    ctx.bus.emit('bossStart', { boss: this.boss, id, data: BOSS_DATA[id] });
  }
  updateBoss(dt) {
    const ctx = this.ctx, b = this.boss, M = BOSS.minions;
    this.bossElapsed += dt;
    if (b.dead) {                                              // he's down: the rest of the gang drops too
      this.state = NS.BOSS_DOWN; ctx.score.running = false; this.bossesBeaten++;
      for (const e of ctx.enemies.alive) if (e !== b && e.die) e.die(e.c.root.position.clone().addScaledVector(new THREE.Vector3(0, 1, 0), 1.2 * ctx.unit), false);
      ctx.enemies.projectiles.forEach(p => p.dispose()); ctx.enemies.projectiles.length = 0;
      this.schedule(2.6, () => this.finishArea());
      return;
    }
    // town outlaws join in groups (the only weapon drops during the fight)
    this.minionTimer -= dt;
    const minions = ctx.enemies.alive.filter(e => e !== b).length;
    if (this.minionTimer <= 0 && minions < M.maxAlive && !b.hunting) {   // (nobody joins while you're looking for the real Jack)
      const n = Math.min(randInt(M.count), M.maxAlive - minions);
      // armored bosses: the first group always brings a gold carrier, so there's a chance at a heavy gun for the plate
      const needHeavy = this.minionWaves === 0 && !!BOSS_DATA[this.bossId].armor;
      for (let i = 0; i < n; i++) {
        const spec = { type: 'grunt', carrier: (needHeavy && i === 0) || Math.random() < M.carrierChance };
        ctx.enemies.spawn(spec, this.stage, difficultyOf(this.node));
      }
      this.minionWaves++;
      this.minionTimer = randFloat(...M.every);
    }
  }
  finishArea() {
    const ctx = this.ctx, b = this.boss;
    this.state = NS.AREA_CLEAR; sfx.clear();
    ctx.bus.emit('areaClear', { node: this.node, elapsed: this.elapsed, enemies: this.areaEnemies,
      boss: b ? { id: b.id, name: b.data.name, points: b.points, time: this.bossElapsed } : null });
    // pick 1 of 3 upgrades (area reward), then walk on to the next stop
    this.schedule(2.8, () => ctx.offerReward ? ctx.offerReward(() => this.nextNode()) : this.nextNode());
  }
  /** Debug override (Shift+1-4 / __game.forceBoss): fight this boss now (or as soon as the walk ends). */
  forceBoss(id) {
    const ctx = this.ctx;
    if (!BOSS_DATA[id]) return false;
    if (this.state === NS.MOVING || this.state === NS.IDLE || this.state === NS.AREA_CLEAR || this.state === NS.BOSS_DOWN) {
      this.pendingBoss = id; this.forceOnArrive = true; return true;
    }
    for (const e of [...ctx.enemies.enemies]) e.dispose(); ctx.enemies.enemies.length = 0;
    ctx.enemies.projectiles.forEach(p => p.dispose()); ctx.enemies.projectiles.length = 0;
    this.queue = []; this.after = null; this.delay = 0; this.boss = null;
    this.startBoss(id);
    return true;
  }

  // ---- the player's crate is destructible during boss fights (gatling fire chips it away) ----
  damageCover(n) {
    if (!this.cover || this.coverBroken) return;
    this.coverHp -= n;
    const k = Math.max(0, this.coverHp / this.coverMax);
    // visible wear: the crates sag and lean
    this.cover.children.forEach((c, i) => { c.rotation.z = (i ? -1 : 1) * (1 - k) * 0.12; c.scale.y = 0.75 + 0.25 * k; c.position.y = (i ? 0.475 : 0.525) * c.scale.y; });
    if (k < 0.5 && !this.coverWarned) { this.coverWarned = true; this.ctx.callout?.('COVER CRACKING!'); }
    if (this.coverHp <= 0) this.shatterCover();
  }
  shatterCover() {
    const ctx = this.ctx, u = ctx.unit;
    this.coverBroken = true;
    const at = this.cover.position.clone().addScaledVector(new THREE.Vector3(0, 1, 0), 0.6 * u);
    for (let i = 0; i < 8; i++) ctx.puff(at.clone().add(new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.5, Math.random() - 0.5).multiplyScalar(1.4 * u)), 0xb89a74, 1 + Math.random(), 0.6);
    // only a splintered stump is left: no protection, and bullets no longer stop on it
    this.cover.children.forEach(c => { c.scale.y = 0.22; c.position.y = 0.11; c.rotation.z *= 2; });
    this.coverMeshes = [];
    sfx.thud(); ctx.triggerCameraShake?.(0.4, 0.25);
    ctx.callout?.('COVER DESTROYED! TIME YOUR DUCKS!', 1600);
    ctx.bus.emit('coverBroken', {});
  }
  /** A point along the crate's top edge, x01 from left to right (gatling sweeps walk along it). */
  coverPointAt(x01) {
    if (!this.cover) return null;
    const p = new THREE.Vector3(lerp(-0.85, 0.85, clamp(x01, 0, 1)), 0.9 + Math.random() * 0.12, -0.3);
    return this.cover.localToWorld(p);
  }

  // Movement_State: walk the rail polyline, then swing round to the new firing line
  updateWalk(dt) {
    const w = this.walk, cam = this.cam, u = this.ctx.unit;
    if (w.st.walkSpeed) return this.updateIndoorWalk(dt);
    const ramp = Math.min(1, w.s / (1.5 * u) + 0.4, (w.total - w.s) / (2 * u) + 0.3);
    w.s = Math.min(w.s + 8 * u * dt * ramp, w.total);
    let s = w.s, i = 0;
    while (i < w.lens.length - 1 && s > w.lens[i]) { s -= w.lens[i]; i++; }
    const a = w.path[i], b = w.path[i + 1];
    cam.pos.lerpVectors(a, b, Math.min(1, s / w.lens[i]));
    const heading = b.clone().sub(a).setY(0).normalize();
    const ahead = cam.pos.clone().addScaledVector(heading, 8 * u); ahead.y = cam.pos.y - 0.1 * u;
    const k = clamp(1 - (w.total - w.s) / (6 * u), 0, 1);
    cam.lookTarget.copy(ahead).lerp(w.st.look, ease(k));
    if (w.s >= w.total) { cam.lookTarget.copy(w.st.look); w.settle += dt; if (w.settle > 0.2) this.arrive(); }
    cam.look.lerp(cam.lookTarget, 1 - Math.exp(-6 * dt));
  }

  /** Indoors: a slower walk round the furniture. The head turns toward where he is going (never faster than a person
   *  would), and swings round to the new firing line over the last steps. */
  updateIndoorWalk(dt) {
    const w = this.walk, cam = this.cam, u = this.ctx.unit, wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
    const yawTo = (a, b) => Math.atan2(b.x - a.x, b.z - a.z);
    const along = s => { let i = 0; s = Math.min(s, w.total); while (i < w.lens.length - 1 && s > w.lens[i]) { s -= w.lens[i]; i++; } return w.path[i].clone().lerp(w.path[i + 1], Math.min(1, s / w.lens[i])); };
    if (w.yaw === undefined) { w.yaw = yawTo(cam.pos, cam.look); w.tilt = (cam.look.y - cam.pos.y) / Math.max(0.1, Math.hypot(cam.look.x - cam.pos.x, cam.look.z - cam.pos.z)); w.turn = 0; }
    const ramp = Math.min(1, w.s / (1.2 * u) + 0.25, (w.total - w.s) / (1.2 * u) + 0.25);
    w.s = Math.min(w.s + w.st.walkSpeed * u * dt * ramp, w.total);
    cam.pos.copy(along(w.s));
    const left = w.total - w.s, near = clamp(1 - left / (2.6 * u), 0, 1), endYaw = yawTo(w.st.pos, w.st.look);
    const go = left > 0.3 * u ? yawTo(cam.pos, along(w.s + 1.5 * u)) : endYaw;                // look a few steps ahead
    const want = near > 0 ? endYaw : go, max = w.st.turnSpeed || 2.4;                                             // radians a second
    w.turn = lerp(w.turn, clamp(wrap(want - w.yaw) * 5, -max, max), 1 - Math.exp(-9 * dt));
    w.yaw += w.turn * dt;
    const endTilt = (w.st.look.y - w.st.pos.y) / Math.hypot(w.st.look.x - w.st.pos.x, w.st.look.z - w.st.pos.z);
    w.tilt = lerp(w.tilt, near > 0 ? endTilt : -0.03, 1 - Math.exp(-4 * dt));
    cam.look.set(cam.pos.x + Math.sin(w.yaw) * 10 * u, cam.pos.y + w.tilt * 10 * u, cam.pos.z + Math.cos(w.yaw) * 10 * u);
    cam.lookTarget.copy(cam.look);
    if (left <= 0) { w.settle += dt; if (Math.abs(wrap(endYaw - w.yaw)) < 0.03 || w.settle > (w.st.turnSpeed ? 4 : 2)) { cam.lookTarget.copy(w.st.look); this.arrive(); } }
  }

  // ---- the player's cover: a stack of crates just in front of the firing position ----
  placeCover() {
    const ctx = this.ctx, u = ctx.unit, st = this.stage;
    const dir = st.look.clone().sub(st.pos).setY(0).normalize();
    const at = st.pos.clone().addScaledVector(dir, 0.95 * u);
    const g = ctx.castDown(at.x, at.z);
    at.y = g ? g.point.y : st.pos.y - 1.6 * u;
    const grp = new THREE.Group();
    const wood = new THREE.MeshStandardMaterial({ color: 0xa47b4c, roughness: 0.85, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: 0x6e4f30, roughness: 0.9, flatShading: true });
    const crate = (w, h, d, x, y, ry = 0) => {
      const c = new THREE.Group(); c.position.set(x, y, 0); c.rotation.y = ry; grp.add(c);
      c.add(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wood));
      for (const s of [-1, 1]) { // frame planks
        const p = new THREE.Mesh(new THREE.BoxGeometry(0.08, h + 0.01, d + 0.02), dark); p.position.x = s * (w / 2 - 0.04); c.add(p);
        const q = new THREE.Mesh(new THREE.BoxGeometry(w + 0.01, 0.08, d + 0.02), dark); q.position.y = s * (h / 2 - 0.04); c.add(q);
      }
      const diag = new THREE.Mesh(new THREE.BoxGeometry(Math.hypot(w, h) * 0.9, 0.07, d + 0.015), dark); diag.rotation.z = Math.atan2(h, w); c.add(diag);
    };
    crate(1.1, 1.05, 0.62, -0.5, 0.525, 0.04);
    crate(1.0, 0.95, 0.6, 0.58, 0.475, -0.06);
    grp.scale.setScalar(u);
    grp.position.copy(at); grp.rotation.y = Math.atan2(dir.x, dir.z);
    grp.traverse(o => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; } });
    ctx.scene.add(grp); this.cover = grp; this.coverMax = this.coverHp = BOSS.cover.hp * (ctx.perks?.coverMult || 1); this.coverBroken = false; this.coverWarned = false;
    grp.updateMatrixWorld(true);
    this.coverMeshes = []; grp.traverse(o => { if (o.isMesh) this.coverMeshes.push(o); });
  }
  removeCover() { if (this.cover) { this.ctx.scene.remove(this.cover); this.cover = null; this.coverMeshes = []; } }
  /** A point on the crates for ricochet sparks. */
  coverPoint() {
    if (!this.cover) return null;
    const u = this.ctx.unit, p = new THREE.Vector3((Math.random() - 0.5) * 1.6, 0.9 + Math.random() * 0.15, -0.3).multiplyScalar(u);
    return this.cover.localToWorld(p.divideScalar(u));
  }
}
