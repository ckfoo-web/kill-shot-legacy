// =====================================================================
//  Bosses — one climactic fight after every Area's last wave.
//
//    RandomBossSpawner   shuffle-bag pick (never the same boss twice in a row), model preload,
//                        spawn, debug override (Shift+1-4, ?boss=kane, __game.forceBoss('jack'))
//    BossController      base class: .glb loading + clip binding with procedural fallback motion,
//                        multi-zone hitboxes (head / torso / gunHand / legs), an action queue
//                        (move, volley, Crisis_Telegraph, burst, throw, stagger), shooting with
//                        tracers, hit flash, death topple
//    VanceBoss / KaneBoss / CanonBoss / JackBoss   the four fights
//    BossDynamite / Ordnance                       shootable projectiles (dynamite, cannonball,
//                                                  rolling TNT, bowie knives)
//
//  A boss lives in EnemyManager.enemies like any outlaw, so the existing hit tests (combat.js),
//  splash damage, Crisis Sight edge warning and threat counting all work on it unchanged.
// =====================================================================
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { BOSS, BOSS_DATA, BOSS_ORDER } from './bossData.js';
import { Dynamite, crisisTex, glowTex, sprite, HealthDrop } from './enemies.js';
import { HEALTH_DROP, PLAYER } from './config.js';
import { sfx, audio } from './audio.js';
import { strideOf } from './motion.js';
import { hudClear } from './hudArea.js';
/** Actions he must never do out of the player's sight (attacking or standing about): hidden = he moves into view. */
const ATTACKS = new Set(['volley', 'telegraph', 'burst', 'once', 'wait', 'taunt']);

const { lerp, clamp, randFloat } = THREE.MathUtils;
const UP = new THREE.Vector3(0, 1, 0);
const ease = k => k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
const easeOut = k => 1 - Math.pow(1 - k, 3);
const faceYaw = (from, to) => Math.atan2(to.x - from.x, to.z - from.z);
function lerpAngle(a, b, t) { let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI; if (d < -Math.PI) d += Math.PI * 2; return a + d * t; }
const rnd = ([a, b]) => randFloat(a, b);
const rndInt = ([a, b]) => a + Math.floor(Math.random() * (b - a + 1));
const pickOne = arr => arr[Math.floor(Math.random() * arr.length)];

// ---------------------------------------------------------------------
//  Model loading (.glb) — cached per path; a missing file resolves to null (stand-in model)
// ---------------------------------------------------------------------
const gltfLoader = new GLTFLoader();
const modelPromises = new Map(), modelResults = new Map();
export function loadBossModel(path) {
  if (!modelPromises.has(path)) {
    modelPromises.set(path, new Promise(res => gltfLoader.load(path,
      g => { modelResults.set(path, g); console.info(`[boss] loaded ${path} (${g.animations.length} clips: ${g.animations.map(a => a.name).join(', ') || 'none'})`); res(g); },
      undefined,
      () => { modelResults.set(path, null); console.info(`[boss] ${path} not found - using the built-in stand-in model`); res(null); })));
  }
  return modelPromises.get(path);
}
// clip name patterns -> logical actions (first match wins)
const CLIP_MATCH = { idle: /idle|stand/i, move: /dash|run|move|walk/i, aim: /aim|telegraph/i, fire: /fire|shoot|attack/i, barrage: /barrage|burst/i,
  stagger: /stagger|hit|react|flinch|hurt/i, death: /death|die|dying/i };

// ---------------------------------------------------------------------
//  Rigs: both kinds expose the same things to the boss logic
//    root (scaled by unit*scale, so children are in "outlaw metres": 1.85 m tall),
//    body (visual + hit zones), hitbox (generous fallback), zones {head,torso,gunHand,legs},
//    mats (for hit flash), muzzle(), and per-kind animate()
// ---------------------------------------------------------------------
const zoneMat = new THREE.MeshBasicMaterial({ visible: false });
function zoneBox(zone, w, h, d, parent, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), zoneMat);
  m.position.set(x, y, z); m.userData.zone = zone; parent.add(m); return m;
}
const iron = () => new THREE.MeshStandardMaterial({ color: 0x5c5c64, roughness: 0.4, metalness: 0.75, flatShading: true });
const rivet = new THREE.SphereGeometry(0.022, 6, 4);

/** Built-in stand-in: the outlaw rig with boss colours and props. */
function standInRig(ctx, id, data) {
  const { base, ...look } = data.look;
  const def = { ...ctx.GANG[base], ...look };
  const c = ctx.buildCowboy(def);
  c.root.scale.setScalar(ctx.unit * data.scale);
  // the visual meshes don't take hits: only the zone boxes below (cheaper, and every hit has a zone)
  c.body.traverse(o => { if (o.isMesh) o.raycast = () => {}; });
  const zones = {
    head: zoneBox('head', 0.42, 0.5, 0.42, c.head, 0, 0.2, 0),
    torso: zoneBox('torso', 0.62 * def.width, 0.72, 0.46, c.torso, 0, 0.3, 0),
    gunHand: zoneBox('gunHand', 0.26, 0.42, 0.26, c.arms[1].hand, 0, -0.12, 0.06),
    legs: zoneBox('legs', 0.5 * def.width, 0.98, 0.38, c.hips, 0, -0.46, 0),
  };
  const rig = { kind: 'standin', cow: c, root: c.root, body: c.body, hitbox: c.hitbox, zones, mats: c.mats, props: {} };
  rig.muzzle = (which) => (rig.props[which] || c.muzzles[0]).getWorldPosition(new THREE.Vector3());
  rig.animate = (P) => ctx.pose(c, P);
  decorate(ctx, id, rig, def);
  return rig;
}

/** Boss-specific props on the stand-in (armor, gatling, cannon, scope, glint points). */
function decorate(ctx, id, rig, def) {
  const c = rig.cow, P = rig.props, M = (geo, mat, parent, x, y, z, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.castShadow = true; m.raycast = () => {}; parent.add(m); return m;
  };
  const dark = new THREE.MeshStandardMaterial({ color: 0x2a2a30, roughness: 0.5, metalness: 0.6, flatShading: true });
  rig.mats.push(dark);
  const gatling = (parent) => {             // six-barrel mini gatling, muzzle forward (-Y of the hand = down the arm)
    const g = new THREE.Group(); parent.add(g);
    for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; M(new THREE.CylinderGeometry(0.014, 0.014, 0.5, 6), dark, g, Math.cos(a) * 0.04, -0.32, 0.06 + Math.sin(a) * 0.04); }
    M(new THREE.CylinderGeometry(0.07, 0.07, 0.14, 8), dark, g, 0, -0.1, 0.06);
    const mz = new THREE.Object3D(); mz.position.set(0, -0.58, 0.06); g.add(mz);
    return { g, mz };
  };
  const plate = (w, h) => {                  // riveted iron chest plate (armor zone)
    const g = new THREE.Group(); g.position.set(0, 0.3, 0.16); c.torso.add(g);
    const m = iron(); rig.mats.push(m);
    M(new THREE.BoxGeometry(w, h, 0.06), m, g, 0, 0, 0);
    for (const [x, y] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) M(rivet, dark, g, x * (w / 2 - 0.05), y * (h / 2 - 0.05), 0.035);
    return g;
  };
  if (id === 'vance') {
    P.buckle = new THREE.Object3D(); P.buckle.position.set(0, 0.02, 0.16); c.torso.add(P.buckle);
    const gt = gatling(c.arms[1].hand); gt.g.visible = false; P.gatlingGroup = gt.g; P.gatling = gt.mz;   // phase 2
    P.glint = P.buckle;
  } else if (id === 'kane') {
    P.plate = plate(0.56 * def.width, 0.6);
    const gt = gatling(c.arms[0].hand); P.gatling = gt.mz;                       // left-hand gatling, right-hand lever rifle
    const scope = M(new THREE.CylinderGeometry(0.025, 0.025, 0.22, 8), dark, c.arms[1].hand, 0, -0.3, 0.11);
    P.glint = new THREE.Object3D(); P.glint.position.set(0, -0.42, 0.11); c.arms[1].hand.add(P.glint); P.scope = scope;
  } else if (id === 'elcanon') {
    P.plate = plate(0.7 * def.width, 0.66);
    // helmet: dome + a visor plate that swings up before each cannon shot
    const helm = new THREE.Group(); helm.position.y = 0.16; c.head.add(helm);
    const m = iron(); rig.mats.push(m);
    M(new THREE.SphereGeometry(0.2, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), m, helm, 0, 0.04, 0);
    const hinge = new THREE.Group(); hinge.position.set(0, 0.1, 0.0); helm.add(hinge);
    M(new THREE.BoxGeometry(0.34, 0.24, 0.05), m, hinge, 0, -0.12, 0.17);
    M(new THREE.BoxGeometry(0.22, 0.025, 0.06), new THREE.MeshBasicMaterial({ color: 0x111111 }), hinge, 0, -0.08, 0.19);
    P.visor = hinge; c.hat.visible = false;
    // shoulder cannon
    const can = new THREE.Group(); can.position.set(-0.3 * def.width, 0.62, -0.02); can.rotation.x = Math.PI / 2; c.torso.add(can);
    M(new THREE.CylinderGeometry(0.11, 0.13, 0.85, 10), dark, can, 0, -0.18, 0);
    M(new THREE.TorusGeometry(0.115, 0.03, 6, 12), m, can, 0, -0.6, 0, Math.PI / 2);
    P.cannon = new THREE.Object3D(); P.cannon.position.set(0, -0.66, 0); can.add(P.cannon);
    P.glint = P.cannon;
  } else if (id === 'jack') {
    M(new THREE.CylinderGeometry(0.026, 0.026, 0.24, 8), new THREE.MeshStandardMaterial({ color: 0xc8a040, metalness: 0.8, roughness: 0.3 }), c.arms[1].hand, 0, -0.3, 0.11);
    P.glint = new THREE.Object3D(); P.glint.position.set(0, -0.43, 0.11); c.arms[1].hand.add(P.glint);
    P.knifeHand = c.arms[0].hand;
  }
}

