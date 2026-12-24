// =====================================================================
//  HUD: lives + score (top-left), timer (top-centre), area / outlaws /
//  combo (top-right), weapon wheel (bottom-right), ammo (bottom-centre),
//  cover pedal (bottom-left), Crisis Sight edge warning, score pop-ups,
//  wave / area banners.
// =====================================================================
import * as THREE from 'three';
import { WEAPON_ORDER, WEAPONS, SCORE, PLAYER } from './config.js';
import { BOSS } from './bossData.js';

const UI = '_asset/ui/';
const clamp01 = v => Math.max(0, Math.min(1, v));
const DISPLAY_NAME = { handgun: 'Hand Gun', mg: 'Machine Gun', shotgun: 'Shotgun', grenade: 'Grenade Launcher' };

// Weapon wheel geometry, measured from the 1280x800 mockup: a ring centred just past the bottom-right
// corner; the active weapon sits on the ring up-left of the centre, the next weapon below it, the
// previous one above. Switching rotates the ring so the icons slide along it.
const WHEEL = {
  right: -36, bottom: -20,        // ring centre, px beyond the bottom-right corner
  R: 190,                         // ring radius
  activeAngle: 224,               // degrees (screen space, y down): where the active weapon sits
  step: 33,                       // degrees between neighbouring weapons
  big: 108, small: 76,            // circle diameters: active / others
};

