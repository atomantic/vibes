// Interchangeable parts for the Serath foundry. Local +Z faces the player.
// All measurements are metres relative to the glove on the grip.
import * as THREE from 'three';
import { Builder } from './builder.js';

const flat = { rotX: Math.PI / 2, angle: 48 };
const unlined = { ink: false };
const sides = [-1, 1];

// Every painted piece shares the same toon shader. Bake the paint into
// vertices to keep each assembly to three draws (paint, lamps and ink).
class FrameBuilder extends Builder {
  constructor(paint, light) {
    super();
    this.paint = paint;
    this.light = light;
  }

  add(g, color, opts) {
    if (color === this.light) return super.add(g, color, opts);
    const colors = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < colors.length; i += 3) color.toArray(colors, i);
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    super.add(g, this.paint, opts);
  }
}

// Cast a bevelled shell around a run of [z, half-width, half-height, y, x]
// sections. A separate normal on each face gives ink a clean plane to follow.
function casting(b, paint, sections, opts = {}) {
  const pos = [], index = [];
  const rings = sections.map(([z, w, h, y, x = 0]) =>
    [[0.63, 1], [-0.63, 1], [-1, 0.54], [-1, -0.54], [-0.63, -1], [0.63, -1], [1, -0.54], [1, 0.54]]
      .map(([u, v]) => [x + w * u, y + h * v, z]));
  const face = (verts) => {
    const n = pos.length / 3;
    for (const p of verts) pos.push(...p);
    for (let i = 2; i < verts.length; i++) index.push(n, n + i - 1, n + i);
  };
  face([...rings[0]].reverse());
  for (let r = 1; r < rings.length; r++) {
    const a = rings[r - 1], c = rings[r];
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      face([a[i], a[j], c[j], c[i]]);
    }
  }
  face(rings.at(-1));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(pos.length / 3 * 2), 2));
  g.setIndex(index);
  g.computeVertexNormals();
  b.add(g, paint, { angle: 40, ...opts });
}

const brass = new THREE.Color(0xffad4d), plum = new THREE.Color(0x31263f);
const ceramic = new THREE.Color(0xfff3d8), titanium = new THREE.Color(0x8f859d);
const shadow = new THREE.Color(0x16152a), red = new THREE.Color(0xff5232);
const sea = new THREE.Color(0x82ffdf), muted = new THREE.Color(0x403f58);

// Fourteen reserve cells around a second, independent lance indicator. This is
// one unlit draw with no texture uploads or font dependency. The glass sits in
// the same local space as the grip so it still reads when the receiver tilts.
function dial(b, model, enamel, tint) {
  const z = 0.124, y = 0.028;
  const bezel = (radius, depth, offset, mat) =>
    b.cyl(radius, radius, depth, 24, mat, 0, y, z + offset, flat);
  bezel(0.051, 0.031, -0.02, plum);
  bezel(0.047, 0.009, -0.004, titanium);
  bezel(0.044, 0.006, 0, shadow);
  for (const s of sides) {
    casting(b, enamel, [
      [0.043, 0.008, 0.036, 0.017, s * 0.054], [0.084, 0.014, 0.042, 0.019, s * 0.053],
      [0.11, 0.012, 0.039, 0.017, s * 0.048], [0.122, 0.008, 0.024, 0.012, s * 0.045],
    ]);
    b.cyl(0.004, 0.004, 0.004, 8, ceramic, s * 0.05, 0.016, 0.123, flat);
    b.box(0.005, 0.0014, 0.002, shadow, s * 0.05, 0.016, 0.125, { rotZ: s * 0.48, ink: false });
    b.box(0.015, 0.004, 0.003, ceramic, s * 0.009, y - 0.031, z + 0.004, { rotZ: s * 0.46, ink: false });
  }

  const verts = [], indices = [];
  function cell(a, c, d, e) {
    const n = verts.length / 3;
    for (const p of [a, c, d, e]) verts.push(...p, 0);
    indices.push(n, n + 1, n + 2, n, n + 2, n + 3);
  }
  const radial = (r, a) => [r * Math.sin(a), r * Math.cos(a)];
  for (let i = 0; i < 14; i++) {
    const a = (i - 7) * 0.36, c = a + 0.28;
    cell(radial(0.04, a), radial(0.029, a), radial(0.029, c), radial(0.04, c));
  }
  // A stepped chevron fills upwards as the lance capacitor charges.
  for (let i = 0; i < 3; i++) {
    const y = -0.017 + i * 0.011;
    cell([-0.017, y], [0, y + 0.006], [0, y + 0.012], [-0.017, y + 0.006]);
    cell([0, y + 0.006], [0.017, y], [0.017, y + 0.006], [0, y + 0.012]);
  }
  // An X replaces the ready symbol when overheated, including on a cold jam.
  for (const s of sides) cell([-0.015, -s * 0.015 - 0.004], [0.015, s * 0.015 - 0.004],
    [0.015, s * 0.015 + 0.004], [-0.015, -s * 0.015 + 0.004]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  const colors = new THREE.BufferAttribute(new Float32Array(verts.length), 3).setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('color', colors);
  // Two index ranges switch symbols without uploading more vertices.
  g.setIndex([...indices.slice(0, 20 * 6), ...indices.slice(0, 14 * 6), ...indices.slice(20 * 6)]);
  const gauge = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, color: 0xdddeed }));
  gauge.name = 'Reserve';
  gauge.position.set(0, y, z + 0.004);
  gauge.layers.set(1);
  gauge.frustumCulled = false;
  model.add(gauge);
  const idle = new THREE.Color(tint);
  let prevState = -1;
  const mark = (slot, ink) => {
    for (let i = 4 * slot; i < 4 * slot + 4; i++) colors.setXYZ(i, ink.r, ink.g, ink.b);
  };
  function indicate(reserve = 1, charge = 1, blocked = false, surge = false) {
    const cells = Math.ceil(14 * THREE.MathUtils.clamp(reserve, 0, 1));
    const level = Math.floor(3 * THREE.MathUtils.clamp(charge, 0, 1));
    const state = cells + level * 16 + (blocked ? 64 : 0) + (surge ? 128 : 0);
    if (state === prevState) return;
    prevState = state;
    const tint = blocked ? red : surge ? sea : cells <= 3 ? brass : idle;
    for (let i = 0; i < 14; i++) mark(i, i < cells ? tint : muted);
    for (let i = 0; i < 6; i++) mark(14 + i, i < level * 2 ? level === 3 ? ceramic : sea : muted);
    if (blocked) {
      mark(20, red);
      mark(21, red);
    }
    g.setDrawRange(blocked ? 20 * 6 : 0, (blocked ? 16 : 20) * 6);
    colors.needsUpdate = true;
  }
  indicate();
  model.userData.gauge = gauge;
  model.userData.indicate = indicate;
}

