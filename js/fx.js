// =====================================================================
//  Combat readability FX
//   spawnBulletTracer(from, to, opts)  – visible enemy bullets (standard / crisis)
//   muzzleFlash(point)                 – flash sprite + real light at the barrel
//   coverImpact(point)                 – sparks + ricochet on the player's cover
//   CameraShake.trigger(intensity, duration) – trauma shake + roll + pitch flinch
//   spawnPlayerTracers(muzzle, impacts)       – player bullets + surface-aware impacts
//   CameraPunch.punch(kick)                   – tiny per-shot camera kick
//   explosion(point, { scale })               – grenade / dynamite blast: flash, fireball, smoke,
//                                               embers, debris, shockwave ring, light, camera shake
// =====================================================================
import * as THREE from 'three';
import { sfx } from './audio.js';

const UP = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

const TRACER = {
  standard: { color: 0xffa030, core: 0xfff2c0, width: 0.08, length: 3.0, speed: 80, head: 0.35 },
  crisis:   { color: 0xff1810, core: 0xffd0c8, width: 0.14,  length: 4.0, speed: 65, head: 0.6, trail: 0.3 },
  // player shots: crisp, very fast gold-white streaks
  player:   { color: 0xffd860, core: 0xffffff, width: 0.035, length: 3.5, speed: 320, head: 0.14 },
  pellet:   { color: 0xffc040, core: 0xfff4d0, width: 0.025, length: 2.0, speed: 280, head: 0.1 },
  grenade:  { color: 0xff9030, core: 0xffe0a0, width: 0.09,  length: 1.2, speed: 140, head: 0.4 },
  // boss gatling / spray: bright yellow, quick, thin enough that a sweep reads as a fan of lines
  gatling:  { color: 0xffe040, core: 0xfffbe0, width: 0.06,  length: 3.2, speed: 95, head: 0.3 },
};

const glowTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const g = c.getContext('2d'), gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.4, 'rgba(255,255,255,.6)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 32, 32); return new THREE.CanvasTexture(c);
})();
// tapered streak: fat glowing head at z=0, thinning to a point at the tail (z=-1)
const boxGeo = new THREE.CylinderGeometry(0.5, 0.04, 1, 10, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -0.5);
const lineGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, -0.5);
const additive = (color, opacity = 1) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });

// bullet hole: dark scorched centre with a splintered ring
const holeTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const r = g.createRadialGradient(32, 32, 2, 32, 32, 30);
  r.addColorStop(0, 'rgba(10,6,4,1)'); r.addColorStop(0.28, 'rgba(25,15,8,.95)'); r.addColorStop(0.45, 'rgba(60,40,25,.6)'); r.addColorStop(1, 'rgba(60,40,25,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  g.strokeStyle = 'rgba(20,12,6,.7)'; g.lineWidth = 1.5;
  for (let i = 0; i < 7; i++) { const a = Math.random() * Math.PI * 2, l = 14 + Math.random() * 12; g.beginPath(); g.moveTo(32 + Math.cos(a) * 8, 32 + Math.sin(a) * 8); g.lineTo(32 + Math.cos(a) * l, 32 + Math.sin(a) * l); g.stroke(); }
  return new THREE.CanvasTexture(c);
})();
const holeGeo = new THREE.PlaneGeometry(1, 1);