/** A loaded .glb: normalised to 1.85 m, clips bound by name, zones follow head / right-hand bones if found. */
function glbRig(ctx, data, gltf) {
  const root = new THREE.Group(); root.rotation.order = 'YXZ'; root.scale.setScalar(ctx.unit * data.scale);
  const body = new THREE.Group(); root.add(body);
  const pivot = new THREE.Group(); pivot.rotation.y = data.yaw || 0; body.add(pivot);
  const model = cloneSkinned(gltf.scene); pivot.add(model);
  // Measure the model in its rest (bind) pose, in the model's own space. (Box3.setFromObject on a freshly cloned
  // skinned mesh skins the vertices with a skeleton that hasn't been posed yet, which put the feet ~1.2 m too high.)
  model.updateMatrixWorld(true);
  const box = new THREE.Box3(), part = new THREE.Box3(), toModel = model.matrixWorld.clone().invert();
  model.traverse(o => {
    if (!o.isMesh) return;
    if (!o.geometry.boundingBox) THREE.BufferGeometry.prototype.computeBoundingBox.call(o.geometry);
    box.union(part.copy(o.geometry.boundingBox).applyMatrix4(toModel.clone().multiply(o.matrixWorld)));
  });
  const size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
  const k = 1.85 / Math.max(1e-3, size.y);
  model.scale.multiplyScalar(k); model.position.set(-ctr.x * k, -box.min.y * k, -ctr.z * k);
  const mats = [];
  model.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = true; o.raycast = () => {};             // hits go to the zone boxes only
    if (o.isSkinnedMesh) o.frustumCulled = false;          // its bounds are those of the rest pose: never drop him while he lunges or falls
    const own = m => m.isMeshPhysicalMaterial ? new THREE.MeshStandardMaterial().copy(m) : m.clone();     // plain material: cheaper, same look
    o.material = Array.isArray(o.material) ? o.material.map(own) : own(o.material);
    for (const m of [o.material].flat()) if (m.emissive) mats.push(m);
  });
  const bones = {}; model.traverse(o => {
    const n = o.name || '';
    if (!bones.head && /head$|head_|:head|^head/i.test(n) && !/top|end/i.test(n)) bones.head = o;
    if (!bones.hand && /(right.?hand|hand.?r(\b|_|$)|r.?hand)$/i.test(n)) bones.hand = o;
  });
  // Hit zones fitted to this model's own skeleton (hips / neck / head), so they line up even when the model's
  // height includes something tall (El Cañón's cannon makes his body shorter than a plain 1.85 m figure).
  model.traverse(o => {
    const n = o.name || '';
    if (!bones.hips && /^hips?$|pelvis/i.test(n)) bones.hips = o;
    if (!bones.neck && /neck/i.test(n)) bones.neck = o;
  });
  if (data.gunHand) bones.hand = model.getObjectByName(data.gunHand) || bones.hand;
  bones.muzzle = model.getObjectByName('Muzzle') || model.getObjectByName('CannonMuzzle');
  root.updateMatrixWorld(true);
  const restY = o => root.worldToLocal(o.getWorldPosition(new THREE.Vector3())).y;
  const hipsY = bones.hips ? restY(bones.hips) : 0.86, neckY = bones.neck ? restY(bones.neck) : 1.54, headY = bones.head ? restY(bones.head) : 1.6;
  const reach = Math.max(0.3, headY - hipsY), headSize = clamp(0.44 * reach / 0.6, 0.3, 0.5), headUp = 0.2 * reach;
  const zones = {
    head: zoneBox('head', headSize, headSize, headSize, body, 0, headY + headUp, 0),
    torso: zoneBox('torso', 0.64, Math.max(0.3, (neckY - hipsY) * 1.05), 0.46, body, 0, (hipsY + neckY) / 2, 0),
    gunHand: zoneBox('gunHand', 0.28, 0.32, 0.28, body, -0.3, (hipsY + neckY) / 2, 0.35),
    legs: zoneBox('legs', 0.52, hipsY, 0.4, body, 0, hipsY / 2, 0),
  };
  const hitbox = new THREE.Mesh(new THREE.BoxGeometry(0.85, 2.0, 0.6).translate(0, 1.0, 0), zoneMat); root.add(hitbox);
  const mixer = new THREE.AnimationMixer(model), actions = {};
  for (const [key, re] of Object.entries(CLIP_MATCH)) {
    const clip = gltf.animations.find(a => re.test(a.name));
    if (clip) { const a = mixer.clipAction(clip); if (key === 'death' || key === 'fire' || key === 'stagger') { a.setLoop(THREE.LoopOnce); a.clampWhenFinished = true; } actions[key] = a; }
  }
  gltf.stride ??= strideOf(gltf.scene, actions.move?.getClip());                             // metres per walk loop, in the file's own size
  const stride = gltf.stride * k * data.scale * ctx.unit, last = new THREE.Vector3(1e9, 0, 0);
  const glintObj = new THREE.Object3D(); glintObj.position.set(0, 1.0, 0.2); body.add(glintObj);
  const tmp = new THREE.Vector3();
  const rig = { kind: 'glb', root, body, hitbox, zones, mats, mixer, actions, model, current: null, props: { glint: glintObj } };
  rig.muzzle = () => {
    if (bones.muzzle) return bones.muzzle.getWorldPosition(new THREE.Vector3());
    if (bones.hand) return bones.hand.getWorldPosition(new THREE.Vector3()).addScaledVector(new THREE.Vector3(Math.sin(root.rotation.y), 0, Math.cos(root.rotation.y)), 0.25 * ctx.unit * data.scale);
    return root.localToWorld(new THREE.Vector3(-0.3, 1.25, 0.5));
  };
  rig.play = (key, fade = 0.15, again = false) => {
    const a = actions[key] || (key !== 'idle' && actions.idle); if (!a || (a === rig.current && !again)) return;
    if (a === rig.current) { a.reset().play(); return; }
    if (rig.current) rig.current.fadeOut(fade);
    a.reset().fadeIn(fade).play(); rig.current = a;
  };
  rig.animate = (P) => {              // procedural layer on top of (or instead of) the clips
    const mode = P.mode === 'telegraph' ? 'aim' : P.mode;
    if (mode === 'aim' && rig.shotT > 0) rig.play('fire', 0.05); else rig.play(mode);         // a single shot plays through before he aims again
    if (mode === 'stagger' && actions.stagger) actions.stagger.timeScale = clamp(actions.stagger.getClip().duration / (P.dur || 0.8), 0.4, 1.5);
    const kick = rig.current === actions.fire || rig.current === actions.barrage ? 0 : P.recoil || 0;    // those clips have their own kick
    model.position.z = -ctr.z * k - kick * 0.1;                                              // recoil kick
    pivot.rotation.x = (P.mode === 'stagger' && !actions.stagger ? -0.25 * (P.k ?? 1) : 0) - kick * 0.05;
    if (!actions.move && P.mode === 'move') body.position.y = Math.abs(Math.sin(P.walk || 0)) * 0.05;   // bob if no run clip
    else body.position.y = 0;
  };
  /** One shot: the Fire clip from its start. */
  rig.shot = () => { if (actions.fire) { rig.shotT = actions.fire.getClip().duration * 0.85; rig.play('fire', 0.05, true); } };
  rig.update = (dt) => {
    rig.shotT = Math.max(0, (rig.shotT || 0) - dt);
    if (actions.move && stride > 0) {                    // steps match the ground he covers, so his boots don't skate
      const d = Math.hypot(root.position.x - last.x, root.position.z - last.z); last.copy(root.position);
      if (dt > 0 && d < 2 * ctx.unit) actions.move.timeScale = clamp(d / dt / stride * actions.move.getClip().duration, 0.5, 2.6);
    }
    mixer.update(dt);
    if (bones.head) { root.worldToLocal(bones.head.getWorldPosition(tmp)); zones.head.position.copy(tmp); zones.head.position.y += headUp; }   // the head bone sits at the jaw: centre the box on the skull
    if (bones.hand) { root.worldToLocal(bones.hand.getWorldPosition(tmp)); zones.gunHand.position.copy(tmp); }
  };
  return rig;
}

// ---------------------------------------------------------------------
//  Projectiles (1 HP each: shoot them mid-air)
// ---------------------------------------------------------------------
/** Vance's dynamite: the grenadier stick, but shooting it close to him blows up in his face. */
export class BossDynamite extends Dynamite {
  constructor(ctx, mgr, from, arch, boss) { super(ctx, mgr, from, arch); this.boss = boss; this.label = 'DYNAMITE!'; }
  destroy(point) {
    if (this.hp <= 0) return;
    super.destroy(point);
    const b = this.boss, u = this.ctx.unit, D = b.data.dynamite;
    if (!b.alive) return;
    const d = b.chest().distanceTo(this.obj.position) / u;
    if (d < D.faceRange) { b.blastHit(Math.round(lerp(D.faceDamage[0], D.faceDamage[1], d / D.faceRange)), 'IN HIS FACE!'); }
  }
}

const knifeGeo = (() => { const g = new THREE.BoxGeometry(0.05, 0.34, 0.012); g.translate(0, 0.1, 0); return g; })();
const knifeMat = new THREE.MeshStandardMaterial({ color: 0xe8e8f0, metalness: 0.9, roughness: 0.2, emissive: 0x202028 });
const handleMat = new THREE.MeshStandardMaterial({ color: 0x5a3518, roughness: 0.8 });
const ballMat = new THREE.MeshStandardMaterial({ color: 0x1c1c20, metalness: 0.6, roughness: 0.35 });
const tntMat = new THREE.MeshStandardMaterial({ color: 0xb8261a, roughness: 0.6, flatShading: true });
const hoopMat = new THREE.MeshStandardMaterial({ color: 0x2a2a2e, metalness: 0.6, roughness: 0.4 });

/**
 * Generic boss ordnance. kind: 'knife' | 'cannonball' | 'tnt'.
 * Flies (or rolls) from -> to over `time`; on arrival it lands on the player (hurts if exposed, chips
 * the cover otherwise); shot first, it pops in the air (TNT blasts everything around it).
 */
export class Ordnance {
  constructor(ctx, mgr, kind, from, to, { time = 1, arc = 0, bonus = 200, boss = null, hitR = 0.5 } = {}) {
    this.ctx = ctx; this.mgr = mgr; this.kind = kind; this.boss = boss; this.hp = 1; this.t = 0; this.time = time; this.arc = arc; this.bonus = bonus;
    this.from = from.clone(); this.to = to.clone();
    const g = this.obj = new THREE.Group(), u = ctx.unit;
    if (kind === 'knife') {
      const blade = new THREE.Mesh(knifeGeo, knifeMat), handle = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.12, 0.03).translate(0, -0.12, 0), handleMat);
      g.add(blade, handle); this.label = 'KNIFE!';
      this.glint = sprite(glowTex, 0xffffff, 0.9); this.glint.scale.setScalar(0.25); this.glint.position.y = 0.2; g.add(this.glint);
    } else if (kind === 'cannonball') {
      g.add(new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 8), ballMat)); this.label = 'CANNONBALL!';
      this.fuse = sprite(glowTex, 0xff8030, 0.9); this.fuse.scale.setScalar(0.3); this.fuse.position.y = 0.2; g.add(this.fuse);
    } else {   // tnt barrel rolling on its side
      const b = new THREE.Group(); b.rotation.z = Math.PI / 2; g.add(b); this.barrel = b;
      b.add(new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.62, 12), tntMat));
      for (const y of [-0.22, 0.22]) { const h = new THREE.Mesh(new THREE.CylinderGeometry(0.29, 0.29, 0.05, 12), hoopMat); h.position.y = y; b.add(h); }
      this.fuse = sprite(glowTex, 0xffd070, 1); this.fuse.scale.setScalar(0.35); this.fuse.position.y = 0.4; g.add(this.fuse);
      this.label = 'TNT!';
      const dir = to.clone().sub(from).setY(0).normalize(); g.rotation.y = Math.atan2(dir.x, dir.z);
    }
    g.traverse(o => { if (o.isMesh) o.castShadow = true; });
    this.hitbox = new THREE.Mesh(new THREE.SphereGeometry(hitR, 8, 6), zoneMat); g.add(this.hitbox);
    g.scale.setScalar(u); g.position.copy(from); ctx.scene.add(g);
    this.smokeT = 0;
  }
  update(dt) {
    this.t += dt; const k = Math.min(1, this.t / this.time), u = this.ctx.unit, g = this.obj;
    g.position.lerpVectors(this.from, this.to, this.kind === 'tnt' ? k : k);
    if (this.arc) g.position.y += Math.sin(k * Math.PI) * this.arc * u;
    if (this.kind === 'knife') { g.rotation.x -= dt * 22; this.glint.material.opacity = 0.5 + 0.5 * Math.sin(this.t * 40); }
    else if (this.kind === 'cannonball') { this.fuse.scale.setScalar(0.25 + Math.random() * 0.15); }
    else { this.barrel.rotation.x -= dt * (this.from.distanceTo(this.to) / this.time) / (0.28 * u); this.fuse.scale.setScalar(0.3 + Math.random() * 0.2); }
    if ((this.smokeT -= dt) <= 0 && this.kind !== 'knife') { this.smokeT = 0.06; this.ctx.puff(g.position.clone(), 0x6a625a, 0.5, 0.5); }
    if (k >= 1) { this.land(); return false; }
    return true;
  }
  /** Reached the player. */
  land() {
    const { player: p, fx, encounter: enc } = this.ctx;
    if (this.kind === 'knife') {
      if (p.isVulnerable()) p.hurt(this, { critical: false });
      else { fx.coverImpact(enc.coverPoint()); }
      return;
    }
    sfx.boom(); fx.explosion(this.obj.position, { scale: this.kind === 'tnt' ? 0.8 : 0.6 });
    if (p.isVulnerable()) p.hurt(this, { critical: true });
    else {
      enc.damageCover?.(this.kind === 'tnt' ? 5 : 3);
      if (!p.hurt(this, { critical: true, throughCover: enc.coverBroken })) this.ctx.callout?.('BLOCKED!');
    }
  }
  destroy(point) {
    if (this.hp <= 0) return; this.hp = 0;
    const at = this.obj.position.clone(), u = this.ctx.unit;
    if (this.kind === 'knife') { sfx.clang(); this.ctx.puff(at, 0xffffff, 0.5, 0.12); }
    else { sfx.boom(); this.ctx.fx.explosion(at, { scale: this.kind === 'tnt' ? 1.2 : 0.7 }); }
    this.ctx.bus.emit('projectileDestroyed', { projectile: this, points: this.bonus, point: at, label: this.label });
    if (this.kind === 'tnt') {           // blast radius: takes out nearby outlaws and staggers the boss
      const R = (this.boss?.data.tnt.blast ?? 3.5) * u;
      for (const e of this.mgr.alive) {
        if (e === this.boss) continue;
        const chest = e.c.root.position.clone().addScaledVector(UP, 1.1 * u);
        if (chest.distanceTo(at) < R) e.takeHit(99, { point: chest, weapon: { damage: 99, breaksShield: true }, splash: true });
      }
      if (this.boss?.alive && this.boss.chest().distanceTo(at) < R * 1.4) this.boss.blastHit(this.boss.data.tnt.bossDamage, 'TNT BLAST!');
    }
  }
  dispose() { this.ctx.scene.remove(this.obj); }
}

