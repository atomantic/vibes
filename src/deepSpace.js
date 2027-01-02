// Survey flights outside Solis-IV. Everything in the field belongs to one
// disposable group. The home belt, lighting and flight controller stay intact.
import * as THREE from 'three';
import { Builder, mergeGeometries } from './builder.js';
import { ITEMS } from './inventory.js';
import { noise2, rng } from './util.js';
import { orbitalSky } from './orbitalSky.js';
import { SectorCombat } from './sectorCombat.js';
import { DeepSpaceAnomaly, ANOMALY_SPECS } from './deepSpaceAnomalies.js';
import { SectorDreadnought, DREADNOUGHT_SYSTEMS } from './dreadnought.js';
export { ANOMALY_SPECS, DREADNOUGHT_SYSTEMS };

export const SURVEYS = {
  'vespera-prime': {
    name: 'The Empty Arch',
    observation: 'A moon-sized notch in the blue belt. The arch still strokes empty space at the exact pitch of Vespera Shard. Something here misses it.',
    reward: { beryl: 24, sungold: 8 },
    seed: 343, world: 'gas', position: [-754, 78, -1300], radius: 562, tilt: -.36, ring: .18,
    sea: 0x17399b, land: 0x68ecff, orbit: [53, 22, -208],
  },
  'aurelia-drift': {
    name: 'The Tollkeeper',
    observation: 'The last freighter paid in a recording of rain. A hundred ships passed it along. All that commerce, just to hear a roof again.',
    reward: { sungold: 25, ferrite: 30 },
    seed: 177, world: 'gas', position: [801, -329, -1320], radius: 576, tilt: .31, ring: -.52,
    sea: 0xa64028, land: 0xffc568, binary: true, orbit: [-64, 32, -242],
  },
  'halcyon-gate': {
    name: 'Frost Almanac',
    observation: 'Each fork of ice holds the dust from one passage. In the newest layer, a fleck of drill steel from Kestrel. We left a mark on Halcyon too.',
    reward: { beryl: 20, quartz: 14 },
    seed: 922, world: 'ice', position: [788, -191, -1270], radius: 662, tilt: .52,
    sea: 0x236697, land: 0xc8ffed, aurora: true, orbit: [-39, 42, -229],
  },
  'kestrel-deep': {
    name: 'Albatross Drydock',
    observation: 'One cradle lies open. Its log ends with a child asking how long the Albatross will be away. Someone kept the work lights on.',
    reward: { core: 2, sungold: 21 },
    seed: 647, world: 'magma', position: [-707, 174, -1300], radius: 507, tilt: .2,
    sea: 0x311330, land: 0xb95337, binary: true, orbit: [76, 22, -268],
  },
  'lyras-loom': {
    name: 'The Cradle Harp',
    observation: 'A calf answers the harp a fifth too high. The adults break formation and sing it her way. Every string in the frame bends to match.',
    reward: { quartz: 24, beryl: 12 },
    seed: 102, world: 'gas', position: [744, 228, -1310], radius: 528, tilt: .77, ring: .14,
    sea: 0x4a178e, land: 0xff88c3, aurora: true, orbit: [-54, 34, -254],
  },
  'choir-nexus': {
    name: 'Threefold Orrery',
    observation: 'The rings line up once per orbit. For one beat the carrier goes silent, long enough for a voice on Serath to slip into the chord.',
    reward: { core: 1, beryl: 28 },
    seed: 604, world: 'ocean', position: [-716, -113, -1300], radius: 516, tilt: -.64, ring: .43,
    sea: 0x0b3482, land: 0x6ecacf, orbit: [66, 18, -285],
  },
  'cinder-verge': {
    name: 'The Kiln',
    observation: 'The furnace spits out Warden shells, each with a thumbprint pressed into the hot metal. Even the oldest shell carries the same whorl.',
    reward: { core: 2, sungold: 24 },
    seed: 808, world: 'magma', position: [879, -93, -1320], radius: 690, tilt: -.65, ring: -.25,
    sea: 0x20091c, land: 0xaf2843, orbit: [-59, 52, -294],
  },
  'obsidian-reach': {
    name: 'The Second Monolith',
    observation: 'The basalt sends our pulse back with a double echo. The second return carries the sound of wind against Serath’s monolith.',
    reward: { quartz: 28, sungold: 14 },
    seed: 214, world: 'magma', position: [-706, -238, -1370], radius: 587, tilt: -.47,
    sea: 0x0b1038, land: 0x4f3680, orbit: [47, 35, -259],
  },
  'selenite-crown': {
    name: 'Glass Diadem',
    observation: 'Each facet holds the last thing it saw. Between two pink stars, just for a heartbeat, the Shearwater sails past with her windows lit.',
    reward: { quartz: 22, beryl: 14 },
    seed: 982, world: 'ice', position: [-739, 171, -1300], radius: 525, tilt: -.68, ring: .48,
    sea: 0x97477e, land: 0xffd6e6, binary: true, orbit: [34, 44, -218],
  },
  'okafor-beacon': {
    name: 'Night Watch',
    observation: 'Okafor left the supply channel open. Beneath the hiss she counts five seals, pauses, and goes back to check the fifth by hand.',
    reward: { sungold: 16, ferrite: 24 },
    seed: 216, world: 'ocean', position: [678, 71, -1350], radius: 504, tilt: .4,
    sea: 0x205d7c, land: 0xe1a64d, orbit: [-53, 15, -225],
  },
  'eos-rift': {
    name: 'Lightning Cage',
    observation: 'The trapped arcs turn to follow our ship. When we dim the running lights they drift apart like a shoal released into deeper water.',
    reward: { core: 2, beryl: 25 },
    seed: 540, world: 'gas', position: [-760, -285, -1320], radius: 611, tilt: -1.17, ring: .13,
    sea: 0x170c6e, land: 0x8251ef, aurora: true, orbit: [72, 32, -280],
  },
  'thalassa-veil': {
    name: 'The Spore Lantern',
    observation: 'Salt bubbles rise from the gills. A single drop under magnification holds a whole chain of glowing islands, each the size of a cell.',
    reward: { beryl: 24, quartz: 12 },
    seed: 652, world: 'ocean', position: [813, -190, -1330], radius: 669, tilt: -.35,
    sea: 0x003975, land: 0x47ce97, aurora: true, orbit: [-65, 23, -226],
  },
  'galactic-core': {
    name: 'The Listening Seat',
    observation: 'At the heart of the First Choir sits a receiver. It plays our first breath after waking in Berth Five. Across all those stars, someone was listening.',
    reward: { core: 3, sungold: 28 },
    seed: 567, world: 'core', position: [-596, 92, -1300], radius: 402, tilt: -.24, ring: -.48,
    sea: 0x251432, land: 0xff9d3d, orbit: [72, 14, -320],
  },
};

