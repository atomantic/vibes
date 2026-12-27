// The cryo vault: a sealed round room under the observation bay where the crew
// sleep, and the lift that climbs out of it through the bay floor.
//
// The vault cannot be seen from anywhere else, so while the player is down here
// the rest of the surface is hidden and the bay's four lamps are borrowed.
import * as THREE from 'three';
import { Builder, noGlow } from './builder.js';
import { rng, clamp, lerp } from './util.js';
import { wallFrame, plate, vent, pipeV, conduit } from './greebles.js';
import { locker, crate, scrubber } from './props.js';
import { CREW, crewFigure } from './crew.js';
import { SOL } from './story.js';
import { Frost, sleeperFrost } from './frost.js';
import { veil } from './post.js';
import { placard } from './kestrel.js';

export const LIFT = { x: 0, z: 5, r: 1.5 };
export const VAULT = { x: LIFT.x, z: LIFT.z, r: 6.4, y: -8.2, h: 4.2 };
const SHAFT_R = 1.62;
const POD_AT = 4.95; // metres from the middle of the room to a pod
const DOORWAY = 1.01; // half the angle a pod opens to, radians
const LID = { y0: 0.4, h: 1.92, r: 0.79, up: 1.62 };
const RIDE_SEC = 8.5;
const TAU = Math.PI * 2;
const FONT = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const OFF = new THREE.Color(0x2b2340), ON = new THREE.Color(0xd8f6ff);

const smooth = (a, b, v) => { const u = clamp((v - a) / (b - a), 0, 1); return u * u * (3 - 2 * u); };
// Room angles run from +z, where the surveyor's pod stands.
const around = (a, r, y = 0) => new THREE.Vector3(VAULT.x + Math.sin(a) * r, VAULT.y + y, VAULT.z + Math.cos(a) * r);
const facingIn = (a, r, y = 0) => wallFrame(around(a, r, y), a + Math.PI);

// A flat slab in the shape of a ring, or of a slice of one; its top is at y = h.
export function ringSlab(r0, r1, h, a0 = 0, a1 = TAU, curveSegments = 40) {
  const s = new THREE.Shape();
  if (a1 - a0 >= TAU) {
    s.absarc(0, 0, r1, 0, TAU, false);
    if (r0 > 0) s.holes.push(new THREE.Path().absarc(0, 0, r0, 0, TAU, true));
  } else {
    s.absarc(0, 0, r1, a0, a1, false);
    if (r0 > 0) s.absarc(0, 0, r0, a1, a0, true);
  }
  const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments });
  g.rotateX(-Math.PI / 2);
  return g;
}

// A rectangular slab with the lift shaft cut through it; its top is at y = top.
export function slabWithShaft(w, d, h, top, r = SHAFT_R + 0.3) {
  const s = new THREE.Shape([new THREE.Vector2(-w / 2, -d / 2), new THREE.Vector2(w / 2, -d / 2), new THREE.Vector2(w / 2, d / 2), new THREE.Vector2(-w / 2, d / 2)]);
  s.holes.push(new THREE.Path().absarc(LIFT.x, -LIFT.z, r, 0, TAU, true));
  const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: 40 });
  g.rotateX(-Math.PI / 2);
  g.translate(0, top - h, 0);
  return g;
}

// The bay floor around the lift: four plates cut to the shaft, and a collar.
export function hatchFloor(b, mats) {
  const cut = SHAFT_R + 0.32, a0 = Math.asin(0.04 / cut);
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    const pts = [[0.04, 2.96], [2.96, 2.96], [2.96, 0.04]];
    for (let k = 0; k <= 12; k++) { const a = a0 + (Math.PI / 2 - 2 * a0) * k / 12; pts.push([Math.cos(a) * cut, Math.sin(a) * cut]); }
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x * sx, y * sy))), { depth: 0.12, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    b.add(g.translate(LIFT.x, -0.12, LIFT.z), mats.floor, { angle: 30 });
  }
  b.add(ringSlab(LIFT.r + 0.02, cut - 0.03, 0.12).translate(LIFT.x, -0.115, LIFT.z), mats.frame, { angle: 50 });
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2 + 0.35;
    b.add(ringSlab(LIFT.r + 0.1, cut - 0.12, 0.012, a, a + 0.87, 10).translate(LIFT.x, 0.005, LIFT.z), mats.stripes, { ink: false });
  }
}

// The inside face of a tube, for the shaft and the pods' padding.
function innerTube(r, h, segs, a0 = 0, sweep = TAU) {
  const g = new THREE.CylinderGeometry(r, r, h, segs, 1, true, a0, sweep);
  const idx = g.index.array;
  for (let i = 0; i < idx.length; i += 3) [idx[i], idx[i + 1]] = [idx[i + 1], idx[i]];
  const n = g.attributes.normal;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), n.getY(i), -n.getZ(i));
  return g;
}

function display(width, height, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d'), tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return {
    material: new THREE.MeshBasicMaterial({ map: tex }),
    redraw(...state) { draw(ctx, width, height, ...state); tex.needsUpdate = true; },
  };
}

const BERTHS = [...CREW.map((c) => [c.name, c.job]), ['SURVEYOR', 'NEW ARRIVAL']];
const TONE = { live: '#8ef4ff', low: '#ffb27a', ok: '#8dffb0', dim: '#8f99b3', bg: '#0c1120' };