// ---------------------------------------------------------------------
//  Where bosses stand
// ---------------------------------------------------------------------
const nodeRay = new THREE.Raycaster(); nodeRay.firstHitOnly = true;
function hitWorld(ctx, origin, dir, far) { nodeRay.set(origin, dir); nodeRay.far = far; return nodeRay.intersectObjects(ctx.cityMeshes, false)[0] || null; }
/** Can a boss walk straight from a to b? No wall at shin / waist / head height across his whole body width,
 *  floor all the way, no big step. */
const DOWN = new THREE.Vector3(0, -1, 0);
const BODY_HALF = 0.62;                                                              // boss half-width (outlaw metres; bosses are ~1.5-1.7x an outlaw)
function clearPath(ctx, a, b) {
  const u = ctx.unit;
  if (Math.abs(a.y - b.y) > 0.6 * u) return false;                                   // porch -> street etc.: not a walk
  const flat = b.clone().sub(a); flat.y = 0; const d = flat.length(); if (d < 0.05 * u) return true;
  const side = new THREE.Vector3(-flat.z, 0, flat.x).normalize();
  for (const off of [-BODY_HALF, 0, BODY_HALF]) for (const h of [0.35, 1.0, 1.7]) {   // left shoulder, centre, right shoulder
    const o = a.clone().addScaledVector(side, off * u).addScaledVector(UP, h * u);
    const e = b.clone().addScaledVector(side, off * u).addScaledVector(UP, h * u), dir = e.sub(o), len = dir.length();
    if (hitWorld(ctx, o, dir.normalize(), len + BODY_HALF * u)) return false;       // a building is in the way (plus a margin past the end)
  }
  for (let i = 1; i < 6; i++) {                                                    // floor under the whole route (no gaps / drops)
    const q = a.clone().lerp(b, i / 6).addScaledVector(UP, 0.8 * u);
    const f = hitWorld(ctx, q, DOWN, 1.6 * u);
    if (f && f.point.y > q.y - 0.8 * u + 0.6 * u) return false;                    // something knee-high (crate, step)
    if (!f && Math.abs(q.y - 0.8 * u - Math.min(a.y, b.y)) > 0.3 * u) return false; // no mesh hit: only fine on the open street level
  }
  return true;
}
/** Does a boss fit here? Solid floor under his whole footprint (no feet hanging off a rail, awning or crate edge),
 *  no wall inside his body, and head-room. Outlaw spots are picked for a slim outlaw; a boss is bigger. */
function standsWell(ctx, p, half = BODY_HALF) {
  if (ctx.inRoom && !ctx.inRoom(p)) return false;                                    // saloon: not outside behind the swing doors
  const u = ctx.unit;
  for (let k = 0; k < 8; k++) {
    const a = k / 8 * Math.PI * 2, dir = new THREE.Vector3(Math.sin(a), 0, Math.cos(a));
    const f = hitWorld(ctx, p.clone().addScaledVector(dir, half * u).addScaledVector(UP, 0.6 * u), DOWN, 1.0 * u);
    if (!f || Math.abs(f.point.y - p.y) > 0.12 * u) return false;                    // floor under this edge of his footprint
    for (const h of [0.5, 1.2, 1.8]) if (hitWorld(ctx, p.clone().addScaledVector(UP, h * u), dir, half * u)) return false;   // wall inside his body
  }
  return !hitWorld(ctx, p.clone().addScaledVector(UP, 0.05 * u), UP, 3.2 * u);       // head-room for the hat
}
/** Is a boss standing at `p` properly on the player's screen? Returns a test for this street and screen shape (a phone
 *  held upright sees a much narrower slice of the street): his whole width inside the picture, chest and head too. */
function frameTest(ctx, stage, scale = 1.6) {
  const u = ctx.unit, E = PLAYER.exposedOffset, cam = new THREE.PerspectiveCamera(ctx.camera.fov, ctx.camera.aspect, 0.05, 200);
  const fwd = stage.look.clone().sub(stage.pos).setY(0).normalize();
  cam.position.copy(stage.pos).addScaledVector(fwd, E.forward * u).addScaledVector(UP, E.up * u);
  cam.lookAt(stage.look); cam.updateMatrixWorld();
  const side = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion), v = new THREE.Vector3();
  const at = (p, h, off) => v.copy(p).addScaledVector(UP, h * scale * u).addScaledVector(side, off * scale * u).project(cam);
  const test = p => {
    let q = at(p, 1.2, 0); if (q.z > 1 || Math.abs(q.x) > 0.75 || q.y < -0.8) return false;
    if (at(p, 1.75, 0).y > 0.95) return false;
    return [-0.42, 0.42].every(off => Math.abs(at(p, 1.2, off).x) < 0.94);
  };
  const clear = hudClear(cam, u);
  test.clear = p => test(p) && clear(p, { half: 0.42 * scale, lo: 0.3 * scale, hi: 1.85 * scale, bossBar: true });   // and not behind the on-screen display
  test.aspect = ctx.camera.aspect;
  test.halfAngle = Math.atan(Math.tan(cam.fov * Math.PI / 360) * cam.aspect);         // half the width of the view, in radians
  return test;
}
/** Boss nodes: only on the street, in plain view in front of the buildings (never on a roof, platform, porch top or
 *  behind a fence). Street-level outlaw spots that a boss fits on and the player can see head-to-toe, topped up with
 *  open-street spots found by scanning the view. */
function groundNodes(ctx, stage, scale) {
  const best = findNodes(ctx, stage, scale, true);                                  // clear of the on-screen display
  if (best.length >= 2) return best;
  const more = findNodes(ctx, stage, scale, false);                                 // cramped street: also allow the rest of the picture
  return best.concat(more.filter(n => !best.some(o => o.p.distanceTo(n.p) < 1.2 * ctx.unit)));
}
function findNodes(ctx, stage, scale, strict) {
  const frame = frameTest(ctx, stage, scale), framed = strict ? frame.clear : frame;
  const u = ctx.unit, eye = stage.pos, street = eye.y - 1.6 * u;                    // the camera stands 1.6 m above the street
  const inView = p => [0.25, 1.0, 1.75].every(h => {                                 // legs, chest and head visible, nothing in between
    const t = p.clone().addScaledVector(UP, h * u), to = t.clone().sub(eye), d = to.length();
    return !hitWorld(ctx, eye, to.normalize(), d - 0.3 * u);
  });
  const good = p => { const d = p.distanceTo(eye) / u;
    return Math.abs(p.y - street) < 0.3 * u && d > (ctx.indoors ? 5 : 6) && d < 20 && framed(p) && standsWell(ctx, p) && inView(p); };
  const out = stage.spots.filter(s => good(s.p)).map(s => ({ p: s.p.clone(), spot: s, high: false }));
  const overTable = p => [1.4, 1.9, 2.4].every(h => { const t = p.clone().addScaledVector(UP, h * u), to = t.clone().sub(eye), d = to.length(); return !hitWorld(ctx, eye, to.normalize(), d - 0.3 * u); });   // his legs may be behind a table
  for (const p of stage.bossNodes || []) if (framed(p) && standsWell(ctx, p, 0.5) && overTable(p) && !out.some(o => o.p.distanceTo(p) < 1.5 * u)) out.push({ p: p.clone(), spot: null, high: false });   // hand-picked open floor (saloon)
  // top up with open-street spots in front of the camera
  const cam = new THREE.PerspectiveCamera(); cam.copy(ctx.camera); cam.position.copy(eye); cam.lookAt(stage.look); cam.updateMatrixWorld();
  const nm = new THREE.Matrix3();
  for (let y = 0.1; y >= -0.65 && out.length < 8; y -= 0.06) for (let x = -0.75; x <= 0.75 && out.length < 8; x += 0.1) {
    nodeRay.setFromCamera(new THREE.Vector2(x, y), cam); nodeRay.far = 22 * u;
    const h = nodeRay.intersectObjects(ctx.cityMeshes, false)[0];
    if (!h || !h.face) continue;
    if (h.face.normal.clone().applyMatrix3(nm.getNormalMatrix(h.object.matrixWorld)).normalize().y < 0.9) continue;
    if (out.some(o => o.p.distanceTo(h.point) < 2.2 * u) || !good(h.point)) continue;
    out.push({ p: h.point.clone(), spot: null, high: false });
  }
  if (out.length >= 2) return out;
  // A cramped street: relax the rules step by step, but NEVER leave the road (no roofs, awnings, porches, platforms).
  //  1) slimmer footprint, only chest + head need to be in view, a wider distance band
  const seeChest = p => [1.0, 1.6].every(h => { const t = p.clone().addScaledVector(UP, h * u), to = t.clone().sub(eye), d = to.length(); return !hitWorld(ctx, eye, to.normalize(), d - 0.3 * u); });
  const relaxed = p => { const d = p.distanceTo(eye) / u; return Math.abs(p.y - street) < 0.3 * u && d > 4 && d < 24 && framed(p) && standsWell(ctx, p, 0.3) && seeChest(p); };
  for (const s of stage.spots) if (out.length < 6 && !out.some(o => o.p.distanceTo(s.p) < 2 * u) && relaxed(s.p)) out.push({ p: s.p.clone(), spot: s, high: false });
  //  2) points on the road straight ahead of the camera, snapped onto the street surface
  if (out.length < 2) {
    const fwd = stage.look.clone().sub(eye).setY(0).normalize(), side = new THREE.Vector3(-fwd.z, 0, fwd.x);
    for (const dist of [9, 12, 7, 15, 10.5, 13.5]) for (const lat of [0, -2.5, 2.5, -4, 4]) {
      if (out.length >= 4) break;
      const q = eye.clone().addScaledVector(fwd, dist * u).addScaledVector(side, lat * u); q.y = street;
      const fy = floorAt(ctx, q, street); if (fy === null || Math.abs(fy - street) > 0.3 * u) continue;
      q.y = fy;
      if (out.some(o => o.p.distanceTo(q) < 2 * u) || !standsWell(ctx, q, 0.25)) continue;
      out.push({ p: q, spot: null, high: false });
    }
  }
  // Every spot must be in plain view from where the player pops out (the fallbacks above don't all check this):
  // a boss behind a building can't be shot, so drop those and search the whole view fan for open street instead.
  const fwd0 = stage.look.clone().sub(eye).setY(0).normalize();
  const pop = eye.clone().addScaledVector(fwd0, PLAYER.exposedOffset.forward * u).addScaledVector(UP, PLAYER.exposedOffset.up * u);
  const seen = p => [0.75, 1.8, 2.7].filter(h => {                                  // legs / chest / head of a big boss
    const t = p.clone().addScaledVector(UP, h * u), to = t.clone().sub(pop), d = to.length();
    return !hitWorld(ctx, pop, to.normalize(), d - 0.3 * u);
  }).length >= 2;
  for (let i = out.length - 1; i >= 0; i--) if (!framed(out[i].p) || !seen(out[i].p)) out.splice(i, 1);
  for (const apart of [2, 1.2]) {                                                    // second pass: spots may be closer together
    if (out.length >= 2) break;
    for (const dist of [8, 6, 10, 5, 12, 7, 9, 14, 4, 16, 18, 3.5]) for (const k of [0, 0.15, -0.15, 0.3, -0.3, 0.45, -0.45, 0.6, -0.6, 0.75, -0.75]) {   // across the screen, never past its edges
      if (out.length >= 4) break;
      const dir = fwd0.clone().applyAxisAngle(UP, k * frame.halfAngle);
      const q = eye.clone().addScaledVector(dir, dist * u); q.y = street;
      const fy = floorAt(ctx, q, street); if (fy === null || Math.abs(fy - street) > 0.3 * u) continue;
      q.y = fy;
      if (!framed(q) || out.some(o => o.p.distanceTo(q) < apart * u) || !standsWell(ctx, q, 0.25) || !seen(q)) continue;
      out.push({ p: q, spot: null, high: false });
    }
  }
  //  3) last resort: the street right in front of the player (always exists: the camera stands on it)
  if (!out.length && !strict) {
    const fwd = stage.look.clone().sub(eye).setY(0).normalize();
    const wall = hitWorld(ctx, eye, fwd, 10 * u), room = wall ? wall.distance / u - 1.2 : 8;   // stay on this side of any wall ahead
    for (const dist of [Math.max(2, Math.min(6, room)), Math.max(2.5, Math.min(8, room - 0.5))]) {   // on the real ground under that point (it can dip at the edge of town)
      const q = eye.clone().addScaledVector(fwd, dist * u), h = ctx.castDown(q.x, q.z);
      q.y = h ? h.point.y : street; out.push({ p: q, spot: null, high: false });
    }
  }
  return out;
}
export { groundNodes as bossGroundNodes };   // exposed for checks / debugging
/** Floor height under x/z near `y` (snaps a walking boss onto steps and dips in the street); null if none close. */
function floorAt(ctx, p, y) {
  if (ctx.inRoom && !ctx.inRoom(p)) return null;
  const u = ctx.unit, f = hitWorld(ctx, new THREE.Vector3(p.x, y + 0.7 * u, p.z), DOWN, 1.4 * u);
  return f && Math.abs(f.point.y - y) < 0.5 * u ? f.point.y : null;
}
/** Rooftops, balconies, the belltower: flat surfaces well above the street that the player can see. */
function highNodes(ctx, stage) {
  const u = ctx.unit, cam = new THREE.PerspectiveCamera(); cam.copy(ctx.camera);
  cam.position.copy(stage.pos); cam.lookAt(stage.look); cam.updateMatrixWorld();
  const street = stage.pos.y - 1.6 * u, out = [], nm = new THREE.Matrix3();
  for (let y = 0.85; y >= -0.1; y -= 0.05) for (let x = -0.9; x <= 0.9; x += 0.075) {
    nodeRay.setFromCamera(new THREE.Vector2(x, y), cam); nodeRay.far = 34 * u;
    const h = nodeRay.intersectObjects(ctx.cityMeshes, false)[0];
    if (!h || !h.face || h.distance < 6 * u) continue;
    const n = h.face.normal.clone().applyMatrix3(nm.getNormalMatrix(h.object.matrixWorld)).normalize();
    if (n.y < 0.72 || h.point.y - street < 2.4 * u) continue;
    if (out.some(o => o.p.distanceTo(h.point) < 3 * u)) continue;
    if (hitWorld(ctx, h.point.clone().addScaledVector(UP, 0.05 * u), UP, 1.9 * u)) continue;               // head-room
    const chest = h.point.clone().addScaledVector(UP, 1.3 * u), to = chest.clone().sub(stage.pos), d = to.length();
    if (hitWorld(ctx, stage.pos, to.normalize(), d - 0.3 * u)) continue;                                   // visible from the firing line
    // standing room: floor under his whole footprint and no wall inside his body
    if (!standsWell(ctx, h.point, 0.34)) continue;
    out.push({ p: h.point.clone(), spot: null, high: true });
    if (out.length >= 8) break;
  }
  return out.sort((a, b) => b.p.y - a.p.y);
}

