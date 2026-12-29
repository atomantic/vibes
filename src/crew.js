// The four people asleep under the station. Simple ink-and-toon figures built
// from a handful of joints, so one function can pose them asleep in a pod or on
// their feet in the bay.
import * as THREE from 'three';
import { Builder } from './builder.js';
import { SunShadow } from './sunShadow.js';

// `at` is where each stands in the bay once they are up: x, z and which way they face.
export const CREW = [
  { id: 'okafor', name: 'OKAFOR', job: 'COMMANDER', skin: 0x84543f, hair: 0x2d2333, accent: 0xf2b05e, style: 'crop', tall: 1.03, pose: 'behind', voice: 0.86, at: [2.1, -5.5, 2.6] },
  { id: 'vane', name: 'VANE', job: 'GEOLOGIST', skin: 0xf1cfbd, hair: 0xc9c1d6, accent: 0xdb84c4, style: 'bun', tall: 0.96, pose: 'mug', voice: 1.22, at: [4.1, -5.0, -1.2] },
  { id: 'lindqvist', name: 'LINDQVIST', job: 'ENGINEER', skin: 0xf4d6c2, hair: 0xe0a860, accent: 0x49b2aa, style: 'beanie', tall: 1.06, pose: 'folded', voice: 0.95, at: [6.9, 0.4, -1.3] },
  { id: 'tenzin', name: 'TENZIN', job: 'PILOT', skin: 0xd9a581, hair: 0x352b3d, accent: 0xe2614f, style: 'swept', tall: 0.98, pose: 'hips', voice: 1.1, at: [-6.0, 4.9, 2.2] },
];

// Elbow then hand for the figure's left arm (+x); the right arm mirrors it
// unless the pose names its own.
const POSES = {
  sleep: { l: [[0.25, 1.12, 0.04], [-0.05, 1.12, 0.17]], r: [[-0.25, 1.1, 0.04], [0.06, 1.04, 0.15]] },
  folded: { l: [[0.27, 1.13, 0.08], [-0.1, 1.17, 0.2]], r: [[-0.27, 1.11, 0.08], [0.11, 1.1, 0.19]] },
  behind: { l: [[0.29, 1.13, -0.09], [0.05, 0.98, -0.17]] },
  hips: { l: [[0.38, 1.14, -0.05], [0.19, 0.98, 0.05]] },
  mug: { l: [[0.26, 1.12, 0.04], [0.1, 1.2, 0.24]], r: [[-0.27, 1.12, 0.0], [-0.26, 0.86, 0.06]] },
};

function limb(b, mat, from, to, r0, r1) {
  const a = new THREE.Vector3(...from), c = new THREE.Vector3(...to);
  const g = new THREE.CylinderGeometry(r1, r0, a.distanceTo(c), 9);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), c.clone().sub(a).normalize()));
  g.translate((a.x + c.x) / 2, (a.y + c.y) / 2, (a.z + c.z) / 2);
  b.add(g, mat, { angle: 50 });
}
function ball(b, mat, r, x, y, z, sx = 1, sy = 1, sz = 1, opts = {}) {
  const g = new THREE.SphereGeometry(r, 14, 10);
  g.scale(sx, sy, sz);
  g.translate(x, y, z);
  b.add(g, mat, { ink: false, ...opts });
}

