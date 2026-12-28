// =====================================================================
//  Hit resolution for player weapons: hitscan rays (handgun / MG / shotgun
//  pellets) and splash (grenade launcher). Talks to the EnemyManager's
//  enemies, projectiles and pickups; the town + cover crate block bullets.
// =====================================================================
import * as THREE from 'three';
import { sfx } from './audio.js';
import { STAGE_W, STAGE_H } from './stage.js';

const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();

export class Combat {
  constructor(ctx) { this.ctx = ctx; }

  /**
   * Fire one trigger pull.
   * Returns { hit, enemyHit, killed, impacts[] } — one impact per pellet:
   *   { kind: 'enemy'|'world'|'projectile'|'pickup'|'sky'|'explosion', point, normal?, object?, shield? }
   * The FX layer uses `impacts` for tracers and surface-aware sparks.
   */
  fire(weapon, aim) {
    if (weapon.splash) return this.fireSplash(weapon, aim);
    const hitEnemies = new Map();   // one hit per enemy per trigger pull (shotgun pellets)
    const impacts = [];
    let hit = false;
    for (let i = 0; i < weapon.pellets; i++) {
      const a = weapon.spread ? jitter(aim, weapon.spread) : aim;
      const r = this.trace(a);
      if (!r) { impacts.push({ kind: 'sky', point: ray.ray.at(60 * this.ctx.unit, new THREE.Vector3()) }); continue; }
      const imp = { kind: r.kind, point: r.point.clone(), normal: r.normal, object: r.object };
      impacts.push(imp);
      if (r.kind === 'world') continue;
      hit = true;
      if (r.kind === 'projectile') r.target.destroy(r.point);
      else if (r.kind === 'barrel') r.target.hit();
      else if (r.kind === 'civilian') r.target.shoot(r.point);
      else if (r.kind === 'pickup') r.target.collect();
      else if (r.kind === 'enemy') {
        imp.shield = !!(r.target.shieldHp > 0 && (r.object?.userData.shield || r.viaHitbox));
        if (!hitEnemies.has(r.target)) hitEnemies.set(r.target, r);
      }
    }
    let enemyHit = false, killed = false;
    for (const [enemy, r] of hitEnemies) {
      const res = enemy.takeHit(weapon.damage, { point: r.point, object: r.object, viaHitbox: r.viaHitbox, weapon });
      enemyHit = true; if (res?.killed) killed = true;
    }
    return { hit, enemyHit, killed, impacts };
  }

  fireSplash(weapon, aim) {
    const r = this.trace(aim, true);
    const ctx = this.ctx, u = ctx.unit;
    const point = r ? r.point : ray.ray.at(40 * u, new THREE.Vector3());
    const radius = weapon.splash * u;
    sfx.boom(); this.ctx.fx.explosion(point, { scale: 1.3 });   // fireball sized to the blast radius
    let hit = false, enemyHit = false, killed = false;
    const mgr = this.ctx.enemies;
    for (const p of [...mgr.projectiles]) if (p.obj.position.distanceTo(point) < radius * 1.3) { p.destroy(); hit = true; }
    for (const p of [...mgr.pickups]) if (p.obj.position.distanceTo(point) < radius) { p.collect(); hit = true; }
    for (const b of [...(ctx.barrels?.list || [])]) if (!b.done && b.center.distanceTo(point) < radius) b.hit(true);
    ctx.civilians?.blast(point, radius);
    for (const e of mgr.alive) {
      const chest = e.c.root.position.clone().addScaledVector(new THREE.Vector3(0, 1, 0), 1.1 * u);
      if (chest.distanceTo(point) < radius) {
        const res = e.takeHit(weapon.damage, { point: chest, weapon, splash: true });
        hit = enemyHit = true; if (res?.killed) killed = true;
      }
    }
    return { hit, enemyHit, killed, impacts: [{ kind: 'explosion', point: point.clone() }] };
  }

  /** Cast one ray from the camera through `aim` (NDC). Returns the nearest thing it hits. */
  trace(aim, forSplash = false) {
    const ctx = this.ctx, mgr = ctx.enemies;
    ndc.set(aim.x, aim.y);
    ray.setFromCamera(ndc, ctx.camera); ray.far = Infinity; ray.firstHitOnly = false;
    const cands = [];
    const projHit = ray.intersectObjects(mgr.projectiles.map(p => p.hitbox), false)[0];
    if (projHit) cands.push({ kind: 'projectile', target: mgr.projectiles.find(p => p.hitbox === projHit.object), point: projHit.point, d: projHit.distance });
    const pickHit = ray.intersectObjects(mgr.pickups.filter(p => !p.taken).map(p => p.hitbox), false)[0];
    if (pickHit) cands.push({ kind: 'pickup', target: mgr.pickups.find(p => p.hitbox === pickHit.object), point: pickHit.point, d: pickHit.distance });
    // powder barrels and civilians (a civilian in the line of fire takes the bullet!)
    const barrelHit = ctx.barrels ? ray.intersectObjects(ctx.barrels.hitboxes, false)[0] : null;
    if (barrelHit) cands.push({ kind: 'barrel', target: ctx.barrels.byHitbox(barrelHit.object), point: barrelHit.point, d: barrelHit.distance });
    const civHit = ctx.civilians ? ray.intersectObjects(ctx.civilians.bodies(), true)[0] : null;
    if (civHit) cands.push({ kind: 'civilian', target: ctx.civilians.byObject(civHit.object), point: civHit.point, d: civHit.distance });
    const live = mgr.alive;
    // try the visible body first (headshots, shields, limbs), then the generous hitbox
    const bodyHit = ray.intersectObjects(live.map(e => e.c.body), true)[0];
    const boxHit = bodyHit ? null : ray.intersectObjects(live.map(e => e.c.hitbox), false)[0];
    const eh = bodyHit || boxHit;
    if (eh) {
      const target = live.find(en => { let o = eh.object; while (o) { if (o === en.c.root) return true; o = o.parent; } return false; });
      if (target) cands.push({ kind: 'enemy', target, point: eh.point, object: eh.object, viaHitbox: !bodyHit, d: eh.distance });
    }
    ray.firstHitOnly = true;
    const wall = ray.intersectObjects(ctx.worldMeshes(), false)[0];
    cands.sort((a, b) => a.d - b.d);
    const best = cands[0];
    // cover stops the bullet (small tolerance so a target right at a wall's edge still counts)
    if (best && (!wall || wall.distance > best.d - 0.25 * ctx.unit)) return best;
    if (wall) {
      const normal = wall.face ? wall.face.normal.clone().transformDirection(wall.object.matrixWorld) : null;
      return { kind: 'world', point: wall.point, d: wall.distance, normal, object: wall.object };
    }
    return null;
  }
}

function jitter(aim, spread) {
  const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * spread;
  return { x: aim.x + Math.cos(a) * r * (STAGE_H / STAGE_W), y: aim.y + Math.sin(a) * r };
}