// Shared grip, cooling jacket and pressure locks. Rings and fasteners are
// painted geometry, batched with the receiver, including the foil pinstripes.
function receiver(b, steel, black, enamel, white) {
  b.box(0.042, 0.142, 0.053, black, 0, -0.092, 0.066, { rotX: -0.27 });
  b.box(0.053, 0.025, 0.07, steel, 0, -0.156, 0.085);
  b.box(0.022, 0.062, 0.016, steel, 0, -0.058, -0.042, { rotX: -0.2 });
  b.box(0.022, 0.012, 0.096, steel, 0, -0.086, 0.012);
  casting(b, black, [[-0.233, 0.042, 0.041, 0.011], [-0.202, 0.053, 0.058, 0.013],
    [-0.05, 0.055, 0.054, 0.012], [0.080, 0.053, 0.055, 0.017], [0.11, 0.047, 0.044, 0.015]]);
  casting(b, enamel, [[-0.117, 0.043, 0.044, 0.015], [-0.066, 0.062, 0.053, 0.017],
    [0.036, 0.06, 0.054, 0.017], [0.058, 0.057, 0.05, 0.017]]);
  casting(b, steel, [[0.05, 0.059, 0.051, 0.013], [0.073, 0.061, 0.058, 0.017],
    [0.095, 0.056, 0.057, 0.019], [0.115, 0.043, 0.048, 0.018]]);
  for (const s of sides) {
    casting(b, white, [[-0.09, 0.006, 0.016, 0.022, s * 0.055], [-0.064, 0.008, 0.033, 0.017, s * 0.061],
      [0.014, 0.008, 0.033, 0.017, s * 0.061], [0.039, 0.009, 0.021, 0.017, s * 0.06]]);
    b.box(0.005, 0.008, 0.083, shadow, s * 0.068, 0.007, -0.026, unlined);
    b.box(0.003, 0.004, 0.069, b.light, s * 0.071, 0.007, -0.028, unlined);
    b.cyl(0.014, 0.014, 0.011, 12, plum, s * 0.07, 0.018, 0.03, { rotZ: Math.PI / 2, angle: 45 });
    b.cyl(0.009, 0.009, 0.006, 8, titanium, s * 0.075, 0.018, 0.03, { rotZ: Math.PI / 2 });
    b.box(0.003, 0.003, 0.012, black, s * 0.078, 0.018, 0.03, { rotX: -0.75, ink: false });
    for (let i = 0; i < 4; i++) {
      b.box(0.003, 0.012, 0.008, i ? plum : enamel, s * 0.069, 0.024, -0.047 + i * 0.013, { rotX: 0.48, ink: false });
      b.box(0.012, 0.047, 0.011, steel, s * 0.054, 0.011, -0.118 - i * 0.022, { rotX: 0.33 });
    }
  }
}