// ---------------------------------------------------------------------
//  BossController: shared body, hit zones, actions and shooting
// ---------------------------------------------------------------------
export class BossController {
  constructor(ctx, mgr, id, stage, { beaten = 0, difficulty = 0 } = {}) {
    this.ctx = ctx; this.mgr = mgr; this.id = id; this.data = BOSS_DATA[id]; this.stage = stage; this.difficulty = difficulty;
    this.maxHp = this.hp = Math.round(this.data.hp * (1 + BOSS.hpGrowth * beaten));
    this.points = this.data.points;
    this.hpFloor = 0;                                           // health can't drop below this (Jack: the end of the current stage)
    const gltf = modelResults.get(this.data.model);
    const rig = this.rig = gltf ? glbRig(ctx, this.data, gltf) : standInRig(ctx, id, this.data);
    this.c = { root: rig.root, body: rig.body, hitbox: rig.hitbox, mats: rig.mats };
    this.shieldHp = 0;                                          // combat.js shield sparks are for outlaw shields only
    this.baseEmissive = new THREE.Color(0x000000);
    // Crisis_Telegraph visuals: the red lock-on reticle + a hot red glint (eyes / buckle / scope)
    this.crisis = sprite(crisisTex, 0xff2a1a, 0); this.crisis.position.set(0, 1.35, 0); this.crisis.visible = false; rig.root.add(this.crisis);
    this.glint = sprite(glowTex, 0xff2010, 0); this.glint.scale.setScalar(0.5);
    (rig.props.glint || rig.root).add(this.glint);
    ctx.scene.add(rig.root);
    this.nodes = this.pickNodes();
    this.recoil = 0; this.flash = 0; this.t = 0; this.walk = 0; this.mode = 'idle'; this.cycle = 0;
    this.act = null; this.telegraphing = false; this.invulnerable = false; this.dead = false; this.deathT = 0;
    this.enter();
  }

  // ---- public surface used by EnemyManager / combat / HUD ----
  get alive() { return !this.dead; }
  get threatening() { return this.telegraphing; }
  get isBoss() { return true; }
  get frac() { return Math.max(0, this.hp) / this.maxHp; }
  chest() { return this.c.root.localToWorld(new THREE.Vector3(0, 1.25, 0)); }
  muzzle(which) { return this.rig.muzzle(which); }

  // ---- placement ----
  pickNodes() { return groundNodes(this.ctx, this.stage, this.data.scale); }
  /** Is a spot inside the picture on this screen? If the window was resized or the phone turned, the spots are picked again. */
  onScreen(p = this.c.root.position) {
    if (this.framed?.aspect !== this.ctx.camera.aspect) {
      const first = !this.framed; this.framed = frameTest(this.ctx, this.stage, this.data.scale);
      if (!first) this.nodes = this.pickNodes();
    }
    return this.framed(p);
  }
  setNode(n) { this.node = n; this.spotObj = n.spot || n; }
  farNode(minDist = 3) {
    const u = this.ctx.unit, here = this.c.root.position;
    const cands = this.nodes.filter(n => n !== this.node && n.p.distanceTo(here) > minDist * u);
    const walkable = cands.filter(n => clearPath(this.ctx, here, n.p));
    if (walkable.length) return pickOne(walkable);
    if (this.ctx.indoors) {                                  // small room: a shorter walk beats ducking through the floorboards
      const near = this.nodes.filter(n => n !== this.node && n.p.distanceTo(here) > 1.2 * u && clearPath(this.ctx, here, n.p));
      if (near.length) return pickOne(near);
    }
    if (cands.length) return pickOne(cands);                 // goTo() hops there behind cover instead of walking
    const others = this.nodes.filter(n => n !== this.node);
    return others.length ? pickOne(others) : (this.node || this.nodes[0]);
  }
  enter() {
    const n = pickOne(this.nodes); this.setNode(n);
    const o = this.c.root; o.position.copy(n.p);
    const side = n.spot?.entries.find(e => e.type === 'side');
    if (side && clearPath(this.ctx, side.from, n.p)) { o.position.copy(side.from); this.queue = [this.moveTo(n, 1.1)]; }
    else {
      // walk in along the street from one side (rather than rising out of the road)
      const u = this.ctx.unit, toCam = this.ctx.camera.position.clone().sub(n.p).setY(0).normalize(), perp = new THREE.Vector3(-toCam.z, 0, toCam.x);
      let start = null;
      for (const d of this.ctx.indoors ? [5, -5, 3.5, -3.5, 2.2, -2.2] : [5, -5, 3.5, -3.5]) {
        const q = n.p.clone().addScaledVector(perp, d * u), fy = floorAt(this.ctx, q, n.p.y);
        if (fy === null) continue; q.y = fy;
        if (clearPath(this.ctx, q, n.p) && this.seenFrom(this.popEye(), q)) { start = q; break; }   // walks in where you can see him (never from behind a building)
      }
      if (start) { o.position.copy(start); this.queue = [this.moveTo(n, 1.3)]; }
      else this.queue = [this.rise(n)];
    }
    this.queue.push(this.taunt());
  }
  /** Where the player's eye is when popped out of cover (the crate itself must not count as a wall). */
  popEye() {
    const u = this.ctx.unit, st = this.stage, E = PLAYER.exposedOffset;
    const fwd = st.look.clone().sub(st.pos).setY(0).normalize();
    return st.pos.clone().addScaledVector(fwd, E.forward * u).addScaledVector(UP, E.up * u);
  }
  /** Can the player see him from `eye`? At least two of legs / chest / head with nothing in between. */
  seenFrom(eye, at = this.c.root.position) {
    const u = this.ctx.unit, s = this.data.scale || 1;
    let n = 0;
    for (const h of [0.5, 1.2, 1.8]) {
      const t = at.clone().addScaledVector(UP, h * s * u), to = t.clone().sub(eye), d = to.length();
      if (!hitWorld(this.ctx, eye, to.normalize(), d - 0.3 * u)) n++;
    }
    return n >= 2;
  }
  /** A spot (other than this one) the player can see him at right now; the nearest one wins. */
  visibleNode() {
    const eye = this.popEye(), here = this.c.root.position;
    const ok = this.nodes.filter(n => n !== this.node && this.onScreen(n.p) && this.seenFrom(eye, n.p)).sort((a, b) => a.p.distanceTo(here) - b.p.distanceTo(here));
    return ok[0] || this.farNode();
  }
  toCamYaw() { return faceYaw(this.c.root.position, this.ctx.camera.position); }
  pitch() { const ch = this.chest(), cam = this.ctx.camera.position; return Math.atan2(cam.y - ch.y, Math.hypot(cam.x - ch.x, cam.z - ch.z)); }

  // ---- animation: one call per frame from the current action ----
  animate(mode, extra = {}) {
    this.mode = mode;
    const aim = { idle: 0.45, aim: 1, fire: 1, move: 0.15, stagger: 0.3, telegraph: 1, barrage: 1 }[mode] ?? 0.5;
    this.rig.animate({ mode, aim, pitch: this.pitch(), recoil: this.recoil, walk: this.walk, walkAmt: mode === 'move' ? 1 : 0, t: this.t, ...extra });
    if (mode === 'stagger' && this.rig.kind === 'standin') this.rig.cow.torso.rotation.x -= 0.4 * (1 - (extra.k ?? 1));
  }
  setEmissive(r, g, b) { for (const m of this.c.mats) m.emissive?.setRGB(r, g, b); }

