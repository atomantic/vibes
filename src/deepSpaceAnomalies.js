// No Man's Sky-inspired Deep-Space Anomalies for remote star systems:
// - Derelict Orbital Freighter Wrecks (3 destructible cargo lock pods -> salvage)
// - Astral Choir Jellyfish (bioluminescent space megafauna -> full ship restore + essence)
// - Quantum Singularity Wormhole Gates (GLSL lensing vortex -> 2.8x slingshot surge)
// All geometry, shaders and materials belong to DeepSpace.group so DeepSpace.leave()
// disposes every GPU asset cleanly in a single pass.
import * as THREE from 'three';
import { Builder } from './builder.js';
import { rng } from './util.js';

const TAU = Math.PI * 2;
const HOME = new THREE.Vector3(0, 1100, 0);

export const ANOMALY_SPECS = {
  'vespera-prime': {
    kind: 'jelly',
    name: 'Astral Choir Jellyfish',
    lore: 'A luminescent pelagic giant drifting inside the sapphire belt. Its bell pulses in exact fifths with Vespera Shard.',
    reward: { beryl: 18, sungold: 10 },
    offset: [132, 34, -148],
    color: 0x7ef6ff,
    accent: 0xffa6e6,
  },
  'aurelia-drift': {
    kind: 'freighter',
    name: 'Derelict Freighter KSS-19',
    lore: 'Split mid-keel along the golden trade lane. Three pressurized cargo pods still cling to its dorsal spine.',
    reward: { sungold: 22, ferrite: 26, core: 1 },
    offset: [-146, -24, -158],
    color: 0xffc568,
    accent: 0xff7a5c,
  },
  'halcyon-gate': {
    kind: 'jelly',
    name: 'Cryo-Spore Leviathan',
    lore: 'Translucent glacial fronds trail frost needles across the comet nursery, recharging any hull that glides near.',
    reward: { beryl: 22, quartz: 14 },
    offset: [128, -32, -142],
    color: 0x8ff0da,
    accent: 0xc8ffed,
  },
  'kestrel-deep': {
    kind: 'freighter',
    name: 'Bulk Hauler "Vanguard-IV"',
    lore: 'An abandoned shipyard tender listing near the drydock. Breaching its locked salvage pods yields rare Sungold cores.',
    reward: { sungold: 20, core: 2, ferrite: 20 },
    offset: [-138, 28, -166],
    color: 0xff9b6a,
    accent: 0xffd266,
  },
  'lyras-loom': {
    kind: 'jelly',
    name: 'Loom-Song Weaver',
    lore: 'A rose-violet space jellyfish whose filaments hum softly in harmony with migrating Sky Leviathans.',
    reward: { quartz: 22, beryl: 14 },
    offset: [138, 22, -154],
    color: 0xf29eff,
    accent: 0x7ef6ff,
  },
  'choir-nexus': {
    kind: 'wormhole',
    name: 'Choir Singularity Gate',
    lore: 'An ancient dual-ring gravitational lens tuned by the First Choir. Threading its event horizon slingshots vessels at hyper-velocity.',
    reward: { beryl: 20, sungold: 16, core: 1 },
    offset: [-134, 30, -164],
    color: 0xaef8ff,
    accent: 0xffd97a,
    linkSystem: 'galactic-core',
  },
  'cinder-verge': {
    kind: 'freighter',
    name: 'Slag-Barge "Crucible"',
    lore: 'Scorched crimson ore barge adrift in Sentinel space. Three heat-sealed cargo pods still register hot Sungold veins.',
    reward: { sungold: 26, core: 2, ferrite: 18 },
    offset: [142, -28, -172],
    color: 0xff667a,
    accent: 0xffc94d,
  },
  'obsidian-reach': {
    kind: 'freighter',
    name: 'Survey Hulk "Basalt-07"',
    lore: 'A cracked geological barge caught in the monolith echo. Its exterior pods hold refined Lilac Quartz and Warden salvage.',
    reward: { quartz: 24, sungold: 16, core: 1 },
    offset: [-136, -34, -158],
    color: 0xffad5c,
    accent: 0xd49bff,
  },
  'selenite-crown': {
    kind: 'jelly',
    name: 'Prism Veil Medusae',
    lore: 'A rose-silver astral jellyfish refracting twin starlight through glassy bells. Gliding close restores ship shields.',
    reward: { quartz: 20, beryl: 16 },
    offset: [-130, 36, -146],
    color: 0xffb8df,
    accent: 0x9df3ff,
  },
  'okafor-beacon': {
    kind: 'freighter',
    name: 'Supply Convoy "Meridian"',
    lore: 'A drifting Kestrel resupply hull left on automatic beacon. Three intact cargo lockers await extraction.',
    reward: { ferrite: 28, sungold: 18, beryl: 14 },
    offset: [134, 24, -150],
    color: 0xffe082,
    accent: 0x7ef6ff,
  },
  'eos-rift': {
    kind: 'wormhole',
    name: 'Eos Rift Aperture',
    lore: 'A crackling indigo gravitational aperture folded inside the ion storm. Flying its core triggers an overdrive slingshot.',
    reward: { beryl: 24, core: 2 },
    offset: [140, -24, -168],
    color: 0x9aa8ff,
    accent: 0xff78e8,
    linkSystem: 'choir-nexus',
  },
  'thalassa-veil': {
    kind: 'jelly',
    name: 'Pelagic Nebula Lantern',
    lore: 'A seafoam deep-space organism shedding clouds of bioluminescent spores that supercharge vessel capacitors.',
    reward: { beryl: 22, quartz: 14, sungold: 10 },
    offset: [134, -26, -152],
    color: 0x7fffe0,
    accent: 0xffe082,
  },
  'galactic-core': {
    kind: 'wormhole',
    name: 'First Choir Horizon Well',
    lore: 'A luminous golden singularity anchored beside the Listening Seat. Its lensing horizon bends light from every star in the cluster.',
    reward: { sungold: 28, core: 3, beryl: 18 },
    offset: [-144, 28, -180],
    color: 0xfff2b2,
    accent: 0x7ef6ff,
    linkSystem: 'vespera-prime',
  },
};

