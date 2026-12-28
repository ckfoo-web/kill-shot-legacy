// =====================================================================
//  Civilians: a townswoman who sometimes steps out
//  during a wave with her hands up. DON'T shoot her: -1 life and points.
//  Let her get back to safety for a small bonus.
//  Who she is: one of the five rigged women in js/ladies.js. The older townswoman built here in code
//  (calico print, apron, lace, sculpted face) is only a fallback if those model files are missing.
// =====================================================================
import * as THREE from 'three';
import { sfx } from './audio.js';
import { walkAt, walkLength } from './walkPath.js';
import { buildLady } from './ladies.js';

export const CIVILIAN = {
  firstNode: 1, firstWave: 1,      // never in the very first wave of the game (area 1, wave 1)
  chance: 0.55,                    // chance a wave has a civilian ...
  chanceLate: 0.75,                // ... from area 3 on
  delay: [1.5, 5],                 // seconds into the wave before she appears
  stay: [2.6, 3.4],                // seconds she stands there, hands up
  penaltyLives: 1, penaltyPoints: 1000,
  savedPoints: 300,
  walkSpeed: 2.2,                  // m/s for side entrances
};

const UP = new THREE.Vector3(0, 1, 0);
const rand = (a, b) => a + Math.random() * (b - a);
const faceYaw = (from, to) => Math.atan2(to.x - from.x, to.z - from.z);
const easeOut = k => 1 - (1 - k) * (1 - k);

// bright outfits that never look like an outlaw's browns and blacks
export const LOOKS = [
  { dress: 0xe0457b, trim: 0xffffff, ribbon: 0xffd34d, hair: 0x8a3a1a, hat: 0xf1dca6, flower: 0xfff0f6, eyes: 0x3f7a3a },
  { dress: 0x2a9fd9, trim: 0xffffff, ribbon: 0xffd34d, hair: 0xd9b25e, hat: 0xf4e3b4, flower: 0xffd34d, eyes: 0x3a6ab0 },
  { dress: 0xf2a81d, trim: 0xffffff, ribbon: 0x7b3fbf, hair: 0x3a2414, hat: 0xf6e8c0, flower: 0x9a5ae0, eyes: 0x5a3a1e },
  { dress: 0x9a4fd6, trim: 0xffffff, ribbon: 0xff7ab0, hair: 0x1c1410, hat: 0xf1dca6, flower: 0xff7ab0, eyes: 0x4a2e1a },
];
export const SKIN = [0xf2c9a0, 0xe0ad84, 0xc68c62];

// ---- small canvas textures (cached): a calico flower print for the dress, a woven straw for the hat ----
const css = hex => '#' + hex.toString(16).padStart(6, '0');
const texCache = new Map();
function printTex(base, accent) {
  const key = 'p' + base + '_' + accent;
  if (texCache.has(key)) return texCache.get(key);
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  g.fillStyle = css(base); g.fillRect(0, 0, 128, 128);
  const light = css(new THREE.Color(base).lerp(new THREE.Color(0xffffff), 0.55).getHex());
  const rnd = (() => { let x = 7; return () => (x = (x * 9301 + 49297) % 233280) / 233280; })();   // same print every time
  for (let i = 0; i < 16; i++) {                       // tiny five-petal flowers
    const x = rnd() * 128, y = rnd() * 128;
    for (let k = 0; k < 5; k++) { const a = k / 5 * Math.PI * 2; g.fillStyle = light; g.beginPath(); g.arc(x + Math.cos(a) * 3.2, y + Math.sin(a) * 3.2, 2.2, 0, 7); g.fill(); }
    g.fillStyle = css(accent); g.beginPath(); g.arc(x, y, 1.5, 0, 7); g.fill();
  }
  g.fillStyle = light; for (let i = 0; i < 40; i++) { g.globalAlpha = 0.6; g.fillRect(rnd() * 128, rnd() * 128, 1.4, 1.4); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
  texCache.set(key, t); return t;
}
function strawTex(base) {
  const key = 's' + base;
  if (texCache.has(key)) return texCache.get(key);
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  g.fillStyle = css(base); g.fillRect(0, 0, 64, 64);
  const dark = css(new THREE.Color(base).multiplyScalar(0.72).getHex());
  for (let y = 0; y < 64; y += 4) { g.fillStyle = dark; g.globalAlpha = 0.5; g.fillRect(0, y, 64, 1);
    for (let x = (y / 4 % 2) * 4; x < 64; x += 8) { g.globalAlpha = 0.3; g.fillRect(x, y, 1, 4); } }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  texCache.set(key, t); return t;
}
/** Push a lathe's vertices in/out around its axis: f(theta, y) -> radius factor. Keeps the seam closed (use whole-number frequencies). */
function shapeRadial(geo, f) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), th = Math.atan2(x, z), k = f(th, y);
    p.setX(i, x * k); p.setZ(i, z * k);
  }
  geo.computeVertexNormals(); return geo;
}
const V2 = (r, y) => new THREE.Vector2(r, y);

