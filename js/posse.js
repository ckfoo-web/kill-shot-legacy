// =====================================================================
//  Posse — the rigged low-poly cowboys used for every ordinary outlaw.
//  models/posse/<id>.glb (exported by _asset/blender_cowboy/posse/export_game.py): Body, Hat and Holstered meshes on a
//  19-bone skeleton. Which outlaw type wears which model: config.js ARCHETYPES[].models. Bosses don't use this file.
//
//  The same files carry the clips Idle, Walk, Run, Hit and Death (added by _asset/blender_tools/game_clips.py).
//
//  buildOutlaw() returns the same parts as buildCowboy() in index.html (hips / torso / neck / legs / arms / hat / muzzles ...),
//  so enemies.js poses both the same way. Two layers make up what you see:
//    animate(dt)  the clips: breathing and shifting weight, walking / running by the ground he covers, being hit, dying
//    sync()       just before each draw: the joint groups turned by pose() (crouch, aim, recoil) on top of the clips.
//                 A raised gun arm follows the joints exactly, so he still points straight at the player.
// =====================================================================
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { clipReader, strideOf } from './motion.js';

// gun: what he holds. 'rifle' / 'shotgun' are held in both hands, 'dual' = a revolver in each hand
export const POSSE = {
  cowboy:           { gun: 'revolver' },
  gunslinger_black: { gun: 'revolver' },
  frontiersman:     { gun: 'shotgun' },
  sheriff:          { gun: 'dual' },
  rancher:          { gun: 'revolver' },
  outlaw_red:       { gun: 'rifle' },
};
const SCALE = 1.12;             // the models are 1.85 m with the hat; this makes them as big a target as the old outlaws
const HIPS_Y = 0.95;            // standing hip height used by pose() in index.html
const CROUCH = 0.8;             // these legs are a little shorter, so a crouch lowers the hips a little less

const Q = () => new THREE.Quaternion(), V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const DOWN = V(0, -1, 0), SIDE = V(1, 0, 0), IDENT = Q(), { smoothstep, lerp } = THREE.MathUtils;
const protos = new Map();
let shieldProto = null;

/** Load every model. One that fails to load is skipped (its outlaws fall back to the old built-in figure). */
export function loadPosse() {
  const loader = new GLTFLoader();
  const plate = loader.loadAsync('models/posse/shield.glb').then(g => {                     // the armoured shield (made by _asset/blender_shield/build_shield.py)
    g.scene.traverse(o => { if (o.isMesh) o.material = new THREE.MeshStandardMaterial({ name: o.material.name, vertexColors: true, roughness: 0.6, metalness: 0.15 }); });
    shieldProto = g.scene;
  }).catch(e => console.warn('[posse] shield not loaded, using the plain iron plate', e));
  return Promise.all([plate, ...Object.keys(POSSE).map(id => loader.loadAsync(`models/posse/${id}.glb`)
    .then(g => protos.set(id, prepare(g)))
    .catch(e => console.warn(`[posse] ${id} not loaded, using the built-in outlaw`, e)))]);
}
/** A new copy of the shield model (middle of the plate at 0, front toward +Z, grip and strap behind), or null if it did not load. */
export const shieldModel = () => shieldProto?.clone() ?? null;
export const posseReady = id => protos.has(id);

