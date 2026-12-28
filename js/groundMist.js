// =====================================================================
//  Ground mist: a few small patches of dust that drift along the street,
//  slowly fading in and out. Decoration only (nothing can hit it, and it
//  stays low so it never hides an outlaw). Change the numbers in MIST.
// =====================================================================
import * as THREE from 'three';

export const MIST = {
  patches: 5,               // how many can be around at once
  fadeIn: 3, hold: [2, 4], fadeOut: 4,   // seconds
  gap: [0.3, 2],            // wait before a patch comes back somewhere else
  opacity: 0.8,             // at its thickest
  width: [2.2, 3.6], height: [1.0, 1.6],   // metres, per puff (a patch is 4 puffs)
  distance: [4.5, 14],      // metres from the player
  wind: 0.22,               // metres per second
};
const rnd = ([a, b]) => a + Math.random() * (b - a);
const smooth = k => k * k * (3 - 2 * k);
const DOWN = new THREE.Vector3(0, -1, 0), UP = new THREE.Vector3(0, 1, 0);

/** Wispy dust: many soft blobs, thick near the bottom, faded to nothing at every edge (so it never shows a hard line on the ground). */
function dustTexture(seed) {
  const W = 256, H = 128, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
  let r = seed; const rand = () => (r = (r * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 46; i++) {
    const x = W * (0.14 + 0.72 * rand()), y = H * (0.86 - 0.62 * Math.pow(rand(), 1.7)), s = H * (0.1 + 0.2 * rand());
    const gr = g.createRadialGradient(x, y, 0, x, y, s), a = 0.22 + 0.3 * rand();
    gr.addColorStop(0, `rgba(255,255,255,${a})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(x - s, y - s, s * 2, s * 2);
  }
  g.globalCompositeOperation = 'destination-in';
  for (const [x0, y0, x1, y1, stops] of [[0, 0, W, 0, [0, 1, 1, 0]], [0, 0, 0, H, [0, 1, 1, 0]]]) {
    const gr = g.createLinearGradient(x0, y0, x1, y1), at = x1 ? [0, 0.3, 0.7, 1] : [0, 0.55, 0.72, 1];
    at.forEach((o, i) => gr.addColorStop(o, `rgba(0,0,0,${stops[i]})`)); g.fillStyle = gr; g.fillRect(0, 0, W, H);
  }
  return new THREE.CanvasTexture(c);
}

export class GroundMist {
  constructor({ scene, camera, cityMeshes, unit }) {
    Object.assign(this, { scene, camera, cityMeshes, unit });
    this.ray = new THREE.Raycaster(); this.ray.firstHitOnly = true;
    this.color = new THREE.Color(0xffffff); this.strength = 1;
    const maps = [dustTexture(41), dustTexture(977), dustTexture(5381)];
    this.patches = Array.from({ length: MIST.patches }, (_, i) => {
      const puffs = Array.from({ length: 4 }, (_, j) => {
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: maps[(i + j) % 3], transparent: true, depthWrite: false, opacity: 0 }));
        s.center.set(0.5, 0.16); s.renderOrder = 2; s.visible = false; s.raycast = () => {}; scene.add(s);
        return { s, w: 1, h: 1, a: 1 };
      });
      return { puffs, on: false, wait: i * 1.1, t: 0, hold: 3, drift: new THREE.Vector3() };
    });
  }
  setLook({ color, strength }) { this.color.set(color); this.strength = strength; }

  /** A clear bit of street in front of the camera, away from walls and from the other patches. */
  findSpot() {
    const u = this.unit, cam = this.camera, ray = this.ray;
    ray.set(cam.position, DOWN); ray.far = 8 * u;
    const below = ray.intersectObjects(this.cityMeshes, false)[0]; if (!below) return null;
    const street = below.point.y;
    ray.setFromCamera(new THREE.Vector2(Math.random() * 1.8 - 0.9, -0.05 - Math.random() * 0.7), cam); ray.far = MIST.distance[1] * u;
    const h = ray.intersectObjects(this.cityMeshes, false)[0];
    if (!h?.face || h.distance < MIST.distance[0] * u) return null;
    if (Math.abs(h.face.normal.clone().transformDirection(h.object.matrixWorld).y) < 0.9) return null;
    if (Math.abs(h.point.y - street) > 0.22 * u) return null;            // the street, not a porch, roof or crate top
    if (this.patches.some(p => p.on && p.at.distanceTo(h.point) < 3 * u)) return null;
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2; ray.set(h.point.clone().addScaledVector(UP, 0.4 * u), new THREE.Vector3(Math.cos(a), 0, Math.sin(a))); ray.far = 0.9 * u;
      if (ray.intersectObjects(this.cityMeshes, false)[0]) return null;
    }
    return h.point.clone();
  }
  start(p, at) {
    const u = this.unit, right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion).setY(0).normalize(), ahead = new THREE.Vector3().crossVectors(UP, right);
    p.on = true; p.t = 0; p.hold = rnd(MIST.hold); p.at = at;
    p.drift.copy(right).multiplyScalar((Math.random() < 0.8 ? 1 : -1) * MIST.wind * (0.7 + Math.random() * 0.6) * u);
    p.puffs.forEach((q, i) => {
      q.w = rnd(MIST.width) * u; q.h = rnd(MIST.height) * u * (i ? 0.85 : 1); q.a = 0.6 + Math.random() * 0.4;
      const pos = at.clone().addScaledVector(right, (i - 1.5) * 0.75 * u + (Math.random() - 0.5) * 0.5 * u).addScaledVector(ahead, (Math.random() - 0.5) * 1.4 * u);
      this.ray.set(pos.clone().addScaledVector(UP, 0.5 * u), DOWN); this.ray.far = u;     // each puff sits on its own bit of ground
      const f = this.ray.intersectObjects(this.cityMeshes, false)[0]; if (f) pos.y = f.point.y;
      q.s.position.copy(pos); q.s.material.color.copy(this.color); q.s.visible = true;
    });
  }
  update(dt) {
    if (this.enabled === false) return;                                  // indoors
    for (const p of this.patches) {
      if (!p.on) { if ((p.wait -= dt) <= 0) { let at = null; for (let i = 0; i < 4 && !at; i++) at = this.findSpot(); if (at) this.start(p, at); else p.wait = 0.15; } continue; }
      p.t += dt;
      const end = MIST.fadeIn + p.hold, life = end + MIST.fadeOut;
      if (p.t >= life) { p.on = false; p.wait = rnd(MIST.gap); for (const q of p.puffs) q.s.visible = false; continue; }
      const f = p.t < MIST.fadeIn ? smooth(p.t / MIST.fadeIn) : p.t < end ? 1 : 1 - smooth((p.t - end) / MIST.fadeOut);
      const near = THREE.MathUtils.clamp((p.at.distanceTo(this.camera.position) / this.unit - 2) / 3, 0, 1);   // thins out as you walk through it
      const grow = 0.8 + 0.45 * p.t / life;
      for (const q of p.puffs) {
        q.s.position.addScaledVector(p.drift, dt); q.s.scale.set(q.w * grow, q.h * grow, 1);
        q.s.material.opacity = f * q.a * near * MIST.opacity * this.strength;
      }
    }
  }
  /** Start again (new look, or the camera jumped to another street). */
  reset() { this.patches.forEach((p, i) => { p.on = false; p.wait = i * 0.9; for (const q of p.puffs) q.s.visible = false; }); }
}
