// =====================================================================
//  THE TRAIN: the third place to fight in. You ride in an open carriage; an outlaw train pulls up beside you.
//  First area here: on the left. Then your train changes track and the second area comes on the right.
//  Testing: add ?place=train to the address to stay here.
//
//  How it moves: your carriage and the stopped-beside-you outlaw train never move in the game's own coordinates, so aiming,
//  cover, bosses and barrels work as anywhere else. The desert, tracks, wheels and smoke move past instead.
//
//  models/train_shootout.glb is made by:  blender -b -P "Train Shootout/build_train.py" -- game
//  Positions below: x = right, y = toward the locomotive, height 0 = the wagon floor (the same on every wagon).
//  If you move crates or doors in the script (block "if GAME"), update the tables here too.
// =====================================================================
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const TRAIN_FILE = 'models/train_shootout.glb';
const GAP = 9, RAIL = 0.31, FLOOR = 0.85, LIFT = RAIL + FLOOR;      // distance between the tracks, rail height, floor above the rail: as in the script
const TILE = 60, TILES = 4, SPEED = 19.2;                            // metres; metres a second
const CROSS_LEN = 60, CROSS_FROM = 80, CROSS_TO = -50;               // the crossover: its length, and where its middle starts and ends (metres ahead of you)
const ARRIVE = 4.6, FAR = 115;                                       // seconds an outlaw train takes to catch up, and from how far behind
const CHIMNEY = [3.05, 3.62], PUFFS = 14;
const at = (x, y, z = 0) => new THREE.Vector3(x, z, -y);
const { clamp, lerp } = THREE.MathUtils, smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const rnd = (a, b) => a + Math.random() * (b - a), shuffled = a => a.slice().sort(() => Math.random() - 0.5);

// The outlaw train, in its own metres: x = toward you (0 = middle of the wagon), y = toward its locomotive.
const FLAT = { half: 5.0, w: 1.7 }, BOX_Y = 10.65;                   // the flat wagon opposite you, and the middle of the boxcar at each end of it
const CRATES = [-3.75, -1.95, 0.1, 2.35, 4.05];                      // a man can crouch behind each of these
const OPEN = [[-0.5, 3.1], [-0.6, 1.2], [-0.5, -2.9], [-0.6, -0.9]]; // he walks out of a boxcar's end door to here
const BOSS = [[-0.55, -3.6], [-0.55, -1.8], [-0.55, 0], [-0.55, 1.8], [-0.55, 3.6]];
// Where you stand (x = away from the outlaws) and how far you look toward the front of the train (degrees)
const VIEWS = [{ y: -0.4, turn: 5 }, { y: 0.3, turn: 9 }, { y: -0.7, turn: 19 }];      // the last one sees into the front boxcar's side door

/** Load it in the background. */
export async function loadTrain() {
  const gltf = await new GLTFLoader().loadAsync(TRAIN_FILE);
  return new Train(gltf.scene);
}