/** Shared per-model data: rest pose, plain materials, the hat as a loose mesh. */
function prepare({ scene, animations }) {
  scene.updateMatrixWorld(true);
  const rest = {}, mats = new Map();
  scene.traverse(o => { if (o.isBone) rest[o.name] = { q: o.getWorldQuaternion(Q()), p: o.getWorldPosition(V()) }; });
  const plain = m => {
    if (!mats.has(m)) mats.set(m, new THREE.MeshStandardMaterial({ name: m.name, vertexColors: true, roughness: m.roughness, metalness: m.metalness, side: m.side }));
    return mats.get(m);
  };
  const hatNode = scene.getObjectByName('Hat'), box = new THREE.Box3(), hatMeshes = [];
  hatNode.traverse(o => { if (o.isMesh) { o.geometry.computeBoundingBox(); box.union(o.geometry.boundingBox); } });
  const hatPos = V((box.min.x + box.max.x) / 2, box.min.y + 0.01, (box.min.z + box.max.z) / 2);
  hatNode.traverse(o => {
    if (!o.isMesh) return;
    const g = o.geometry.clone().translate(-hatPos.x, -hatPos.y, -hatPos.z);
    g.deleteAttribute('skinIndex'); g.deleteAttribute('skinWeight');
    hatMeshes.push({ g, m: plain(o.material) });
  });
  hatNode.removeFromParent();
  scene.traverse(o => { if (o.isMesh) o.material = plain(o.material); });
  // turn that brings each arm bone from its relaxed rest direction to "straight down" (so a raised arm points exactly at the aim)
  const align = {};
  for (const s of ['L', 'R']) for (const [a, b] of [['UpperArm_', 'ForeArm_'], ['ForeArm_', 'Hand_']])
    align[a + s] = Q().setFromUnitVectors(rest[b + s].p.clone().sub(rest[a + s].p).normalize(), DOWN);
  const clips = Object.fromEntries(['Idle', 'Walk', 'Run', 'Hit', 'Death'].map(n => [n, animations.find(a => a.name === n)]));
  const stride = { walk: strideOf(scene, clips.Walk) || 1.2, run: strideOf(scene, clips.Run) || 2 };
  return { scene, rest, align, hatPos, hatMeshes, clips, stride };
}

// ---------- guns held in the hand: muzzle points down the arm (-Y), sights toward +Z ----------
const geo = new Map(), cached = (k, f) => { if (!geo.has(k)) geo.set(k, f()); return geo.get(k); };
const box = (w, h, d) => cached(`b${w},${h},${d}`, () => new THREE.BoxGeometry(w, h, d));
const cyl = (a, b, h, n = 8) => cached(`c${a},${b},${h},${n}`, () => new THREE.CylinderGeometry(a, b, h, n));
function gunParts(hand, mats) {
  const metal = new THREE.MeshStandardMaterial({ color: 0x4a4a54, roughness: 0.4, metalness: 0.6, flatShading: true });
  const wood = new THREE.MeshStandardMaterial({ color: 0x5a3518, roughness: 0.85, flatShading: true });
  mats.push(metal, wood);
  const add = (g, m, x, y, z, rx = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.rotation.x = rx; hand.add(o); };
  const muzzle = (y, z) => { const o = new THREE.Object3D(); o.position.set(0, y, z); hand.add(o); return o; };
  return { metal, wood, add, muzzle };
}
function revolver(hand, mats) {
  const { metal, wood, add, muzzle } = gunParts(hand, mats);
  add(box(0.034, 0.055, 0.12), wood, 0, -0.03, -0.005, 0.3);
  add(box(0.038, 0.12, 0.05), metal, 0, -0.085, 0.06);
  add(cyl(0.031, 0.031, 0.06, 6), metal, 0, -0.1, 0.065);
  add(cyl(0.013, 0.015, 0.2), metal, 0, -0.235, 0.075);
  add(box(0.008, 0.02, 0.012), metal, 0, -0.325, 0.092);
  add(box(0.014, 0.022, 0.035), metal, 0, -0.03, 0.09, 0.5);
  return muzzle(-0.345, 0.075);
}
function longGun(hand, mats, double) {
  const { metal, wood, add, muzzle } = gunParts(hand, mats);
  add(box(0.045, 0.3, 0.085), wood, 0, 0.12, 0.02, -0.12);
  add(box(0.045, 0.16, 0.06), metal, 0, -0.08, 0.05);
  if (double) for (const x of [-0.017, 0.017]) add(cyl(0.016, 0.016, 0.56), metal, x, -0.43, 0.065);
  else { add(cyl(0.013, 0.013, 0.64), metal, 0, -0.47, 0.07); add(cyl(0.01, 0.01, 0.46), metal, 0, -0.38, 0.045); }
  add(box(0.05, 0.24, 0.045), wood, 0, -0.3, 0.035);
  add(box(0.012, 0.03, 0.012), metal, 0, -0.14, 0.088);
  return muzzle(double ? -0.72 : -0.8, 0.067);
}