const TAU = Math.PI * 2;
const HOME = new THREE.Vector3(0, 1100, 0);
const UP = new THREE.Vector3(0, 1, 0);

// Ink, cast metal and luminous inlay. Everything static merges per material.
function enamel(hex, fill = .27) {
  return new THREE.MeshLambertMaterial({ color: hex, emissive: hex, emissiveIntensity: fill, fog: false });
}
const light = color => new THREE.MeshBasicMaterial({ color, fog: false });

function relic(parent, sys, position) {
  const frame = new THREE.Group();
  frame.position.copy(position);
  frame.rotation.y = Math.atan2(-position.x, -position.z);
  parent.add(frame);

  const b = new Builder();
  const basalt = enamel(0x32304d), ceramic = enamel(0xeae0ed), gold = enamel(0xdb7434);
  const trim = light(sys.tintHex), core = light(0xfffcec);
  const arc = (r, w, mat, length = TAU, rot = 0) => {
    const g = new THREE.TorusGeometry(r, w, 6, 54, length);
    g.rotateZ(rot);
    b.add(g, mat, { ink: false });
  };
  const vein = (x, y, a, h, r) => {
    const rotZ = a;
    b.cyl(r * .7, r, h, 6, basalt, x, y, 0, { rotZ });
    for (const s of [-1, 1]) {
      const d = s * h * .5;
      b.cyl(s === 1 ? 0 : r, s === 1 ? r : 0, h * .3, 6, trim,
        x - Math.sin(a) * d, y + Math.cos(a) * d, 0, { rotZ, ink: false });
    }
    b.box(r * .34, h * .78, r * .27, trim, x, y, r * .87, { rotZ, ink: false });
  };
  const sides = [-1, 1];
  switch (sys.id) {
    case 'vespera-prime':
      for (const s of sides) {
        vein(16 * s, -4, s * -.24, 25, 3);
        vein(21 * s, -6, s * -.42, 17, 1.5);
      }
      arc(21, 2.4, ceramic, Math.PI * .86, .22);
      arc(17, .46, trim, Math.PI * .84, .25);
      arc(24.5, .31, core, Math.PI * .64, .56);
      break;
    case 'aurelia-drift':
      for (const s of sides) {
        b.cyl(3.5, 3.5, 32, 10, basalt, s * 11, 0, 0);
        for (let i = -2; i <= 2; i++) {
          b.box(10, 4.85, 7, (i + s) % 2 ? gold : ceramic, s * 18, 5.7 * i, -1);
          b.box(8.7, 3.7, .7, basalt, s * 18, 5.7 * i, 2.5);
          b.box(7, .45, .4, trim, s * 18, 5.7 * i, 2.9);
        }
        b.box(23, 3, 5, gold, 0, s * 13, 0);
        b.box(16, .6, 1, trim, 0, s * 13, 2.5);
      }
      arc(8, .7, trim);
      break;
    case 'halcyon-gate':
      for (let i = 0; i < 6; i++) {
        const a = i * TAU / 6;
        vein(-Math.sin(a) * 14, Math.cos(a) * 14, a, 19, 2);
        for (const s of sides) {
          const v = a + s * .27;
          vein(-Math.sin(v) * 17, Math.cos(v) * 17, a + s * .85, 10, 1.2);
        }
      }
      break;
    case 'kestrel-deep':
      for (const s of sides) {
        b.box(6, 35, 6, basalt, s * 15, 0, 0);
        b.box(6, 4, 22, ceramic, s * 15, -16, 5);
        for (let i = 0; i < 4; i++) {
          b.box(5, 2.7, 17, gold, s * 13, i * 8 - 8, 6);
          b.box(4, .7, .5, trim, s * 13, i * 8 - 8, 14.5);
          b.box(6, 4, 5, ceramic, s * 20, i * 8 - 8, -1);
        }
      }
      b.box(30, 6, 7, basalt, 0, -16, -1);
      b.box(22, .8, 2, trim, 0, -16, 3);
      break;
    case 'lyras-loom':
      arc(21, 2, gold, Math.PI * 1.31, Math.PI * .85);
      for (let i = -5; i <= 5; i++) {
        const x = i * 3.45, y = -Math.sqrt(21 * 21 - x * x);
        const length = 37 - (i + 5) * 1.6;
        b.cyl(.16, .16, length, 5, trim, x, y + length / 2, -1.5, { ink: false });
        b.cyl(.74, .74, 2.7, 6, ceramic, x, y + length, -1.5);
      }
      break;
    case 'choir-nexus':
      for (let i = 0; i < 3; i++) {
        const a = i * TAU / 3;
        const x = 12 * Math.sin(a), y = 12 * Math.cos(a);
        b.add(new THREE.TorusGeometry(11, 1.85, 8, 32).translate(x, y, 0), ceramic);
        b.add(new THREE.TorusGeometry(8.3, .4, 6, 32).translate(x, y, 0), trim, { ink: false });
        b.cyl(1, 1, 12, 6, gold, x, y, 0, { rotZ: -a });
      }
      break;
    case 'cinder-verge':
      for (const s of sides) {
        for (let i = 0; i < 6; i++) {
          b.cyl(15 - i * 1.65, 15 - i * 1.65, 2.1, 12, i % 2 ? gold : basalt, 0, s * (9 + i * 2.6), 0);
        }
        b.cyl(10, 10, 2, 8, trim, 0, s * 7.7, 0);
        b.cyl(3.8, 3.8, 31, 8, basalt, s * 16, 0, 0);
      }
      break;
    case 'obsidian-reach':
      for (let i = -4; i <= 4; i++) {
        const h = 42 - Math.abs(i) * 6;
        const z = -8 + Math.abs(i) * 2;
        b.cyl(4.25, 4.25, h, 6, basalt, i * 5, 0, z);
        b.cyl(4, 4, 1.4, 6, trim, i * 5, h / 2 + .7, z);
        b.box(1.1, h * .65, 1, trim, i * 5, 0, z + 4.1);
      }
      break;
    case 'selenite-crown':
      for (let i = 0; i < 12; i++) {
        const a = i * TAU / 12;
        vein(-Math.sin(a) * 17, Math.cos(a) * 17, a, i % 2 ? 7 : 14, 2);
      }
      arc(10, 1, ceramic);
      break;
    case 'okafor-beacon':
      b.cyl(4, 7, 25, 10, ceramic, 0, -6, 0);
      for (const s of sides) {
        b.box(24, .9, 2, gold, s * 13, 1, -2);
        for (let i = 0; i < 4; i++) {
          const x = s * (8 + i * 5.3);
          b.box(4.9, 14, 1.3, basalt, x, 1, -1);
          for (let j = -2; j <= 2; j++) b.box(4, .48, .5, trim, x, 1 + j * 2.5, -.3);
        }
      }
      b.cyl(9, 3, 4, 14, gold, 0, 10, 0);
      b.cyl(.3, .6, 14, 6, trim, 0, 15, 0);
      break;
    case 'eos-rift':
      for (let i = 0; i < 8; i++) {
        const a = i * TAU / 8;
        const g = new THREE.TorusGeometry(18, .88, 6, 24, Math.PI).rotateZ(-Math.PI / 2).rotateY(a);
        b.add(g, i % 2 ? trim : ceramic, { ink: false });
      }
      for (const s of sides) vein(0, s * 20, 0, 8, 3);
      break;
    case 'thalassa-veil':
      for (let i = 0; i < 12; i++) {
        const a = i * TAU / 12;
        const z = 14 * Math.sin(a), x = 14 * Math.cos(a);
        const h = 12 + 9 * (1 + Math.cos(3 * a));
        b.cyl(.63, .14, h, 5, trim, x, 4 - h / 2, z, { ink: false });
        b.add(new THREE.SphereGeometry(1.1, 6, 4).translate(x, 4 - h, z), core, { ink: false });
      }
      b.add(new THREE.SphereGeometry(17, 24, 8, 0, TAU, 0, Math.PI / 2).scale(1,.65,1).translate(0,5,0), ceramic);
      b.cyl(17, 17.8, 1.25, 24, trim, 0, 5, 0);
      b.cyl(16.4, 9.4, 2, 24, basalt, 0, 3, 0);
      break;
    case 'galactic-core':
      for (let i = 0; i < 24; i++) {
        const a = i * TAU / 24;
        const h = i % 3 === 0 ? 16 : 9;
        b.box(3, h, 4, i % 3 === 0 ? gold : ceramic, -Math.sin(a) * 22, Math.cos(a) * 22, 0, { rotZ: a });
      }
      arc(14, .7, trim);
      arc(11, .35, core);
      break;
  }
  const structure = b.finish(frame);
  const heart = new THREE.Mesh(new THREE.OctahedronGeometry(3.6), core);
  heart.scale.y = 1.45;
  heart.position.z = 6;
  heart.layers.set(1);
  frame.add(heart);
  const dial = new THREE.Mesh(new THREE.TorusGeometry(6.5, .28, 5, 6), trim);
  dial.position.copy(heart.position);
  dial.layers.set(1);
  frame.add(dial);

  // When logged the heart unfolds and sends one expanding echo into the belt.
  const wave = new THREE.Mesh(new THREE.RingGeometry(.974, 1, 84), new THREE.MeshBasicMaterial({
    color: sys.tintHex, fog: false, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  }));
  wave.layers.set(1);
  wave.visible = false;
  frame.add(wave);
  const idleColor = new THREE.Color(sys.tintHex), linkedColor = new THREE.Color(0x67ff9a);
  let linked = false, phase = 1;
  return (dt, t, surveyed) => {
    if (linked !== surveyed) {
      linked = surveyed;
      phase = linked ? 0 : 1;
      trim.color.copy(linked ? linkedColor : idleColor);
    }
    heart.rotation.y = t * 1.2;
    heart.scale.y = 1.45 + .17 * Math.sin(t * 3);
    dial.rotation.z = t * (linked ? -.84 : .45);
    structure.rotation.y = Math.sin(t * .32) * .22;
    structure.position.y = Math.sin(t * .83) * .85;
    phase = Math.min(1, phase + dt * .62);
    wave.visible = phase < 1;
    wave.scale.setScalar(8 + phase * 110);
    wave.material.opacity = (1 - phase) * .91;
    dial.scale.setScalar(linked ? 1.5 - .5 * (1 - phase) ** 3 : 1);
  };
}