  // ---- action helpers (each returns { name, start?, tick(dt, a), end? }) ----
  wait(dur, mode = 'idle') { return { name: 'wait', tick: (dt, a) => { this.animate(mode); if (a.t >= dur) a.done = true; } }; }
  taunt() { return { name: 'taunt', tick: (dt, a) => { this.animate('idle'); if (a.t >= 0.6) a.done = true; } }; }
  rise(n) {
    const drop = 1.2 * this.ctx.unit;
    return { name: 'rise', tick: (dt, a) => {
      const k = Math.min(1, a.t / 0.6); this.c.root.position.copy(n.p).addScaledVector(UP, -(1 - easeOut(k)) * drop);
      this.animate('idle', { crouch: 1 - easeOut(k) }); if (k >= 1) a.done = true;
    } };
  }
  /** Reposition: walk/dash when the route is clear, otherwise duck out of sight and rise at the new spot. */
  goTo(n, dur) {
    const self = this; let inner = null;
    return { name: 'move',
      start() { inner = clearPath(self.ctx, self.c.root.position, n.p) ? self.moveTo(n, dur) : self.hop(n); inner.t = 0; inner.done = false; inner.start?.(); this.hopping = inner.name === 'hop'; },
      tick(dt, a) { inner.t += dt; inner.tick(dt, inner); if (inner.done) a.done = true; },
      end() { inner?.end?.(); } };
  }
  hop(n) {
    const inside = this.ctx.indoors, drop = inside ? 0 : 1.9 * this.ctx.unit; let from, back = false;       // indoors: gone in a puff of smoke, not down through the floorboards
    const smoke = at => this.ctx.fx.smokeCloud(at, 1.85 * (this.data.scale || 1));
    return { name: 'hop', start: () => { from = this.c.root.position.clone(); back = false; if (inside) smoke(from); },
      tick: (dt, a) => {
        const o = this.c.root;
        if (a.t < 0.35) { const k = easeOut(a.t / 0.35); o.position.copy(from).addScaledVector(UP, -k * drop); this.animate('idle', { crouch: k }); }
        else if (a.t < 0.55) { o.visible = false; o.position.copy(n.p).addScaledVector(UP, -drop); this.invulnerable = true; }
        else { if (inside && !back) { back = true; smoke(n.p); } o.visible = true; this.invulnerable = false; const k = Math.min(1, (a.t - 0.55) / 0.45);
          o.position.copy(n.p).addScaledVector(UP, -(1 - easeOut(k)) * drop); this.animate('idle', { crouch: 1 - easeOut(k) });
          if (k >= 1) { this.setNode(n); a.done = true; } }
      },
      end: () => { this.c.root.visible = true; this.invulnerable = false; } };
  }
  moveTo(n, dur) {
    let from;
    return { name: 'move', start: () => { from = this.c.root.position.clone(); },
      tick: (dt, a) => {
        const k = Math.min(1, a.t / dur), o = this.c.root;
        o.position.lerpVectors(from, n.p, ease(k)); this.walk += dt * (14 / Math.max(0.4, dur));
        const fy = floorAt(this.ctx, o.position, o.position.y); if (fy !== null) o.position.y = fy;   // feet on the ground the whole way
        o.rotation.y = lerpAngle(o.rotation.y, k < 0.85 ? faceYaw(from, n.p) : this.toCamYaw(), 1 - Math.exp(-dt * 14));
        this.animate('move');
        if (k >= 1) { this.setNode(n); a.done = true; }
      } };
  }
  /** n regular shots, `gap` apart; chance = hit chance while the player is popped out. */
  volley(n, gap = 0.45, chance = 0.25) {
    let fired = 0;
    return { name: 'volley', tick: (dt, a) => {
      this.animate('aim');
      if (a.t >= 0.3 + fired * gap && fired < n) { fired++; this.shoot({ chance }); }
      if (a.t >= 0.3 + n * gap) a.done = true;
    } };
  }
  /** Crisis_Telegraph: red reticle + glint for `dur`, then onFire (unless interrupted). */
  telegraph(dur, onFire, { mode = 'telegraph', start, interruptBy = () => true } = {}) {
    return { name: 'telegraph', interruptBy,
      start: () => {
        this.telegraphing = true; this.teleDamage = 0; this.crisis.visible = true; this.crisis.material.opacity = 1;
        audio.play('bossTelegraph'); this.ctx.bus.emit('telegraph', { enemy: this });
        start?.();
      },
      tick: (dt, a) => {
        const k = a.t / dur, pulse = 0.5 + 0.5 * Math.sin(a.t * 40);
        this.animate(mode);
        // these glow sprites draw through walls: show them only while the player can actually see him
        this.crisis.visible = this.glint.visible = this.isSeen !== false;
        this.crisis.scale.setScalar(lerp(1.8, 0.9, easeOut(Math.min(1, k * 1.6)))); this.crisis.material.rotation = k * 1.5;
        this.glint.material.opacity = 0.6 + 0.4 * pulse; this.glint.scale.setScalar(0.45 + 0.35 * pulse);
        this.setEmissive(0.4 * pulse, 0.02, 0);
        if (a.t >= dur) { this.endTelegraph(); a.done = true; onFire(); }
      },
      end: () => this.endTelegraph() };
  }
  endTelegraph() {
    this.telegraphing = false; this.crisis.visible = false; this.glint.visible = true; this.glint.material.opacity = 0;
    this.setEmissive(this.baseEmissive.r, this.baseEmissive.g, this.baseEmissive.b);
  }
  /** Sustained fire: fn(k) every `rate` seconds for `dur`. */
  burst(dur, rate, fn, mode = 'fire') {
    let next = 0;
    if (mode === 'fire' && this.rig.actions?.barrage) mode = 'barrage';                      // long bursts have their own clip
    return { name: 'burst', tick: (dt, a) => {
      this.animate(mode);
      while (a.t >= next && next < dur) { fn(next / dur); next += rate; }
      if (a.t >= dur) a.done = true;
    } };
  }
  stagger(dur = 0.8, label) {
    return { name: 'stagger', start: () => { if (label) this.ctx.callout?.(label); sfx.thud(); if (this.mode === 'stagger') this.rig.play?.('stagger', 0.1, true); },
      tick: (dt, a) => { const k = Math.min(1, a.t / dur); this.animate('stagger', { k, dur }); this.c.root.rotation.y = this.toCamYaw() + Math.sin(a.t * 30) * 0.08 * (1 - k); if (k >= 1) a.done = true; } };
  }
  /** Do something once, then finish. */
  once(fn, hold = 0.35, mode = 'fire') { let done = false; return { name: 'once', tick: (dt, a) => { this.animate(mode); if (!done) { done = true; fn(); } if (a.t >= hold) a.done = true; } }; }
  /** Replace whatever he's doing (used by interrupts and phase changes). */
  interruptWith(...acts) {
    if (this.act?.end) this.act.end();
    this.act = null; this.queue = acts;
  }

  // ---- combat ----
  /**
   * One boss bullet with a visible tracer (damage when it arrives, so ducking in time still saves you).
   * opts: guaranteed (Crisis Shot), chance (hit chance while exposed), kind (tracer style),
   *       coverDamage (chips the crate), at (fixed target point for sweeps), muzzle (prop name)
   */
  shoot({ guaranteed = false, chance = 0.25, kind, coverDamage = 0, at = null, muzzle, quiet = false } = {}) {
    const { player: p, fx, encounter: enc } = this.ctx;
    if (!this.seenFrom(this.popEye())) return;    // hidden behind a wall: no shots you can't answer
    const from = this.muzzle(muzzle);
    kind ??= guaranteed ? 'crisis' : 'standard';
    if (!quiet || Math.random() < 0.35) fx.muzzleFlash(from, guaranteed ? 0xff8060 : 0xffe08a);
    sfx.enemyShot(guaranteed ? 0.55 : quiet ? 0.22 : 0.4, 0.6); this.recoil = 1;
    if (!quiet) this.rig.shot?.();
    const broken = enc.coverBroken;
    if (p.inCover && !broken) {                               // ducked behind an intact crate
      const pt = at || enc.coverPoint();
      fx.spawnBulletTracer(from, pt, { kind, onArrive: () => { fx.coverImpact(pt); if (coverDamage) enc.damageCover(coverDamage); } });
      return;
    }
    if (guaranteed || Math.random() < chance) {               // lethal line straight at the lens
      fx.spawnBulletTracer(from, fx.playerHitPoint(), { kind, onArrive: () => {
        if (!p.hurt(this, { critical: guaranteed, throughCover: broken })) fx.coverImpact(enc.coverPoint());
      } });
    } else fx.spawnBulletTracer(from, at && !p.inCover ? at : fx.nearMissPoint(), { kind, overshoot: 8 });
  }
  /** Where a hit landed: the zone box that was struck, or by height for splash / the fallback box. */
  zoneAt(info) {
    if (info.object?.userData.zone) return info.object.userData.zone;
    if (info.splash) return 'torso';
    const y = this.c.root.worldToLocal(info.point.clone()).y;
    return y > 1.5 ? 'head' : y > 0.92 ? 'torso' : 'legs';
  }
  /** Subclass hook: armor / visor rules. Return { dmg } or { blocked: true, msg }. */
  resolveHit(zone, dmg, info) { return { dmg: dmg * BOSS.zoneMult[zone] }; }
  /** Subclass hook: which zones spoil the current telegraph. */
  canInterrupt(zone, dmg) { return this.act?.interruptBy?.(zone, dmg) ?? true; }
  onDamaged(zone, dmg, info) {}
  onPhase() {}
  /** Second phase (below BOSS.rage.below health). */
  get rage() { return this.frac < BOSS.rage.below; }
  /** Switch to the second phase once: hot glow, embers, a callout. Returns true the first time. */
  enrage(label) {
    if (this.raged || this.dead) return false;
    this.raged = true; this.baseEmissive.setRGB(...BOSS.rage.glow);
    this.setEmissive(...BOSS.rage.glow);
    if (label) this.ctx.callout?.(label, 1800);
    this.ctx.triggerCameraShake?.(0.3, 0.3); audio.play('bossWarning');
    this.ctx.bus.emit('bossRage', { boss: this });
    return true;
  }

  takeHit(dmg, info) {
    if (this.dead || this.invulnerable || this.entering) return null;
    const zone = this.zoneAt(info);
    const r = this.resolveHit(zone, dmg, info);
    if (r.blocked) {
      sfx.clang(); audio.play('ricochet');
      this.ctx.fx.sparkBurst?.(info.point, null, 0xfff0c0, 12, 4);
      this.ctx.puff(info.point, 0xfff0c0, 0.45, 0.12);
      const now = performance.now();
      if (now - (this.lastRico || 0) > 1400) { this.lastRico = now; this.ctx.callout?.(r.msg || 'RICOCHET!'); }
      this.ctx.bus.emit('enemyHit', { enemy: this, killed: false, shield: true, point: info.point });
      return { killed: false, shield: true };
    }
    // weapon balance vs bosses (e.g. the machine gun does less: config.js WEAPONS[].bossMult)
    const dealt = r.dmg * (info.weapon?.bossMult ?? 1);
    this.hp = Math.max(this.hp - dealt, this.hpFloor);
    this.flash = 0.09; this.setEmissive(1, 0.25, 0.15); this.recoil = 1;
    this.ctx.bus.emit('enemyHit', { enemy: this, killed: false, point: info.point });
    this.ctx.bus.emit('bossHit', { boss: this, zone, dmg: dealt, point: info.point.clone(), weapon: info.weapon });
    if (this.telegraphing) {
      this.teleDamage += dealt;
      if (this.canInterrupt(zone, dealt)) this.onInterrupted(zone);
    }
    if (this.hp <= 0) { this.die(info.point, zone); return { killed: true, headshot: zone === 'head' }; }
    this.onDamaged(zone, dealt, info);
    this.onPhase();
    return { killed: false, headshot: zone === 'head' };
  }
  /** Explosion near him (his own dynamite, a TNT barrel): heavy damage + stagger, ignores armor. */
  blastHit(dmg, label) {
    if (this.dead || this.invulnerable) return;
    this.hp = Math.max(this.hp - dmg, this.hpFloor); this.flash = 0.15; this.setEmissive(1, 0.4, 0.1);
    this.ctx.bus.emit('bossHit', { boss: this, zone: 'torso', dmg, point: this.chest() });
    if (this.hp <= 0) return this.die(this.chest(), 'torso');
    this.interruptWith(this.stagger(1.2, label));
    this.onPhase();
  }
  onInterrupted() { this.ctx.callout?.('INTERRUPTED!'); this.interruptWith(this.stagger(0.9)); }