export const ANOMALY_SYSTEM_IDS = Object.keys(ANOMALY_SPECS);

const POD_REWARD = { sungold: 8, beryl: 6, ferrite: 10 };
export const FREIGHTER_CORE_REWARD = Object.freeze({ sungold: 35, core: 2, beryl: 20 });
export const SLIPSTREAM_RING_REWARD = Object.freeze({ sungold: 15, beryl: 15 });
export const ANOMALY_BEACON_REWARD = Object.freeze({ sungold: 14, beryl: 14, patch: 1 });

function enamel(hex, fill = 0.24) {
  return new THREE.MeshLambertMaterial({ color: hex, emissive: hex, emissiveIntensity: fill, fog: false });
}

function lamp(hex) {
  return new THREE.MeshBasicMaterial({ color: hex, fog: false });
}

const vortexVert = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv * 2.0 - 1.0;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const vortexFrag = /* glsl */ `
  uniform float uTime;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  varying vec2 vUv;
  void main() {
    float r = length(vUv);
    if (r > 1.0) discard;
    float a = atan(vUv.y, vUv.x);
    float swirl = sin(a * 5.0 + 11.0 * r - uTime * 3.2) * 0.5 + 0.5;
    float rings = sin(r * 24.0 - uTime * 4.4) * 0.5 + 0.5;
    float horizon = smoothstep(0.16, 0.42, r) * (1.0 - smoothstep(0.76, 1.0, r));
    float core = 1.0 - smoothstep(0.0, 0.24, r);
    vec3 col = mix(uColorA, uColorB, swirl * 0.65 + rings * 0.35);
    col = mix(col, vec3(0.02, 0.01, 0.06), core * 0.92);
    float rim = exp(-abs(r - 0.34) * 14.0);
    col += mix(uColorB, vec3(1.0), 0.5) * rim * 1.1;
    float alpha = clamp(horizon * (0.45 + 0.45 * swirl) + rim * 0.85 + core * 0.72, 0.0, 0.95);
    gl_FragColor = vec4(col, alpha);
  }
`;