// ---- explosion textures (procedural, made once) ----
/** Soft billowy blob: overlapping radial gradients with the given colour stops. */
function blobTex(size, stops, lumps, seed) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'), h = size / 2;
  let r = seed; const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < lumps; i++) {
    const a = rnd() * Math.PI * 2, d = rnd() * h * 0.38, rad = h * (0.35 + rnd() * 0.3);
    const x = h + Math.cos(a) * d, y = h + Math.sin(a) * d;
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    stops.forEach(([o, col]) => gr.addColorStop(o, col));
    g.fillStyle = gr; g.fillRect(0, 0, size, size);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const fireTex = blobTex(128, [[0, 'rgba(255,250,220,.9)'], [0.35, 'rgba(255,190,70,.75)'], [0.7, 'rgba(230,80,10,.35)'], [1, 'rgba(120,20,0,0)']], 7, 17);
const smokeTex = blobTex(128, [[0, 'rgba(70,62,56,.55)'], [0.55, 'rgba(55,48,44,.35)'], [1, 'rgba(40,36,34,0)']], 9, 91);
const cloudTex = blobTex(128, [[0, 'rgba(232,228,222,.6)'], [0.5, 'rgba(196,191,184,.4)'], [1, 'rgba(150,146,140,0)']], 11, 53);   // pale smoke-bomb smoke
const shockTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 40, 64, 64, 63);
  gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.7, 'rgba(255,230,190,.85)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c);
})();
const chunkGeo = new THREE.BoxGeometry(1, 0.6, 0.8);
const chunkMat = new THREE.MeshStandardMaterial({ color: 0x2a1e16, roughness: 1, flatShading: true });
/** What a ray hit, judged from the town material names (and our cover crates). */
function surfaceOf(obj, coverMeshes) {
  if (obj && coverMeshes && coverMeshes.includes(obj)) return 'wood';
  const n = (obj && obj.material && obj.material.name) || '';
  if (/metal|bar|ring|bell|chimney|cable|connector|star/i.test(n)) return 'metal';
  if (/stone|cement|rock/i.test(n)) return 'stone';
  if (/sand|^material$/i.test(n)) return 'sand';
  return 'wood';
}
const SURF = {
  metal: { spark: 0xfff0c0, sparks: 9, speed: 4.5, dust: 0x9a9aa0, dustSize: 0.25, hole: true },
  wood:  { spark: 0xffc860, sparks: 5, speed: 3.0, dust: 0xb08a5c, dustSize: 0.4,  hole: true },
  stone: { spark: 0xffe0a0, sparks: 6, speed: 3.5, dust: 0xc8beb0, dustSize: 0.5,  hole: true },
  sand:  { spark: 0xffe0a0, sparks: 0, speed: 2.0, dust: 0xd8bc90, dustSize: 0.7,  hole: false },
};

export class CombatFX {
  constructor(ctx) {
    this.ctx = ctx; this.smokeTint = new THREE.Color(0xffffff); this.tracers = []; this.sparks = []; this.trails = [];
    // fixed pool of muzzle lights: adding/removing lights at runtime would recompile every shader
    this.lights = [0, 1, 2].map(() => { const l = new THREE.PointLight(0xffb050, 0, 6 * ctx.unit, 2); ctx.scene.add(l); return { l, t: 1 }; });
    this.lightIdx = 0;
    this.decals = [];
    // explosions: one dedicated big light (made up front for the same shader reason) + a particle list
    this.blastLight = new THREE.PointLight(0xff8a30, 0, 14 * ctx.unit, 2); ctx.scene.add(this.blastLight); this.blastLightT = 9;
    this.blasts = [];
  }

  /**
   * Player Tracer Spawner: one crisp streak per pellet from the gun's Muzzle_Point to the exact
   * raycast hit (or a far point for sky shots). Surface-aware impact FX fire when each streak lands.
   * impacts: from Combat.fire()  ·  style: 'player' | 'pellet' | 'grenade'
   */
  spawnPlayerTracers(muzzle, impacts, style = 'player') {
    impacts.forEach((imp, i) => {
      if (imp.kind === 'explosion') { this.spawnBulletTracer(muzzle, imp.point, { kind: 'grenade' }); return; }
      this.spawnBulletTracer(muzzle, imp.point, { kind: style, onArrive: () => this.surfaceImpact(imp, i > 0) });
    });
  }