// The extraction spindle and tether drum share the surveyor's battery
// cartridge. Their moving parts ride on separate axes behind fixed tips.
export function buildFieldTool(mats, id) {
  const mining = id === 'multitool';
  const model = new THREE.Group(), rotor = new THREE.Group();
  const enamel = mining ? new THREE.Color(0x209d98) : new THREE.Color(0xe85829);
  const tint = mining ? 0x76f9ff : 0xffc264;
  const paint = mats.suitWhite.clone();
  paint.color.set(0xffffff);
  paint.vertexColors = true;
  const light = new THREE.MeshBasicMaterial({ color: tint, fog: false });
  const b = new FrameBuilder(paint, light), wheel = new FrameBuilder(paint, light);
  receiver(b, plum, shadow, enamel, ceramic);
  dial(b, model, enamel, tint);
  const tube = (r, d, mat, z) => b.cyl(r, r, d, 16, mat, 0, 0.012, z, flat);
  if (mining) {
    // A triangular collet with a three-jaw iris and floating glass needle.
    tube(0.046, 0.143, plum, -0.268);
    tube(0.056, 0.024, titanium, -0.232);
    tube(0.047, 0.015, light, -0.252);
    tube(0.045, 0.024, brass, -0.324);
    b.cyl(0.004, 0.026, 0.13, 6, light, 0, 0.012, -0.4, { rotX: -Math.PI / 2, ink: false });
    rotor.position.set(0, 0.012, -0.288);
    for (let i = 0; i < 3; i++) {
      const matrix = new THREE.Matrix4().makeRotationZ(i * Math.PI * 2 / 3);
      wheel.box(0.04, 0.027, 0.086, enamel, 0, 0.051, -0.01, { matrix });
      wheel.box(0.031, 0.014, 0.103, ceramic, 0, 0.052, -0.08, { matrix, rotX: -0.19 });
      wheel.box(0.011, 0.016, 0.073, light, 0, 0.052, -0.08, { matrix, rotX: -0.19, ink: false });
      wheel.box(0.023, 0.02, 0.016, brass, 0, 0.042, -0.127, { matrix });
    }
    casting(b, ceramic, [[-0.212, 0.037, 0.015, 0.055], [-0.15, 0.047, 0.026, 0.061],
      [-0.051, 0.048, 0.026, 0.06], [0.059, 0.041, 0.021, 0.057]]);
    for (const s of sides) {
      b.box(0.01, 0.009, 0.137, enamel, s * 0.019, 0.084, -0.083, unlined);
      b.box(0.01, 0.007, 0.082, light, s * 0.019, 0.089, -0.077, unlined);
    }
    for (let i = 0; i < 3; i++) b.box(0.031, 0.008, 0.008, plum, 0, 0.078 + i * 0.001, 0.05 - i * 0.014, unlined);
    b.add(new THREE.SphereGeometry(0.013, 4, 2).scale(0.76, 1, 3.4).translate(0, 0.087, -0.077), light, unlined);
  } else {
    // The brass roller at the nose sits just behind the separate hook claw.
    tube(0.051, 0.095, titanium, -0.27);
    tube(0.056, 0.031, enamel, -0.282);
    tube(0.048, 0.014, light, -0.308);
    tube(0.041, 0.025, shadow, -0.326);
    rotor.position.set(0, 0.062, -0.091);
    wheel.cyl(0.053, 0.053, 0.113, 20, shadow, 0, 0, 0, { rotZ: Math.PI / 2, angle: 44 });
    for (let i = -3; i <= 3; i++) {
      wheel.cyl(0.055, 0.055, 0.013, 16, i ? brass : light, i * 0.015, 0, 0, { rotZ: Math.PI / 2, ink: false });
    }
    for (const s of sides) {
      const side = { rotZ: Math.PI / 2, angle: 48 };
      wheel.cyl(0.068, 0.068, 0.018, 16, ceramic, s * 0.066, 0, 0, side);
      wheel.cyl(0.053, 0.053, 0.013, 16, enamel, s * 0.079, 0, 0, side);
      wheel.cyl(0.034, 0.034, 0.006, 16, shadow, s * 0.088, 0, 0, side);
      wheel.cyl(0.019, 0.019, 0.006, 6, light, s * 0.092, 0, 0, side);
      for (let i = 0; i < 4; i++) {
        const matrix = new THREE.Matrix4().makeRotationX(i * Math.PI / 2);
        wheel.box(0.007, 0.014, 0.012, i ? plum : light, s * 0.086, 0.044, 0, { matrix, ink: false });
        wheel.box(0.012, 0.005, 0.024, shadow, s * 0.064, 0.067, 0, { matrix, ink: false });
      }
      b.box(0.014, 0.024, 0.211, plum, s * 0.045, 0.057, -0.012, { rotX: 0.12 });
      b.box(0.01, 0.009, 0.062, enamel, s * 0.045, 0.07, 0.027, { rotX: 0.12, ink: false });
    }
  }
  b.finish(model, { frustumCulled: false });
  wheel.finish(rotor, { frustumCulled: false });
  model.add(rotor);
  model.scale.setScalar(0.85);
  model.userData.tip = new THREE.Vector3(0, 0.01, mining ? -0.4 : -0.3);
  model.visible = false;
  rotor.name = mining ? 'Collet' : 'Winch';
  const idle = new THREE.Color(tint);
  let angle = 0;
  model.userData.drive = (dt, speed, reserve, hot, blocked, surge, reduced) => {
    if (!reduced) angle = (angle + dt * speed * (mining ? 4.5 : 11)) % (Math.PI * 2);
    if (mining) rotor.rotation.z = angle;
    else rotor.rotation.x = angle;
    light.color.copy(blocked ? red : hot ? brass : surge ? sea : idle);
    model.userData.indicate(reserve, mining || !speed ? 1 : reserve, blocked, surge || hot);
  };
  return model;
}