// A lode is one target and one mesh. A per-face mineral tint survives the
// merge, so spires and cut rock can react to the same moving key light.
function oreMaterial() {
  return new THREE.ShaderMaterial({
    vertexColors: true,
    vertexShader: /* glsl */ `
      varying vec3 stone, n, eye;
      void main() {
        stone = color;
        n = mat3(modelMatrix) * normal;
        vec4 p = modelMatrix * vec4(position, 1.);
        eye = cameraPosition - p.xyz;
        gl_Position = projectionMatrix * viewMatrix * p;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 stone, n, eye;
      void main() {
        vec3 dir = normalize(n);
        float key = dot(dir, normalize(vec3(-.43,.87,.3)));
        float edge = 1. - max(0., dot(dir, normalize(eye)));
        float v = .17 + .27 * step(-.3, key) + .31 * step(.22, key) + .3 * step(.76, key);
        float crystal = step(.65, max(max(stone.r, stone.g), stone.b));
        vec3 base = stone * (v + crystal * .37);
        vec3 rim = vec3(.08, .095, .19) * edge * edge;
        gl_FragColor = vec4(base + rim + crystal * .26 * pow(edge,3.), crystal);
      }
    `,
  });
}

function colorFaces(geo, color, rand, value) {
  const count = geo.attributes.position.count;
  const data = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 3) {
    const tint = rand.range(value, 1);
    for (let j = i; j < i + 3; j++) {
      data[3 * j] = color.r * tint;
      data[3 * j + 1] = color.g * tint;
      data[3 * j + 2] = color.b * tint;
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(data, 3));
  return geo;
}

