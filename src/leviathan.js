// The Leviathan: a sky whale longer than the outpost. She drifts along the edge
// of sight until someone plays her the whole song at the Choir Spire. Then she
// comes down out of the dusk, circles low enough to board, and can be flown.
//
// The body is one skinned mesh on a chain of bones. Her head steers, and every
// bone behind it retraces the head's path at its own distance, with a swimming
// wave running down the length of her, so a turn travels from nose to fluke.
import * as THREE from 'three';
import { paint, merge } from './fauna.js';
import { rng, clamp, damp, lerp, noise2 } from './util.js';
import { WildlifeHull } from './wildlifeHull.js';

export const LENGTH = 132;
const SPINE = 18;
const GAP = LENGTH / (SPINE - 1);
const TRAIL_STEP = 1.5;
const SEAT = 0.2;          // where a rider sits, as a fraction of her length
const FIN_AT = 0.27, REAR_AT = 0.62;
const MIN_CLEAR = 15;      // spine height kept above ground and rock
export const CEILING = 232; // riders stay under the edge of the atmosphere

// half-width of the body along its length
const GIRTH = [[0, 0.03], [0.025, 5], [0.08, 9.2], [0.18, 12.6], [0.32, 13.6], [0.46, 11.8], [0.62, 7.6], [0.78, 4], [0.91, 2], [1, 0.9]];
function girth(u) {
  for (let i = 1; i < GIRTH.length; i++) {
    const [u1, w1] = GIRTH[i], [u0, w0] = GIRTH[i - 1];
    if (u <= u1) { const t = (u - u0) / (u1 - u0); return lerp(w0, w1, t * t * (3 - 2 * t)); }
  }
  return GIRTH[GIRTH.length - 1][1];
}
const tall = (u) => girth(u) * lerp(0.6, 0.8, clamp(u * 1.4 - 0.4, 0, 1));

// Bone order: the spine, then left and right front fins (3 each), then rear fins.
const FIN = SPINE, REAR = SPINE + 6, BONES = SPINE + 8;

function skin(g, weigh) {
  const p = g.attributes.position, n = p.count;
  const index = new Uint16Array(n * 4), weight = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const [a, b, t] = weigh(p.getX(i), p.getY(i), p.getZ(i));
    index[i * 4] = a; index[i * 4 + 1] = b;
    weight[i * 4] = 1 - t; weight[i * 4 + 1] = t;
  }
  g.setAttribute('skinIndex', new THREE.BufferAttribute(index, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4));
  return g;
}
const onSpine = (_x, _y, z) => {
  const k = clamp(z / GAP, 0, SPINE - 1.001), i = Math.floor(k);
  return [i, i + 1, k - i];
};

const FIN_SPAN = 44;
const RINGS = 64, SIDES = 36, FIN_RINGS = 12, FIN_SIDES = 10;
const DARK = new THREE.Color(0x2d2a66), BACK = new THREE.Color(0x4a3f95), FLANK = new THREE.Color(0x8a72c8), BELLY = new THREE.Color(0xf6dff0), GROOVE = new THREE.Color(0xc79fd0), PALE = new THREE.Color(0xb9d6ff);

