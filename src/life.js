import * as THREE from 'three';
import { mergeGeometries } from './builder.js';
import { buildClouds, buildVarrel } from './horizon.js';
import { clamp, damp, lerp } from './util.js';
import { moteTexture } from './textures.js';
import { ORBIT } from './worldData.js';

// Living world layer: autonomous drones (PIP-1, TERN-2, VESK-4, GULL-3), 4-mode
// interactive Pod Hologram, animated Mining Camp extractor, cosmic planetary ring,
// twin moon & Indigo Giant, the Lantern Dwarf, the Frostmere, the Saltmere, the Dunemere, the Riftmere, the Tidemere, the Shardmere, the Umbral Moon orbiting it, the Ringmere, the Vigil, the Stormmere, the Aurora, the Ember Comet, drifting toon clouds, shooting stars,
// orbital telemetry gates, rover dust puffs, Serath wind drift (dust streams across
// the open frontier) and animated scan/mist effects.

// Kestrel survey drones. The optical axis is local +Z. The face, the
// loudspeaker and the scanner move independently of the flight controller.
const INK = 0x201b33, RUBBER = 0x37334e, STEEL = 0x78869b, BONE = 0xfff3dc;
const DRONE_KITS = {
  1: { livery: 0xf56533, aerial: 0.19, cant: 0.25, height: 1 }, // PIP
  2: { livery: 0xffac32, aerial: 0.15, cant: 0.42, height: 0.87 }, // TERN
  3: { livery: 0x3ab3a8, aerial: 0.085, cant: -0.18, height: 0.78 }, // GULL
  4: { livery: 0xd16aa8, aerial: 0.12, cant: 0.04, height: 1.15 }, // VESK
};
const TAU = Math.PI * 2, CHIRP_SECONDS = 0.42;
const sides = [-1, 1];

// One draw per rigid assembly. All the little dials, panel lines and flight
// markings are vertex paint, including the marks inside the moving lens.
function batch(parts, material, layer = 0) {
  const geometries = parts.map(([g, hex]) => {
    const paint = new THREE.Color(hex);
    const colors = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < colors.length; i += 3) paint.toArray(colors, i);
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return g;
  });
  const mesh = new THREE.Mesh(mergeGeometries(geometries), material);
  for (const g of geometries) g.dispose();
  mesh.layers.set(layer);
  return mesh;
}

// Turn a radius/depth profile about the optical axis. Split the ceramic
// into sectors and leave the dark pressure vessel peeking through the seams.
function turn(profile, segments = 32, start = 0, end = TAU) {
  const points = profile.map(([r, z]) => new THREE.Vector2(r, z));
  return new THREE.LatheGeometry(points, segments, start + Math.PI / 2, end - start).rotateX(Math.PI / 2);
}

function arc(r0, r1, z, start = 0, length = TAU, segments = 32) {
  return new THREE.RingGeometry(r0, r1, segments, 1, start, length).translate(0, 0, z);
}

const disc = (r, x, y, z) => new THREE.CircleGeometry(r, 14).translate(x, y, z);

function buildDroneMesh({ paint, luminous, scanBeam }, light, serial) {
  const g = new THREE.Group(), shell = new THREE.Group();
  const lamp = light.color.getHex();
  const { livery, aerial, cant, height } = DRONE_KITS[serial];
  const metal = [], lamps = [];
  const casing = [[0.111, -0.217], [0.168, -0.187], [0.222, -0.107], [0.244, -0.02],
    [0.241, 0.06], [0.224, 0.128], [0.197, 0.193], [0.173, 0.222], [0.147, 0.2]];
  metal.push([turn(casing, 18).scale(1.135, 0.981, 0.972), INK]);
  for (const [a, b, color] of [
    [-0.48, 0.55, BONE], [0.58, 1.83, BONE], [1.84, 2.1, livery],
    [2.11, 2.18, BONE], [2.19, 2.26, livery], [2.27, 2.56, BONE],
    [2.59, 3.62, BONE], [3.65, 4.08, livery], [4.11, 5.31, STEEL], [5.34, 5.77, livery],
  ]) {
    const panel = turn(casing, Math.ceil((b - a) * 7), a, b).scale(1.16, 1, 1);
    metal.push([panel, color]);
  }

  // Knurled focus collar around a recessed ink-blue lens.
  metal.push(
    [turn([[0.195, 0.172], [0.198, 0.214], [0.182, 0.239], [0.149, 0.239], [0.14, 0.217]]), RUBBER],
    [turn([[0.178, 0.238], [0.174, 0.247], [0.159, 0.247], [0.152, 0.237]]), STEEL],
    [turn([[0.153, 0.236], [0.148, 0.253], [0.135, 0.257], [0, 0.257]]), 0x15172c],
    [arc(0.116, 0.132, 0.258, 0.2, 2.62), 0x424462],
    [arc(0.114, 0.13, 0.258, 3.6, 2.2), 0x263957],
  );
  for (let i = 0; i < 24; i++) {
    const a = i * TAU / 24;
    metal.push([arc(i % 3 ? 0.165 : 0.159, 0.175, 0.248, a, 0.043, 1), INK]);
  }
  for (const s of sides) {
    lamps.push([arc(0.161, 0.173, 0.249, (s < 0 ? Math.PI : 0) - 0.26, 0.52, 6), lamp]);
  }

  // Rear charging port and cooling vanes, visible when leading.
  metal.push([turn([[0.129, 0.198], [0.126, 0.23], [0.105, 0.245], [0, 0.245]]).rotateY(Math.PI), RUBBER]);
  for (let i = -2; i <= 2; i++) {
    metal.push([new THREE.BoxGeometry(0.155 - 0.017 * Math.abs(i), 0.011, 0.012).translate(0, i * 0.028, -0.247), STEEL]);
  }
  metal.push([arc(0.102, 0.11, 0.246).rotateY(Math.PI), INK]);
  lamps.push([arc(0.091, 0.097, 0.248, 0.38, 2.38).rotateY(Math.PI), lamp]);
  for (const s of sides) {
    const a = s < 0 ? Math.PI : 0;
    // Etched quarter-turn fasteners above and below the hinge.
    for (const y of [-0.32, 0.35]) {
      const cut = turn([[0.228, 0.13], [0.2, 0.195]], 3, a + y - 0.032, a + y + 0.032);
      metal.push([cut.scale(1.16, 1, 1), RUBBER]);
    }
    // A numbered row of tally marks on each inspection cover.
    for (let i = 0; i < serial; i++) {
      const edge = a + s * (i * 0.076 - 0.1);
      const bar = turn([[0.169, -0.19], [0.223, -0.11]], 2, edge, edge + 0.041);
      metal.push([bar.scale(1.16, 1, 1), RUBBER]);
    }
  }

  for (const s of sides) {
    // Winglets cant outward. Each carries a vectored nozzle, a service
    // stripe and a three-slot intake behind a tapered enamel shield.
    const pose = (part) => part.scale(1, height, 1).rotateZ(-s * cant).translate(s * 0.36, 0, -0.027);
    const wing = (profile, sweep = TAU) => pose(turn(profile, sweep === TAU ? 20 : 5,
      -Math.PI / 2 - sweep / 2, -Math.PI / 2 + sweep / 2).scale(1, 1.78, 1).rotateX(-Math.PI / 2 - 0.33));
    metal.push(
      [new THREE.CylinderGeometry(0.075, 0.075, 0.175, 12).rotateZ(Math.PI / 2).translate(s * 0.295, 0.001, -0.018), RUBBER],
      [new THREE.CylinderGeometry(0.08, 0.08, 0.018, 12).rotateZ(Math.PI / 2).translate(s * 0.295, 0.001, -0.018), STEEL],
      [pose(turn([[0.04, -0.136], [0.057, -0.096], [0.062, -0.054], [0.053, 0.038], [0, 0.109]], 12)
        .scale(1, 1.42, 1).rotateX(-Math.PI / 2)), RUBBER],
      [wing([[0, -0.055], [0.068, -0.078], [0.081, -0.04], [0.08, 0.08], [0.064, 0.132], [0.025, 0.195], [0, 0.203]]), livery],
      [wing([[0.069, -0.079], [0.076, -0.061]]), INK],
      [wing([[0.082, -0.037], [0.082, -0.018]]), BONE],
      [wing([[0.07, 0.12], [0.064, 0.138], [0.03, 0.19], [0, 0.204]], 0.87), BONE],
      [pose(new THREE.CylinderGeometry(0.046, 0.057, 0.047, 12).translate(0, -0.148, 0)), STEEL],
      [pose(new THREE.CylinderGeometry(0.057, 0.058, 0.014, 12).translate(0, -0.173, 0)), INK],
    );
    lamps.push([pose(new THREE.CylinderGeometry(0.044, 0.038, 0.014, 12).translate(0, -0.183, 0)), lamp]);
    for (let i = 0; i < 3; i++) {
      const y = 0.012 + 0.026 * i;
      metal.push([wing([[0.082, y], [0.082, y + 0.012]], 1.13 - 0.13 * i), INK]);
    }
  }

  // PIP wears one long aerial. The scouts and the navigator use paired
  // receivers at different angles, so each has a recognisable silhouette.
  for (const s of serial === 1 ? [1] : sides) {
    const mount = (part) => part.rotateZ(s * -(serial === 2 ? 0.85 : 0.36)).translate(s * 0.136, 0.186, -0.036);
    metal.push(
      [mount(new THREE.CylinderGeometry(0.023, 0.044, 0.061, 10).translate(0, 0.025, 0)), INK],
      [mount(new THREE.CylinderGeometry(0.009, 0.012, aerial, 8).translate(0, aerial / 2, 0)), RUBBER],
      [mount(new THREE.CylinderGeometry(0.026, 0.018, 0.047, 10).translate(0, aerial - 0.012, 0)), livery],
    );
    lamps.push([mount(new THREE.SphereGeometry(0.022, 10, 6).translate(0, aerial + 0.013, 0)), lamp]);
  }

  // The lens has a single large luminous iris and a pair of catchlights.
  // Scale the complete illuminated image when the shutter closes.
  const iris = new THREE.Color(lamp).offsetHSL(0, 0.24, -0.2);
  const eye = batch([
    [arc(0.055, 0.1, 0), iris],
    [arc(0.061, 0.093, 0.001, 0.41, 2.34), iris.clone().multiplyScalar(0.33)],
    [arc(0.063, 0.078, 0.001, 3.79, 1.83), lamp],
    [disc(0.06, 0, 0, 0.002), 0x100d22],
    [disc(0.021, -0.034, 0.043, 0.003), 0xffffff],
    [disc(0.008, 0.032, -0.03, 0.003), 0xffffff],
  ], luminous, 1);
  eye.position.z = 0.26;
  const bars = [];
  for (let i = -3; i <= 3; i++) {
    bars.push([new THREE.PlaneGeometry(0.01, 0.029 - Math.abs(i) * 0.005).translate(i * 0.016, 0, 0), lamp]);
  }
  const speaker = batch(bars, luminous, 1);
  metal.push([arc(0.169, 0.197, 0.2485, Math.PI * 1.5 - 0.33, 0.66, 9), INK]);
  speaker.position.set(0, -0.183, 0.2495);
  shell.rotation.order = 'YXZ';
  shell.add(batch(metal, paint), batch(lamps, luminous, 1), eye, speaker);

  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.5, 12, 1, true).translate(0, -0.85, 0), scanBeam);
  cone.layers.set(1);
  cone.visible = false;
  g.add(shell, cone);
  g.userData = { shell, eye, speaker, cone, serial };
  return g;
}

// The gaze target is in world space, even on the ship. Only the instrument
// leans. The scanner cone remains pointed down and the hit target stays put.
function poseDrone(d, dt, t, target, reducedMotion) {
  const { shell, eye, speaker, serial } = d.mesh.userData;
  const greeting = d.greetT > 0 ? Math.sin(d.greetT * Math.PI / 2) : 0;
  const chirp = d.chirpT > 0 ? Math.sin(Math.PI * d.chirpT / CHIRP_SECONDS) ** 2 : 0;
  const phase = t + serial * 1.13;
  const animate = !reducedMotion;
  let x = 0, y = 0;
  if (target) {
    const yaw = d.mesh.rotation.y, dx = target.x - d.worldPos.x, dz = target.z - d.worldPos.z;
    const distance = dx * Math.sin(yaw) + dz * Math.cos(yaw);
    if (distance > 0 && distance < 8) {
      x = clamp((dx * Math.cos(yaw) - dz * Math.sin(yaw)) / distance, -0.46, 0.46);
      y = clamp((target.y - d.worldPos.y) / distance, -0.52, 0.52);
    }
  }
  const blink = animate && !greeting && !chirp ? Math.max(0, 1 - Math.abs(phase % 4.7 - 2) / 0.12) : 0;
  const size = 1 + (animate ? greeting * 0.085 + chirp * 0.055 : 0);
  eye.scale.set(size, size * (1 - blink * 0.96), 1);
  eye.position.x = damp(eye.position.x, x * 0.052, 14, dt);
  eye.position.y = damp(eye.position.y, y * 0.043, 14, dt);
  speaker.scale.y = 0.24 + (animate ? chirp * (0.74 + 0.25 * Math.sin(d.chirpT * 47)) : 0);
  shell.rotation.y = damp(shell.rotation.y, x * 0.41, 6, dt);
  shell.rotation.x = damp(shell.rotation.x, -y * 0.62 + (animate ? chirp * 0.057 : 0), 8, dt);
  shell.rotation.z = animate ? Math.sin(phase * 1.82) * 0.046 + greeting * 0.31 : 0;
}

// Turn the short way across the yaw seam, including when leaving a greeting.
function faceDrone(mesh, yaw, dt) {
  const turn = yaw - mesh.rotation.y;
  mesh.rotation.y += Math.atan2(Math.sin(turn), Math.cos(turn)) * (1 - Math.exp(-8 * dt));
}