  die(point, zone) {
    if (this.dead) return;
    this.dead = true; this.hp = 0; this.endTelegraph(); this.interruptWith();
    this.deathYaw = this.c.root.rotation.y; this.deathPos = this.c.root.position.clone();
    this.setEmissive(1, 0.3, 0.1); this.flash = 0.2;
    sfx.boom(); audio.enemyDeathScream(); this.ctx.puff(point, 0xff4020, 1.2, 0.3);
    if (this.rig.kind === 'standin' && this.rig.cow.hat.visible && this.rig.cow.hat.parent !== this.ctx.scene) this.flingHat(zone === 'head' ? 6 : 4);
    this.rig.actions?.death && this.rig.play('death', 0.1);
    this.ctx.triggerCameraShake?.(0.6, 0.4);
    this.ctx.bus.emit('bossDefeated', { boss: this, point: point.clone() });
  }
  flingHat(up = 5) {
    const hat = this.rig.cow?.hat; if (!hat || hat.parent === this.ctx.scene) return;
    this.ctx.scene.attach(hat); const u = this.ctx.unit;
    const away = new THREE.Vector3().subVectors(this.c.root.position, this.ctx.camera.position).setY(0).normalize();
    this.ctx.debris.push({ hat, v: away.multiplyScalar(2 * u).add(new THREE.Vector3(0, up * u, 0)),
      spin: new THREE.Vector3(randFloat(-8, 8), randFloat(-6, 6), randFloat(-8, 8)), floor: this.node.p.y, t: 0 });
  }

  // ---- per frame ----
  /** Boss fights are long: while the player is missing a life, a heart drifts in between him and the boss now and then. */
  updateHealthDrops(dt) {
    const p = this.ctx.player, mgr = this.mgr, u = this.ctx.unit;
    if (p.lives >= p.maxLives || mgr.pickups.some(x => x.isHealth && !x.taken)) { this.healT = 0; return; }
    this.healT = (this.healT || 0) + dt;
    if (this.healT < HEALTH_DROP.bossEvery) return;
    this.healT = 0;
    const from = this.c.root.position, cam = this.ctx.camera.position;
    const at = from.clone().lerp(cam.clone().setY(from.y), 0.45).add(new THREE.Vector3(randFloat(-1, 1) * u, 0, 0));
    mgr.addPickup(new HealthDrop(this.ctx, mgr, at));
    this.ctx.callout?.('HEALTH! SHOOT THE HEART');
  }
  update(dt) {
    this.t += dt;
    this.rig.update?.(dt);
    if (!this.dead) this.updateHealthDrops(dt);
    if (this.flash > 0) { this.flash -= dt; if (this.flash <= 0 && !this.telegraphing && !this.dead) this.setEmissive(this.baseEmissive.r, this.baseEmissive.g, this.baseEmissive.b); }
    this.recoil = Math.max(0, this.recoil - dt * 5);
    if (this.dead) return this.updateDeath(dt);
    const o = this.c.root;
    if (this.raged && o.visible && Math.random() < dt * 5) {   // embers rising off him in the second phase
      const u = this.ctx.unit, at = o.position.clone().add(new THREE.Vector3(randFloat(-0.4, 0.4) * u, randFloat(1.0, 2.2) * u * (this.data.scale || 1), randFloat(-0.4, 0.4) * u));
      this.ctx.puff(at, 0xff6a20, 0.35 + Math.random() * 0.3, 0.5);
    }
    if (!this.act || this.act.done) {
      if (this.act?.end) this.act.end();
      this.act = this.queue?.length ? this.queue.shift() : null;
      if (!this.act) { this.queue = this.plan(); this.act = this.queue.shift(); }
      this.act.t = 0; this.act.done = false; this.act.start?.();
    }
    this.entering = this.act.name === 'rise' || (this.act.name === 'move' && this.cycle === 0);
    // Never fight from out of sight: if a wall / post / building hides him or he is off the screen while he is about to attack,
    // he cancels the attack and moves to a spot the player can see.
    if (ATTACKS.has(this.act.name) && o.visible) {
      if ((this.seenT = (this.seenT ?? 0) - dt) <= 0) { this.seenT = 0.15; this.isSeen = this.seenFrom(this.popEye()) && (this.onScreen() || !this.nodes.some(n => n !== this.node && this.onScreen(n.p))); }
      this.hiddenT = this.isSeen ? 0 : (this.hiddenT || 0) + dt;
      if (this.hiddenT > 0.2) { this.hiddenT = 0; this.isSeen = true; this.interruptWith(this.goTo(this.visibleNode(), 0.9), this.wait(0.35));
        this.act = this.queue.shift(); this.act.t = 0; this.act.done = false; this.act.start?.(); }
    } else this.hiddenT = 0;
    this.act.t += dt; this.act.tick(dt, this.act);
    this.keepOnFloor();
    if (this.act?.name !== 'move') o.rotation.y = lerpAngle(o.rotation.y, this.toCamYaw(), 1 - Math.exp(-dt * 10));
    return true;
  }
  /** Safety net: whenever he is standing or walking, his feet sit on whatever floor is right under him
   *  (never hovering over a dip, a slope or the edge of town). Skipped while he rises in, hops, smoke-bombs or dies. */
  keepOnFloor() {
    const a = this.act, o = this.c.root, u = this.ctx.unit;
    if (this.dead || !o.visible || !a || a.name === 'rise' || a.name === 'hop' || a.name === 'relocate' || (a.name === 'move' && a.hopping)) return;
    const f = hitWorld(this.ctx, o.position.clone().addScaledVector(UP, 1.2 * u), DOWN, 4 * u);
    if (!f) return;
    const gap = o.position.y - f.point.y;
    if (gap > 0.02 * u || (gap < 0 && gap > -0.2 * u)) o.position.y = f.point.y;   // drop onto the floor; lift out of a small dip
  }
  /** Next batch of actions (subclasses). */
  plan() { this.cycle++; return [this.wait(1), this.volley(2)]; }
  updateDeath(dt) {
    this.deathT += dt; const t = this.deathT, o = this.c.root, u = this.ctx.unit;
    if (!this.rig.actions?.death) {                      // procedural backward topple
      const k = easeOut(clamp(t / 0.8, 0, 1));
      o.rotation.x = -k * Math.PI / 2 * 0.96;
      o.position.copy(this.deathPos).addScaledVector(new THREE.Vector3(Math.sin(this.deathYaw), 0, Math.cos(this.deathYaw)), -k * 0.7 * u);
      if (this.rig.kind === 'standin') {
        this.ctx.pose(this.rig.cow, { aim: 0, recoil: Math.max(0, 1 - t / 0.2), t: 0 });
        this.rig.cow.arms.forEach(a => { a.sh.rotation.x = -2.6 * k; a.sh.rotation.z = a.side * 0.7 * k; });
      }
    }
    if (t > 2.4) o.position.y -= (t - 2.4) * 0.5 * u;
    return t <= 3.6;
  }
  dispose() { this.ctx.scene.remove(this.c.root); }
}

// ---------------------------------------------------------------------
//  Boss 1: "Black-Hat" Vance — agile quick-draw rival
// ---------------------------------------------------------------------
class VanceBoss extends BossController {
  get phase2() { return this.frac < this.data.gatling.below; }
  plan() {
    const D = this.data; this.cycle++;
    const acts = [this.goTo(this.farNode(3), D.dash), this.wait(rnd(D.rest), 'aim')];
    if (this.phase2) {                                       // gatling suppression, then a long reload pause (your window)
      const G = D.gatling;
      acts.push(this.burst(G.burst, G.rate, k => this.shoot({ kind: 'gatling', chance: G.hitChance, coverDamage: G.coverDamage, muzzle: 'gatling', quiet: true,
        at: this.ctx.encounter.coverPointAt(1 - k) }), 'fire'));
      acts.push(this.once(() => { this.ctx.callout?.('HE\'S RELOADING!'); audio.play('steam'); }, G.reload, 'idle'));
      if (this.cycle % 3 === 0) acts.push(this.quickDraw());
      return acts;
    }
    if (this.cycle % 2 === 0) acts.push(this.quickDraw());
    else if (Math.random() < D.dynamite.chance) acts.push(this.once(() => this.throwDynamite(), 0.5, 'aim'));
    else acts.push(this.volley(rndInt(D.volley), 0.38, D.hitChance));
    return acts;
  }
  /** High-Noon Quick-Draw: freeze, red glint on the buckle + spur clink / hawk screech, then a lethal shot. */
  quickDraw() {
    return this.telegraph(BOSS.telegraph, () => this.shoot({ guaranteed: true }),
      { interruptBy: zone => zone === 'gunHand' || zone === 'head' });
  }
  onInterrupted(zone) {
    if (zone === 'head' && !this.hatOff) {                  // shot the hat clean off: bonus
      this.hatOff = true; this.flingHat(6);
      this.ctx.score.add(this.data.hatBonus, this.chest().addScaledVector(UP, 0.8 * this.ctx.unit), 'HAT TRICK!');
    }
    this.ctx.callout?.(zone === 'head' ? 'HAT TRICK! QUICK-DRAW BROKEN!' : 'DISARMED! QUICK-DRAW BROKEN!');
    this.interruptWith(this.stagger(1.0));
  }
  throwDynamite() {
    const D = this.data.dynamite, from = this.chest().addScaledVector(UP, 0.4 * this.ctx.unit);
    this.mgr.addProjectile(new BossDynamite(this.ctx, this.mgr, from, { projectileTime: D.time, projectileBonus: D.bonus }, this));
    sfx.fuse();
  }
  onPhase() {
    if (!this.phase2Started && this.phase2) {
      this.phase2Started = true; this.enrage(null);
      if (this.rig.props.gatlingGroup) this.rig.props.gatlingGroup.visible = true;
      this.interruptWith(this.stagger(0.6, 'VANCE PULLS A GATLING!'));
    }
  }
}

// ---------------------------------------------------------------------
//  Boss 2: Sheriff "Iron-Jaw" Kane — armored marshal
// ---------------------------------------------------------------------
class KaneBoss extends BossController {
  constructor(...a) { super(...a); this.armorHits = this.data.armor.hits; }
  get armorBroken() { return this.armorHits <= 0; }
  resolveHit(zone, dmg, info) {
    if (zone === 'torso' && !this.armorBroken) {
      if (info.weapon?.breaksShield || info.splash) {
        if (--this.armorHits <= 0) this.breakArmor();
        return { dmg: dmg * 0.5 };
      }
      return this.data.armor.pistolDamage ? { dmg: this.data.armor.pistolDamage } : { blocked: true, msg: 'IRON PLATE! AIM FOR HEAD OR LEGS' };
    }
    return super.resolveHit(zone, dmg, info);
  }
  breakArmor() {
    const pl = this.rig.props.plate;
    if (pl) {
      this.ctx.scene.attach(pl); const u = this.ctx.unit;
      const away = new THREE.Vector3().subVectors(this.c.root.position, this.ctx.camera.position).setY(0).normalize();
      this.ctx.debris.push({ hat: pl, v: away.multiplyScalar(-1.5 * u).add(new THREE.Vector3(0, 3 * u, 0)), spin: new THREE.Vector3(randFloat(-6, 6), randFloat(-3, 3), randFloat(-6, 6)), floor: this.node.p.y, t: 0 });
    }
    sfx.clang(); this.ctx.callout?.('ARMOR SHATTERED!');
    this.interruptWith(this.stagger(0.9));
  }
  plan() {
    const D = this.data; this.cycle++;
    const acts = [];
    const rage = this.raged;
    if (this.cycle > 1 && (rage || Math.random() < 0.5)) acts.push(this.goTo(this.farNode(2), D.walk * (rage ? 0.75 : 1)));
    acts.push(this.wait(rnd(D.rest) * (rage ? 0.6 : 1), 'aim'));
    if (rage && this.cycle % 2 === 1) {                     // phase 2: double sweep (left->right, right->left), short cooling
      const S = D.spray;
      for (const dir of [0, 1]) acts.push(this.burst(S.dur * 0.8, S.rate, k => this.shoot({ kind: 'gatling', chance: S.hitChance, coverDamage: S.coverDamage, muzzle: 'gatling', quiet: true,
        at: this.ctx.encounter.coverPointAt(dir ? 1 - k : k) }), 'fire'));
      acts.push(this.once(() => { audio.play('steam'); this.steam = 1.0; }, S.cool * 0.55, 'idle'));
      return acts;
    }
    if (this.cycle % (rage ? 2 : 3) === 0) {                              // Deadeye lever-rifle: burst him during the glint
      acts.push(this.telegraph(BOSS.telegraph, () => this.shoot({ guaranteed: true }),
        { interruptBy: () => this.teleDamage >= D.rifle.interrupt }));
    } else {                                                 // Gatling suppression: 2 s sweep, then 1.5 s barrel-cooling pause
      const S = D.spray;
      acts.push(this.burst(S.dur, S.rate, k => this.shoot({ kind: 'gatling', chance: S.hitChance, coverDamage: S.coverDamage, muzzle: 'gatling', quiet: true,
        at: this.ctx.encounter.coverPointAt(k) }), 'fire'));
      acts.push(this.once(() => { audio.play('steam'); this.steam = 1.5; }, S.cool, 'idle'));
    }
    return acts;
  }
  onPhase() { if (this.rage && this.enrage('KANE IS FURIOUS! DOUBLE SWEEP!')) this.interruptWith(this.stagger(0.7)); }
  update(dt) {
    if (this.steam > 0 && !this.dead) { this.steam -= dt; if (Math.random() < 0.3) this.ctx.puff(this.muzzle('gatling'), 0xd8d4cc, 0.5, 0.5); }
    return super.update(dt);
  }
}