/** Build the townswoman (metres, feet at y = 0, facing +Z). Returns parts for animation. */
export function buildCivilianModel(look = LOOKS[Math.floor(Math.random() * LOOKS.length)], skinC = SKIN[Math.floor(Math.random() * SKIN.length)]) {
  const mats = [];
  const M = (color, extra = {}) => { const m = new THREE.MeshStandardMaterial({ color, roughness: 0.78, ...extra }); mats.push(m); return m; };
  const print = printTex(look.dress, look.ribbon), skirtMap = print.clone(), bodMap = print.clone(), sleeveMap = print.clone();
  skirtMap.repeat.set(9, 4); bodMap.repeat.set(5, 2); sleeveMap.repeat.set(3, 1.5);
  for (const t of [skirtMap, bodMap, sleeveMap]) t.needsUpdate = true;
  const dress = M(0xffffff, { map: skirtMap }), bodice = M(0xffffff, { map: bodMap }), sleeve = M(0xffffff, { map: sleeveMap });
  const plain = M(look.dress, { roughness: 0.7 });
  const trim = M(look.trim, { roughness: 0.65, side: THREE.DoubleSide }), apronM = M(0xfbf8f2, { roughness: 0.8, side: THREE.DoubleSide });
  const ribbon = M(look.ribbon, { roughness: 0.45, metalness: 0.05, side: THREE.DoubleSide });
  const hair = M(look.hair, { roughness: 0.55 }), straw = M(0xffffff, { map: strawTex(look.hat), roughness: 0.85, side: THREE.DoubleSide });
  const skin = M(skinC, { roughness: 0.55 }), flower = M(look.flower, { roughness: 0.6, side: THREE.DoubleSide }), leaf = M(0x4f8a3a, { roughness: 0.6, side: THREE.DoubleSide });
  const sclera = M(0xfbfaf6, { roughness: 0.25 }), iris = M(look.eyes || 0x5a3a1e, { roughness: 0.3 }), pupil = M(0x0c0806, { roughness: 0.2 });
  const shine = M(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.6 }), lash = M(0x1a1210, { roughness: 0.6 });
  const lip = M(new THREE.Color(skinC).lerp(new THREE.Color(0xc0384a), 0.6).getHex(), { roughness: 0.4 }), mouthM = M(0x4a1a1e);
  const blushM = M(0xf07a80, { transparent: true, opacity: 0.2, depthWrite: false });
  const gold = M(0xe2b84a, { roughness: 0.3, metalness: 0.8 }), pearl = M(0xf6f1e6, { roughness: 0.2 }), ivory = M(0xf1e4cf, { roughness: 0.5 });
  const mesh = (geo, mat, x = 0, y = 0, z = 0, parent) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); (parent || body).add(m); return m; };

  const root = new THREE.Group(); root.rotation.order = 'YXZ';
  const body = new THREE.Group(); root.add(body);

  // ---- long bell skirt: soft folds that deepen toward the hem, a ruffled petticoat edge, two ribbon bands, an apron ----
  const skirtFirst = body.children.length;                                // everything built until the bodice belongs to the skirt (sways when walking)
  const SZ = 0.9;                                                         // the skirt is a little flatter front-to-back
  const fold = (th, y) => 1 + 0.045 * Math.pow(Math.max(0, 1 - y / 0.95), 1.4) * Math.sin(th * 10);
  const skirtProf = [V2(0.3, 0), V2(0.368, 0.02), V2(0.372, 0.08), V2(0.356, 0.25), V2(0.322, 0.45), V2(0.272, 0.63), V2(0.205, 0.8), V2(0.152, 0.93), V2(0.136, 0.995)];
  const skirt = mesh(shapeRadial(new THREE.LatheGeometry(skirtProf, 60), fold), dress); skirt.scale.z = SZ;
  const band = (y0, y1, off, mat, wave = 0, freq = 36) => {
    const rAt = y => { for (let i = 1; i < skirtProf.length; i++) { const a = skirtProf[i - 1], b = skirtProf[i]; if (y <= b.y) return a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y); } return 0.136; };
    const prof = [V2(rAt(y0) + off * 0.6, y0), V2(rAt((y0 + y1) / 2) + off, (y0 + y1) / 2), V2(rAt(y1) + off * 0.6, y1)];
    const m = mesh(shapeRadial(new THREE.LatheGeometry(prof, 72), (th, y) => fold(th, y) * (1 + wave * Math.sin(th * freq))), mat); m.scale.z = SZ; return m;
  };
  mesh(shapeRadial(new THREE.LatheGeometry([V2(0.352, 0.0), V2(0.392, 0.035), V2(0.385, 0.075), V2(0.362, 0.09)], 90), (th, y) => fold(th, y) * (1 + 0.035 * Math.sin(th * 45))), trim).scale.z = SZ;   // petticoat ruffle
  band(0.15, 0.185, 0.008, ribbon); band(0.205, 0.225, 0.007, ribbon);
  // apron: the front of the skirt, a white bib-less half apron with a ruffled hem and a pocket
  const apronProf = skirtProf.filter(v => v.y >= 0.4).map(v => V2(v.x * 1.075 + 0.004, v.y)); apronProf.unshift(V2(0.322 * 1.075 + 0.004, 0.36));
  const apron = mesh(new THREE.LatheGeometry(apronProf, 24, -0.55, 1.1), apronM); apron.scale.z = SZ;
  const apronHem = mesh(shapeRadial(new THREE.LatheGeometry([V2(0.351, 0.375), V2(0.364, 0.345), V2(0.358, 0.33)], 30, -0.55, 1.1), th => 1 + 0.03 * Math.sin(th * 60)), apronM); apronHem.scale.z = SZ;
  // (no boots showing: a floor-length skirt reads better gliding than with toes poking out while she walks)
  const skirtG = new THREE.Group(); skirtG.position.y = 0.95;              // pivot at the waist
  for (const m of body.children.slice(skirtFirst)) { skirtG.add(m); m.position.y -= 0.95; }
  body.add(skirtG);

  // ---- bodice: shaped waist and bust, button placket, sash with a big bow at the back, lace collar and a cameo ----
  const torso = new THREE.Group(); torso.position.y = 0.98; body.add(torso);
  const TZ = 0.78, bodProf = [V2(0.128, -0.02), V2(0.13, 0.05), V2(0.146, 0.14), V2(0.165, 0.22), V2(0.163, 0.29), V2(0.148, 0.34), V2(0.118, 0.375), V2(0.07, 0.4)];
  // broaden the bodice sideways around the shoulder line so it flows into the sleeves (a lathe alone is a round barrel)
  const shoulderK = (th, y) => 1 + 0.19 * Math.pow(Math.sin(th), 2) * Math.exp(-Math.pow((y - 0.335) / 0.05, 2));
  const bod = mesh(shapeRadial(new THREE.LatheGeometry(bodProf, 48), shoulderK), bodice, 0, 0, 0, torso); bod.scale.z = TZ;
  const frontZ = y => { for (let i = 1; i < bodProf.length; i++) { const a = bodProf[i - 1], b = bodProf[i]; if (y <= b.y) return (a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y)) * TZ; } return 0.06; };
  for (let i = 0; i < 6; i++) {                                           // placket + pearl buttons
    const y = 0.07 + i * 0.05;
    mesh(new THREE.BoxGeometry(0.026, 0.052, 0.004), plain, 0, y, frontZ(y) + 0.001, torso).rotation.x = -0.05;
    mesh(new THREE.SphereGeometry(0.0085, 10, 8), pearl, 0, y, frontZ(y) + 0.006, torso);
  }
  for (const s of [1, -1]) {                                              // princess seams: thin piping lines that show the shape
    const pts = [0.0, 0.08, 0.16, 0.24, 0.32].map(y => { const r = frontZ(y) / TZ; const a = 0.55 * s; return new THREE.Vector3(Math.sin(a) * r * 1.005, y, Math.cos(a) * r * TZ * 1.005); });
    mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, 0.0028, 5), ribbon, 0, 0, 0, torso);
  }
  const sash = mesh(new THREE.LatheGeometry([V2(0.131, -0.02), V2(0.138, 0.02), V2(0.135, 0.055)], 40), ribbon, 0, 0, 0, torso); sash.scale.z = TZ;
  const bow = new THREE.Group(); bow.position.set(0, 0.02, -0.108); torso.add(bow);
  for (const s of [1, -1]) {
    const loop = mesh(new THREE.TorusGeometry(0.045, 0.014, 8, 18), ribbon, 0.05 * s, 0.008, -0.012, bow); loop.scale.set(1.15, 0.65, 0.45); loop.rotation.z = s * 0.2;
    const tail = mesh(new THREE.BoxGeometry(0.038, 0.24, 0.006), ribbon, 0.03 * s, -0.12, -0.018, bow); tail.rotation.set(0.12, 0, s * 0.18);
    mesh(new THREE.ConeGeometry(0.019, 0.03, 3), ribbon, 0.03 * s + s * 0.022, -0.245, -0.03, bow).rotation.set(Math.PI, 0, s * 0.18);   // notched tail ends
  }
  mesh(new THREE.SphereGeometry(0.02, 10, 8), ribbon, 0, 0.008, -0.016, bow).scale.set(1, 0.85, 0.7);
  const collar = mesh(shapeRadial(new THREE.LatheGeometry([V2(0.058, 0.372), V2(0.062, 0.42), V2(0.072, 0.445), V2(0.082, 0.452)], 64), th => 1 + 0.07 * Math.sin(th * 22)), trim, 0, 0, 0, torso); collar.scale.z = 0.9;
  const yoke = mesh(shapeRadial(new THREE.LatheGeometry([V2(0.082, 0.398), V2(0.145, 0.36), V2(0.174, 0.318), V2(0.18, 0.298)], 72), (th, y) => shoulderK(th, y) * (1 + 0.012 * Math.sin(th * 40))), trim, 0, 0, 0, torso); yoke.scale.z = 0.8;   // lace bertha all the way round the shoulders
  const cameo = new THREE.Group(); cameo.position.set(0, 0.36, frontZ(0.36) + 0.022); torso.add(cameo);
  mesh(new THREE.TorusGeometry(0.017, 0.0035, 8, 20), gold, 0, 0, 0, cameo).scale.y = 1.25;
  mesh(new THREE.SphereGeometry(0.016, 14, 10), ivory, 0, 0, -0.002, cameo).scale.set(1, 1.25, 0.35);

  // ---- head: sculpted face, eyes with lids and lashes, swept-up hair with a braided bun and ringlets, boater hat ----
  mesh(new THREE.CylinderGeometry(0.037, 0.043, 0.1, 16), skin, 0, 0.43, 0, torso);
  const head = new THREE.Group(); head.position.y = 0.47; torso.add(head);
  const skullGeo = new THREE.SphereGeometry(0.1, 40, 30);
  { const p = skullGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i), y = p.getY(i), z = p.getZ(i); const ny = y / 0.1;
      if (ny < 0) { const k = 1 - 0.34 * Math.pow(-ny, 1.6); x *= k; z *= 1 - 0.12 * Math.pow(-ny, 2); }   // tapered jaw and a soft chin
      if (z > 0) z *= 0.93;                                                                               // flatter face
      if (z > 0 && Math.abs(ny + 0.1) < 0.35) x *= 1 + 0.04 * (1 - Math.abs(ny + 0.1) / 0.35);            // cheekbones
      p.setXYZ(i, x * 0.88, y * 1.12, z * 0.98);
    }
    skullGeo.computeVertexNormals(); }
  mesh(skullGeo, skin, 0, 0.1, 0, head);
  const eyeY = 0.112, eyeX = 0.033;
  for (const s of [1, -1]) {
    const eye = new THREE.Group(); eye.position.set(eyeX * s, eyeY, 0.07); eye.rotation.y = s * 0.12; head.add(eye);
    mesh(new THREE.SphereGeometry(0.0175, 20, 14), sclera, 0, 0, 0, eye).scale.set(1.15, 1, 1);
    mesh(new THREE.CircleGeometry(0.0092, 24), iris, 0, -0.0005, 0.0176, eye);
    mesh(new THREE.CircleGeometry(0.0044, 16), pupil, 0, -0.0005, 0.0178, eye);
    mesh(new THREE.CircleGeometry(0.0022, 10), shine, 0.003, 0.003, 0.018, eye);
    const lidG = new THREE.Group(); lidG.rotation.x = -0.08; eye.add(lidG);       // upper lid + lash line
    mesh(new THREE.SphereGeometry(0.0188, 20, 8, 0, Math.PI * 2, 0, Math.PI * 0.4), skin, 0, 0, 0, lidG).scale.x = 1.15;
    const lsh = mesh(new THREE.TorusGeometry(0.0172, 0.0016, 6, 20, Math.PI), lash, 0, 0.0188 * Math.cos(Math.PI * 0.4), 0, lidG); lsh.rotation.x = Math.PI / 2; lsh.scale.x = 1.15 * 0.0188 * Math.sin(Math.PI * 0.4) / 0.0172;
        const lowLid = mesh(new THREE.TorusGeometry(0.0176, 0.002, 6, 18, Math.PI), skin, 0, -0.0085, 0.0, eye); lowLid.rotation.x = -Math.PI / 2 - 0.25; lowLid.scale.x = 1.13;
    const brow = new THREE.CatmullRomCurve3([new THREE.Vector3(0.012 * s, 0.146, 0.093), new THREE.Vector3(0.032 * s, 0.15, 0.09), new THREE.Vector3(0.052 * s, 0.14, 0.078)]);   // raised, worried
    mesh(new THREE.TubeGeometry(brow, 10, 0.0026, 5), hair, 0, 0, 0, head);
    const ear = mesh(new THREE.SphereGeometry(0.021, 14, 10), skin, 0.086 * s, 0.1, -0.004, head); ear.scale.set(0.42, 1, 0.68);
    mesh(new THREE.SphereGeometry(0.0045, 8, 6), gold, 0.088 * s, 0.077, 0.004, head);
    mesh(new THREE.SphereGeometry(0.0065, 10, 8), pearl, 0.088 * s, 0.066, 0.004, head);                       // pearl drop earrings
    const blush = mesh(new THREE.CircleGeometry(0.014, 16), blushM, 0.05 * s, 0.072, 0.0835, head); blush.rotation.y = s * 0.55;
    const nostril = mesh(new THREE.SphereGeometry(0.0055, 10, 8), skin, 0.0075 * s, 0.0835, 0.0905, head); nostril.scale.set(1, 0.8, 0.9);
  }
  const bridge = mesh(new THREE.CapsuleGeometry(0.0045, 0.018, 4, 8), skin, 0, 0.1, 0.0905, head); bridge.rotation.x = -0.35;
  mesh(new THREE.SphereGeometry(0.0082, 14, 10), skin, 0, 0.0865, 0.0955, head).scale.set(1, 0.9, 0.95);
  const upLip = mesh(new THREE.CapsuleGeometry(0.0034, 0.013, 4, 10), lip, 0, 0.0575, 0.0835, head); upLip.rotation.z = Math.PI / 2; upLip.scale.z = 0.6;
  const loLip = mesh(new THREE.CapsuleGeometry(0.0042, 0.01, 4, 10), lip, 0, 0.0455, 0.0818, head); loLip.rotation.z = Math.PI / 2; loLip.scale.z = 0.6;
  mesh(new THREE.SphereGeometry(0.0072, 12, 8), mouthM, 0, 0.0512, 0.0805, head).scale.set(1.1, 0.75, 0.45);   // a small gasp
  // hair: a smooth cap with a centre parting, soft waves over the temples, a braided bun, ringlets by the ears
  const hcap = mesh(new THREE.SphereGeometry(1, 40, 20, 0, Math.PI * 2, 0, Math.PI * 0.56), hair, 0, 0.106, -0.006, head);
  hcap.scale.set(0.094, 0.118, 0.105); hcap.rotation.x = -0.38;
  const combed = new THREE.Group(); combed.position.copy(hcap.position); combed.rotation.x = -0.38; head.add(combed);
  const strandM = M(new THREE.Color(look.hair).multiplyScalar(0.78).getHex(), { roughness: 0.5 });
  for (const a of [-1.25, -0.95, -0.65, -0.38, -0.12, 0.12, 0.38, 0.65, 0.95, 1.25]) {        // combed strands from the hairline back to the bun
    const h = new THREE.Vector3(Math.sin(a), 0, Math.cos(a)), pts = [];
    for (let k = 0; k <= 12; k++) { const u = -1.35 + k / 12 * 2.75, d = h.clone().multiplyScalar(-Math.sin(u)).add(new THREE.Vector3(0, Math.cos(u), 0));
      pts.push(new THREE.Vector3(d.x * 0.0955, d.y * 0.1195, d.z * 0.1065)); }
    mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.0018, 4), strandM, 0, 0, 0, combed);
  }
  for (const s of [1, -1]) {
    const wave = mesh(new THREE.SphereGeometry(0.05, 20, 14), hair, 0.066 * s, 0.135, 0.032, head); wave.scale.set(0.55, 0.85, 1.05); wave.rotation.z = s * 0.35;
    const coil = []; for (let k = 0; k <= 40; k++) { const t = k / 40, a = t * Math.PI * 6; coil.push(new THREE.Vector3(0.08 * s + Math.cos(a) * 0.011, 0.1 - t * 0.13, 0.03 + Math.sin(a) * 0.011)); }
    mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(coil), 80, 0.0068, 6), hair, 0, 0, 0, head);      // ringlet
  }
  // low chignon at the nape (sits under the hat brim instead of through it)
  const BUN_Y = 0.088, BUN_Z = -0.1;
  mesh(new THREE.SphereGeometry(0.05, 20, 16), hair, 0, BUN_Y, BUN_Z, head).scale.set(1.08, 0.86, 0.8);
  for (let k = 0; k < 3; k++) { const br = mesh(new THREE.TorusGeometry(0.043 - k * 0.004, 0.0105, 8, 24), hair, 0, BUN_Y, BUN_Z - 0.003 - k * 0.011, head); br.scale.set(1.08, 0.86, 1); br.rotation.z = k * 0.6; }   // braid wraps
  // pompadour roll: the era's full, rolled-up hair all round the head; the hat rests on it
  const HAT_TILT = -0.26;
  const pomp = mesh(new THREE.TorusGeometry(0.079, 0.027, 14, 48), hair, 0, 0.162, -0.004, head);
  pomp.rotation.x = Math.PI / 2 + HAT_TILT; pomp.scale.set(1.02, 1.14, 1);
  const hat = new THREE.Group(); hat.position.set(0, 0.176, -0.01); hat.rotation.x = HAT_TILT; head.add(hat);
  mesh(new THREE.LatheGeometry([V2(0.095, 0.012), V2(0.16, 0.006), V2(0.212, 0.006), V2(0.226, 0.014), V2(0.222, 0.022), V2(0.206, 0.016), V2(0.15, 0.016), V2(0.095, 0.02)], 64), straw, 0, 0, 0, hat);   // brim with a rolled edge
  mesh(new THREE.LatheGeometry([V2(0.0, 0.088), V2(0.088, 0.088), V2(0.098, 0.083), V2(0.104, 0.06), V2(0.106, 0.015)], 48), straw, 0, 0, 0, hat);   // flat crown
  mesh(new THREE.LatheGeometry([V2(0.1075, 0.014), V2(0.109, 0.035), V2(0.1075, 0.05)], 48), ribbon, 0, 0, 0, hat);
  for (const s of [1, -1]) { const t = mesh(new THREE.BoxGeometry(0.028, 0.14, 0.004), ribbon, 0.018 * s, -0.05, -0.11, hat); t.rotation.set(0.5, 0, s * 0.15); }   // ribbon tails down the back
  const fl = new THREE.Group(); fl.position.set(0.09, 0.045, 0.055); fl.rotation.set(0.2, 0.9, 0); hat.add(fl);
  for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2; const pet = mesh(new THREE.SphereGeometry(0.016, 10, 8), flower, Math.cos(a) * 0.017, Math.sin(a) * 0.017, 0, fl); pet.scale.set(1, 0.6, 0.3); pet.rotation.z = a; }
  mesh(new THREE.SphereGeometry(0.009, 10, 8), ribbon, 0, 0, 0.004, fl);
  for (const s of [1, -1]) { const lf = mesh(new THREE.SphereGeometry(0.02, 10, 6), leaf, s * 0.03, -0.022, -0.004, fl); lf.scale.set(1, 0.4, 0.15); lf.rotation.z = s * 0.5; }

  // ---- arms: gathered puff sleeves, fitted forearms, lace cuffs, hands with fingers; shoulder -> elbow -> hand ----
  const arms = [];
  for (const s of [1, -1]) {
    const sh = new THREE.Group(); sh.position.set(0.172 * s, 0.335, 0); torso.add(sh);
    // puff sleeve: a closed dome around the shoulder pivot, gathered folds.
    // NOTE: lathe profiles must run bottom -> top, or the surface faces inwards and you see through it.
    mesh(shapeRadial(new THREE.LatheGeometry([V2(0.036, -0.265), V2(0.038, -0.2), V2(0.05, -0.155), V2(0.074, -0.095), V2(0.082, -0.03),
      V2(0.075, 0.016), V2(0.058, 0.047), V2(0.034, 0.064), V2(0.0, 0.07)], 40),
      (th, y) => 1 + (y > -0.15 && y < 0.06 ? 0.07 * Math.sin(th * 12) * Math.max(0, 1 - Math.abs(y + 0.04) / 0.12) : 0)), sleeve, 0, 0, 0, sh);
    const el = new THREE.Group(); el.position.y = -0.26; sh.add(el);
    mesh(new THREE.SphereGeometry(0.034, 18, 12), sleeve, 0, 0, 0, el);                                       // elbow: hidden when straight, fills the gap when bent
    mesh(new THREE.LatheGeometry([V2(0.027, -0.2), V2(0.029, -0.17), V2(0.034, -0.06), V2(0.036, 0.01)], 24), sleeve, 0, 0, 0, el);
    mesh(shapeRadial(new THREE.LatheGeometry([V2(0.027, -0.185), V2(0.044, -0.22), V2(0.041, -0.228)], 48), th => 1 + 0.08 * Math.sin(th * 16)), trim, 0, 0, 0, el);   // lace cuff
    mesh(new THREE.CylinderGeometry(0.02, 0.022, 0.03, 12), skin, 0, -0.225, 0, el);                         // wrist
    const palm = mesh(new THREE.SphereGeometry(0.03, 16, 12), skin, 0, -0.255, 0, el); palm.scale.set(0.9, 1.05, 0.42);
    for (let f = 0; f < 4; f++) {
      const len = [0.03, 0.035, 0.033, 0.026][f], fx = (f - 1.5) * 0.0125;
      const fg = mesh(new THREE.CapsuleGeometry(0.0062, len, 4, 8), skin, fx, -0.285 - len / 2, 0, el); fg.rotation.z = (f - 1.5) * 0.08;
    }
    const th = mesh(new THREE.CapsuleGeometry(0.0068, 0.024, 4, 8), skin, -s * 0.028, -0.262, 0.006, el); th.rotation.z = s * 0.75;
    arms.push({ s, sh, el });
  }

  return { root, body, torso, head, arms, mats, skirt: skirtG };
}