function buildFreighter(parent, spec, pos, seed) {
  const rand = rng(seed + 409);
  const root = new THREE.Group();
  root.position.copy(pos);
  root.rotation.set(rand.range(-0.18, 0.18), rand.range(0, TAU), rand.range(-0.22, 0.22));
  parent.add(root);

  const b = new Builder();
  const hull = enamel(0x3a324d, 0.2);
  const armor = enamel(0x635578, 0.24);
  const trim = enamel(spec.color, 0.32);
  const glow = lamp(spec.accent);

  // Split industrial cargo spine with ribbed breach bay
  b.box(12, 8.5, 42, hull, 0, 0, 0);
  b.box(8.5, 3.2, 34, armor, 0, 5.2, -2);
  b.box(14.5, 2.2, 14, trim, 0, 0, 14);
  b.box(9.5, 6.2, 10, armor, 0, 1.2, -24, { rotX: 0.16, rotZ: -0.18 });
  for (let i = -2; i <= 2; i++) {
    b.box(15.2, 1.2, 2.2, armor, 0, 3.4, i * 7.2);
    b.box(15.2, 1.2, 2.2, armor, 0, -3.4, i * 7.2);
    b.box(0.8, 5.2, 1.4, glow, 7.2, 0, i * 7.2, { ink: false });
    b.box(0.8, 5.2, 1.4, glow, -7.2, 0, i * 7.2, { ink: false });
  }
  // Exposed glowing amber/cyan reactor core inside split hull
  b.cyl(3.2, 3.2, 14, 10, glow, 0, 0, -4, { rotX: Math.PI / 2, ink: false });
  b.finish(root);

  // Rotating distress beacon halo
  const beaconMat = new THREE.MeshBasicMaterial({
    color: spec.accent, transparent: true, opacity: 0.65,
    depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false,
  });
  const beaconRing = new THREE.Mesh(new THREE.TorusGeometry(24, 0.38, 6, 40), beaconMat);
  beaconRing.rotation.x = Math.PI * 0.44;
  beaconRing.layers.set(1);
  root.add(beaconRing);

  // 3 Destructible Cargo Lock Pods mounted outside the spine
  const podOffsets = [
    new THREE.Vector3(11.5, 4.5, 9),
    new THREE.Vector3(-11.5, 4.0, -3),
    new THREE.Vector3(10.5, -4.5, -13),
  ];
  const podMat = enamel(spec.color, 0.36);
  const podGlowMat = lamp(0x7ef6ff);
  const podGeo = new THREE.OctahedronGeometry(3.4, 0);
  const podRingGeo = new THREE.TorusGeometry(4.4, 0.22, 6, 18);

  root.updateMatrixWorld(true);
  const pods = podOffsets.map((localPos, i) => {
    const podMesh = new THREE.Group();
    const worldPos = localPos.clone().applyMatrix4(root.matrixWorld);
    podMesh.position.copy(worldPos);
    const core = new THREE.Mesh(podGeo, podMat);
    const ring = new THREE.Mesh(podRingGeo, podGlowMat);
    ring.layers.set(1);
    podMesh.add(core, ring);
    parent.add(podMesh);
    return {
      id: `pod-${i + 1}`,
      name: `${spec.name} · Cargo Pod ${i + 1}`,
      mesh: podMesh,
      ring,
      pos: worldPos,
      hp: 3,
      maxHp: 3,
      hitRadius: 8.5,
      alive: true,
      cracked: false,
      reward: POD_REWARD,
    };
  });

  // Targetable Exposed Reactor Core unlocked once all 3 Cargo Pods shatter
  const coreWorldPos = new THREE.Vector3(0, 0, -4).applyMatrix4(root.matrixWorld);
  const coreGroup = new THREE.Group();
  coreGroup.position.copy(coreWorldPos);
  const coreGemMat = new THREE.MeshBasicMaterial({ color: spec.accent, transparent: true, opacity: 0.72, fog: false });
  const coreRingMat = new THREE.MeshBasicMaterial({
    color: 0xffe488, transparent: true, opacity: 0.35, depthWrite: false,
    blending: THREE.AdditiveBlending, fog: false,
  });
  const blastMat = new THREE.MeshBasicMaterial({
    color: 0x7ef6ff, transparent: true, opacity: 0, side: THREE.DoubleSide,
    depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  });
  const coreGem = new THREE.Mesh(new THREE.IcosahedronGeometry(4.4, 0), coreGemMat);
  const coreRing = new THREE.Mesh(new THREE.TorusGeometry(7.2, 0.36, 6, 28), coreRingMat);
  const blastRing = new THREE.Mesh(new THREE.TorusGeometry(12, 0.65, 6, 36), blastMat);
  blastRing.visible = false;
  coreGroup.add(coreGem, coreRing, blastRing);
  coreGroup.traverse((o) => o.layers.set(1));
  parent.add(coreGroup);
  const coreNode = {
    id: 'core',
    name: `${spec.name} · Reactor Core`,
    mesh: coreGroup,
    gem: coreGem,
    ring: coreRing,
    gemMat: coreGemMat,
    ringMat: coreRingMat,
    blastRing,
    blastMat,
    pos: coreWorldPos,
    hp: 5,
    maxHp: 5,
    hitRadius: 11.5,
    exposed: false,
    alive: true,
    cracked: false,
    blastAge: -1,
    reward: FREIGHTER_CORE_REWARD,
  };

  return {
    root,
    pods,
    core: coreNode,
    beaconRing,
    beaconMat,
    update(dt, t, discovered) {
      root.rotation.y += dt * 0.045;
      beaconRing.rotation.z = t * 0.55;
      beaconMat.opacity = discovered ? 0.22 : (0.45 + 0.3 * Math.sin(t * 4.2));
      for (let i = 0; i < pods.length; i++) {
        const p = pods[i];
        if (!p.alive) continue;
        p.ring.rotation.x = t * 1.4 + i;
        p.ring.rotation.y = t * 1.1;
      }
      if (coreNode.alive) {
        const spd = coreNode.exposed ? 2.4 : 0.6;
        coreNode.gem.rotation.y = t * spd;
        coreNode.gem.rotation.x = t * (spd * 0.55);
        coreNode.ring.rotation.z = -t * (spd * 0.9);
        coreNode.ring.rotation.x = Math.PI * 0.38 + Math.sin(t * 2.2) * 0.25;
        coreNode.gemMat.opacity = coreNode.exposed ? (0.82 + 0.16 * Math.sin(t * 7)) : 0.36;
        coreNode.ringMat.opacity = coreNode.exposed ? (0.72 + 0.24 * Math.sin(t * 8)) : 0.18;
        const sc = coreNode.exposed ? (1.12 + 0.12 * Math.sin(t * 6.5)) : 0.88;
        coreNode.gem.scale.setScalar(sc);
      } else {
        coreNode.gem.visible = false;
        coreNode.ring.visible = false;
        if (coreNode.blastAge >= 0) {
          coreNode.blastAge += dt;
          const u = Math.min(1, coreNode.blastAge / 1.1);
          coreNode.blastRing.visible = u < 1;
          coreNode.blastRing.scale.setScalar(1 + u * 5.2);
          coreNode.blastRing.rotation.x = t * 1.5;
          coreNode.blastMat.opacity = (1 - u) * (1 - u) * 0.95;
          if (u >= 1) coreNode.blastAge = -1;
        }
      }
    },
  };
}