function drawBoard(ctx, w, h, { power, awake }) {
  const main = power ? TONE.live : TONE.low;
  ctx.fillStyle = TONE.bg;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = main;
  ctx.fillRect(0, 0, w, 58);
  ctx.textBaseline = 'middle';
  ctx.fillStyle = TONE.bg;
  ctx.font = `800 32px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.fillText('CRYO VAULT', 24, 31);
  ctx.textAlign = 'right';
  ctx.fillText(`SOL ${SOL}`, w - 24, 31);
  BERTHS.forEach(([name, job], i) => {
    const y = 98 + i * 50, up = i === 4 || awake;
    ctx.fillStyle = up ? '#19313b' : i % 2 ? '#171d32' : TONE.bg;
    ctx.fillRect(0, y - 24, w, 47);
    ctx.fillStyle = up ? TONE.ok : main;
    ctx.fillRect(0, y - 24, 8, 47);
    ctx.textAlign = 'left';
    ctx.font = `700 27px ${FONT}`;
    ctx.fillStyle = main;
    ctx.fillText(String(i + 1), 26, y);
    ctx.fillStyle = up ? '#f3eefb' : '#b9b3cc';
    ctx.fillText(name, 66, y);
    ctx.font = `500 20px ${FONT}`;
    ctx.fillStyle = TONE.dim;
    ctx.fillText(job, 268, y);
    ctx.textAlign = 'right';
    ctx.font = `700 22px ${FONT}`;
    ctx.fillStyle = up ? TONE.ok : main;
    ctx.fillText(up ? 'AWAKE' : 'ASLEEP', w - 26, y);
  });
  ctx.fillStyle = main;
  ctx.font = `700 20px ${FONT}`;
  ctx.fillText(power ? 'MAINS ONLINE' : 'RESERVE 04%', w - 26, h - 28);
  for (let i = 0; i < 25; i++) {
    ctx.fillStyle = power || i === 0 ? main : '#3e3654';
    ctx.fillRect(26 + i * 16, h - 36, 13, 16);
  }
}

function drawPlate(ctx, w, h, i, { power, awake }) {
  const [name, job] = BERTHS[i], up = i === 4 || awake;
  const main = up ? TONE.ok : power ? TONE.live : TONE.low;
  ctx.fillStyle = TONE.bg;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = main;
  ctx.fillRect(0, 0, 58, h);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillStyle = TONE.bg;
  ctx.font = `800 54px ${FONT}`;
  ctx.fillText(String(i + 1), 29, h / 2);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#f3eefb';
  ctx.font = `700 27px ${FONT}`;
  ctx.fillText(name, 74, 30);
  ctx.fillStyle = TONE.dim;
  ctx.font = `500 18px ${FONT}`;
  ctx.fillText(job, 74, 58);
  ctx.strokeStyle = main;
  ctx.lineWidth = 3;
  ctx.beginPath();
  for (let x = 74; x < w - 14; x++) {
    // a sleeper's heart beats once across the whole plate
    const u = (x - 74) / (up ? 52 : 150) % 1;
    const y = u > 0.4 && u < 0.56 ? Math.sin((u - 0.4) / 0.16 * TAU) * -20 : 0;
    ctx.lineTo(x, 94 + y);
  }
  ctx.stroke();
}

function softDisc(inner, outer) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d'), r = rng(64);
  const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 63);
  g.addColorStop(0, inner);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 26; i++) {
    const a = r.range(0, TAU), d = r.range(18, 58), s = r.range(8, 22), x = 64 + Math.cos(a) * d, y = 64 + Math.sin(a) * d;
    const hole = ctx.createRadialGradient(x, y, 0, x, y, s);
    hole.addColorStop(0, `rgba(0,0,0,${r.range(0.2, 0.6)})`);
    hole.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = hole;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class Vault {
  constructor(scene, { mats, toon, lamps, on }) {
    this.mats = mats;
    this.toon = toon;
    this.on = on; // { cue(name, opts) }
    this.group = new THREE.Group(); // everything below the bay floor
    this.lift = new THREE.Group(); // the platform: part of the bay floor when it is up
    scene.add(this.group, this.lift);
    this.lamps = lamps; // the bay's point lights, borrowed while the vault is sealed
    this.lampHome = lamps.map((l) => l.position.clone());
    this.borrowed = false;

    this.floor = VAULT.y;
    this.y = 0; // height of the platform
    this.riding = 0; // -1 going down, 1 going up
    this.rideT = 0;
    this.rideSec = RIDE_SEC;
    this.hatch = 1; // 0 shut, 1 slid clear of the shaft
    this.power = true;
    this.powerT = 99; // seconds since the breaker was thrown
    this.awake = false; // the whole crew, once the campaign is over
    this.armed = false; // the lift waits until someone walks onto it
    this.last = new THREE.Vector3(0, -99, 0);
    this.sunK = this.skyK = 1; // how much sunlight and skylight reaches the player

    this._materials();
    // The room, pod shells and shaft share many lamps and paint colours.
    // Keep their fixed geometry together, leaving lids and doors on pivots.
    const fixed = new Builder();
    this._room(fixed);
    this._pods(fixed);
    this._shaft(fixed);
    this.static = fixed.finish(this.group);
    this._platform();
    this._air();
    this.allowed = { x: VAULT.x, z: VAULT.z, r: 6.0, y: VAULT.y, indoor: true, zone: 'cryo', surface: 'deck' };
    // The one place to stand while the lift moves (see Controls.only).
    this.deck = { x: LIFT.x, z: LIFT.z, r: LIFT.r - 0.32, y: () => this.y, indoor: true, zone: 'cryo', surface: 'hull' };
    this.setPower(true, { instant: true });
    this.group.visible = false;
  }

  _materials() {
    const lamp = (c) => new THREE.MeshBasicMaterial({ color: c });
    this.strips = CREW.map(() => lamp(ON)).concat(lamp(ON)); // ceiling lights, one bank per pod
    this.ring = lamp(0x9df3ff); // the lift's rim
    this.shaftLight = lamp(ON);
    this.podLight = lamp(0x8fe9ff);
    this.breakerLamp = lamp(0xff6a5a);
    this.pad = this.toon.make({ color: 0xcfd8e6 });
    this.board = display(640, 384, drawBoard);
    this.plates = BERTHS.map((_, i) => display(288, 128, (ctx, w, h, state) => drawPlate(ctx, w, h, i, state)));
  }

  _room(b) {
    const { mats } = this, r = rng(5150);
    const { x, y, z, r: R, h: H } = VAULT, side = 2 * R * Math.sin(Math.PI / 10), flat = R * Math.cos(Math.PI / 10);
    const obstacles = this.obstacles = [];
    const place = (g, dy = 0) => g.translate(x, y + dy, z);
    // floor: a dark base, two rings of plates and a gutter around the lift
    b.add(place(ringSlab(1.2, R + 0.2, 0.1, 0, TAU, 20), -0.24), mats.dark, { ink: false });
    const step = TAU / 10, first = -Math.PI / 2 - step / 2;
    for (let i = 0; i < 10; i++) {
      const a = first + i * step;
      b.add(place(ringSlab(1.98, 3.72, 0.08, a + 0.02, a + step - 0.02, 5), -0.08), mats.shipHullDark, { angle: 30 });
      b.add(place(ringSlab(3.8, 6.3, 0.08, a + 0.011, a + step - 0.011, 5), -0.08), i % 2 ? mats.ceiling : mats.floor, { angle: 30 });
    }
    b.add(place(ringSlab(SHAFT_R, 1.92, 0.1), -0.09), mats.frame, { angle: 50 });
    b.add(place(ringSlab(1.7, 1.84, 0.012), 0.012), mats.stripes, { ink: false });
    // ceiling, with the shaft through it
    b.add(place(ringSlab(SHAFT_R, R + 0.25, 0.2), H), mats.dark, { angle: 50 });
    b.add(place(ringSlab(SHAFT_R, 2.1, 0.34), H - 0.34), mats.frame, { angle: 50 });
    b.add(place(ringSlab(1.74, 1.98, 0.03), H - 0.37), this.ring, { ink: false });

    for (let i = 0; i < 10; i++) {
      const a = i * step, m = facingIn(a, flat);
      b.box(side + 0.1, H, 0.3, i % 2 ? mats.wall : mats.shipHullDark, 0, H / 2, -0.15, { matrix: m });
      b.box(side, 0.34, 0.08, mats.dark, 0, 0.17, 0.04, { matrix: m });
      b.box(side, 0.26, 0.1, mats.panelDark, 0, H - 0.13, 0.05, { matrix: m });
      const rib = facingIn(a + step / 2, R - 0.04);
      b.box(0.3, H, 0.36, mats.frame, 0, H / 2, 0, { matrix: rib });
      b.box(0.2, 0.24, R - 2.1, mats.frame, 0, H - 0.12, (R - 2.1) / 2, { matrix: rib });
      if (i % 2 === 0) {
        // one bank of lights in front of each pod, plus a pair of pipes behind it
        const bank = this.strips[i / 2];
        // Each bunk lights in sequence from the collar at the lift. The
        // suspended placard hangs clear of the glass even with its lid up.
        const berth = i === 0 ? 5 : i / 2;
        b.box(1.72, 0.73, 0.28, mats.screenBody, 0, 3.42, 2.26, { matrix: m });
        placard(b, 'berth' + berth, 1.57, 0.59, 0, 3.42, 2.41, { matrix: m });
        b.box(1.64, 0.052, 0.05, bank, 0, 3.04, 2.36, { matrix: m, ink: false });
        for (const s of [-1, 1]) {
          b.box(0.22, 3.76, 0.32, mats.dark, s * 1.25, 1.91, 0.17, { matrix: m });
          b.box(0.12, 1.46, 0.07, i ? mats.shipTeal : mats.rust, s * 1.25, 2.27, 0.34, { matrix: m });
          b.box(0.17, 0.62, 0.19, mats.frame, s * 0.58, 3.97, 2.26, { matrix: m, rotZ: s * 0.26 });
        }
        for (let k = 0; k < 5; k++) {
          b.box(0.05, 0.018, 0.29, bank, 0.37, 0.007, 2.27 + k * 0.34, { matrix: m, ink: false });
        }
        b.box(1.5, 0.1, 0.5, mats.panelDark, 0, H - 0.05, 2.75, { matrix: m });
        b.box(1.24, 0.05, 0.3, bank, 0, H - 0.115, 2.75, { matrix: m, ink: false });
        for (const u of [-1.45, 1.45]) {
          b.box(0.07, H - 1.1, 0.05, bank, u, H / 2 + 0.1, 0.03, { matrix: m, ink: false });
          pipeV(b, mats, r, { matrix: m }, u * 0.72, H / 2, H - 0.4);
        }
        // coolant line along the floor to the lift
        for (const u of [-0.72, -0.54]) b.cyl(0.055, 0.055, 1.9, 10, mats.pipe, u, 0.03, 2.55, { matrix: m, rotX: Math.PI / 2 });
        b.box(0.5, 0.12, 0.16, mats.frame, -0.63, 0.05, 2.9, { matrix: m });
        continue;
      }
      const wall = { matrix: m, uMin: -side / 2 + 0.2, uMax: side / 2 - 0.2, vMin: 0.4, vMax: H - 0.35 };
      if (i === 5) {
        // the crew board, straight ahead of the surveyor's pod
        b.box(3.28, 0.42, 0.16, mats.screenBody, 0, 3.56, 0.08, { matrix: m });
        placard(b, 'kestrel', 3.2, 0.39, 0, 3.56, 0.166, { matrix: m });
        for (const s of [-1, 1]) {
          b.box(0.3, 2.02, 0.32, mats.shipHullDark, s * 1.65, 2.25, 0.16, { matrix: m });
          b.box(0.066, 1.67, 0.06, this.shaftLight, s * 1.65, 2.25, 0.32, { matrix: m, ink: false });
        }
        b.box(3.0, 1.86, 0.16, mats.screenBody, 0, 2.25, 0.08, { matrix: m });
        b.plane(2.8, 1.68, this.board.material, 0, 2.25, 0.166, { matrix: m });
        b.box(2.2, 0.12, 0.5, mats.ledge, 0, 1.18, 0.25, { matrix: m });
        vent(b, mats, r, wall, -0.9, 0.7, 0.9, 0.5);
        vent(b, mats, r, wall, 0.9, 0.7, 0.9, 0.5);
      } else {
        for (const u of [-1.15, 0, 1.15]) for (const v of [0.95, 2.15, 3.25]) if (r.chance(0.75)) plate(b, mats, r, wall, u + r.range(-0.08, 0.08), v, r.range(0.7, 1.0), r.range(0.6, 0.9));
        conduit(b, mats, r, wall, r.range(-0.4, 0.4), 2.9);
      }
    }
    // stores between the pods
    const put = (fn, a, d, turn = 0, opts = {}) => {
      const at = around(a, d);
      const o = fn(b, mats, at.x, at.y, at.z, { rotY: a + Math.PI + turn, ...opts });
      obstacles.push(o);
    };
    put(scrubber, step * 3, 5.35);
    put(scrubber, step * 7, 5.35);
    for (const s of [-1, 1]) {
      put(locker, s * (step - 0.1), 5.7);
      put(locker, s * (step + 0.01), 5.7, 0, { accentMat: mats.rust });
      put(crate, s * (step + 0.14), 5.5, 0.3);
    }

    // the breaker, on the far side of the lift from the surveyor's pod
    const bm = facingIn(Math.PI, 2.42);
    b.box(0.92, 0.92, 0.4, mats.shipHullDark, 0, 0.46, -0.2, { matrix: bm });
    b.box(1.0, 0.1, 0.52, mats.frame, 0, 0.96, -0.2, { matrix: bm });
    b.box(0.92, 0.72, 0.16, mats.panelDark, 0, 1.34, -0.3, { matrix: bm });
    b.box(0.78, 0.07, 0.03, mats.stripes, 0, 1.62, -0.21, { matrix: bm, ink: false });
    b.box(0.2, 0.1, 0.04, this.breakerLamp, 0, 1.8, -0.3, { matrix: bm, ink: false });
    placard(b, 'power', 0.76, 0.18, 0, 0.68, 0.01, { matrix: bm });
    for (const s of [-1, 1]) {
      b.box(0.08, 1.41, 0.29, mats.rust, s * 0.47, 0.98, -0.19, { matrix: bm });
      b.box(0.044, 0.56, 0.038, this.breakerLamp, s * 0.406, 1.33, -0.13, { matrix: bm, ink: false });
      b.box(0.19, 0.05, 0.05, this.breakerLamp, s * 0.091, 0.39, 0.01, { matrix: bm, rotZ: s * 0.56, ink: false });
    }
    for (const s of [-1, 1]) b.cyl(0.07, 0.07, 0.12, 12, mats.frame, s * 0.26, 1.24, -0.18, { matrix: bm, rotZ: Math.PI / 2 });
    obstacles.push({ x0: x - 0.55, x1: x + 0.55, z0: z - 2.95, z1: z - 2.4 });
    // the lever: a yoke on two arms with a red grip
    const lb = new Builder();
    for (const s of [-1, 1]) lb.box(0.06, 0.42, 0.05, mats.shipHullDark, s * 0.26, 0.2, 0);
    lb.cyl(0.045, 0.045, 0.62, 12, mats.rust, 0, 0.42, 0, { rotZ: Math.PI / 2 });
    this.lever = lb.finish(new THREE.Group());
    const pivot = new THREE.Group();
    pivot.applyMatrix4(bm);
    pivot.add(this.lever);
    this.lever.position.set(0, 1.24, -0.14);
    this.group.add(pivot);
    this.breaker = new THREE.Vector3(x, y + 1.42, z - 2.36);

    for (const o of obstacles) { o.y0 = y - 0.5; o.y1 = y + 3; }
  }

  _pods(b) {
    const { mats } = this;
    this.pods = [];
    // pod 0 is the surveyor's (berth 5); the crew take the others in order
    for (let i = 0; i < 5; i++) {
      const a = (i * TAU) / 5, m = facingIn(a, POD_AT), berth = i === 0 ? 4 : i - 1;
      b.cyl(0.92, 1.0, 0.14, 24, mats.frame, 0, 0.07, 0, { matrix: m });
      b.cyl(0.94, 0.94, 0.032, 24, this.strips[i], 0, 0.115, 0, { matrix: m, ink: false });
      b.cyl(0.66, 0.66, 0.03, 20, mats.panelDark, 0, 0.155, 0, { matrix: m });
      const back = TAU - 2 * DOORWAY;
      const shell = new THREE.CylinderGeometry(0.86, 0.86, 2.32, 26, 1, true, DOORWAY, back);
      b.add(shell.translate(0, 1.3, 0).applyMatrix4(m), mats.shipHull, { angle: 50 });
      b.add(innerTube(0.72, 2.32, 22, DOORWAY, back).translate(0, 1.3, 0).applyMatrix4(m), this.pad, { ink: false });
      for (const s of [-1, 1]) {
        const jx = Math.sin(DOORWAY) * 0.79 * s, jz = Math.cos(DOORWAY) * 0.79;
        b.box(0.17, 2.32, 0.09, mats.frame, 0, 1.3, 0, { matrix: m.clone().multiply(new THREE.Matrix4().makeTranslation(jx, 0, jz)).multiply(new THREE.Matrix4().makeRotationY(s * (DOORWAY + Math.PI / 2))) });
        const lx = Math.sin(1.32) * 0.695 * s, lz = Math.cos(1.32) * 0.695;
        b.cyl(0.018, 0.018, 1.8, 6, this.podLight, lx, 1.36, lz, { matrix: m, ink: false });
        b.box(0.14, 2.16, 0.3, mats.shipHullDark, 0.82 * s, 1.29, 0.19, { matrix: m });
        for (const y of [0.37, 2.18]) {
          b.box(0.19, 0.33, 0.34, i ? mats.shipTeal : mats.rust, 0.81 * s, y, 0.19, { matrix: m });
          b.box(0.09, 0.049, 0.037, this.podLight, 0.81 * s, y, 0.36, { matrix: m, ink: false });
        }
        // quilting on the padding
        for (let k = 0; k < 5; k++) b.box(0.05, 0.03, 0.4, mats.panelDark, s * 0.52, 0.55 + k * 0.4, -0.42, { matrix: m, ink: false, rotY: s * 0.9 });
      }
      b.box(0.44, 1.7, 0.08, mats.cushion, 0, 1.2, -0.63, { matrix: m });
      b.box(0.36, 0.26, 0.12, mats.beddingAlt, 0, 1.88, -0.6, { matrix: m });
      b.cyl(0.88, 0.88, 0.08, 26, mats.frame, 0, 2.5, 0, { matrix: m });
      b.cyl(0.52, 0.84, 0.3, 24, mats.shipHullDark, 0, 2.69, 0, { matrix: m });
      b.cyl(0.13, 0.13, VAULT.h - 2.8, 12, mats.pipe, 0, (VAULT.h + 2.8) / 2, -0.1, { matrix: m });
      b.box(0.34, 0.07, 0.05, mats.crystalCyan, 0, 2.62, 0.82, { matrix: m, ink: false });
      // name plate on a stalk beside the door
      const pm = m.clone().multiply(new THREE.Matrix4().makeTranslation(1.12, 0, 0.42)).multiply(new THREE.Matrix4().makeRotationY(-0.35));
      b.cyl(0.035, 0.05, 1.2, 8, mats.frame, 0, 0.6, 0, { matrix: pm });
      b.box(0.56, 0.3, 0.06, mats.screenBody, 0, 1.32, 0, { matrix: pm });
      b.plane(0.52, 0.231, this.plates[berth].material, 0, 1.32, 0.034, { matrix: pm });

      const root = new THREE.Group();
      root.applyMatrix4(m);
      this.group.add(root);
      const lid = this._lid(i === 0);
      root.add(lid.group);
      const pod = { i, berth, root, lid, k: 0, open: false, pos: around(a, POD_AT), face: around(a, POD_AT - 0.7, 1.6) };
      if (i > 0) {
        pod.who = CREW[berth];
        pod.figure = crewFigure(mats, this.toon, pod.who, { asleep: true });
        pod.figure.position.set(0, 0.17, -0.2);
        root.add(pod.figure);
      }
      this.pods.push(pod);
      this.obstacles.push({ x: pod.pos.x, z: pod.pos.z, r: 0.92, y0: VAULT.y - 0.5, y1: VAULT.y + 3 });
    }
  }

  _lid(mine) {
    const { mats } = this, b = new Builder(), group = new THREE.Group();
    const span = [-Math.PI / 2 - DOORWAY, -Math.PI / 2 + DOORWAY];
    for (const y of [LID.y0 - 0.05, LID.y0 + LID.h - 0.02]) b.add(ringSlab(0.77, 0.86, 0.07, ...span, 14).translate(0, y, 0), mats.shipTeal, { angle: 50 });
    for (const s of [-1, 1]) b.box(0.05, LID.h, 0.07, mats.shipTeal, Math.sin(DOORWAY) * 0.815 * s, LID.y0 + LID.h / 2, Math.cos(DOORWAY) * 0.815, { rotY: s * DOORWAY });
    b.finish(group);
    const g = new THREE.CylinderGeometry(LID.r, LID.r, LID.h, 30, 1, true, -DOORWAY, 2 * DOORWAY);
    g.translate(0, LID.y0 + LID.h / 2, 0);
    let frost = null, material;
    if (mine) {
      frost = this.frost = new Frost({ mats, lid: LID, doorway: DOORWAY });
      material = frost.material;
    } else {
      this.sleepGlass ??= noGlow(new THREE.MeshBasicMaterial({ map: sleeperFrost(), color: 0xbfdcec, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
      material = this.sleepGlass;
    }
    const glass = new THREE.Mesh(g, material);
    glass.layers.set(1);
    glass.renderOrder = 4;
    group.add(glass, veil(glass, mine ? { alphaMap: frost.density } : { map: material.map }));
    if (frost) group.add(frost.glove);
    return { group, glass };
  }

  _shaft(b) {
    const { mats } = this;
    const y0 = VAULT.y + VAULT.h, top = -0.5, h = top - y0;
    b.add(innerTube(SHAFT_R, h, 40).translate(LIFT.x, y0 + h / 2, LIFT.z), mats.panelDark, { ink: false });
    for (let k = 0; k < 5; k++) b.add(ringSlab(SHAFT_R - 0.07, SHAFT_R + 0.02, 0.1).translate(LIFT.x, y0 + 0.35 + k * 0.72, LIFT.z), k % 2 ? mats.frame : this.shaftLight, { ink: k % 2 === 1, angle: 50 });
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * TAU + 0.3;
      b.box(0.12, h, 0.05, k % 2 ? mats.frame : mats.pipe, LIFT.x + Math.sin(a) * (SHAFT_R - 0.03), y0 + h / 2, LIFT.z + Math.cos(a) * (SHAFT_R - 0.03), { rotY: a });
    }
    b.add(ringSlab(SHAFT_R, SHAFT_R + 0.3, 0.05).translate(LIFT.x, top, LIFT.z), mats.frame, { ink: false });
    // two half discs that part to let the platform through the floor
    this.doors = [0, 1].map((side) => {
      const d = new Builder(), a = -Math.PI / 2 + side * Math.PI;
      d.add(ringSlab(0, SHAFT_R - 0.01, 0.12, a, a + Math.PI, 24), mats.door, { angle: 50 });
      d.box(0.16, 0.02, 2 * SHAFT_R - 0.3, mats.stripes, side ? -0.09 : 0.09, -0.012, 0, { ink: false });
      const door = d.finish(new THREE.Group());
      door.position.set(LIFT.x, -0.43, LIFT.z);
      this.group.add(door);
      return door;
    });
    // daylight falling down the shaft once they part
    this.beamMat = new THREE.MeshBasicMaterial({ color: 0xfff1e2, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    this.beams = new THREE.Group();
    for (let k = 0; k < 4; k++) {
      const g = new THREE.PlaneGeometry(1.5, 7.4);
      const shine = new THREE.Mesh(g, this.beamMat);
      shine.rotation.y = (k / 4) * Math.PI + 0.2;
      shine.layers.set(1);
      this.beams.add(shine);
    }
    this.beams.position.set(LIFT.x, -4.1, LIFT.z);
    this.group.add(this.beams);
  }

  _platform() {
    const { mats } = this, b = new Builder();
    b.cyl(LIFT.r, LIFT.r - 0.12, 0.2, 44, mats.frame, 0, -0.1, 0, { angle: 50 });
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * TAU;
      b.add(ringSlab(0.52, 1.36, 0.014, a + 0.03, a + TAU / 5 - 0.03, 9), mats.floor, { angle: 30 });
    }
    b.cyl(0.46, 0.46, 0.016, 30, mats.panelDark, 0, 0.008, 0, { angle: 50 });
    b.add(ringSlab(0.3, 0.35, 0.02), this.ring, { ink: false });
    b.add(ringSlab(1.39, 1.445, 0.018), this.ring, { ink: false });
    b.finish(this.lift);
    this.lift.position.set(LIFT.x, 0, LIFT.z);
  }

  _air() {
    const flat = (tex, size, color, opacity) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), noGlow(new THREE.MeshBasicMaterial({ map: tex, color, transparent: true, opacity, depthWrite: false })));
      m.rotation.x = -Math.PI / 2;
      m.layers.set(1);
      this.group.add(m);
      return m;
    };
    // frost creeping out from each pod, and cold mist lying on the floor
    const rime = softDisc('rgba(240,250,255,0.95)', 'rgba(220,240,255,0)');
    this.rime = this.pods.map((p) => { const m = flat(rime, 3.6, 0xc8e2f2, 0.55); m.position.set(p.pos.x, VAULT.y + 0.018 + p.i * 0.001, p.pos.z); m.rotation.z = p.i * 1.3; return m; });
    const fog = softDisc('rgba(255,255,255,0.8)', 'rgba(255,255,255,0)');
    this.mist = Array.from({ length: 7 }, (_, i) => {
      const m = flat(fog, 6.4, 0xb9d3e6, 0.16), a = i * 0.9, d = i ? 3.4 : 0;
      m.position.set(VAULT.x + Math.sin(a) * d, VAULT.y + 0.16 + i * 0.06, VAULT.z + Math.cos(a) * d);
      m.renderOrder = 2;
      return m;
    });
    // steam: a pool of soft puffs
    this.puffs = Array.from({ length: 22 }, () => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: fog, color: 0xd6e8f4, transparent: true, opacity: 0, depthWrite: false }));
      s.layers.set(1);
      s.visible = false;
      s.renderOrder = 3;
      this.group.add(s);
      return { s, age: 1, life: 1, v: new THREE.Vector3() };
    });
    this.nextPuff = 0;
  }

  // Vents `n` puffs from a point; `v` is their drift in m/s.
  vent(at, n, v = new THREE.Vector3(0, -0.4, 0), spread = 0.9) {
    for (let i = 0; i < n; i++) {
      const p = this.puffs[this.nextPuff];
      this.nextPuff = (this.nextPuff + 1) % this.puffs.length;
      p.age = -i * 0.03;
      p.life = 1.3 + Math.random() * 1.2;
      p.s.position.set(at.x + (Math.random() - 0.5) * spread, at.y + (Math.random() - 0.5) * 0.3, at.z + (Math.random() - 0.5) * spread);
      p.v.set(v.x + (Math.random() - 0.5) * 0.7, v.y + (Math.random() - 0.5) * 0.3, v.z + (Math.random() - 0.5) * 0.7);
    }
  }

  // Whether a point is down here: in the room, or anywhere on the moving lift.
  contains(p) { return this.riding !== 0 || (p.y < -4.6 && Math.hypot(p.x - VAULT.x, p.z - VAULT.z) < VAULT.r); }

  onLift(p) { return Math.abs(p.y - this.y) < 0.6 && Math.hypot(p.x - LIFT.x, p.z - LIFT.z) < LIFT.r - 0.25; }

  // Carries whoever is aboard, and draws them in from the rim.
  carry(p, dt) {
    const dx = p.x - LIFT.x, dz = p.z - LIFT.z, d = Math.hypot(dx, dz), over = d - this.deck.r + 0.03;
    if (over > 0) { const k = 1 - Math.min(1, dt * 5) * over / d; p.x = LIFT.x + dx * k; p.z = LIFT.z + dz * k; }
    p.y = this.y;
  }

  // Walked onto the lift, rather than carried or set down there.
  ready(p) { return this.armed && !this.riding && this.power && this.onLift(p); }

  get below() { return this.y < -4; }

  // 0: the player is above ground. 1: sealed in. 2: the hatch has parted, so the
  // bay shows overhead. 3: close enough to the top for the view through its window.
  level(pos) {
    if (!this.contains(pos)) return 0;
    if (this.hatch <= 0) return 1;
    return this.y > -2.55 ? 3 : 2;
  }

  redraw() {
    const state = { power: this.power, awake: this.awake };
    this.board.redraw(state);
    for (const p of this.plates) p.redraw(state);
  }

  setPower(on, { instant = false } = {}) {
    this.power = on;
    this.powerT = instant ? 99 : 0;
    this.redraw();
  }

  setAwake(on) {
    this.awake = on;
    for (const p of this.pods) {
      p.open = p.i === 0 ? p.open : on;
      if (p.figure) p.figure.visible = !on;
    }
    this.redraw();
  }

  // The state the vault is left in once the surveyor has been woken.
  settle() {
    this.setPower(true, { instant: true });
    this.pods[0].open = true;
    this.pods[0].k = 1;
    this.riding = 0;
    this.hatch = 1;
    this.frost.gone();
  }

  // The dark, shut vault the opening starts in, with the lift at the bottom.
  seal() {
    this.setPower(false);
    this.pods[0].open = false;
    this.pods[0].k = 0;
    this.riding = 0;
    this.y = VAULT.y;
    this.hatch = 0;
    this.frost.reset();
  }

  ride(dir, sec = RIDE_SEC) {
    if (this.riding) return false;
    this.riding = dir;
    this.rideT = 0;
    this.rideSec = sec;
    return true;
  }

  // Fraction of the ride done, 0..1.
  get progress() { return clamp(this.rideT / this.rideSec, 0, 1); }

  _light(t, pip) {
    const k = this.power ? this.powerT : 0, { x, y, z } = VAULT;
    const pulse = 0.5 + 0.5 * Math.sin(t * 2.6);
    this.lamps.forEach((l, i) => {
      // each lamp dies as the breaker is thrown, then comes back overhead
      const on = smooth(0.55 + i * 0.42, 0.75 + i * 0.42, k), flick = on > 0 && on < 1 ? 0.6 + 0.4 * Math.sin(k * 90 + i) : 1;
      if (on > 0) {
        l.position.set(x + (i % 2 ? 2.5 : -2.5), y + 3.5, z + (i < 2 ? -2.5 : 2.5));
        l.color.setHex(this.awake ? 0xffecd2 : i % 2 ? 0x98e5ff : 0xdfcaff);
        l.intensity = 15 * on * flick;
        return;
      }
      const dying = 1 - smooth(0, 0.3, k);
      if (i === 0) { l.position.set(x, y + 2.3, z - 1.9); l.color.setHex(0xff5a48); l.intensity = (7 + 5 * pulse) * dying; }
      if (i === 1) { if (pip) l.position.copy(pip).add(_v.set(0, -0.75, 0)); l.color.setHex(0xa8ecff); l.intensity = 5.5 * dying; }
      if (i === 2) { l.position.set(x, y + 0.6, z + 4.9); l.color.setHex(0x8fdcff); l.intensity = 1.4 * dying; }
      if (i === 3) { l.position.set(x, y + 1.7, z - 4.4); l.color.setHex(0x6fb8ff); l.intensity = 5 * dying; }
    });
  }

  // `pip` is where the drone hovers: its lamp is one of the four.
  update(dt, t, pos, pip) {
    // the platform waits wherever the player is, and only moves with them
    const jumped = this.last.distanceTo(pos) > 1.5;
    this.last.copy(pos);
    if (jumped) this.riding = 0; // taken off it by a transit or a fresh start
    if (this.riding) {
      this.rideT += dt;
      const u = this.progress, e = u * u * u * (u * (6 * u - 15) + 10);
      this.y = this.riding > 0 ? lerp(VAULT.y, 0, e) : lerp(0, VAULT.y, e);
      if (u >= 1) { this.riding = 0; this.on.cue('liftStop', { gain: 0.8 }); }
      this.armed = false;
    } else {
      this.y = this.contains(pos) ? VAULT.y : 0;
      if (jumped) this.armed = false;
      else if (!this.onLift(pos)) this.armed = true;
    }
    this.lift.position.y = this.y;
    this.hatch = this.contains(pos) ? smooth(-6.1, -3.9, this.y) : 1;
    this.doors.forEach((d, i) => { d.position.x = LIFT.x + (i ? -1 : 1) * this.hatch * 1.7; });

    const level = this.level(pos);
    this.group.visible = level > 0;
    const rise = smooth(-3.6, -0.6, this.y), lamplit = lerp(0.14, 0.62, this.power ? smooth(0.7, 2.2, this.powerT) : 0);
    this.sunK = level === 0 ? 1 : level === 1 ? 0 : rise;
    this.skyK = level === 0 ? 1 : level === 1 ? lamplit : lerp(lamplit, 1, rise);
    const borrow = level === 1;
    if (borrow) this._light(t, pip);
    else if (this.borrowed) this.lamps.forEach((l, i) => l.position.copy(this.lampHome[i]));
    const changed = borrow !== this.borrowed;
    this.borrowed = borrow;

    this.powerT += dt;
    if (level === 0) return changed;
    const k = this.powerT;
    this.strips.forEach((m, i) => {
      const at = 0.5 + [2, 1, 0, 0, 1][i] * 0.42, on = this.power ? smooth(at, at + 0.25, k) : 0;
      m.color.copy(OFF).lerp(ON, on * (on < 1 ? 0.5 + 0.5 * Math.sin(k * 70) : 1));
    });
    const lit = this.power ? smooth(1.7, 2.3, k) : 0;
    const breath = 0.72 + 0.28 * Math.sin(t * 3);
    this.ring.color.setRGB(lerp(0.12, 0.5, lit) * breath, lerp(0.08, 0.93, lit) * breath, lerp(0.18, 1, lit) * breath);
    this.shaftLight.color.copy(OFF).lerp(ON, lit);
    this.breakerLamp.color.setHex(this.power ? 0x6cff8a : (t * 1.4) % 1 < 0.6 ? 0xff5a48 : 0x5a2028);
    // thrown from up to down with a snap
    this.lever.rotation.x = lerp(-0.5, 1.25, this.power ? Math.min(1, (k / 0.22) ** 2) : 0);

    for (const p of this.pods) {
      p.k = clamp(p.k + (p.open ? dt / 2.3 : -dt / 2.3), 0, 1);
      p.lid.group.position.y = LID.up * p.k * p.k * (3 - 2 * p.k);
    }
    this.frost.update(dt, t);
    this.mist.forEach((m, i) => { m.rotation.z = t * (i % 2 ? 0.045 : -0.035) + i; });
    this.beamMat.opacity = 0.1 * smooth(0, 0.9, this.hatch) * (1 - smooth(-3.2, -1.2, this.y));
    this.beams.rotation.y = Math.sin(t * 0.3) * 0.06;
    for (const p of this.puffs) {
      p.age += dt;
      const u = p.age / p.life;
      p.s.visible = u > 0 && u < 1;
      if (!p.s.visible) continue;
      p.v.multiplyScalar(Math.exp(-1.4 * dt));
      p.s.position.addScaledVector(p.v, dt);
      p.s.scale.setScalar(0.5 + u * 1.5);
      p.s.material.opacity = 0.42 * Math.sin(Math.PI * Math.sqrt(u));
    }
    return changed;
  }
}
const _v = new THREE.Vector3();
