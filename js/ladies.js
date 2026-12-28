// =====================================================================
//  Ladies — the five rigged low-poly townswomen used as civilians (js/civilian.js decides when and where they appear).
//  models/ladies/<id>.glb are copies of _asset/blender_cowgirl/ladies/<id>_rigged.glb: a skinned model with the clips
//  Walk, HandsUp and Death (Idle, Run and Hit are in the files too, unused here).
// =====================================================================
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

export const LADIES = ['rancher_olive', 'scarlet_outlaw', 'homesteader_braid', 'settler_white', 'drifter_maroon'];
const SCALE = 1.0;               // 1.85 m with the hat
const WALK_RATE = 1.7;           // speeds the Walk clip up so the boots keep pace with CIVILIAN.walkSpeed
const ARMS = /^(Shoulder|UpperArm|ForeArm|Hand|Index|Middle|Ring|Pinky|Thumb|Basket)/;

// Fear, on top of the clips: she flinches when she stops, then trembles harder and harder while she stands there.
const FEAR = {
  start: 0.3, full: 2.2,         // seconds of standing: the shaking starts to grow / is at its strongest
  walking: 0.25,                 // how much she already shakes while stepping out with her hands up (0..1)
  strength: 1.6,                 // overall size of the shaking: 0 = off, 1 = nervous, 2 = panic
  startle: 0.55,                 // seconds the flinch lasts
};
const FINGERS = ['Index', 'Middle', 'Ring', 'Pinky', 'Thumb'];

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const protos = new Map();

/** Load every model. If none loads, civilians fall back to the old built-in townswoman. */
export function loadLadies() {
  const loader = new GLTFLoader();
  return Promise.all(LADIES.map(id => loader.loadAsync(`models/ladies/${id}.glb`)
    .then(g => protos.set(id, prepare(g)))
    .catch(e => console.warn(`[ladies] ${id} not loaded`, e))));
}

function prepare({ scene, animations }) {
  scene.updateMatrixWorld(true);
  const rest = {}, mats = new Map(), clips = {};
  scene.traverse(o => { if (o.isBone) rest[o.name] = { q: o.getWorldQuaternion(new THREE.Quaternion()), p: o.getWorldPosition(V()) }; });
  scene.traverse(o => {
    if (!o.isMesh) return;
    const m = o.material;
    if (!mats.has(m)) mats.set(m, new THREE.MeshStandardMaterial({ name: m.name, vertexColors: true, roughness: m.roughness, metalness: m.metalness, side: m.side }));
    o.material = mats.get(m);
  });
  scene.getObjectByName('Revolver')?.removeFromParent();          // civilians are unarmed: the holster stays empty
  // arms apart from the rest, so she can walk with her hands already up
  const part = (name, arms) => { const c = animations.find(a => a.name === name); return new THREE.AnimationClip(name + (arms ? 'Arms' : 'Body'), c.duration, c.tracks.filter(t => ARMS.test(t.name) === arms)); };
  for (const n of ['Walk', 'HandsUp']) { clips[n + 'Body'] = part(n, false); clips[n + 'Arms'] = part(n, true); }
  clips.Death = animations.find(a => a.name === 'Death');
  return { scene, rest, clips };
}

// hit shapes fixed to the bones, in rest-pose metres: [bone, width, height, depth, x, y, z]
const HIT = [
  ['Head', 0.22, 0.3, 0.27, 0, 1.63, 0.02], ['Head', 0.42, 0.13, 0.42, 0, 1.76, 0],
  ['Chest', 0.4, 0.4, 0.28, 0, 1.3, 0], ['Hips', 0.38, 0.3, 0.3, 0, 0.97, 0], ['Hips', 0.5, 0.56, 0.42, 0, 0.55, 0],
  ...['L', 'R'].flatMap((s, i) => { const k = i ? -1 : 1; return [
    ['UpperArm_' + s, 0.16, 0.32, 0.17, 0.25 * k, 1.27, -0.04], ['ForeArm_' + s, 0.13, 0.27, 0.14, 0.33 * k, 1.01, -0.02], ['Hand_' + s, 0.11, 0.18, 0.13, 0.36 * k, 0.82, 0.03],
    ['Foot_' + s, 0.16, 0.26, 0.32, 0.16 * k, 0.13, 0.02]]; }),
];
const unseen = new THREE.MeshBasicMaterial({ visible: false });
const hitGeo = HIT.map(([, w, h, d]) => new THREE.BoxGeometry(w, h, d));
const noRay = () => {};
let last = null;