function buildJellyfish(parent, spec, pos) {
  const root = new THREE.Group();
  root.position.copy(pos);
  parent.add(root);

  const bellMat = new THREE.MeshBasicMaterial({
    color: spec.color, transparent: true, opacity: 0.44,
    side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  });
  const bellGeo = new THREE.SphereGeometry(18, 24, 14, 0, TAU, 0, Math.PI * 0.56);
  const bell = new THREE.Mesh(bellGeo, bellMat);
  bell.scale.set(1, 0.78, 1);
  bell.layers.set(1);
  root.add(bell);

  const rimMat = new THREE.MeshBasicMaterial({
    color: spec.accent, transparent: true, opacity: 0.82,
    depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  });
  const rim = new THREE.Mesh(new THREE.TorusGeometry(17.4, 0.52, 8, 36), rimMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = -2.2;
  rim.layers.set(1);
  root.add(rim);

  const coreMat = new THREE.MeshBasicMaterial({ color: 0xfff8e2, fog: false });
  const nucleus = new THREE.Mesh(new THREE.IcosahedronGeometry(5.2, 1), coreMat);
  nucleus.position.y = 3.2;
  nucleus.layers.set(1);
  root.add(nucleus);

  const haloMat = new THREE.MeshBasicMaterial({
    color: spec.color, transparent: true, opacity: 0.5,
    side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  });
  const halo = new THREE.Mesh(new THREE.TorusGeometry(25, 0.34, 6, 42), haloMat);
  halo.rotation.x = Math.PI / 2;
  halo.layers.set(1);
  root.add(halo);

  // 8 articulated luminous tendrils hanging beneath the bell
  const tendrilGeo = new THREE.CylinderGeometry(0.42, 0.08, 26, 6, 1, true);
  tendrilGeo.translate(0, -13, 0);
  const tendrils = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU;
    const rad = i % 2 === 0 ? 11.5 : 6.4;
    const tMesh = new THREE.Mesh(tendrilGeo, i % 2 === 0 ? bellMat : rimMat);
    tMesh.position.set(Math.cos(a) * rad, -2.0, Math.sin(a) * rad);
    tMesh.layers.set(1);
    root.add(tMesh);
    tendrils.push({ mesh: tMesh, phase: a });
  }

  return {
    root,
    pods: [],
    update(dt, t, discovered) {
      const pulse = 1 + 0.09 * Math.sin(t * 2.1);
      bell.scale.set(pulse, 0.78 * (1 - 0.06 * Math.sin(t * 2.1)), pulse);
      root.position.y = pos.y + Math.sin(t * 0.9) * 4.5;
      nucleus.rotation.y = t * 0.9;
      nucleus.scale.setScalar(discovered ? 1.2 : 1.0 + 0.1 * Math.sin(t * 3.4));
      halo.rotation.z = t * (discovered ? 0.85 : 0.35);
      haloMat.opacity = discovered ? 0.72 : (0.36 + 0.2 * Math.sin(t * 2.6));
      for (const td of tendrils) {
        td.mesh.rotation.x = Math.sin(t * 1.9 + td.phase) * 0.24;
        td.mesh.rotation.z = Math.cos(t * 1.5 + td.phase) * 0.2;
      }
    },
  };
}