// A figure at the origin facing +z. Legs stay firmly planted while `upperBody`
// breathes naturally from the waist pivot (no telescoping neck!) and `head` tracks the player.
export function crewFigure(mats, toon, who, { pose = who.pose, asleep = false } = {}) {
  const suit = mats.suitWhite, dark = mats.shipHullDark;
  const accent = toon.make({ color: who.accent }), skin = toon.make({ color: who.skin }), hair = toon.make({ color: who.hair });

  // Lower body (sculpted EVA boots, tapered calves/thighs, contoured curved knee guards, tapered anatomical pelvis + utility belt)
  const lb = new Builder({ asyncInk: true });
  for (const s of [-1, 1]) {
    // Sculpted rounded EVA boot: ankle cuff + rounded heel + tapered toe capsule + heel accent bar
    lb.cyl(0.072, 0.082, 0.12, 10, dark, s * 0.1, 0.08, 0.0);
    const toe = new THREE.CapsuleGeometry(0.066, 0.14, 5, 10);
    toe.rotateX(Math.PI / 2);
    toe.scale(1.05, 0.78, 1.0);
    toe.translate(s * 0.1, 0.052, 0.055);
    lb.add(toe, dark, { angle: 55 });
    lb.box(0.11, 0.025, 0.18, accent, s * 0.1, 0.018, 0.04, { ink: false });
    // Tapered calf & thigh + smooth knee sleeve joint
    limb(lb, suit, [s * 0.1, 0.12, 0], [s * 0.095, 0.5, 0.015], 0.06, 0.078);
    limb(lb, suit, [s * 0.095, 0.5, 0.015], [s * 0.088, 0.93, 0], 0.076, 0.096);
    ball(lb, dark, 0.068, s * 0.095, 0.5, 0.015, 1.0, 0.95, 1.0);
    // Curved wrap-around cylindrical knee armor shell (replaces flat pink box!)
    const kneeShell = new THREE.CylinderGeometry(0.084, 0.076, 0.14, 10, 1, false, -Math.PI * 0.36, Math.PI * 0.72);
    kneeShell.translate(s * 0.095, 0.51, 0.015);
    lb.add(kneeShell, accent, { angle: 55 });
  }
  // Tapered sculpted pelvis + rounded utility belt
  const pelvis = new THREE.CylinderGeometry(0.178, 0.156, 0.18, 12);
  pelvis.scale(1.06, 1, 0.68);
  pelvis.translate(0, 0.95, 0);
  lb.add(pelvis, suit, { angle: 50 });
  const belt = new THREE.CylinderGeometry(0.186, 0.186, 0.055, 12);
  belt.scale(1.06, 1, 0.7);
  belt.translate(0, 1.03, 0);
  lb.add(belt, dark, { angle: 50 });
  lb.box(0.085, 0.055, 0.036, accent, 0, 1.03, 0.128, { ink: false });
  const group = lb.finish(new THREE.Group());

  // Upper body pivoted at the waist (y = 1.04) so breathing & talking move torso+arms+head together!
  const ub = new Builder({ asyncInk: true });
  const torso = new THREE.CylinderGeometry(0.214, 0.165, 0.43, 14);
  torso.scale(1, 1, 0.68);
  torso.translate(0, 0.21, 0);
  ub.add(torso, suit, { angle: 50 });
  // Contoured curved EVA chest armor plate + slim dorsal life-support pack
  const chestPlate = new THREE.CylinderGeometry(0.216, 0.195, 0.16, 12, 1, false, -Math.PI * 0.32, Math.PI * 0.64);
  chestPlate.scale(1, 1, 0.72);
  chestPlate.translate(0, 0.29, 0.01);
  ub.add(chestPlate, accent, { angle: 55 });
  const backPack = new THREE.CapsuleGeometry(0.095, 0.16, 4, 8);
  backPack.scale(1.25, 1.0, 0.65);
  backPack.translate(0, 0.25, -0.155);
  ub.add(backPack, dark, { angle: 55 });
  ub.cyl(0.088, 0.104, 0.06, 12, accent, 0, 0.445, 0);
  const p = POSES[asleep ? 'sleep' : pose] ?? POSES.folded;
  for (const s of [-1, 1]) {
    const [eRaw, hRaw] = s > 0 ? p.l : p.r ?? p.l.map(([x, y, z]) => [-x, y, z]);
    const elbow = [eRaw[0], eRaw[1] - 1.04, eRaw[2]];
    const hand = [hRaw[0], hRaw[1] - 1.04, hRaw[2]];
    // Sculpted curved EVA shoulder pauldron + smooth spherical elbow joint
    const pauldron = new THREE.SphereGeometry(0.096, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.65);
    pauldron.scale(1.15, 0.9, 1.05);
    pauldron.rotateZ(s * -0.45);
    pauldron.translate(s * 0.225, 0.37, 0);
    ub.add(pauldron, accent, { angle: 60 });
    limb(ub, suit, [s * 0.225, 0.36, 0], elbow, 0.062, 0.054);
    ball(ub, dark, 0.056, ...elbow);
    limb(ub, suit, elbow, hand, 0.054, 0.044);
    ball(ub, dark, 0.048, ...hand);
  }
  if (!asleep && pose === 'mug') {
    const [x, y, z] = POSES.mug.l[1];
    ub.cyl(0.042, 0.038, 0.09, 10, accent, x, y - 1.04 + 0.05, z + 0.05);
  }
  const upperBody = ub.finish(new THREE.Group());
  upperBody.position.y = 1.04;

  const h = new Builder({ asyncInk: true });
  h.cyl(0.05, 0.056, 0.09, 10, skin, 0, 0.02, 0, { ink: false });
  ball(h, skin, 0.115, 0, 0.15, 0, 0.94, 1.12, 1, { ink: true, angle: 80 });
  h.box(0.014, 0.032, 0.012, skin, 0, 0.138, 0.114, { ink: false });
  const glintMat = toon.make({ color: 0xffffff });
  for (const s of [-1, 1]) {
    if (asleep) {
      h.box(0.042, 0.007, 0.01, dark, s * 0.042, 0.15, 0.11, { ink: false });
    } else {
      ball(h, dark, 0.015, s * 0.042, 0.16, 0.104, 0.95, 1.35, 0.72);
      // Expressive bright white eye catchlight glint (brings the face alive!)
      ball(h, glintMat, 0.0055, s * 0.045, 0.168, 0.114, 1, 1, 0.8);
    }
    const brow = new THREE.CapsuleGeometry(0.006, 0.034, 3, 6);
    brow.rotateZ(Math.PI / 2 - s * 0.12);
    brow.translate(s * 0.043, 0.194, 0.104);
    h.add(brow, hair, { ink: false });
    ball(h, skin, 0.026, s * 0.108, 0.145, 0, 0.6, 1, 1);
  }
  const lip = toon.make({ color: new THREE.Color(who.skin).multiplyScalar(0.72).getHex() });
  h.box(0.038, 0.006, 0.008, lip, 0, 0.092, 0.107, { ink: false });
  const cap = new THREE.SphereGeometry(0.126, 14, 8, 0, Math.PI * 2, 0, Math.PI * (who.style === 'beanie' ? 0.44 : 0.5));
  cap.scale(0.97, 1.12, 1.03);
  cap.rotateX(who.style === 'beanie' ? -0.12 : -0.42);
  cap.translate(0, 0.165, -0.008);
  h.add(cap, who.style === 'beanie' ? accent : hair, { angle: 80 });
  // Sculpted layered hair locks for every style so hair never reads like a swim cap!
  if (who.style === 'crop') {
    ball(h, hair, 0.068, 0, 0.255, 0.03, 1.32, 0.52, 1.05, { ink: true, angle: 80 });
    ball(h, hair, 0.05, -0.055, 0.235, -0.02, 1.05, 0.6, 1.0, { ink: false });
  }
  if (who.style === 'bun') {
    ball(h, hair, 0.058, 0, 0.26, -0.095, 1, 1, 1, { ink: true, angle: 80 });
    ball(h, hair, 0.052, 0.045, 0.24, 0.04, 1.15, 0.52, 0.95, { ink: false });
    ball(h, hair, 0.052, -0.045, 0.24, 0.04, 1.15, 0.52, 0.95, { ink: false });
  }
  if (who.style === 'beanie') {
    h.cyl(0.13, 0.13, 0.038, 14, dark, 0, 0.2, 0);
    ball(h, accent, 0.035, 0, 0.302, -0.02, 1, 0.9, 1, { ink: true, angle: 80 });
  }
  if (who.style === 'swept') {
    ball(h, hair, 0.075, 0.028, 0.264, 0.045, 1.38, 0.62, 1.08, { ink: true, angle: 80 });
    ball(h, hair, 0.058, -0.052, 0.25, 0.02, 1.12, 0.58, 0.98, { ink: true, angle: 80 });
  }
  const head = h.finish(new THREE.Group());
  head.position.y = 0.46;
  if (asleep) head.rotation.x = 0.16;
  let blinkMesh = null;
  if (!asleep) {
    blinkMesh = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.014, 0.012), skin);
    blinkMesh.position.set(0, 0.16, 0.112);
    blinkMesh.visible = false;
    head.add(blinkMesh);
  }
  upperBody.add(head);
  group.add(upperBody);
  group.scale.setScalar(who.tall);
  group.userData = { ...group.userData, who, upperBody, head, blinkMesh, yaw: 0, talkNod: 0 };
  return group;
}