  /** Surface-aware hit: enemy flash burst, metal/wood/stone sparks + bullet hole, sand puff. quiet = no sound (extra pellets). */
  surfaceImpact(imp, quiet = false) {
    const u = this.ctx.unit;
    if (imp.kind === 'sky') return;
    if (imp.kind === 'enemy') {
      if (imp.shield) { this.sparkBurst(imp.point, null, 0xfff4d0, 10, 4.5); return; }   // iron plate
      this.ctx.puff(imp.point, 0xff3018, 0.55, 0.12);        // bright hit flash
      this.ctx.puff(imp.point, 0x8a0a06, 0.4, 0.25);         // dark red bloom
      this.sparkBurst(imp.point, null, 0xff5030, 7, 3);
      return;
    }
    if (imp.kind === 'projectile' || imp.kind === 'pickup') { this.sparkBurst(imp.point, null, 0xffe080, 8, 3.5); return; }
    // world / cover
    const surf = surfaceOf(imp.object, this.ctx.encounter?.coverMeshes);
    const S = SURF[surf];
    const n = imp.normal || this.ctx.camera.position.clone().sub(imp.point).normalize();
    if (S.sparks) this.sparkBurst(imp.point, n, S.spark, S.sparks, S.speed);
    this.ctx.puff(imp.point.clone().addScaledVector(n, 0.05 * u), S.dust, S.dustSize, 0.3);
    if (S.hole) this.bulletHole(imp.point, n, imp.object);
    if (!quiet) { if (surf === 'metal') sfx.ricochet(); else if (surf !== 'sand') sfx.chip(); }
  }