class Train {
  constructor(src) {
    src.updateMatrixWorld(true);
    let map = null, glow = null;
    src.traverse(o => { if (o.isMesh) { map ??= o.material.map; glow ??= o.material.emissiveMap; } });
    const mat = name => new THREE.MeshStandardMaterial({ name, map, emissiveMap: glow, emissive: glow ? 0xffffff : 0, emissiveIntensity: 0.9, roughness: 1, metalness: 0, side: THREE.DoubleSide, fog: false });
    this.wood = mat('train_wood'); this.sand = mat('train_ground'); this.far = mat('train_far');
    this.far.emissiveMap = map; this.far.emissiveIntensity = 0.35;       // the hazy distance: brighter and flatter
    dissolveEnds(this.sand);
    this.group = new THREE.Group(); this.group.name = 'train'; this.group.visible = false;
    this.world = new THREE.Group(); this.world.position.y = -LIFT; this.group.add(this.world);       // slides sideways when you change track
    this.wheels = []; this.puffs = []; this.scroll = 0; this.t = 0; this.bob = 0;
    const get = n => src.getObjectByName(n);
    // desert
    this.tiles = [...Array(TILES)].map((_, i) => this.body(get(`Tile_${i}`), this.sand, this.world));
    this.crossover = this.body(get('Crossover_Root'), this.sand, this.world); this.crossover.visible = false;
    this.backdrop = this.body(get('Backdrop'), this.far, this.world); this.backdrop.children.forEach(m => { m.castShadow = m.receiveShadow = false; });
    // your train
    this.puffGeo = this.merged(get('Puff'), () => true); this.puffMat = new THREE.MeshStandardMaterial({ color: 0xfff6ea, roughness: 1, flatShading: true, emissive: 0x8a7868, emissiveIntensity: 0.55, fog: false });
    this.mine = [['Player_Carriage_Root', 0], ['Player_Tender_Root', 8.35], ['Player_Loco_Root', 14.55], ['Player_Coach_Root', -11.65]].map(([n, y]) => {
      const pivot = new THREE.Group(), inner = this.body(get(n), this.wood, pivot, 'mine'); inner.position.z = y; pivot.position.set(0, -LIFT, -y); this.group.add(pivot);
      if (n.includes('Loco')) this.smoke(inner, y, 'mine');
      return { pivot, y, inner };
    });
    this.carriage = this.mine[0].inner.userData.solid;
    // the two outlaw trains: brown on the left, red on the right
    this.foes = [['Enemy_Left', -1], ['Enemy_Right', 1]].map(([n, side]) => {
      const root = new THREE.Group(); root.position.set(side * GAP, -LIFT, 0); this.group.add(root);
      const inner = this.body(get(n), this.wood, root, n), doors = [];
      get(n).traverse(o => { if (/^Door_[FR]/.test(o.name)) {
        const m = new THREE.Mesh(this.merged(o, () => true), this.wood); m.castShadow = m.receiveShadow = true; m.geometry.computeBoundsTree(); inner.add(m); doors.push(m);
      } });
      this.smoke(inner, 24.7, n);
      return { name: n, side, root, doors, meshes: [inner.userData.solid, ...doors] };
    });
    this.meshes = []; this.center = new THREE.Vector3(0, 0, 0); this.radius = 26; this.castTop = 2.1; this.look = 'train'; this.outdoors = true;
    this.reset();
  }
  /** One geometry from everything under `o` that passes the test. */
  merged(o, want) {
    const parts = [];
    o.traverse(m => {
      if (!m.isMesh) return;
      let skip = false; for (let q = m; q && q !== o; q = q.parent) if (!want(q.name)) skip = true;
      if (skip) return;
      const g = m.geometry.clone().applyMatrix4(m.matrixWorld);
      for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
      parts.push(g);
    });
    return parts.length > 1 ? mergeGeometries(parts) : parts[0];
  }
  /** A still body as one mesh, plus its wheels and coupling rods as instances that turn. */
  body(o, material, parent, owner = null) {
    const g = new THREE.Group(), solid = new THREE.Mesh(this.merged(o, n => !/^(Wheel_|Rod|Door_[FR])/.test(n)), material);
    solid.castShadow = solid.receiveShadow = true; solid.geometry.computeBoundsTree(); g.add(solid); g.userData.solid = solid; parent.add(g);
    if (!owner) return g;
    const kinds = new Map();
    o.traverse(m => {
      const w = /^Wheel_(\d+)_/.exec(m.name), rod = /^Rod/.test(m.name); if (!m.isMesh || !(w || rod)) return;
      const key = m.geometry.uuid; if (!kinds.has(key)) kinds.set(key, { geo: m.geometry, r: rod ? 0.75 : +w[1] / 100, rod, at: [] });
      kinds.get(key).at.push(new THREE.Vector3().setFromMatrixPosition(m.matrixWorld));
    });
    for (const k of kinds.values()) {
      const inst = new THREE.InstancedMesh(k.geo, material, k.at.length); inst.castShadow = true; inst.frustumCulled = false; inst.raycast = () => {};
      g.add(inst); this.wheels.push({ inst, ...k, owner });
    }
    return g;
  }
  smoke(parent, y, owner) {
    const inst = new THREE.InstancedMesh(this.puffGeo, this.puffMat, PUFFS); inst.frustumCulled = false; inst.raycast = () => {}; parent.add(inst);
    this.puffs.push({ inst, y, owner, list: [...Array(PUFFS)].map((_, i) => ({ at: i / PUFFS, dx: rnd(-1.1, 1.1), up: rnd(2.2, 4.4), big: rnd(0.8, 1.4), spin: rnd(0, 6) })) });
  }