// ---------- iron shield carried on the left arm (metres of the model, before SCALE; +X = his left, +Z = forward) ----------
const SHIELD = {
  wrist: V(0.13, 0, -0.085),                                                 // his wrist, seen from the middle of the plate: the fist closes round the grip behind it
  guard: { at: V(0.01, 1.05, 0.29), turn: [-0.07, 0.2, 0.07] },               // held up in front of the chest
  carry: { at: V(0.13, 0.99, 0.22), turn: [0.08, 0.5, 0.16] },              // running: tucked in at his left side
};
const basis = (a, b, m = new THREE.Matrix4()) => { const x = a.clone().normalize(), y = b.clone().addScaledVector(x, -b.dot(x)).normalize(); return m.makeBasis(x, y, x.clone().cross(y)); };
/** The turn that takes direction a0 (with side hint b0) to a1 (with side hint b1). */
const turnTo = (a0, b0, a1, b1) => Q().setFromRotationMatrix(basis(a1, b1).multiply(basis(a0, b0).transpose()));

// ---------- hit shapes, fixed to the bones in rest-pose metres: [bone, width, height, depth, x, y, z] ----------
const HIT = [
  ['Head', 0.22, 0.3, 0.27, 0, 1.63, 0.02], ['Head', 0.42, 0.13, 0.42, 0, 1.76, 0],
  ['Chest', 0.46, 0.34, 0.28, 0, 1.33, 0], ['Hips', 0.4, 0.34, 0.28, 0, 1.0, 0],
  ...['L', 'R'].flatMap((s, i) => { const k = i ? -1 : 1; return [
    ['UpperArm_' + s, 0.16, 0.32, 0.17, 0.25 * k, 1.27, -0.04], ['ForeArm_' + s, 0.13, 0.27, 0.14, 0.33 * k, 1.01, -0.02], ['Hand_' + s, 0.11, 0.18, 0.13, 0.36 * k, 0.82, 0.03],
    ['UpLeg_' + s, 0.2, 0.38, 0.22, 0.12 * k, 0.67, 0], ['Leg_' + s, 0.18, 0.4, 0.2, 0.15 * k, 0.32, -0.03], ['Foot_' + s, 0.15, 0.13, 0.32, 0.19 * k, 0.07, 0.02]]; }),
];
const capGeo = new THREE.SphereGeometry(1, 9, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.113, 0.108, 0.131);
const unseen = new THREE.MeshBasicMaterial({ visible: false });
const noRay = () => {};
const ARM = /^(Shoulder|UpperArm|ForeArm|Hand)_/;