function lodeGeometry(rand, radius, tint, ore, icy) {
  const base = new THREE.IcosahedronGeometry(radius, 2);
  const vertices = base.attributes.position;
  const shift = rand.range(0, 1000);
  const p = new THREE.Vector3();
  for (let i = 0; i < vertices.count; i++) {
    p.fromBufferAttribute(vertices, i);
    const n = noise2(shift + p.x * 2 / radius, (p.z + .6 * p.y) * 2 / radius);
    p.multiplyScalar(.72 + n * .46);
    vertices.setXYZ(i, p.x, p.y * .84, p.z);
  }
  base.computeVertexNormals();
  const rock = new THREE.Color(0x716286).lerp(new THREE.Color(tint), icy ? .43 : .16);
  const parts = [colorFaces(base, rock, rand, .43)];
  const mineral = new THREE.Color(ore.color);
  const q = new THREE.Quaternion();
  for (let i = 0; i < 7; i++) {
    const angle = i * TAU / 7 + rand.range(-.23, .23);
    p.set(Math.cos(angle), Math.sin(angle), rand.range(-1, 1)).normalize();
    q.setFromUnitVectors(UP, p);
    const length = radius * rand.range(.47, icy ? .93 : .71);
    const width = radius * rand.range(.12, .26);
    const shaft = new THREE.CylinderGeometry(width * .87, width, length * .71, 5, 1, true);
    const tip = new THREE.ConeGeometry(width * .87, length * .29, 5, 1, true);
    shaft.translate(0, radius * .72 + length * .355, 0).applyQuaternion(q);
    tip.translate(0, radius * .72 + length * .855, 0).applyQuaternion(q);
    parts.push(colorFaces(shaft.toNonIndexed(), mineral, rand, .76));
    parts.push(colorFaces(tip.toNonIndexed(), mineral.clone().lerp(new THREE.Color(0xffffff), .41), rand, .8));
  }
  const merged = mergeGeometries(parts);
  for (const g of parts) g.dispose();
  return merged;
}

