// =====================================================================
//  Stage: the game picture is always 2400 x 1080. Everything you see (3D view, HUD, menus) sits inside #stage,
//  which is scaled as one piece to fit the window; the rest of the window stays black.
//  In the styles, sizes that follow the picture use cqw / cqh (1% of the stage's width / height), not vw / vh.
// =====================================================================
export const STAGE_W = 2400, STAGE_H = 1080;
export const VIEW_ZOOM = 1.44;   // how much closer the 3D view is: town, outlaws, gun (1 = original)
export const MENU_ZOOM = 1.2;    // size of the menus, pop-ups and result screen
export const HUD_ZOOM = 1.56;    // size of the in-game display: hearts, score, timer, bullets, buttons, crosshair
export const stage = { el: document.getElementById('stage'), fit: 1, ui: 1, left: 0, top: 0 };

function fitStage() {
  const fit = stage.fit = Math.min(innerWidth / STAGE_W, innerHeight / STAGE_H);
  stage.left = (innerWidth - STAGE_W * fit) / 2; stage.top = (innerHeight - STAGE_H * fit) / 2;
  stage.ui = Math.max(1, Math.min(1.7, 0.6 / fit));             // small screens (phones): bigger buttons and pop-ups
  stage.el.style.setProperty('--ui', stage.ui);
  stage.el.style.setProperty('--pop', stage.ui * MENU_ZOOM);
  stage.el.style.setProperty('--view', MENU_ZOOM); stage.el.style.setProperty('--hud', HUD_ZOOM);
  stage.el.style.transform = `translate(${stage.left}px, ${stage.top}px) scale(${fit})`;
}
addEventListener('resize', fitStage); fitStage();

/** Mouse / touch position in the window -> aim on the picture: -1..1 both ways, stopping at its edges. */
export function toAim(x, y) {
  const c = v => Math.max(-1, Math.min(1, v));
  return { x: c((x - stage.left) / (STAGE_W * stage.fit) * 2 - 1), y: c(1 - (y - stage.top) / (STAGE_H * stage.fit) * 2) };
}
