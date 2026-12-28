// =====================================================================
//  THE SALOON: the second place to fight in. The game moves to another of PLACES, picked at random,
//  every AREAS_PER_PLACE cleared areas (never the same place twice in a row; the train is js/train.js).
//  Testing: add ?place=saloon, ?place=train or ?place=town to the address to stay in one of them.
//
//  models/saloon_interior.glb is made by:  blender -b -P "Saloon Interior/build_saloon.py" -- game
//  Positions below are in that script's own metres (x right, y toward the bar, z up); SCALE makes the room a bit roomier.
//  If you move doors or furniture in the script, update the tables here too.
// =====================================================================
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const AREAS_PER_PLACE = 2, PLACES = ['town', 'saloon', 'train'];
export const SALOON_FILE = 'models/saloon_interior.glb';
const SCALE = 1.2, FLOOR2 = 3.4;                    // FLOOR2 = height of the upstairs floor
const at = (x, y, z = 0) => new THREE.Vector3(x, z, -y).multiplyScalar(SCALE);

const wanted = new URLSearchParams(location.search).get('place');
export const forcedPlace = PLACES.includes(wanted) ? wanted : null;
let trip = [];                                       // this game's places, in order: one per AREAS_PER_PLACE areas
const pick = list => list[Math.floor(Math.random() * list.length)];
/** New game: a new random trip. `ready` = the places that have finished downloading (the first one must be there already). */
export function newTrip(ready = ['town']) { trip = [pick(ready)]; }
/** Which place area `node` (1, 2, 3...) is fought in. */
export function placeForArea(node) {
  if (forcedPlace) return forcedPlace;
  const i = Math.floor((node - 1) / AREAS_PER_PLACE);
  while (trip.length <= i) trip.push(pick(PLACES.filter(p => p !== trip.at(-1))));
  return trip[i];
}

// Where the player can stand, and the point he looks at (height = where the middle of the picture is, 10 m away)
const VIEWS = [
  { name: 'front', eye: [0.1, -5.5], to: [0, 3], tilt: 0.75 },          // under the front balcony, facing the bar
  { name: 'bar', eye: [-0.3, 3.75], to: [-0.1, -5], tilt: 0.75 },       // behind the bar, facing the front door
  { name: 'left', eye: [-4.5, -5.35], to: [2.6, 3.2], tilt: 0.75 },     // front left corner, facing the stairs
  { name: 'right', eye: [3.6, -5.3], to: [-3.4, 2.6], tilt: 0.75 },    // front right corner, facing the swing doors
];
// Walking from one viewpoint to another, round the furniture. Every route goes through HUB (open floor near the front);
// these are the points between each viewpoint and the hub. Front <-> right has its own shorter way.
const HUB = [-2.4, -4.15];
const TO_HUB = {
  left: [], front: [[-0.9, -4.1]], right: [[2.6, -4.6], [1.9, -4.0]],
  bar: [[-4.7, 3.3], [-4.95, 2.6], [-4.95, 1.6], [-4.8, 1.0], [-4.4, 0.7], [-4.25, 0], [-4.05, -0.4], [-3.85, -1.05], [-2.6, -1.6], [-2.45, -3]],
};
const FRONT_TO_RIGHT = [[0.9, -4.1], [1.9, -4.0], [2.6, -4.6]];
const WALK_SPEED = 4.2;                              // metres a second
function walkRoute(a, b, height) {
  const mid = a.name === 'front' && b.name === 'right' ? FRONT_TO_RIGHT : a.name === 'right' && b.name === 'front' ? [...FRONT_TO_RIGHT].reverse()
    : [...TO_HUB[a.name], HUB, ...[...TO_HUB[b.name]].reverse()];
  return [a.eye, ...mid, b.eye].map(p => at(...p).setY(height));
}
// Doorways: `via` = the middle of the doorway, `from` = where he waits out of sight (the first one the player can't see), `to` = where he may stop
const UP_BACK = [-2.55, 0.55, 3.5].map(d => ({ via: [d, 5.1], from: [[d - 0.9, 6.1], [d + 0.9, 6.1]], to: [-1.1, 0, 1.1].map(s => [d + s, 3.2]), z: FLOOR2 }));
const UP_FRONT = [-3.6, -0.4, 2.8].map(d => ({ via: [d, -6.3], from: [[d + 0.9, -7.3], [d - 0.9, -7.3]], to: [-1.1, 0, 1.1].map(s => [d + s, -5.2]), z: FLOOR2 }));
const DOORS = [...UP_BACK, ...UP_FRONT,
  // (the swing doors are not used on purpose: their leaves stop bullets, so nobody may stand or walk behind them)
  { via: [-5.55, 5.1], from: [[-6.45, 6.1], [-4.65, 6.1]], to: [[-4.9, 3.1], [-4.95, 1.2]], z: 0 },                       // store room beside the bar
  { via: [1.1, -6.3], from: [[2.0, -7.3], [0.2, -7.3]], to: [[0.4, -4.3], [1.9, -4.2]], z: 0 },                          // front door
];
// Crouching places: he stands up behind the bar or a turned-over table
const BEHIND = [...[-3.7, -2.4, -1.1, 0.4, 1.7, 3.2].map(x => ({ p: [x, 2.95], cover: 'bar' })),
  { p: [-2.75, -0.2], cover: 'table' }, { p: [2.35, -0.2], cover: 'table' }, { p: [-2.6, -1.4], cover: 'table' }, { p: [2.2, -1.4], cover: 'table' }];