// Build 4 switchable 3D holographic models for the Observation Pod holo table.
function buildInteractiveHolo(podHoloGroup) {
  // Mode 0: Keep the existing mesa topography inside sub-group 0
  const modes = [];
  const mode0 = new THREE.Group();
  while (podHoloGroup.children.length) mode0.add(podHoloGroup.children[0]);
  modes.push(mode0);

  const holoMat = new THREE.MeshBasicMaterial({ color: 0x8ff0d8, transparent: true, opacity: 0.45, depthWrite: false });
  const holoWire = new THREE.MeshBasicMaterial({ color: 0xc8fff2, wireframe: true, transparent: true, opacity: 0.55 });
  const holoPink = new THREE.MeshBasicMaterial({ color: 0xffa6e6, transparent: true, opacity: 0.7, depthWrite: false });

  // Mode 1: Serath Orbital System (planet + ring + orbiting Shearwater dot)
  const mode1 = new THREE.Group();
  const pGeo = new THREE.SphereGeometry(0.42, 16, 12);
  const planet = new THREE.Mesh(pGeo, holoMat);
  planet.position.y = 0.55;
  const pWire = new THREE.Mesh(pGeo, holoWire);
  pWire.position.y = 0.55;
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.74, 0.015, 6, 36), holoPink);
  ring.rotation.x = Math.PI / 2 - 0.35;
  ring.position.y = 0.55;
  const shipDot = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.06, 0.07), holoPink);
  shipDot.position.set(0.74, 0.72, 0);
  mode1.add(planet, pWire, ring, shipDot);
  mode1.userData.shipDot = shipDot;
  modes.push(mode1);

  // Mode 2: Ibis-7 Shuttle Wireframe Schematic
  const mode2 = new THREE.Group();
  const hull = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.24, 0.36), holoWire);
  hull.position.y = 0.5;
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.38, 4), holoWire);
  nose.rotation.z = -Math.PI / 2;
  nose.position.set(0.65, 0.48, 0);
  const wings = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.04, 1.1), holoMat);
  wings.position.set(0.18, 0.52, 0);
  const fin = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.26, 0.04), holoPink);
  fin.position.set(-0.34, 0.72, 0);
  mode2.add(hull, nose, wings, fin);
  modes.push(mode2);

  // Mode 3: Resonant Crystal Lattice
  const mode3 = new THREE.Group();
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const rad = i === 0 ? 0 : 0.38;
    const h = i === 0 ? 0.85 : 0.42 + (i % 3) * 0.14;
    const cg = new THREE.ConeGeometry(0.11, h, 6);
    const cm = new THREE.Mesh(cg, i % 2 === 0 ? holoPink : holoMat);
    cm.position.set(Math.cos(a) * rad, h / 2 + 0.08, Math.sin(a) * rad);
    cm.rotation.z = (i === 0 ? 0 : Math.cos(a) * 0.25);
    cm.rotation.x = (i === 0 ? 0 : Math.sin(a) * 0.25);
    const cw = new THREE.Mesh(cg, holoWire);
    cw.position.copy(cm.position);
    cw.rotation.copy(cm.rotation);
    mode3.add(cm, cw);
  }
  modes.push(mode3);

  const NAMES = [
    'SERATH MESA TOPOGRAPHY',
    'SERATH ORBITAL TELEMETRY',
    'IBIS-7 SHUTTLE SCHEMATIC',
    'CRYSTAL HARMONIC LATTICE',
  ];

  modes.forEach((m, idx) => {
    m.visible = idx === 0;
    m.traverse((o) => o.layers.set(1));
    podHoloGroup.add(m);
  });

  let activeIndex = 0;
  return {
    get name() { return NAMES[activeIndex]; },
    cycle() {
      modes[activeIndex].visible = false;
      activeIndex = (activeIndex + 1) % modes.length;
      modes[activeIndex].visible = true;
      return NAMES[activeIndex];
    },
    reset() {
      if (activeIndex === 0) return NAMES[0];
      modes[activeIndex].visible = false;
      activeIndex = 0;
      modes[0].visible = true;
      return NAMES[0];
    },
    update(t) {
      if (activeIndex === 1 && mode1.userData.shipDot) {
        const a = t * 1.4;
        mode1.userData.shipDot.position.set(Math.cos(a) * 0.74, 0.55 + Math.sin(a) * 0.24, Math.sin(a) * 0.74);
        mode1.userData.shipDot.rotation.y = -a;
      }
    },
  };
}

const AX_X = new THREE.Vector3(1, 0, 0);
const _cometVel = new THREE.Vector3();