  sparkBurst(point, normal, color, count, speed) {
    const u = this.ctx.unit;
    const toCam = this.ctx.camera.position.clone().sub(point).normalize();
    const n = normal || toCam;
    for (let i = 0; i < count; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: i % 3 ? color : 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      sp.scale.setScalar((0.035 + Math.random() * 0.04) * u); sp.position.copy(point);
      const v = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.3, Math.random() - 0.5).normalize()
        .addScaledVector(n, 1.2).normalize().multiplyScalar((0.5 + Math.random()) * speed * u);
      this.ctx.scene.add(sp); this.sparks.push({ s: sp, v, t: 0, life: 0.15 + Math.random() * 0.2 });
    }
  }

  /** Brief bullet-hole decal flush with the surface (fades after a few seconds). */
  bulletHole(point, normal, object) {
    const u = this.ctx.unit;
    const m = new THREE.Mesh(holeGeo, new THREE.MeshBasicMaterial({ map: holeTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }));
    m.scale.setScalar((0.07 + Math.random() * 0.04) * u);
    m.position.copy(point).addScaledVector(normal, 0.004 * u);
    m.lookAt(point.clone().add(normal)); m.rotateZ(Math.random() * Math.PI * 2);
    this.ctx.scene.add(m);
    // holes in the cover crates go away with the crates
    if (object && this.ctx.encounter?.coverMeshes?.includes(object)) object.attach(m);
    this.decals.push({ m, t: 0 });
    if (this.decals.length > 60) { const d = this.decals.shift(); d.m.removeFromParent(); d.m.material.dispose(); }
  }

  /** A short world light at the player's muzzle (no sprite: the viewmodel draws its own flash). */
  flashLight(point, color = 0xffc070) {
    const L = this.lights[this.lightIdx++ % this.lights.length];
    L.l.color.setHex(color); L.l.position.copy(point); L.l.intensity = 40 * this.ctx.unit * this.ctx.unit; L.t = 0;
  }

  /**
   * SpawnBulletTracer: a glowing streak that flies from `from` to `to` (world points).
   * opts.kind      'standard' | 'crisis'
   * opts.overshoot keep flying this many metres past `to` (near misses whizz by)
   * opts.onArrive  called once when the head reaches `to` (resolve damage / sparks there)
   */
  spawnBulletTracer(from, to, { kind = 'standard', overshoot = 0, onArrive = null } = {}) {
    const P = TRACER[kind], u = this.ctx.unit;
    const dir = to.clone().sub(from); const dist = dir.length(); dir.normalize();
    const grp = new THREE.Group();
    const outer = new THREE.Mesh(boxGeo, additive(P.color, kind === 'crisis' ? 0.9 : 0.75));
    const core = new THREE.Mesh(boxGeo, additive(P.core, 1));
    outer.scale.set(P.width * u, P.width * u, 1); core.scale.set(P.width * 0.4 * u, P.width * 0.4 * u, 1);
    grp.add(outer, core);
    // glowing bullet head: keeps the shot readable even far away where the streak is thin
    const head = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: P.color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    head.scale.setScalar(P.head * u); grp.add(head);
    grp.quaternion.setFromUnitVectors(Z, dir);
    grp.position.copy(from); grp.renderOrder = 5;
    this.ctx.scene.add(grp);
    const t = { grp, outer, core, head, from: from.clone(), dir, dist, end: dist + overshoot * u, s: 0, kind, P, onArrive, arrived: false };
    if (P.trail) { // crisis: a lingering crimson line along the whole path
      const len = dist;
      const line = new THREE.Mesh(lineGeo, additive(P.color, 0.0));
      line.scale.set(P.width * 0.35 * u, P.width * 0.35 * u, len);
      line.quaternion.copy(grp.quaternion); line.position.copy(to);
      this.ctx.scene.add(line); t.trail = line;
    }
    this.tracers.push(t);
    return t;
  }

  muzzleFlash(point, color = 0xffe08a) {
    this.ctx.puff(point, color, 0.9, 0.1);
    const L = this.lights[this.lightIdx++ % this.lights.length];
    L.l.color.setHex(0xffb050); L.l.position.copy(point); L.l.intensity = 60 * this.ctx.unit * this.ctx.unit; L.t = 0;
  }

  /** Sparks + ricochet where a bullet smacks into the player's cover. */
  coverImpact(point) {
    if (!point) return;
    const u = this.ctx.unit, cam = this.ctx.camera.position;
    const back = cam.clone().sub(point).normalize();     // sparks fly back toward the shooter side and up
    for (let i = 0; i < 10; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: i % 3 ? 0xffc860 : 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      s.scale.setScalar((0.05 + Math.random() * 0.05) * u); s.position.copy(point);
      const v = new THREE.Vector3((Math.random() - 0.5) * 2, Math.random() * 1.5 + 0.3, (Math.random() - 0.5) * 2).normalize()
        .addScaledVector(back, -0.6).normalize().multiplyScalar((2 + Math.random() * 3) * u);
      this.ctx.scene.add(s); this.sparks.push({ s, v, t: 0, life: 0.25 + Math.random() * 0.2 });
    }
    this.ctx.puff(point, 0xfff0c0, 0.35, 0.08);
    this.ctx.puff(point, 0xb89a74, 0.6, 0.35);          // wood dust
    sfx.ricochet(); sfx.thud();
  }

  /**
   * Explosion (grenade launcher hit, dynamite shot down or landing). scale 1 = a fireball about
   * 2 m across. Layers, shortest-lived first:
   *   white flash (0.12 s) -> shockwave ring (0.35 s) -> rolling fireball (~0.6 s)
   *   -> embers + debris arcing under gravity (~1 s) -> smoke rising and spreading (~2.4 s)
   * plus a hot orange light on the surroundings and camera shake that falls off with distance.
   */
  explosion(point, { scale = 1 } = {}) {
    const u = this.ctx.unit, S = scale * u, cam = this.ctx.camera.position;
    // hits land on walls/ground: pull the blast toward the camera so the fireball isn't half buried
    point = point.clone(); const toCam = cam.clone().sub(point), dc = toCam.length();
    if (dc > 1e-3) point.addScaledVector(toCam, Math.min(0.7 * S, dc * 0.3) / dc);
    // right at the lens (dynamite landing on you, a grenade into your own cover) the light layers
    // would white out the whole screen: fade them so you still see the fire and the street through it
    const near = Math.min(1, Math.max(0.18, (dc / u - 0.6) / 6));
    const add = (obj, o) => { this.ctx.scene.add(obj); this.blasts.push({ s: obj, t: 0, a: 1, ...o }); };
    const spr = (map, color, blending = THREE.AdditiveBlending, opacity = 1) => {
      const m = new THREE.SpriteMaterial({ map, color, transparent: true, blending, depthWrite: false, fog: blending !== THREE.AdditiveBlending, opacity });
      const sp = new THREE.Sprite(m); sp.position.copy(point); sp.renderOrder = 6; return sp;
    };
    const rv = (k = 1, up = 0) => new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.5 + up, Math.random() - 0.5).normalize().multiplyScalar(k);
    // 1. flash
    add(spr(glowTex, 0xfff6e0), { life: 0.12, size: [1.2 * S, 3.4 * S], fade: 'out', a: near * near });
    // 2. shockwave ring (faces the camera)
    add(spr(shockTex, 0xffe8c8, THREE.AdditiveBlending, 0.8), { life: 0.35, size: [0.6 * S, 5.0 * S], fade: 'out', a: near });
    // 3. fireball: lumps that swell, drift up and cool from yellow to deep red
    for (let i = 0; i < 9; i++) {
      const sp = spr(fireTex, 0xffffff); sp.material.rotation = Math.random() * Math.PI * 2;
      sp.position.add(rv(0.35 * S));
      add(sp, { life: 0.45 + Math.random() * 0.3, size: [0.5 * S, (1.6 + Math.random() * 0.8) * S], v: rv((1.2 + Math.random() * 1.6) * S, 0.6),
        drag: 3.5, spin: (Math.random() - 0.5) * 2, cool: true, delay: Math.random() * 0.06, fade: 'late', a: 0.35 + 0.65 * near });
    }
    // 4. smoke: dark puffs that rise and spread after the fire is gone
    for (let i = 0; i < 8; i++) {
      const sp = spr(smokeTex, this.smokeTint, THREE.NormalBlending, 0); sp.material.rotation = Math.random() * Math.PI * 2; sp.renderOrder = 5;
      sp.position.add(rv(0.5 * S));
      add(sp, { life: 1.8 + Math.random() * 1.0, size: [0.9 * S, (2.6 + Math.random() * 1.4) * S],
        v: rv((0.5 + Math.random() * 0.8) * S, 1.2).add(new THREE.Vector3(0, 0.9 * S, 0)),
        drag: 1.4, spin: (Math.random() - 0.5) * 0.6, delay: 0.08 + Math.random() * 0.15, fade: 'smoke', peak: 0.85, a: 0.3 + 0.7 * near });
    }
    // 5. embers: bright specks thrown out and falling
    for (let i = 0; i < 26; i++) {
      add(spr(glowTex, i % 4 ? 0xffb040 : 0xfff0c0), { life: 0.5 + Math.random() * 0.7, size: [(0.06 + Math.random() * 0.06) * S, 0.02 * S],
        v: rv((4 + Math.random() * 6) * S, 0.7), grav: 7 * u, drag: 0.6, fade: 'out' });
    }
    // 6. debris: dark tumbling chunks
    for (let i = 0; i < 7; i++) {
      const m = new THREE.Mesh(chunkGeo, chunkMat); m.scale.setScalar((0.05 + Math.random() * 0.07) * S); m.position.copy(point);
      add(m, { life: 1.1 + Math.random() * 0.5, v: rv((3 + Math.random() * 4) * S, 0.9), grav: 9 * u, drag: 0.3, tumble: rv(12), mesh: true });
    }
    // 7. light, 8. shake (strong up close, gentle far away)
    this.blastLight.position.copy(point).addScaledVector(UP, 0.6 * S); this.blastLight.distance = 16 * S;
    this.blastLightT = 0; this.blastLightPeak = 220 * u * u * scale * near * near;
    const d = cam.distanceTo(point) / u;
    this.ctx.triggerCameraShake?.(Math.min(1, 0.25 + 1.6 * scale / Math.max(1, d * 0.5)), 0.3 + 0.1 * scale);
  }

  /**
   * Smoke bomb: a thick grey cloud that bursts out around a figure `height` metres tall standing at `feet`,
   * billows, then thins out and drifts up (~1.5 s). No glow, no light.
   */
  smokeCloud(feet, height = 2.7) {
    const u = this.ctx.unit, h = height * u, greys = [0xffffff, 0xd8d4ce, 0xb4afa8];
    const add = (n, make) => { for (let i = 0; i < n; i++) {
      const o = make(i / n), a = Math.random() * Math.PI * 2, out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: cloudTex, color: new THREE.Color(greys[i % 3]).multiply(this.smokeTint), transparent: true, depthWrite: false, opacity: 0, rotation: Math.random() * Math.PI * 2 }));
      s.renderOrder = 5; s.position.copy(feet).addScaledVector(UP, o.y * h).addScaledVector(out, o.r * u); this.ctx.scene.add(s);
      this.blasts.push({ s, t: 0, a: 1, fade: 'cloud', drag: 3, spin: (Math.random() - 0.5) * 1.2, life: o.life, size: o.size.map(x => x * u),
        v: out.multiplyScalar(o.push * u).addScaledVector(UP, o.rise * u) });
    } };
    // the body of the cloud, feet to hat
    add(12, k => ({ y: 0.08 + k, r: Math.random() * 0.3, size: [0.9, 1.9 + Math.random() * 0.6], push: 0.6 + Math.random() * 0.8, rise: 0.4 + Math.random() * 0.6, life: 1.1 + Math.random() * 0.5 }));
    // smoke rolling out along the ground
    add(7, () => ({ y: 0.06, r: 0.3, size: [0.6, 1.5 + Math.random() * 0.5], push: 2.6 + Math.random() * 1.4, rise: 0.1, life: 0.9 + Math.random() * 0.4 }));
  }

  // Points the AI aims at --------------------------------------------------
  /** Just in front of the lens, a touch low: a crisis/hit tracer visibly arrives in your face. */
  playerHitPoint() {
    const cam = this.ctx.camera, u = this.ctx.unit, f = cam.getWorldDirection(new THREE.Vector3());
    const right = new THREE.Vector3().crossVectors(f, UP).normalize();
    return cam.position.clone().addScaledVector(f, 1.1 * u).addScaledVector(UP, -0.22 * u).addScaledVector(right, (Math.random() - 0.5) * 0.25 * u);
  }
  /** A randomised point beside the player so standard misses whizz past. */
  nearMissPoint() {
    const cam = this.ctx.camera, u = this.ctx.unit, f = cam.getWorldDirection(new THREE.Vector3());
    const right = new THREE.Vector3().crossVectors(f, UP).normalize();
    const side = (Math.random() < 0.5 ? -1 : 1) * (0.6 + Math.random() * 0.9);
    return cam.position.clone().addScaledVector(right, side * u).addScaledVector(UP, (Math.random() * 0.9 - 0.3) * u).addScaledVector(f, 0.3 * u);
  }

  update(dt) {
    const u = this.ctx.unit;
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.s += t.P.speed * u * dt;
      const s = Math.min(t.s, t.end);
      t.grp.position.copy(t.from).addScaledVector(t.dir, s);
      const len = Math.min(t.P.length * u, s);                       // streak never pokes back behind the muzzle
      t.outer.scale.z = len; t.core.scale.z = len;
      if (t.trail) t.trail.material.opacity = Math.min(0.55, s / t.dist * 0.55);
      if (!t.arrived && t.s >= t.dist) { t.arrived = true; t.onArrive?.(); if (t.end > t.dist) sfx.whiz(); }
      if (t.s >= t.end) {
        // fade out quickly instead of popping
        t.fade = (t.fade ?? (t.trail ? t.P.trail : 0.05)) - dt;
        const k = Math.max(0, t.fade / (t.trail ? t.P.trail : 0.05));
        t.outer.material.opacity = 0.9 * k; t.core.material.opacity = k; t.head.material.opacity = k;
        if (t.trail) t.trail.material.opacity = 0.55 * k;
        if (t.fade <= 0) {
          this.ctx.scene.remove(t.grp); if (t.trail) this.ctx.scene.remove(t.trail);
          t.outer.material.dispose(); t.core.material.dispose(); t.head.material.dispose(); t.trail?.material.dispose();
          this.tracers.splice(i, 1);
        }
      }
    }
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const p = this.sparks[i]; p.t += dt;
      p.v.y -= 9 * u * dt; p.s.position.addScaledVector(p.v, dt);
      p.s.material.opacity = 1 - p.t / p.life;
      if (p.t >= p.life) { this.ctx.scene.remove(p.s); p.s.material.dispose(); this.sparks.splice(i, 1); }
    }
    for (let i = this.decals.length - 1; i >= 0; i--) {
      const d = this.decals[i]; d.t += dt;
      if (d.t > 5) d.m.material.opacity = Math.max(0, 1 - (d.t - 5));
      if (d.t > 6 || !d.m.parent) { d.m.removeFromParent(); d.m.material.dispose(); this.decals.splice(i, 1); }
    }
    for (const L of this.lights) { L.t += dt; L.l.intensity = L.t < 0.06 ? L.l.intensity : 0; }
    // explosion particles
    for (let i = this.blasts.length - 1; i >= 0; i--) {
      const b = this.blasts[i];
      if (b.delay > 0) { b.delay -= dt; b.s.visible = false; continue; }
      b.s.visible = true; b.t += dt;
      const k = Math.min(1, b.t / b.life);
      if (b.v) {
        if (b.grav) b.v.y -= b.grav * dt;
        if (b.drag) b.v.multiplyScalar(Math.exp(-b.drag * dt));
        b.s.position.addScaledVector(b.v, dt);
      }
      if (b.mesh) {                                    // debris chunk
        b.s.rotation.x += b.tumble.x * dt; b.s.rotation.y += b.tumble.y * dt; b.s.rotation.z += b.tumble.z * dt;
        if (k > 0.75) b.s.scale.multiplyScalar(Math.exp(-6 * dt));
      } else {
        const m = b.s.material, e = 1 - Math.pow(1 - k, 3);   // ease-out growth
        if (b.size) b.s.scale.setScalar(b.size[0] + (b.size[1] - b.size[0]) * e);
        if (b.spin) m.rotation += b.spin * dt;
        if (b.cool) m.color.setRGB(1, 0.85 - 0.45 * k, 0.6 - 0.55 * k);   // yellow-white -> orange -> red
        m.opacity = b.fade === 'out' ? 1 - k
          : b.fade === 'late' ? (k < 0.5 ? 1 : 1 - (k - 0.5) / 0.5)
          : b.fade === 'cloud' ? Math.min(1, k / 0.07) * Math.min(1, (1 - k) / 0.6) ** 1.5
          : b.fade === 'smoke' ? Math.min(1, b.peak * Math.min(1, k / 0.15) * (1 - k) * (1 - k) * 1.6) : 1;
        m.opacity *= b.a;
      }
      if (b.t >= b.life) {
        this.ctx.scene.remove(b.s); if (!b.mesh) b.s.material.dispose();
        this.blasts.splice(i, 1);
      }
    }
    if (this.blastLightT < 0.5) {
      this.blastLightT += dt;
      this.blastLight.intensity = this.blastLightPeak * Math.max(0, 1 - this.blastLightT / 0.5) ** 2;
    } else this.blastLight.intensity = 0;
  }

  clear() {
    for (const t of this.tracers) { this.ctx.scene.remove(t.grp); if (t.trail) this.ctx.scene.remove(t.trail); }
    for (const p of this.sparks) this.ctx.scene.remove(p.s);
    for (const d of this.decals) d.m.removeFromParent();
    for (const b of this.blasts) { this.ctx.scene.remove(b.s); if (!b.mesh) b.s.material.dispose(); }
    this.tracers = []; this.sparks = []; this.decals = []; this.blasts = []; this.blastLight.intensity = 0; this.blastLightT = 9;
  }
}

