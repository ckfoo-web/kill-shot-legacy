// =====================================================================
//  Procedural Weapon Recoil / Aim Tracker  (first-person viewmodel)
//
//  The gun lives in its own small scene, drawn after the world with the
//  depth buffer cleared, so it never clips into the cover crates or walls.
//  Everything here is in metres in CAMERA space (camera looks down -Z).
//
//  Layers (outer -> inner):
//    rig      position: ready / lowered / walking pose + cover-transition springs
//             rotation: aim tracking toward the 3D point under the crosshair
//    kickGrp  recoil springs: slide back (+Z), barrel up (+X rot), twist (Z rot)
//    model    the weapon mesh (barrel along -Z), muzzle + ejection port markers
// =====================================================================
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const { lerp } = THREE.MathUtils;
const smooth = k => k * k * (3 - 2 * k);

/** Damped spring toward 0. Kick it by adding to x (instant offset) or v (impulse). */
export class Spring {
  constructor(stiffness = 220, damping = 20) { this.k = stiffness; this.d = damping; this.x = 0; this.v = 0; }
  update(dt) {
    // sub-step for stability at low frame rates
    const n = Math.ceil(dt / 0.008), h = dt / n;
    for (let i = 0; i < n; i++) { this.v += (-this.k * this.x - this.d * this.v) * h; this.x += this.v * h; }
    return this.x;
  }
}

const READY = { pos: new THREE.Vector3(0.14, -0.125, -0.34), rot: new THREE.Euler(0, 0, 0) };
const LOWERED = { pos: new THREE.Vector3(0.2, -0.36, -0.28), rot: new THREE.Euler(-0.95, 0.15, 0.55) };
const WALK = { pos: new THREE.Vector3(0.19, -0.26, -0.33), rot: new THREE.Euler(-0.45, 0.1, 0.2) };
const AIM_FOLLOW = 25;                                 // how quickly the barrel catches up with the pointer (higher = tighter)
const AIM_SLIDE = { x: 0.035, y: 0.025 };              // the gun also slides a little toward the side you aim at (metres)

// ---------------------------------------------------------------------
//  Weapon models from _asset/*.glb. Each file comes in its own axes and
//  units, so it is re-oriented (barrel -> -Z, top -> +Y), scaled to a
//  hand-held length and slid so the muzzle lands where the old marker was.
//    root   : replaces the file's tilted Sketchfab root rotation (euler)
//    yaw    : extra turn about Y so the barrel points -Z
//    len    : overall length in metres (camera space)
//    muzzleZ: z of the muzzle end;  top: y of the top of the gun
//    bore   : barrel height, as a fraction of the gun's height from the top
//    port   : ejection port, as a fraction of the length from the muzzle
//    x      : optional sideways shift (e.g. to keep the MG's side drum out of the sight line)
// ---------------------------------------------------------------------
const GLB_WEAPONS = {
  handgun: { file: 'low-poly_kimber_k6s.glb', yaw: Math.PI / 2, len: 0.2, muzzleZ: -0.2, top: 0.03, bore: 0.12, port: 0.6 },
  mg:      { file: 'low-poly_czw_438.glb', yaw: Math.PI / 2, len: 0.52, muzzleZ: -0.44, top: 0.035, bore: 0.2, port: 0.45 },
  // shotgun: the website version uses the double-barrel coach gun made in build()
  grenade: { file: 'low_poly_gl06.glb', len: 0.5, muzzleZ: -0.42, top: 0.035, bore: 0.15, port: 0.45 },
};
const MAX_TEX = 2048;   // the source files ship 4K maps; 2K is plenty for a gun on screen and saves ~1 GB of VRAM

function shrinkTexture(tex) {
  const im = tex?.image;
  if (!im || !im.width || Math.max(im.width, im.height) <= MAX_TEX) return;
  const k = MAX_TEX / Math.max(im.width, im.height), c = document.createElement('canvas');
  c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
  im.close?.(); tex.image = c; tex.needsUpdate = true;
}