function buildWormhole(parent, spec, pos) {
  const root = new THREE.Group();
  root.position.copy(pos);
  root.lookAt(HOME);
  parent.add(root);

  const ringA = new THREE.Mesh(
    new THREE.TorusGeometry(23, 1.35, 8, 48),
    enamel(spec.color, 0.38),
  );
  const ringB = new THREE.Mesh(
    new THREE.TorusGeometry(27, 0.55, 6, 48),
    lamp(spec.accent),
  );
  ringB.layers.set(1);
  ringB.rotation.x = 0.28;
  root.add(ringA, ringB);

  const uniforms = {
    uTime: { value: 0 },
    uColorA: { value: new THREE.Color(spec.color) },
    uColorB: { value: new THREE.Color(spec.accent) },
  };
  const disc = new THREE.Mesh(
    new THREE.CircleGeometry(21.5, 42),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: vortexVert,
      fragmentShader: vortexFrag,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      fog: false,
    }),
  );
  disc.layers.set(1);
  root.add(disc);

  return {
    root,
    pods: [],
    update(dt, t) {
      uniforms.uTime.value = t;
      ringA.rotation.z = t * 0.42;
      ringB.rotation.z = -t * 0.78;
      ringB.rotation.y = Math.sin(t * 0.55) * 0.3;
    },
  };
}