/** Pose: hands 0 = arms down, 1 = both hands up (surrender); walk: 0..1 step phase. */
export function poseCivilian(c, { hands = 0, walk = 0, t = 0, fall = 0 }) {
  const tremble = hands * Math.sin(t * 38) * 0.03;
  const sw = walk ? Math.sin(walk * Math.PI * 2) : 0;
  for (const a of c.arms) {
    // surrender: upper arms out to the sides just above shoulder height and a little forward,
    // elbows bent so the forearms point straight up, palms to the front
    const swing = sw * 0.3 * a.s * (1 - hands);
    a.sh.rotation.set(-swing, -a.s * 0.22 * hands, a.s * (0.12 + hands * 1.62) + tremble * a.s);
    a.el.rotation.set(-0.15 * (1 - hands), -a.s * 0.3 * hands, a.s * hands * 1.36);
  }
  c.torso.rotation.set(-hands * 0.05 + fall * 0.2, sw * 0.05, 0);
  c.head.rotation.set(hands * 0.06 + Math.sin(t * 5) * 0.03 * hands, Math.sin(t * 2.3) * 0.25 * hands, 0);
  // walking: she glides (feet hidden under the skirt) with a soft bob and a swaying hem
  c.body.position.y = walk ? Math.abs(sw) * 0.01 : 0;
  if (c.skirt) c.skirt.rotation.set(walk ? 0.025 : 0, 0, sw * 0.035);
}