/** Load one weapon GLB and return a group in viewmodel space with 'muzzle' / 'port' markers. */
async function loadWeaponGLB(loader, cfg) {
  const gltf = await loader.loadAsync('_asset/' + cfg.file);
  const root = gltf.scene;
  if (cfg.root) { const r = root.children[0]; r.position.set(0, 0, 0); r.scale.set(1, 1, 1); r.rotation.set(...cfg.root); }
  const seen = new Set();
  root.traverse(o => {
    if (!o.isMesh) return;
    o.frustumCulled = false;
    for (const m of [o.material].flat()) for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap'])
      if (m[key] && !seen.has(m[key])) { seen.add(m[key]); shrinkTexture(m[key]); }
  });
  const turn = new THREE.Group(); turn.rotation.y = cfg.yaw || 0; turn.add(root);
  const fit = new THREE.Group(); fit.add(turn); fit.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(fit, true);   // precise: rotated nodes inflate the quick AABB
  fit.scale.setScalar(cfg.len / box.getSize(new THREE.Vector3()).z); fit.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(fit, true);
  const size = box.getSize(new THREE.Vector3());
  fit.position.set((cfg.x || 0) - (box.min.x + box.max.x) / 2, cfg.top - box.max.y, cfg.muzzleZ - box.min.z);
  const g = new THREE.Group(); g.add(fit);
  const boreY = cfg.top - cfg.bore * size.y;
  const marker = (name, x, y, z) => { const o = new THREE.Object3D(); o.name = name; o.position.set(x, y, z); g.add(o); };
  marker('muzzle', cfg.x || 0, boreY, cfg.muzzleZ);
  marker('port', size.x / 2, boreY, cfg.muzzleZ + cfg.port * cfg.len);
  return g;
}

const glowTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  // star-shaped muzzle flash
  g.translate(32, 32);
  for (let i = 0; i < 6; i++) {
    g.rotate(Math.PI / 3);
    const gr = g.createLinearGradient(0, 0, 0, -32); gr.addColorStop(0, 'rgba(255,250,220,1)'); gr.addColorStop(1, 'rgba(255,160,40,0)');
    g.fillStyle = gr; g.beginPath(); g.moveTo(-5, 0); g.lineTo(0, -32 + (i % 2) * 10); g.lineTo(5, 0); g.fill();
  }
  const r = g.createRadialGradient(0, 0, 0, 0, 0, 16); r.addColorStop(0, 'rgba(255,255,240,1)'); r.addColorStop(1, 'rgba(255,190,60,0)');
  g.fillStyle = r; g.beginPath(); g.arc(0, 0, 16, 0, Math.PI * 2); g.fill();
  return new THREE.CanvasTexture(c);
})();

