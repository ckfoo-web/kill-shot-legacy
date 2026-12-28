// =====================================================================
//  Where the in-game display (hearts, timer, bullets, buttons...) covers the picture, so that nothing the player
//  has to shoot or watch is placed behind it. Used for outlaw / civilian spots, barrels, pickups and bosses.
//  If you move or resize a part of the display in hud.js, update its box here.
// =====================================================================
import * as THREE from 'three';
import { stage, STAGE_W, STAGE_H, HUD_ZOOM } from './stage.js';

/** Boxes in picture pixels: [left, top, right, bottom]. `bossBar`: include the boss's name and health bar. */
export function hudBoxes(bossBar = false) {
  const z = HUD_ZOOM, b = stage.ui * z, W = STAGE_W, H = STAGE_H;         // the round buttons also grow on phones (stage.ui)
  const boxes = [
    [0, 0, 262 * z, 130 * z],                                            // lives + score
    [W / 2 - 78 * z, 0, W / 2 + 78 * z, 108 * z],                        // timer
    [W - 226 * z, 0, W, 168 * z],                                        // area, outlaws left, combo
    [0, H - 44 * z - 110 * b, 44 * z + 110 * b, H],                      // cover / fire button
    [W / 2 - 174 * z, H - 158 * z, W / 2 + 174 * z, H],                  // weapon name + bullets
    [W - 160 * b, H - 208 * b, W, H],                                    // weapon buttons
  ];
  if (bossBar) boxes.push([W / 2 - 328 * z, 108 * z, W / 2 + 328 * z, 198 * z]);
  return boxes;
}

/** Test for one camera view: is something standing at `p` fully inside the picture and clear of the display?
 *  Sizes in metres: half = half its width, lo..hi = the part of its height that must be clear. */
export function hudClear(cam, unit) {
  cam.updateMatrixWorld();
  const side = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion), v = new THREE.Vector3();
  const plain = hudBoxes(), withBar = hudBoxes(true), edge = 24, pad = 12;   // px kept free at the picture's edges / around the display
  return (p, { half = 0.35, lo = 0.3, hi = 1.95, bossBar = false } = {}) => {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const h of [lo, hi]) for (const s of [-half, half]) {
      v.copy(p).addScaledVector(side, s * unit); v.y += h * unit; v.project(cam);
      if (v.z > 1) return false;
      const x = (v.x + 1) / 2 * STAGE_W, y = (1 - v.y) / 2 * STAGE_H;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    if (x0 < edge || x1 > STAGE_W - edge || y0 < edge || y1 > STAGE_H - edge) return false;
    return !(bossBar ? withBar : plain).some(b => x0 < b[2] + pad && x1 > b[0] - pad && y0 < b[3] + pad && y1 > b[1] - pad);
  };
}