  /** Moonlit desert: bluer and darker. The hazy distance and the smoke shine a little by themselves, much less at night. */
  setNight(on) { for (const m of [this.sand, this.far]) m.color.set(on ? 0x8894c2 : 0xffffff); this.wood.color.set(on ? 0xc4ccee : 0xffffff); this.far.emissiveIntensity = on ? 0.05 : 0.35; this.puffMat.emissiveIntensity = on ? 0.15 : 0.55; this.puffMat.color.set(on ? 0x8d95ad : 0xfff6ea); }

  // ---- where things are ----
  reset() { this.side = 0; this.foe = this.last = this.leaving = null; this.phase = 'none'; this.cross = null; this.foes.forEach(f => { f.root.visible = false; }); this.setTrack(-1); this.crossover.visible = false; }
  /** Your track: outlaws come on `side` (-1 left, 1 right), so you ride on the other one. */
  setTrack(side) { this.track = side; this.world.position.x = side * GAP / 2; for (const c of this.mine) { c.pivot.position.x = 0; c.pivot.rotation.y = 0; } }
  get offset() { return this.foe ? this.foe.root.position.z : 0; }
  /** Seconds until the outlaw train is alongside. */
  untilReady() { return this.phase === 'wait' ? this.delay + ARRIVE + 0.7 : this.phase === 'come' ? Math.max(0, ARRIVE - this.pt) + 0.7 : 0; }
  /** Do something while the outlaw train counts as already standing beside you (choosing places, putting barrels on it). */
  atRest(fn) {
    const f = this.foe, { x, z } = f.root.position, doors = f.doors.map(d => d.position.z);
    f.root.position.set(f.side * GAP, -LIFT, 0); f.doors.forEach(d => { d.position.z = -DOOR; }); f.root.updateMatrixWorld(true);
    try { return fn(); } finally { f.root.position.set(x, -LIFT, z); f.doors.forEach((d, i) => { d.position.z = doors[i]; }); f.root.updateMatrixWorld(true); }
  }
  /** On the flat wagon? Bosses stay there. */
  inside = p => this.foe && Math.abs(p.y) < 0.15 && Math.abs(p.z) < FLAT.half - 0.1 && Math.abs(p.x - this.foe.side * GAP) < FLAT.w - 0.1;

  /** The next outlaw train: straight away, or after your train has changed track. */
  bring(side, changeTrack) {
    this.foes.forEach(f => { f.root.visible = false; });
    this.side = side; this.foe = this.foes.find(f => f.side === side); this.foe.root.position.z = FAR; this.foe.doors.forEach(d => { d.position.z = 0; });
    this.phase = 'wait'; this.pt = 0; this.delay = 0; this.foe.back = undefined;
    if (changeTrack) {
      this.leaving = this.last; if (this.leaving) this.leaving.root.visible = (this.leaving.back ?? 23) < 170;
      this.cross = { from: this.track, to: side, c: CROSS_FROM }; this.crossover.visible = true;
      this.crossover.scale.x = side < 0 ? -1 : 1;                    // the model runs from the right track to the left one
      this.delay = 3.4;
    } else { this.setTrack(side); this.cross = this.leaving = null; this.crossover.visible = false; }
    this.last = this.foe;
  }
  /** Area won: the outlaw train brakes and drops behind. */
  leave() { if (this.foe && this.phase !== 'go') { this.phase = 'go'; this.pt = 0; } }