export class Civilian {
  constructor(ctx, mgr, spotObj) {
    this.ctx = ctx; this.mgr = mgr; this.spotObj = spotObj; this.spot = spotObj.p.clone(); this.t = 0;
    const c = this.c = buildLady() || buildCivilianModel();
    c.root.scale.setScalar(ctx.unit);
    const sides = spotObj.entries.filter(e => e.type === 'side');
    this.entry = sides.length ? sides[Math.floor(Math.random() * sides.length)] : spotObj.entries[0];
    this.stay = rand(...CIVILIAN.stay);
    const cam = ctx.camera.position;
    this.camYaw = faceYaw(this.spot, cam);
    if (this.entry?.type === 'side') {
      this.from = this.entry.from.clone(); this.via = this.entry.via || null;
      this.walkDur = Math.max(0.5, walkLength(this.from, this.via, this.spot) / (CIVILIAN.walkSpeed * ctx.unit));
      c.root.position.copy(this.from);
    } else {
      this.from = null; this.drop = this.entry?.drop || 0.9 * ctx.unit; this.walkDur = 0.5;
      c.root.position.copy(this.spot).addScaledVector(UP, -this.drop);
    }
    this.state = 'enter';
    ctx.scene.add(c.root);
    this.pose(0, {});
  }
  /** Rigged lady: play her clips (she steps out with her hands already up). Built-in figure: turn its joints. */
  pose(dt, p) {
    if (!this.c.animate) return poseCivilian(this.c, p);
    const walking = !!this.from && (this.state === 'enter' || this.state === 'leave');
    this.c.animate(dt, { walking, handsUp: !(walking && this.state === 'leave'), dying: this.state === 'dead', standing: this.state === 'stand' });
  }
  get active() { return this.state === 'enter' || this.state === 'stand' || this.state === 'leave'; }
  setState(s) { this.state = s; this.t = 0; }
  update(dt) {
    this.t += dt;
    const c = this.c, o = c.root;
    if (this.state === 'enter' || this.state === 'leave') {
      const k = Math.min(1, this.t / this.walkDur), kk = this.state === 'enter' ? k : 1 - k;
      if (this.from) {
        const yaw = walkAt(this.from, this.via, this.spot, kk, o.position);
        o.rotation.y = this.state === 'enter' ? yaw : yaw + Math.PI;
        if (k > 0.85 && this.state === 'enter') o.rotation.y = this.camYaw;
        this.pose(dt, { walk: this.t * 1.6, hands: this.state === 'enter' ? 0.35 : 0, t: this.t });
      } else {
        o.position.copy(this.spot).addScaledVector(UP, -this.drop * (1 - easeOut(kk)));
        o.rotation.y = this.camYaw;
        this.pose(dt, { hands: kk, t: this.t });
      }
      if (k >= 1) {
        if (this.state === 'enter') { this.setState('stand'); }
        else { this.saved(); return false; }
      }
    } else if (this.state === 'stand') {
      o.rotation.y = this.camYaw;
      this.pose(dt, { hands: Math.min(1, this.t / 0.25), t: this.t });
      if (this.t >= this.stay) this.setState('leave');
    } else if (this.state === 'dead') {
      const fade = c.animate ? c.deathTime + 0.3 : 1.6;                     // lies still for a moment, then fades out
      if (c.animate) this.pose(dt, {});
      else o.rotation.x = -easeOut(Math.min(1, this.t / 0.7)) * Math.PI / 2 * 0.95;
      if (this.t > fade) for (const m of c.mats) { if (!m.transparent) { m.transparent = true; m.needsUpdate = true; } m.opacity = Math.max(0, 1 - (this.t - fade) / 0.8); }
      return this.t < fade + 0.8;
    }
    return true;
  }
  /** She got away unharmed. */
  saved() {
    if (this.state === 'gone') return;
    this.state = 'gone';
    this.ctx.bus.emit('civilianSaved', { point: this.spot.clone().addScaledVector(UP, 1.6 * this.ctx.unit), points: CIVILIAN.savedPoints });
  }
  /** The player shot her (or blew her up). */
  shoot(point) {
    if (!this.active) return;
    this.setState('dead'); this.deathYaw = this.c.root.rotation.y;
    for (const m of this.c.mats) m.emissive?.setHex(0x661010);
    sfx.civilianHit();
    this.ctx.bus.emit('civilianShot', { point: (point || this.spot).clone(), points: CIVILIAN.penaltyPoints, lives: CIVILIAN.penaltyLives });
  }
  dispose() { this.ctx.scene.remove(this.c.root); this.c.dispose?.(); }
}