export function buildFrameModel(mats, frame) {
  const model = new THREE.Group();
  const steel = mats.shipHullDark.color, black = mats.screenBody.color, white = mats.suitWhite.color;
  const enamel = new THREE.Color(frame.color).multiplyScalar(0.64);
  const paint = mats.suitWhite.clone();
  paint.vertexColors = true;
  paint.color.set(0xffffff);
  const light = new THREE.MeshBasicMaterial({ color: frame.color, fog: false });
  const b = new FrameBuilder(paint, light), moving = new FrameBuilder(paint, light);
  const action = new THREE.Group();
  action.name = 'Breech';
  model.add(action);
  const tube = (r, d, mat, z, x = 0, y = 0.02) =>
    b.cyl(r, r, d, 12, mat, x, y, z, mat === light ? { ...flat, ...unlined } : flat);
  // Chamfered casing with narrow shoulders to catch the sun from either side.
  const shell = (w, h, d, mat, x, y, z) => {
    const g = new THREE.CylinderGeometry(1, 1, d, 8).rotateY(Math.PI / 8).rotateX(Math.PI / 2);
    g.scale(w * 0.54, h * 0.54, 1).translate(x, y, z);
    b.add(g, mat, { angle: 38 });
  };

  receiver(b, steel, black, enamel, white);
  dial(b, model, enamel, frame.color);
  const muzzle = (z, x, radius) => {
    tube(radius, 0.055, steel, z + 0.0275, x);
    tube(radius * 1.06, 0.012, light, z + 0.039, x);
    tube(radius * 0.74, 0.008, black, z, x);
    tube(radius * 0.52, 0.008, light, z - 0.003, x);
    return z - 0.01;
  };

  let tip, spacing = 0, animate;
  switch (frame.id) {
    case 'rook':
      // Rack the ceramic slide over the glowing breech. The front post
      // stays on the barrel, the two rear sight ears ride the slide.
      tube(0.038, 0.30, steel, -0.352);
      for (const z of [-0.257, -0.318, -0.379]) {
        tube(0.05, 0.032, z === -0.318 ? white : enamel, z);
        tube(0.049, 0.012, light, z - 0.02);
      }
      // The fins on the barrel point up towards the open rear sight.
      casting(b, plum, [[-0.444, 0.026, 0.01, 0.051], [-0.352, 0.034, 0.021, 0.058],
        [-0.251, 0.029, 0.025, 0.056], [-0.203, 0.022, 0.013, 0.059]]);
      for (let i = 0; i < 4; i++) {
        b.box(0.039, 0.007, 0.011, i === 0 ? brass : titanium, 0, 0.08, -0.274 - i * 0.024, unlined);
      }
      b.box(0.063, 0.018, 0.23, black, 0, 0.068, -0.099);
      b.box(0.038, 0.009, 0.195, light, 0, 0.076, -0.111, unlined);
      casting(moving, ceramic, [[-0.211, 0.022, 0.011, 0.083], [-0.156, 0.043, 0.018, 0.085],
        [-0.011, 0.045, 0.018, 0.085], [0.047, 0.031, 0.012, 0.083]]);
      moving.box(0.027, 0.003, 0.156, plum, 0, 0.104, -0.081, unlined);
      moving.box(0.009, 0.005, 0.092, light, 0, 0.104, -0.097, unlined);
      for (const s of sides) {
        // A pair of flared sight ears with porcelain tips and split cat-eyes.
        casting(moving, plum, [[-0.065, 0.007, 0.009, 0.104, s * 0.034],
          [-0.021, 0.012, 0.024, 0.116, s * 0.035], [0.006, 0.011, 0.023, 0.115, s * 0.035],
          [0.019, 0.009, 0.014, 0.111, s * 0.035]]);
        moving.box(0.008, 0.017, 0.004, light, s * 0.035, 0.111, 0.021, { rotZ: -s * 0.14, ink: false });
        moving.box(0.015, 0.005, 0.028, brass, s * 0.035, 0.139, -0.007, unlined);
        moving.cyl(0.006, 0.006, 0.004, 8, titanium, s * 0.046, 0.118, -0.008, { rotZ: Math.PI / 2 });
        moving.box(0.017, 0.004, 0.003, plum, s * 0.011, 0.081, 0.048, { rotZ: -s * 0.4, ink: false });
        moving.box(0.011, 0.003, 0.003, enamel, s * 0.007, 0.087, 0.048, { rotZ: -s * 0.4, ink: false });
        moving.box(0.011, 0.003, 0.005, white, s * 0.005, 0.106, -0.022, { rotY: s * 0.45, ink: false });
        moving.box(0.011, 0.003, 0.004, enamel, s * 0.005, 0.106, -0.034, { rotY: s * 0.45, ink: false });
        moving.box(0.008, 0.032, 0.084, steel, s * 0.024, 0.063, -0.065, unlined);
        casting(moving, enamel, [[-0.182, 0.005, 0.006, 0.079, s * 0.033],
          [-0.137, 0.009, 0.016, 0.074, s * 0.041], [-0.013, 0.009, 0.016, 0.074, s * 0.041],
          [0.023, 0.005, 0.009, 0.078, s * 0.037]]);
        for (let j = 0; j < 5; j++) {
          moving.box(0.008, 0.017, 0.007, black, s * 0.049, 0.073, -0.013 - j * 0.017, { rotX: 0.5, ink: false });
        }
      }
      b.box(0.039, 0.033, 0.022, black, 0, 0.085, -0.232);
      b.cyl(0.005, 0.011, 0.034, 6, light, 0, 0.117, -0.232, unlined);
      animate = (kick, vent) => {
        action.position.z = 0.065 * kick + 0.08 * vent;
        action.position.y = 0.019 * vent;
      };
      tip = muzzle(-0.518, 0, 0.053);
      break;
    case 'finch':
      // A hinged breech lifts both cells up and out of the receiver.
      spacing = 0.047;
      action.position.set(0, 0.067, -0.242);
      casting(b, enamel, [[-0.286, 0.078, 0.047, 0.019], [-0.226, 0.099, 0.067, 0.02],
        [-0.131, 0.094, 0.061, 0.02], [-0.076, 0.067, 0.046, 0.02]]);
      for (const s of sides) {
        b.cyl(0.016, 0.016, 0.01, 12, brass, s * 0.106, 0.067, -0.242, { rotZ: Math.PI / 2, angle: 48 });
        b.box(0.011, 0.058, 0.109, plum, s * 0.089, 0.021, -0.166, { rotY: -s * 0.14 });
        b.box(0.026, 0.018, 0.113, black, s * 0.024, 0.07, 0);
        b.box(0.012, 0.006, 0.095, light, s * 0.024, 0.079, 0.007, unlined);
        tube(0.04, 0.24, black, -0.333, s * spacing);
        tube(0.042, 0.062, white, -0.325, s * spacing);
        tip = muzzle(-0.468, s * spacing, 0.045);
        b.cyl(0.019, 0.019, 0.04, 8, steel, s * 0.084, 0.067, -0.242, { rotZ: Math.PI / 2 });
        b.box(0.036, 0.007, 0.118, light, s * 0.033, 0.081, -0.163, unlined);
        moving.cyl(0.034, 0.034, 0.155, 8, white, s * 0.043, 0.067, -0.162, flat);
        moving.cyl(0.029, 0.029, 0.012, 12, black, s * 0.043, 0.067, -0.082, flat);
        moving.cyl(0.022, 0.022, 0.009, 12, light, s * 0.043, 0.067, -0.074, { ...flat, ink: false });
        moving.cyl(0.013, 0.013, 0.008, 8, steel, s * 0.043, 0.067, -0.071, flat);
        moving.cyl(0.036, 0.036, 0.021, 16, brass, s * 0.043, 0.067, -0.098, flat);
        moving.cyl(0.035, 0.035, 0.015, 16, enamel, s * 0.043, 0.067, -0.21, flat);
        for (let j = 0; j < 3; j++) {
          moving.box(0.033, 0.007, 0.012, black, s * 0.043, 0.1, -0.123 - j * 0.024, unlined);
          moving.box(0.021, 0.004, 0.006, light, s * 0.043, 0.104, -0.123 - j * 0.024, unlined);
        }
      }
      animate = (kick, vent) => { action.rotation.x = -0.24 * kick - 0.69 * vent; };
      for (let j = 0; j < 4; j++) shell(0.144, 0.048, 0.022, steel, 0, -0.038, -0.20 - j * 0.029);
      break;
    case 'ibis':
      // The charging collar recoils along the tracks underneath the optic.
      tube(0.022, 0.53, light, -0.466);
      for (const s of sides) {
        b.box(0.023, 0.075, 0.52, white, s * 0.035, 0.018, -0.474);
        b.box(0.012, 0.046, 0.415, steel, s * 0.047, 0.018, -0.495, unlined);
        b.box(0.005, 0.01, 0.385, light, s * 0.054, 0.018, -0.495, unlined);
        moving.box(0.013, 0.079, 0.115, enamel, s * 0.059, 0.019, -0.58);
        for (let j = 0; j < 3; j++) {
          moving.box(0.005, 0.044, 0.012, light, s * 0.066, 0.02, -0.599 + j * 0.024, { rotX: -0.46, ink: false });
        }
      }
      moving.box(0.119, 0.019, 0.091, steel, 0, 0.062, -0.58);
      moving.box(0.059, 0.006, 0.063, light, 0, 0.072, -0.58, unlined);
      moving.box(0.111, 0.012, 0.095, black, 0, -0.025, -0.58);
      animate = (kick, vent) => { action.position.z = 0.22 * kick + 0.267 * vent; };
      b.box(0.039, 0.045, 0.105, steel, 0, 0.083, -0.105);
      tube(0.036, 0.255, white, -0.125, 0, 0.125);
      for (const z of [-0.25, 0.01]) tube(0.045, 0.052, black, z, 0, 0.125);
      tube(0.039, 0.058, steel, -0.128, 0, 0.125);
      b.cyl(0.022, 0.022, 0.022, 10, black, 0, 0.169, -0.128);
      b.cyl(0.02, 0.02, 0.009, 10, enamel, 0, 0.181, -0.128);
      // Convex cobalt glass with a painterly crescent reflection. No second
      // crosshair competing with the game's actual point of aim.
      tube(0.039, 0.007, enamel, 0.038, 0, 0.125);
      tube(0.035, 0.006, shadow, 0.043, 0, 0.125);
      b.add(new THREE.SphereGeometry(0.031, 20, 8).scale(1, 1, 0.34).translate(0, 0.125, 0.044),
        new THREE.Color(0x355680), unlined);
      b.add(new THREE.TorusGeometry(0.024, 0.002, 5, 16, 1.4).rotateZ(1.56).translate(0, 0.125, 0.0515), light, unlined);
      b.add(new THREE.SphereGeometry(0.006, 12, 6).scale(1, 0.55, 0.3).rotateZ(0.65).translate(-0.012, 0.138, 0.053), light, unlined);
      for (let j = 0; j < 16; j++) {
        const matrix = new THREE.Matrix4().makeRotationZ(j * Math.PI / 8).setPosition(0, 0.125, 0.01);
        b.box(0.006, 0.005, 0.029, j % 4 ? steel : enamel, 0, 0.045, 0, { matrix, ink: false });
      }
      tip = -0.738;
      break;
    case 'shrike':
      // A transverse feed drum indexes by one pocket on every shot.
      spacing = 0.04;
      // Keep the lower pockets clear of the support hand's wrist display.
      action.position.set(0, 0.046, -0.177);
      b.cyl(0.077, 0.077, 0.144, 12, steel, 0, action.position.y, action.position.z, { rotZ: Math.PI / 2 });
      for (const s of sides) {
        b.box(0.01, 0.07, 0.092, black, s * 0.041, 0.059, 0.01, { rotZ: -s * 0.46 });
        b.box(0.01, 0.007, 0.09, light, s * 0.055, 0.088, 0.012, unlined);
        for (const [x, r, mat] of [[0.074, 0.068, enamel], [0.08, 0.046, light], [0.087, 0.033, black]]) {
          b.cyl(r, r, 0.012, 12, mat, s * x, action.position.y, action.position.z, { rotZ: Math.PI / 2, ink: false });
        }
        for (let j = 0; j < 8; j++) {
          const a = j * Math.PI / 4;
          const matrix = new THREE.Matrix4().makeRotationX(a).setPosition(action.position);
          moving.box(0.017, 0.034, 0.023, white, s * 0.083, 0.059, 0, { matrix });
          moving.box(0.01, 0.015, 0.01, light, s * 0.092, 0.024, 0, { matrix, ink: false });
        }
        casting(b, white, [[-0.259, 0.008, 0.014, 0.073, s * 0.029],
          [-0.225, 0.013, 0.03, 0.096, s * 0.044], [-0.16, 0.01, 0.028, 0.136, s * 0.058],
          [-0.119, 0.003, 0.009, 0.156, s * 0.066]]);
        b.box(0.006, 0.066, 0.009, light, s * 0.048, 0.12, -0.166, { rotX: 0.51, ink: false });
        tube(0.031, 0.205, black, -0.293, s * spacing);
        tube(0.036, 0.095, enamel, -0.278, s * spacing);
        tip = muzzle(-0.43, s * spacing, 0.037);
      }
      b.box(0.017, 0.068, 0.043, light, 0, 0.123, -0.164, { rotX: -0.58, ink: false });
      animate = (kick, vent) => {
        action.rotation.x = -Math.PI / 4 * kick + 0.86 * vent;
        action.scale.y = action.scale.z = 1 + 0.1 * vent;
      };
      break;
    case 'afterglow':
      // The star crown snaps back around its glowing heart. It unfurls
      // when the bow vents, leaving the inner ring and limb anchors still.
      action.position.set(0, 0.02, -0.385);
      tube(0.028, 0.288, light, -0.363);
      b.add(new THREE.SphereGeometry(0.032, 4, 2).scale(0.76, 1, 2.4).translate(0, 0.081, -0.035), light);
      for (const [z, r, mat] of [[-0.256, 0.071, enamel], [-0.385, 0.109, white], [-0.39, 0.089, light]]) {
        b.add(new THREE.TorusGeometry(r, 0.009, 6, 24).translate(0, 0.02, z), mat, unlined);
      }
      for (let j = 0; j < 12; j++) {
        const a = j * Math.PI / 6;
        const matrix = new THREE.Matrix4().makeRotationZ(a).setPosition(0, 0.02, -0.385);
        const span = j === 3 || j === 9 ? 0.12 : 0.065;
        moving.cyl(0.003, 0.029, span, 4, enamel, 0, 0.127, 0, { matrix, rotX: -0.6 });
        moving.box(0.009, 0.064, 0.012, light, 0, 0.105, 0.017, { matrix, rotX: -0.6, ink: false });
      }
      for (const s of sides) {
        b.box(0.023, 0.037, 0.245, white, s * 0.077, 0.02, -0.282, { rotY: -s * 0.30 });
        b.box(0.028, 0.018, 0.19, enamel, s * 0.077, 0.02, -0.465, { rotY: s * 0.38 });
        // Twin swept limbs frame the sunstone at the nock.
        casting(b, ceramic, [[-0.222, 0.013, 0.009, 0.049, s * 0.038],
          [-0.12, 0.011, 0.017, 0.085, s * 0.042], [-0.032, 0.006, 0.014, 0.104, s * 0.029],
          [0.042, 0.002, 0.003, 0.087, s * 0.012]]);
        b.box(0.009, 0.006, 0.076, brass, s * 0.022, 0.073, 0.005, { rotY: -s * 0.19, ink: false });
      }
      animate = (kick, vent) => {
        action.rotation.z = 0.32 * kick - 0.49 * vent;
        action.scale.x = action.scale.y = 1 - 0.1 * kick + 0.21 * vent;
      };
      tip = -0.542;
      break;
    case 'kestrel':
      // Compact frosted cryo-fin bullpup SMG with reciprocating bolt shroud.
      tube(0.032, 0.26, steel, -0.31);
      for (const s of sides) {
        b.box(0.014, 0.056, 0.24, white, s * 0.044, 0.024, -0.25, { rotZ: -s * 0.18 });
        b.box(0.008, 0.028, 0.18, light, s * 0.054, 0.024, -0.27, unlined);
        for (let i = 0; i < 3; i++) {
          const z = -0.27 + i * 0.049;
          casting(b, i === 1 ? white : enamel, [[z - 0.02, 0.006, 0.019, 0.051, s * 0.041],
            [z, 0.01, 0.037, 0.07, s * 0.043], [z + 0.027, 0.005, 0.008, 0.113 - i * 0.004, s * 0.046]]);
          b.box(0.007, 0.013, 0.014, light, s * 0.046, 0.109 - i * 0.004, z + 0.023, { rotX: 0.69, ink: false });
        }
      }
      casting(moving, steel, [[-0.218, 0.023, 0.015, 0.064], [-0.152, 0.035, 0.021, 0.073],
        [-0.027, 0.032, 0.021, 0.073], [0.013, 0.021, 0.012, 0.072]]);
      for (let j = 0; j < 3; j++) moving.box(0.032, 0.006, 0.021, light, 0, 0.095, -0.122 + j * 0.034, unlined);
      animate = (kick, vent) => {
        action.position.z = 0.055 * kick + 0.08 * vent;
        action.position.y = 0.015 * vent;
      };
      tip = muzzle(-0.46, 0, 0.04);
      break;
    case 'helion':
      // Heavy drum-fed solar plasma mortar with recoiling heat-shroud barrel.
      tube(0.064, 0.28, enamel, -0.24, 0, -0.02);
      b.cyl(0.072, 0.072, 0.14, 12, steel, 0, -0.055, -0.16, { rotZ: Math.PI / 2 });
      b.cyl(0.042, 0.042, 0.15, 10, light, 0, -0.055, -0.16, { rotZ: Math.PI / 2, ink: false });
      moving.cyl(0.068, 0.068, 0.24, 10, white, 0, 0.02, -0.38, flat);
      for (const z of [-0.31, -0.39, -0.46]) {
        moving.cyl(0.078, 0.078, 0.022, 10, light, 0, 0.02, z, { ...flat, ink: false });
      }
      for (const s of sides) {
        // High brass shoulder guards flank the mortar's hot manifold.
        casting(b, enamel, [[-0.253, 0.011, 0.014, 0.057, s * 0.063],
          [-0.174, 0.017, 0.041, 0.072, s * 0.057], [-0.05, 0.012, 0.033, 0.073, s * 0.047],
          [0.034, 0.008, 0.017, 0.059, s * 0.031]]);
        for (let i = 0; i < 5; i++) {
          b.box(0.017, 0.006, 0.013, i === 4 ? brass : plum, s * (0.057 - i * 0.002),
            0.113 - i * 0.0015, -0.168 + i * 0.026, { rotY: s * 0.38, ink: false });
        }
      }
      b.cyl(0.023, 0.023, 0.137, 12, steel, 0, 0.074, -0.063, flat);
      b.cyl(0.016, 0.016, 0.013, 12, light, 0, 0.074, 0.012, flat);
      animate = (kick, vent) => {
        action.position.z = 0.11 * kick + 0.12 * vent;
      };
      tip = muzzle(-0.56, 0, 0.066);
      break;
    case 'vortex':
      // Forked magnetic-ring void emitter with spinning singularity halo.
      action.position.set(0, 0.02, -0.34);
      tube(0.026, 0.24, light, -0.26);
      for (const s of sides) {
        b.box(0.02, 0.042, 0.34, white, s * 0.058, 0.02, -0.3, { rotY: -s * 0.12 });
        b.box(0.012, 0.022, 0.26, enamel, s * 0.072, 0.02, -0.34);
        casting(b, white, [[-0.25, 0.007, 0.019, 0.024, s * 0.055],
          [-0.142, 0.015, 0.028, 0.068, s * 0.054], [-0.059, 0.01, 0.024, 0.098, s * 0.046],
          [-0.025, 0.005, 0.008, 0.107, s * 0.038]]);
      }
      b.add(new THREE.SphereGeometry(0.03, 16, 8).translate(0, 0.089, -0.077), plum, unlined);
      b.add(new THREE.TorusGeometry(0.034, 0.004, 5, 20).rotateX(0.98).rotateZ(-0.48).translate(0, 0.089, -0.077), light, unlined);
      moving.add(new THREE.TorusGeometry(0.092, 0.012, 6, 20).translate(0, 0.02, -0.34), light, unlined);
      moving.add(new THREE.TorusGeometry(0.062, 0.009, 6, 16).rotateY(Math.PI / 2).translate(0, 0.02, -0.34), enamel, unlined);
      animate = (kick, vent) => {
        action.rotation.z = 0.52 * kick + 0.8 * vent;
        action.scale.x = action.scale.y = 1 + 0.14 * kick + 0.18 * vent;
      };
      tip = muzzle(-0.48, 0, 0.048);
      break;
    case 'solaris':
      // Helios Foundry melt lance: twin-prong gilded emitter rails framing a
      // suspended golden focusing prism and radial solar heat fins.
      action.position.set(0, 0.022, -0.35);
      tube(0.024, 0.26, light, -0.27);
      for (const s of sides) {
        b.box(0.015, 0.036, 0.38, white, s * 0.046, 0.022, -0.32);
        b.box(0.01, 0.016, 0.34, brass, s * 0.056, 0.022, -0.35, unlined);
        b.box(0.008, 0.044, 0.06, enamel, s * 0.048, 0.054, -0.18, { rotZ: -s * 0.28 });
        b.box(0.008, 0.044, 0.06, enamel, s * 0.048, -0.012, -0.24, { rotZ: s * 0.28 });
      }
      for (let i = 0; i < 4; i++) {
        b.box(0.058, 0.007, 0.012, i % 2 ? brass : titanium, 0, 0.068, -0.2 - i * 0.042, unlined);
      }
      moving.add(new THREE.OctahedronGeometry(0.036, 0).translate(0, 0.022, -0.35), light, unlined);
      moving.add(new THREE.TorusGeometry(0.056, 0.008, 6, 18).translate(0, 0.022, -0.35), brass, unlined);
      animate = (kick, vent) => {
        action.rotation.z = 0.45 * kick - 0.92 * vent;
        action.position.z = -0.35 + 0.035 * kick + 0.055 * vent;
      };
      tip = muzzle(-0.54, 0, 0.038);
      break;
    case 'tempest':
      // Choir Reliquary Tesla arc coil: split crystalline bore encircled by
      // stepped induction coils and a counter-spinning twin arc halo.
      action.position.set(0, 0.02, -0.34);
      tube(0.028, 0.3, steel, -0.31);
      for (const z of [-0.22, -0.28, -0.34, -0.40]) {
        b.add(new THREE.TorusGeometry(0.052, 0.008, 6, 16).translate(0, 0.02, z), z === -0.34 ? light : enamel, unlined);
      }
      for (const s of sides) {
        b.box(0.012, 0.028, 0.32, white, s * 0.056, 0.02, -0.29);
        b.box(0.006, 0.012, 0.28, light, s * 0.064, 0.02, -0.31, unlined);
      }
      moving.add(new THREE.TorusGeometry(0.072, 0.009, 6, 20).rotateX(0.35).translate(0, 0.02, -0.34), light, unlined);
      moving.add(new THREE.TorusGeometry(0.054, 0.007, 6, 16).rotateY(Math.PI / 2).translate(0, 0.02, -0.34), ceramic, unlined);
      animate = (kick, vent) => {
        action.rotation.z = -0.62 * kick + 0.95 * vent;
        action.scale.x = action.scale.y = 1 + 0.16 * kick + 0.22 * vent;
      };
      tip = muzzle(-0.49, 0, 0.044);
      break;
    case 'glacier':
      // Aegis Tactical cryo shard lance: elongated frost-prism twin shroud
      // framing a crystal condensation chamber and cooling spire fins.
      action.position.set(0, 0.022, -0.36);
      tube(0.026, 0.34, steel, -0.33);
      tube(0.018, 0.24, light, -0.31);
      for (const s of sides) {
        b.box(0.014, 0.032, 0.4, white, s * 0.048, 0.022, -0.34);
        b.box(0.008, 0.016, 0.36, light, s * 0.058, 0.022, -0.36, unlined);
        b.box(0.01, 0.048, 0.05, enamel, s * 0.052, 0.056, -0.22, { rotZ: -s * 0.34 });
      }
      for (let i = 0; i < 3; i++) {
        b.add(new THREE.OctahedronGeometry(0.022, 0).scale(0.8, 1.5, 0.8).translate(0, 0.072, -0.22 - i * 0.068), light, unlined);
      }
      moving.add(new THREE.OctahedronGeometry(0.038, 0).scale(0.75, 0.75, 1.85).translate(0, 0.022, -0.36), light, unlined);
      moving.add(new THREE.TorusGeometry(0.052, 0.007, 6, 16).translate(0, 0.022, -0.36), ceramic, unlined);
      animate = (kick, vent) => {
        action.rotation.z = 0.54 * kick + 0.85 * vent;
        action.position.z = -0.36 + 0.04 * kick + 0.06 * vent;
      };
      tip = muzzle(-0.56, 0, 0.036);
      break;
    case 'eclipse':
      // Choir Reliquary void prism carbine: twin swept crescent shrouds
      // cradling a dark singularity core and counter-tilted void halo.
      action.position.set(0, 0.022, -0.33);
      tube(0.03, 0.28, plum, -0.3);
      for (const s of sides) {
        b.box(0.014, 0.038, 0.32, black, s * 0.054, 0.022, -0.3, { rotY: -s * 0.1 });
        b.box(0.008, 0.018, 0.28, light, s * 0.064, 0.022, -0.31, unlined);
      }
      b.add(new THREE.TorusGeometry(0.068, 0.008, 6, 20, Math.PI * 1.4).rotateZ(0.4).translate(0, 0.022, -0.26), enamel, unlined);
      moving.add(new THREE.IcosahedronGeometry(0.032, 0).translate(0, 0.022, -0.33), black, unlined);
      moving.add(new THREE.TorusGeometry(0.058, 0.008, 6, 20).rotateX(0.42).translate(0, 0.022, -0.33), light, unlined);
      moving.add(new THREE.TorusGeometry(0.048, 0.006, 6, 18).rotateY(Math.PI / 2).translate(0, 0.022, -0.33), enamel, unlined);
      animate = (kick, vent) => {
        action.rotation.z = -0.58 * kick + 0.9 * vent;
        action.scale.x = action.scale.y = 1 + 0.15 * kick + 0.2 * vent;
      };
      tip = muzzle(-0.48, 0, 0.042);
      break;
  }
  b.finish(model, { frustumCulled: false });
  // Geometry is specified in receiver space. Recenter at the actual hinge.
  moving.finish(action, { frustumCulled: false }).position.copy(action.position).negate();
  // The plume lives in the world. Keep a fixed centre socket and expose
  // both barrel exits in the same scaled grip space as the tool tip.
  const flare = new THREE.Object3D();
  model.add(flare);
  flare.position.set(0, 0.02, tip);
  flare.visible = false;
  model.visible = false;
  model.scale.setScalar(0.9);
  model.userData.tip = flare.position.clone().multiplyScalar(model.scale.x);
  model.userData.muzzles = (spacing ? sides : [0]).map((s) =>
    new THREE.Vector3(s * spacing, 0.02, tip).multiplyScalar(model.scale.x));
  model.userData.flare = flare;
  const idle = light.color.clone(), coolant = new THREE.Color(0x8effde);
  model.userData.cycle = (flash, reload, reducedMotion, charge = 1, ventOpen = null) => {
    // Absolute poses also reset cleanly after a swap or paused animation.
    const vent = ventOpen !== null
      ? Math.min(1, Math.max(0, ventOpen))
      : (reload > 0 && reload < 1 ? Math.sin(Math.PI * reload) : 0);
    const kick = reducedMotion ? 0 : Math.min(1, Math.max(0, flash));
    // The lance leaves the breech partly open while the capacitors recharge.
    // Travel is evaluated from remaining charge, so 30 and 120 Hz agree.
    const release = Math.max(vent, (1 - charge) * 0.55);
    animate(kick * kick * (3 - 2 * kick) * (1 - release), reducedMotion ? 0 : release);
    light.color.copy(idle).lerp(coolant, Math.max(vent, 1 - charge)).multiplyScalar(1 + 1.2 * kick);
    paint.emissive?.copy(light.color).multiplyScalar(0.044 * kick + 0.025 * vent);
  };
  return model;
}