// Open floor where a boss has room (never under a balcony)
const BOSS = [[-0.2, 0.35], [-1.6, 0.35], [1.2, 0.35], [-3.0, 0.35], [2.6, 0.35], [-0.2, -1.0], [-4.7, -1.8], [4.3, -1.0], [0, -2.5], [-1.5, -3.7], [1.5, -3.7], [0, -3.8], [-2.1, -2.0], [2.1, -2.6]];

/** Load it in the background. Resolves to { group, meshes, center, radius, castTop } */
export async function loadSaloon() {
  const gltf = await new GLTFLoader().loadAsync(SALOON_FILE);
  gltf.scene.scale.setScalar(SCALE); gltf.scene.updateMatrixWorld(true);
  const parts = { solid: [], glass: [], shaft: [] }; let mats = {};
  gltf.scene.traverse(o => {
    if (!o.isMesh) return;
    const kind = /Shaft/.test(o.material.name) ? 'shaft' : /Glass/.test(o.material.name) ? 'glass' : 'solid';
    mats[kind] ??= o.material;
    let g = o.geometry.clone().applyMatrix4(o.matrixWorld);
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    parts[kind].push(g);
  });
  const group = new THREE.Group(); group.name = 'saloon'; group.visible = false;
  const mesh = (kind, mat, solid) => {
    if (!parts[kind].length) return null;
    const m = new THREE.Mesh(mergeGeometries(parts[kind]), mat); m.castShadow = solid; m.receiveShadow = solid; group.add(m); return m;
  };
  const wood = mats.solid; wood.name = 'saloon_wood'; wood.side = THREE.DoubleSide; wood.metalness = 0; wood.emissiveIntensity = 1;
  const room = mesh('solid', wood, true); room.geometry.computeBoundsTree();
  if (mats.glass) mesh('glass', Object.assign(mats.glass, { transparent: true, depthWrite: false, metalness: 0 }), false);
  const beams = mesh('shaft', new THREE.MeshBasicMaterial({ color: 0xffdca0, transparent: true, opacity: 0.035, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false }), false);
  if (beams) beams.raycast = () => {};
  return { group, meshes: [room], beams, setNight(on) { if (beams) { beams.material.color.set(on ? 0x9fb8ff : 0xffdca0); beams.material.opacity = on ? 0.03 : 0.035; } }, center: at(0, -0.6, 2), radius: 10, castTop: (FLOOR2 - 0.5) * SCALE, indoors: true };
}

/** Floor level at this height: 0 = ground floor, 1 = upstairs, -1 = furniture, stairs or anything else nobody should stand on. */
export const saloonFloor = y => Math.abs(y) < 0.1 ? 0 : Math.abs(y - FLOOR2 * SCALE) < 0.1 ? 1 : -1;