// =====================================================================
//  Camera trauma: layered sine "noise" on position + roll, decaying to zero,
//  plus a pitch flinch that kicks down and springs back. Applied on top of the
//  rail/cover camera each frame, so it never accumulates or fights them.
// =====================================================================
export class CameraShake {
  constructor() { this.amp = 0; this.dur = 0; this.t = 1; this.flinch = 0; this.seed = Math.random() * 100; this.out = { x: 0, y: 0, roll: 0, pitch: 0 }; }
  /** TriggerCameraShake: intensity ~0.3 (graze) .. 1 (crisis hit); duration in seconds. */
  trigger(intensity = 1, duration = 0.25) {
    const residual = this.dur > 0 ? this.amp * Math.max(0, 1 - this.t / this.dur) : 0;
    this.amp = Math.max(residual, intensity);
    this.dur = duration; this.t = 0;
    this.flinch = Math.min(1.5, this.flinch + intensity);   // downward pitch kick
  }
  update(dt) {
    const o = this.out;
    this.t += dt;
    const k = this.dur > 0 ? Math.max(0, 1 - this.t / this.dur) : 0;
    const a = this.amp * k * k;                               // quadratic decay feels punchy
    const T = (performance.now() / 1000) * 38 + this.seed;
    o.x = a * 0.12 * (Math.sin(T * 1.0) + 0.5 * Math.sin(T * 2.3 + 1.7));
    o.y = a * 0.09 * (Math.sin(T * 1.3 + 0.4) + 0.5 * Math.sin(T * 2.9 + 2.2));
    o.roll = a * 0.07 * Math.sin(T * 0.9 + 3.1);
    // flinch: spring back to neutral
    this.flinch *= Math.exp(-9 * dt);
    o.pitch = this.flinch * 0.06;
    if (k === 0) this.amp = 0;
    return o;
  }
  /** Apply to a camera that has just been positioned and pointed by the rail/cover logic. Offsets are in units of `unit`. */
  apply(camera, unit) {
    const o = this.out;
    if (!o.x && !o.y && !o.roll && !o.pitch) return;
    camera.translateX(o.x * unit); camera.translateY(o.y * unit);
    camera.rotateX(-o.pitch); camera.rotateZ(o.roll);
  }
}