function buildSlipstreamRings(parent, spec, anomalyPos) {
  const rings = [];
  const toAnomaly = new THREE.Vector3().subVectors(anomalyPos, HOME);
  const dist = Math.max(80, toAnomaly.length());
  const fwd = toAnomaly.clone().divideScalar(dist);
  const side = new THREE.Vector3(-fwd.z, 0, fwd.x).normalize();
  const up = new THREE.Vector3(0, 1, 0);
  const ringGeo = new THREE.TorusGeometry(13.5, 0.68, 7, 32);
  const innerGeo = new THREE.TorusGeometry(11.4, 0.24, 5, 28);

  for (let i = 0; i < 3; i++) {
    const frac = 0.28 + i * 0.22;
    const sway = (i - 1) * 14;
    const lift = i === 1 ? 8 : -4;
    const pos = HOME.clone()
      .addScaledVector(fwd, dist * frac)
      .addScaledVector(side, sway)
      .addScaledVector(up, lift);
    const g = new THREE.Group();
    g.position.copy(pos);
    g.lookAt(anomalyPos);
    const outerMat = new THREE.MeshBasicMaterial({
      color: spec.color, transparent: true, opacity: 0.85, fog: false,
    });
    const innerMat = new THREE.MeshBasicMaterial({
      color: spec.accent, transparent: true, opacity: 0.72, depthWrite: false,
      blending: THREE.AdditiveBlending, fog: false,
    });
    const outer = new THREE.Mesh(ringGeo, outerMat);
    const inner = new THREE.Mesh(innerGeo, innerMat);
    g.add(outer, inner);
    g.traverse((o) => o.layers.set(1));
    parent.add(g);
    rings.push({
      index: i,
      pos,
      radius: 17.5,
      passed: false,
      group: g,
      outer,
      inner,
      outerMat,
      innerMat,
    });
  }
  return rings;
}

function buildHarmonicBeacon(parent, spec, anomalyPos) {
  const pos = anomalyPos.clone().add(new THREE.Vector3(spec.offset[0] > 0 ? -56 : 56, 18, 36));
  const g = new THREE.Group();
  g.position.copy(pos);
  const coreMat = new THREE.MeshBasicMaterial({ color: spec.accent, fog: false });
  const ringMat = new THREE.MeshBasicMaterial({
    color: spec.color, transparent: true, opacity: 0.85, fog: false,
  });
  const core = new THREE.Mesh(new THREE.OctahedronGeometry(3.4, 0), coreMat);
  core.scale.set(0.8, 1.5, 0.8);
  const ringA = new THREE.Mesh(new THREE.TorusGeometry(6.8, 0.36, 6, 26), ringMat);
  const ringB = new THREE.Mesh(new THREE.TorusGeometry(9.2, 0.24, 6, 28), coreMat);
  ringB.rotation.x = Math.PI / 2.2;
  g.add(core, ringA, ringB);
  g.traverse((o) => o.layers.set(1));
  parent.add(g);
  return {
    pos,
    radius: 45,
    claimed: false,
    group: g,
    core,
    ringA,
    ringB,
    coreMat,
    ringMat,
  };
}