function asteroid(parent, mesh, pos, ore, radius, spin, mine = false) {
  mesh.position.copy(pos);
  mesh.userData = {
    ore, mine, hp: ore.hp, maxHp: ore.hp, spin, r: radius, cracked: false, hitFlash: 0,
  };
  parent.add(mesh);
  return mesh;
}

function belt(parent, sys, look, target, mines) {
  const rand = rng(look.seed + 52);
  const material = oreMaterial();
  const asteroids = [];
  const side = Math.sign(look.orbit[0]);
  const bonus = Object.keys(ITEMS).filter(id =>
    id !== sys.primaryOre && ['beryl', 'quartz', 'sungold'].includes(id) && sys.resources.includes(ITEMS[id].name));
  const icy = look.world === 'ice';
  const route = new THREE.Line3(HOME, target);
  const nearest = new THREE.Vector3();
  const add = (position, size, id) => {
    const hp = size > 14 ? 5 : icy ? 2 : 3;
    const count = Math.round(size * .72) + 3 * sys.economyTier;
    const ore = {
      name: ITEMS[id].name + (hp === 5 ? ' Motherlode' : ' Cluster'),
      item: id, color: parseInt(ITEMS[id].color.slice(1), 16), hp,
      yield: { [id]: count, ferrite: Math.ceil(count * .44) },
    };
    const body = new THREE.Mesh(lodeGeometry(rand, size, sys.tintHex, ore, icy), material);
    body.rotation.set(rand.range(-.3, .3), rand.range(-.3,.3), rand.range(0, TAU));
    const spin = new THREE.Vector3(rand.range(-.14, .14), rand.range(.04,.15), rand.range(-.11, .11));
    asteroids.push(asteroid(parent, body, position, ore, size * 1.35, spin));
  };

  // An immediately lockable vein, a larger formation to the right or left,
  // then a tilted belt. Keep clear of the approach to the survey instrument.
  add(new THREE.Vector3(-side * 22, 1103, -121), 8, sys.primaryOre);
  add(new THREE.Vector3(side * 96, 1070, -142), 14, sys.primaryOre);
  add(new THREE.Vector3(-side * 93, 1063, -99), 12, bonus[0] ?? sys.primaryOre);
  const count = 14 + sys.economyTier * 3;
  const tilt = look.tilt * .61;
  for (let i = 0; i < 120 && asteroids.length < count; i++) {
    const a = rand.range(0, TAU), d = rand.range(157, 403);
    const pos = new THREE.Vector3(d * Math.cos(a), rand.range(-64,64), d * Math.sin(a))
      .applyAxisAngle(new THREE.Vector3(0, 0, 1), tilt).add(HOME);
    if (route.closestPointToPoint(pos, true, nearest).distanceTo(pos) < 72) continue;
    if (asteroids.some(m => m.position.distanceTo(pos) < 64)) continue;
    if (mines.some(m => m.mesh.position.distanceTo(pos) < 72)) continue;
    const id = bonus.length && rand.chance(.28) ? rand.pick(bonus) : sys.primaryOre;
    add(pos, rand.range(7, 18), id);
  }

  // Mark one off-lane belt asteroid deterministically as a Volatile Deep-Core Lode
  // carrying glowing amber fissure seams that chain-detonate on fracture.
  if (asteroids.length > 3) {
    const vol = asteroids[3];
    vol.userData.volatile = true;
    vol.userData.ore = {
      ...vol.userData.ore,
      name: `Volatile ${vol.userData.ore.name}`,
    };
    const seamMat = new THREE.MeshBasicMaterial({
      color: 0xffa83d,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    const seamGeo = new THREE.TorusGeometry((vol.userData.r || 12) * 0.84, 0.42, 6, 24);
    const seamA = new THREE.Mesh(seamGeo, seamMat);
    const seamB = new THREE.Mesh(seamGeo, seamMat);
    seamB.rotation.x = Math.PI / 2;
    seamA.layers.set(1);
    seamB.layers.set(1);
    vol.add(seamA, seamB);
  }

  // Beyond the flight limit the distant, unmineable gravel is one draw call.
  const backdrop = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1), enamel(0x615673), 530);
  const pivot = new THREE.Object3D();
  for (let i = 0; i < backdrop.count; i++) {
    const a = rand.range(0, TAU), d = rand.range(575, 1020);
    pivot.position.set(d * Math.cos(a), rand.range(-95,95), d * Math.sin(a));
    pivot.rotation.set(rand.next() * TAU, rand.next() * TAU, rand.next() * TAU);
    const size = rand.range(1, 6.5);
    pivot.scale.set(size, size * .8, size * rand.range(.6, 1.8));
    pivot.updateMatrix();
    backdrop.setMatrixAt(i, pivot.matrix);
  }
  backdrop.position.copy(HOME);
  backdrop.rotation.z = tilt;
  backdrop.layers.set(1);
  parent.add(backdrop);
  return asteroids;
}