export class WeaponViewModel {
  constructor(ctx) {
    this.ctx = ctx;
    const scene = this.scene = new THREE.Scene();
    scene.environment = ctx.scene.environment;
    const fill = this.fill = new THREE.HemisphereLight(0xf4efe9, 0x8a7a6a, 2.0); scene.add(fill);
    const key = this.key = new THREE.DirectionalLight(0xfff4e6, 2.2); key.position.set(-0.4, 1, 1); scene.add(key);   // from over the shoulder so the faces we see are lit
    this.camera = new THREE.PerspectiveCamera(ctx.camera.fov, innerWidth / innerHeight, 0.01, 10);
    this.flashLight = new THREE.PointLight(0xffc060, 0, 1.2, 2); scene.add(this.flashLight);

    this.rig = new THREE.Group(); scene.add(this.rig);
    this.kickGrp = new THREE.Group(); this.rig.add(this.kickGrp);
    this.models = {};
    for (const k of ['handgun', 'mg', 'shotgun', 'grenade']) { const m = this.build(k); m.visible = false; this.kickGrp.add(m); this.models[k] = m; }
    this.current = 'handgun'; this.models.handgun.visible = true;
    this.loadModels();   // swap in the real GLB guns as they arrive (primitive guns stand in until then)

    this.flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 }));
    this.flash.renderOrder = 10; this.flashT = 1;
    this.kickGrp.add(this.flash);

    // springs: recoil (fast) and cover/swap transitions (snappy, slightly bouncy)
    this.kz = new Spring(260, 22); this.kp = new Spring(240, 20); this.kr = new Spring(200, 18);
    this.tilt = new Spring(140, 11); this.dip = new Spring(160, 13); this.yaw = new Spring(150, 12);
    this.aimQ = new THREE.Quaternion(); this.spin = 0; this.spinV = 0; this.t = 0;
    this.shells = [];
    this.shellGeo = { brass: new THREE.CylinderGeometry(0.0045, 0.0045, 0.02, 6).rotateZ(Math.PI / 2), hull: new THREE.CylinderGeometry(0.009, 0.009, 0.045, 8).rotateZ(Math.PI / 2) };
    this.shellMat = { brass: new THREE.MeshStandardMaterial({ color: 0xd8a840, metalness: 0.8, roughness: 0.3 }), hull: new THREE.MeshStandardMaterial({ color: 0xb02a20, roughness: 0.6 }) };

    addEventListener('resize', () => { this.camera.aspect = innerWidth / innerHeight; this.camera.updateProjectionMatrix(); });
    ctx.bus.on('coverChanged', ({ inCover }) => inCover ? this.lowerWeapon() : this.readyWeapon());
    ctx.bus.on('weaponChanged', ({ weapon }) => this.setWeapon(weapon));
  }

  // ---------------- models (metres; barrel along -Z; grip near origin) ----------------
  build(kind) {
    const g = new THREE.Group();
    const M = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.55, metalness: 0.0, flatShading: true, ...o });
    const metal = M(0x3a3a40, { metalness: 0.75, roughness: 0.35 }), dark = M(0x1e1e22, { metalness: 0.6, roughness: 0.45 });
    const wood = M(0x6a3e1c), brass = M(0xc9a040, { metalness: 0.85, roughness: 0.3 });
    const glove = M(0x5a3a22), sleeve = M(0x6e5038), cuff = M(0x3e2a1a);
    const box = (w, h, d, m, x, y, z, rx = 0, ry = 0, rz = 0) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.rotation.set(rx, ry, rz); g.add(o); return o; };
    const cyl = (r1, r2, len, m, x, y, z, seg = 10, parent = g) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, len, seg).rotateX(Math.PI / 2), m); o.position.set(x, y, z); parent.add(o); return o; };
    const marker = (name, x, y, z) => { const o = new THREE.Object3D(); o.position.set(x, y, z); o.name = name; g.add(o); return o; };
    // gloved hand + sleeve, shared by all guns
    box(0.075, 0.06, 0.09, glove, 0.003, -0.055, 0.045, -0.25);
    box(0.02, 0.05, 0.03, glove, -0.035, -0.035, 0.01, 0, 0, 0.3);              // thumb
    cyl(0.042, 0.04, 0.05, cuff, 0.005, -0.075, 0.105);
    const sl = cyl(0.048, 0.055, 0.4, sleeve, 0.02, -0.12, 0.3); sl.rotation.x = Math.PI / 2 + 0.25;
    if (kind === 'handgun') {          // single-action revolver
      box(0.034, 0.06, 0.11, metal, 0, 0.005, -0.02);
      cyl(0.024, 0.024, 0.055, dark, 0, 0.012, -0.03, 6);
      cyl(0.009, 0.009, 0.16, metal, 0, 0.02, -0.15);
      cyl(0.006, 0.006, 0.13, dark, 0, 0.004, -0.13);                             // ejector rod
      box(0.004, 0.012, 0.008, metal, 0, 0.033, -0.222);                           // front sight
      box(0.012, 0.025, 0.02, dark, 0, 0.04, 0.035, 0.5);                          // hammer
      box(0.03, 0.085, 0.042, wood, 0, -0.045, 0.045, -0.35);                      // grip
      box(0.006, 0.03, 0.015, brass, 0, -0.02, 0.012, 0.4);                        // trigger guard
      marker('muzzle', 0, 0.02, -0.235); marker('port', 0.02, 0.02, -0.02);
    } else if (kind === 'mg') {        // hand-cranked gatling carbine
      box(0.07, 0.08, 0.2, metal, 0, 0.01, -0.04);
      const barrels = new THREE.Group(); barrels.position.set(0, 0.02, -0.14); g.add(barrels);
      for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; cyl(0.007, 0.007, 0.32, dark, Math.cos(a) * 0.022, Math.sin(a) * 0.022, -0.16, 6, barrels); }
      cyl(0.034, 0.034, 0.02, brass, 0, 0, -0.02, 12, barrels); cyl(0.032, 0.032, 0.015, brass, 0, 0, -0.3, 12, barrels);
      g.userData.barrels = barrels;
      cyl(0.045, 0.045, 0.018, brass, 0, 0.06, -0.05, 14).rotation.set(0, 0, 0); g.children.at(-1).geometry.rotateX(-Math.PI / 2);   // flat pan magazine on top
      box(0.01, 0.05, 0.01, brass, 0.045, -0.005, 0.0); box(0.03, 0.01, 0.01, wood, 0.06, -0.03, 0.0);  // crank
      box(0.034, 0.09, 0.045, wood, 0, -0.05, 0.06, -0.3);
      box(0.05, 0.06, 0.16, wood, 0, -0.02, 0.18, 0.15);                                         // stock
      marker('muzzle', 0, 0.02, -0.47); marker('port', 0.04, 0.03, -0.03);
    } else if (kind === 'shotgun') {   // double-barrel coach gun
      for (const s of [-1, 1]) cyl(0.012, 0.012, 0.46, metal, s * 0.013, 0.025, -0.22, 10);
      box(0.026, 0.01, 0.44, dark, 0, 0.04, -0.21);                                  // rib
      box(0.05, 0.045, 0.1, metal, 0, 0.012, 0.01);                                  // receiver
      box(0.05, 0.035, 0.2, wood, 0, 0.0, -0.13);                                    // forend
      box(0.04, 0.09, 0.05, wood, 0, -0.045, 0.07, -0.35);                           // grip
      box(0.045, 0.07, 0.2, wood, 0, -0.02, 0.2, 0.12);                              // stock
      box(0.008, 0.03, 0.012, dark, 0, 0.045, 0.045, 0.5);                           // hammers
      marker('muzzle', 0, 0.025, -0.455); marker('port', 0.03, 0.04, 0.0);
    } else {                           // drum grenade launcher
      cyl(0.034, 0.034, 0.28, metal, 0, 0.03, -0.18, 12);
      cyl(0.038, 0.038, 0.02, brass, 0, 0.03, -0.32, 12);
      const drum = cyl(0.062, 0.062, 0.1, dark, 0, 0.0, -0.01, 8);
      for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; cyl(0.014, 0.014, 0.102, brass, Math.cos(a) * 0.04, Math.sin(a) * 0.04, -0.01, 8); }
      g.userData.barrels = drum;
      box(0.012, 0.03, 0.05, dark, 0, 0.075, -0.06);                                 // ladder sight
      box(0.04, 0.09, 0.05, wood, 0, -0.06, 0.07, -0.3);
      box(0.045, 0.06, 0.18, wood, 0, -0.03, 0.18, 0.12);
      marker('muzzle', 0, 0.03, -0.33); marker('port', 0.04, 0.03, 0);
    }
    g.traverse(o => { o.frustumCulled = false; });
    return g;
  }

  loadModels() {
    const loader = new GLTFLoader();
    for (const [key, cfg] of Object.entries(GLB_WEAPONS)) {
      loadWeaponGLB(loader, cfg).then(g => {
        const old = this.models[key];
        g.visible = old.visible; this.kickGrp.remove(old); this.kickGrp.add(g); this.models[key] = g;
      }).catch(err => console.warn('weapon model failed, keeping placeholder:', cfg.file, err));
    }
  }

  // ---------------- public API ----------------
  /** Match the gun to the time of day. */
  setLight({ fill, key, color, env }) { this.fill.intensity = fill; this.key.intensity = key; this.key.color.set(color); this.scene.environment = env; }
  setWeapon(key) {
    if (!this.models[key] || key === this.current) return;
    this.models[this.current].visible = false; this.models[key].visible = true; this.current = key;
    this.dip.x -= 0.12; this.tilt.v += 4;                // quick swap dip
  }
  /** Ready Weapon: popping out of cover — snaps up with a small overshoot and cant. */
  readyWeapon() { this.dip.v += 1.4; this.tilt.v -= 5; this.yaw.v -= 2; }
  /** Lower Weapon: ducking — tips down and rolls in toward the body. */
  lowerWeapon() { this.dip.v -= 1.2; this.tilt.v += 6; this.yaw.v += 2; }

  /** Procedural recoil kick for one shot. */
  recoil(kick) {
    this.kz.x += kick.z;                                  // instant slide back (+Z = toward the camera)
    this.kp.x += kick.pitch * (0.85 + Math.random() * 0.3);
    this.kr.x += (Math.random() * 2 - 1) * kick.roll;
    this.spinV += 30;                                     // spins the gatling barrels / launcher drum
  }
  muzzleFlash() {
    const m = this.models[this.current].getObjectByName('muzzle');
    this.flash.position.copy(m.position);
    const big = this.current === 'shotgun' || this.current === 'grenade';
    this.flash.scale.setScalar((big ? 0.16 : 0.1) * (0.8 + Math.random() * 0.4));
    this.flash.material.rotation = Math.random() * Math.PI;
    this.flashT = 0;
    this.flashLight.position.copy(this.flash.getWorldPosition(new THREE.Vector3()));
    this.flashLight.intensity = big ? 3 : 1.8;
  }
  ejectShell(type) {
    if (!type) return;
    const port = this.models[this.current].getObjectByName('port');
    const s = new THREE.Mesh(this.shellGeo[type], this.shellMat[type]);
    s.position.copy(port.getWorldPosition(new THREE.Vector3()));
    s.frustumCulled = false; this.scene.add(s);
    const v = new THREE.Vector3(0.9 + Math.random() * 0.5, 0.9 + Math.random() * 0.5, 0.25 + Math.random() * 0.3);
    this.shells.push({ s, v, spin: new THREE.Vector3(Math.random() * 30, Math.random() * 30, Math.random() * 30), t: 0 });
    if (this.shells.length > 24) { const o = this.shells.shift(); this.scene.remove(o.s); }
  }
  /** Muzzle_Point in WORLD space (for tracers / world lights). */
  muzzleWorld(out = new THREE.Vector3()) {
    this.rig.updateMatrixWorld(true);
    this.models[this.current].getObjectByName('muzzle').getWorldPosition(out);   // camera space, metres
    out.multiplyScalar(this.ctx.unit);
    return this.ctx.camera.localToWorld(out);
  }

  /**
   * s: { expose 0..1, moving bool, aim {x,y} NDC, aimDist (metres to the world point under the crosshair) }
   */
  update(dt, s) {
    this.t += dt;
    // pose: lowered in cover, ready when exposed, carried while walking the rail
    const e = smooth(THREE.MathUtils.clamp(s.expose, 0, 1));
    const base = s.moving ? WALK : null;
    const pos = base ? base.pos.clone() : LOWERED.pos.clone().lerp(READY.pos, e);
    const rx = base ? base.rot.x : lerp(LOWERED.rot.x, READY.rot.x, e);
    const ry = base ? base.rot.y : lerp(LOWERED.rot.y, READY.rot.y, e);
    const rz = base ? base.rot.z : lerp(LOWERED.rot.z, READY.rot.z, e);
    if (s.moving) { pos.y += Math.abs(Math.sin(this.t * 7)) * 0.012; pos.x += Math.sin(this.t * 3.5) * 0.008; }
    else pos.y += Math.sin(this.t * 1.6) * 0.0025;     // idle breathing sway
    const tilt = this.tilt.update(dt), dip = this.dip.update(dt), yaw = this.yaw.update(dt);
    pos.y += dip * 0.25;
    pos.x += s.aim.x * AIM_SLIDE.x * e; pos.y += s.aim.y * AIM_SLIDE.y * e;
    this.rig.position.copy(pos);

    // aim tracking: point the barrel at the world point under the crosshair (only when readied)
    const dir = new THREE.Vector3(s.aim.x, s.aim.y, 0.5).unproject(this.camera).normalize();
    const target = dir.multiplyScalar(Math.max(2, s.aimDist));
    // measured from the barrel line (not the grip), as yaw + pitch so the gun stays upright. No turn limit:
    // the barrel must keep following the pointer all the way to the screen edges.
    const muzzle = this.models[this.current].getObjectByName('muzzle').position;
    const bore = new THREE.Vector3(muzzle.x, muzzle.y, 0).applyQuaternion(this.aimQ).add(pos);
    target.sub(bore).normalize();
    const want = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.asin(target.y), Math.atan2(-target.x, -target.z), 0, 'YXZ'));
    this.aimQ.slerp(want, 1 - Math.exp(-AIM_FOLLOW * dt));
    const poseQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx - dip * 0.8, ry + yaw * 0.1, rz + tilt * 0.12));
    this.rig.quaternion.copy(new THREE.Quaternion().slerp(this.aimQ, s.moving ? 0 : e)).multiply(poseQ);

    // recoil springs
    this.kickGrp.position.z = this.kz.update(dt);
    this.kickGrp.rotation.x = this.kp.update(dt);
    this.kickGrp.rotation.z = this.kr.update(dt);
    // spinning barrels / drum
    this.spinV *= Math.exp(-4 * dt); this.spin += this.spinV * dt;
    const b = this.models[this.current].userData.barrels; if (b) b.rotation.z = this.spin;
    // flash
    this.flashT += dt;
    this.flash.material.opacity = this.flashT < 0.05 ? 1 : 0;
    this.flashLight.intensity = this.flashT < 0.06 ? this.flashLight.intensity : 0;
    // shells (simple physics in camera space)
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const sh = this.shells[i]; sh.t += dt;
      sh.v.y -= 6 * dt; sh.s.position.addScaledVector(sh.v, dt);
      sh.s.rotation.x += sh.spin.x * dt; sh.s.rotation.y += sh.spin.y * dt; sh.s.rotation.z += sh.spin.z * dt;
      if (sh.t > 0.8) { this.scene.remove(sh.s); this.shells.splice(i, 1); }
    }
    this.rig.visible = !s.hidden;
  }

  /** Draw after the world, on top of it (depth cleared so the gun never clips into walls). */
  render(renderer) {
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
  }
}