/** Build one lady (never the same one twice running). Returns null if no model is loaded. */
export function buildLady(id) {
  if (!id) { const all = [...protos.keys()], ids = all.length > 1 ? all.filter(i => i !== last) : all; id = ids[Math.floor(Math.random() * ids.length)]; }
  const P = protos.get(id); if (!P) return null;
  last = id;
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const model = cloneSkinned(P.scene); model.scale.setScalar(SCALE); body.add(model);
  const own = new Map(), bones = {}, mats = []; let skeleton = null;
  model.traverse(o => { if (o.isBone) bones[o.name] = o; });
  model.traverse(o => {
    if (!o.isSkinnedMesh) return;
    if (skeleton) o.bind(skeleton, o.bindMatrix); else skeleton = o.skeleton;
    if (!own.has(o.material)) { const m = o.material.clone(); own.set(o.material, m); mats.push(m); }      // her own copies: hit tint and fade
    o.material = own.get(o.material); o.castShadow = true; o.raycast = noRay;                             // bullets test the simple hit shapes
    o.boundingSphere = new THREE.Sphere(V(0, 0.95, 0), 1.9);                                              // roomy enough for every pose
  });
  HIT.forEach(([bone, , , , x, y, z], i) => {
    const m = new THREE.Mesh(hitGeo[i], unseen), inv = P.rest[bone].q.clone().invert();
    m.position.set(x, y, z).sub(P.rest[bone].p).applyQuaternion(inv); m.quaternion.copy(inv); bones[bone].add(m);
  });

  const mixer = new THREE.AnimationMixer(model), act = {};
  for (const n in P.clips) act[n] = mixer.clipAction(P.clips[n]);
  act.Death.setLoop(THREE.LoopOnce).clampWhenFinished = true;
  let walk = null, hands = 1, dead = 0;
  const ease = (v, to, dt, time = 0.22) => v + Math.sign(to - v) * Math.min(Math.abs(to - v), dt / time);
  // ---- fear layer: small extra turns added to the bones after the clips. Axes as in the rest pose: x = her left, y = up, z = forward ----
  const clean = {}; for (const n in bones) clean[n] = bones[n].quaternion.clone();
  const seed = Math.random() * 100, q = new THREE.Quaternion(), r = new THREE.Quaternion(), e = new THREE.Euler();
  let clock = 0, stood = 0, fear = 0;
  const add = (n, x, y, z) => {                                                                            // degrees
    if (!bones[n]) return;
    r.copy(P.rest[n].q); q.setFromEuler(e.set(x * THREE.MathUtils.DEG2RAD, y * THREE.MathUtils.DEG2RAD, z * THREE.MathUtils.DEG2RAD)).multiply(r);
    bones[n].quaternion.multiply(q.premultiply(r.invert()));
  };
  const shake = (hz, ph = 0) => { const t = (clock + seed) * Math.PI * 2 * hz; return 0.65 * Math.sin(t + ph) + 0.35 * Math.sin(t * 1.37 + ph * 2.3); };       // uneven, never quite repeats
  const tremble = (dt, standing, up, live) => {
    clock += dt; if (standing) stood += dt;
    const { smoothstep } = THREE.MathUtils, to = standing ? Math.max(FEAR.walking, smoothstep(stood, FEAR.start, FEAR.full)) : FEAR.walking;
    fear += (to - fear) * (1 - Math.exp(-dt * 6));
    const f = fear * up * live * FEAR.strength * (0.8 + 0.2 * shake(0.7));                                  // comes in waves
    const j = standing && stood < FEAR.startle ? Math.sin(Math.PI * Math.sqrt(stood / FEAR.startle)) * up * live : 0;      // flinch: fast in, slower out
    if (f < 0.001 && j < 0.001) return;
    const breath = Math.sin((clock + seed) * Math.PI * 2 * 1.7);                                            // short, fast breaths
    add('Chest', -1.6 * f * breath - 5 * j, 0.9 * f * shake(8.1), 0.8 * f * shake(7.3, 1));
    add('Neck', 3 * f - 3 * j, 0, 0);
    add('Head', 3.5 * f + 1.1 * f * shake(8.7, 2) - 4 * j, 1.7 * f * shake(9.3) + 7 * f * Math.sin((clock + seed) * 2.6), 1.2 * f * shake(7.9, 4));                  // chattering, eyes darting left and right
    add('Hair', 1.5 * f * shake(6.1, 1), 0, 1.5 * f * shake(6.7)); add('Skirt', 1.3 * f * shake(7.1, 3), 0, 1.3 * f * shake(7.7));
    for (const [s, k] of [['L', 1], ['R', -1]]) {
      const p = k * 1.9;
      add('Shoulder_' + s, 0, 0, k * (4 * f + 7 * j + 1.2 * f * shake(7.4, p)));
      add('UpperArm_' + s, 1.5 * f * shake(7.0, p), 0, k * 5 * j + 1.4 * f * shake(6.6, p + 1));
      add('ForeArm_' + s, 1.8 * f * shake(7.8, p + 2), 0, 2.2 * f * shake(8.3, p));
      add('Hand_' + s, 5 * f * shake(8.9, p), 3 * f * shake(7.6, p + 1), 5 * f * shake(8.2, p + 3) - k * 8 * j);
      FINGERS.forEach((n, i) => { add(`${n}_A_${s}`, 2 * f * shake(9.1, p + i), 0, 5 * f * shake(8.6, p + i * 1.7)); add(`${n}_B_${s}`, 0, 0, 6 * f * shake(9.4, p + i * 1.3)); });
      const b = 0.8 * f * shake(6.9, p) + 1.2 * f + 3 * j;                                                 // knees knock: bent a little more, never lifting the boots
      add('UpLeg_' + s, -b, 0, -k * 0.15 * f * (1 + shake(6.9, p))); add('Leg_' + s, 2 * b, 0, 0); add('Foot_' + s, -b, 0, k * 0.15 * f * (1 + shake(6.9, p)));
    }
    add('Basket', 5 * f * shake(6.3), 0, 6 * f * shake(5.7, 2));
  };
  /** Advance her clips: walking or standing, hands up or down. standing = she has stopped in the open (fear builds up). */
  const animate = (dt, { walking = false, handsUp = true, dying = false, standing = false }) => {
    for (const n in clean) bones[n].quaternion.copy(clean[n]);                                              // take last frame's shaking off again
    if (walk === null) { walk = walking ? 1 : 0; for (const n in act) if (n !== 'Death') act[n].play(); act.WalkBody.timeScale = act.WalkArms.timeScale = WALK_RATE; }
    walk = ease(walk, walking ? 1 : 0, dt); hands = ease(hands, handsUp ? 1 : 0, dt, 0.45);
    if (dying) { if (!dead) act.Death.reset().play(); dead = Math.min(1, dead + dt / 0.12); }
    const live = 1 - dead;
    act.WalkBody.setEffectiveWeight(walk * live); act.HandsUpBody.setEffectiveWeight((1 - walk) * live);
    const up = THREE.MathUtils.smoothstep(hands, 0, 1);                                                   // arms come down gently, not in a snap
    act.WalkArms.setEffectiveWeight((1 - up) * live); act.HandsUpArms.setEffectiveWeight(up * live);
    if (dying) act.Death.setEffectiveWeight(dead);
    act.WalkBody.timeScale = act.WalkArms.timeScale = WALK_RATE;
    mixer.update(dt);
    for (const n in clean) clean[n].copy(bones[n].quaternion);
    tremble(dt, standing, up, live);
  };
  return { lady: id, root, body, mats, bones, animate, deathTime: P.clips.Death.duration,
           dispose: () => { mixer.stopAllAction(); mixer.uncacheRoot(model); skeleton.dispose(); for (const m of mats) m.dispose(); } };
}