/** Inside the four walls? Not on the ground outside the swing doors, nor in the dark rooms behind the other doors. */
export const insideSaloon = p => { const x = p.x / SCALE, y = -p.z / SCALE; return x > -6.1 && x < 6.3 && y > -6.0 && y < 4.8; };

let lastView = null;
/** Pick a viewpoint and the places outlaws and bosses can use from there.
 *  tools: { eyeHeight, floorAt(p), roomy(p), seen(pos, p, cam), viewCam(pos, look), popClear(pos, look), extraSpots(pos, look) } */
export function makeSaloonStage(tools, prev) {
  const order = VIEWS.filter(v => v !== lastView).sort(() => Math.random() - 0.5);
  let best = null;
  for (const v of order) {
    const st = buildStage(v, tools);
    if (!best || st.spots.length > best.spots.length) best = st;
    if (st.spots.length >= 6 && st.bossNodes.length >= 2) { best = st; break; }
  }
  if (prev) {                                          // already in here: walk over from the last viewpoint
    const near = v => at(...v.eye).setY(prev.y).distanceTo(prev), from = VIEWS.reduce((a, v) => near(v) < near(a) ? v : a);
    if (from !== best.view) { best.path = walkRoute(from, best.view, tools.eyeHeight); best.path[0].copy(prev); best.walkSpeed = WALK_SPEED; }
  }
  lastView = best.view;
  return best;
}
function buildStage(v, t) {
  const pos = at(...v.eye).setY(t.eyeHeight), dir = at(...v.to).sub(at(...v.eye)).normalize();
  const look = pos.clone().addScaledVector(dir, 10); look.y += v.tilt;
  const cam = t.viewCam(pos, look), clear = t.popClear(pos, look), up = (p, h) => p.clone().setY(p.y + h), spots = [];
  const far = (p, d) => !spots.some(s => s.p.distanceTo(p) < d);
  const add = (p, entry, extra) => spots.push({ p, entries: [entry], barClear: clear(p, { bossBar: true }), ...extra });
  const shuffled = a => a.slice().sort(() => Math.random() - 0.5);
  for (const d of shuffled(DOORS)) {
    if (spots.filter(s => s.door === d).length) continue;
    const via = at(...d.via, d.z), from = d.from.map(f => at(...f, d.z)).find(f => ![0.6, 1.1, 1.7].some(h => t.seen(pos, up(f, h), cam)));
    if (!from) continue;                                                                    // must start out of sight
    let n = 0;
    for (const to of shuffled(d.to)) {
      const p = t.floorAt(at(...to, d.z)); if (!p || n >= (d.z ? 1 : 2)) continue;
      if (p.distanceTo(pos) < 4 || !clear(p) || !t.roomy(p) || !far(p, 1.2)) continue;
      if (![1.35, 1.75].every(h => t.seen(pos, up(p, h), cam))) continue;                   // chest and head in view (over a railing)
      add(p, { type: 'side', from, via }, { door: d, balcony: d.z > 0 }); n++;
    }
  }
  for (const b of shuffled(BEHIND)) {
    const p = t.floorAt(at(...b.p)); if (!p || p.distanceTo(pos) < 4 || !clear(p) || !far(p, 1.2)) continue;
    if (!t.seen(pos, up(p, 1.5), cam) || !t.seen(pos, up(p, 1.75), cam)) continue;
    let top = 0; for (let h = 0.3; h <= 1.45; h += 0.05) { if (t.seen(pos, up(p, h), cam)) break; top = h; }
    if (top < 0.7) continue;                                                                // not hidden from here
    add(p, { type: 'rise', drop: Math.min(1.3, Math.max(0.5, 1.95 - top)) });
  }
  for (const s of t.extraSpots(pos, look)) if (spots.length < 14 && far(s.p, 1.3)) spots.push(s);
  const bossNodes = BOSS.map(b => t.floorAt(at(...b))).filter(p => p && p.distanceTo(pos) > 5.2 && t.roomy(p, 0.5));
  return { view: v, pos, look, spots, bossNodes, clear, path: null };
}