const CSS = `
#hud { position:fixed; inset:0; pointer-events:none; color:#f6f1e8; text-shadow:0 2px 4px rgba(0,0,0,.85), 0 0 2px rgba(0,0,0,.6);
  font-family:'Cinzel',Georgia,serif; font-weight:700; }
#hud .lbl { letter-spacing:.04em; }
/* ---- top-left: lives + score ---- */
#hud .tl { position:absolute; left:clamp(14px,3.4vw,44px); top:clamp(10px,3.6vh,30px); }
#hud .tl .lbl { font-size:clamp(15px,1.75vw,23px); line-height:1; }
#hud .hearts { display:flex; gap:clamp(2px,.35vw,5px); margin:6px 0 4px; }
#hud .hearts i { width:clamp(24px,2.7vw,35px); aspect-ratio:96/84; background:url('${UI}heart_empty.png') center / contain no-repeat;
  filter:drop-shadow(0 2px 3px rgba(0,0,0,.6)); }
#hud .hearts i.on { background-image:url('${UI}heart_full.png'); }
#hud .hearts i.lost { animation:heartLost .5s ease-out; }
@keyframes heartLost { 0% { transform:scale(1.5); filter:brightness(2) drop-shadow(0 0 8px #f33); } 100% { transform:scale(1); } }
#hud .scoreline { font-size:clamp(17px,2.05vw,27px); line-height:1.1; white-space:nowrap; }
#hud .scoreline .score { margin-left:.25em; }
/* ---- top-centre: timer ---- */
#hud .tc { position:absolute; top:clamp(8px,3.2vh,28px); left:50%; transform:translateX(-50%); text-align:center; line-height:1; }
#hud .tc .lbl { font-size:clamp(14px,1.7vw,22px); }
#hud .timer { font-size:clamp(34px,4.4vw,58px); letter-spacing:.02em; margin-top:2px; }
#hud .timer.low { color:#ff4a3a; animation:hudpulse .5s infinite alternate; }
/* ---- top-right: area, outlaws, combo ---- */
#hud .tr { position:absolute; right:clamp(14px,3.4vw,44px); top:clamp(12px,4.4vh,38px); text-align:right; line-height:1.15; }
#hud .area { font-size:clamp(13px,1.6vw,21px); }
#hud .left { font-size:clamp(16px,2.15vw,28px); min-height:1.15em; }
#hud .combo { margin-top:clamp(14px,2.6vh,24px); transition:transform .1s; transform-origin:right center; }
#hud .combo .x { font-size:clamp(20px,2.4vw,32px); color:#ffd860; }
#hud .combo .bar { width:120px; height:6px; background:rgba(0,0,0,.45); border:1px solid rgba(255,255,255,.4); border-radius:4px; overflow:hidden; margin-left:auto; }
#hud .combo .bar i { display:block; height:100%; background:linear-gradient(90deg,#ffb030,#ffe680); }
#hud .best { font-size:12px; opacity:.8; margin-top:4px; }
/* ---- bottom-centre: ammo ---- */
#hud .ammo { position:absolute; bottom:clamp(10px,2.2vh,22px); left:50%; transform:translateX(-50%); text-align:center; white-space:nowrap; }
#hud .ammo .wname { font-size:clamp(17px,1.95vw,26px); margin-bottom:6px; }
#hud .ammo .pips { color:#f4c35a; font-size:26px; display:flex; justify-content:center; align-items:center; gap:5px; min-height:48px;
  padding:4px 80px; background:url('${UI}ammo_band.png') center 58% / 100% 54% no-repeat; }   /* thin band behind the lower body of the bullets */
/* one bullet image per round in the magazine; fired rounds stay as dim grey ghosts */
#hud .ammo .pips i { width:19px; height:48px; background:url('${UI}bullet.png') center / contain no-repeat; filter:drop-shadow(0 2px 2px rgba(0,0,0,.75)); transition:opacity .12s; }
/* per-weapon round image (width keeps each image's own proportions at 48 px tall) */
#hud .ammo .pips.mg { gap:2px; }
#hud .ammo .pips.mg i { width:9px; background-image:url('${UI}ammo_mg.png'); }
#hud .ammo .pips.shotgun i { width:17px; background-image:url('${UI}ammo_shotgun.png'); }
#hud .ammo .pips.grenade i { width:19px; background-image:url('${UI}ammo_grenade.png'); }
#hud .ammo .pips i.spent { opacity:.4; filter:grayscale(1) brightness(.75); }
#hud .ammo.shake .pips i { filter:sepia(1) saturate(8) hue-rotate(-40deg) drop-shadow(0 0 6px rgba(255,40,20,.9)); }
#hud .ammo .rsv { font-size:clamp(13px,1.45vw,19px); margin-top:6px; }
#hud .ammo .status { font-size:13px; color:#ffd860; height:16px; }
/* ---- bottom-left: cover / fire pedal ---- */
/* same size as the orange active weapon circle (both scale with --ws on small screens).
   COVER image while ducked; the FIRE! image fades in on top while popped out. */
#hud .pedal { position:absolute; left:clamp(14px,3.4vw,44px); bottom:clamp(14px,3.4vh,40px);
  width:calc(${WHEEL.big}px * var(--ws,1)); height:calc(${WHEEL.big}px * var(--ws,1)); border-radius:50%;
  pointer-events:auto; touch-action:none; user-select:none;
  filter:drop-shadow(0 3px 8px rgba(0,0,0,.5)); transition:transform .12s; }
#hud .pedal::before, #hud .pedal::after { content:''; position:absolute; inset:0; background:center / contain no-repeat; transition:opacity .1s; }
#hud .pedal::before { background-image:url('${UI}pedal_cover.png'); }
#hud .pedal::after { background-image:url('${UI}pedal_fire.png'); opacity:0; }
#hud .pedal.fire::before { opacity:0; } #hud .pedal.fire::after { opacity:1; }
#hud .pedal.on { transform:scale(1.05); }
/* ---- bottom-right: weapon wheel ---- */
/* sizes and positions are set from JS in real pixels (no CSS scale transform), so the images stay sharp */
#hud .wheel { position:absolute; width:0; height:0; }
#hud .wheel .ring { position:absolute; border-radius:50%;
  border:2px solid rgba(255,255,255,.6); box-sizing:border-box; box-shadow:0 0 4px rgba(0,0,0,.35); }
#hud .wi { position:absolute; --sz:${WHEEL.small}px; width:var(--sz); height:var(--sz); border-radius:50%; pointer-events:auto; touch-action:none;
  cursor:pointer; display:flex; flex-direction:column; align-items:center; justify-content:center; }
#hud .wi .bg { position:absolute; inset:0; border-radius:50%; background:center / 100% 100% no-repeat; }
#hud .wi .bg.void { background:rgba(0,0,0,.42); box-shadow:inset 0 0 0 1px rgba(255,255,255,.15); }
#hud .wi .bg.own { background-image:url('${UI}wheel_owned.png'); }
#hud .wi .bg.act { background-image:url('${UI}wheel_active.png'); filter:drop-shadow(0 3px 8px rgba(0,0,0,.5)); }
#hud .wi .ic { position:relative; width:56%; aspect-ratio:192/126; background:center / contain no-repeat; filter:drop-shadow(0 1px 2px rgba(0,0,0,.5)); }
#hud .wi .amt { position:relative; font:700 calc(var(--sz) * .145)/1 Roboto,'Segoe UI',Arial,sans-serif; color:#fff; margin-top:calc(var(--sz) * .05); letter-spacing:0; }
#hud .wi.inf .amt { font-size:calc(var(--sz) * .28); line-height:.8; margin-top:calc(var(--sz) * .02); }
#hud .wi.dead .ic { opacity:.45; }
#hud .wi.got .bg:last-of-type { animation:slotGot .6s ease-out 2; }
@keyframes slotGot { 0%,100% { box-shadow:none; } 40% { box-shadow:0 0 0 4px #ffe680, 0 0 22px #ffd040; } }
/* ---- banners: dark band across the screen (AREA CLEAR, WAVE x/y, MOVE UP!) ---- */
#hud .banner { position:absolute; left:0; right:0; top:50%; transform:translateY(-50%); text-align:center; opacity:0; transition:opacity .25s;
  padding:clamp(16px,4.6vh,44px) 16px clamp(18px,5vh,46px); background:url('${UI}banner_band.png') center / 100% 100% no-repeat; text-shadow:none; }
/* brushed-steel lettering: fine horizontal brush lines + a few diagonal scratches over a chrome gradient
   (bright top, dark horizon line through the middle, bright bottom), clipped to the text; then a dark
   rim and a stacked bevel shadow so it reads as a thick metal plate */
#hud .banner .title { font:400 clamp(56px,9.8vw,132px)/1 'Rye','Cinzel',Georgia,serif; letter-spacing:.04em;
  background:
    repeating-linear-gradient(0deg, rgba(255,255,255,0) 0 1px, rgba(255,255,255,.22) 1px 2px, rgba(0,0,0,.10) 2px 3px, rgba(255,255,255,0) 3px 4px),
    repeating-linear-gradient(112deg, rgba(255,255,255,0) 0 31px, rgba(255,255,255,.35) 31px 32px, rgba(255,255,255,0) 32px 67px, rgba(0,0,0,.18) 67px 68px, rgba(255,255,255,0) 68px 97px),
    linear-gradient(180deg, #ffffff 0%, #e4e7ea 22%, #b9bec4 40%, #6c727a 50%, #9aa0a7 56%, #d3d7db 74%, #f6f7f8 92%, #c9cdd1 100%);
  -webkit-background-clip:text; background-clip:text; color:transparent;
  -webkit-text-stroke:1px rgba(30,30,34,.85);
  filter:drop-shadow(0 1px 0 #f4f4f4) drop-shadow(0 2px 0 #4a4d52) drop-shadow(0 3px 0 #2e3034) drop-shadow(0 6px 8px rgba(0,0,0,.65)); }
#hud .banner .title .fb { font-family:'Rye',Georgia,serif; font-size:.82em; }
#hud .banner hr { width:min(480px,72vw); height:2px; margin:clamp(10px,2.2vh,20px) auto; border:0; background:linear-gradient(90deg,rgba(255,255,255,0),#fff 20%,#fff 80%,rgba(255,255,255,0)); }
#hud .banner .sub { font:italic 500 clamp(14px,1.45vw,19px)/1.45 Roboto,'Segoe UI',Arial,sans-serif; color:#fff; text-shadow:0 1px 3px rgba(0,0,0,.7); }
#hud .banner.nosub hr, #hud .banner.nosub .sub { display:none; }
#hud .banner > * { position:relative; }
#hud .banner .sub .fb { font-family:'Rye',Georgia,serif; }
/* boss warning: red strobe over the band, big red second line */
#hud .banner.warn::before { content:''; position:absolute; inset:0; background:linear-gradient(90deg,rgba(190,10,0,0),rgba(190,10,0,.55) 20%,rgba(190,10,0,.55) 80%,rgba(190,10,0,0));
  animation:warnStrobe .3s steps(2,jump-none) infinite; }
#hud .banner.warn .sub { font:400 clamp(26px,3.8vw,50px)/1.1 'Rye',Georgia,serif; color:#ff3a26; letter-spacing:.06em;
  text-shadow:0 0 14px rgba(255,40,20,.85), 0 2px 4px #000; }
@keyframes warnStrobe { 0% { opacity:1 } 100% { opacity:.15 } }
/* boss name card: smaller title so long names fit */
#hud .banner.boss .title { font-size:clamp(38px,6.2vw,88px); }
#hud .banner.boss .sub { font-size:clamp(15px,1.7vw,22px); letter-spacing:.12em; text-transform:uppercase; font-style:normal; color:#ffd8a0; }
/* ---- boss health: name + segmented bar under the timer (green -> yellow -> red) ---- */
#hud .boss { position:absolute; top:clamp(96px,14vh,130px); left:50%; transform:translateX(-50%); width:min(640px,66vw); text-align:center;
  opacity:0; transition:opacity .35s; }
#hud .boss.on { opacity:1; }
#hud .boss .bname { font:400 clamp(17px,2.2vw,30px)/1 'Rye',Georgia,serif; letter-spacing:.06em; color:#ffe2a8; margin-bottom:6px; }
#hud .boss .bname .fb { font-family:'Rye',Georgia,serif; font-size:.85em; }
#hud .boss .bbar { display:flex; gap:3px; padding:4px 7px; background:rgba(10,6,4,.55); border:1px solid rgba(255,226,168,.55); border-radius:4px;
  box-shadow:0 2px 8px rgba(0,0,0,.5); }
#hud .boss .bbar i { flex:1; height:clamp(10px,1.5vh,15px); background:rgba(255,255,255,.08); transform:skewX(-16deg); position:relative; overflow:hidden; }
#hud .boss .bbar i b { position:absolute; left:0; top:0; bottom:0; background:var(--bc); box-shadow:inset 0 -3px 0 rgba(0,0,0,.28), inset 0 2px 0 rgba(255,255,255,.4); transition:width .12s; }
#hud .boss.g { --bc:linear-gradient(#8ef37a,#2e9e38); } #hud .boss.y { --bc:linear-gradient(#ffe878,#d89a18); } #hud .boss.r { --bc:linear-gradient(#ff8a6a,#c01c14); }
#hud .boss.r .bbar { animation:bossLow .5s ease-in-out infinite alternate; }
#hud .boss.hit .bbar { filter:brightness(1.9); }
@keyframes bossLow { from { box-shadow:0 0 0 rgba(255,40,20,0) } to { box-shadow:0 0 14px rgba(255,40,20,.85) } }
#hud .callout { position:absolute; top:21%; width:100%; text-align:center; font-size:clamp(18px,3vw,30px); color:#fff3d6; opacity:0; transition:opacity .2s; }
#hud .hint { position:absolute; bottom:clamp(140px,19vh,170px); width:100%; text-align:center; font:500 13px Roboto,'Segoe UI',Arial,sans-serif; opacity:.85; letter-spacing:.5px; }
#hud .pop { position:absolute; transform:translate(-50%,-50%); font-size:20px; color:#ffe680; white-space:nowrap; animation:hudpop .9s ease-out forwards; text-align:center; }
#hud .pop small { display:block; font-size:12px; color:#fff; }
#hud .pop.pickup { font-size:26px; color:#fff; text-shadow:0 0 10px rgba(255,210,80,.95), 0 2px 4px #000; animation-duration:1.4s; }
#hud .pop.pickup small { font-size:15px; color:#ffe680; letter-spacing:1px; }
#hud .pop.bad { font-size:28px; color:#ff5a48; text-shadow:0 0 10px rgba(255,40,20,.9), 0 2px 4px #000; animation-duration:1.6s; }
#hud .pop.bad small { font-size:15px; color:#fff; letter-spacing:1px; }
#hud .pop.good { font-size:22px; color:#9fe8ff; text-shadow:0 0 8px rgba(60,170,255,.9), 0 2px 4px #000; animation-duration:1.3s; }
/* Deadeye meter: a ring around the cover pedal that fills clockwise from the crosshair badge at the top.
   Full = "Press F to activate Deadeye" appears above; tapping the badge also activates it. */
#hud .deadeye { position:absolute; --dp:calc(9px * var(--ws,1));
  left:calc(clamp(14px,3.4vw,44px) - var(--dp)); bottom:calc(clamp(14px,3.4vh,40px) - var(--dp));
  width:calc(${WHEEL.big}px * var(--ws,1) + var(--dp) * 2); height:calc(${WHEEL.big}px * var(--ws,1) + var(--dp) * 2);
  pointer-events:none; }
#hud .deadeye svg { position:absolute; inset:0; width:100%; height:100%; transform:rotate(-90deg); overflow:visible; filter:drop-shadow(0 2px 4px rgba(0,0,0,.55)); }
#hud .deadeye .trk { fill:none; stroke:#5a3a22; stroke-width:5.5; }
#hud .deadeye .fil { fill:none; stroke:url(#deGrad); stroke-width:5.5; stroke-linecap:round; stroke-dasharray:0 100; transition:stroke-dasharray .25s; }
#hud .deadeye .ico { position:absolute; left:50%; top:calc(7px * var(--ws,1)); width:calc(24px * var(--ws,1)); height:calc(24px * var(--ws,1)); transform:translate(-50%,-50%);
  border-radius:50%; background:#fff; box-shadow:0 2px 6px rgba(0,0,0,.5); display:grid; place-items:center; pointer-events:auto; cursor:pointer; transition:transform .15s; }
#hud .deadeye .ico svg { position:static; width:72%; height:72%; transform:none; filter:none; }
/* text box runs from 6px off the screen edge to the same distance past the ring's centre, so the text is centred
   over the ring when it fits and starts at the screen edge (never cut off) when it doesn't */
#hud .deadeye .txt { position:absolute; --L:clamp(14px,3.4vw,44px); left:calc(6px - var(--L) + var(--dp)); width:calc(var(--L) * 2 + ${WHEEL.big}px * var(--ws,1) - 12px);
  bottom:calc(100% + 12px * var(--ws,1)); white-space:nowrap; text-align:center;
  font:italic 500 clamp(15px,1.5vw,22px)/1.05 'Segoe UI',Roboto,Arial,sans-serif; color:#fff; text-shadow:0 2px 6px rgba(0,0,0,.85);
  opacity:0; transition:opacity .2s; }
#hud .deadeye .txt b { display:block; font-size:1.45em; font-weight:500; }
#hud .deadeye.ready .txt { opacity:1; animation:deBob .8s ease-in-out infinite alternate; }
#hud .deadeye.ready .fil { filter:drop-shadow(0 0 5px rgba(255,211,90,.95)); }
#hud .deadeye.ready .ico { animation:dePulse .55s ease-in-out infinite alternate; }
#hud .deadeye.on .txt { opacity:1; }
#hud .deadeye.on .fil { stroke:#ffb347; filter:drop-shadow(0 0 7px rgba(255,140,30,.95)); }
#hud .deadeye.on .ico { background:#ffd35a; }
@keyframes dePulse { from { transform:translate(-50%,-50%) scale(1); box-shadow:0 0 0 rgba(255,211,90,0) } to { transform:translate(-50%,-50%) scale(1.12); box-shadow:0 0 16px rgba(255,211,90,.95) } }
@keyframes deBob { from { transform:translateY(0) } to { transform:translateY(-4px) } }
#cover-shade { position:fixed; inset:0; pointer-events:none; opacity:0; transition:opacity .15s;
  background:radial-gradient(ellipse at 50% 30%, rgba(0,0,0,0) 45%, rgba(20,10,4,.55) 100%); }
#cover-shade .lbl { position:absolute; top:27%; width:100%; text-align:center; color:#f6e7c8; font:700 18px 'Cinzel',Georgia,serif; letter-spacing:4px; text-shadow:0 2px 4px #000; opacity:.8; }
#crisis-edge { position:fixed; inset:0; pointer-events:none; opacity:0; box-shadow:inset 0 0 60px 18px rgba(255,30,20,.85); }
#xhair { position:fixed; left:0; top:0; width:0; height:0; pointer-events:none; z-index:5; transition:opacity .12s; }
#xhair i { position:absolute; background:#fff8e0; box-shadow:0 0 2px #000, 0 0 4px rgba(0,0,0,.6); border-radius:1px; }
#xhair .h { width:12px; height:2px; top:-1px; } #xhair .v { width:2px; height:12px; left:-1px; }
#xhair .dot { width:3px; height:3px; left:-1.5px; top:-1.5px; border-radius:50%; }
#xhair .hm { position:absolute; width:16px; height:2px; left:-8px; top:-1px; background:#fff; opacity:0; box-shadow:0 0 3px #000; }
#xhair.kill .hm { background:#ff4030; }
#hurt { position:fixed; inset:0; opacity:0; pointer-events:none;
  background:radial-gradient(ellipse at 50% 50%, rgba(180,0,0,0) 38%, rgba(190,10,0,.55) 72%, rgba(120,0,0,.92) 100%);
  box-shadow:inset 0 0 90px 30px rgba(220,20,10,.9); }
@keyframes hudpulse { from { opacity:1 } to { opacity:.45 } }
@keyframes hudpop { 0% { opacity:0; margin-top:0 } 12% { opacity:1 } 100% { opacity:0; margin-top:-46px } }
/* empty-magazine warning: shaking red ammo + pulsing RELOAD! badge */
#hud .ammo.shake { animation:ammoShake .3s linear; }
#hud .ammo.shake .pips, #hud .ammo.shake .wname { color:#ff3a2a; text-shadow:0 0 10px rgba(255,40,20,.9), 0 2px 4px #000; }
@keyframes ammoShake {
  0%,100% { transform:translateX(-50%) } 12% { transform:translateX(calc(-50% - 10px)) } 25% { transform:translateX(calc(-50% + 10px)) }
  38% { transform:translateX(calc(-50% - 8px)) } 52% { transform:translateX(calc(-50% + 7px)) } 66% { transform:translateX(calc(-50% - 5px)) }
  80% { transform:translateX(calc(-50% + 3px)) } 92% { transform:translateX(calc(-50% - 1px)) } }
#hud .reload-badge { position:absolute; left:50%; bottom:clamp(140px,19vh,170px); transform:translateX(-50%); padding:4px 18px; font-size:clamp(20px,2.4vw,30px);
  letter-spacing:4px; color:#fff; background:#c41a10; border:2px solid #ffd860; border-radius:6px;
  box-shadow:0 0 18px rgba(255,40,20,.8); opacity:0; visibility:hidden; }
#hud .reload-badge.on { visibility:visible; animation:reloadPulse .42s ease-in-out infinite alternate; }
@keyframes reloadPulse { from { opacity:.6; transform:translateX(-50%) scale(.92) } to { opacity:1; transform:translateX(-50%) scale(1.08) } }
@media (max-width:560px) {
  #hud .tc { top:56px; }
  #hud .boss { top:128px; width:82vw; }
  #hud .tr { top:10px; }
  #hud .combo .bar { width:80px; }
  #hud .ammo { bottom:112px; } #hud .ammo .pips { min-height:40px; gap:3px; padding:3px 46px; } #hud .ammo .pips i { width:16px; height:40px; }
  #hud .ammo .pips.mg { gap:1px; } #hud .ammo .pips.mg i { width:8px; } #hud .ammo .pips.shotgun i { width:14px; } #hud .ammo .pips.grenade i { width:16px; }
  #hud .ammo .wname { margin-bottom:4px; } #hud .ammo .rsv { margin-top:4px; }
  #hud .reload-badge, #hud .hint { bottom:220px; }
  #hud .hint { font-size:11px; padding:0 12px; box-sizing:border-box; }
}
`;