// The four of them, up and about in the bay. They stay hidden until the
// campaign is over.
export class Crew {
  constructor(scene, { mats, toon }) {
    this.group = new THREE.Group();
    this.group.visible = this.up = false;
    this.members = CREW.map((who) => {
      const figure = crewFigure(mats, toon, who), [x, z, yaw] = who.at;
      figure.position.set(x, 0, z);
      figure.rotation.y = yaw;
      this.group.add(figure);
      return { who, figure, yaw, said: 0, turn: 0, face: new THREE.Vector3(x, 1.55 * who.tall, z) };
    });
    SunShadow.mark(this.group);
    this.obstacles = CREW.map(({ at: [x, z] }) => ({ x, z, r: 0.34, y0: -99, y1: -98 }));
    scene.add(this.group);
  }

  // Up, or not yet. Only people who are there get in the way.
  setUp(on) {
    this.up = on;
    for (const m of this.members) m.said = 0;
    for (const o of this.obstacles) { o.y0 = on ? 0 : -99; o.y1 = on ? 2 : -98; }
  }

  // The next thing `id` has to say, turning to whoever asked.
  talk(id, lines) {
    const m = this.members.find((c) => c.who.id === id);
    m.turn = 9;
    m.figure.userData.talkNod = 1;
    return { who: m.who, face: m.face, line: lines[m.said++ % lines.length] };
  }