  update(dt, ctx) {
    this.t += dt; this.scroll += SPEED * dt; this.bob = Math.sin(this.t * 9.1) * 0.004 + Math.sin(this.t * 14.3) * 0.003;
    const span = TILE * TILES;
    this.tiles.forEach((g, i) => { g.position.z = ((this.scroll + i * TILE) % span) - 125; });         // z grows toward the back
    // changing track: the world slides sideways under you, your other wagons follow round the bend
    const x = this.cross;
    if (x) {
      x.c -= SPEED * dt; this.crossover.position.z = -x.c;
      const lateral = y => -lerp(x.from, x.to, smooth((y - x.c) / CROSS_LEN + 0.5)) * GAP / 2, here = lateral(0);
      this.world.position.x = -here;
      for (const c of this.mine) if (c.y) { c.pivot.position.x = lateral(c.y) - here; c.pivot.rotation.y = -Math.atan((lateral(c.y + 2) - lateral(c.y - 2)) / 4); }
      ctx.timeOfDay.aimSun(...sunFrom(lerp(x.from, x.to, smooth((-x.c) / CROSS_LEN + 0.5))));
      if (x.c < CROSS_TO) { this.setTrack(x.to); this.crossover.visible = false; this.cross = null; }
    }
    // the outlaw trains
    const back = t => t < 2.4 ? 4 * t * t : 23 + SPEED * (t - 2.4);                                     // full brakes, then it stands still in the desert
    const old = this.leaving;
    if (old) { old.back = (old.back ?? 23) + SPEED * dt; old.root.position.z = old.back; old.root.position.x = old.side * GAP + this.world.position.x - old.side * GAP / 2; if (old.back > 170) { old.root.visible = false; this.leaving = null; } }
    const f = this.foe; let extra = 0;
    if (f) {
      this.pt += dt;
      if (this.phase === 'wait' && this.pt >= this.delay) { this.phase = 'come'; this.pt = 0; f.root.visible = true; }
      if (this.phase === 'come') {
        const k = Math.min(1, this.pt / ARRIVE), z = FAR * (1 - k) ** 2.2; extra = (f.root.position.z - z) / Math.max(dt, 1e-4); f.root.position.z = z;
        f.root.position.x = this.world.position.x + f.side * GAP / 2;
        f.doors.forEach(d => { d.position.z = -DOOR * smooth((this.pt - ARRIVE + 0.2) / 0.7); });         // the side doors slide open at the end
        if (this.pt >= ARRIVE + 0.6) { this.phase = 'here'; f.root.position.set(f.side * GAP, -LIFT, 0); f.doors.forEach(d => { d.position.z = -DOOR; }); }
      }
      if (this.phase === 'go') { const z = back(this.pt); extra = -(z - f.root.position.z) / Math.max(dt, 1e-4); f.root.position.z = f.back = z; f.doors.forEach(d => { d.position.z = -DOOR * (1 - smooth(this.pt / 0.8)); }); if (z > 170) f.root.visible = false; }
      for (const b of ctx.barrels.list) { b.restZ ??= b.obj.position.z; b.obj.position.z = b.restZ + (this.phase === 'here' ? 0 : f.root.position.z); }
    }
    // hats and broken shields that fly off the wagon are left behind
    for (const d of ctx.debris) if (f && (Math.abs(d.hat.position.x - f.side * GAP) > FLAT.w || Math.abs(d.hat.position.z) > 15.5)) { d.floor = -LIFT; if (d.hat.position.y < -0.3) d.hat.position.z += SPEED * dt; }
    // wheels, rods, smoke
    for (const w of this.wheels) {
      const foe = w.owner !== 'mine', mv = foe && f?.name === w.owner ? SPEED + extra : SPEED;
      w.a = (w.a || 0) - Math.max(0, mv) * dt / w.r;
      w.at.forEach((p, i) => {
        if (w.rod) M.makeTranslation(p.x, p.y + Math.sin(-w.a) * -0.3, p.z - Math.cos(w.a) * 0.3);
        else M.makeRotationX(w.a).setPosition(p);
        w.inst.setMatrixAt(i, M);
      });
      w.inst.instanceMatrix.needsUpdate = true;
    }
    for (const s of this.puffs) {
      s.list.forEach((p, i) => {
        const k = (this.t / 3.1 + p.at) % 1, rise = Math.min(1, k / 0.06), z = k < 0.06 ? 0.5 * rise : 0.5 + (k - 0.06) * 24;
        E.set(p.spin, p.spin + this.t * 0.4, 0); Q.setFromEuler(E);
        M.compose(P.set(p.dx * k, RAIL + CHIMNEY[1] + 0.7 * rise + p.up * Math.sqrt(Math.max(0, k - 0.06)), -(s.y + CHIMNEY[0]) + z), Q, S.setScalar(Math.max(0.001, p.big * (k < 0.3 ? lerp(0.15, 0.85, k / 0.3) : 0.85 * (1 - (k - 0.3) / 0.7)))));
        s.inst.setMatrixAt(i, M);
      });
      s.inst.instanceMatrix.needsUpdate = true;
    }
  }
}
const DOOR = 1.96;                                                    // how far a side door slides
const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), P = new THREE.Vector3(), S = new THREE.Vector3();
/** Low sun over your shoulder, so the outlaws' side is lit. */
const sunFrom = side => [-side * 0.62, 0.6, -0.42];

