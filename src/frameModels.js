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
  model.add(action);
  const tube = (r, d, mat, z, x = 0, y = 0.02) =>
    b.cyl(r, r, d, 12, mat, x, y, z, mat === light ? { ...flat, ...unlined } : flat);
  // Chamfered casing with narrow shoulders to catch the sun from either side.
  const shell = (w, h, d, mat, x, y, z) => {
    const g = new THREE.CylinderGeometry(1, 1, d, 8).rotateY(Math.PI / 8).rotateX(Math.PI / 2);
    g.scale(w * 0.54, h * 0.54, 1).translate(x, y, z);
    b.add(g, mat, { angle: 38 });
  };

  // Glove, trigger guard, underbarrel handrest and rear battery cover.
  b.box(0.042, 0.142, 0.053, black, 0, -0.092, 0.066, { rotX: -0.27 });
  b.box(0.053, 0.025, 0.07, steel, 0, -0.156, 0.085);
  b.box(0.022, 0.062, 0.016, steel, 0, -0.058, -0.042, { rotX: -0.2 });
  b.box(0.022, 0.012, 0.096, steel, 0, -0.086, 0.012);
  shell(0.11, 0.11, 0.33, black, 0, 0.013, -0.054);
  shell(0.093, 0.047, 0.15, steel, 0, -0.028, -0.17);
  shell(0.12, 0.092, 0.18, enamel, 0, 0.024, -0.015);
  shell(0.105, 0.11, 0.042, steel, 0, 0.017, 0.087);
  shell(0.088, 0.084, 0.018, black, 0, 0.018, 0.108);
  b.box(0.074, 0.017, 0.009, steel, 0, 0.027, 0.116, unlined);
  for (let i = -3; i <= 3; i++) {
    b.box(0.002, i % 2 ? 0.003 : 0.006, 0.003, white, i * 0.01, 0.04, 0.117, unlined);
  }
  for (let i = 0; i < 4; i++) {
    b.box(0.046, 0.007, 0.056, steel, 0, -0.062 - i * 0.022, 0.058 + i * 0.006, { rotX: -0.27, ink: false });
  }
  for (const s of sides) {
    // The rear cap is always in view when the weapon is shouldered.
    b.box(0.025, 0.006, 0.004, enamel, s * 0.011, 0.005, 0.118, { rotZ: s * 0.47, ink: false });
    b.box(0.013, 0.003, 0.003, white, s * 0.006, 0.009, 0.118, { rotZ: s * 0.47, ink: false });
    b.box(0.009, 0.036, 0.008, enamel, s * 0.046, 0.017, 0.108);
    b.box(0.006, 0.006, 0.003, light, s * 0.043, 0.035, 0.113, unlined);
    b.box(0.009, 0.009, 0.12, steel, s * 0.025, 0.07, 0.004, unlined);
    // Ceramic cheek plates, louvre vents and inlaid running lights.
    b.box(0.012, 0.046, 0.135, white, s * 0.059, 0.017, -0.011);
    b.box(0.004, 0.006, 0.076, light, s * 0.064, 0.018, -0.019, unlined);
    b.cyl(0.011, 0.011, 0.012, 8, steel, s * 0.064, 0.018, 0.04, { rotZ: Math.PI / 2 });
    b.box(0.002, 0.003, 0.014, black, s * 0.07, 0.018, 0.04, { rotX: -0.75, ink: false });
    for (let j = 0; j < 3; j++) {
      b.box(0.003, 0.009, 0.009, enamel, s * 0.065, 0.031, -0.048 + j * 0.015, { rotX: 0.45, ink: false });
    }
    for (let j = 0; j < 4; j++) {
      b.box(0.01, 0.045, 0.013, steel, s * 0.055, 0.01, -0.115 - j * 0.023, { rotX: 0.33 });
    }
  }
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
        tube(0.05, 0.032, enamel, z);
        tube(0.049, 0.012, light, z - 0.02);
      }
      b.box(0.063, 0.018, 0.23, black, 0, 0.068, -0.099);
      b.box(0.038, 0.009, 0.195, light, 0, 0.076, -0.111, unlined);
      moving.box(0.077, 0.02, 0.242, white, 0, 0.087, -0.084);
      moving.box(0.023, 0.003, 0.182, steel, 0, 0.097, -0.084, unlined);
      moving.box(0.009, 0.004, 0.076, enamel, 0, 0.097, -0.05, unlined);
      for (const s of sides) {
        moving.box(0.008, 0.032, 0.084, steel, s * 0.024, 0.063, -0.065, unlined);
        moving.box(0.014, 0.034, 0.032, black, s * 0.03, 0.11, -0.002);
        moving.box(0.008, 0.008, 0.006, light, s * 0.03, 0.118, 0.015, unlined);
        moving.box(0.011, 0.028, 0.194, enamel, s * 0.04, 0.074, -0.075, { rotZ: -s * 0.23 });
        for (let j = 0; j < 5; j++) {
          moving.box(0.009, 0.017, 0.009, black, s * 0.044, 0.073, 0.006 - j * 0.017, { rotX: 0.5, ink: false });
        }
      }
      b.box(0.039, 0.033, 0.022, black, 0, 0.085, -0.232);
      b.box(0.012, 0.017, 0.022, light, 0, 0.11, -0.232, unlined);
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
      shell(0.185, 0.126, 0.198, enamel, 0, 0.02, -0.185);
      for (const s of sides) {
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
        for (let j = 0; j < 3; j++) {
          moving.box(0.033, 0.007, 0.012, black, s * 0.043, 0.1, -0.115 - j * 0.024, unlined);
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
      tube(0.033, 0.004, light, 0.037, 0, 0.125);
      tube(0.03, 0.004, steel, 0.039, 0, 0.125);
      tube(0.006, 0.004, light, 0.041, 0, 0.125);
      for (const s of sides) {
        b.box(0.015, 0.002, 0.002, white, s * 0.022, 0.125, 0.042, unlined);
        b.box(0.002, 0.015, 0.002, white, 0, 0.125 + s * 0.022, 0.042, unlined);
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
        b.box(0.014, 0.115, 0.067, white, s * 0.05, 0.115, -0.188, { rotZ: -s * 0.43, rotX: -0.56 });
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
        b.box(0.016, 0.088, 0.048, enamel, s * 0.032, 0.068, -0.18, { rotX: 0.42 });
      }
      moving.box(0.068, 0.034, 0.14, enamel, 0, 0.072, -0.14);
      moving.box(0.028, 0.014, 0.12, light, 0, 0.089, -0.14, unlined);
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
      }
      moving.add(new THREE.TorusGeometry(0.092, 0.012, 6, 20).translate(0, 0.02, -0.34), light, unlined);
      moving.add(new THREE.TorusGeometry(0.062, 0.009, 6, 16).rotateY(Math.PI / 2).translate(0, 0.02, -0.34), enamel, unlined);
      animate = (kick, vent) => {
        action.rotation.z = 0.52 * kick + 0.8 * vent;
        action.scale.x = action.scale.y = 1 + 0.14 * kick + 0.18 * vent;
      };
      tip = muzzle(-0.48, 0, 0.048);
      break;
  }
  b.finish(model, { frustumCulled: false });
  // Geometry is specified in receiver space. Recenter at the actual hinge.
  moving.finish(action, { frustumCulled: false }).position.copy(action.position).negate();
  const gauge = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.008, 0.003).translate(0.032, 0, 0), light.clone());
  gauge.position.set(-0.032, 0.027, 0.122);
  gauge.layers.set(1);
  model.add(gauge);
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
  model.userData.gauge = gauge;
  model.userData.flare = flare;
  const idle = light.color.clone(), coolant = new THREE.Color(0x8effde);
  model.userData.cycle = (flash, reload, reducedMotion) => {
    // Absolute poses also reset cleanly after a swap or paused animation.
    const vent = reload > 0 && reload < 1 ? Math.sin(Math.PI * reload) : 0;
    const kick = reducedMotion ? 0 : Math.min(1, Math.max(0, flash));
    animate(kick * (1 - vent), reducedMotion ? 0 : vent);
    light.color.copy(idle).lerp(coolant, vent).multiplyScalar(1 + 1.2 * kick);
    paint.emissive?.copy(light.color).multiplyScalar(0.044 * kick + 0.025 * vent);
  };
  return model;
}