// Build cosmic sky vistas added directly to skyRig (Serath planetary ring, twin crescent moon, the Indigo Giant,
// the Aurora, drifting toon cloud wisps, and occasional shooting stars).
export function buildCosmicSky(skyRig, r, sunDir = new THREE.Vector3(0, 0, -1)) {
  const surfaceVista = new THREE.Group();

  // Painterly planetary ring arching gracefully high across Serath's lilac sky
  const ringGeo = new THREE.RingGeometry(460, 565, 64, 1, 0, Math.PI * 1.15);
  const ringMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    uniforms: {
      uOpacity: { value: 0.34 },
      uColorA: { value: new THREE.Color(0xf6d8f7) },
      uColorB: { value: new THREE.Color(0x9bc4f6) },
    },
    vertexShader: `
      varying vec2 vUv;
      varying float vRad;
      void main() {
        vUv = uv;
        vRad = length(position.xy);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float uOpacity;
      uniform vec3 uColorA, uColorB;
      varying float vRad;
      void main() {
        float t = clamp((vRad - 460.0) / 105.0, 0.0, 1.0);
        float bands = step(0.18, fract(t * 6.0)) * (1.0 - smoothstep(0.85, 1.0, t)) * smoothstep(0.0, 0.12, t);
        float gap = 1.0 - (smoothstep(0.45, 0.48, t) - smoothstep(0.55, 0.58, t));
        vec3 col = mix(uColorA, uColorB, t);
        gl_FragColor = vec4(col, bands * gap * uOpacity);
      }`,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.set(40, -140, -240);
  ring.rotation.set(1.18, 0.32, 0.25);
  ring.layers.set(1);
  ring.frustumCulled = false;
  ring.renderOrder = -2;
  surfaceVista.add(ring);

  // Wax the western crescent with the same sun that lights the plains.
  const moonMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    uniforms: {
      uSunDir: { value: sunDir },
      uAlpha: { value: 0.85 },
    },
    vertexShader: `
      varying vec3 vN;
      void main() {
        vN = mat3(modelMatrix) * normal;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      uniform vec3 uSunDir;
      uniform float uAlpha;
      varying vec3 vN;
      void main() {
        float phase = dot(normalize(vN), uSunDir);
        float light = smoothstep(-.055, .065, phase);
        vec3 umbra = mix(vec3(.045, .025, .15), vec3(.32, .12, .28), smoothstep(-1., -.06, phase));
        vec3 col = mix(umbra, vec3(1., .85, .63), light);
        gl_FragColor = vec4(col, uAlpha * (.69 + .31 * light));
      }`,
  });
  const moon = new THREE.Mesh(new THREE.SphereGeometry(48, 24, 16), moonMat);
  moon.position.set(-410, 310, -680);
  moon.scale.setScalar(0.62);
  moon.layers.set(1);
  moon.renderOrder = -2;
  surfaceVista.add(moon);

  const { mesh: clouds, bake: cloudsBake } = buildClouds(r, { deferred: true });
  surfaceVista.add(clouds);

  // Keep these in the sky rig all the way to orbit. Scale the whole group so
  // a distant world keeps its rings and moons in proportion. A small sphere
  // on the far side of the sky can skip both its shader and its draw call.
  const SKY_WORLD_VERTEX_SHADER = /* glsl */ `
      varying vec3 vN;
      varying vec3 vLocal;
      void main() {
        vN = normalize(normalMatrix * normal);
        vLocal = normal;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`;
  function createSkyWorldMaterial(fragmentShader) {
    const uniforms = { uTime: { value: 0 } };
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: true,
      fog: false,
      uniforms,
      vertexShader: SKY_WORLD_VERTEX_SHADER,
      fragmentShader,
    });
    return { material, uniforms };
  }

  const drifters = [];
  function createSkyWorld({ mesh, uniforms, extras = [], position, parent = skyRig, bob, spin, scale = 1 }) {
    mesh.layers.set(1);
    mesh.renderOrder = -2;
    const group = new THREE.Group();
    group.add(mesh, ...extras);
    group.scale.setScalar(scale);
    if (position) group.position.set(...position);
    parent.add(group);
    drifters.push({
      uniforms,
      group,
      mesh,
      baseY: group.position.y,
      bobRate: bob ? bob[0] : 0,
      bobAmp: bob ? bob[1] : 0,
      spinRate: spin || 0,
    });
    return group;
  }

  // Face the spin axis toward the observer, then tilt the entire system.
  // Belts, ring plane and the moon's orbit all follow the same orientation.
  const { mesh: giantMesh, uniforms: giantUniforms, ring: giantRing, radius: giantRadius, bake: varrelBake } = buildVarrel({ deferred: true });
  const giantGroup = createSkyWorld({ mesh: giantMesh, uniforms: giantUniforms, extras: [giantRing], position: [826, 526, -1455], bob: [0.09, 4] });
  giantGroup.lookAt(0, 0, 0);
  giantGroup.rotateZ(0.31);
  giantGroup.rotateX(0.19);
  giantMesh.renderOrder = -1.75; // cover the distant stars, before the ring

  // The Lantern Dwarf: a small ember-lit dwarf planet hanging low in the
  // western sky, distinct in size and hue from the twin moon (48 r) and the
  // Indigo Giant (346 r) — a warm amber world whose maria lean brightest
  // through the dusk. A long-lived sky landmark like the Giant, reading
  // identically from the surface, the belt and orbit: slow drift, slow band
  // shimmer and a slow self-rotation. Layer 1 like the Giant so it rides the
  // same additive pass, and never doubles as surfaceVista (which fades in
  // orbit).
  const { material: lanternMat, uniforms: lanternUniforms } = createSkyWorldMaterial(/* glsl */ `
      uniform float uTime;
      varying vec3 vN;
      varying vec3 vLocal;
      const vec3 cEmber = vec3(0.96, 0.55, 0.30);
      const vec3 cAmber = vec3(0.99, 0.76, 0.44);
      const vec3 cMaria = vec3(0.19, 0.10, 0.25);
      const vec3 cNight = vec3(0.07, 0.05, 0.13);
      float band(float y, float center, float width, float wobble) {
        return 1.0 - smoothstep(0.0, width, abs(y - center) + wobble * sin(uTime * 0.12 + y * 7.0));
      }
      void main() {
        float ndl = dot(normalize(vN), normalize(vec3(0.55, 0.42, 0.72)));
        float lit = step(0.05, ndl) * 0.6 + step(0.45, ndl) * 0.4;
        float y = vLocal.y;
        vec3 col = cMaria;
        col = mix(col, cEmber, band(y, 0.34, 0.22, 0.10));
        col = mix(col, cAmber, band(y, -0.36, 0.18, 0.08));
        col = mix(cNight, col * 1.04, lit);
        gl_FragColor = vec4(col, mix(0.34, 0.86, lit));
      }`);
  const lanternMesh = new THREE.Mesh(new THREE.SphereGeometry(30, 30, 22), lanternMat);
  const lanternGroup = createSkyWorld({ mesh: lanternMesh, uniforms: lanternUniforms, position: [-520, 185, -620], scale: 0.4, bob: [0.07, 4.2], spin: 0.018 });

  // The Frostmere: a pale frost world hanging low in the eastern sky — a
  // cool ice world that is neither the Indigo Giant (a wide banded gas giant
  // high in the same sky) nor the Lantern Dwarf (an amber ember world in the
  // west). A thin bright frost sash streaks across the ice at one latitude,
  // wobbling slowly so the veins read as drifting ice rather than a painted
  // stripe. A long-lived sky landmark like the Giant, reading identically
  // from the surface, the belt and orbit: slow drift, very slow self-rotation
  // and a slow shimmer, never doubling as surfaceVista (which fades in orbit).
  // Layer 1 like the Giant so it rides the same additive pass. Its dusk-deepening
  // voice is the sound (a cold shimmer that rises as the sun sinks), never a
  // stored hold.
  const { material: frostMat, uniforms: frostUniforms } = createSkyWorldMaterial(/* glsl */ `
      uniform float uTime;
      varying vec3 vN;
      varying vec3 vLocal;
      const vec3 cIce = vec3(0.62, 0.78, 0.92);
      const vec3 cPale = vec3(0.88, 0.94, 0.99);
      const vec3 cViolet = vec3(0.42, 0.36, 0.62);
      const vec3 cNight = vec3(0.06, 0.05, 0.13);
      // Broad pale bands with a slow wobble — the ice reads as drifting, not painted.
      float band(float y, float center, float width, float wobble) {
        return 1.0 - smoothstep(0.0, width, abs(y - center) + wobble * sin(uTime * 0.10 + y * 6.0));
      }
      void main() {
        float ndl = dot(normalize(vN), normalize(vec3(0.55, 0.42, 0.72)));
        float lit = step(0.05, ndl) * 0.6 + step(0.45, ndl) * 0.4;
        float y = vLocal.y;
        vec3 col = cViolet;
        col = mix(col, cIce, band(y, 0.34, 0.24, 0.08));
        col = mix(col, cPale, band(y, -0.36, 0.20, 0.06));
        // The frost sash: a thin bright vein at one latitude, wobbling so it
        // reads as a frost line drifting across the ice, not a painted stripe.
        float sash = 1.0 - smoothstep(0.0, 0.045, abs(y - 0.05 + 0.06 * sin(uTime * 0.07 + y * 4.0)));
        col = mix(col, cPale, sash * (0.55 + 0.35 * sin(uTime * 0.23)));
        col = mix(cNight, col * 1.05, lit);
        gl_FragColor = vec4(col, mix(0.30, 0.82, lit));
      }`);
  const frostMesh = new THREE.Mesh(new THREE.SphereGeometry(24, 30, 22), frostMat);
  const frostGroup = createSkyWorld({ mesh: frostMesh, uniforms: frostUniforms, position: [795, 215, -100], scale: 0.31, bob: [0.085, 3.6], spin: 0.011 });

  // The Saltmere: a wide, pale salt world hanging low in the sky over the
  // outpost side of the frontier — a vast flat pan, not a crested
  // ice face or a warm ember dwarf. A slow-drifting body with a very slow self-rotation and a
  // thin dark vein wobbling at one latitude, distinct in size and hue from the
  // Indigo Giant (tall and banded), the Lantern Dwarf (a small amber sphere)
  // and the Frostmere (a small ice sphere): wide and low, like a salt flat
  // lit from the horizon. A long-lived sky landmark like the rest, riding the
  // same camera-following sky rig, never doubling as surfaceVista (which
  // fades in orbit).
  const { material: saltMat, uniforms: saltUniforms } = createSkyWorldMaterial(/* glsl */ `
      uniform float uTime;
      varying vec3 vN;
      varying vec3 vLocal;
      const vec3 cSalt = vec3(0.93, 0.88, 0.79);
      const vec3 cDusk = vec3(0.64, 0.47, 0.57);
      const vec3 cViolet = vec3(0.33, 0.27, 0.44);
      const vec3 cNight = vec3(0.07, 0.05, 0.13);
      const vec3 cVein = vec3(0.13, 0.11, 0.19);
      // Wide pale bands with a slow wobble — a salt pan, not a painted stripe.
      float band(float y, float center, float width, float wobble) {
        return 1.0 - smoothstep(0.0, width, abs(y - center) + wobble * sin(uTime * 0.09 + y * 5.5));
      }
      void main() {
        float ndl = dot(normalize(vN), normalize(vec3(0.55, 0.42, 0.72)));
        float lit = step(0.05, ndl) * 0.6 + step(0.45, ndl) * 0.4;
        float y = vLocal.y;
        vec3 col = cViolet;
        col = mix(col, cSalt, band(y, 0.38, 0.26, 0.07));
        col = mix(col, cDusk, band(y, -0.34, 0.22, 0.06));
        // The salt-pan vein: a thin dark fissure at one latitude, wobbling
        // slowly so the vein reads as a drifting pan edge, not a painted line.
        float vein = 1.0 - smoothstep(0.0, 0.055, abs(y - 0.03 + 0.045 * sin(uTime * 0.06 + y * 3.5)));
        col = mix(col, cVein, vein * (0.55 + 0.30 * sin(uTime * 0.19)));
        col = mix(cNight, col * 1.05, lit);
        gl_FragColor = vec4(col, mix(0.30, 0.82, lit));
      }`);
  const saltMesh = new THREE.Mesh(new THREE.SphereGeometry(30, 30, 22), saltMat);
  saltMesh.scale.set(1.5, 0.85, 1.0);
  const saltGroup = createSkyWorld({ mesh: saltMesh, uniforms: saltUniforms, position: [-655, 137, 355], scale: 0.18, bob: [0.075, 3.2], spin: 0.01 });

  // The Dunemere: a wide, flat arid world hanging low in the southern sky over
  // the mesas — a vast ochre pan lit from the horizon, not a crested ice face
  // (the Frostmere), a pale salt pan (the Saltmere) or a warm ember dwarf
  // (the Lantern Dwarf). Wide ochre bands with a thin bright playa seam
  // drifting through the pan, a slow-drifting body with a very slow self-rotation.
  // A long-lived sky landmark like the rest, riding the same camera-following
  // sky rig, never doubling as surfaceVista. Layer 1 like the rest so it rides
  // the additive pass. Its shimmer is derived from the sun (a low heat-rise
  // breath that breathes as the dusk deepens), never a stored hold.
  const { material: duneMat, uniforms: duneUniforms } = createSkyWorldMaterial(/* glsl */ `
      uniform float uTime;
      varying vec3 vN;
      varying vec3 vLocal;
      const vec3 cOchre = vec3(0.78, 0.52, 0.28);
      const vec3 cSienna = vec3(0.58, 0.34, 0.22);
      const vec3 cPale = vec3(0.90, 0.74, 0.46);
      const vec3 cNight = vec3(0.08, 0.05, 0.12);
      const vec3 cSeam = vec3(0.98, 0.88, 0.62);
      // Wide ochre bands with a slow wobble — a desert pan, not a painted stripe.
      float band(float y, float center, float width, float wobble) {
        return 1.0 - smoothstep(0.0, width, abs(y - center) + wobble * sin(uTime * 0.085 + y * 5.2));
      }
      void main() {
        float ndl = dot(normalize(vN), normalize(vec3(0.55, 0.42, 0.72)));
        float lit = step(0.05, ndl) * 0.6 + step(0.45, ndl) * 0.4;
        float y = vLocal.y;
        vec3 col = cSienna;
        col = mix(col, cOchre, band(y, 0.34, 0.24, 0.08));
        col = mix(col, cPale, band(y, -0.36, 0.20, 0.06));
        // The playa seam: a thin bright line at one latitude, wobbling so the
        // seam reads as a drifting pan edge, not a painted stripe.
        float seam = 1.0 - smoothstep(0.0, 0.05, abs(y - 0.02 + 0.05 * sin(uTime * 0.055 + y * 3.8)));
        col = mix(col, cSeam, seam * (0.50 + 0.30 * sin(uTime * 0.21)));
        col = mix(cNight, col * 1.05, lit);
        gl_FragColor = vec4(col, mix(0.30, 0.82, lit));
      }`);
  const duneMesh = new THREE.Mesh(new THREE.SphereGeometry(31, 30, 22), duneMat);
  duneMesh.scale.set(1.5, 0.82, 1.0);
  const duneGroup = createSkyWorld({ mesh: duneMesh, uniforms: duneUniforms, position: [-90, 155, 739], scale: 0.22, bob: [0.078, 3.5], spin: 0.009 });

  // The Riftmere: a wide, dark rift world hanging low in the eastern low sky
  // over the mesas — a mostly-dark husk with a thin ember fissure crossing it
  // diagonally, breathing slowly through the dusk. Nothing like the Indigo
  // Giant (banded and bright), the Lantern Dwarf (a small amber ember dwarf),
  // the Frostmere (a small ice face), the Saltmere (a pale salt pan) or the
  // Dunemere (an ochre desert pan): a hollow husk lit from within. A slow
  // drifting body with a very slow self-rotation and a slow breathing seam,
  // riding the same camera-following sky rig, layer 1 so it rides the additive
  // pass. Its shimmer is derived from the sun (a deep hot breath that pulses
  // as the dusk deepens), never a stored hold.
  const { material: riftMat, uniforms: riftUniforms } = createSkyWorldMaterial(/* glsl */ `
      uniform float uTime;
      varying vec3 vN;
      varying vec3 vLocal;
      const vec3 cHusk = vec3(0.09, 0.06, 0.14);
      const vec3 cRim = vec3(0.33, 0.22, 0.38);
      const vec3 cDawn = vec3(0.46, 0.30, 0.42);
      const vec3 cGlow = vec3(0.62, 0.26, 0.34);
      const vec3 cRift = vec3(1.00, 0.60, 0.22);
      const vec3 cNight = vec3(0.06, 0.04, 0.11);
      // A broad dusky rim with a slowly wobbling band — the husk, not a painted surface.
      float band(float y, float center, float width, float wobble) {
        return 1.0 - smoothstep(0.0, width, abs(y - center) + wobble * sin(uTime * 0.075 + y * 5.0));
      }
      void main() {
        float ndl = dot(normalize(vN), normalize(vec3(0.55, 0.42, 0.72)));
        float lit = step(0.05, ndl) * 0.6 + step(0.45, ndl) * 0.4;
        float y = vLocal.y;
        vec3 col = cHusk;
        col = mix(col, cRim, band(y, 0.30, 0.30, 0.07));
        col = mix(col, cDawn, band(y, -0.38, 0.22, 0.06) * 0.55);
        // The rift: a bright fissure running diagonally across the face,
        // wobbling so it reads as a living line, not a painted stripe.
        float seamDist = abs(vLocal.x * 0.62 + vLocal.y * 0.78 - 0.16 + 0.07 * sin(uTime * 0.062 + y * 3.6));
        float rift = 1.0 - smoothstep(0.0, 0.062, seamDist);
        // A soft halo around the seam — the husk breathes around the line, not just along it.
        float halo = exp(-seamDist * 5.5) * 0.34;
        // A slow breath pulses through the fissure — the husk is more than a static disc.
        float breath = 0.55 + 0.40 * sin(uTime * 0.21);
        col = mix(col, cGlow, (rift * 0.58 + halo) * breath);
        col = mix(col, cRift, rift * breath);
        col = mix(cNight, col * 1.06, lit);
        gl_FragColor = vec4(col, mix(0.30, 0.82, lit));
      }`);
  const riftMesh = new THREE.Mesh(new THREE.SphereGeometry(36, 30, 22), riftMat);
  riftMesh.scale.set(1.5, 0.84, 1.0);
  const riftGroup = createSkyWorld({ mesh: riftMesh, uniforms: riftUniforms, position: [325, 185, 694], scale: 0.18, bob: [0.082, 3.4], spin: 0.008 });

  // The Tidemere: a wide, calm teal tide world hanging low in the far eastern sky
  // beneath the Indigo Giant — a vast tide pan, not an ice face (the Frostmere), a
  // pale salt pan (the Saltmere), an ochre desert pan (the Dunemere) or a dark
  // rift husk (the Riftmere). A slow-drifting body with a very slow self-rotation
  // and a thin bright tideline seam wobbling across the face, riding the same
  // camera-following sky rig, layer 1 so it rides the additive pass, never
  // doubling as surfaceVista (which fades in orbit). Its shimmer is derived
  // from the sun (a wide low lapping breath that rises as the dusk deepens),
  // never a stored hold.
  const { material: tideMat, uniforms: tideUniforms } = createSkyWorldMaterial(/* glsl */ `
      uniform float uTime;
      varying vec3 vN;
      varying vec3 vLocal;
      const vec3 cTide = vec3(0.05, 0.24, 0.27);
      const vec3 cAqua = vec3(0.20, 0.62, 0.66);
      const vec3 cDawn = vec3(0.45, 0.80, 0.78);
      const vec3 cNight = vec3(0.03, 0.05, 0.11);
      const vec3 cSeam = vec3(0.66, 1.00, 0.88);
      // A broad deep-teal body with wide soft bands — the pan is more sea than land.
      float band(float y, float center, float width, float wobble) {
        return 1.0 - smoothstep(0.0, width, abs(y - center) + wobble * sin(uTime * 0.07 + y * 4.5));
      }
      void main() {
        float ndl = dot(normalize(vN), normalize(vec3(0.55, 0.42, 0.72)));
        float lit = step(0.05, ndl) * 0.6 + step(0.45, ndl) * 0.4;
        float y = vLocal.y;
        vec3 col = cTide;
        col = mix(col, cAqua, band(y, 0.36, 0.24, 0.07));
        col = mix(col, cDawn, band(y, -0.36, 0.20, 0.05) * 0.50);
        // The tideline seam: a thin bright line at one latitude, wobbling slowly
        // so it reads as a drifting shore, not a painted stripe, with a soft halo.
        float seamDist = abs(y - 0.03 + 0.05 * sin(uTime * 0.062 + y * 3.4));
        float seam = 1.0 - smoothstep(0.0, 0.045, seamDist);
        float halo = exp(-seamDist * 6.5) * 0.28;
        col = mix(col, cSeam, (seam * 0.85 + halo) * (0.58 + 0.34 * sin(uTime * 0.19)));
        col = mix(cNight, col * 1.05, lit);
        gl_FragColor = vec4(col, mix(0.32, 0.84, lit));
      }`);
  const tideMesh = new THREE.Mesh(new THREE.SphereGeometry(33, 30, 22), tideMat);
  tideMesh.scale.set(1.5, 0.78, 1.0);
  const tideGroup = createSkyWorld({ mesh: tideMesh, uniforms: tideUniforms, position: [690, 160, 314], scale: 0.2, bob: [0.076, 3.5], spin: 0.007 });

  // The Shardmere: a faceted crystal world hanging in the northwestern sky above
  // the western plains — a polyhedral glass body, not a squashed pan or an ice
  // face (the Frostmere), a pale salt pan (the Saltmere), an ochre pan (the
  // Dunemere), a dark rift husk (the Riftmere) or a teal sea (the Tidemere).
  // A slow-drifting body with a very slow self-rotation and a thin bright
  // meridian seam breathing through the facets, each facet tinted a quiet shade
  // off its neighbour so the crystal reads as crystal, not as a sphere. Riding
  // the same camera-following sky rig, layer 1 so it rides the additive pass,
  // never doubling as surfaceVista (which fades in orbit). Its shimmer is
  // derived from the sun (a cool glass breath that rises as the dusk deepens),
  // never a stored hold.
  const { material: shardMat, uniforms: shardUniforms } = createSkyWorldMaterial(/* glsl */ `
      uniform float uTime;
      varying vec3 vN;
      varying vec3 vLocal;
      const vec3 cFacet = vec3(0.10, 0.08, 0.24);
      const vec3 cRim   = vec3(0.34, 0.27, 0.52);
      const vec3 cDawn  = vec3(0.50, 0.64, 0.92);
      const vec3 cSeam  = vec3(0.78, 0.92, 1.00);
      const vec3 cNight = vec3(0.04, 0.03, 0.10);
      float facetHash(vec3 p) {
        return fract(sin(dot(p, vec3(12.9898, 78.233, 54.534))) * 43758.5453);
      }
      void main() {
        float ndl = dot(normalize(vN), normalize(vec3(0.55, 0.42, 0.72)));
        float lit = step(0.05, ndl) * 0.6 + step(0.45, ndl) * 0.4;
        // A quiet shade shift per facet — vLocal is flat per facet, so the
        // crystal reads as crystal, not as a smooth sphere.
        float h = facetHash(vLocal);
        vec3 col = mix(cFacet, cRim, h * 0.58);
        // A soft cool dawn tint on the upper lit facets.
        col = mix(col, cDawn, smoothstep(0.0, 0.45, vLocal.y) * 0.30 * lit);
        // The meridian seam: a thin bright line running pole to pole down one
        // vertical axis, wobbling slowly so it reads as a living seam rather
        // than a painted stripe.
        float seamDist = abs(vLocal.x - 0.02 + 0.05 * sin(uTime * 0.11 + vLocal.y * 2.6));
        float seam = 1.0 - smoothstep(0.0, 0.052, seamDist);
        float halo = exp(-seamDist * 5.5) * 0.30;
        float breath = 0.50 + 0.42 * sin(uTime * 0.19 + vLocal.y * 1.9);
        col = mix(col, cSeam, (seam * 0.85 + halo) * breath);
        col = mix(cNight, col * 1.07, lit);
        gl_FragColor = vec4(col, mix(0.34, 0.86, lit));
      }`);
  // PolyhedronGeometry builds triangles non-indexed, so a single flat
  // computeVertexNormals pass is what turns the facets into hard ones.
  const shardGeo = new THREE.IcosahedronGeometry(26, 1);
  shardGeo.computeVertexNormals();
  const shardMesh = new THREE.Mesh(shardGeo, shardMat);
  shardMesh.scale.set(1.32, 0.9, 1.0);
  const shardGroup = createSkyWorld({ mesh: shardMesh, uniforms: shardUniforms, position: [-226, 190, -740], scale: 0.23, bob: [0.074, 3.3], spin: 0.009 });

  // The Umbral Moon is a dark umber body with a thin, warm rim.
  // It traces a slow loop around the Giant's limb, so it reads
  // as a companion of Varrel, never as a fixed pan. Parenting the group to the
  // Giant's own group means it follows the Giant's drift and breathing without
  // its own copy of the math. Layer 1 and depth-writing like the rest so it
  // depth-sorts cleanly against the Giant. Its shimmer is derived from the sun,
  // never a stored hold.
  const { material: umbralMat, uniforms: umbralUniforms } = createSkyWorldMaterial(/* glsl */ `
      uniform float uTime;
      varying vec3 vN;
      varying vec3 vLocal;
      const vec3 cUmber = vec3(0.14, 0.09, 0.10);
      const vec3 cDusk = vec3(0.36, 0.21, 0.27);
      const vec3 cRim = vec3(0.96, 0.72, 0.50);
      const vec3 cNight = vec3(0.05, 0.04, 0.10);
      // A single dusky band wobbling slowly — the maria, not a painted stripe.
      float band(float y, float center, float width, float wobble) {
        return 1.0 - smoothstep(0.0, width, abs(y - center) + wobble * sin(uTime * 0.075 + y * 5.5));
      }
      void main() {
        float ndl = dot(normalize(vN), normalize(vec3(0.55, 0.42, 0.72)));
        float lit = step(0.05, ndl) * 0.6 + step(0.45, ndl) * 0.4;
        float y = vLocal.y;
        vec3 col = cUmber;
        col = mix(col, cDusk, band(y, -0.28, 0.34, 0.07));
        // The thin rim: bright only at the grazing silhouette, so the moonlet
        // reads as light-lit around its edge rather than flatly bright.
        float rim = 1.0 - smoothstep(0.0, 0.20, abs(ndl));
        col = mix(col, cRim, rim * (0.72 + 0.22 * sin(uTime * 0.23)));
        col = mix(cNight, col * 1.05, lit);
        gl_FragColor = vec4(col, mix(0.34, 0.88, lit));
      }`);
  const umbralMesh = new THREE.Mesh(new THREE.SphereGeometry(16, 28, 20), umbralMat);
  const umbralGroup = createSkyWorld({ mesh: umbralMesh, uniforms: umbralUniforms, parent: giantGroup, spin: 0.02 });
  const umbralRadius = 16;
  umbralMesh.renderOrder = -1.6;

  // The Ringmere: a small, bright ringed pearl world hanging low in the far
  // western sky beyond the Lantern Dwarf — the one body in the sky with a
  // broad flat ring band, distinct in geometry from the Giant's broad tilted
  // ring (far above the horizon), the twin moon's crescent shader and every
  // smooth pan. A cream-pearl body with a thin bright seam wobbling through
  // the middle and a soft radial-gradient ring tilted into the dusk, a slow
  // drift and a very slow self-rotation. A long-lived sky landmark like the
  // rest, riding the same camera-following sky rig. Layer 1 and depth-writing
  // like the pans so it depth-sorts cleanly against them. Its shimmer is
  // derived from the sun (a high bright bell that rises as the dusk deepens),
  // never a stored hold.
  const ringmereRingUniforms = { uTime: { value: 0 } };
  const { material: ringmereMat, uniforms: ringmereUniforms } = createSkyWorldMaterial(/* glsl */ `
      uniform float uTime;
      varying vec3 vN;
      varying vec3 vLocal;
      const vec3 cPearl = vec3(0.95, 0.90, 0.79);
      const vec3 cWarm  = vec3(0.70, 0.52, 0.36);
      const vec3 cNight = vec3(0.08, 0.06, 0.13);
      const vec3 cSeam  = vec3(0.99, 0.92, 0.74);
      void main() {
        float ndl = dot(normalize(vN), normalize(vec3(0.55, 0.42, 0.72)));
        float lit = step(0.05, ndl) * 0.6 + step(0.45, ndl) * 0.4;
        float y = vLocal.y;
        // A cream body shading warm at the poles — the pearl drinks the horizon.
        vec3 col = cWarm;
        col = mix(col, cPearl, smoothstep(-0.35, 0.55, y));
        col = mix(col, cWarm, smoothstep(0.55, 1.0, abs(y)) * 0.45);
        // The seam: a thin bright line at one latitude, wobbling slowly so the
        // seam reads as a drifting glint, not a painted stripe.
        float seam = 1.0 - smoothstep(0.0, 0.05, abs(y - 0.05 + 0.05 * sin(uTime * 0.07 + y * 4.4)));
        col = mix(col, cSeam, seam * (0.48 + 0.28 * sin(uTime * 0.19)));
        col = mix(cNight, col * 1.06, lit);
        gl_FragColor = vec4(col, mix(0.30, 0.84, lit));
      }`);
  const ringmereMesh = new THREE.Mesh(new THREE.SphereGeometry(20, 30, 22), ringmereMat);
  // The ring: a broad flat band with a soft radial gradient and a thin gap,
  // tilting slightly so it reads as a ring seen edge-on at a low angle,
  // not a painted ellipse around the equator.
  const ringmereRingMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    uniforms: ringmereRingUniforms,
    vertexShader: /* glsl */ `
      varying float vRad;
      void main() {
        vRad = length(position.xy);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying float vRad;
      void main() {
        float t = clamp((vRad - 27.0) / 19.0, 0.0, 1.0);
        float bands = step(0.18, fract(t * 4.0)) * (1.0 - smoothstep(0.82, 1.0, t)) * smoothstep(0.0, 0.10, t);
        float gap = 1.0 - (smoothstep(0.44, 0.47, t) - smoothstep(0.54, 0.57, t));
        // A slow shimmer running along the ring so the band reads as animated.
        float shimmer = 0.72 + 0.28 * sin(t * 16.0 - uTime * 0.9);
        vec3 col = mix(vec3(0.96, 0.88, 0.70), vec3(0.72, 0.60, 0.44), t);
        gl_FragColor = vec4(col, bands * gap * shimmer * 0.44);
      }`,
  });
  const ringmereRing = new THREE.Mesh(new THREE.RingGeometry(27, 46, 72), ringmereRingMat);
  ringmereRing.rotation.set(Math.PI / 2 + 0.36, 0, 0.08);
  ringmereRing.layers.set(1);
  ringmereRing.renderOrder = -1;
  const ringmereGroup = createSkyWorld({ mesh: ringmereMesh, uniforms: ringmereUniforms, extras: [ringmereRing], position: [-722, 300, -227], scale: 0.45, bob: [0.076, 3.4], spin: 0.009 });
  const ringmereRadius = 20;

  // The Vigil: a small dark beacon world hanging high in the eastern sky,
  // distinct in size and hue from every other body in the sky — the Giant at
  // 346 r, the twin moon at 48, the Lantern Dwarf at 30, the Frostmere at 24,
  // the Saltmere/Dunemere/Riftmere/Tidemere at 30–36 and the Shardmere at 26:
  // smaller than the twin moon, well above the low-sky pans. Unlike every
  // static body in the sky, its warm beacon light sweeps slowly around the
  // body — the one active, moving light in the whole sky — with a warm halo
  // that flashes and sweeps around the equator with the arc. A derived state,
  // never a stored hold: it
  // answers the live sky, the same rule the Lantern Dwarf and the Umbral Moon
  // follow. Layer 1 and depth-writing like the rest, so it depth-sorts cleanly
  // against the pans.
  const { material: vigilMat, uniforms: vigilUniforms } = createSkyWorldMaterial(/* glsl */ `
      uniform float uTime;
      varying vec3 vN;
      varying vec3 vLocal;
      const vec3 cCold  = vec3(0.13, 0.14, 0.24);
      const vec3 cAsh   = vec3(0.36, 0.30, 0.42);
      const vec3 cBeacon = vec3(0.98, 0.71, 0.42);
      const vec3 cNight = vec3(0.05, 0.04, 0.11);
      // A single ash band wobbling slowly — the maria, not a painted stripe.
      float band(float y, float center, float width, float wobble) {
        return 1.0 - smoothstep(0.0, width, abs(y - center) + wobble * sin(uTime * 0.08 + y * 5.0));
      }
      void main() {
        float ndl = dot(normalize(vN), normalize(vec3(0.55, 0.42, 0.72)));
        float lit = step(0.05, ndl) * 0.6 + step(0.45, ndl) * 0.4;
        float y = vLocal.y;
        vec3 col = cCold;
        col = mix(col, cAsh, band(y, -0.28, 0.32, 0.06));
        // The beacon: a broad warm arc that sweeps the body slowly — the one
        // active, moving light in the whole sky. The arc fades in and out of
        // the silhouette as it passes the lit side, so it never reads as a
        // painted stripe, and it fades toward the poles so the sweep reads
        // as a meridian light around the equator rather than a pole strobe.
        float equator = 1.0 - smoothstep(0.2, 1.0, abs(vLocal.y));
        float arc = sin(atan(vLocal.x, vLocal.z) - uTime * 0.42);
        float sweep = pow(max(arc, 0.0), 4.0) * equator;
        col = mix(col, cBeacon, sweep * (0.88 + 0.26 * sin(uTime * 0.9)));
        // A soft edge rim for the lit crescent, the same language as the Umbral Moon.
        float rim = 1.0 - smoothstep(0.0, 0.16, abs(ndl));
        col = mix(col, cBeacon * 0.70, rim * 0.38);
        col = mix(cNight, col * 1.06, lit);
        gl_FragColor = vec4(col, mix(0.30, 0.84, lit + sweep * 0.35));
      }`);
  const vigilMesh = new THREE.Mesh(new THREE.SphereGeometry(22, 30, 22), vigilMat);
  // A warm halo that pulses with the sweep and rides the equator in step with
  // the beacon arc — the flash reads where the light actually is, sweeping
  // around the body as the arc does, never a glow floating above the poles the
  // arc fades at. Additive and camera-facing, like the Ember Comet's head,
  // never a stored hold. The first frame sits on the equator at the sweep's
  // peak, so no crown flash shows before the first update.
  const vigilHaloMat = new THREE.SpriteMaterial({
    map: moteTexture(), color: 0xffc37a, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
  });
  const vigilHalo = new THREE.Sprite(vigilHaloMat);
  vigilHalo.scale.setScalar(30);
  vigilHalo.position.set(0, 0, 22.6);
  vigilHalo.layers.set(1);
  vigilHalo.renderOrder = -1;
  const vigilGroup = createSkyWorld({ mesh: vigilMesh, uniforms: vigilUniforms, extras: [vigilHalo], position: [546, 525, 289], scale: 0.41, bob: [0.077, 3.6], spin: 0.012 });
  const vigilRadius = 22;

  // The Stormmere: a turbulent storm world hanging high in the western sky
  // above the outpost — the one body in the sky with weather, distinct in
  // hue and silhouette from every smooth pan (the Frostmere, Saltmere,
  // Dunemere, Riftmere, Tidemere and Shardmere are still waters), from the
  // Vigil (a dark body with a sweeping light) and from the Giant. A wide
  // sphere carrying a turbulent shader: fbm-warped bands riding a slate-
  // violet body with a compact dark storm-eye spot, its spiral arms turning
  // slowly on the shader clock. A slow drift and a very slow self-rotation.
  // Never a stored hold, never interactive, in the same camera-following
  // sky rig as every other body.
  const { material: stormMat, uniforms: stormUniforms } = createSkyWorldMaterial(/* glsl */ `
      uniform float uTime;
      varying vec3 vN;
      varying vec3 vLocal;
      const vec3 cStorm = vec3(0.22, 0.18, 0.33);
      const vec3 cBand  = vec3(0.78, 0.70, 0.86);
      const vec3 cEye   = vec3(0.05, 0.04, 0.09);
      const vec3 cWarm  = vec3(0.92, 0.58, 0.34);
      const vec3 cNight = vec3(0.04, 0.03, 0.10);
      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
                   mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
      }
      float fbm(vec2 p) {
        float sum = 0.0;
        float amp = 0.5;
        for (int i = 0; i < 4; i++) {
          sum += amp * vnoise(p);
          p = p * 2.03 + vec2(17.3, 9.1);
          amp *= 0.5;
        }
        return sum;
      }
      void main() {
        float ndl = dot(normalize(vN), normalize(vec3(0.55, 0.42, 0.72)));
        float lit = step(0.05, ndl) * 0.6 + step(0.45, ndl) * 0.4;
        float y = vLocal.y;
        float ang = atan(vLocal.x, vLocal.z);
        // Turbulent warp: the bands bend and breathe over time so the
        // surface reads as weather, never a painted stripe.
        float warp = (fbm(vLocal.xz * 1.6 + vec2(uTime * 0.05, uTime * 0.037)) - 0.5) * 0.50;
        // Wide alternating bands riding the warped latitude.
        float bands = sin(y * 6.5 + warp * 2.6 + uTime * 0.05);
        float band = smoothstep(0.0, 0.55, bands);
        vec3 col = mix(cStorm, cBand, band * 0.92);
        // The storm eye: a compact dark spot sitting just off the equator,
        // its spiral arms turning slowly on the shader clock. The arms are
        // kept soft so the spot reads as weather, not a strobe.
        float spot = 1.0 - smoothstep(0.0, 0.62, abs(y - 0.28 + warp * 0.30));
        float arms = 0.5 + 0.5 * sin(ang * 4.0 - uTime * 0.30 + y * 2.4 + warp * 2.0);
        float eye = spot * smoothstep(0.30, 0.80, arms);
        float core = spot * smoothstep(0.72, 0.92, arms);
        col = mix(col, cEye, clamp(eye * 0.90, 0.0, 0.92));
        col = mix(col, cNight, clamp(core * 0.90, 0.0, 0.85));
        // A thin warm rim for the lit crescent, the same language as the other
        // bodies so the storm reads as lit from the same sun.
        float rim = 1.0 - smoothstep(0.0, 0.15, abs(ndl));
        col = mix(col, cWarm * 0.85, rim * 0.46);
        col = mix(cNight, col * 1.06, lit);
        gl_FragColor = vec4(col, mix(0.32, 0.86, lit));
      }`);
  const stormMesh = new THREE.Mesh(new THREE.SphereGeometry(46, 42, 30), stormMat);
  const stormGroup = createSkyWorld({ mesh: stormMesh, uniforms: stormUniforms, position: [-685, 546, 202], scale: 0.38, bob: [0.074, 3.6], spin: 0.01 });
  const stormRadius = 46;

  // The Phasemere: a phased moon-like body hanging in the southeastern
  // sky between the Tidemere and the Riftmere — the one body in the sky with
  // a hard-edged crescent terminator instead of a soft gradient-lit face. A
  // cool silver-blue sphere carrying a graphite-banded day side, a near-black
  // night side and a thin amber rim hugging the terminator, the phase line
  // itself sliding slowly around the body on the shader clock. Slow drift,
  // slow self-rotation, never a stored hold, never interactive — in the same
  // camera-following sky rig as every other body.
  const { material: phaseMat, uniforms: phaseUniforms } = createSkyWorldMaterial(/* glsl */ `
      uniform float uTime;
      varying vec3 vN;
      varying vec3 vLocal;
      const vec3 cSilver = vec3(0.70, 0.78, 0.85);
      const vec3 cGraphite = vec3(0.34, 0.38, 0.47);
      const vec3 cNight = vec3(0.05, 0.04, 0.12);
      const vec3 cRim = vec3(0.95, 0.72, 0.42);
      float band(float y, float center, float width, float wobble) {
        return 1.0 - smoothstep(0.0, width, abs(y - center) + wobble * sin(uTime * 0.11 + y * 6.0));
      }
      void main() {
        float ndl = dot(normalize(vN), normalize(vec3(0.55, 0.42, 0.72)));
        // The terminator creeps: the phase line slides slowly around the body.
        float ph = ndl + 0.24 * sin(uTime * 0.041);
        // A hard-edged day/night split — the whole point of the body.
        float day = smoothstep(-0.02, 0.035, ph);
        float y = vLocal.y;
        vec3 col = cGraphite;
        col = mix(col, cSilver, band(y, 0.38, 0.22, 0.07));
        col = mix(col, cSilver, band(y, -0.30, 0.18, 0.05) * 0.75);
        // A thin amber rim hugging the terminator, the same language the
        // Stormmere and the Vigil use for their lit edges.
        float rim = 1.0 - smoothstep(0.0, 0.12, abs(ph));
        col = mix(col, cRim, rim * 0.85);
        col = mix(cNight, col * 1.06, day);
        gl_FragColor = vec4(col, mix(0.32, 0.86, day));
      }`);
  const phaseMesh = new THREE.Mesh(new THREE.SphereGeometry(26, 30, 22), phaseMat);
  const phaseGroup = createSkyWorld({ mesh: phaseMesh, uniforms: phaseUniforms, position: [607, 320, 684], scale: 0.36, bob: [0.076, 3.4], spin: 0.011 });
  const phaseRadius = 26;

  // The Halomere: a ring-shaped world of hard light hanging high in the
  // center sky, between the Vigil and the Stormmere — the one body in the sky
  // that is a proper ring instead of a pan or a sphere: a complete torus
  // carrying broad gold and teal bands that sweep slowly around the frame,
  // with a single bright bead of light riding the ring on its own clock.
  // Nothing like the Indigo Giant's flat ring (a disc of light, not a body),
  // the Ringmere's pearl-with-a-band, or any of the wide pans: a clean torus
  // that reads as a ringed world of its own. A slow bob and a very slow self-
  // rotation, never a stored hold, never interactive — the same camera-
  // following sky rig as every other body.
  const haloUniforms = { uTime: { value: 0 } };
  const haloMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    fog: false,
    uniforms: haloUniforms,
    vertexShader: /* glsl */ `
      varying vec3 vN;
      varying vec3 vPos;
      void main() {
        vN = normalize(normalMatrix * normal);
        vPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vN;
      varying vec3 vPos;
      const vec3 cInk = vec3(0.15, 0.13, 0.30);
      const vec3 cGold = vec3(0.99, 0.78, 0.44);
      const vec3 cTeal = vec3(0.30, 0.80, 0.82);
      const vec3 cNight = vec3(0.06, 0.04, 0.11);
      void main() {
        float ndl = dot(normalize(vN), normalize(vec3(0.55, 0.42, 0.72)));
        float lit = step(0.05, ndl) * 0.6 + step(0.45, ndl) * 0.4;
        // Three broad bands sweep slowly around the ring — the frame breathes.
        float angle = atan(vPos.y, vPos.x);
        float band = 0.5 + 0.5 * sin(angle * 3.0 - uTime * 0.22);
        // A single bright bead of light riding the ring on its own clock.
        float bead = pow(0.5 + 0.5 * cos(angle - uTime * 0.12), 8.0);
        // The tube shade: the top and bottom of the frame read as facets, so
        // the ring is an instrument, not a flat disc.
        float tube = 1.0 - smoothstep(0.0, 8.0, abs(vPos.z));
        vec3 col = mix(cInk, mix(cTeal, cGold, band), lit * (0.55 + 0.45 * tube));
        col = mix(col, cGold, bead * 0.9);
        col = mix(cNight, col * 1.05, lit);
        gl_FragColor = vec4(col, mix(0.30, 0.85, lit));
      }`,
  });
  const haloMesh = new THREE.Mesh(new THREE.TorusGeometry(30, 8, 14, 64), haloMat);
  const haloGroup = createSkyWorld({ mesh: haloMesh, uniforms: haloUniforms, position: [26, 554, -585], scale: 0.3, bob: [0.075, 3.3], spin: 0.006 });
  const haloRadius = 38;

  // The Armillary: a small body of hard light hanging high in the
  // south beyond the Vigil — not a pan, a sphere or a torus, but an
  // instrument of three perpendicular rings circling one amber heart, the one
  // body in the sky that is a set of orbits rather than a single shape. An
  // echo of the frontier's own Orrery (three worlds sweeping around a small
  // sun) carried into the sky itself. A compact build: a breathing amber core
  // carrying a faint additive halo and three toon rings — teal, lilac and
  // gold — each in its own plane and each sweeping on its own clock, never a
  // stored hold, never interactive, in the same camera-following sky rig as
  // every other body.
  const { material: armillaryMat, uniforms: armillaryUniforms } = createSkyWorldMaterial(/* glsl */ `
      uniform float uTime;
      varying vec3 vN;
      varying vec3 vLocal;
      const vec3 cAmber = vec3(1.00, 0.76, 0.40);
      const vec3 cNight = vec3(0.05, 0.04, 0.11);
      void main() {
        float ndl = dot(normalize(vN), normalize(vec3(0.55, 0.42, 0.72)));
        float lit = smoothstep(-0.05, 0.35, ndl);
        // A slow breathing heart — the core swells and settles on the clock.
        float heart = 0.78 + 0.22 * sin(uTime * 0.9 + vLocal.y * 2.0);
        vec3 col = mix(cNight, cAmber * heart, lit);
        gl_FragColor = vec4(col, mix(0.34, 0.94, lit));
      }`);
  const armillaryMesh = new THREE.Mesh(new THREE.SphereGeometry(9.6, 26, 18), armillaryMat);
  // Three perpendicular rings: each torus is pre-rotated into its own plane at
  // build time so the frame reads as an orbit set rather than three copies of
  // the same hoop, and the per-frame rotation in update() sweeps each plane
  // on its own clock. Ring A lies in the XY plane (axis Z); Ring B is tilted
  // 60 deg about Y; Ring C is tipped flat into the XZ plane.
  const armillaryRings = [];
  const armillaryRingDefs = [
    { radius: 18.6, tube: 1.40, color: 0x9ff0f0, preRotate: null, axis: 'x', speed: 0.17 },
    { radius: 24.6, tube: 1.22, color: 0xd6b3ff, preRotate: [0, Math.PI / 3, 0], axis: 'y', speed: -0.23 },
    { radius: 30.0, tube: 1.05, color: 0xffe0a3, preRotate: [Math.PI / 2, 0, 0], axis: 'z', speed: 0.13 },
  ];
  for (const def of armillaryRingDefs) {
    const rGeo = new THREE.TorusGeometry(def.radius, def.tube, 10, 72);
    if (def.preRotate) {
      rGeo.rotateX(def.preRotate[0]);
      rGeo.rotateY(def.preRotate[1]);
      rGeo.rotateZ(def.preRotate[2]);
    }
    const rMat = new THREE.MeshBasicMaterial({ color: def.color, transparent: true, opacity: 0.95, depthWrite: false, fog: false });
    const rMesh = new THREE.Mesh(rGeo, rMat);
    rMesh.layers.set(1);
    rMesh.renderOrder = -1;
    armillaryRings.push(rMesh);
  }
  // A faint amber halo riding the heart — camera-facing and additive like the
  // Vigil's halo, never a stored hold, so the body reads as one instrument
  // rather than its rings alone — plus a tight bright core-glow at the heart
  // that anchors the eye at distance.
  const armillaryHaloMat = new THREE.SpriteMaterial({
    map: moteTexture(), color: 0xffd9a0, transparent: true, opacity: 0.16,
    blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
  });
  const armillaryHalo = new THREE.Sprite(armillaryHaloMat);
  armillaryHalo.scale.set(54, 54, 1);
  armillaryHalo.layers.set(1);
  armillaryHalo.renderOrder = -1;
  const armillaryCoreGlowMat = new THREE.SpriteMaterial({
    map: moteTexture(), color: 0xffe6b8, transparent: true, opacity: 0.55,
    blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
  });
  const armillaryCoreGlow = new THREE.Sprite(armillaryCoreGlowMat);
  armillaryCoreGlow.scale.set(14, 14, 1);
  armillaryCoreGlow.layers.set(1);
  armillaryCoreGlow.renderOrder = -1;
  const armillaryGroup = createSkyWorld({ mesh: armillaryMesh, uniforms: armillaryUniforms, extras: [...armillaryRings, armillaryHalo, armillaryCoreGlow], position: [-183, 391, 650], scale: 0.55, bob: [0.072, 3.2], spin: 0 });
  const armillaryRadius = 35;

  // The Aurora: a living curtain of pale teal light draped across the high
  // sky, high above the pans and the mesas — the one sky feature that is not a
  // body. A wide plane carrying a slow-drifting fbm shader: a rolling ceiling
  // of teal threads that hangs down over the sky like a curtain, breathing and
  // sliding sideways on a slow clock, never a stored hold, never interactive.
  // Derived from the sun — brightest deep in the dusk, the way the Ember Comet
  // and the Vigil read the same rule — so the whole high sky answers the low
  // sun like the pans do, but as a curtain rather than a pan. Layer 1 and a
  // normal-alpha veil like the comet's tail and the cloud wisps, depth-writing
  // off so the bloom pass reads cleanly. The plane is camera-facing through
  // the skyRig (which follows the player), so it reads as a curtain over the
  // horizon, never as a flat slab.
  const auroraUniforms = { uTime: { value: 0 }, uOpacity: { value: 0 } };
  const auroraMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    uniforms: auroraUniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      varying vec2 vUv;
      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
                   mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
      }
      float fbm(vec2 p) {
        float sum = 0.0;
        float amp = 0.5;
        for (int i = 0; i < 4; i++) {
          sum += amp * vnoise(p);
          p = p * 2.03 + vec2(17.3, 9.1);
          amp *= 0.5;
        }
        return sum;
      }
      void main() {
        vec2 uv = vUv;
        float t = uTime * 0.12;
        // A rolling ceiling: a slow-breathing shelf whose height undulates
        // across the sky, so the curtain never reads as a painted stripe.
        float ceiling = 0.62 + 0.24 * fbm(vec2(uv.x * 2.4 + t * 0.55, 0.0))
                             + 0.07 * fbm(vec2(uv.x * 6.5 - t * 0.34, 11.0));
        // Curtain veil: dense just below the ceiling, thinning downward.
        float drop = 0.58;
        float fade = smoothstep(ceiling - drop, ceiling, uv.y);
        // Vertical threads: a tighter weave of light hanging down from the lip.
        float col = fbm(vec2(uv.x * 22.0 + t * 0.95, uv.y * 1.9 - t * 0.24));
        float threads = smoothstep(0.34, 0.64, col);
        // Fine ripple along each thread so the curtain shimmers, not holds.
        float ripple = 0.86 + 0.14 * sin(uv.x * 130.0 + t * 4.0 + col * 6.0);
        float alpha = fade * threads * ripple * uOpacity * 1.15;
        // Fade the far edges of the curtain horizontally, so it reads as a
        // veil, not a hard-edged banner.
        alpha *= smoothstep(0.0, 0.10, uv.x) * (1.0 - smoothstep(0.90, 1.0, uv.x));
        // Above the lip it dissolves, well before the top edge of the plane.
        alpha *= 1.0 - smoothstep(min(ceiling, 0.8), 0.98, uv.y);
        // A bright shelf just beneath the ceiling — the curtain's lip.
        alpha *= 0.55 + 0.45 * smoothstep(ceiling - 0.22, ceiling, uv.y);
        vec3 mint = vec3(0.56, 0.98, 0.74);
        vec3 violet = vec3(0.50, 0.38, 0.84);
        vec3 col2 = mix(violet, mint, smoothstep(0.22, 0.78, col));
        gl_FragColor = vec4(col2, alpha);
      }`,
  });
  const auroraMesh = new THREE.Mesh(new THREE.PlaneGeometry(1750, 330), auroraMat);
  // Camera-facing through the sky rig: look at the player's origin so the
  // curtain hangs across the sky rather than tilting away.
  auroraMesh.position.set(-195, 522, -620);
  auroraMesh.lookAt(0, 0, 0);
  auroraMesh.layers.set(1);
  auroraMesh.renderOrder = -1;
  const auroraGroup = new THREE.Group();
  auroraGroup.add(auroraMesh);
  skyRig.add(auroraGroup);
  const auroraBaseY = auroraMesh.position.y;

  // The Ember Comet: a slow-burning ember world crossing the high sky over an
  // irregular sweep — an ember-lit head, a soft core and a long shedding tail,
  // nothing like the 1.1-second shooting star. A derived state, never a stored
  // hold: it is the sky's own weather, the same rule the Lantern Dwarf and the
  // wind drift follow. Darker at full day, brightest in the dusk. Never
  // interactive, never a catch.
  const cometUniforms = { uTime: { value: 0 }, uOpacity: { value: 0 } };
  const cometHead = new THREE.Sprite(new THREE.SpriteMaterial({
    map: moteTexture(), color: 0xffd9a0, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
  }));
  cometHead.scale.setScalar(30);
  const cometCore = new THREE.Mesh(
    new THREE.IcosahedronGeometry(3.2, 1),
    new THREE.MeshBasicMaterial({ color: 0xffe0b0, transparent: true, opacity: 0, fog: false }),
  );
  const cometTailMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    uniforms: cometUniforms,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float uTime;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        // PlaneGeometry runs uv.x 0 at the far tail tip and 1 at the head end.
        float fade = pow(vUv.x, 1.55);
        // Shimmer along the tail so the shedding cinders read as a stream, not a ribbon.
        fade *= 0.82 + 0.18 * sin(vUv.x * 26.0 - uTime * 5.2);
        vec3 col = mix(vec3(0.55, 0.22, 0.62), vec3(1.0, 0.72, 0.38), fade);
        gl_FragColor = vec4(col, fade * uOpacity);
      }`,
  });
  const cometTail = new THREE.Mesh(new THREE.PlaneGeometry(190, 6), cometTailMat);
  // The tail extends backward (local -X) from the head; the plane's long side
  // is X, so the mesh is slid half its length off the group origin.
  cometTail.position.x = -95;
  const cometGroup = new THREE.Group();
  cometGroup.add(cometCore, cometTail, cometHead);
  cometGroup.layers.set(1);
  cometGroup.traverse((o) => { o.layers.set(1); o.frustumCulled = false; o.renderOrder = -1; });
  cometGroup.visible = false;
  skyRig.add(cometGroup);
  const cometState = {
    active: false, timer: 16 + Math.random() * 30,
    age: 0, dur: 36, fade: 0,
    start: new THREE.Vector3(), end: new THREE.Vector3(),
  };
  const fireComet = () => {
    cometState.active = true;
    cometState.age = 0;
    cometState.dur = 32 + Math.random() * 10;
    const az = Math.random() * Math.PI * 2;
    const el = 0.30 + Math.random() * 0.14;
    const rad = 700;
    const sx = Math.cos(az) * Math.cos(el) * rad;
    const sy = Math.sin(el) * rad;
    const sz = Math.sin(az) * Math.cos(el) * rad;
    // A slow sideways crossing with a gentle sink — the ember dips toward the
    // horizon as it laps the sky and never pops into view.
    const travel = 950 + Math.random() * 260;
    const perpX = -Math.sin(az), perpZ = Math.cos(az);
    cometState.start.set(sx, sy, sz);
    cometState.end.set(sx + perpX * travel, sy - 46 - Math.random() * 26, sz + perpZ * travel);
    cometState.fade = 0;
  };
  const resetComet = () => {
    cometState.active = false;
    cometState.timer = 16 + Math.random() * 30;
    cometState.fade = 0;
    cometGroup.visible = false;
    cometHead.material.opacity = 0;
    cometCore.material.opacity = 0;
    cometTailMat.uniforms.uOpacity.value = 0;
  };

  // Shooting star streak (periodically arcs across high sky / space!)
  const meteorGeo = new THREE.PlaneGeometry(42, 1.4);
  const meteorMat = new THREE.MeshBasicMaterial({ color: 0xe6fbff, transparent: true, opacity: 0, depthWrite: false, fog: false, side: THREE.DoubleSide });
  const meteor = new THREE.Mesh(meteorGeo, meteorMat);
  meteor.layers.set(1);
  meteor.visible = false;
  meteor.renderOrder = -1;
  skyRig.add(meteor);

  skyRig.add(surfaceVista);

  let meteorState = { timer: 4, active: false, age: 0, dur: 1.1, start: new THREE.Vector3(), dir: new THREE.Vector3() };

  // The single meteor-firing path, used both by the natural timer and by the
  // debug hook — so the cue fires identically in every case. It also records
  // the path the meteor is travelling, which is what a catch etches.
  let boundOnMeteor = null;
  const meteorPath = { start: new THREE.Vector3(), dir: new THREE.Vector3(), dur: 1.1, valid: false };
  const fireMeteor = (onMeteor) => {
    meteorState.active = true;
    meteorState.age = 0;
    meteorState.dur = 0.85 + Math.random() * 0.55;
    const az = Math.random() * Math.PI * 2;
    const el = 0.28 + Math.random() * 0.45;
    const rad = 760;
    meteorState.start.set(Math.cos(az) * Math.cos(el) * rad, Math.sin(el) * rad, Math.sin(az) * Math.cos(el) * rad);
    meteorState.dir.set(-Math.sin(az) * 260, -90 - Math.random() * 70, Math.cos(az) * 260);
    meteorPath.start.copy(meteorState.start);
    meteorPath.dir.copy(meteorState.dir);
    meteorPath.dur = meteorState.dur;
    meteorPath.valid = true;
    onMeteor?.();
  };

  // ── Starcatch etches: a caught comet leaves a constellation along its path —
  // five camera-facing soft-glow halos joined by a thin line, additive and
  // slowly fading, held for ~a minute. Capped so a runaway catch cannot fill the sky.
  const ETCH_MAX = 6;
  const ETCH_DUR = 60;
  const etches = [];
  let etchMoteTex = null;

  const disposeEtch = (e) => {
    skyRig.remove(e.group);
    e.lineGeo.dispose();
    e.glowMat.dispose();
    e.lineMat.dispose();
  };

  const clearEtches = () => {
    for (const e of etches) disposeEtch(e);
    etches.length = 0;
  };

  const etchFromMeteor = () => {
    if (!meteorPath.valid) return null;
    // The caught comet is over as a live streak: collapse it into the etch.
    meteorState.active = false;
    meteorState.timer = 6 + Math.random() * 11;
    meteorMat.opacity = 0;
    if (!etchMoteTex) etchMoteTex = moteTexture();
    const { start, dir, dur } = meteorPath;
    const group = new THREE.Group();
    const glowMat = new THREE.SpriteMaterial({ map: etchMoteTex, color: 0xe8f6ff, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    const lineMat = new THREE.LineBasicMaterial({ color: 0x9fdcff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    const pts = [];
    for (let i = 0; i <= 4; i++) {
      const u = i / 4;
      const p = new THREE.Vector3().copy(start).addScaledVector(dir, u * dur);
      pts.push(p);
      const halo = new THREE.Sprite(glowMat);
      halo.position.copy(p);
      halo.scale.setScalar(34);
      group.add(halo);
    }
    const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
    const line = new THREE.Line(lineGeo, lineMat);
    group.add(line);
    group.traverse((o) => { o.layers.set(1); o.frustumCulled = false; o.renderOrder = -1; });
    skyRig.add(group);
    etches.push({ group, glowMat, lineMat, lineGeo, age: 0, dur: ETCH_DUR });
    if (etches.length > ETCH_MAX) disposeEtch(etches.shift());
    return group;
  };

  return {
    // Fire the meteor right away (the same path the timer takes). opts.onMeteor
    // overrides the binding the live loop passed to update().
    triggerMeteor(opts = {}) {
      const cb = opts.onMeteor ?? boundOnMeteor;
      fireMeteor(cb);
    },
    // Whether a live shooting star is currently streaking across the sky.
    meteorActive() {
      return meteorState.active;
    },
    // World-space position of the live meteor's head — computed from the
    // stored path, so it is accurate even before the first frame tick places
    // the mesh (a vacuous aim is worse than none).
    meteorHead(out) {
      const u = meteorState.dur > 0 ? Math.min(1, meteorState.age / meteorState.dur) : 0;
      const local = out.copy(meteorState.start).addScaledVector(meteorState.dir, u);
      skyRig.updateWorldMatrix(true, false);
      return skyRig.localToWorld(local);
    },
    // Collapse the live meteor into a persistent etch and return it (or null).
    etchFromMeteor,
    // Count of live etches (for reset verification).
    etchCount() {
      return etches.length;
    },
    // Tear down every etch (fresh expedition).
    clearEtches,
    skyRig,
    // The Indigo Giant is a long-lived sky landmark: slow drift, gentle band shimmer.
    giant: { group: giantGroup, mesh: giantMesh, ring: giantRing, radius: giantRadius },
    // The Lantern Dwarf is a long-lived sky landmark: slow drift, slow shimmer.
    lantern: { group: lanternGroup, mesh: lanternMesh, radius: 30 },
    // The Frostmere is a long-lived sky landmark: slow drift, very slow
    // self-rotation and a thin frost sash wobbling through the ice.
    frostmere: { group: frostGroup, mesh: frostMesh, radius: 24 },
    // The Saltmere is a long-lived sky landmark: slow drift, very slow
    // self-rotation and a wide rim with a thin vein wobbling through the pale.
    saltmere: { group: saltGroup, mesh: saltMesh, radius: 30 },
    // The Dunemere is a long-lived sky landmark: a wide ochre pan hanging low
    // in the southern sky, slow drift, very slow self-rotation and a bright
    // playa seam wobbling through the bands.
    dunemere: { group: duneGroup, mesh: duneMesh, radius: 31 },
    // The Riftmere is a long-lived sky landmark: a wide, dark rift world
    // hanging low in the eastern sky, slow drift, slow self-rotation and a
    // thin ember fissure breathing slowly through the husk.
    riftmere: { group: riftGroup, mesh: riftMesh, radius: 36 },
    // The Tidemere is a long-lived sky landmark: a wide, calm teal tide world
    // hanging low in the far eastern sky, slow drift, very slow self-rotation and
    // a thin bright tideline seam breathing through the pan.
    tidemere: { group: tideGroup, mesh: tideMesh, radius: 33 },
    // The Shardmere is a long-lived sky landmark: a faceted crystal world
    // hanging in the northwestern sky, slow drift, very slow self-rotation and a
    // bright meridian seam breathing through the facets.
    shardmere: { group: shardGroup, mesh: shardMesh, radius: 26 },
    // The Umbral Moon is a slow-orbiting sky landmark: a small dark moonlet
    // orbiting the Indigo Giant on an inclined plane — the only
    // body in the sky that actually orbits.
    moonlet: { group: umbralGroup, mesh: umbralMesh, radius: umbralRadius },
    // The Ringmere is a slow-drifting sky landmark: a small, bright ringed
    // pearl world hanging low in the far western sky beyond the Lantern
    // Dwarf — the one body in the sky with a broad flat ring band.
    ringmere: { group: ringmereGroup, mesh: ringmereMesh, ring: ringmereRing, radius: ringmereRadius },
    // The Vigil is a slow-drifting sky landmark: a small dark beacon world
    // hanging high in the eastern sky with a warm light sweeping slowly around
    // the body — the one active, moving light in the sky.
    vigil: { group: vigilGroup, mesh: vigilMesh, halo: vigilHalo, haloMat: vigilHaloMat, radius: vigilRadius },
    // The Stormmere is a long-lived sky landmark: a turbulent storm world
    // hanging high in the western sky — fbm-warped bands and a compact
    // dark storm-eye spot with spiral arms, never stored, never interactive.
    stormmere: { group: stormGroup, mesh: stormMesh, uniforms: stormUniforms, radius: stormRadius },
    // The Phasemere is a long-lived sky landmark: a phased moon-like body
    // hanging in the southeastern sky — a hard day/night terminator
    // sliding slowly around the body, never stored, never interactive.
    phasemere: { group: phaseGroup, mesh: phaseMesh, uniforms: phaseUniforms, radius: phaseRadius },
    // The Halomere is a long-lived sky landmark: a ring-shaped world of hard
    // light hanging high in the center sky — a complete torus carrying slow-
    // sweeping gold and teal bands, never stored, never interactive.
    halo: { group: haloGroup, mesh: haloMesh, uniforms: haloUniforms, radius: haloRadius },
    // The Armillary is a compact sky landmark: three perpendicular rings
    // sweeping around a small amber heart — the one body in the sky that is
    // an orbit set rather than a single shape, never stored, never interactive.
    armillary: { group: armillaryGroup, mesh: armillaryMesh, uniforms: armillaryUniforms, rings: armillaryRings, halo: armillaryHalo, haloMat: armillaryHaloMat, radius: armillaryRadius },
    // The Aurora is a slow-drifting sky feature: a living veil of teal light
    // draped across the high sky above the pans — the one sky landmark that is
    // not a body, never interactive, never stored.
    aurora: { group: auroraGroup, mesh: auroraMesh, uniforms: auroraUniforms, radius: 0 },
    // The Ember Comet is a slow-burning sky event: an ember-lit head with a
    // shimmering tail crossing the high sky over an irregular sweep, never an
    // interaction.
    comet: { group: cometGroup, head: cometHead, tail: cometTail, core: cometCore, uniforms: cometUniforms, radius: 3 },
    horizonStages: [cloudsBake, varrelBake],
    // Dusk-shimmer metadata for the sky bodies: the audio layer fades each
    // body's hum in once the sun drops below duskStart, over duskSpan.
    skyHums: [
      { key: 'lantern', humKey: 'lantern', duskStart: 0.34, duskSpan: 0.24 },
      { key: 'frostmere', humKey: 'frost', duskStart: 0.4, duskSpan: 0.28 },
      { key: 'saltmere', humKey: 'salt', duskStart: 0.36, duskSpan: 0.26 },
      { key: 'dunemere', humKey: 'dune', duskStart: 0.38, duskSpan: 0.28 },
      { key: 'riftmere', humKey: 'rift', duskStart: 0.4, duskSpan: 0.3 },
      { key: 'tidemere', humKey: 'tide', duskStart: 0.42, duskSpan: 0.3 },
      { key: 'shardmere', humKey: 'shard', duskStart: 0.4, duskSpan: 0.28 },
      { key: 'moonlet', humKey: 'umbral', duskStart: 0.44, duskSpan: 0.3 },
      { key: 'ringmere', humKey: 'ringmere', duskStart: 0.4, duskSpan: 0.28 },
      { key: 'vigil', humKey: 'vigil', duskStart: 0.46, duskSpan: 0.34 },
      { key: 'halo', humKey: 'halo', duskStart: 0.4, duskSpan: 0.28 },
      { key: 'aurora', humKey: 'aurora', duskStart: 0.5, duskSpan: 0.32 },
      { key: 'stormmere', humKey: 'stormmere', duskStart: 0.42, duskSpan: 0.3 },
      { key: 'phasemere', humKey: 'phase', duskStart: 0.4, duskSpan: 0.28 },
      { key: 'armillary', humKey: 'armillary', duskStart: 0.42, duskSpan: 0.3 },
    ],
    cometState() {
      return {
        active: cometState.active,
        fade: cometState.fade,
        progress: cometState.dur > 0 ? Math.min(1, cometState.age / cometState.dur) : 0,
      };
    },
    triggerComet() {
      fireComet();
    },
    resetComet,
    update(dt, t, spaceMix, sunHeight, opts = {}) {
      if (opts.onMeteor) boundOnMeteor = opts.onMeteor;
      for (const d of drifters) {
        d.uniforms.uTime.value = t;
        if (d.bobAmp) d.group.position.y = d.baseY + Math.sin(t * d.bobRate) * d.bobAmp;
        if (d.spinRate) d.mesh.rotation.y = t * d.spinRate;
      }
      giantUniforms.uAir.value = 1 - spaceMix;
      giantUniforms.uSun.value = sunHeight;
      // The moon crosses the ring plane twice per orbit.
      const umbralAngle = t * 0.042 + 2.3;
      umbralGroup.position.set(
        Math.cos(umbralAngle) * 523,
        Math.sin(umbralAngle) * 490,
        Math.sin(umbralAngle) * 183,
      );
      // The Ringmere: slow drift and a very slow self-rotation like the rest
      // of the sky landmarks, the ring's shimmer riding the same clock.
      ringmereRingUniforms.uTime.value = t;
      ringmereRing.rotation.z = t * 0.011;
      // The Vigil: slow drift and a very slow self-rotation like the rest of
      // the sky landmarks — the sweeping beacon arc is carried by the shader,
      // not by the mesh rotation.
      // The halo breathes with the sweep and reads brighter in the dusk, the
      // same rule the Ember Comet follows — and it rides the equator in step
      // with the arc, so the flash reads where the beacon light actually is.
      // The arc peaks at sin(atan(x, z) − uTime·0.42) with the mesh rotated
      // by rotation.y = t·0.012, so the world-space peak direction is the
      // sweep angle plus the self-rotation.
      const vigilPulse = 0.5 + 0.5 * Math.sin(t * 0.42);
      const vigilDusk = clamp((0.55 - sunHeight) / 0.4, 0, 1);
      vigilHaloMat.opacity = (0.24 + 0.38 * vigilPulse) * lerp(0.38, 1.0, vigilDusk);
      const vigilHaloAngle = t * 0.42 + Math.PI / 2 + t * 0.012;
      vigilHalo.position.set(Math.sin(vigilHaloAngle) * 22.6, 0, Math.cos(vigilHaloAngle) * 22.6);
      // The Armillary: three rings sweeping on their own clocks — the orrery
      // of the sky, never a stored hold. The halo is derived from the sun,
      // the same dusk rule the Vigil follows.
      armillaryRings[0].rotation.x = t * 0.17;
      armillaryRings[1].rotation.y = -t * 0.23;
      armillaryRings[2].rotation.z = t * 0.13;
      const armillaryDusk = clamp((0.5 - sunHeight) / 0.4, 0, 1);
      armillaryHaloMat.opacity = (0.15 + 0.08 * Math.sin(t * 0.9)) * lerp(0.55, 1.0, armillaryDusk) + 0.09 * armillaryDusk;
      armillaryCoreGlowMat.opacity = (0.42 + 0.16 * Math.sin(t * 1.7 + 1.2)) * lerp(0.72, 1.0, armillaryDusk);
      // The Stormmere: slow drift and a very slow self-rotation — the
      // storm reads as a body with weather, never a painted pan. Derived
      // from the live clock, never a stored hold.

      // The Aurora: slow clock and a dusk-derived veil — the curtain breathes
      // and drifts across the high sky, never a stored hold, brightest deep in
      // the dusk like the Ember Comet and the Vigil. A slow vertical drift
      // keeps the curtain rising and settling so it never reads as a painted
      // band; the whole sky reads it, not just the west horizon.
      auroraUniforms.uTime.value = t;
      auroraMesh.position.y = auroraBaseY + Math.sin(t * 0.065) * 9.0;
      auroraUniforms.uOpacity.value = clamp((0.50 - sunHeight) / 0.32, 0, 1) * 0.85;
      auroraMesh.visible = auroraUniforms.uOpacity.value > 0.001;
      clouds.rotation.y = t * 0.004;
      clouds.material.opacity = (1 - spaceMix) * lerp(0.20, 0.65, clamp(sunHeight * 3, 0, 1));
      ringMat.uniforms.uOpacity.value = clamp(lerp(0.22, 0.09, sunHeight) * (1 - spaceMix), 0, 0.22);
      moonMat.uniforms.uAlpha.value = lerp(0.95, 0.72, sunHeight) * (1 - spaceMix);
      surfaceVista.visible = spaceMix < 0.98;

      // Fade etched constellations, then retire them
      for (let i = etches.length - 1; i >= 0; i--) {
        const e = etches[i];
        e.age += dt;
        const u = e.age / e.dur;
        if (u >= 1) { disposeEtch(e); etches.splice(i, 1); continue; }
        const opacity = 1 - u;
        e.glowMat.opacity = 0.95 * opacity;
        e.lineMat.opacity = 0.55 * opacity;
      }

      // The Ember Comet: a slow arc across the high sky — an ember world,
      // not a shooting star. Fades in and out over the arc and reads brighter
      // as the dusk deepens; never pops into view.
      const duskFactor = clamp((0.62 - sunHeight) / 0.34, 0, 1);
      const dayDim = 0.6 + 0.4 * duskFactor;
      if (!cometState.active) {
        cometState.timer -= dt;
        if (cometState.timer <= 0) fireComet();
      } else {
        cometState.age += dt;
        const u = Math.min(1, cometState.age / cometState.dur);
        if (u >= 1) {
          resetComet();
        } else {
          const fade = clamp(Math.sin(u * Math.PI), 0, 1);
          cometState.fade = fade;
          cometUniforms.uTime.value = t;
          cometUniforms.uOpacity.value = fade * 0.5 * dayDim * (1 - spaceMix * 0.35);
          cometCore.material.opacity = fade * 0.95 * dayDim * (1 - spaceMix * 0.3);
          cometCore.scale.setScalar(1 + fade * 0.25);
          cometCore.rotation.y = t * 0.6;
          cometHead.material.opacity = fade * 0.85 * dayDim * (1 - spaceMix * 0.3);
          cometHead.scale.setScalar(26 + fade * 18);
          cometGroup.position.lerpVectors(cometState.start, cometState.end, u);
          _cometVel.subVectors(cometState.end, cometState.start).normalize();
          cometGroup.quaternion.setFromUnitVectors(AX_X, _cometVel);
        }
      }
      cometGroup.visible = cometState.active;

      // Occasional shooting star (especially magical in twilight or orbit)
      if (!meteorState.active) {
        meteorState.timer -= dt;
        if (meteorState.timer <= 0) fireMeteor(opts.onMeteor);
      } else {
        meteorState.age += dt;
        const u = meteorState.age / meteorState.dur;
        if (u >= 1) {
          meteorState.active = false;
          meteorMat.opacity = 0;
          meteorState.timer = 6 + Math.random() * 11;
        } else {
          meteor.position.copy(meteorState.start).addScaledVector(meteorState.dir, u);
          meteor.lookAt(0, 0, 0);
          const visBoost = Math.max(spaceMix, 1 - sunHeight * 0.85);
          meteorMat.opacity = Math.sin(u * Math.PI) * clamp(0.35 + visBoost * 0.65, 0.25, 1.0);
        }
      }
      meteor.visible = meteorState.active;
    },
  };
}

// 6 luminous holographic Orbital Telemetry Gates rising through the asteroid belt toward the Shearwater!
export function buildOrbitalGates(scene) {
  const group = new THREE.Group();
  group.visible = false;
  const gates = [];
  const coords = [
    [10, 560, -110],
    [120, 740, -210],
    [210, 960, -280],
    [130, 1280, -170],
    [40, 1780, -60],
    [0, 2420, 20],
  ];

  const ringGeo = new THREE.TorusGeometry(22, 0.85, 8, 32);
  const innerGeo = new THREE.TorusGeometry(19.5, 0.35, 6, 32);
  for (let i = 0; i < coords.length; i++) {
    const [x, y, z] = coords[i];
    const g = new THREE.Group();
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x7fe3ff, transparent: true, opacity: 0.72, fog: false });
    const innerMat = new THREE.MeshBasicMaterial({ color: 0xffa6e6, transparent: true, opacity: 0.55, fog: false });
    const outer = new THREE.Mesh(ringGeo, ringMat);
    const inner = new THREE.Mesh(innerGeo, innerMat);
    outer.layers.set(1);
    inner.layers.set(1);
    g.add(outer, inner);
    g.position.set(x, y, z);
    // Tilt slightly along ascent path
    g.rotation.set(Math.PI * 0.38, i * 0.45, 0);
    group.add(g);
    gates.push({
      index: i,
      group: g,
      pos: g.position,
      outerMat: ringMat,
      innerMat,
      passed: false,
      flash: 0,
      cooldown: 0,
    });
  }
  scene.add(group);
  return { group, gates };
}

// Complete Living World manager: drones, mining extractor, dust puffs, crystal motes,
// brewing props, orbital gates, and kinetic animations.
const _goal = new THREE.Vector3(), _to = new THREE.Vector3(), _face = new THREE.Vector3();
export class LivingWorld {
  constructor(scene, { mats, outside, pod, starship, skyRig, rng: r, reducedMotion = false }) {
    this.scene = scene;
    this.mats = mats;
    this.outside = outside;
    this.starship = starship;

    // 1. Cosmic sky (ring, moon, Indigo Giant, clouds, meteors)
    this.cosmicSky = buildCosmicSky(skyRig, r, outside.sunDir);
    this.horizonStages = this.cosmicSky.horizonStages;

    // 2. Interactive 4-mode Pod Hologram
    this.podHolo = buildInteractiveHolo(pod.holo);

    // 3. Orbital Telemetry Gates leading up to the Shearwater
    this.orbitalGates = buildOrbitalGates(scene);

    // 4. Four Autonomous Drones
    this.surfaceGroup = new THREE.Group();
    scene.add(this.surfaceGroup);
    this.aboardGroup = new THREE.Group();
    if (starship?.interior) starship.interior.add(this.aboardGroup);

    const paint = mats.shipHullDark.clone();
    paint.color.set(0xffffff);
    paint.vertexColors = true;
    const droneMats = { paint, luminous: new THREE.MeshBasicMaterial({ vertexColors: true }), scanBeam: mats.scanBeam };

    // PIP-1: Observation Bay helper drone
    const pip = buildDroneMesh(droneMats, mats.crystalCyan, 1);
    pip.position.set(-2.5, 2.35, 1.5);
    this.surfaceGroup.add(pip);

    // TERN-2: Apron Scout Drone patrolling around landing pad & rover
    const tern = buildDroneMesh(droneMats, mats.amberLamp, 2);
    tern.position.set(-4, 0.8, -22);
    tern.userData.cone.visible = true;
    this.surfaceGroup.add(tern);

    // VESK-4: Camp Scout Drone orbiting the clear north apron behind the
    // Mining Camp 04 rig — the camp's own escort, kept clear of the tower,
    // dome, conveyor, crate and the grav-orb's home/hoop below it so it reads
    // as the site's working sentry, not a floating orphan.
    const vesk = buildDroneMesh(droneMats, mats.crystal, 4);
    const campX = outside.camp.x, campZ = outside.camp.z, campY = outside.camp.y;
    const veskHome = { x: campX - 4, y: campY, z: campZ + 6 };
    vesk.position.set(veskHome.x, veskHome.y + 2.2, veskHome.z);
    vesk.userData.cone.visible = true;
    this.surfaceGroup.add(vesk);
    this._vesk = veskHome;

    // GULL-3: Shearwater Main Spine / Concourse drone (ship-local coords)
    const gull = buildDroneMesh(droneMats, mats.greenLamp, 3);
    gull.position.set(4.5, 2.35, 0);
    this.aboardGroup.add(gull);

    const drone = (id, name, mesh, realm = 'surface') => ({
      id, name, mesh, realm, greetT: 0, chirpT: 0, heldTime: 0, worldPos: new THREE.Vector3(),
    });
    this.drones = [
      drone('pip', 'PIP-1', pip), drone('tern', 'TERN-2', tern),
      drone('vesk', 'VESK-4', vesk), drone('gull', 'GULL-3', gull, 'aboard'),
    ];
    this.droneTime = 0;
    this.errand = null; // where PIP-1 has been sent, see sendPip()
    this.reducedMotion = reducedMotion;
    this.contact = new THREE.Vector3();
    this.contactT = 0;
    this.pipAway = false; // off its patrol, or on the way back to it

    // 5. Animated Mining Camp Deep-Core Extractor
    this.miningActive = false;
    const camp = outside.camp;
    const drillGroup = new THREE.Group();
    drillGroup.position.set(camp.x, camp.y, camp.z);
    // Spinning auger shaft inside the tower
    const auger = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.12, 8.5, 8), mats.rust);
    auger.position.y = 6.0;
    const laser = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.45, 7.5, 12, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xffa6e6, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false }),
    );
    laser.position.y = 3.8;
    laser.layers.set(1);
    laser.visible = false;
    // Moving ore chunks gliding up the conveyor
    const oreBlocks = [];
    for (let i = 0; i < 4; i++) {
      const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.45, 0), i % 2 === 0 ? mats.crystal : mats.crystalCyan);
      m.layers.set(1);
      drillGroup.add(m);
      oreBlocks.push(m);
    }
    drillGroup.add(auger, laser);
    this.surfaceGroup.add(drillGroup);
    this.miningRig = { group: drillGroup, auger, laser, oreBlocks, phase: 0 };

    // 6. Floating Crystal Shimmer Motes over Serath crystal clusters
    const cList = outside.crystals || [];
    const sparkCount = cList.length * 4;
    const sparkPos = new Float32Array(sparkCount * 3);
    const sparkIdx = new Float32Array(sparkCount);
    for (let i = 0; i < cList.length; i++) {
      const c = cList[i];
      for (let k = 0; k < 4; k++) {
        const idx = i * 4 + k;
        sparkPos[idx * 3] = c.x + (r.next() - 0.5) * 2.6;
        sparkPos[idx * 3 + 1] = c.y + 1.0 + r.next() * 2.4;
        sparkPos[idx * 3 + 2] = c.z + (r.next() - 0.5) * 2.6;
        sparkIdx[idx] = idx;
      }
    }
    const sparkGeo = new THREE.BufferGeometry();
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
    sparkGeo.setAttribute('aIndex', new THREE.BufferAttribute(sparkIdx, 1));
    this._sparkUniforms = { uTime: { value: 0 } };
    const sparkMat = new THREE.PointsMaterial({ color: 0xffc6f4, size: 0.22, map: moteTexture(), transparent: true, opacity: 0.72, depthWrite: false, alphaTest: 0.02 });
    sparkMat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this._sparkUniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aIndex;\nuniform float uTime;')
        .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
          float rise = fract(uTime * 0.45 + aIndex * 0.37);
          transformed.x += sin(uTime * 1.2 + aIndex) * 0.22;
          transformed.y += rise * 2.2;
          transformed.z += cos(uTime * 1.1 + aIndex) * 0.22;`);
    };
    sparkMat.customProgramCacheKey = () => 'ambient-crystal-sparks';
    this.crystalSparks = new THREE.Points(sparkGeo, sparkMat);
    this.crystalSparks.userData.uniforms = this._sparkUniforms;
    this.crystalSparks.layers.set(1);
    this.crystalSparks.frustumCulled = false;
    this.surfaceGroup.add(this.crystalSparks);

    // 7. Rover Wheel Dust Puff Pool (lightweight pooled spheres)
    this.dustPuffs = [];
    const puffGeo = new THREE.IcosahedronGeometry(0.42, 0);
    for (let i = 0; i < 18; i++) {
      const m = new THREE.Mesh(
        puffGeo,
        new THREE.MeshBasicMaterial({ color: 0xe6d6f2, transparent: true, opacity: 0, depthWrite: false }),
      );
      m.layers.set(1);
      m.visible = false;
      this.surfaceGroup.add(m);
      this.dustPuffs.push({ mesh: m, age: 99, dur: 0.75, vel: new THREE.Vector3() });
    }
    this._dustIdx = 0;
    this._dustTimer = 0;

    // 8. Serath Wind Drift — fine dust streams across the open frontier, the
    // visible half of the wind bed. Player-following box, so the motes sweep
    // past the rover/walkway without being pre-placed along the road. Hidden
    // aboard or in space, where the wind bed itself is silent.
    const dustCount = 190;
    const dustBox = { half: 46, minY: 0.3, maxY: 7.0 };
    const dustPos = new Float32Array(dustCount * 3);
    const dustSpeed = new Float32Array(dustCount);
    const dustPhase = new Float32Array(dustCount);
    for (let i = 0; i < dustCount; i++) {
      dustPos[i * 3] = (r.next() - 0.5) * 2 * dustBox.half;
      dustPos[i * 3 + 1] = dustBox.minY + r.next() * (dustBox.maxY - dustBox.minY);
      dustPos[i * 3 + 2] = (r.next() - 0.5) * 2 * dustBox.half;
      dustSpeed[i] = 2.2 + r.next() * 3.4;
      dustPhase[i] = r.next() * Math.PI * 2;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    dustGeo.setAttribute('aSpeed', new THREE.BufferAttribute(dustSpeed, 1));
    dustGeo.setAttribute('aPhase', new THREE.BufferAttribute(dustPhase, 1));
    this.dustDriftT = 0;
    this._dustUniforms = { uTime: { value: 0 }, uDriftT: { value: 0 } };
    const dustMat = new THREE.PointsMaterial({ color: 0xffe6c4, size: 0.17, map: moteTexture(), transparent: true, opacity: 0, depthWrite: false, alphaTest: 0.02, blending: THREE.AdditiveBlending });
    dustMat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this._dustUniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aSpeed;\nattribute float aPhase;\nuniform float uTime;\nuniform float uDriftT;')
        .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
          transformed.x = mod(position.x + 0.68 * aSpeed * uDriftT + 46.0, 92.0) - 46.0;
          transformed.y = position.y + sin(uTime * 0.9 + aPhase) * 0.45;
          transformed.z = mod(position.z - 0.73 * aSpeed * uDriftT + 46.0, 92.0) - 46.0;`);
    };
    dustMat.customProgramCacheKey = () => 'ambient-dust-front';
    this.dustFront = new THREE.Points(dustGeo, dustMat);
    this.dustFront.userData.uniforms = this._dustUniforms;
    this.dustFront.layers.set(1);
    this.dustFront.frustumCulled = false;
    this.dustFront.visible = false;
    this.surfaceGroup.add(this.dustFront);
    this.dustFrontOpacity = 0; // 0..1 ramp, driven in update()
    // The Serath Wind Drift swell: the Gale Horn summons one gust. A transient
    // multiplier, never a stored hold — the drift swells and settles on its own
    // clock, and a fresh expedition (via reset()) drops it.
    this.windSwellT = 0; // seconds of swell left, 0 = idle

    // 9. Wardroom Steaming Coffee Mug (appears when player brews Serath Roast!)
    this.coffeeMug = new THREE.Group();
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.048, 0.11, 10), mats.shipTeal);
    cup.position.y = 0.055;
    const steam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.02, 0.28, 8, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide }),
    );
    steam.position.y = 0.22;
    steam.layers.set(1);
    this.coffeeMug.add(cup, steam);
    this.coffeeMug.position.set(7.64, 0.94, -2.45);
    this.coffeeMug.visible = false;
    // Logical "brewed" state, kept apart from coffeeMug.visible, which zone
    // culling rewrites every frame.
    this.coffeeBrewed = false;
    this.aboardGroup.add(this.coffeeMug);
    this._coffeeSteam = steam;

    // 9. Survey Lab Assay Scanner Bar & Medbay Bioscan Holo-Curtain
    this.assayBeam = new THREE.Mesh(
      new THREE.BoxGeometry(1.15, 0.04, 0.55),
      new THREE.MeshBasicMaterial({ color: 0x8ef4ff, transparent: true, opacity: 0.55, depthWrite: false }),
    );
    this.assayBeam.position.set(17.0, 1.35, -3.65);
    this.assayBeam.layers.set(1);
    this.assayBeam.visible = false;
    this.aboardGroup.add(this.assayBeam);
    this.assayTimer = 0;

    this.bioscanBeam = new THREE.Mesh(
      new THREE.BoxGeometry(0.96, 0.65, 0.12),
      new THREE.MeshBasicMaterial({ color: 0x7fe3c8, transparent: true, opacity: 0.42, depthWrite: false }),
    );
    this.bioscanBeam.position.set(8.15, 0.95, 3.55);
    this.bioscanBeam.layers.set(1);
    this.bioscanBeam.visible = false;
    this.aboardGroup.add(this.bioscanBeam);
    this.bioscanTimer = 0;

    // 10. Hydroponics Botanical Mist Cloud (Lower Deck Hydroponics)
    const mistCount = 60;
    const mistPos = new Float32Array(mistCount * 3);
    const mistIdx = new Float32Array(mistCount);
    for (let i = 0; i < mistCount; i++) {
      mistPos[i * 3] = 13.8 + r.next() * 5.2;
      mistPos[i * 3 + 1] = -4.3 + r.next() * 2.6;
      mistPos[i * 3 + 2] = -3.6 + r.next() * 2.1;
      mistIdx[i] = i;
    }
    const mistGeo = new THREE.BufferGeometry();
    mistGeo.setAttribute('position', new THREE.BufferAttribute(mistPos, 3));
    mistGeo.setAttribute('aIndex', new THREE.BufferAttribute(mistIdx, 1));
    this._mistUniforms = { uTime: { value: 0 }, uSpeed: { value: 0.18 } };
    const mistMat = new THREE.PointsMaterial({ color: 0xc2ffe8, size: 0.22, map: moteTexture(), transparent: true, opacity: 0.22, depthWrite: false, alphaTest: 0.02 });
    mistMat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this._mistUniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aIndex;\nuniform float uTime;\nuniform float uSpeed;')
        .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
          float phase = uTime * uSpeed;
          transformed.x += sin(phase + aIndex) * 0.25;
          transformed.y += sin(phase * 1.3 + aIndex * 2.0) * 0.2;
          transformed.z += cos(phase + aIndex) * 0.2;`);
    };
    mistMat.customProgramCacheKey = () => 'ambient-hydro-mist';
    this.hydroMist = new THREE.Points(mistGeo, mistMat);
    this.hydroMist.userData.uniforms = this._mistUniforms;
    this.hydroMist.layers.set(1);
    this.hydroMist.frustumCulled = false;
    this.aboardGroup.add(this.hydroMist);
    this.mistTimer = 0;
  }

  // A fresh point of interest on the pod. Only the eye and gimbal respond.
  watchPip(worldPoint) {
    this.contact.copy(worldPoint);
    this.contactT = 0.55;
  }

  // Caption chirps carry a live position for local greetings, or only
  // a speaker id for an incoming radio transmission.
  chirp(kind, at) {
    const drone = this.drones.find((d) => at ? d.worldPos === at : d.id === kind);
    if (drone) drone.chirpT = CHIRP_SECONDS;
  }

  greetDrone(id, playerPos) {
    const d = this.drones.find((x) => x.id === id);
    if (!d) return;
    d.greetT = 2.0;
    const localPlayer = d.realm === 'aboard'
      ? new THREE.Vector3(playerPos.x - ORBIT.x, playerPos.y - ORBIT.y, playerPos.z - ORBIT.z)
      : playerPos;
    d.greetYaw = Math.atan2(localPlayer.x - d.mesh.position.x, localPlayer.z - d.mesh.position.z);
  }

  // Takes PIP-1 off its rounds to hover at `to`, looking at `face`. Call with
  // nothing to send it back; `now` puts it there at once.
  sendPip(to = null, face = to, { now = false } = {}) {
    this.contactT = 0;
    this.errand = to && { to: _to.copy(to), face: _face.copy(face) };
    this.pipAway = true;
    if (to && now) this.drones[0].mesh.position.copy(to);
  }

  toggleMining() {
    this.miningActive = !this.miningActive;
    this.miningRig.laser.visible = this.miningActive;
    return this.miningActive;
  }

  // Full reset for a fresh expedition: extractor stands down, coffee washed away,
  // transient beams and mist retire, drones despawn their greeting poses.
  reset() {
    this.miningActive = false;
    this.miningRig.laser.visible = false;
    this.miningRig.phase = 0;
    this.coffeeBrewed = false;
    this.coffeeMug.visible = false;
    this.assayTimer = 0;
    this.assayBeam.visible = false;
    this.bioscanTimer = 0;
    this.bioscanBeam.visible = false;
    this.mistTimer = 0;
    this._mistUniforms.uSpeed.value = 0.18;
    for (const d of this.drones) d.greetT = d.chirpT = d.heldTime = 0;
    this.droneTime = 0;
    this.contactT = 0;
    this.errand = null;
    this.podHolo.reset();
    this.cosmicSky.clearEtches();
    this.cosmicSky.resetComet?.();
    this.dustFrontOpacity = 0;
    this.dustFront.visible = false;
    this.windSwellT = 0;
    this.dustDriftT = 0;
    this._dustUniforms.uDriftT.value = 0;
  }

  // Deterministic horizontal x coordinate for a dustFront mote, matching the
  // GPU vertex shader's wrapped drift calculation.
  dustFrontX(index = 0) {
    const pos = this.dustFront.geometry.attributes.position;
    const speed = this.dustFront.geometry.attributes.aSpeed;
    if (!pos || !speed || index < 0 || index >= pos.count) return NaN;
    const x = pos.getX(index) + 0.68 * speed.getX(index) * this._dustUniforms.uDriftT.value;
    return ((((x + 46) % 92) + 92) % 92) - 46;
  }

  // The Gale Horn blows a single gust out across the plains: the dust drift
  // speeds and brightens for the swell, then settles back to its steady wash.
  swellWind(seconds = 3.5) {
    if (seconds <= 0) { this.windSwellT = 0; return; }
    this.windSwellT = Math.max(this.windSwellT, seconds);
  }

  spawnCoffee() {
    this.coffeeBrewed = true;
    this.coffeeMug.visible = true;
  }

  triggerAssay() {
    this.assayTimer = 4.2;
    this.assayBeam.visible = true;
  }

  triggerBioscan() {
    this.bioscanTimer = 4.0;
    this.bioscanBeam.visible = true;
  }

  triggerHydroMist() {
    this.mistTimer = 8.0;
  }

  spawnRoverDust(rover) {
    const p = this.dustPuffs[this._dustIdx];
    this._dustIdx = (this._dustIdx + 1) % this.dustPuffs.length;
    const f = rover.forward;
    const side = (this._dustIdx % 2 === 0 ? 1 : -1) * 0.95;
    p.mesh.position.set(
      rover.x - f.x * 1.5 - f.z * side,
      rover.group.position.y - 0.3,
      rover.z - f.z * 1.5 + f.x * side,
    );
    p.mesh.scale.setScalar(0.5);
    p.mesh.visible = true;
    p.age = 0;
    p.vel.set(-f.x * 1.5 + (Math.random() - 0.5) * 1.2, 1.2 + Math.random() * 0.8, -f.z * 1.5 + (Math.random() - 0.5) * 1.2);
  }

  _updateDrones(dt, aboard, visibleZones, eye) {
    this.droneTime += dt;
    const t = this.droneTime, bob = this.reducedMotion ? 0 : 1;
    this.contactT = Math.max(0, this.contactT - dt);
    for (const d of this.drones) {
      d.chirpT = Math.max(0, d.chirpT - dt);
      if ((d.realm === 'aboard') !== aboard) continue;
      const m = d.mesh;

      // Stop the patrol clock during a greeting so the drone does not
      // teleport along its orbit when it turns to leave.
      d.heldTime += Math.min(d.greetT, dt);
      d.greetT = Math.max(0, d.greetT - dt);
      const patrol = t - d.heldTime;
      const nod = bob * Math.sin(d.greetT * Math.PI / 2) * Math.sin(d.greetT * Math.PI * 3);
      let yaw;
      if (d.id === 'pip') {
        const px = Math.sin(patrol * 0.32) * 4.4;
        const pz = Math.sin(patrol * 0.64) * 2.8 + 0.8;
        const py = 2.35 + bob * Math.sin(t * 2.1) * 0.16;
        if (this.pipAway) {
          // On an errand, or flying back from one.
          const job = this.errand, way = job ? _goal.copy(job.to) : _goal.set(px, py, pz);
          if (job) way.y += bob * Math.sin(t * 2.1) * 0.07;
          way.y += nod * 0.09;
          const dist = way.sub(m.position).length(), step = Math.min(dist * (1 - Math.exp(-3.2 * dt)), 5.5 * dt);
          if (dist > 1e-4) m.position.addScaledVector(way, step / dist);
          if (!job && dist < 0.3) this.pipAway = false;
          yaw = job && step < 0.9 * dt ? Math.atan2(job.face.x - m.position.x, job.face.z - m.position.z) : Math.atan2(way.x, way.z);
        } else {
          const vx = Math.cos(patrol * 0.32) * 4.4 * 0.32;
          const vz = Math.cos(patrol * 0.64) * 2.8 * 0.64;
          m.position.set(px, py + nod * 0.12, pz);
          yaw = Math.atan2(vx, vz);
        }
      } else if (d.id === 'tern') {
        const ang = patrol * 0.18;
        m.position.set(-4 + Math.cos(ang) * 16, 1.4 + bob * Math.sin(t * 1.7) * 0.35 + nod * 0.15, -26 + Math.sin(ang) * 13);
        yaw = Math.atan2(-Math.sin(ang) * 16, Math.cos(ang) * 13);
      } else if (d.id === 'vesk') {
        const ang = patrol * 0.22;
        m.position.set(this._vesk.x + Math.cos(ang) * 2.4, this._vesk.y + 2.2 + bob * Math.sin(t * 1.9) * 0.28 + nod * 0.15, this._vesk.z + Math.sin(ang) * 2);
        yaw = Math.atan2(-Math.sin(ang) * 2.4, Math.cos(ang) * 2);
      } else if (d.id === 'gull') {
        const u = 0.5 + 0.5 * Math.sin(patrol * 0.16);
        m.position.set(lerp(-2.5, 18.2, u), 2.35 + bob * Math.sin(t * 2.3) * 0.14 + nod * 0.12, Math.sin(patrol * 0.7) * 0.38);
        m.visible = !visibleZones || visibleZones.has('concourse') || visibleZones.has('spineAft') || visibleZones.has('spineFore');
        yaw = Math.cos(patrol * 0.16) >= 0 ? Math.PI / 2 : -Math.PI / 2;
      }
      d.worldPos.copy(m.position);
      if (aboard) d.worldPos.add(ORBIT);
      faceDrone(m, d.greetT > 0 ? d.greetYaw : yaw, dt);
      const gaze = d.id === 'pip' && this.contactT > 0 ? this.contact : eye;
      poseDrone(d, dt, t, gaze, this.reducedMotion);
    }
  }

  update(dt, t, {
    aboard, spaceMix, sunHeight, rover, shuttle, visibleZones, onGatePass, onMeteor,
    playerPos = null, groundY = 0, surface = false, zone = null, eye = null, paused = false,
  }) {
    this.surfaceGroup.visible = !aboard;
    this.orbitalGates.group.visible = spaceMix > 0;

    // 1. Cosmic sky
    this.cosmicSky.update(dt, t, spaceMix, sunHeight, { onMeteor });

    // 2. Pod hologram animation
    if (!aboard) this.podHolo.update(t);

    // 3. Rotating comm / survey dishes
    if (this.outside.dishPivot && !aboard) {
      this.outside.dishPivot.rotation.y = Math.sin(t * 0.25) * 0.65;
    }
    if (this.starship?.dishPivot) {
      this.starship.dishPivot.rotation.y = t * 0.35;
    }

    // 4. Drones keep time with the introduction and captions.
    if (!paused && this.drones.length) this._updateDrones(dt, aboard, visibleZones, eye);

    // 5. Surface kinetics (Mining Camp, Crystal Sparks, Rover Dust)
    if (!aboard) {
      if (this.miningActive) {
        this.miningRig.phase += dt;
        this.miningRig.auger.rotation.y += dt * 4.5;
        const s = 0.8 + 0.3 * Math.sin(t * 14);
        this.miningRig.laser.scale.set(s, 1, s);
      }
      // Ore chunks on conveyor (move when mining active)
      for (let i = 0; i < this.miningRig.oreBlocks.length; i++) {
        const u = ((this.miningRig.phase * 0.22 + i * 0.25) % 1);
        const m = this.miningRig.oreBlocks[i];
        m.position.set(lerp(0.8, 10.6, u), lerp(1.0, 5.1, u), lerp(2.6, 10.4, u));
        m.rotation.y = t * 0.9 + i;
      }

      // Shimmering crystal sparks (brighter in twilight!)
      // Visible outdoors, in flight below space, or through bay/pod windows;
      // skipped in the windowless hallway and above SPACE_AT.
      const sparksSeen = !aboard && spaceMix < 0.5 && (surface || zone === 'bay' || zone === 'pod');
      this.crystalSparks.visible = sparksSeen;
      if (sparksSeen) this._sparkUniforms.uTime.value = t;
      this.crystalSparks.material.opacity = lerp(0.95, 0.55, sunHeight);

      // Rover dust puffs
      if (rover && Math.abs(rover.speed) > 3.5) {
        this._dustTimer -= dt;
        if (this._dustTimer <= 0) {
          this.spawnRoverDust(rover);
          this._dustTimer = clamp(0.16 - Math.abs(rover.speed) * 0.004, 0.05, 0.16);
        }
      }
      for (const p of this.dustPuffs) {
        if (!p.mesh.visible) continue;
        p.age += dt;
        const u = p.age / p.dur;
        if (u >= 1) { p.mesh.visible = false; continue; }
        p.mesh.position.addScaledVector(p.vel, dt);
        p.mesh.scale.setScalar(0.5 + u * 1.6);
        p.mesh.material.opacity = (1 - u) * 0.45;
      }
    }

    // 8. Serath Wind Drift — dust streams across the open frontier near the
    // player. The drift is a slow steady wash (not a one-shot), so it reads as
    // weather, not a particle burst. Faded out aboard or as the surface fades.
    const wantDust = surface && spaceMix < 0.2 && playerPos !== null;
    if (this.windSwellT > 0) this.windSwellT = Math.max(0, this.windSwellT - dt);
    const swell = clamp(this.windSwellT / 2.2, 0, 1);
    this.dustFrontOpacity = damp(this.dustFrontOpacity, wantDust ? 0.34 * (1 + swell * 0.75) : 0, 1.4, dt);
    this.dustFront.visible = this.dustFrontOpacity > 0.01;
    if (this.dustFront.visible) {
      if (playerPos) this.dustFront.position.set(playerPos.x, groundY, playerPos.z);
      this.dustFront.material.opacity = this.dustFrontOpacity;
      const windMul = 1 + swell * 1.15;
      this.dustDriftT += windMul * dt;
      this._dustUniforms.uTime.value = t;
      this._dustUniforms.uDriftT.value = this.dustDriftT;
    }

    // 6. Aboard animated effects (Coffee steam, Assay beam, Bioscan, Hydro Mist)
    if (aboard) {
      if (this.coffeeBrewed) {
        const showCoffee = !visibleZones || visibleZones.has('wardroom');
        this.coffeeMug.visible = showCoffee;
        if (showCoffee) {
          this._coffeeSteam.position.y = 0.2 + Math.sin(t * 3.5) * 0.03;
          this._coffeeSteam.rotation.y = t * 1.2;
        }
      }
      if (this.assayTimer > 0) {
        this.assayTimer = Math.max(0, this.assayTimer - dt);
        this.assayBeam.visible = (!visibleZones || visibleZones.has('surveyLab')) && this.assayTimer > 0;
        this.assayBeam.position.y = 0.96 + (0.5 + 0.5 * Math.sin(t * 4.5)) * 0.65;
      }
      if (this.bioscanTimer > 0) {
        this.bioscanTimer = Math.max(0, this.bioscanTimer - dt);
        this.bioscanBeam.visible = (!visibleZones || visibleZones.has('medbay')) && this.bioscanTimer > 0;
        this.bioscanBeam.position.z = 3.55 + Math.sin(t * 2.8) * 0.85;
      }
      const hydroVis = !visibleZones || visibleZones.has('hydroponics');
      this.hydroMist.visible = hydroVis;
      if (hydroVis) {
        if (this.mistTimer > 0) this.mistTimer = Math.max(0, this.mistTimer - dt);
        this._mistUniforms.uTime.value = t;
        this._mistUniforms.uSpeed.value = this.mistTimer > 0 ? 0.65 : 0.18;
        this.hydroMist.material.opacity = damp(this.hydroMist.material.opacity, this.mistTimer > 0 ? 0.72 : 0.2, 3, dt);
      }
    }

    // 7. Orbital Telemetry Gates (check shuttle pass-through!)
    if (this.orbitalGates.group.visible) {
      for (const gate of this.orbitalGates.gates) {
        gate.group.rotation.z += dt * (gate.passed ? 0.9 : 0.35);
        if (gate.cooldown > 0) gate.cooldown = Math.max(0, gate.cooldown - dt);
        if (gate.flash > 0) {
          gate.flash = Math.max(0, gate.flash - dt);
          const sc = 1 + gate.flash * 0.35;
          gate.group.scale.setScalar(sc);
        } else {
          gate.group.scale.setScalar(1);
        }
        if (shuttle && !shuttle.landed && gate.cooldown <= 0) {
          const d = shuttle.group.position.distanceTo(gate.pos);
          if (d < 24) {
            gate.passed = true;
            gate.flash = 1.0;
            gate.cooldown = 4.0;
            gate.outerMat.color.setHex(0x6cff8a);
            gate.innerMat.color.setHex(0x8ef4ff);
            onGatePass?.(gate);
          }
        }
      }
    } else {
      for (const gate of this.orbitalGates.gates) {
        if (gate.cooldown > 0) gate.cooldown = Math.max(0, gate.cooldown - dt);
        if (gate.flash > 0) gate.flash = Math.max(0, gate.flash - dt);
      }
    }
  }
}
