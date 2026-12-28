// =====================================================================
//  Explosive powder barrels: 1-2 per area, standing in the street near
//  where outlaws pop up. Shoot one and it blows, hurting every outlaw
//  (and boss, and civilian!) within BARREL.radius; nearby barrels chain.
// =====================================================================
import * as THREE from 'three';
import { sfx } from './audio.js';

export const BARREL = {
  perArea: [1, 2],      // barrels placed at each stop
  chance: 0.85,         // chance an area gets any barrels at all
  radius: 3.0,          // blast radius (metres)
  damage: 5,            // damage to outlaws in the blast (always lethal for normal outlaws)
  bossDamage: 6,        // damage to a boss in the blast (ignores armour, staggers him)
  points: 250,          // points for blowing one
  chainDelay: 0.18,     // seconds before a neighbouring barrel goes up
};

const UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0);
const ray = new THREE.Raycaster();

// ---- model (built once, cloned per barrel): red powder keg, iron hoops, "POWDER" label, fuse ----
const labelTex = (() => {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#f2d24a'; g.fillRect(0, 0, 256, 64);
  g.fillStyle = '#1a1208'; for (let x = -64; x < 256; x += 32) { g.beginPath(); g.moveTo(x, 64); g.lineTo(x + 16, 64); g.lineTo(x + 32, 48); g.lineTo(x + 16, 48); g.fill(); g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 16, 0); g.lineTo(x + 32, 16); g.lineTo(x + 16, 16); g.fill(); }
  g.font = 'bold 30px Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('POWDER', 128, 33);
  const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.repeat.set(2, 1); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
function buildBarrel() {
  const g = new THREE.Group();
  const red = new THREE.MeshStandardMaterial({ color: 0xc4231b, roughness: 0.6, flatShading: true });
  const iron = new THREE.MeshStandardMaterial({ color: 0x2c2a28, roughness: 0.45, metalness: 0.6, flatShading: true });
  const wood = new THREE.MeshStandardMaterial({ color: 0x7a4a22, roughness: 0.85, flatShading: true });
  // bulging keg body (lathe), 0.84 m tall, 0.29 m radius at the belly
  const pts = []; for (let i = 0; i <= 10; i++) { const y = i / 10; pts.push(new THREE.Vector2(0.24 + 0.05 * Math.sin(Math.PI * y), y * 0.84)); }
  g.add(new THREE.Mesh(new THREE.LatheGeometry(pts, 14), red));
  const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.235, 0.235, 0.02, 14), wood); lid.position.y = 0.835; g.add(lid);
  for (const y of [0.07, 0.3, 0.54, 0.77]) {
    const r = 0.24 + 0.05 * Math.sin(Math.PI * y / 0.84) + 0.008;
    const h = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.035, 14, 1, true), iron); h.position.y = y; g.add(h);
  }
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.296, 0.296, 0.14, 20, 1, true), new THREE.MeshStandardMaterial({ map: labelTex, roughness: 0.7 }));
  band.position.y = 0.42; g.add(band);
  // fuse with a glowing tip so it reads as "explosive" from the street
  const fuse = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.16, 5), new THREE.MeshStandardMaterial({ color: 0x3a3020 }));
  fuse.position.set(0.08, 0.91, 0); fuse.rotation.z = -0.4; g.add(fuse);
  const spark = new THREE.Mesh(new THREE.SphereGeometry(0.028, 6, 4), new THREE.MeshBasicMaterial({ color: 0xffc040 }));
  spark.position.set(0.115, 0.98, 0); g.add(spark); g.userData.spark = spark;
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return g;
}