export class CivilianManager {
  constructor(ctx) {
    this.ctx = ctx; this.list = []; this.timer = -1;
    ctx.bus.on('waveStart', ({ node, wave }) => {
      this.timer = -1;
      if (node === CIVILIAN.firstNode && wave <= CIVILIAN.firstWave) return;
      if (Math.random() < (node >= 3 ? CIVILIAN.chanceLate : CIVILIAN.chance)) this.timer = rand(...CIVILIAN.delay);
    });
  }
  get alive() { return this.list.filter(c => c.active); }
  /** Spots she is using (outlaws must not pop up inside her). */
  busySpots() { return new Set(this.alive.map(c => c.spotObj)); }
  /** Meshes for the shot ray test. */
  bodies() { return this.alive.map(c => c.c.body); }
  byObject(o) { return this.alive.find(c => { for (let p = o; p; p = p.parent) if (p === c.c.root) return true; return false; }); }
  blast(at, R) { for (const c of this.alive) if (c.c.root.position.clone().addScaledVector(UP, 1.0 * this.ctx.unit).distanceTo(at) < R) c.shoot(at); }
  update(dt) {
    const enc = this.ctx.encounter;
    if (this.timer > 0 && enc.state === 'Engaged') {
      this.timer -= dt;
      if (this.timer <= 0) { if (!this.spawn(enc.stage)) this.timer = 0.5; }
    }
    for (let i = this.list.length - 1; i >= 0; i--) if (!this.list[i].update(dt)) { this.list[i].dispose(); this.list.splice(i, 1); }
  }
  spawn(stage) {
    if (!stage || this.alive.length) return true;
    const ctx = this.ctx, u = ctx.unit, eye = ctx.encounterEye(), street = eye.y - 1.6 * u;
    const busy = new Set(ctx.enemies.alive.map(e => e.spotObj));
    const free = stage.spots.filter(s => !busy.has(s) && s.p.y - street < 0.5 * u && s.p.distanceTo(eye) > (ctx.indoors ? 4 : 5) * u
      && !ctx.enemies.alive.some(e => e.c.root.position.distanceTo(s.p) < 1.2 * u));
    if (!free.length) return false;
    const c = new Civilian(ctx, this, free[Math.floor(Math.random() * free.length)]);
    this.list.push(c); sfx.civilianAppear();
    ctx.bus.emit('civilianAppear', { civilian: c });
    return true;
  }
  clear() { this.list.forEach(c => c.dispose()); this.list = []; this.timer = -1; }
}