  get strangers() { return this.members.filter((m) => !m.said); }

  update(t, dt, eye) {
    for (const m of this.members) {
      const { rotation, position } = m.figure;
      m.turn -= dt;
      const want = m.turn > 0 && position.distanceTo(eye) < 5 ? Math.atan2(eye.x - position.x, eye.z - position.z) : m.yaw;
      rotation.y += Math.atan2(Math.sin(want - rotation.y), Math.cos(want - rotation.y)) * (1 - Math.exp(-3 * dt));
      poseCrew(m.figure, t, dt, eye);
    }
  }
}

const _p = new THREE.Vector3();
// Natural head tracking, periodic eye blinks, and waist-pivoted breathing + talk sway (zero neck stretching!).
function poseCrew(figure, t, dt, target) {
  const { upperBody, head, blinkMesh } = figure.userData;
  figure.updateWorldMatrix(true, false);
  _p.copy(target);
  figure.worldToLocal(_p);
  const near = Math.hypot(_p.x, _p.z) < 5;
  const want = near ? Math.max(-1.15, Math.min(1.15, Math.atan2(_p.x, _p.z))) : Math.sin(t * 0.23 + figure.id) * 0.3;
  figure.userData.yaw += (want - figure.userData.yaw) * (1 - Math.exp(-4 * dt));
  figure.userData.talkNod = Math.max(0, (figure.userData.talkNod || 0) - dt * 1.8);
  const talkWave = Math.sin(figure.userData.talkNod * Math.PI * 2);
  if (upperBody) {
    upperBody.position.y = 1.04 + Math.sin(t * 1.45 + figure.id) * 0.008;
    upperBody.rotation.x = Math.sin(t * 0.72 + figure.id) * 0.018 + talkWave * 0.035;
    upperBody.rotation.z = Math.sin(t * 0.55 + figure.id * 1.7) * 0.015;
    upperBody.rotation.y = figure.userData.yaw * 0.22;
  }
  head.rotation.y = figure.userData.yaw * 0.78;
  head.rotation.x = Math.sin(t * 0.9 + figure.id) * 0.02 + talkWave * 0.05;
  if (blinkMesh) {
    const cycle = (t + (figure.id * 1.37) % 4.2) % 4.4;
    blinkMesh.visible = cycle > 4.26;
  }
}