export class HUD {
  constructor(ctx) {
    this.ctx = ctx;
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    const root = this.root = document.getElementById('hud');
    root.innerHTML = `
      <div class="tl"><div class="lbl">Lives</div><div class="hearts"></div><div class="scoreline"><span class="lbl">Score</span><span class="score"></span></div></div>
      <div class="tc"><div class="lbl">Times</div><div class="timer"></div></div>
      <div class="tr"><div class="area"></div><div class="left"></div>
        <div class="combo"><div class="x"></div><div class="bar"><i></i></div></div><div class="best"></div></div>
      <div class="boss"><div class="bname"></div><div class="bbar"></div></div>
      <div class="callout"></div>
      <div class="banner"><div class="title"></div><hr><div class="sub"></div></div>
      <div class="hint"></div>
      <div class="reload-badge">RELOAD!</div>
      <div class="ammo"><div class="status"></div><div class="wname"></div><div class="pips"></div><div class="rsv"></div></div>
      <div class="pedal" role="button" aria-label="Cover"></div>
      <div class="wheel"><div class="ring"></div></div>
      <div class="pops"></div>`;
    // dynamic crosshair: 4 bars that bloom outward per shot + an X hit-marker
    this.xh = Object.assign(document.createElement('div'), { id: 'xhair', innerHTML:
      '<i class="h l"></i><i class="h r"></i><i class="v t"></i><i class="v b"></i><i class="dot"></i>' +
      '<span class="hm" style="transform:rotate(45deg)"></span><span class="hm" style="transform:rotate(-45deg)"></span>' });
    document.body.appendChild(this.xh);
    this.xhBars = [...this.xh.querySelectorAll('i')]; this.xhHM = [...this.xh.querySelectorAll('.hm')];
    this.bloomPx = 0; this.hmT = 1;
    const $ = s => root.querySelector(s);
    this.el = { hearts: $('.hearts'), area: $('.area'), timer: $('.timer'), score: $('.score'), left: $('.left'), best: $('.best'),
      combo: $('.combo'), comboX: $('.combo .x'), comboBar: $('.combo .bar i'), callout: $('.callout'),
      banner: $('.banner'), bTitle: $('.banner .title'), bSub: $('.banner .sub'),
      hint: $('.hint'), status: $('.ammo .status'), wname: $('.ammo .wname'), pips: $('.ammo .pips'), rsv: $('.ammo .rsv'),
      pedal: $('.pedal'), wheel: $('.wheel'), pops: $('.pops'), ammo: $('.ammo'), reload: $('.reload-badge'),
      boss: $('.boss'), bossName: $('.boss .bname'), bossBar: $('.boss .bbar') };
    this.bossSegs = [];
    for (let i = 0; i < BOSS.segments; i++) { const seg = document.createElement('i'); seg.appendChild(document.createElement('b')); this.el.bossBar.appendChild(seg); this.bossSegs.push(seg.firstChild); }
    this.shade = Object.assign(document.createElement('div'), { id: 'cover-shade', innerHTML: '<div class="lbl">IN COVER</div>' });
    this.edge = Object.assign(document.createElement('div'), { id: 'crisis-edge' });
    this.hurtEl = Object.assign(document.createElement('div'), { id: 'hurt' });
    document.body.append(this.shade, this.edge, this.hurtEl);
    // Deadeye meter
    this.touch = matchMedia('(pointer: coarse)').matches;
    this.deEl = Object.assign(document.createElement('div'), { className: 'deadeye', innerHTML:
      '<svg viewBox="0 0 100 100"><defs><linearGradient id="deGrad" x1="0" y1="0" x2="1" y2="1">' +
      '<stop offset="0" stop-color="#f2d21c"/><stop offset="1" stop-color="#e09a12"/></linearGradient></defs>' +
      '<circle class="trk" cx="50" cy="50" r="47"/><circle class="fil" cx="50" cy="50" r="47" pathLength="100"/></svg>' +
      '<div class="ico" role="button" aria-label="Deadeye"><svg viewBox="0 0 24 24" fill="none" stroke="#4a2c1a" stroke-width="2.2" stroke-linecap="round">' +
      '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.6"/><path d="M12 1.5v4M12 18.5v4M1.5 12h4M18.5 12h4"/></svg></div>' +
      `<div class="txt"><span>${this.touch ? 'Tap the sight to activate' : 'Press F to activate'}</span><b>Deadeye</b></div>` });
    root.appendChild(this.deEl); this.deFill = this.deEl.querySelector('.fil'); this.deTxt = this.deEl.querySelector('.txt span');
    this.deEl.querySelector('.ico').addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); ctx.deadeye?.activate(); });
    // hearts
    this.heartEls = [];
    for (let i = 0; i < PLAYER.maxLives; i++) { const h = document.createElement('i'); this.el.hearts.appendChild(h); this.heartEls.push(h); }
    this.shownLives = PLAYER.maxLives;
    // weapon wheel: one circle per weapon; tap / click one to switch to it
    this.wheelItems = {};
    for (const k of WEAPON_ORDER) {
      const b = document.createElement('div'); b.className = 'wi';
      b.innerHTML = `<i class="bg void"></i><i class="bg own"></i><i class="bg act"></i><b class="ic" style="background-image:url('${UI}icon_${k}.png')"></b><span class="amt"></span>`;
      b.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); ctx.player.selectWeapon(k, true); });
      this.el.wheel.appendChild(b);
      this.wheelItems[k] = { el: b, void: b.children[0], own: b.children[1], act: b.children[2], amt: b.children[4] };
    }
    this.wheelRot = WEAPON_ORDER.indexOf(ctx.player.current); this.wheelTarget = this.wheelRot; this.wheelCur = ctx.player.current;
    this.cache = new Map();
    this.edgeT = 0;
    const touch = matchMedia('(pointer: coarse)').matches;
    this.defaultHint = touch ? 'Hold the COVER pedal (or tap to latch) to pop out · tap to shoot · duck to reload'
      : 'Hold SPACE to pop out · click to shoot · release to duck & reload · RIGHT-CLICK / 1–4: weapons';
    this.hint(this.defaultHint, 0);
    this.wire(ctx.bus);
  }
  /** Empty magazine: 0.3 s horizontal shake with a red flash on the ammo counter. */
  ammoEmpty() {
    const a = this.el.ammo;
    a.classList.remove('shake'); void a.offsetWidth; a.classList.add('shake');   // restart the animation
    clearTimeout(this.shakeTO); this.shakeTO = setTimeout(() => a.classList.remove('shake'), 300);
  }
  set(key, el, prop, val) { if (this.cache.get(key) !== val) { this.cache.set(key, val); el[prop] = val; } }

  wire(bus) {
    bus.on('points', ({ pts, point, label }) => this.pop(point, `+${pts.toLocaleString()}`, label));
    bus.on('combo', () => { this.el.combo.style.transform = 'scale(1.25)'; setTimeout(() => this.el.combo.style.transform = '', 90); });
    bus.on('comboBroken', ({ reason, had }) => { if (had >= 3) this.callout(reason === 'MISS' ? `COMBO x${had} LOST — MISSED!` : `COMBO x${had} ENDED`, 900); });
    bus.on('playerHurt', ({ critical }) => this.damageFlash(critical ? 1 : 0.75));
    bus.on('waveStart', ({ wave, waves }) => {
      this.banner(`WAVE ${wave}/${waves}`, 'Draw!', 1100);
      // the controls hint covers part of the street; drop it once the player has had time to read it
      this.hintFade ??= setTimeout(() => { this.defaultHint = ''; this.el.hint.textContent = ''; }, 12000);
    });
    bus.on('bonus', ({ title, bonuses, big }) => {
      const lines = bonuses.filter(b => b.pts !== 0).map(b => b.label + (b.pts ? ` +${b.pts.toLocaleString()}` : '')).join('<br>');
      this.banner(title, lines, big ? 2500 : 1300);
    });
    bus.on('moveStart', () => this.banner('MOVE UP!', '', 1300));
    bus.on('bossIntro', () => {
      this.banner('WARNING!', 'BOSS APPROACHING<span class="fb">!</span>', 2400, 'warn');
      setTimeout(() => this.callout(`+${BOSS.introTime} SECONDS · RELOADED`, 1500), 700);
    });
    bus.on('bossStart', ({ data }) => {
      this.banner(data.title, data.subtitle, 1900, 'boss');
      this.el.bossName.innerHTML = data.title.replace(/[^A-Za-z0-9 ]/g, c => `<span class="fb">${c}</span>`);
    });
    bus.on('bossHit', () => { const b = this.el.boss; b.classList.add('hit'); clearTimeout(this.bossHitTO); this.bossHitTO = setTimeout(() => b.classList.remove('hit'), 90); });
    bus.on('bossDefeated', ({ boss }) => this.callout(`${boss.data.name.toUpperCase()} IS DOWN!`, 2200));
    bus.on('telegraph', () => { this.edgeT = 0.6; });
    bus.on('civilianAppear', () => this.callout('CIVILIAN! HOLD YOUR FIRE!', 1300));
    bus.on('civilianShot', ({ point, points }) => { this.pop(point, `-${points.toLocaleString()}`, 'CIVILIAN HIT! -1 LIFE', 'bad', 1600); this.callout('YOU SHOT A CIVILIAN!', 1500); });
    bus.on('civilianSaved', ({ point, points }) => this.pop(point, `+${points}`, 'CIVILIAN SAFE', 'good', 1300));
    bus.on('deadeyeReady', () => this.callout(this.touch ? 'DEADEYE READY! TAP THE SIGHT' : 'DEADEYE READY! PRESS F', 1400));
    bus.on('deadeyeStart', () => this.callout('DEADEYE!', 900));
    bus.on('perkTaken', ({ perk }) => this.callout(`${perk.name.toUpperCase()}!`, 1300));
    // weapon drop collected: "+6 SHELLS" over the crate, plus "SHOTGUN UNLOCKED!" the first time
    bus.on('healthPickup', ({ lives, point }) => {
      this.pop(point, lives ? '+1 LIFE' : 'LIVES FULL', 'HEALTH', 'pickup', 1400);
      if (lives) this.callout('+1 LIFE!', 1000);
    });
    bus.on('pickup', ({ weapon, amount, unlocked, label, point }) => {
      const name = WEAPONS[weapon].name;
      this.pop(point, amount ? `+${amount} ${label}` : `${name} AMMO FULL`, unlocked ? `${name} UNLOCKED!` : name, 'pickup', 1400);
      if (unlocked) this.callout(`${name} UNLOCKED!`, 1600);
      const s = this.wheelItems[weapon].el; s.classList.remove('got'); void s.offsetWidth; s.classList.add('got');
    });
  }

  /** Red damage vignette: fade in 0.05 s, hold a beat, fade out 0.3 s. */
  damageFlash(strength = 1) {
    const f = this.hurtEl;
    clearTimeout(this.hurtTimer);
    f.style.transition = 'opacity .05s ease-out'; f.style.opacity = strength;
    this.hurtTimer = setTimeout(() => { f.style.transition = 'opacity .3s ease-in'; f.style.opacity = 0; }, 60);
  }
  hint(text, ms = 1400) {
    this.el.hint.textContent = text;
    clearTimeout(this.hintTimer);
    if (ms) this.hintTimer = setTimeout(() => this.el.hint.textContent = this.defaultHint, ms);
  }
  /** Banner across the middle of the screen: silver western title, a rule, then the detail lines. */
  banner(text, sub = '', ms = 1400, cls = '') {
    const E = this.el;
    E.banner.classList.toggle('warn', cls === 'warn'); E.banner.classList.toggle('boss', cls === 'boss');
    // characters other than letters and digits (/ ! :) get their own style
    E.bTitle.innerHTML = String(text).replace(/[^A-Za-z0-9 ]/g, c => `<span class="fb">${c}</span>`); E.bSub.innerHTML = sub;
    E.banner.classList.toggle('nosub', !sub); E.banner.style.opacity = 1;
    clearTimeout(this.bannerTimer); this.bannerTimer = setTimeout(() => E.banner.style.opacity = 0, ms);
  }
  callout(text, ms = 900) {
    this.el.callout.textContent = text; this.el.callout.style.opacity = 1;
    clearTimeout(this.calloutTimer); this.calloutTimer = setTimeout(() => this.el.callout.style.opacity = 0, ms);
  }
  pop(point, text, sub, cls = '', ms = 950) {
    const v = point.clone().project(this.ctx.camera);
    if (v.z > 1) return;
    const d = document.createElement('div'); d.className = 'pop' + (cls ? ' ' + cls : '');
    d.style.left = `${(v.x + 1) / 2 * innerWidth}px`; d.style.top = `${(1 - v.y) / 2 * innerHeight}px`;
    d.innerHTML = text + (sub ? `<small>${sub}</small>` : '');
    this.el.pops.appendChild(d); setTimeout(() => d.remove(), ms);
  }

  /** Crosshair bloom: kick the bars outward; they shrink back during fire recovery. */
  crosshairBloom(px) { this.bloomPx = Math.min(40, this.bloomPx + px); }
  /** Hit-marker: white X on a hit, red X on a kill. */
  hitMarker(kill = false) { this.hmT = 0; this.xh.classList.toggle('kill', kill); }
  updateCrosshair(dt) {
    const p = this.ctx.player, a = p.aim;
    this.bloomPx *= Math.exp(-11 * dt);
    const gap = 6 + this.bloomPx;
    const [l, r, t, b] = this.xhBars;
    l.style.left = `${-gap - 12}px`; r.style.left = `${gap}px`; t.style.top = `${-gap - 12}px`; b.style.top = `${gap}px`;
    this.xh.style.transform = `translate(${(a.x + 1) / 2 * innerWidth}px, ${(1 - a.y) / 2 * innerHeight}px)`;
    this.xh.style.opacity = !p.enabled ? 0 : p.exposed ? 1 : 0.35;
    this.hmT += dt;
    const k = Math.max(0, 1 - this.hmT / 0.18);
    for (const h of this.xhHM) { h.style.opacity = k; h.style.width = `${16 + (1 - k) * 8}px`; h.style.left = `${-8 - (1 - k) * 4}px`; }
  }

  /**
   * Weapon wheel. Each weapon sits on the ring at activeAngle - step * d, where d is its slot distance
   * from the (animated) rotation: d = 0 active, +1 the next weapon (below), -1 the previous (above).
   * Switching to the next weapon turns the ring so every icon slides up along it and the one below
   * grows into the orange active circle.
   */
  updateWheel(dt) {
    const p = this.ctx.player, n = WEAPON_ORDER.length;
    if (p.current !== this.wheelCur) {
      let diff = ((WEAPON_ORDER.indexOf(p.current) - this.wheelTarget) % n + n) % n;   // 0..n-1 steps forward
      if (diff > n / 2) diff -= n;                                                     // jump the short way round
      this.wheelTarget += diff; this.wheelCur = p.current;
    }
    this.wheelRot += (this.wheelTarget - this.wheelRot) * (1 - Math.exp(-dt * 13));
    if (Math.abs(this.wheelTarget - this.wheelRot) < 0.002) this.wheelRot = this.wheelTarget;
    const ws = Math.max(0.6, Math.min(1, innerWidth / 1280, innerHeight / 800));
    if (this.cache.get('ws') !== ws) {
      this.cache.set('ws', ws); this.root.style.setProperty('--ws', ws);
      const W = this.el.wheel.style, ring = this.el.wheel.firstElementChild.style, R = Math.round(WHEEL.R * ws);
      W.right = `${Math.round(WHEEL.right * ws)}px`; W.bottom = `${Math.round(WHEEL.bottom * ws)}px`;
      Object.assign(ring, { left: `${-R}px`, top: `${-R}px`, width: `${2 * R}px`, height: `${2 * R}px` });
    }
    WEAPON_ORDER.forEach((k, i) => {
      const it = this.wheelItems[k], w = p.weapons[k];
      const d = (((i - this.wheelRot) + 1.5) % n + n) % n - 1.5;          // -1.5 .. 2.5
      const ad = Math.abs(d), near = Math.max(0, 1 - ad);
      const a = THREE.MathUtils.degToRad(WHEEL.activeAngle - WHEEL.step * d);
      // real layout size + whole-pixel position (a scale() transform would stretch the images and blur them)
      const size = Math.round((WHEEL.small + (WHEEL.big - WHEEL.small) * near) * ws);
      const x = Math.round(Math.cos(a) * WHEEL.R * ws - size / 2), y = Math.round(Math.sin(a) * WHEEL.R * ws - size / 2);
      const st = `${x},${y},${size}`;
      if (it.geo !== st) { it.geo = st; Object.assign(it.el.style, { left: `${x}px`, top: `${y}px` }); it.el.style.setProperty('--sz', `${size}px`); }
      it.el.style.opacity = Math.max(0, Math.min(1, 1 - (ad - 1.2) / 0.3)).toFixed(2);
      it.el.style.zIndex = Math.round(10 - ad * 2);
      // orange = active; grey = unlocked with ammo; clear black = locked or out of ammo
      const usable = w.unlocked && w.mag + w.reserve > 0;
      it.act.style.opacity = Math.max(0, 1 - ad * 1.6).toFixed(2);
      it.own.style.opacity = usable ? 1 : 0;
      it.void.style.opacity = usable ? 0 : 1;
      it.el.classList.toggle('dead', !usable && k !== p.current);
      it.el.classList.toggle('inf', w.reserve === Infinity);
      this.set('amt' + k, it.amt, 'textContent', !w.unlocked ? '' : w.reserve === Infinity ? '∞' : `${w.mag + w.reserve}/${w.def.maxAmmo}`);
    });
  }

  update(dt) {
    this.updateCrosshair(dt);
    const { player: p, score: s, encounter: n, enemies } = this.ctx;
    const E = this.el;
    // lives: full red hearts for remaining lives, empty frames for lost ones (a lost heart flashes)
    if (this.heartEls.length !== p.maxLives) {             // Iron Heart upgrade (or a new game) changed the maximum
      this.el.hearts.textContent = ''; this.heartEls = [];
      for (let i = 0; i < p.maxLives; i++) { const h = document.createElement('i'); this.el.hearts.appendChild(h); this.heartEls.push(h); }
      this.heartEls.forEach((h, i) => h.classList.toggle('on', i < p.lives)); this.shownLives = Math.min(p.lives, p.maxLives);
    }
    const de = this.ctx.deadeye;
    if (de) {
      this.set('deW', this.deFill.style, 'strokeDasharray', `${Math.round(de.charge * 100)} 100`);
      this.set('deC', this.deEl, 'className', 'deadeye' + (de.active ? ' on' : de.ready ? ' ready' : ''));
      this.set('deL', this.deTxt, 'textContent', de.active ? `${Math.ceil(de.t)}s left` : this.touch ? 'Tap the sight to activate' : 'Press F to activate');
    }
    const lives = Math.max(0, Math.min(p.lives, p.maxLives));
    if (lives !== this.shownLives) {
      this.heartEls.forEach((h, i) => {
        h.classList.toggle('on', i < lives);
        if (i >= lives && i < this.shownLives) { h.classList.remove('lost'); void h.offsetWidth; h.classList.add('lost'); }
      });
      this.shownLives = lives;
    }
    if (!this.heartsInit) { this.heartsInit = true; this.heartEls.forEach((h, i) => h.classList.toggle('on', i < lives)); }
    const bossStage = /^Boss_/.test(n.state);
    this.set('area', E.area, 'textContent', n.node ? `AREA ${n.node}` + (bossStage ? ' : BOSS' : n.wave >= 0 ? ` : WAVE ${n.wave + 1}/${n.waves}` : '') : '');
    // boss health bar
    const b = n.boss, showBoss = !!b && (n.state === 'Boss_Fight' || n.state === 'Boss_Down');
    this.set('bossOn', E.boss, 'className', showBoss ? `boss on ${b.frac > 0.6 ? 'g' : b.frac > 0.3 ? 'y' : 'r'}${E.boss.classList.contains('hit') ? ' hit' : ''}` : 'boss');
    if (showBoss) {
      const f = b.frac * this.bossSegs.length;
      this.bossSegs.forEach((seg, i) => this.set('bs' + i, seg.style, 'width', `${Math.round(clamp01(f - i) * 100)}%`));
    }
    this.set('timer', E.timer, 'textContent', s.timer.toFixed(1));
    E.timer.classList.toggle('low', s.timer < 10);
    this.set('score', E.score, 'textContent', s.score.toLocaleString());
    this.set('left', E.left, 'textContent', n.state === 'Engaged' ? `OUTLAWS LEFT : ${n.remaining}` : n.state === 'Boss_Fight' ? 'BOSS FIGHT' : '');
    this.set('best', E.best, 'textContent', s.bestStreak > 1 ? `BEST STREAK ${s.bestStreak}` : '');
    // combo
    const m = s.multiplier;
    E.combo.style.opacity = s.streak > 0 ? 1 : 0.35;
    this.set('combo', E.comboX, 'textContent', `x${m}${m >= SCORE.comboMax ? ' MAX' : ''}`);
    E.comboBar.style.width = `${Math.round(s.decayFrac * 100)}%`;
    // weapon / ammo
    const w = p.weapon, d = w.def;
    this.set('wname', E.wname, 'textContent', DISPLAY_NAME[p.current] ?? d.name);
    const pips = d.mag <= 30 ? '<i></i>'.repeat(w.mag) + '<i class="spent"></i>'.repeat(d.mag - w.mag) : `${w.mag}/${d.mag}`;   // MG's 30-round belt fits: its rounds are thin
    this.set('pipsKind', E.pips, 'className', 'pips ' + p.current);
    this.set('pips', E.pips, 'innerHTML', pips);
    this.set('rsv', E.rsv, 'textContent', w.reserve === Infinity ? 'RESERVE ∞' : `RESERVE ${w.reserve}`);
    let status = '';
    if (p.state === 'MOVING') status = 'ON THE MOVE';
    else if (p.reloading) status = 'RELOADING…';
    else if (w.mag === 0) status = p.inCover ? (w.reserve > 0 ? '' : 'OUT OF AMMO') : 'EMPTY — TAKE COVER!';
    this.set('status', E.status, 'textContent', status);
    E.reload.classList.toggle('on', p.enabled && w.mag === 0 && w.reserve > 0 && p.state !== 'MOVING');
    this.updateWheel(dt);
    // cover state
    const exposed = p.exposed;
    E.pedal.classList.toggle('on', exposed);
    E.pedal.classList.toggle('fire', exposed || p.pedalLatched);
    this.shade.style.opacity = p.inCover ? 1 : 0;
    // Crisis Sight edge warning: pulse while anyone is about to land a guaranteed shot
    const crit = p.enabled && (enemies.alive.some(e => e.threatening) || enemies.projectiles.length > 0);
    this.edgeT = crit ? 0.6 : Math.max(0, this.edgeT - dt);
    const pulse = 0.55 + 0.45 * Math.sin(performance.now() / 45);
    this.edge.style.opacity = crit ? (p.inCover ? 0.35 : pulse) : 0;
  }
}
