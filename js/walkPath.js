// A walk from A to B, optionally through one point on the way (a doorway). Used by outlaws and townswomen.
import * as THREE from 'three';
const tmp = new THREE.Vector3();
/** Length of the walk. */
export const walkLength = (from, via, to) => via ? from.distanceTo(via) + via.distanceTo(to) : from.distanceTo(to);
/** Position at k = 0..1 into `out`; returns the direction he is facing (yaw). */
export function walkAt(from, via, to, k, out) {
  let a = from, b = to, t = k;
  if (via) { const l1 = from.distanceTo(via), s = l1 / (l1 + via.distanceTo(to)); if (k < s) { b = via; t = k / s; } else { a = via; t = (k - s) / (1 - s); } }
  out.lerpVectors(a, b, t); tmp.subVectors(b, a);
  return Math.atan2(tmp.x, tmp.z);
}
