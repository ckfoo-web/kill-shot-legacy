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
  /** Advance her clips: walking or standing, hands up or down. */
  const animate = (dt, { walking = false, handsUp = true, dying = false }) => {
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
  };
  return { lady: id, root, body, mats, bones, animate, deathTime: P.clips.Death.duration,
           dispose: () => { mixer.stopAllAction(); mixer.uncacheRoot(model); skeleton.dispose(); for (const m of mats) m.dispose(); } };
}