export class DeepSpaceAnomaly {
  constructor(parent, system, { seed = 101 } = {}) {
    this.parent = parent;
    this.system = system;
    this.spec = ANOMALY_SPECS[system?.id] || null;
    this.discovered = false;
    this.slipstreamCompleted = false;
    this.beaconClaimed = false;
    this.slingshotCooldown = 0;
    this.attuneCooldown = 0;
    this.pods = [];
    this.core = null;
    this.slipstreamRings = [];
    this.beacon = null;
    this.pos = null;
    this.radius = 28;
    this._rig = null;

    if (!this.spec) return;
    this.pos = HOME.clone().add(new THREE.Vector3(...this.spec.offset));
    if (this.spec.kind === 'freighter') {
      this._rig = buildFreighter(parent, this.spec, this.pos, seed);
      this.pods = this._rig.pods;
      this.core = this._rig.core;
      this.radius = 26;
    } else if (this.spec.kind === 'jelly') {
      this._rig = buildJellyfish(parent, this.spec, this.pos);
      this.radius = 28;
    } else {
      this._rig = buildWormhole(parent, this.spec, this.pos);
      this.radius = 25;
    }
    this.slipstreamRings = buildSlipstreamRings(parent, this.spec, this.pos);
    this.beacon = buildHarmonicBeacon(parent, this.spec, this.pos);
  }

  get active() { return Boolean(this.spec && this._rig); }
  get kind() { return this.spec?.kind || null; }
  get name() { return this.spec?.name || ''; }
  get remainingPods() { return this.pods.filter((p) => p.alive).length; }
  get slipstreamPassedCount() { return this.slipstreamRings.filter((r) => r.passed).length; }

  // Damage a freighter cargo lock pod via pulse cannon, phase beam, missiles or EMP.
  hitPod(pod, damage = 1, { onPodCrack = null, onComplete = null } = {}) {
    if (!pod || !pod.alive) return false;
    pod.hp = Math.max(0, pod.hp - damage);
    if (pod.hp > 0) return true;
    pod.alive = false;
    pod.cracked = true;
    pod.mesh.visible = false;
    const remaining = this.remainingPods;
    onPodCrack?.(pod, { remaining, total: this.pods.length, reward: pod.reward });
    if (remaining === 0) {
      if (this.core && this.core.alive) {
        this.core.exposed = true;
        this.core.gemMat.color.setHex(0xffe488);
      }
      if (!this.discovered) {
        this.discovered = true;
        onComplete?.(this.spec, this.system);
      }
    }
    return true;
  }

  // Damage the exposed Derelict Freighter Reactor Core (unlocked once all 3 pods shatter).
  hitCore(damage = 1, { onCoreCrack = null } = {}) {
    const c = this.core;
    if (!c || !c.alive || !c.exposed) return false;
    c.hp = Math.max(0, c.hp - damage);
    if (c.hp > 0) return true;
    c.alive = false;
    c.cracked = true;
    c.blastAge = 0;
    c.blastRing.visible = true;
    onCoreCrack?.(c, { spec: this.spec, system: this.system, reward: c.reward });
    return true;
  }

  rayHitCore(origin, dir, maxDist, pad = 1.25) {
    const c = this.core;
    if (!c || !c.alive || !c.exposed) return null;
    const oc = new THREE.Vector3().subVectors(origin, c.pos);
    const b = oc.dot(dir);
    const r = c.hitRadius * pad;
    const cc = oc.lengthSq() - r * r;
    const disc = b * b - cc;
    if (disc < 0) return null;
    const t = -b - Math.sqrt(disc);
    return (t >= 0 && t <= maxDist) ? { core: c, dist: t } : null;
  }