/** The ends of the desert strip dissolve into the far backdrop instead of popping in and out. */
function dissolveEnds(m) {
  m.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vAlong;').replace('#include <project_vertex>', '#include <project_vertex>\nvAlong = (modelMatrix * vec4(transformed, 1.0)).z;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vAlong;')
      .replace('#include <map_fragment>', '#include <map_fragment>\nfloat keep = smoothstep(-93.0, -66.0, vAlong) * (1.0 - smoothstep(60.0, 83.0, vAlong));\nif (keep < 0.999 && keep <= fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))) discard;');
  };
}

/** Pick where you stand and the places outlaws and bosses can use. `tools` as for the saloon, plus setMeshes(list) and aimSun(x, y, z). */
export function makeTrainStage(train, tools, prev) {
  const side = prev && train.side ? -train.side : -1;                  // left first, then the other side each time
  train.bring(side, !!prev && !!train.track && train.track !== side);
  const foe = train.foe; if (!train.cross) tools.aimSun(...sunFrom(side));
  tools.setMeshes(train.meshes = [train.carriage, ...foe.meshes]); train.group.updateMatrixWorld(true);
  return train.atRest(() => {
    let best = null;
    for (const v of shuffled(VIEWS)) { const st = buildStage(v, side, train, tools); if (!best || st.spots.length > best.spots.length) best = st; if (st.spots.length >= 6) { best = st; break; } }
    if (prev) { best.path = [prev.clone(), best.pos.clone()]; best.walkSpeed = 0.6; best.turnSpeed = 1.0; }      // step across the carriage while it changes track
    best.untilReady = () => train.untilReady(); best.atRest = fn => train.atRest(fn);
    return best;
  });
}
function buildStage(v, side, train, t) {
  const mid = side * GAP, foe = (x, y) => at(mid - side * x, y);       // the outlaw train's own metres -> the game's
  const pos = at(-side * 0.35, v.y).setY(t.eyeHeight), a = v.turn * Math.PI / 180;
  const look = pos.clone().add(new THREE.Vector3(side * Math.cos(a), 0, -Math.sin(a)).multiplyScalar(10)); look.y += 0.45;
  const cam = t.viewCam(pos, look), clear = t.popClear(pos, look), up = (p, h) => p.clone().setY(p.y + h), spots = [];
  const far = (p, d) => !spots.some(s => s.p.distanceTo(p) < d), seen = (p, h) => t.seen(pos, up(p, h), cam);
  const add = (p, entry, extra) => spots.push({ p, entries: [entry], barClear: clear(p, { bossBar: true }), ...extra });
  // crouched behind the crates (he sinks a little: the wagon's deep side boards hide the rest)
  for (const y of CRATES) {
    const p = t.floorAt(foe(0.42, y)); if (!p || !clear(p) || !seen(p, 1.5) || !seen(p, 1.75)) continue;
    add(p, { type: 'rise', drop: 0.72 });
  }
  // out of the boxcars' end doors, on to the flat wagon
  for (const [x, y] of shuffled(OPEN)) {
    const p = t.floorAt(foe(x, y)), e = Math.sign(y); if (!p || !clear(p) || !far(p, 1.15) || !seen(p, 1.35) || !seen(p, 1.75)) continue;
    add(p, { type: 'side', from: foe(-0.55, e * 7.6), via: foe(-0.1, e * 5.9) });
  }
  // in the boxcars' open side doors
  for (const e of [1, -1]) for (const dy of [-0.45, 0.45]) {
    const p = t.floorAt(foe(0.85, e * BOX_Y + dy)); if (!p || !clear(p) || !far(p, 0.85) || !seen(p, 1.35) || !seen(p, 1.75)) continue;
    add(p, { type: 'side', from: foe(-0.2, e * (BOX_Y + 2.4)) });
  }
  const bossNodes = BOSS.map(([x, y]) => t.floorAt(foe(x, y))).filter(p => p && t.roomy(p, 0.5));
  return { view: v, pos, look, spots, bossNodes, clear, path: null };
}