const MINE_RADIUS = 40;
const SLIPSTREAM_RADIUS = 22;

function buildSlipstreamRings(parent, sys, targetPos) {
  const rings = [];
  const side = Math.sign(targetPos.x - HOME.x) || 1;
  const mat = new THREE.MeshBasicMaterial({
    color: sys.tintHex || 0x7ef6ff,
    transparent: true,
    opacity: 0.74,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  const coreMat = new THREE.MeshBasicMaterial({
    color: 0xffe48f,
    transparent: true,
    opacity: 0.52,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  const outerGeo = new THREE.TorusGeometry(17, 0.55, 6, 36);
  const innerGeo = new THREE.TorusGeometry(12.5, 0.28, 5, 32);
  const lensGeo = new THREE.CircleGeometry(11.8, 24);
  const lensMat = new THREE.MeshBasicMaterial({
    color: sys.tintHex, transparent: true, opacity: 0.16, side: THREE.DoubleSide,
    depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  });
  const offsets = [
    new THREE.Vector3(-side * 78, 22, -96),
    new THREE.Vector3(side * 86, -18, -192),
  ];
  for (let i = 0; i < offsets.length; i++) {
    const g = new THREE.Group();
    const pos = HOME.clone().add(offsets[i]);
    g.position.copy(pos);
    g.lookAt(targetPos);
    const outer = new THREE.Mesh(outerGeo, mat);
    const inner = new THREE.Mesh(innerGeo, coreMat);
    const lens = new THREE.Mesh(lensGeo, lensMat);
    outer.layers.set(1);
    inner.layers.set(1);
    lens.layers.set(1);
    g.add(outer, inner, lens);
    parent.add(g);
    rings.push({ group: g, outer, inner, lens, pos, cooldown: 0, flash: 0 });
  }
  return rings;
}

// A moving perimeter is the actual trigger radius. The core and field go
// dark as soon as the player breaks the mine, including while it recharges.
function sentryMine(parent, pos, tier) {
  const b = new Builder();
  const metal = enamel(0x4f213b), red = light(0xff3649);
  const mesh = new THREE.Group();
  b.add(new THREE.IcosahedronGeometry(4.9), red);
  for (let i = 0; i < 6; i++) {
    const a = i * TAU / 6;
    b.box(3.5, 6.2, 5, metal, -Math.sin(a) * 6, Math.cos(a) * 6, 0, { rotZ: a });
    b.box(1.8, 4.1, 5.3, red, -Math.sin(a) * 8, Math.cos(a) * 8, 0, { rotZ: a });
  }
  b.finish(mesh);
  const line = new THREE.MeshBasicMaterial({
    color: 0xff352a, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false, blending: THREE.AdditiveBlending,
  });
  const frame = new THREE.Mesh(new THREE.TorusGeometry(MINE_RADIUS, .38, 4, 56), line);
  const arc = new THREE.Mesh(frame.geometry, line);
  arc.rotation.y = Math.PI / 2;
  frame.add(arc);
  frame.layers.set(1);
  arc.layers.set(1);
  mesh.add(frame);
  const ore = {
    name: 'Sentry Mine', item: 'sungold', color: 0xff3949, hp: tier + 1,
    yield: { sungold: tier * 3, ferrite: 12 },
  };
  asteroid(parent, mesh, pos, ore, 9.5, new THREE.Vector3(0, 0, .42), true);
  let cooldown = 0;
  return {
    mesh,
    tick(dt, t, d) {
      if (!mesh.visible) {
        cooldown = 0;
        return 0;
      }
      cooldown = Math.max(0, cooldown - dt);
      line.opacity = cooldown > 0 ? .12 : (.42 + .25 * Math.sin(t * 6)) + (d < 76 ? .33 : 0);
      frame.rotation.y = t * .61;
      if (dt <= 0 || d > MINE_RADIUS || cooldown > 0) return 0;
      cooldown = 1.45;
      return tier === 3 ? 38 : 26;
    },
  };
}

export class DeepSpace {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.leave();
  }

  get active() { return this.system !== null; }

  enter(system) {
    const look = SURVEYS[system.id];
    this.leave();
    if (!look) return;
    this.system = system;
    this.scene.add(this.group);
    this.sky = orbitalSky(this.group, system, look);
    const pos = new THREE.Vector3(...look.orbit).add(HOME);
    this.target = { name: look.name, observation: look.observation, reward: look.reward, pos };
    this.moveRelic = relic(this.group, system, pos);
    const tier = system.conflictTier;
    const approach = fraction => HOME.clone().lerp(pos, fraction);
    if (tier > 1) {
      // A direct run clips the red perimeter. Leave the actual approach
      // clear so a well-timed roll can carry the ship past an armed mine.
      const flank = approach(.52).add(new THREE.Vector3(Math.sign(pos.x) * 21, -20, 0));
      this.mines.push(sentryMine(this.group, flank, tier));
      if (tier === 3) {
        for (const side of [-1, 1]) {
          // Keep the inboard wing clear of the first sample's firing cone.
          const guard = approach(.75).add(new THREE.Vector3(side * 62, 36, 0));
          this.mines.push(sentryMine(this.group, guard, tier));
        }
      }
    }
    this.asteroids = belt(this.group, system, look, pos, this.mines);
    for (const m of this.mines) this.asteroids.push(m.mesh);
    this.rings = buildSlipstreamRings(this.group, system, pos);
    this.combat = new SectorCombat(this.group, system, pos);
    this.anomaly = new DeepSpaceAnomaly(this.group, system, { seed: look.seed });
    this.dreadnought = new SectorDreadnought(this.group, system);
    // The relic has a stand-off collision surface, but no ore and no lock.
    this.solids = [...this.asteroids, { position: pos, userData: { r: 27 } }];
    this.update(0, 0, HOME, HOME);
    return this.target;
  }

  resetAsteroids() {
    for (const body of this.asteroids) {
      const data = body.userData;
      data.cracked = false;
      data.hitFlash = data.respawnAt = 0;
      data.hp = data.maxHp;
      body.scale.setScalar(1);
      body.visible = true;
    }
  }

  update(dt, t, eye, ship, { shuttle = null, camera = null, onRingPass = null, onJellyAttune = null, onWormholeSlingshot = null, onSlipstreamRing = null, onBeaconClaim = null } = {}) {
    if (!this.active) return 0;
    this.sky.update(t, eye);
    this.moveRelic(dt, t, this.surveyed);
    if (this.anomaly?.active) {
      this.anomaly.update(dt, t, ship, { onJellyAttune, onWormholeSlingshot, onSlipstreamRing, onBeaconClaim });
    }
    for (const body of this.asteroids) {
      const v = body.userData.spin;
      body.rotation.x += v.x * dt;
      body.rotation.y += v.y * dt;
      body.rotation.z += v.z * dt;
    }
    for (const rg of this.rings) {
      rg.outer.rotation.z = t * 0.65;
      rg.inner.rotation.z = -t * 1.1;
      if (rg.cooldown > 0) rg.cooldown = Math.max(0, rg.cooldown - dt);
      if (rg.flash > 0) {
        rg.flash = Math.max(0, rg.flash - dt * 2.2);
        rg.group.scale.setScalar(1 + rg.flash * 0.32);
      } else {
        rg.group.scale.setScalar(1);
      }
      if (dt > 0 && rg.cooldown <= 0 && ship.distanceTo(rg.pos) < SLIPSTREAM_RADIUS) {
        rg.cooldown = 4.5;
        rg.flash = 1;
        onRingPass?.(rg);
      }
    }
    let hit = 0;
    this.warning = '';
    for (const m of this.mines) {
      const d = ship.distanceTo(m.mesh.position);
      if (d < 90 && m.mesh.visible) this.warning = 'Sentry mine · Fire or roll';
      hit = Math.max(hit, m.tick(dt, t, d));
    }
    if (this.combat) {
      const combatHit = this.combat.update(dt, t, ship, { shuttle, camera });
      if (combatHit > 0) hit = Math.max(hit, combatHit);
      if (!this.warning && this.combat.warning) this.warning = this.combat.warning;
    }
    if (this.dreadnought?.active) {
      const dreadHit = this.dreadnought.update(dt, t, ship, { shuttle, camera });
      if (dreadHit > 0) hit = Math.max(hit, dreadHit);
      if (!this.warning && this.dreadnought.warning) this.warning = this.dreadnought.warning;
    }
    return hit;
  }

  leave() {
    this.group.removeFromParent();
    const dispose = new Set();
    this.group.traverse(o => {
      if (o.geometry) dispose.add(o.geometry);
      if (o.material) dispose.add(o.material);
      if (o.isInstancedMesh) dispose.add(o);
    });
    for (const asset of dispose) asset.dispose();
    this.group.clear();
    this.sky?.dispose();
    this.system = this.target = this.sky = this.moveRelic = this.combat = this.anomaly = this.dreadnought = null;
    this.asteroids = [];
    this.solids = [];
    this.mines = [];
    this.rings = [];
    this.surveyed = false;
    this.warning = '';
  }
}