// ---------------------------------------------------------------------
//  Boss 3: "El Cañón" — cannon & armor juggernaut
// ---------------------------------------------------------------------
class CanonBoss extends BossController {
  constructor(...a) { super(...a); this.armorHits = this.data.armor.hits; this.visorOpen = 0; }
  get armorBroken() { return this.armorHits <= 0; }
  resolveHit(zone, dmg, info) {
    // the head can always be shot; with the visor up (before a cannon shot) it takes double damage
    if (zone === 'head') return { dmg: dmg * BOSS.zoneMult.head * (this.visorOpen >= 0.6 ? 2 : 1) };
    if (zone === 'torso' && !this.armorBroken) {
      if (info.weapon?.breaksShield || info.splash) {
        if (--this.armorHits <= 0) this.breakArmor(); else { sfx.clang(); this.ctx.callout?.('PLATE CRACKING!'); }
        return { dmg: dmg * 0.4 };
      }
      return { blocked: true, msg: 'BOILER PLATE! LEGS, VISOR, OR HEAVY GUNS' };
    }
    return super.resolveHit(zone, dmg, info);
  }
  breakArmor() { KaneBoss.prototype.breakArmor.call(this); }
  onPhase() { if (this.rage && this.enrage('EL CAÑÓN: DOUBLE BARREL!')) this.interruptWith(this.stagger(0.7)); }
  plan() {
    const D = this.data; this.cycle++;
    const rage = this.raged;
    const acts = [this.wait(rnd(D.rest) * (rage ? 0.65 : 1), 'idle')];
    if (this.cycle > 1 && this.cycle % 3 === 0) acts.push(this.goTo(this.farNode(2), 1.8));
    if (Math.random() < (rage ? 0.6 : D.tnt.chance)) { acts.push(this.once(() => this.rollTNT(), 0.7, 'aim')); acts.push(this.wait(0.6, 'idle')); }
    // visor swings up (head exposed) -> red glint on the cannon -> cannonball
    acts.push({ name: 'visor', tick: (dt, a) => { this.visorOpen = Math.min(1, a.t / 0.25); this.animate('aim'); if (a.t >= D.visor - BOSS.telegraph) a.done = true; } });
    acts.push(this.telegraph(BOSS.telegraph, () => this.fireCannon(), { interruptBy: zone => zone === 'head', mode: 'aim' }));
    acts.push(this.once(() => {}, 0.45, 'fire'));
    if (rage) acts.push(this.once(() => { this.ctx.callout?.('SECOND SHOT!'); this.fireCannon(); }, 0.55, 'fire'));   // phase 2: double barrel (visor still up: shoot his face!)
    acts.push({ name: 'visorClose', tick: (dt, a) => { this.visorOpen = Math.max(0, 1 - a.t / 0.2); this.animate('idle'); if (a.t >= 0.2) a.done = true; } });
    return acts;
  }
  onInterrupted(zone) {
    this.ctx.callout?.('RIGHT IN THE VISOR!');
    this.interruptWith(this.stagger(1.1), { name: 'visorClose', tick: (dt, a) => { this.visorOpen = Math.max(0, 1 - a.t / 0.2); this.animate('idle'); if (a.t >= 0.2) a.done = true; } });
  }
  fireCannon() {
    const D = this.data.cannonball, u = this.ctx.unit, from = this.muzzle('cannon');
    const to = this.ctx.fx.playerHitPoint().addScaledVector(UP, -0.2 * u);
    this.mgr.addProjectile(new Ordnance(this.ctx, this.mgr, 'cannonball', from, to, { time: D.time, arc: 1.6, bonus: D.bonus, boss: this, hitR: 0.55 }));
    sfx.boom(); this.recoil = 1; this.rig.shot?.(); this.ctx.puff(from, 0xffc070, 1.4, 0.15); this.ctx.puff(from, 0x6a625a, 1.8, 0.8);
    this.ctx.triggerCameraShake?.(0.25, 0.2);
  }
  rollTNT() {
    const u = this.ctx.unit, enc = this.ctx.encounter, from = this.c.root.position.clone();
    const coverAt = enc.cover ? enc.cover.position.clone() : this.ctx.camera.position.clone().setY(this.node.p.y);
    const to = coverAt.clone().addScaledVector(from.clone().sub(coverAt).setY(0).normalize(), 1.1 * u);
    to.y = coverAt.y; from.y = this.node.p.y;
    const lift = 0.28 * u; from.y += lift; to.y += lift;
    const time = from.distanceTo(to) / (this.data.tnt.speed * u);
    this.mgr.addProjectile(new Ordnance(this.ctx, this.mgr, 'tnt', from, to, { time, bonus: this.data.tnt.bonus, boss: this, hitR: 0.6 }));
    sfx.fuse(); this.ctx.callout?.('ROLLING TNT! SHOOT IT!');
  }
  update(dt) {
    if (this.rig.props.visor) this.rig.props.visor.rotation.x = -this.visorOpen * 1.4;
    return super.update(dt);
  }
}

