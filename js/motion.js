// =====================================================================
//  Motion — small helpers for the rigged characters (js/posse.js, js/bosses.js).
// =====================================================================
import * as THREE from 'three';

/** Metres a character covers in one loop of a walk / run clip (model facing +Z), read from how fast the standing foot
 *  slides back. Playing the clip by distance / stride keeps the boots from skating. The model is left in its rest pose. */
export function strideOf(scene, clip, feet = ['Foot_L', 'Foot_R']) {
  const bones = feet.map(n => scene.getObjectByName(n)); if (!clip || bones.some(b => !b)) return 0;
  const mixer = new THREE.AnimationMixer(scene), N = 40, v = new THREE.Vector3(), pos = [];
  mixer.clipAction(clip).play();
  for (let i = 0; i <= N; i++) { mixer.setTime(clip.duration * i / N * 0.9999); scene.updateMatrixWorld(true); pos.push(bones.map(b => b.getWorldPosition(v).toArray())); }
  mixer.stopAllAction(); mixer.uncacheRoot(scene); scene.updateMatrixWorld(true);
  let sum = 0, n = 0;
  for (let f = 0; f < 2; f++) {
    const low = Math.min(...pos.map(p => p[f][1])), high = Math.max(...pos.map(p => p[f][1]));
    for (let i = 0; i < N; i++) {
      const back = pos[i][f][2] - pos[i + 1][f][2];
      if (back > 0 && Math.max(pos[i][f][1], pos[i + 1][f][1]) < low + (high - low) * 0.25) { sum += back; n++; }
    }
  }
  return n ? sum / n * N : 0;
}

/** Reads one clip at any time: turns of every bone and the position of the hips. */
export function clipReader(clip) {
  const turns = {}; let hips = null;
  for (const t of clip.tracks) {
    const [bone, what] = t.name.split('.');
    if (what === 'quaternion') turns[bone] = t.createInterpolant(); else if (what === 'position' && bone === 'Hips') hips = t.createInterpolant();
  }
  return { duration: clip.duration,
    turn: (bone, t, out) => turns[bone] ? out.fromArray(turns[bone].evaluate(t)) : out,
    hips: (t, out) => hips ? out.fromArray(hips.evaluate(t)) : out };
}
