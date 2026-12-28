// =====================================================================
//  Time of day: the town in daylight, at night, or in the original dusk.
//
//    dusk   the main menu look
//    day    blue sky, drifting clouds, warm sun
//    night  moon and stars, blue moonlight, lamps lit behind the windows
//    train  low golden sun over the desert: used automatically on the train (js/train.js)
//
//  The saloon and the train have their own day and night looks (saloon, saloon_night, train, train_night).
//  Every game and every change of place picks day or night, 50/50. For testing, add
//  ?time=day or ?time=night to the address to always get that one.
//  All the colours and brightness are in LOOKS: change them here.
// =====================================================================
import * as THREE from 'three';

export const LOOKS = {
  dusk: {
    top: 0x665c57, horizon: 0x8f857f, fog: [50, 260],
    sun: { color: 0xfff4e6, power: 1.6, from: [-0.5, 1, 0.45] }, fill: { sky: 0xf4efe9, ground: 0x8a7a6a, power: 0.9 },
    clouds: 0, stars: 0, disc: null, windows: 0, gun: { fill: 2.0, key: 2.2, color: 0xfff4e6 }, smoke: 0xffffff, mist: { color: 0xc9b8a6, strength: 0.9 },
  },
  day: {
    top: 0x2f78c4, horizon: 0xb4d3e6, fog: [80, 340],
    sun: { color: 0xffefd2, power: 2.3, from: [-0.55, 0.9, 0.45] }, fill: { sky: 0xe6f1ff, ground: 0xb8976e, power: 0.85 },
    clouds: 0.85, cloudColor: 0xf4f8fb, stars: 0, disc: { color: 0xfff3c8, size: 0.035, glow: 0.5 }, windows: 0, gun: { fill: 2.0, key: 2.6, color: 0xfff0d6 }, smoke: 0xffffff, mist: { color: 0xfff4e6, strength: 1.15 },
  },
  night: {
    top: 0x070c1e, horizon: 0x27345c, fog: [40, 220],
    sun: { color: 0xb4c8ff, power: 2.0, from: [-0.55, 0.8, 0.45] }, fill: { sky: 0xb2c2f0, ground: 0x7a7690, power: 1.9 },
    clouds: 0.5, cloudColor: 0x36436a, stars: 1, disc: { color: 0xc3c8d2, size: 0.05, glow: 0.3 }, windows: 0.85, gun: { fill: 1.1, key: 1.5, color: 0xc4d4ff }, smoke: 0x8089a4, mist: { color: 0xa3afd2, strength: 0.85 },
  },
  // inside the saloon by day: afternoon sun through the windows and warm lamps (see js/saloon.js)
  saloon: {
    top: 0xe8c48c, horizon: 0xf6dcae, fog: [80, 340],
    sun: { color: 0xffd59a, power: 5, from: [-1, 0.8, 0.24] }, fill: { sky: 0xffe6c4, ground: 0x9a6f48, power: 1.15 }, env: 0.55,
    clouds: 0, stars: 0, disc: null, windows: 0, gun: { fill: 1.7, key: 2.1, color: 0xffe2b4 }, smoke: 0xf2dcc0, mist: { color: 0xffffff, strength: 0 },
  },
  // inside the saloon at night: moonlight at the windows, the lamps do the work
  saloon_night: {
    top: 0x070c1e, horizon: 0x1c2850, fog: [80, 340],
    sun: { color: 0x9db8ff, power: 2.6, from: [-1, 0.8, 0.24] }, fill: { sky: 0xffc894, ground: 0x6a4630, power: 0.75 }, env: 0.35, lamps: 1.35,
    clouds: 0, stars: 1, disc: null, windows: 0, gun: { fill: 1.2, key: 1.7, color: 0xffcf94 }, smoke: 0xb8a48c, mist: { color: 0xffffff, strength: 0 },
  },
  // on the train by day: golden hour in the desert
  train: {
    top: 0x86aebf, horizon: 0xf4dcb4, fog: [300, 1200],
    sun: { color: 0xffd9a0, power: 3.0, from: [0.62, 0.6, -0.42] }, fill: { sky: 0xffeed8, ground: 0xb98a62, power: 1.0 }, env: 0.6,
    clouds: 0, stars: 0, disc: { color: 0xfff0c4, size: 0.035, glow: 0.5 }, windows: 0, gun: { fill: 1.9, key: 2.5, color: 0xffe6bc }, smoke: 0xfff0dc, mist: { color: 0xffffff, strength: 0 },
  },
  // on the train at night: moon and stars over the desert
  train_night: {
    top: 0x070c1e, horizon: 0x27345c, fog: [300, 1200],
    sun: { color: 0xb4c8ff, power: 2.3, from: [0.62, 0.6, -0.42] }, fill: { sky: 0xb2c2f0, ground: 0x7a7690, power: 1.7 }, env: 0.6,
    clouds: 0.4, cloudColor: 0x36436a, stars: 1, disc: { color: 0xc3c8d2, size: 0.05, glow: 0.3 }, windows: 0, gun: { fill: 1.1, key: 1.5, color: 0xc4d4ff }, smoke: 0x8089a4, mist: { color: 0xffffff, strength: 0 },
  },
};
const WINDOW_GLOW = 0xffa238;