// ---------------------------------------------------------------------
//  Boss 4: "Rattlesnake" Jack — the sniper duel
//
//    Four stages, a quarter of his health each. He stays in view and can always be shot;
//    he only smoke-bombs away when a stage ends (three times in the whole fight).
//      1 DUEL         laser sight, then a lethal shot. A head hit while the laser is on breaks the
//                     scope: he is stunned and takes extra damage
//      2 KNIVES       a fan of knives, then the laser shot
//      3 THREE JACKS  two decoys join him; only the real one has a shining scope. Hit him = decoys
//                     gone and he is stunned; hit a decoy = it bursts and throws a knife
//      4 LAST STAND   no more tricks, just faster
//    Each stage's floor holds his health (hpFloor), so one big hit can't skip a stage.
// ---------------------------------------------------------------------
class JackBoss extends BossController {
  // Jack fights from the street (in plain view in front of the buildings); the far end suits a sniper,
  // so the furthest spots come first.
  pickNodes() {
    return groundNodes(this.ctx, this.stage, this.data.scale).sort((a, b) => b.p.distanceTo(this.stage.pos) - a.p.distanceTo(this.stage.pos));
  }
  enter() {
    this.phase = 1; this.hpFloor = this.maxHp * 0.75; this.decoys = []; this.hunting = false; this.stunned = false;
    // laser sight (world space) and the shining scope
    this.laser = new THREE.Mesh(laserGeo, new THREE.MeshBasicMaterial({ color: 0xff2414, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    this.laser.raycast = () => {}; this.laser.visible = false; this.ctx.scene.add(this.laser);
    this.shine = sprite(starTex, 0xffffff, 0); this.shine.visible = false; this.c.root.add(this.shine);
    const n = this.nodes[0]; this.setNode(n); this.c.root.position.copy(n.p);
    this.smokeBomb(); this.queue = [this.taunt()];
  }

  // ---- what he does ----
  get pace() { return this.data.stages[this.phase - 1]; }        // { telegraph, rest } of the current stage
  plan() {
    const D = this.data, S = this.pace; this.cycle++;
    if (this.hunting) return [this.scopeGlint(D.decoys.search), this.snipe(S.telegraph), this.wait(0.6, 'aim')];
    const acts = [this.wait(rnd(S.rest), 'aim')];
    if (this.phase === 2 || (this.phase === 3 && this.cycle % 2) || (this.phase === 4 && Math.random() < D.knives.chance))
      acts.push(this.once(() => this.throwKnives(), 0.5, 'aim'), this.wait(0.7, 'aim'));
    acts.push(this.snipe(S.telegraph), this.wait(0.5, 'aim'));
    if (this.phase !== 3 && this.cycle % 2 === 0) acts.push(...this.stepAside());
    return acts;
  }
  /** Walk to another spot in full view (never a hop out of sight). */
  stepAside() {
    const eye = this.popEye(), here = this.c.root.position;
    const ok = this.nodes.filter(n => n !== this.node && this.seenFrom(eye, n.p) && clearPath(this.ctx, here, n.p));
    if (!ok.length) return [];
    const n = pickOne(ok);
    return [this.moveTo(n, clamp(here.distanceTo(n.p) / this.ctx.unit / 4.5, 0.6, 1.8))];
  }
  /** Laser on the player for `dur`, then a lethal shot. Only a hit on the scope (head / gun hand) stops it. */
  snipe(dur) {
    const a = this.telegraph(dur, () => this.shoot({ guaranteed: true }), { interruptBy: zone => zone === 'head' || zone === 'gunHand',   // rifle up: hand, scope and face are one target
      start: () => { if (!this.tipped) { this.tipped = true; this.ctx.callout?.('LASER! SHOOT HIS HEAD OR DUCK!', 1600); } } });
    const { tick, end } = a;
    a.tick = (dt, act) => {
      tick(dt, act);
      if (act.done) { this.laser.visible = false; return; }
      this.crisis.position.copy(this.headLocal());               // the lock-on ring marks the scope: that's what to shoot
      this.aimLaser(act.t / dur);
    };
    a.end = () => { end(); this.laser.visible = false; };
    return a;
  }
  headLocal() { return this.c.root.worldToLocal(this.rig.zones.head.getWorldPosition(new THREE.Vector3())); }
  aimLaser(k) {
    const cam = this.ctx.camera, u = this.ctx.unit, from = this.muzzle(), L = this.laser;
    const f = cam.getWorldDirection(new THREE.Vector3()), right = new THREE.Vector3().crossVectors(f, UP).normalize();
    const sway = (1 - k) * 0.5 * u;                              // wanders at first, then settles on you
    const to = cam.position.clone().addScaledVector(f, 0.9 * u).addScaledVector(UP, -0.3 * u + Math.sin(this.t * 5.3) * sway * 0.3)
      .addScaledVector(right, Math.sin(this.t * 3.7) * sway);
    const d = to.clone().sub(from), len = d.length();
    L.position.copy(from).addScaledVector(d, 0.5); L.quaternion.setFromUnitVectors(UP, d.normalize());
    const hot = k > 0.65, r = (hot ? 0.016 : 0.009) * u;
    L.scale.set(r, len, r);
    L.material.opacity = hot ? (Math.sin(this.t * 45) > 0 ? 1 : 0.45) : 0.35 + 0.4 * k;
    L.visible = this.isSeen !== false;
  }
  /** Three Jacks: he and the decoys take aim, and only his scope catches the sun. */
  scopeGlint(dur) {
    return { name: 'wait',
      tick: (dt, a) => {
        this.animate('aim');
        this.shine.position.copy(this.headLocal()).add(new THREE.Vector3(0, 0, 0.25));
        const p = Math.pow(0.5 + 0.5 * Math.sin(a.t * 7), 2);
        const far = clamp(this.c.root.position.distanceTo(this.ctx.camera.position) / (10 * this.ctx.unit), 0.5, 1.8);   // same size on screen near or far
        this.shine.scale.setScalar((0.38 + 0.32 * p) * far); this.shine.visible = a.t > 0.6;                              // a beat to look around first
        this.shine.material.opacity = 0.75 + 0.25 * p; this.shine.material.rotation = Math.sin(a.t * 2) * 0.35;
        if (a.t >= dur) a.done = true;
      },
      end: () => { this.shine.visible = false; } };
  }

  // ---- taking damage ----
  // with the rifle raised, his gun hand covers his face: a hit there counts as a head hit
  resolveHit(zone, dmg) { return { dmg: dmg * BOSS.zoneMult[zone === 'gunHand' && this.mode !== 'stagger' ? 'head' : zone] * (this.stunned ? this.data.stun.damage : 1) }; }
  stun(dur, label) {
    const a = this.stagger(dur, label), start = a.start;
    a.start = () => { start(); this.stunned = true; };
    a.end = () => { this.stunned = false; };
    return a;
  }
  onInterrupted() {
    this.ctx.puff(this.rig.zones.head.getWorldPosition(new THREE.Vector3()), 0xfff0c0, 0.7, 0.2); sfx.clang();
    this.interruptWith(this.stun(this.data.stun.time, 'SCOPE BROKEN! HE\'S STUNNED!'));
  }
  onDamaged() { if (this.hunting) this.found(); }
  found() {
    this.hunting = false; this.clearDecoys();
    this.interruptWith(this.stun(this.data.stun.time, 'YOU FOUND HIM! HE\'S STUNNED!'));
  }
  blastHit(dmg, label) {
    if (this.dead || this.invulnerable) return;
    super.blastHit(dmg, label);
    if (this.hunting && !this.dead) this.found();
  }
  onPhase() { if (this.phase < 4 && this.hp <= this.hpFloor + 1e-6) this.nextStage(); }
  nextStage() {
    this.phase++; this.hpFloor = this.maxHp * (1 - this.phase * 0.25); this.cycle = 1;
    this.hunting = false; this.clearDecoys();
    this.invulnerable = true;
    const u = this.ctx.unit;
    const swing = this.data.relocate; let gone = false;
    this.interruptWith({ name: 'relocate',
      start: () => this.smokeBomb(),
      tick: (dt, a) => {
        if (!gone && a.t >= 0.14) { gone = true; this.c.root.visible = false; this.c.root.position.y -= 500 * u; }   // the smoke closes over him first; then out of every ray's way
        if (a.t >= swing) { this.appear(); a.done = true; } } }, this.wait(0.4, 'aim'));
  }
  /** Back from the smoke at the start of a stage. */
  appear() {
    const eye = this.popEye(), seen = this.nodes.filter(n => this.seenFrom(eye, n.p));
    let next;
    if (this.phase === 3) {
      const trio = this.pickTrio(seen, eye);
      next = trio.splice(Math.floor(Math.random() * trio.length), 1)[0];
      if (trio.length) {
        this.decoys = trio.map(n => { const d = new JackDecoy(this, n); this.mgr.enemies.push(d); return d; });
        this.hunting = true;
      }
    } else next = pickOne(seen.filter(n => n !== this.node)) || this.farNode(2.5);
    this.c.root.position.copy(next.p); this.setNode(next); this.c.root.rotation.y = this.toCamYaw();
    this.c.root.visible = true; this.invulnerable = false; this.smokeBomb();
    if (this.phase === 2) this.ctx.callout?.('KNIVES! SHOOT THEM DOWN!', 1500);
    else if (this.phase === 3) this.ctx.callout?.(this.hunting ? `${this.decoys.length > 1 ? 'THREE' : 'TWO'} JACKS! SHOOT THE SHINING SCOPE!` : 'JACK TAKES AIM!', 2200);
    else this.enrage('JACK\'S LAST STAND!');
  }
  /** Up to three spots that are well apart on screen. Streets differ a lot, so besides his own spots this looks at the
   *  outlaws' spots and scans the open street in front of the player. */
  pickTrio(seen, eye) {
    const u = this.ctx.unit, st = this.stage, cam = this.ctx.camera.clone(); cam.position.copy(eye); cam.lookAt(st.look); cam.updateMatrixWorld();
    const onScreen = p => { const v = p.clone().addScaledVector(UP, 1.3 * u).project(cam); return Math.abs(v.x) < 0.85 && Math.abs(v.y) < 0.75 && v.z < 1; };
    const fits = p => onScreen(p) && this.seenFrom(eye, p) && standsWell(this.ctx, p, 0.3);
    const pool = seen.filter(n => onScreen(n.p));
    for (const s of st.spots) if (s.p.distanceTo(eye) > 4 * u && fits(s.p)) pool.push({ p: s.p.clone(), spot: s, high: false });
    const fwd = st.look.clone().sub(eye).setY(0).normalize(), street = st.pos.y - 1.6 * u;
    for (const dist of [7, 9, 11, 13, 16]) for (let deg = -42; deg <= 42; deg += 6) {
      const q = eye.clone().addScaledVector(fwd.clone().applyAxisAngle(UP, deg * Math.PI / 180), dist * u);
      const fy = floorAt(this.ctx, q, street); if (fy === null) continue; q.y = fy;
      if (fits(q)) pool.push({ p: q, spot: null, high: false });
    }
    const frame = frameTest(this.ctx, st, this.data.scale), open = pool.filter(n => frame.clear(n.p));   // clear of the on-screen display, if there are enough
    if (open.length >= 3) { pool.length = 0; pool.push(...open); }
    if (!pool.length) pool.push(this.node);
    pool.sort(() => Math.random() - 0.5);
    const angle = p => Math.atan2(p.x - eye.x, p.z - eye.z), gap = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
    let best = [];
    for (const min of [0.2, 0.14, 0.1]) {
      for (const first of pool) {
        const set = [first];
        for (const n of pool) if (set.length < 3 && set.every(s => gap(angle(s.p), angle(n.p)) > min && s.p.distanceTo(n.p) > 1.6 * u)) set.push(n);
        if (set.length > best.length) best = set;
        if (best.length === 3) return best;
      }
    }
    return best;
  }
  clearDecoys() { for (const d of this.decoys) d.vanish(); this.decoys = []; }
  die(point, zone) { this.clearDecoys(); this.shine.visible = false; super.die(point, zone); this.laser.visible = false; }
  dispose() { this.ctx.scene.remove(this.laser); this.laser.material.dispose(); super.dispose(); }

  smokeBomb(root = this.c.root) {
    this.ctx.fx.smokeCloud(root.position, 1.85 * this.data.scale);
    audio.play('smokeBomb');
  }
  throwKnives(n = rndInt(this.data.knives.count), from = this.chest()) {
    const D = this.data.knives, u = this.ctx.unit, fx = this.ctx.fx, cam = this.ctx.camera;
    const right = new THREE.Vector3().crossVectors(cam.getWorldDirection(new THREE.Vector3()), UP).normalize();
    for (let i = 0; i < n; i++) {
      const to = fx.playerHitPoint().addScaledVector(right, (i - (n - 1) / 2) * 0.35 * u);
      this.mgr.addProjectile(new Ordnance(this.ctx, this.mgr, 'knife', from, to, { time: D.time + i * 0.15, arc: 0.4, bonus: D.bonus, boss: this, hitR: 0.45 }));
    }
    audio.play('knifeThrow');
  }
}
/** Four-pointed lens sparkle, bright enough to pick out at a glance on a small screen. */
const starTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); g.translate(64, 64);
  const halo = g.createRadialGradient(0, 0, 0, 0, 0, 40); halo.addColorStop(0, 'rgba(255,240,170,.95)'); halo.addColorStop(1, 'rgba(255,200,60,0)');
  g.fillStyle = halo; g.beginPath(); g.arc(0, 0, 40, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#ffffff';
  for (let i = 0; i < 4; i++) { g.rotate(Math.PI / 2); g.beginPath(); g.moveTo(-7, 0); g.lineTo(0, -62); g.lineTo(7, 0); g.fill(); }
  g.beginPath(); g.arc(0, 0, 13, 0, Math.PI * 2); g.fill();
  return new THREE.CanvasTexture(c);
})();
const laserGeo = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);

/** A fake Jack: same model, same pose, no shining scope. Lives in EnemyManager.enemies so every weapon can hit it;
 *  it has no health bar, scores nothing and never shoots by itself. */
class JackDecoy {
  constructor(boss, node) {
    this.boss = boss; this.ctx = boss.ctx; this.isDecoy = true; this.alive = true; this.threatening = false; this.shieldHp = 0;
    this.spotObj = node.spot || node; this.t = Math.random() * 2;
    const gltf = modelResults.get(boss.data.model);
    const rig = this.rig = gltf ? glbRig(this.ctx, boss.data, gltf) : standInRig(this.ctx, boss.id, boss.data);
    this.c = { root: rig.root, body: rig.body, hitbox: rig.hitbox, mats: rig.mats };
    rig.root.position.copy(node.p); this.face(); this.ctx.scene.add(rig.root);
    boss.smokeBomb(rig.root);
  }
  face() { this.c.root.rotation.y = faceYaw(this.c.root.position, this.ctx.camera.position); }
  update(dt) {
    if (!this.alive) return false;
    this.t += dt; this.rig.update?.(dt); this.face();
    this.rig.animate({ mode: 'aim', aim: 1, pitch: this.boss.pitch(), recoil: 0, walk: 0, walkAmt: 0, t: this.t });
    return true;
  }
  takeHit(dmg, info) {
    if (!this.alive) return null;
    this.vanish();
    this.boss.decoys = this.boss.decoys.filter(d => d !== this);
    if (!info.splash) {                                          // wrong guess: it leaves you a knife (explosions just clear it)
      this.ctx.callout?.('FAKE! WATCH THE KNIFE!', 1200);
      this.boss.throwKnives(1, this.c.root.position.clone().addScaledVector(UP, 1.8 * this.ctx.unit));
    }
    return { killed: false };
  }
  die() { this.vanish(); }
  vanish() { if (!this.alive) return; this.alive = false; this.boss.smokeBomb(this.c.root); this.c.root.visible = false; }
  dispose() { this.alive = false; this.ctx.scene.remove(this.c.root); for (const m of this.c.mats) m.dispose(); }
}

const CLASSES = { vance: VanceBoss, kane: KaneBoss, elcanon: CanonBoss, jack: JackBoss };

// ---------------------------------------------------------------------
//  RandomBossSpawner: shuffle bag (each boss once per 4 areas, never the same one back-to-back)
// ---------------------------------------------------------------------
export class RandomBossSpawner {
  constructor(ctx) {
    this.ctx = ctx; this.bag = []; this.last = null; this.forced = null;
    const q = new URLSearchParams(location.search).get('boss');
    this.always = BOSS_DATA[q] ? q : null;                   // ?boss=kane : every boss is Kane (playtesting)
  }
  reset() { this.bag = []; this.last = null; }
  next() {
    let id;
    if (this.forced) { id = this.forced; this.forced = null; }
    else if (this.always) id = this.always;
    else {
      if (!this.bag.length) {
        this.bag = [...BOSS_ORDER].sort(() => Math.random() - 0.5);
        if (this.bag.at(-1) === this.last) [this.bag[0], this.bag[this.bag.length - 1]] = [this.bag.at(-1), this.bag[0]];
      }
      id = this.bag.pop();
    }
    this.last = id; return id;
  }
  /** Start loading the boss model now (the warning banner covers the wait). */
  prepare(id) { return loadBossModel(BOSS_DATA[id].model); }
  ready(id) { return modelResults.has(BOSS_DATA[id].model); }
  spawn(id, stage, opts) {
    const boss = new CLASSES[id](this.ctx, this.ctx.enemies, id, stage, opts);
    this.ctx.enemies.enemies.push(boss);
    return boss;
  }
}
