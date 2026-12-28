// =====================================================================
//  The wooden weapon crate an outlaw drops (WeaponDrop in enemies.js).
//  models/weapon_crate.glb is made by _asset/blender_crate/build_crate.py: 'Crate' (hollow box) with 'Lid' (turns on its back edge).
// =====================================================================
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

let proto = null;
/** Load the model. If it fails, weapon drops fall back to a plain box. */
export function loadCrate() {
  return new GLTFLoader().loadAsync('models/weapon_crate.glb').then(g => {
    g.scene.traverse(o => {
      if (!o.isMesh) return;
      const steel = o.material.name === 'Crate_Steel', paint = o.material.name === 'Crate_Paint';
      o.material = new THREE.MeshStandardMaterial({ name: o.material.name, vertexColors: true, roughness: steel ? 0.45 : 0.8, metalness: steel ? 0.2 : 0,
        emissive: paint ? 0x6a5210 : steel ? 0x15171a : 0x24140a });                     // a little light of its own, so it reads at night
      o.castShadow = true;
    });
    proto = g.scene;
  }).catch(e => console.warn('[crate] not loaded, using the plain box', e));
}
/** A new crate, 0.5 m wide with its middle at 0 and its front toward +Z, or null if the model did not load. */
export const crateModel = () => proto?.clone() ?? null;
