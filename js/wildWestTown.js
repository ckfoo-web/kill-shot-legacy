// =====================================================================
//  THE TOWN: the low-poly Wild West town (the default since 28/12/2026).
//  Add ?town=classic to the address to play in the old one, _asset/western_city.glb.
//
//  models/wild_west_town.glb is made by "Wild West Town/export_game.py".
//  Everything shares one 256x256 palette texture. The model is in real metres.
// =====================================================================
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const WILD_WEST = new URLSearchParams(location.search).get('town') !== 'classic';
export const WILD_WEST_FILE = 'models/wild_west_town.glb';

const CELL = 24;                                   // props and terrain are joined per 24 m square: few draw calls, and squares out of view are skipped
const MAIN_STREET = /^Bld_(Saloon|Sheriff|GeneralStore|Bank|Hotel|BoardingHouse|Telegraph|Gunsmith|House)/;   // the fight takes place around these
const GLOW = ['#39424a', '#ffc56e'];               // palette colours of window glass and lantern glass: lit at night

// Upstairs doors, in each building's own metres as in Wild West Town/ww_buildings.py (x right, y back, front = -y).
//   door: middle of the doorway on the wall   out: direction it faces   stand: how far out he stops, just behind the railing
const BALCONY = {
  Bld_Hotel: [{ door: [0, -5.3], out: [0, -1], stand: 1.55 }],
  Bld_BoardingHouse: [{ door: [0, -4.8], out: [0, -1], stand: 1.35 }],
  Bld_Saloon: [{ door: [-4, -4.5], out: [-Math.SQRT1_2, -Math.SQRT1_2], stand: 1.85 },      // corner, above the entrance
    { door: [-6, 2.6], out: [-1, 0], stand: 1.85 }],                                        // street side
};
const DECK = 3.72;                                 // height of the balcony floor
/** Places to stand on a balcony, each with the point inside the doorway he walks out from. */
function balconySpots(o) {
  const doors = BALCONY[Object.keys(BALCONY).find(k => o.name.startsWith(k))] || [];
  return doors.flatMap(({ door: [x, y], out: [nx, ny], stand }) => {
    const at = (out, side) => o.localToWorld(new THREE.Vector3(x + nx * out - ny * side, DECK, -(y + ny * out + nx * side)));   // Blender x,y,z -> x,z,-y
    return [-1.1, 0, 1.1].map(side => ({ p: at(stand, side), from: at(-0.9, 0) }));
  });
}

/** gltf -> { group, box (the playable part), unit, groundY, balconies, lamps (materials that glow at night) } */
export function prepareWildWest(gltf) {
  gltf.scene.updateMatrixWorld(true);
  const box = new THREE.Box3(), cells = new Map(), group = new THREE.Group(), balconies = [];
  let src = null;
  gltf.scene.traverse(o => {
    if (!o.isMesh) return;
    src ??= o.material;
    const building = o.name.startsWith('Bld_');
    if (MAIN_STREET.test(o.name)) box.expandByObject(o);
    balconies.push(...balconySpots(o));
    const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    g.computeBoundingSphere(); const c = g.boundingSphere.center;
    const key = building ? o.uuid : `${Math.floor(c.x / CELL)},${Math.floor(c.z / CELL)}`;   // buildings stay separate: the stage finder looks for them
    if (!cells.has(key)) cells.set(key, { building, parts: [] });
    cells.get(key).parts.push(g);
  });
  box.min.x = -9; box.max.x = 9;                   // fights stay on the main street, not in the alleys behind it
  // the stage finder recognises buildings by "wood" in the material name
  const lamps = src.clone(); lamps.name = 'ww_wood'; lamps.emissiveMap = glowMap(src.map);
  const ground = lamps.clone(); ground.name = 'ww_ground'; ground.color.setScalar(0.74);   // the game's daylight is stronger than Blender's: keeps the sand from burning out
  for (const { building, parts } of cells.values()) group.add(new THREE.Mesh(parts.length > 1 ? mergeGeometries(parts) : parts[0], building ? lamps : ground));
  return { group, box, unit: 1, groundY: 0, balconies, lamps: [lamps, ground] };
}

/** White where the palette is window or lantern glass, black elsewhere. */
function glowMap(map) {
  const c = document.createElement('canvas'); c.width = map.image.width; c.height = map.image.height;
  const g = c.getContext('2d'); g.drawImage(map.image, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height), want = GLOW.map(h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)));
  for (let i = 0; i < d.data.length; i += 4) {
    const on = want.some(w => w.every((v, k) => Math.abs(v - d.data[i + k]) < 3));
    d.data[i] = d.data[i + 1] = d.data[i + 2] = on ? 255 : 0; d.data[i + 3] = 255;
  }
  g.putImageData(d, 0, 0);
  const t = map.clone(); t.source = new THREE.Source(c); t.needsUpdate = true; return t;
}

/** Which building part a ray hit: here a part = one palette colour on one building (the old town has a mesh per part). */
export const partKey = h => h.uv ? `${h.object.id}:${Math.floor(h.uv.x * 8)},${Math.floor(h.uv.y * 8)}` : h.object;