/** Sky dome: gradient + optional clouds, stars and a sun / moon disc. */
export function makeSky() {
  const u = { top: { value: new THREE.Color() }, hor: { value: new THREE.Color() }, clouds: { value: 0 }, cloudCol: { value: new THREE.Color() }, stars: { value: 0 }, time: { value: 0 },
    discDir: { value: new THREE.Vector3(0, 1, 0) }, discCol: { value: new THREE.Color() }, discSize: { value: 0 }, discGlow: { value: 0 } };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: u,
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `varying vec3 vDir; uniform vec3 top, hor, discDir, discCol, cloudCol; uniform float clouds, stars, time, discSize, discGlow;
      float hash(vec3 p){ p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
      float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(vec3(i, 1.0)), hash(vec3(i + vec2(1, 0), 1.0)), f.x), mix(hash(vec3(i + vec2(0, 1), 1.0)), hash(vec3(i + vec2(1, 1), 1.0)), f.x), f.y); }
      void main(){
        vec3 d = normalize(vDir); float h = clamp(d.y, 0.0, 1.0);
        vec3 c = mix(hor, top, smoothstep(0.0, 0.6, h));
        if (stars > 0.0) {
          vec3 p = d * 95.0, cell = floor(p); float r = hash(cell);
          float s = smoothstep(0.30, 0.0, length(fract(p) - 0.5)) * step(0.982, r);
          c += vec3(0.85, 0.9, 1.0) * s * stars * smoothstep(0.02, 0.25, h) * (0.55 + 0.45 * sin(time * 1.7 + r * 900.0));
        }
        if (discSize > 0.0) {
          float a = acos(clamp(dot(d, discDir), -1.0, 1.0));
          c += discCol * discGlow * exp(-a * 9.0);
          c = mix(c, discCol, smoothstep(discSize, discSize * 0.88, a));
        }
        if (clouds > 0.0 && d.y > 0.01) {
          vec2 q = d.xz / (d.y + 0.18) * 1.6 + vec2(time * 0.012, 0.0);
          float n = noise(q) * 0.5 + noise(q * 2.1 + 7.0) * 0.27 + noise(q * 4.3 + 3.0) * 0.15 + noise(q * 8.7) * 0.08;
          c = mix(c, cloudCol, smoothstep(0.5, 0.72, n) * clouds * smoothstep(0.02, 0.2, d.y));
        }
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  }));
  sky.renderOrder = -1; sky.frustumCulled = false;
  return sky;
}

export class TimeOfDay {
  /** env: the neutral reflection map used by dusk and day; night gets a dim blue one made here. */
  constructor({ renderer, scene, sky, sun, fill, city, center, radius, unit, viewmodel, fx, mist }) {
    Object.assign(this, { scene, sky, sun, fill, center, radius, unit, viewmodel, fx, mist });
    this.env = { neutral: scene.environment, night: nightEnvironment(renderer) };
    // the town's window panes are its pure black materials: they light up at night
    this.panes = new Set();
    city.traverse(o => { if (o.isMesh) for (const m of [o.material].flat()) if (/^Material\.\d+$/.test(m.name) && m.color.r + m.color.g + m.color.b < 0.01) this.panes.add(m); });
    const forced = new URLSearchParams(location.search).get('time');
    this.forced = ['day', 'night', 'dusk'].includes(forced) ? forced : null;
    this.town = { center, radius }; this.room = null; this.time = 'dusk';
    this.set('dusk');
  }
  /** Moving to a place with its own light (js/saloon.js, js/train.js) or out to the town (null). Picks a new time of day. */
  setPlace(room) {
    ({ center: this.center, radius: this.radius } = room || this.town); this.room = room; this.shadowArea(this.radius);
    if (room && !room.outdoors) this.lamps ??= [[-0.7, 5.2, 1.1, 26, 16], [0, 2.9, -3.6, 9, 9], [0, 2.8, 5.0, 8, 9]].map(([x, y, z, power, reach]) => {   // chandelier, over the bar, under the front balcony
      const l = new THREE.PointLight(0xffb870, power, reach, 1.6); l.userData.power = power; l.position.set(x, y, z); this.scene.add(l); return l;
    });
    for (const l of this.lamps || []) l.visible = !!room && !room.outdoors;
    this.mist.enabled = !room;
    this.pickRandom();
  }
  /** Move the sun (the train turns it so that the outlaws' side is always lit). */
  aimSun(x, y, z) {
    const from = new THREE.Vector3(x, y, z).normalize();
    this.sun.position.copy(this.center).addScaledVector(from, this.radius * 2); this.sky.material.uniforms.discDir.value.set(from.x, 0.36, from.z).normalize();
  }
  shadowArea(r) {
    this.sun.target.position.copy(this.center); this.sun.target.updateMatrixWorld();
    Object.assign(this.sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 1, far: r * 4 }); this.sun.shadow.camera.updateProjectionMatrix();
  }
  /** Day or night, at random, in whichever place this is. */
  pickRandom() {
    this.time = this.forced || (Math.random() < 0.5 ? 'day' : 'night');
    this.set(this.room ? (this.room.look || 'saloon') + (this.time === 'night' ? '_night' : '') : this.time);
    this.room?.setNight?.(this.time === 'night');
  }
  set(name) {
    const L = LOOKS[name], S = this.sky.material.uniforms; this.current = name;
    S.top.value.set(L.top); S.hor.value.set(L.horizon); S.clouds.value = L.clouds; if (L.cloudColor) S.cloudCol.value.set(L.cloudColor); S.stars.value = L.stars;
    S.discSize.value = L.disc?.size || 0; S.discGlow.value = L.disc?.glow || 0; if (L.disc) S.discCol.value.set(L.disc.color);
    const from = new THREE.Vector3(...L.sun.from).normalize();
    S.discDir.value.set(from.x, 0.36, from.z).normalize();          // drawn lower than the light really is, so you get to see it over the roofs
    this.scene.background.set(L.horizon); this.scene.fog.color.set(L.horizon);
    this.scene.fog.near = L.fog[0] * this.unit; this.scene.fog.far = L.fog[1] * this.unit;
    this.sun.color.set(L.sun.color); this.sun.intensity = L.sun.power;
    this.sun.position.copy(this.center).addScaledVector(from, this.radius * 2);
    this.fill.color.set(L.fill.sky); this.fill.groundColor.set(L.fill.ground); this.fill.intensity = L.fill.power;
    this.scene.environment = /night/.test(name) ? this.env.night : this.env.neutral;
    this.scene.traverse(o => { if (/^(saloon_wood|train_)/.test(o.material?.name || '')) o.material.envMapIntensity = L.env ?? 1; });
    for (const l of this.lamps || []) l.intensity = l.userData.power * (L.lamps ?? 1);
    for (const m of this.panes) { m.emissive.set(WINDOW_GLOW); m.emissiveIntensity = L.windows; }
    this.viewmodel.setLight({ ...L.gun, env: this.scene.environment });
    this.fx.smokeTint.set(L.smoke);
    this.mist.setLook(L.mist); this.mist.reset();
  }
  update(dt) { this.sky.material.uniforms.time.value += dt; }
}

/** Dim blue surroundings, a little brighter overhead, with a pale patch so metal still catches the moon. */
function nightEnvironment(renderer) {
  const s = new THREE.Scene();
  const dome = new THREE.Mesh(new THREE.SphereGeometry(10, 24, 12), new THREE.MeshBasicMaterial({ color: 0x55648e, side: THREE.BackSide }));
  const moon = new THREE.Mesh(new THREE.SphereGeometry(1.6, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 2.8, 3.6) })); moon.position.set(-4, 7, 3.6);
  const ground = new THREE.Mesh(new THREE.CircleGeometry(10, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x34323e })); ground.position.y = -2;
  s.add(dome, moon, ground);
  const gen = new THREE.PMREMGenerator(renderer), tex = gen.fromScene(s, 0.04).texture;
  gen.dispose(); s.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); });
  return tex;
}