  // Test projectile hit against any intact cargo pods (returns closest hit pod or null).
  rayHitPod(origin, dir, maxDist, pad = 1.25) {
    if (!this.pods.length) return null;
    let best = null;
    let bestT = maxDist + 1;
    const oc = new THREE.Vector3();
    for (const p of this.pods) {
      if (!p.alive) continue;
      oc.subVectors(origin, p.pos);
      const b = oc.dot(dir);
      const r = p.hitRadius * pad;
      const c = oc.lengthSq() - r * r;
      const disc = b * b - c;
      if (disc < 0) continue;
      const t = -b - Math.sqrt(disc);
      if (t >= 0 && t <= maxDist && t < bestT) {
        bestT = t;
        best = p;
      }
    }
    return best ? { pod: best, dist: bestT } : null;
  }

  update(dt, t, shipPos, { onJellyAttune = null, onWormholeSlingshot = null, onSlipstreamRing = null, onBeaconClaim = null } = {}) {
    if (!this.active) return null;
    if (this.slingshotCooldown > 0) this.slingshotCooldown = Math.max(0, this.slingshotCooldown - dt);
    if (this.attuneCooldown > 0) this.attuneCooldown = Math.max(0, this.attuneCooldown - dt);
    this._rig.update(dt, t, this.discovered);
    for (const r of this.slipstreamRings) {
      r.outer.rotation.z = t * (r.passed ? 1.15 : 0.45) + r.index * 0.9;
      r.inner.rotation.z = -t * (r.passed ? 1.65 : 0.72);
    }
    if (this.beacon) {
      const b = this.beacon;
      b.core.rotation.y = t * (b.claimed ? 1.8 : 0.85);
      b.ringA.rotation.z = t * (b.claimed ? 1.4 : 0.55);
      b.ringB.rotation.y = -t * (b.claimed ? 1.7 : 0.7);
      if (shipPos && !b.claimed && shipPos.distanceTo(b.pos) <= b.radius) {
        b.claimed = true;
        this.beaconClaimed = true;
        b.coreMat.color.setHex(0xffe488);
        b.ringMat.color.setHex(0x7fffe0);
        onBeaconClaim?.(b, {
          system: this.system,
          reward: ANOMALY_BEACON_REWARD,
          hullRestore: 0.4,
          shieldRestore: 1.0,
          empReset: true,
        });
      }
    }
    if (!shipPos || dt <= 0) return null;

    for (const r of this.slipstreamRings) {
      if (r.passed) continue;
      if (shipPos.distanceTo(r.pos) <= r.radius) {
        r.passed = true;
        r.outerMat.color.setHex(0x7fffe0);
        r.innerMat.color.setHex(0xffe488);
        const passed = this.slipstreamPassedCount;
        const completed = passed >= this.slipstreamRings.length && !this.slipstreamCompleted;
        if (completed) this.slipstreamCompleted = true;
        onSlipstreamRing?.(r, {
          passed,
          total: this.slipstreamRings.length,
          completed,
          reward: completed ? SLIPSTREAM_RING_REWARD : null,
          system: this.system,
        });
      }
    }

    const dist = shipPos.distanceTo(this.pos);
    if (this.spec.kind === 'jelly' && dist <= 72 && this.attuneCooldown <= 0) {
      this.attuneCooldown = 14;
      const first = !this.discovered;
      this.discovered = true;
      onJellyAttune?.(this.spec, { first, system: this.system, pos: this.pos });
      return { kind: 'jelly', first, spec: this.spec };
    }
    if (this.spec.kind === 'wormhole' && dist <= 42 && this.slingshotCooldown <= 0) {
      this.slingshotCooldown = 8;
      const first = !this.discovered;
      this.discovered = true;
      onWormholeSlingshot?.(this.spec, { first, system: this.system, pos: this.pos, linkSystem: this.spec.linkSystem || null });
      return { kind: 'wormhole', first, spec: this.spec, linkSystem: this.spec.linkSystem || null };
    }
    return null;
  }
}