// =====================================================================
//  Micro Camera Punch: tiny, very short pitch-up / roll kick per player shot.
//  Several punches overlap (machine gun) and sum; each decays quadratically.
// =====================================================================
export class CameraPunch {
  constructor() { this.list = []; this.out = { pitch: 0, roll: 0 }; }
  /** kick: { cam (rad), camRoll (rad), jitter (0..2 randomness), dur (s) } */
  punch(kick) {
    const j = kick.jitter || 0;
    this.list.push({
      p: kick.cam * (1 + (Math.random() - 0.5) * j),
      r: (Math.random() * 2 - 1) * kick.camRoll * (1 + j * 0.5),
      t: 0, dur: kick.dur || 0.08,
    });
    if (this.list.length > 16) this.list.shift();
  }
  update(dt) {
    let p = 0, r = 0;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const k = this.list[i]; k.t += dt;
      const x = k.t / k.dur;
      if (x >= 1) { this.list.splice(i, 1); continue; }
      // snap up in the first 20%, then ease back down
      const env = x < 0.2 ? x / 0.2 : (1 - (x - 0.2) / 0.8) ** 2;
      p += k.p * env; r += k.r * env;
    }
    this.out.pitch = p; this.out.roll = r;
    return this.out;
  }
  apply(camera) { if (this.out.pitch || this.out.roll) { camera.rotateX(this.out.pitch); camera.rotateZ(this.out.roll); } }
}