function bodyGeometry() {
  const rings = RINGS, sides = SIDES, pos = [], idx = [];
  for (let i = 0; i <= rings; i++) {
    const u = Math.pow(i / rings, 1.25), w = girth(u), h = tall(u);
    for (let j = 0; j < sides; j++) {
      const a = (j / sides) * Math.PI * 2, s = Math.sin(a), c = Math.cos(a);
      // flatter sculpted cranium above, brow ridge near u=0.05, full grooved throat below
      const throat = s < 0 ? 1 + 0.3 * Math.exp(-(((u - 0.17) / 0.12) ** 2)) : 1;
      const brow = s > 0.35 ? 1 + 0.14 * Math.exp(-(((u - 0.06) / 0.035) ** 2)) : 1;
      pos.push(c * w, s * h * throat * brow, u * LENGTH);
    }
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < sides; j++) {
    const a = i * sides + j, b = i * sides + ((j + 1) % sides), c = a + sides, d = b + sides;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return paint(g, (c, x, y, z) => {
    const u = z / LENGTH, v = y / Math.max(tall(u), 0.5);
    c.copy(BELLY).lerp(FLANK, clamp((v + 0.42) * 3.2, 0, 1)).lerp(BACK, clamp((v - 0.15) * 2.2, 0, 1)).lerp(DARK, clamp((v - 0.72) * 2, 0, 0.8));
    // Clean Nyquist-safe anatomical baleen throat pleats (12 pleats across 36 radial vertices)
    if (v < -0.28 && u < 0.52 && Math.sin(Math.atan2(y, x) * 12) > 0.32) c.lerp(GROOVE, 0.72);
    // Subtle mandible crease along forward jaw
    if (u < 0.16 && Math.abs(v + 0.14) < 0.08) c.lerp(DARK, 0.55);
    if (v > -0.15) {
      const n = noise2(x * 0.34 + 40, z * 0.2 + y * 0.3);
      if (n > 0.7) c.lerp(PALE, (n - 0.7) * 1.9);
    }
  });
}

// A fin reaching along +x from its root, swept back along +z.
function finGeometry(span, chord, sweep, side, root) {
  const n = FIN_RINGS, m = FIN_SIDES, pos = [], idx = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n, c = lerp(chord, chord * 0.12, u ** 1.15) * (i === n ? 0.3 : 1);
    for (let j = 0; j < m; j++) {
      const a = (j / m) * Math.PI * 2;
      pos.push(side * u * span, Math.sin(a) * lerp(chord * 0.13, 0.12, u), -chord * 0.35 + c * 0.5 + Math.cos(a) * c * 0.5 + sweep * u ** 1.5);
    }
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
    const a = i * m + j, b = i * m + ((j + 1) % m), c = a + m, d = b + m;
    if (side > 0) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const tinted = paint(g, (c, x, y) => c.copy(y < 0 ? BELLY : BACK).lerp(y < 0 ? FLANK : PALE, clamp((Math.abs(x) / span) ** 2, 0, 1) * 0.7));
  return tinted.translate(...root);
}

const FIN_ROOT = [girth(FIN_AT) * 0.86, -tall(FIN_AT) * 0.3, FIN_AT * LENGTH];
const REAR_ROOT = [girth(REAR_AT) * 0.8, 0, REAR_AT * LENGTH];

function buildParts() {
  const body = [skin(bodyGeometry(), onSpine)];
  for (const side of [1, -1]) {
    const k = side > 0 ? 0 : 1, base = FIN + k * 3;
    body.push(skin(finGeometry(FIN_SPAN, 17, 20, side, [side * FIN_ROOT[0], FIN_ROOT[1], FIN_ROOT[2]]), (x) => {
      const u = clamp((Math.abs(x) - FIN_ROOT[0]) / (FIN_SPAN / 3), 0, 2), i = Math.min(1, Math.floor(u));
      return [base + i, base + i + 1, clamp(u - i, 0, 1)];
    }));
    body.push(skin(finGeometry(15, 8, 8, side, [side * REAR_ROOT[0], REAR_ROOT[1], REAR_ROOT[2]]), () => [REAR + k, REAR + k, 0]));
    body.push(skin(finGeometry(19, 9, 11, side, [side * 0.4, 0, LENGTH - 5]), () => [SPINE - 1, SPINE - 1, 0]));
  }

  const r = rng(3107);
  const surface = (u, a, lift = 0) => [Math.cos(a) * (girth(u) + lift), Math.sin(a) * (tall(u) + lift), u * LENGTH];
  const bare = (g) => { if (g.index) g = g.toNonIndexed(); g.deleteAttribute('uv'); return g; };
  const lights = [], gems = [], moss = [];
  const lamp = (u, a, size) => { const g = new THREE.SphereGeometry(size, 8, 6); g.scale(1, 0.72, 1.55); g.translate(...surface(u, a, -size * 0.2)); lights.push(skin(bare(g), onSpine)); };
  for (const sd of [1, -1]) {
    const aim = (a) => (sd > 0 ? a : Math.PI - a);
    for (let i = 0; i < 26; i++) lamp(0.09 + i * 0.033, aim(0.08 + Math.sin(i * 0.5) * 0.1), 0.62 - i * 0.012);
    for (let i = 0; i < 16; i++) lamp(0.14 + i * 0.042, aim(0.52 + Math.sin(i * 0.8) * 0.12), 0.4 - i * 0.009);
    // Smooth sculpted luminous eye sphere (layer 1 -> clean bloom, zero ink polygon!)
    const eyeGeo = new THREE.SphereGeometry(0.95, 12, 10);
    eyeGeo.scale(0.85, 0.82, 1.25);
    eyeGeo.translate(...surface(0.052, aim(0.2), -0.15));
    lights.push(skin(bare(eyeGeo), onSpine));
  }
  // Rays of light along the leading edge of each fin.
  for (const [k, sd] of [[0, 1], [1, -1]]) for (let i = 1; i < 9; i++) {
    const u = i / 9, g = new THREE.SphereGeometry(0.46 - u * 0.18, 8, 6);
    g.translate(sd * (FIN_ROOT[0] + u * FIN_SPAN), FIN_ROOT[1] + lerp(17 * 0.1, 0.2, u), FIN_ROOT[2] - 17 * 0.2 + 20 * u ** 1.5);
    const b = clamp(u * 3, 0, 2), j = Math.min(1, Math.floor(b));
    lights.push(skin(bare(g), () => [FIN + k * 3 + j, FIN + k * 3 + j + 1, clamp(b - j, 0, 1)]));
  }
  // Multi-faceted crystal garden clusters growing along her dorsal ridge behind the seat
  for (let i = 0; i < 46; i++) {
    const u = r.range(0.27, 0.58), a = Math.PI / 2 + r.range(-0.62, 0.62), [x, y, z] = surface(u, a, -0.35);
    const h = r.range(1.4, 5.4) * (1 - Math.abs(a - Math.PI / 2) * 0.7);
    const g = new THREE.OctahedronGeometry(h * 0.24, 0);
    g.scale(0.82, 2.2, 0.75);
    g.translate(0, h * 0.44, 0); g.rotateX(r.range(-0.35, 0.35)); g.rotateZ((a - Math.PI / 2) * 0.8 + r.range(-0.2, 0.2)); g.translate(x, y, z);
    gems.push(skin(bare(g), onSpine));
  }
  const leafLow = new THREE.Color(0x4a5fa8), leafTip = new THREE.Color(0x9ff2da);
  for (let i = 0; i < 260; i++) {
    const u = r.range(0.13, 0.66), a = Math.PI / 2 + r.range(-0.75, 0.75), [x, y, z] = surface(u, a, -0.15);
    if (Math.abs(u - SEAT) < 0.02 && Math.abs(x) < 3) continue;
    const h = r.range(0.7, 2.1), g = new THREE.ConeGeometry(0.2, h, 3);
    g.translate(0, h / 2, 0); g.rotateX(r.range(0.2, 0.8)); g.rotateZ(r.range(-0.4, 0.4));
    const t = paint(g, (c, _x, yy) => c.copy(leafLow).lerp(leafTip, clamp(yy / h, 0, 1)));
    t.translate(x, y, z);
    moss.push(skin(t, onSpine));
  }
  return { body: merge(body), lights: merge(lights), gems: merge(gems), moss: merge(moss) };
}

const _p = new THREE.Vector3(), _q = new THREE.Vector3(), _t = new THREE.Vector3(), _up = new THREE.Vector3(), _rt = new THREE.Vector3();
const _m = new THREE.Matrix4(), _r = new THREE.Matrix4(), _baseMat = new THREE.Matrix4(), _look = new THREE.Vector3();
const WORLD_UP = new THREE.Vector3(0, 1, 0);

// Each strip follows its own bones, so a bank or a stroke moves a rider
// near the tip of a fin independently of the nose. A skinned vertex lies
// within the combined bounds of the bones influencing it.
const hullBox = new THREE.Box3(), boneBox = new THREE.Box3();
class LeviathanHull extends WildlifeHull {
  constructor(whale, part, first, count, sides) {
    const { body, skeleton } = whale;
    super('leviathan', part, whale.meshes, body.geometry, first, count, sides);
    this.mesh = body;
    const { position, skinIndex, skinWeight } = body.geometry.attributes;
    const bounds = new Map();
    for (let i = first; i < first + count; i++) {
      for (let j = 0; j < 2; j++) {
        if (!skinWeight.getComponent(i, j)) continue;
        const k = skinIndex.getComponent(i, j);
        if (!bounds.has(k)) bounds.set(k, new THREE.Box3());
        bounds.get(k).expandByPoint(_p.fromBufferAttribute(position, i).applyMatrix4(skeleton.boneInverses[k]));
      }
    }
    this.bounds = Array.from(bounds, ([k, box]) => ({ bone: skeleton.bones[k], box }));
  }

  update() {
    hullBox.makeEmpty();
    for (const { bone, box } of this.bounds) hullBox.union(boneBox.copy(box).applyMatrix4(bone.matrixWorld));
    this.pose(hullBox);
  }

  transform(i, p) { this.mesh.applyBoneTransform(i, p); }
}

function whaleObstacles(whale) {
  const hulls = [];
  let first = 0;
  function strips(part, rings, sides, step) {
    for (let i = 0; i < rings; i += step) {
      const count = Math.min(step, rings - i) * sides * 6;
      hulls.push(new LeviathanHull(whale, part, first, count, sides));
      first += count;
    }
  }
  // Same order as the skinned geometry in buildParts.
  strips('body', RINGS, SIDES, 4);
  for (let side = 0; side < 2; side++) {
    strips('fin', FIN_RINGS, FIN_SIDES, 4);
    strips('rearFin', FIN_RINGS, FIN_SIDES, FIN_RINGS);
    strips('fluke', FIN_RINGS, FIN_SIDES, FIN_RINGS);
  }
  return hulls;
}

export class Leviathan {
  // `surfaceAt(x, z)` is the height of whatever is there, rock or ground.
  constructor(scene, { toon, mats, surfaceAt, on = {} }) {
    this.surfaceAt = surfaceAt;
    this.on = on;
    this.group = new THREE.Object3D(); // the point a rider and the HUD follow
    const parts = buildParts();
    const bones = Array.from({ length: BONES }, () => { const b = new THREE.Bone(); b.matrixAutoUpdate = false; return b; });
    const inverse = (x, y, z) => new THREE.Matrix4().makeTranslation(-x, -y, -z);
    const inverses = [];
    for (let i = 0; i < SPINE; i++) inverses.push(inverse(0, 0, i * GAP));
    for (const sd of [1, -1]) for (let j = 0; j < 3; j++) inverses.push(inverse(sd * (FIN_ROOT[0] + (j * FIN_SPAN) / 3), FIN_ROOT[1], FIN_ROOT[2]));
    for (const sd of [1, -1]) inverses.push(inverse(sd * REAR_ROOT[0], REAR_ROOT[1], REAR_ROOT[2]));
    this.bones = bones;
    this.skeleton = new THREE.Skeleton(bones, inverses);
    this.glow = new THREE.MeshBasicMaterial({ color: 0x9ffcf0 });
    this.gem = new THREE.MeshBasicMaterial({ color: 0xffa6e6 });
    this.meshes = new THREE.Group();
    const add = (g, m, { layer = 0, shadow = false } = {}) => {
      const mesh = new THREE.SkinnedMesh(g, m);
      mesh.bind(this.skeleton, new THREE.Matrix4());
      mesh.frustumCulled = false;
      mesh.castShadow = shadow;
      mesh.layers.set(layer);
      this.meshes.add(mesh);
      return mesh;
    };
    this.skinMat = toon.make({ color: 0xffffff, vertexColors: true, emissive: 0x2b2566, emissiveIntensity: 0.22 });
    this.body = add(parts.body, this.skinMat, { shadow: true });
    this.obstacles = whaleObstacles(this);
    add(parts.moss, toon.make({ color: 0xffffff, vertexColors: true, side: THREE.DoubleSide }), { layer: 1 });
    // Crystals & photophores on layer 1 so they bloom cleanly with zero black ink outlines!
    add(parts.gems, this.gem, { layer: 1 });
    add(parts.lights, this.glow, { layer: 1 });
    // the rider, seen only from the chase camera (sculpted leaning surveyor gripping the dorsal crest)
    this.rider = new THREE.Group();
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.34, 0.68, 5, 10), mats.suitWhite);
    torso.position.set(0, 0.85, 0.08);
    torso.rotation.x = -0.22;
    const packMesh = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.52, 0.24), mats.suitWhite);
    packMesh.position.set(0, 0.92, 0.4);
    packMesh.rotation.x = -0.22;
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.33, 12, 10), mats.suitWhite);
    helmet.position.set(0, 1.66, -0.06);
    const visor = new THREE.Mesh(new THREE.SphereGeometry(0.26, 10, 8), mats.suitVisor);
    visor.position.set(0, 1.68, -0.2);
    for (const sx of [-0.34, 0.34]) {
      const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.52, 4, 6), mats.suitWhite);
      arm.position.set(sx, 0.96, -0.28);
      arm.rotation.x = -0.95;
      this.rider.add(arm);
    }
    this.rider.add(torso, packMesh, helmet, visor);
    this.rider.visible = false;
    scene.add(this.meshes, this.rider);

    this.pos = new THREE.Vector3();
    this.seat = new THREE.Vector3();
    this.seatUp = new THREE.Vector3(0, 1, 0);
    this.trail = [];
    this.chase = false;
    // Vehicle camera contract: Controls resets it when a ride begins.
    this.cam = { reset: () => { this.lookYaw = 0; this.lookPitch = -0.12; this.board = 0; this.facing = null; } };
    this.cam.reset();
    this.camPos = new THREE.Vector3();
    this.callAt = new THREE.Vector3();
    this.reset();
  }

  get near() { return this.state === 'come' || this.state === 'circle' || this.state === 'ride'; }
  get forward() { return _look.set(Math.cos(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.sin(this.yaw) * Math.cos(this.pitch)); }

  reset() {
    this.state = 'far';
    this.time = 0;
    this.stateTime = 0;
    this.songIn = 14;
    this.rippleIn = 0;
    this.speed = 20;
    this.roll = 0;
    this.pitch = 0;
    this.rider.visible = false;
    this._place(-430, 150, -430, 0.6);
  }

  _place(x, y, z, yaw) {
    for (const o of this.obstacles) o.hide();
    this.pos.set(x, y, z);
    this.yaw = yaw;
    this.pitch = 0;
    this.trail.length = 0;
    const f = this.forward.clone();
    for (let d = 0; d <= LENGTH + 24; d += TRAIL_STEP) this.trail.push({ p: this.pos.clone().addScaledVector(f, -d), roll: 0 });
    this.gapToTrail = 0;
    this._pose();
  }

  _enter(state) { this.state = state; this.stateTime = 0; }

  // Someone has sung to her. She comes from beyond the mesas, out of the sun.
  summon(at) {
    this.callAt.copy(at);
    if (this.state === 'ride') return false;
    if (!this.near) {
      this._place(at.x - 110, 210, at.z - 470, -Math.PI / 2 - 0.2);
      this.speed = 46;
    }
    this._enter('come');
    this.songIn = 1.5;
    return true;
  }

  mount() {
    this._enter('ride');
    for (const o of this.obstacles) o.hide();
    this.songIn = 9;
    this.steer = 0; this.climb = 0;
  }

  dismount() {
    this.rider.visible = false;
    this.callAt.copy(this.pos);
    this._enter('circle');
    for (const o of this.obstacles) o.update();
  }

  leave() { this._enter('leave'); }

  _steer(dt, yaw, pitch, turn, tilt) {
    const d = Math.atan2(Math.sin(yaw - this.yaw), Math.cos(yaw - this.yaw));
    const step = clamp(d * 0.9, -turn, turn);
    this.turnRate = damp(this.turnRate || 0, step, 1.4, dt);
    this.yaw += this.turnRate * dt;
    this.pitch = damp(this.pitch, clamp(pitch, -tilt, tilt), 0.9, dt);
  }

  // Circles `c` at `radius`, holding `height`.
  _orbit(dt, c, radius, height, turn) {
    const dx = this.pos.x - c.x, dz = this.pos.z - c.z, d = Math.hypot(dx, dz) || 1;
    const pull = clamp((d - radius) / (radius * 0.55), -1, 1.4);
    const tx = -dz / d - (dx / d) * pull, tz = dx / d - (dz / d) * pull;
    this._steer(dt, Math.atan2(-tz, tx), (height - this.pos.y) * 0.02, turn, 0.62);
  }

  // The lowest she may fly here: clear of everything she is about to pass over.
  _floor() {
    let top = -Infinity;
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    for (let k = -20; k <= 95; k += 23) for (const w of [-14, 0, 14]) {
      top = Math.max(top, this.surfaceAt(this.pos.x + c * k + s * w, this.pos.z - s * k + c * w));
    }
    return top + MIN_CLEAR;
  }

  // Vehicle entry point (Controls calls it while she is ridden).
  update(dt, input, camera) {
    const has = (...k) => k.some((x) => input.keys.has(x));
    const ax = input.axis?.x || 0, ay = input.axis?.y || 0;
    // A tapped return turns the rider's head, leaving flight under manual
    // control. In chase view the same bearing orbits the camera round the seat.
    const at = this.facing?.pos;
    if (!at || input.lookDX || input.lookDY) this.facing = null;
    else {
      const dx = at.x - this.seat.x, dz = at.z - this.seat.z;
      const turn = angle(this.yaw - Math.PI / 2 + this.lookYaw, Math.atan2(-dx, -dz));
      const down = Math.atan2(at.y - this.seat.y - 2.5, Math.hypot(dx, dz));
      const tilt = clamp(down + (this.chase ? 0.3 : -this.pitch * 0.55), -1.35, 1.2);
      this.lookYaw += turn * (1 - Math.exp(-7 * dt));
      this.lookPitch = damp(this.lookPitch, tilt, 7, dt);
      if (Math.abs(turn) < 0.025 && Math.abs(this.lookPitch - tilt) < 0.025) this.facing = null;
    }
    this.lookYaw -= input.lookDX * 0.0024;
    this.lookPitch = clamp(this.lookPitch - input.lookDY * 0.0022, -1.35, 1.2);
    if (dt > 0) {
      const steer = clamp((has('KeyA', 'ArrowLeft') ? 1 : 0) - (has('KeyD', 'ArrowRight') ? 1 : 0) - ax, -1, 1);
      const climb = (has('Space') || input.climb ? 1 : 0) - (has('ShiftLeft', 'ShiftRight') || input.descend ? 1 : 0);
      const surge = clamp((has('KeyW', 'ArrowUp') ? 1 : 0) - (has('KeyS', 'ArrowDown') ? 1 : 0) + ay, -1, 1);
      this.steer = damp(this.steer, steer, 1.6, dt);
      this.climb = damp(this.climb, climb, 1.5, dt);
      this.speed = damp(this.speed, 25 + surge * (surge > 0 ? 24 : 11), 0.7, dt);
      let yaw = this.yaw + this.steer * 1.1;
      // Past the known plains she turns for home by herself.
      const d = Math.hypot(this.pos.x, this.pos.z + 80);
      if (d > 560) yaw = this.yaw + clamp(angle(this.yaw, Math.atan2(this.pos.z + 80, -this.pos.x)), -1, 1) * clamp((d - 560) / 90, 0, 1) + this.steer * 0.4;
      this._steer(dt, yaw, this.climb * 0.55, 0.42, 0.55);
      this._swim(dt);
    }
    this._camera(dt, camera);
  }

  // Everything she does on her own.
  roam(dt) {
    if (this.state === 'ride') return;
    this.stateTime += dt;
    if (this.state === 'far' || this.state === 'leave') {
      this.speed = damp(this.speed, this.state === 'leave' && this.stateTime < 12 ? 34 : 20, 0.5, dt);
      this._orbit(dt, _p.set(0, 0, -90), 560, 150 + Math.sin(this.time * 0.05) * 22, 0.2);
      if (this.state === 'leave' && this.stateTime > 20) this._enter('far');
    } else {
      const g = this.surfaceAt(this.callAt.x, this.callAt.z);
      const d = Math.hypot(this.pos.x - this.callAt.x, this.pos.z - this.callAt.z);
      this.speed = damp(this.speed, this.state === 'come' && d > 190 ? 46 : 17, 0.6, dt);
      this._orbit(dt, this.callAt, 62, g + (d > 200 ? 60 : 19), this.state === 'come' ? 0.5 : 0.4);
      if (this.state === 'come' && d < 105 && this.pos.y < g + 34) { this._enter('circle'); this.on.arrive?.(); }
      if (this.state === 'circle' && this.stateTime > 150) { this._enter('leave'); this.on.leave?.(); }
    }
    this._swim(dt);
  }

  _swim(dt) {
    this.time += dt;
    const f = this.forward;
    this.pos.addScaledVector(f, this.speed * dt);
    const floor = this._floor();
    if (this.pos.y < floor) {
      this.pos.y = damp(this.pos.y, floor, 1.8, dt);
      this.pitch = Math.max(this.pitch, damp(this.pitch, 0.25, 1.5, dt));
    }
    const top = this.state === 'ride' ? CEILING : 260;
    if (this.pos.y > top - 20 && this.pitch > 0) this.pitch *= Math.exp(-2.5 * dt);
    this.pos.y = Math.min(this.pos.y, top);
    this.roll = damp(this.roll, clamp((this.turnRate || 0) * 1.5, -0.6, 0.6), 1.2, dt);
    // lay down the path the rest of her follows
    const head = this.trail[0].p;
    this.gapToTrail = this.pos.distanceTo(head);
    while (this.gapToTrail >= TRAIL_STEP) {
      const last = this.trail.pop();
      last.p.copy(this.trail[0].p).addScaledVector(_p.subVectors(this.pos, this.trail[0].p).normalize(), TRAIL_STEP);
      last.roll = this.roll;
      this.trail.unshift(last);
      this.gapToTrail = this.pos.distanceTo(last.p);
    }
    this._pose();

    if ((this.songIn -= dt) <= 0) {
      this.songIn = this.near ? 15 : 34 + Math.sin(this.time) * 10;
      this.songPulse = 1;
      this.on.song?.(this.pos, this.near);
    }
    if (this.songPulse > 0) this.songPulse = Math.max(0, this.songPulse - dt * 0.28);
    if (this.near && (this.rippleIn -= dt) <= 0) {
      this.rippleIn = 5.5;
      this.on.ripple?.(this.pos);
    }
  }

  _path(d, out) {
    const k = Math.max(0, d - this.gapToTrail) / TRAIL_STEP;
    if (d <= this.gapToTrail) { out.lerpVectors(this.pos, this.trail[0].p, this.gapToTrail > 1e-4 ? d / this.gapToTrail : 0); return this.roll; }
    const i = Math.min(Math.floor(k), this.trail.length - 2), t = clamp(k - i, 0, 1);
    out.lerpVectors(this.trail[i].p, this.trail[i + 1].p, t);
    return lerp(this.trail[i].roll, this.trail[i + 1].roll, t);
  }

  // Spine point at distance d behind the nose, with the swimming wave added.
  _spine(d, out) {
    const roll = this._path(d, out), u = d / LENGTH;
    out.y += Math.sin(this.time * 1.25 - u * 4.6) * (0.5 + u * u * 6.5);
    return roll;
  }

  // A frame at distance d: x to her right, y up her back, z towards her tail.
  _frame(d, out) {
    const roll = this._spine(d, _q);
    this._spine(Math.min(d + 2.5, LENGTH + 4), _t);
    const front = _p;
    this._spine(Math.max(d - 2.5, 0), front);
    _t.sub(front).normalize();
    _rt.crossVectors(WORLD_UP, _t).normalize();
    _up.crossVectors(_t, _rt);
    const c = Math.cos(roll), s = Math.sin(roll);
    const rx = _rt.x * c + _up.x * s, ry = _rt.y * c + _up.y * s, rz = _rt.z * c + _up.z * s;
    _up.set(_up.x * c - _rt.x * s, _up.y * c - _rt.y * s, _up.z * c - _rt.z * s);
    _rt.set(rx, ry, rz);
    out.makeBasis(_rt, _up, _t);
    out.setPosition(_q);
    return out;
  }

  _pose() {
    const { bones } = this;
    for (let i = 0; i < SPINE; i++) this._frame(i * GAP, bones[i].matrixWorld);
    const speedK = clamp((this.speed || 22) / 30, 0.75, 1.55);
    const hang = (at, root, first, count, seg, amp, lag) => {
      this._frame(at * LENGTH, _m);
      for (const [k, sd] of [[0, 1], [1, -1]]) {
        _baseMat.copy(_m).multiply(_r.makeTranslation(sd * root[0], root[1], 0));
        for (let j = 0; j < count; j++) {
          const beat = Math.sin(this.time * 1.25 * speedK - lag - j * 0.75);
          _baseMat.multiply(_r.makeRotationZ(sd * (beat * amp * (j ? 0.8 : 1) + (j ? 0 : 0.06))));
          bones[first + k * count + j].matrixWorld.copy(_baseMat);
          _baseMat.multiply(_r.makeTranslation(sd * seg, 0, 0));
        }
      }
    };
    hang(FIN_AT, FIN_ROOT, FIN, 3, FIN_SPAN / 3, 0.34, 0.5);
    hang(REAR_AT, REAR_ROOT, REAR, 1, 0, 0.22, 2.1);
    if (this.state !== 'ride') for (const o of this.obstacles) o.update();
    this._frame(SEAT * LENGTH, _m);
    this.seatUp.setFromMatrixColumn(_m, 1);
    this.seat.setFromMatrixPosition(_m).addScaledVector(this.seatUp, tall(SEAT) - 0.1);
    this.rider.position.copy(this.seat);
    this.rider.quaternion.setFromRotationMatrix(_m);
    this.group.position.copy(this.seat);
    this.group.updateMatrixWorld();
  }

  _camera(dt, camera) {
    const yaw = this.yaw - Math.PI / 2; // camera yaw that faces her nose
    this.board = Math.min(1, (this.board ?? 0) + dt / 1.7);
    this.rider.visible = this.chase;
    if (this.chase) {
      const a = yaw + this.lookYaw, tilt = clamp(0.3 - this.lookPitch, -0.25, 1.3), r = 82;
      _p.set(Math.sin(a) * Math.cos(tilt), Math.sin(tilt), Math.cos(a) * Math.cos(tilt)).multiplyScalar(r).add(this.seat);
      _p.y = Math.max(_p.y, this.surfaceAt(_p.x, _p.z) + 3);
    } else {
      _p.copy(this.seat).addScaledVector(this.seatUp, 2.5);
    }
    if (this.board >= 1 && !this.chase) this.camPos.copy(_p);
    else {
      if (this.board <= dt / 1.7 || !this.camPos.lengthSq()) this.camPos.copy(camera.position);
      this.camPos.lerp(_p, 1 - Math.exp(-(this.chase ? 4 : 2 + this.board * 14) * dt));
    }
    camera.position.copy(this.camPos);
    if (this.chase) {
      camera.lookAt(this.seat.x, this.seat.y + 2, this.seat.z);
    } else {
      camera.rotation.set(this.lookPitch + this.pitch * 0.55, yaw + this.lookYaw, this.roll * 0.45 * Math.cos(this.lookYaw), 'YXZ');
    }
  }

  // Colour and glow, every frame (pulses brighter when singing!).
  shine(t, night) {
    const songBoost = 1 + (this.songPulse || 0) * 0.55;
    const breath = (0.8 + 0.2 * Math.sin(t * 1.1)) * songBoost;
    this.glow.color.setHex(0x9ffcf0).multiplyScalar(lerp(0.75, 1.25 * breath, night));
    this.gem.color.setHex(0xffa6e6).multiplyScalar(lerp(0.75, 1.15 * songBoost, night));
    this.skinMat.emissiveIntensity = lerp(0.15, 0.52, night) * songBoost;
  }
}

function angle(from, to) { return Math.atan2(Math.sin(to - from), Math.cos(to - from)); }