export class Barrel {
  constructor(ctx, mgr, at) {
    this.ctx = ctx; this.mgr = mgr; this.done = false; this.t = Math.random() * 6;
    const g = this.obj = buildBarrel();
    g.scale.setScalar(ctx.unit); g.position.copy(at); g.rotation.y = Math.random() * Math.PI * 2;
    // generous invisible hitbox so it's easy to hit from across the street
    this.hitbox = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.95, 8), new THREE.MeshBasicMaterial({ visible: false }));
    this.hitbox.position.y = 0.45; g.add(this.hitbox);
    ctx.scene.add(g); g.updateMatrixWorld(true);
  }
  get center() { return this.obj.position.clone().addScaledVector(UP, 0.45 * this.ctx.unit); }
  update(dt) {
    this.t += dt;
    const s = this.obj.userData.spark; s.scale.setScalar(0.8 + 0.4 * Math.abs(Math.sin(this.t * 13)));
    if (this.fuseT !== undefined) { this.fuseT -= dt; if (this.fuseT <= 0) this.explode(); }
    return !this.done;
  }
  /** Shot (or caught in another blast). */
  hit(chained = false) {
    if (this.done || this.fuseT !== undefined) return;
    if (chained) this.fuseT = BARREL.chainDelay; else this.explode();
  }
  explode() {
    if (this.done) return; this.done = true;
    const ctx = this.ctx, u = ctx.unit, at = this.center, R = BARREL.radius * u, mgr = ctx.enemies;
    sfx.boom(); ctx.fx.explosion(at, { scale: 1.4 }); ctx.triggerCameraShake?.(0.35, 0.25);
    ctx.scene.remove(this.obj);
    ctx.bus.emit('barrelExploded', { point: at.clone(), points: BARREL.points });
    let kills = 0;
    for (const p of [...mgr.projectiles]) if (p.obj.position.distanceTo(at) < R) p.destroy?.(p.obj.position.clone());
    for (const e of [...mgr.alive]) {
      if (e.isBoss) {
        const d = e.c.root.position.distanceTo(at);
        if (d < R * 1.15 && !e.invulnerable && !e.entering) e.blastHit(BARREL.bossDamage, 'BARREL BLAST!');
        continue;
      }
      const chest = e.c.root.position.clone().addScaledVector(UP, 1.1 * u);
      if (chest.distanceTo(at) < R) {
        const r = e.takeHit(BARREL.damage, { point: chest, weapon: { damage: BARREL.damage, breaksShield: true, key: 'barrel' }, splash: true });
        if (r?.killed) kills++;
      }
    }
    ctx.civilians?.blast(at, R);
    for (const b of this.mgr.list) if (b !== this && !b.done && b.obj.position.distanceTo(this.obj.position) < R * 1.2) b.hit(true);
    if (kills >= 2) ctx.callout?.(`KABOOM! ${kills} DOWN!`);
    else ctx.callout?.('KABOOM!');
  }
  dispose() { this.ctx.scene.remove(this.obj); }
}

export class BarrelManager {
  constructor(ctx) { this.ctx = ctx; this.list = []; }
  get hitboxes() { return this.list.filter(b => !b.done).map(b => b.hitbox); }
  byHitbox(o) { return this.list.find(b => b.hitbox === o); }
  update(dt) { for (let i = this.list.length - 1; i >= 0; i--) if (!this.list[i].update(dt)) { this.list[i].dispose(); this.list.splice(i, 1); } }
  clear() { this.list.forEach(b => b.dispose()); this.list = []; }

  /** Put 1-2 barrels near street-level outlaw spots: on the floor, in plain view, out of everyone's way. */
  place(stage) {
    this.clear();
    if (!stage || Math.random() > BARREL.chance) return;
    const ctx = this.ctx, u = ctx.unit, eye = stage.pos, street = eye.y - 1.6 * u;
    const want = BARREL.perArea[0] + Math.floor(Math.random() * (BARREL.perArea[1] - BARREL.perArea[0] + 1));
    const meshes = ctx.cityMeshes;
    const hit = (from, dir, far) => { ray.set(from, dir); ray.far = far; ray.firstHitOnly = true; return ray.intersectObjects(meshes, false)[0]; };
    const spots = stage.spots.filter(s => s.p.y - street < 0.5 * u);
    const cands = [];
    for (const s of spots) {
      const toCam = eye.clone().sub(s.p).setY(0).normalize(), side = new THREE.Vector3().crossVectors(toCam, UP).normalize();
      for (const lat of [-1.3, -1.0, 1.0, 1.3]) for (const fwd of [0.2, 0.7]) {
        const p = s.p.clone().addScaledVector(side, lat * u).addScaledVector(toCam, fwd * u);
        const f = hit(p.clone().addScaledVector(UP, 1.5 * u), DOWN, 3 * u);
        if (!f || Math.abs(f.point.y - s.p.y) > 0.25 * u) continue;
        p.y = f.point.y;
        const d = p.distanceTo(eye); if (d < (ctx.indoors ? 4.2 : 5) * u || d > 20 * u) continue;
        if (stage.clear && !stage.clear(p, { half: 0.4, lo: 0.1, hi: 1.0 })) continue;   // not behind the on-screen display
        // room around it (no wall or post inside the barrel)
        let tight = false;
        for (let a = 0; a < 8 && !tight; a++) { const dir = new THREE.Vector3(Math.cos(a * Math.PI / 4), 0, Math.sin(a * Math.PI / 4)); if (hit(p.clone().addScaledVector(UP, 0.5 * u), dir, 0.45 * u)) tight = true; }
        if (tight) continue;
        // clearly visible from the player's position (both the middle and the top)
        let seen = true;
        for (const h of [0.45, 0.8]) { const c = p.clone().addScaledVector(UP, h * u), dir = c.clone().sub(eye); const dist = dir.length(); if (hit(eye, dir.normalize(), dist - 0.1 * u)) seen = false; }
        if (!seen) continue;
        // not where an outlaw (or the civilian) will stand
        if (stage.spots.some(o => Math.hypot(o.p.x - p.x, o.p.z - p.z) < 0.85 * u)) continue;
        cands.push(p);
      }
    }
    for (let i = cands.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [cands[i], cands[j]] = [cands[j], cands[i]]; }
    for (const p of cands) {
      if (this.list.length >= want) break;
      if (this.list.some(b => b.obj.position.distanceTo(p) < 3.5 * u)) continue;
      this.list.push(new Barrel(ctx, this, p));
    }
  }
}