/** Build one outlaw. Falls back to null if his model isn't loaded. */
export function buildOutlaw(id, unit) {
  const P = protos.get(id); if (!P) return null;
  const { rest, align } = P, gun = POSSE[id].gun, mats = [], own = new Map();
  const mine = m => { if (!own.has(m)) { const c = m.clone(); own.set(m, c); mats.push(c); } return own.get(m); };   // his own copies: hit flashes tint them

  // plain joints that pose() turns
  const root = new THREE.Group(); root.rotation.order = 'YXZ'; root.scale.setScalar(unit);
  const body = new THREE.Group(); root.add(body);
  const grp = (parent, x = 0, y = 0, z = 0) => { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g; };
  const hips = grp(body, 0, HIPS_Y), torso = grp(hips), neck = grp(torso, 0, 0.6), head = grp(neck, 0, 0.08);
  const legs = [1, -1].map(s => { const leg = grp(hips, 0.11 * s); return { leg, knee: grp(leg, 0, -0.46) }; });

  // the visible model
  const model = cloneSkinned(P.scene); model.scale.setScalar(SCALE); body.add(model);
  const bones = {}; let skeleton = null;
  model.traverse(o => { if (o.isBone) bones[o.name] = o; });
  model.traverse(o => {
    if (!o.isSkinnedMesh) return;
    if (skeleton) o.bind(skeleton, o.bindMatrix); else skeleton = o.skeleton;
    o.material = mine(o.material); o.castShadow = true; o.raycast = noRay;                 // bullets test the simple hit shapes below
    o.boundingSphere = new THREE.Sphere(V(0, 0.95, 0), 1.6);                                // roomy enough for every pose
  });
  model.getObjectByName('Holstered').visible = gun === 'rifle' || gun === 'shotgun';        // otherwise it is in his hand

  /** A group fixed to a bone whose axes match the root's in the rest pose, placed at rest-pose point p. */
  const onBone = (bone, p, turn = IDENT) => {
    const g = new THREE.Group(), inv = rest[bone].q.clone().invert();
    g.position.copy(p).sub(rest[bone].p).applyQuaternion(inv); g.quaternion.copy(inv).multiply(turn);
    bones[bone].add(g); return g;
  };
  const hat = onBone('Head', P.hatPos), hatHome = hat.parent;
  for (const { g, m } of P.hatMeshes) { const h = new THREE.Mesh(g, mine(m)); h.castShadow = true; h.raycast = noRay; hat.add(h); }
  const cap = new THREE.Mesh(capGeo, new THREE.MeshStandardMaterial({ color: 0x3a261b, roughness: 0.85, flatShading: true })); mats.push(cap.material);   // hair under the hat
  cap.castShadow = true; cap.raycast = noRay; onBone('Head', V(0, 1.695, -0.01)).add(cap);
  for (const [bone, w, h, d, x, y, z] of HIT) {
    const m = new THREE.Mesh(box(w, h, d), unseen); m.userData.head = bone === 'Head'; onBone(bone, V(x, y, z)).add(m);
  }
  const arms = [1, -1].map(s => {
    const S = s > 0 ? 'L' : 'R', sh = grp(torso, 0.26 * s, 0.52); sh.rotation.order = 'YXZ';
    const el = grp(sh, 0, -0.3);
    // palm: in the aiming pose (forearm lined up) its -Y runs straight down the arm
    const un = align['ForeArm_' + S].clone().invert(), along = V(0, -0.075, 0).applyQuaternion(un);
    const hand = onBone('Hand_' + S, rest['Hand_' + S].p.clone().add(along), un);
    return { sh, el, hand, side: s };
  });
  const muzzles = [];
  if (gun === 'rifle' || gun === 'shotgun') muzzles.push(longGun(arms[1].hand, mats, gun === 'shotgun'));
  else { muzzles.push(revolver(arms[1].hand, mats)); if (gun === 'dual') muzzles.push(revolver(arms[0].hand, mats)); }
  for (const a of arms) a.hand.traverse(o => { if (o.isMesh) { o.castShadow = true; o.raycast = noRay; } });

  const hitbox = new THREE.Mesh(new THREE.BoxGeometry(0.8, 2.05, 0.6).translate(0, 1.02, 0), unseen); root.add(hitbox);

  // ---- joints -> bones ----
  const world = {}; for (const n in rest) world[n] = Q();                                    // each bone's turn from rest, in root space
  const parentOf = {}; for (const n in bones) parentOf[n] = bones[n].parent?.isBone ? bones[n].parent.name : null;
  const order = []; bones.Hips.traverse(o => { if (o.isBone) order.push(o.name); });
  const hipRest = rest.Hips.p, a = Q(), b = Q(), d = V();

  // ---- clips -> `moved` (each bone's turn from rest) and `hipMove` ----
  const R = Object.fromEntries(Object.entries(P.clips).map(([k, c]) => [k, clipReader(c)]));
  const moved = {}, hipMove = V(), atWorld = {}; for (const n in rest) { moved[n] = Q(); atWorld[n] = Q(); }
  const last = V(1e9), step = V(), hp = V(), hp2 = V();
  let clock = Math.random() * R.Idle.duration, gait = Math.random(), speed = 0;
  const out = { params: {} };                                                                // pose() leaves its settings in out.params
  const animate = dt => {
    clock += dt;
    step.copy(root.position).sub(last).setY(0); last.copy(root.position);
    const dist = step.length() / unit, walked = dt > 0 && dist < 1;                         // a bigger jump = he pops up somewhere else
    speed += ((walked ? dist / dt : 0) - speed) * (1 - Math.exp(-dt * 14));
    const { hit, death } = out.params, run = smoothstep(speed, 1.8, 3.2), go = death === undefined ? smoothstep(speed, 0.05, 0.7) : 0;
    if (walked) gait = (gait + dist / (lerp(P.stride.walk, P.stride.run, run) * SCALE)) % 1;
    const layers = [[R.Idle, clock % R.Idle.duration, 1]];                                   // each one is blended over those before it
    if (go > 0) { if (run < 1) layers.push([R.Walk, gait * R.Walk.duration, go]); if (run > 0) layers.push([R.Run, gait * R.Run.duration, run < 1 ? go * run : go]); }
    if (hit !== undefined) layers.push([R.Hit, hit * R.Hit.duration, smoothstep(hit, 0, 0.12) * (1 - smoothstep(hit, 0.75, 1))]);
    if (death !== undefined) layers.push([R.Death, Math.min(death, R.Death.duration), smoothstep(death, 0, 0.12)]);
    for (const n of order) {
      a.copy(bones[n].quaternion); for (const [r, t, w] of layers) if (w > 0) { r.turn(n, t, b); if (w < 1) a.slerp(b, w); else a.copy(b); }
      const p = parentOf[n]; if (p) atWorld[n].copy(atWorld[p]).multiply(a); else atWorld[n].copy(a);
      moved[n].copy(atWorld[n]).multiply(b.copy(rest[n].q).invert());
    }
    hp.copy(hipRest); for (const [r, t, w] of layers) if (w > 0) hp.lerp(r.hips(t, hp2), w);
    hipMove.copy(hp).sub(hipRest);
    guard.move = go; guard.kick *= Math.exp(-dt * 8); guard.w += ((guard.on ? 1 : 0) - guard.w) * (1 - Math.exp(-dt * 9));
  };
  // ---- shield arm: w = how much the left arm carries the shield, kick = jolt from a bullet on the plate, move = 1 while running ----
  const guard = { on: false, w: 0, kick: 0, move: 0 };
  const L = { up: 'UpperArm_L', fore: 'ForeArm_L', hand: 'Hand_L' }, OUT = V(-1, 0, 0);
  const upDir = rest[L.fore].p.clone().sub(rest[L.up].p), foreDir = rest[L.hand].p.clone().sub(rest[L.fore].p), upLen = upDir.length(), foreLen = foreDir.length();
  const gripTurn = turnTo(foreDir, OUT, V(-1, 0, 0), V(0, 0, -1));                          // the hand lies across the back of the plate, thumb up, knuckles to the iron
  const at = n => { const p = parentOf[n]; return p ? at(p).add(rest[n].p.clone().sub(rest[p].p).applyQuaternion(world[p])) : bones[n].position.clone(); };   // where a bone is now
  const mixTurn = (g, c, k) => Q().setFromEuler(new THREE.Euler(...g.map((v, i) => lerp(v, c[i], k))));
  const holdShield = () => {
    const W = world, G = SHIELD.guard, C = SHIELD.carry, k = guard.kick, m = guard.move, cr = out.params.crouch || 0;
    const mid = V().lerpVectors(G.at, C.at, m).add(V(0, 0.2 * cr, 0.03 * cr - 0.05 * k)).sub(rest.Chest.p).applyQuaternion(W.Chest).add(at('Chest'));
    const turn = Q().slerp(W.Chest, 0.6).multiply(mixTurn(G.turn, C.turn, m)).multiply(mixTurn([0, 0, 0], [-0.25, 0.12, 0.08], k));
    const wrist = SHIELD.wrist.clone().applyQuaternion(turn).add(mid), S = at(L.up), to = wrist.sub(S);
    const len = Math.min(to.length(), (upLen + foreLen) * 0.995), dir = to.normalize(), along = (upLen * upLen - foreLen * foreLen + len * len) / (2 * len);
    const pole = V(1, -0.12, -0.05).applyQuaternion(W.Chest); pole.addScaledVector(dir, -pole.dot(dir)).normalize();          // elbow well out to his left: it shows past the edge of the plate
    const elbow = dir.clone().multiplyScalar(along).addScaledVector(pole, Math.sqrt(Math.max(0, upLen * upLen - along * along)));
    const fore = dir.clone().multiplyScalar(len).sub(elbow), hinge = elbow.clone().cross(fore);
    W[L.up].slerp(turnTo(upDir, OUT, elbow, hinge), guard.w); W[L.fore].slerp(turnTo(foreDir, OUT, fore, hinge), guard.w); W[L.hand].slerp(turn.multiply(gripTurn), guard.w);
  };
  animate(0);
  const sync = () => {
    cap.visible = hat.parent !== hatHome;                                                    // only shows once the hat is shot off
    bones.Hips.position.copy(hipRest).add(hipMove); bones.Hips.position.y += (hips.position.y - HIPS_Y) * CROUCH;
    const W = world;
    W.Hips.copy(hips.quaternion);
    W.Chest.copy(W.Hips).multiply(torso.quaternion); W.Spine.copy(W.Hips).slerp(W.Chest, 0.5);
    b.copy(W.Chest).multiply(neck.quaternion); W.Neck.copy(W.Chest).slerp(b, 0.5); W.Head.copy(b).multiply(head.quaternion);
    for (const { sh, el, side } of arms) {
      const S = side > 0 ? 'L' : 'R';
      W['Shoulder_' + S].copy(W.Chest);
      const raise = THREE.MathUtils.smoothstep(d.copy(DOWN).applyQuaternion(sh.quaternion).angleTo(DOWN), 0.2, 1.1);
      a.copy(W.Chest).multiply(sh.quaternion); b.copy(IDENT).slerp(align['UpperArm_' + S], raise); W['UpperArm_' + S].copy(a).multiply(b);
      a.multiply(el.quaternion); b.copy(IDENT).slerp(align['ForeArm_' + S], raise); W['ForeArm_' + S].copy(a).multiply(b); W['Hand_' + S].copy(W['ForeArm_' + S]);
    }
    const brace = guard.w > 0.01 && out.params.death === undefined ? guard.w * (1 - guard.move) * (1 - (out.params.crouch || 0)) : 0;   // behind the shield: left foot forward, knees bent
    legs.forEach(({ leg, knee }, i) => {
      const S = i ? 'R' : 'L';
      W['UpLeg_' + S].copy(W.Hips).multiply(leg.quaternion); if (brace) W['UpLeg_' + S].multiply(b.setFromAxisAngle(SIDE, brace * (i ? 0.1 : -0.34)));
      W['Leg_' + S].copy(W['UpLeg_' + S]).multiply(knee.quaternion); if (brace) W['Leg_' + S].multiply(b.setFromAxisAngle(SIDE, brace * (i ? 0.34 : 0.3)));
      W['Foot_' + S].copy(W['Leg_' + S]).slerp(W.Hips, 0.65);                                 // soles stay close to flat
    });
    for (const n of order) if (!ARM.test(n)) W[n].multiply(moved[n]);                        // joints on top of the clips
    if (brace) bones.Hips.position.y -= Math.min(at('Foot_L').y - rest.Foot_L.p.y, at('Foot_R').y - rest.Foot_R.p.y) * brace;          // boots stay on the ground
    const aimW = smoothstep(out.params.aim || 0, 0, 0.5);
    for (const { side, manual = 0 } of arms) {                                               // arms swing with the clip, or point where the joints say
      const S = side > 0 ? 'L' : 'R', w = Math.max(manual, side < 0 || gun !== 'revolver' ? aimW : 0);
      for (const n of ['Shoulder_' + S, 'UpperArm_' + S, 'ForeArm_' + S, 'Hand_' + S]) {
        const p = parentOf[n]; a.copy(W[p]).multiply(b.copy(moved[p]).invert()).multiply(moved[n]);
        W[n].copy(n[0] === 'S' ? a : a.slerp(W[n], w));
      }
    }
    if (guard.w > 0.01) holdShield();
    for (const n of order) {
      b.copy(W[n]).multiply(rest[n].q);
      const p = parentOf[n]; if (p) b.premultiply(a.copy(W[p]).multiply(rest[p].q).invert());
      bones[n].quaternion.copy(b);
    }
  };
  const update = model.updateMatrixWorld;
  model.updateMatrixWorld = function (force) { sync(); update.call(this, force); };          // runs once per draw, after all posing is done

  /** Put a shield (middle of the plate at 0, front toward +Z) in his left hand. A second revolver stays away until dropShield(). */
  const second = muzzles[1];
  out.takeShield = plate => {
    const back = gripTurn.clone().invert(), hold = onBone(L.hand, SHIELD.wrist.clone().negate().applyQuaternion(back).add(rest[L.hand].p), back);
    hold.scale.setScalar(1 / SCALE); hold.add(plate); guard.on = true; guard.w = 1;
    arms[0].hand.visible = false; muzzles.length = 1; out.dual = false;
  };
  out.dropShield = () => { guard.on = false; if (second) { arms[0].hand.visible = true; muzzles[1] = second; out.dual = true; } };

  return Object.assign(out, { def: { name: id, hunch: 0 }, posse: id, animate, guard, root, body, hips, torso, neck, head, hat, legs, arms, muzzles, mats, hitbox,
           headY: rest.Neck.p.y * SCALE + 0.03, twoHanded: gun === 'rifle' || gun === 'shotgun', dual: gun === 'dual',
           dispose: () => skeleton.dispose() });
}
