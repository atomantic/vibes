// Pure-Node unit tests for idle dirty-flag gating, pooled ExoFx scratch vectors,
// and indoor/distance/zoom-scaled culling in SerathBiomes and FrontierWonders.
import assert from 'node:assert/strict';
import { registerThreeLoader, mockLocalStorage } from './helpers.mjs';

registerThreeLoader();
mockLocalStorage();
globalThis.matchMedia ??= () => ({ matches: false });
const THREE = await import('three');
const { Codex } = await import('../src/codex.js');
const { Pack } = await import('../src/inventory.js');
const { Deposits } = await import('../src/deposits.js');
const { Wardens } = await import('../src/wardens.js');
const { ExoFx } = await import('../src/exoFx.js');
const { Gear } = await import('../src/gear.js');
const { SerathBiomes } = await import('../src/biomes.js');
const { FrontierWonders } = await import('../src/geysers.js');
const { GEYSER_SITES } = await import('../src/worldData.js');
const { clamp, cameraZoomScale, inEffectRange } = await import('../src/util.js');

const DT = 1 / 60;

// Instrument an InstancedMesh to count setMatrixAt writes and instanceMatrix uploads.
function instrumentMesh(mesh) {
  let writes = 0;
  let uploads = 0;
  const origSetMatrixAt = mesh.setMatrixAt.bind(mesh);
  mesh.setMatrixAt = (idx, mat) => {
    writes++;
    return origSetMatrixAt(idx, mat);
  };
  const attr = mesh.instanceMatrix;
  let version = attr.version;
  Object.defineProperty(attr, 'needsUpdate', {
    configurable: true,
    set(val) {
      if (val) {
        uploads++;
        version++;
      }
    },
    get() {
      return false;
    },
  });
  Object.defineProperty(attr, 'version', {
    configurable: true,
    get() { return version; },
    set(v) { version = v; },
  });
  return {
    get writes() { return writes; },
    get uploads() { return uploads; },
    reset() { writes = 0; uploads = 0; },
  };
}

// 1. Shared distance/zoom/hysteresis helper (cameraZoomScale & inEffectRange)
{
  const cam = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 1000);
  assert.equal(cameraZoomScale(null), 1);
  assert.equal(cameraZoomScale(cam), 1, 'default 70 deg FOV has zoom scale 1');
  cam.fov = 35;
  cam.updateProjectionMatrix();
  assert.ok(cameraZoomScale(cam) > 2.1, 'narrow FOV increases zoom scale');

  const target = { x: 100, y: 0, z: 0 };
  assert.equal(inEffectRange({ x: 100, y: 0, z: 0 }, target, { enter: 10, exit: 20, outdoors: false }), false, 'indoors always false');
  assert.equal(inEffectRange(null, target, { enter: 10, exit: 20, outdoors: true }), true, 'null anchor defaults active outdoors');
  assert.equal(inEffectRange({ x: 85, y: 0, z: 0 }, target, { enter: 10, exit: 20, active: false, outdoors: true }), false, 'outside enter radius when inactive');
  assert.equal(inEffectRange({ x: 85, y: 0, z: 0 }, target, { enter: 10, exit: 20, active: true, outdoors: true }), true, 'inside exit radius when active (hysteresis)');
  assert.equal(inEffectRange({ x: 79, y: 0, z: 0 }, target, { enter: 10, exit: 20, active: true, outdoors: true }), false, 'outside exit radius turns off');
  assert.equal(inEffectRange({ x: 85, y: 0, z: 0 }, target, { enter: 10, exit: 20, active: false, outdoors: true, zoom: 2 }), true, 'zoom scales enter radius');
}

// 2. ExoFx dirty-flag gating: 0 writes/uploads when idle, uploads only on active frames + single expiry transition frame
{
  const fx = new ExoFx(new THREE.Scene());
  const m = instrumentMesh(fx.mesh);

  // Idle from start
  for (let i = 0; i < 10; i++) fx.update(DT, { visible: true });
  assert.equal(m.writes, 0, 'ExoFx writes 0 matrices when idle');
  assert.equal(m.uploads, 0, 'ExoFx triggers 0 GPU uploads when idle');

  // Spawn a single short-lived particle via triggerDash and step until expiry
  fx.triggerDash(new THREE.Vector3(1, 2, 3), 0, -1);
  // Active frame
  fx.update(0.1, { visible: true });
  assert.equal(m.uploads, 1, 'active frame uploads once');
  assert.ok(fx.mesh.count > 0);

  // Advance until the single transition frame where all particles expire
  m.reset();
  let transitionUploads = 0;
  let postExpiryUploads = 0;
  for (let i = 0; i < 20; i++) {
    const beforeCount = fx.mesh.count;
    const beforeUploads = m.uploads;
    fx.update(0.1, { visible: true });
    const delta = m.uploads - beforeUploads;
    if (beforeCount > 0 && fx.mesh.count === 0) {
      transitionUploads += delta;
    } else if (beforeCount === 0) {
      postExpiryUploads += delta;
    }
  }
  assert.equal(transitionUploads, 1, 'ExoFx uploads once on the single transition frame when last particle expires');
  assert.equal(postExpiryUploads, 0, 'ExoFx performs 0 uploads on subsequent idle frames');

  // reset() clears active state so subsequent idle frames perform 0 uploads
  fx.triggerDash(new THREE.Vector3(), 1, 0);
  fx.update(DT, { visible: true });
  fx.reset();
  m.reset();
  for (let i = 0; i < 5; i++) fx.update(DT, { visible: true });
  assert.equal(m.writes, 0, 'ExoFx writes 0 matrices after reset()');
  assert.equal(m.uploads, 0, 'ExoFx triggers 0 uploads after reset()');
}

// 3. ExoFx zero temporary THREE.Vector3 allocations & identical particle positions/velocities
{
  for (const name of ['triggerDash', 'triggerSlam', 'update']) {
    const src = ExoFx.prototype[name].toString();
    assert.ok(!/new\s+THREE\.Vector3/.test(src), `ExoFx.${name} must not allocate new THREE.Vector3`);
  }

  const fx = new ExoFx(new THREE.Scene());
  const pos = new THREE.Vector3(3.5, 1.2, -7.4);
  const dirX = 0.6, dirZ = -0.8;

  // Verify triggerDash positions and velocities
  fx.triggerDash(pos, dirX, dirZ);
  for (let i = 0; i < 16; i++) {
    const spread = (i / 16) * Math.PI * 2;
    const r = 0.35 + (i % 3) * 0.16;
    const p = fx.particles[i];
    assert.ok(Math.abs(p.pos.x - (pos.x - dirX * 0.4 + Math.cos(spread) * r)) < 1e-12);
    assert.ok(Math.abs(p.pos.y - (pos.y + 0.9 + ((i % 5) - 2) * 0.14)) < 1e-12);
    assert.ok(Math.abs(p.pos.z - (pos.z - dirZ * 0.4 + Math.sin(spread) * r)) < 1e-12);
    assert.ok(Math.abs(p.vel.x - (-dirX * (6 + (i % 4) * 2.2) + Math.cos(spread) * 2.2)) < 1e-12);
    assert.ok(Math.abs(p.vel.y - (0.5 + (i % 3) * 0.5)) < 1e-12);
    assert.ok(Math.abs(p.vel.z - (-dirZ * (6 + (i % 4) * 2.2) + Math.sin(spread) * 2.2)) < 1e-12);
  }

  // Verify triggerSlam positions and velocities
  fx.reset();
  fx._cursor = 0;
  const power = 1.2;
  const slamCount = Math.min(36, Math.round(20 + power * 10));
  fx.triggerSlam(pos, power);
  for (let i = 0; i < slamCount; i++) {
    const a = (i / slamCount) * Math.PI * 2 + (i % 3) * 0.11;
    const ring = 0.6 + (i % 4) * 0.35;
    const out = (5.5 + (i % 5) * 1.6) * clamp(power, 0.7, 1.5);
    const p = fx.particles[i];
    assert.ok(Math.abs(p.pos.x - (pos.x + Math.cos(a) * ring)) < 1e-12);
    assert.ok(Math.abs(p.pos.y - (pos.y + 0.2)) < 1e-12);
    assert.ok(Math.abs(p.pos.z - (pos.z + Math.sin(a) * ring)) < 1e-12);
    assert.ok(Math.abs(p.vel.x - Math.cos(a) * out) < 1e-12);
    assert.ok(Math.abs(p.vel.y - (3.2 + (i % 4) * 1.4)) < 1e-12);
    assert.ok(Math.abs(p.vel.z - Math.sin(a) * out) < 1e-12);
  }

  // Verify slide wake emission (dt=0.032 triggers 1 slide emission, then steps it by dt)
  fx.reset();
  fx._cursor = 0;
  const vel = new THREE.Vector3(4, 0, -10);
  fx.update(0.032, { visible: true, pos, vel, sliding: true, jetting: false });
  {
    const p = fx.particles[0];
    const side = 0.36;
    const expVx = -vel.x * 0.28 + side * 2.5;
    const expVy = 1.4 - 5.5 * 0.032;
    const expVz = -vel.z * 0.28;
    assert.ok(Math.abs(p.vel.x - expVx) < 1e-12);
    assert.ok(Math.abs(p.vel.y - expVy) < 1e-12);
    assert.ok(Math.abs(p.vel.z - expVz) < 1e-12);
    assert.ok(Math.abs(p.pos.x - (pos.x + side + expVx * 0.032)) < 1e-12);
    assert.ok(Math.abs(p.pos.y - (pos.y + 0.16 + expVy * 0.032)) < 1e-12);
    assert.ok(Math.abs(p.pos.z - (pos.z - 0.25 + expVz * 0.032)) < 1e-12);
  }

  // Verify jetpack wake emission (dt=0.04 triggers 1 jet emission, then steps it by dt)
  fx.reset();
  fx._cursor = 0;
  fx.update(0.04, { visible: true, pos, vel, sliding: false, jetting: true });
  {
    const p = fx.particles[0];
    const expVx = 1.2;
    const expVy = -5.5 - 2 * 0.04;
    const expVz = 0;
    assert.ok(Math.abs(p.vel.x - expVx) < 1e-12);
    assert.ok(Math.abs(p.vel.y - expVy) < 1e-12);
    assert.ok(Math.abs(p.vel.z - expVz) < 1e-12);
    assert.ok(Math.abs(p.pos.x - (pos.x + 0.28 + expVx * 0.04)) < 1e-12);
    assert.ok(Math.abs(p.pos.y - (pos.y + 0.55 + expVy * 0.04)) < 1e-12);
    assert.ok(Math.abs(p.pos.z - (pos.z + expVz * 0.04)) < 1e-12);
  }
}

// 4. Gear._stepBits dirty-flag gating: 0 writes/uploads when idle, uploads on active frames + single expiry transition frame
{
  const g = Object.create(Gear.prototype);
  const bitMesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1, 0), new THREE.MeshBasicMaterial(), 140);
  bitMesh.count = 0;
  Object.assign(g, {
    bits: Array.from({ length: 140 }, () => ({ life: 0, span: 1, size: 0.1, home: false, pos: new THREE.Vector3(), vel: new THREE.Vector3() })),
    bitMesh,
    _bit: 0,
    _bitsActive: false,
    controls: { pos: new THREE.Vector3(0, 0, 0) },
    camera: { position: new THREE.Vector3(0, 1.6, 5) },
    _v: new THREE.Vector3(),
    _m: new THREE.Matrix4(),
    _s: new THREE.Vector3(),
  });
  for (let i = 0; i < 140; i++) bitMesh.setColorAt(i, new THREE.Color(0xffffff));

  const m = instrumentMesh(bitMesh);

  // Idle frames: 0 writes, 0 uploads
  for (let i = 0; i < 10; i++) g._stepBits(DT);
  assert.equal(m.writes, 0, 'Gear._stepBits writes 0 matrices when idle');
  assert.equal(m.uploads, 0, 'Gear._stepBits triggers 0 GPU uploads when idle');

  // Burst 4 bits and step through active -> single transition -> idle
  g._burst(new THREE.Vector3(1, 1, 1), new THREE.Color(0x8ef4ff), 4);
  g._stepBits(0.05);
  assert.equal(m.uploads, 1, 'Gear._stepBits uploads on active frame');
  assert.equal(bitMesh.count, 140);

  m.reset();
  let transitionUploads = 0;
  let postExpiryUploads = 0;
  for (let i = 0; i < 20; i++) {
    const beforeCount = bitMesh.count;
    const beforeUploads = m.uploads;
    g._stepBits(0.1);
    const delta = m.uploads - beforeUploads;
    if (beforeCount > 0 && bitMesh.count === 0) {
      transitionUploads += delta;
    } else if (beforeCount === 0) {
      postExpiryUploads += delta;
    }
  }
  assert.equal(transitionUploads, 1, 'Gear._stepBits uploads once on the single transition frame when last bit expires');
  assert.equal(postExpiryUploads, 0, 'Gear._stepBits performs 0 uploads on subsequent idle frames');
}

// 4b. Real Gear.update hidden->visible regression: bits age out while hidden with 0 matrix writes/uploads
{
  const mats = {};
  for (const key of ['shipHullDark', 'rust', 'suitWhite', 'screenBody', 'dark', 'shipTeal', 'hullDark', 'crystalCyan', 'hull', 'wall2', 'frame', 'sungold', 'rock']) {
    mats[key] = new THREE.MeshBasicMaterial();
  }
  const scene = new THREE.Scene(), ground = () => 0;
  const outside = { crystals: [], boulders: [], blockers: [], mesaTop: () => undefined };
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 300);
  camera.position.set(0, 4, 0);
  const controls = { pos: new THREE.Vector3(0, 2, 0), tether: null, trigger: false };
  const codex = new Codex({ persist: false }), pack = new Pack(codex);
  const deposits = new Deposits(scene, { mats, outside, ground });
  const wardens = new Wardens(scene, { mats, surfaceAt: ground, on: { down() {} } });
  const gear = new Gear(scene, {
    pack, camera, controls, outside, ground, mats, deposits, wardens,
    hud: { frameGain() {}, refresh() {}, gain() {}, hitMark() {}, update() {}, hurt() {} },
    sound: { play() {} }, flash() {},
    on: { haptic() {}, opened() {}, milestone() {} },
  });
  const m = instrumentMesh(gear.bitMesh);

  // Spawn 4 homing mining/impact bits (max lifespan 1.1s), render once visible, then hide for 2.0s (20 * 0.1s)
  gear._burst(new THREE.Vector3(10, 2, 10), new THREE.Color(0x8ef4ff), 4, true);
  gear.update(0.05, 0.05, { allowed: true, visible: true, paused: false, assist: false });
  assert.equal(gear.bitMesh.visible, true);
  assert.equal(gear.bitMesh.count, 140);
  assert.equal(m.uploads, 1);

  m.reset();
  for (let i = 0; i < 20; i++) {
    gear.update(0.1, 0.15 + i * 0.1, { allowed: false, visible: false, paused: false, assist: false });
  }
  assert.equal(gear.bitMesh.visible, false, 'bitMesh stays hidden while visible=false');
  assert.equal(gear.bits.filter((b) => b.life > 0).length, 0, 'all 4 bits expire after 2s of hidden unpaused updates');
  assert.equal(gear.bitMesh.count, 0, 'bitMesh.count clears to 0 once hidden bits expire');
  assert.equal(gear._bitsActive, false, '_bitsActive clears once hidden bits expire');
  assert.equal(m.writes, 0, 'hidden bit aging writes 0 matrices');
  assert.equal(m.uploads, 0, 'hidden bit aging triggers 0 GPU uploads');

  // Returning to visible must not pop stale particles back into view or trigger an upload
  gear.update(0.05, 2.5, { allowed: true, visible: true, paused: false, assist: false });
  assert.equal(gear.bitMesh.visible, true);
  assert.equal(gear.bitMesh.count, 0, 'no stale particles pop back into view on hidden->visible transition');
  assert.equal(m.writes, 0, 'expired bits write 0 matrices on return to visibility');
  assert.equal(m.uploads, 0, 'expired bits trigger 0 uploads on return to visibility');

  // Partial hidden aging: bits still live after 0.3s hidden resume with aged lifetimes on visible=true
  gear._burst(new THREE.Vector3(15, 2, 15), new THREE.Color(0x8ef4ff), 4, true);
  m.reset();
  for (let i = 0; i < 3; i++) {
    gear.update(0.1, 3.0 + i * 0.1, { allowed: false, visible: false, paused: false, assist: false });
  }
  const liveAfterShortHide = gear.bits.filter((b) => b.life > 0);
  assert.equal(liveAfterShortHide.length, 4, 'bits remain live after 0.3s hidden');
  assert.ok(liveAfterShortHide.every((b) => b.life <= 0.8 + 1e-6), 'bit lifetimes advance while hidden');
  assert.equal(m.writes, 0, 'short hidden aging writes 0 matrices');
  assert.equal(m.uploads, 0, 'short hidden aging triggers 0 GPU uploads');

  // Paused while hidden does not advance lifetimes or upload matrices
  const livesBeforePause = liveAfterShortHide.map((b) => b.life);
  gear.update(0.5, 3.5, { allowed: false, visible: false, paused: true, assist: false });
  assert.deepEqual(liveAfterShortHide.map((b) => b.life), livesBeforePause, 'paused hidden update freezes bit lifetimes');
  assert.equal(m.writes, 0);
  assert.equal(m.uploads, 0);

  // Returning to visible uploads fresh matrices for remaining live bits
  gear.update(0.05, 3.55, { allowed: true, visible: true, paused: false, assist: false });
  assert.equal(gear.bitMesh.visible, true);
  assert.equal(gear.bitMesh.count, 140);
  assert.equal(m.uploads, 1, 'remaining live bits upload fresh matrices on hidden->visible transition');
}

// 5. SerathBiomes indoor gating, distance hysteresis, FOV zoom scaling, and bloom expiry while culled
{
  const cam = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 1000);
  cam.position.set(0, 2, 0);
  const biomes = new SerathBiomes(new THREE.Scene(), { camera: cam, ground: () => 0 });
  const smokeM = instrumentMesh(biomes.smokeMesh);
  const sporeM = instrumentMesh(biomes.sporeMesh);
  const sparkM = instrumentMesh(biomes.sparks);
  const mothM = instrumentMesh(biomes.moths);

  // Indoors at station origin (pre- and post-groundLink): 0 writes & 0 uploads
  for (const link of [false, true]) {
    biomes.groundLink = link;
    for (let i = 0; i < 10; i++) biomes.update(DT, i * DT + 0.3, true, 0.3, false);
  }
  assert.equal(smokeM.writes + sporeM.writes + sparkM.writes + mothM.writes, 0, 'SerathBiomes writes 0 matrices indoors');
  assert.equal(smokeM.uploads + sporeM.uploads + sparkM.uploads + mothM.uploads, 0, 'SerathBiomes triggers 0 uploads indoors');
  assert.equal(biomes.smokeMesh.visible, false);
  assert.equal(biomes.sporeMesh.visible, false);
  assert.equal(biomes.sparks.visible, false);
  assert.equal(biomes.moths.visible, false);

  // Outdoors at station origin (135.8m from grove, 161.2m from wreck): still culled
  biomes.groundLink = false;
  biomes.update(DT, 0.3, true, 0.3, true);
  assert.equal(smokeM.uploads + sporeM.uploads + sparkM.uploads + mothM.uploads, 0, 'SerathBiomes culls distant landmarks outdoors');

  // Zoomed visor (FOV 30 deg -> zoom > 2.6) from station origin activates distant smoke & spores
  cam.fov = 30;
  cam.updateProjectionMatrix();
  biomes.update(DT, 0.3, true, 0.3, true);
  assert.ok(smokeM.uploads === 1 && sporeM.uploads === 1 && sparkM.uploads === 1, 'FOV zoom activates distant biome effects');
  cam.fov = 70;
  cam.updateProjectionMatrix();
  biomes.update(DT, 0.35, true, 0.3, true);

  // Approach Fungal Grove: resumes spore uploads & hysteresis keeps them active between enter (105) and exit (118)
  sporeM.reset();
  cam.position.set(biomes.groveCenter.x + 100, biomes.groveCenter.y, biomes.groveCenter.z);
  biomes.update(DT, 1.0, true, 0.3, true);
  assert.equal(sporeM.uploads, 1, 'spores activate inside enter radius');
  assert.equal(biomes.sporeMesh.visible, true);

  cam.position.set(biomes.groveCenter.x + 112, biomes.groveCenter.y, biomes.groveCenter.z);
  biomes.update(DT, 1.1, true, 0.3, true);
  assert.equal(sporeM.uploads, 2, 'spores remain active in hysteresis band (105..118m)');

  cam.position.set(biomes.groveCenter.x + 125, biomes.groveCenter.y, biomes.groveCenter.z);
  biomes.update(DT, 1.2, true, 0.3, true);
  assert.equal(sporeM.uploads, 2, 'spores stop uploading beyond exit radius');
  assert.equal(biomes.sporeMesh.visible, false);

  // Fungal cap bloom expires cleanly even while indoors/culled without uploading spore matrices
  const cap = biomes.obstacles.find((o) => o.fungal === 'cap');
  assert.ok(biomes.pulseCap(cap, { x: cap.x, y: cap.y1, z: cap.z }));
  sporeM.reset();
  cam.position.set(0, 2, 0);
  biomes.update(0.2, 2.0, true, 0.3, false);
  const color = new THREE.Color();
  biomes.groveParts[1][0].getColorAt(cap.mushroom, color);
  assert.ok(color.g > 1, 'cap glow is active mid-bloom while culled');
  biomes.update(1.0, 3.0, true, 0.3, false);
  biomes.groveParts[1][0].getColorAt(cap.mushroom, color);
  assert.equal(color.g, 1, 'cap glow resets cleanly when bloom expires while culled');
  assert.equal(biomes._blooms.size, 0, 'expired bloom is removed while culled');
  assert.equal(sporeM.writes, 0, 'expiring bloom while culled writes 0 spore matrices');
  assert.equal(sporeM.uploads, 0, 'expiring bloom while culled triggers 0 spore uploads');
}

// 6. FrontierWonders indoor gating, distance hysteresis, FOV zoom, and launch preservation
{
  const mat = () => new THREE.MeshBasicMaterial();
  const mats = {
    rock: mat(), mesa: mat(), dark: mat(), shipHullDark: mat(), hullDark: mat(),
    frame: mat(), screenBody: mat(), redLamp: mat(), crystal: mat(), crystalCyan: mat(),
  };
  const fw = new FrontierWonders(new THREE.Scene(), { mats, ground: () => 0 });
  const plumeM = instrumentMesh(fw.plumeMesh);
  const cam = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 1000);

  // Indoors at station origin: 0 writes & 0 uploads
  cam.position.set(0, 2, 0);
  for (let i = 0; i < 10; i++) fw.update(DT, i * DT, { visible: true, outdoors: false, camera: cam });
  assert.equal(plumeM.writes, 0, 'FrontierWonders writes 0 plume matrices indoors');
  assert.equal(plumeM.uploads, 0, 'FrontierWonders triggers 0 plume uploads indoors');
  assert.equal(fw.plumeMesh.visible, false);

  // Outdoors far from all 5 geysers: 0 writes & 0 uploads
  cam.position.set(0, 2, 200);
  fw.update(DT, 1.0, { visible: true, outdoors: true, camera: cam });
  assert.equal(plumeM.writes, 0, 'FrontierWonders writes 0 plume matrices when all geysers are far');
  assert.equal(plumeM.uploads, 0, 'FrontierWonders triggers 0 plume uploads when all geysers are far');

  // Even when camera is far, player & rover updraft launches still trigger outdoors!
  const g0 = GEYSER_SITES[0];
  const controls = {
    mode: 'walk', exoAllowed: true, grounded: true, sliding: false, slamming: false,
    pos: new THREE.Vector3(g0.x, 0.2, g0.z),
    vy: 0, jetPower: 1, jetFlight: false, jetArm: 0, jetFuel: 0.2,
    dashCharges: 0, dashMax: 2, fovKick: 0,
  };
  let launched = 0;
  fw.update(DT, 1.1, { visible: true, outdoors: true, camera: cam, controls, onLaunch: () => launched++ });
  assert.equal(launched, 1, 'player updraft launch triggers outdoors even when camera is far');
  assert.equal(plumeM.uploads, 0, 'plumes remain culled when camera is far');

  // Rover launch also triggers outdoors
  fw.reset();
  const rover = { x: g0.x, z: g0.z, airY: 0, airborne: false, vy: 0, jumpFlare: 0, surge() {} };
  let roverLaunched = 0;
  fw.update(DT, 1.2, {
    visible: true,
    outdoors: true,
    camera: cam,
    controls: { mode: 'drive' },
    rover,
    onRoverLaunch: () => roverLaunched++,
  });
  assert.equal(roverLaunched, 1, 'rover updraft launch triggers outdoors');

  // Approaching geyser resumes plume uploads & hysteresis holds between 115m and 130m
  cam.position.set(g0.x, 2, g0.z + 110);
  fw.update(DT, 1.3, { visible: true, outdoors: true, camera: cam });
  assert.equal(plumeM.uploads, 1, 'plumes activate inside enter radius');
  assert.equal(fw.plumeMesh.visible, true);

  cam.position.set(g0.x, 2, g0.z + 122);
  fw.update(DT, 1.4, { visible: true, outdoors: true, camera: cam });
  assert.equal(plumeM.uploads, 2, 'plumes stay active in hysteresis band (115..130m)');

  cam.position.set(g0.x, 2, g0.z + 135);
  fw.update(DT, 1.5, { visible: true, outdoors: true, camera: cam });
  assert.equal(plumeM.uploads, 2, 'plumes stop uploading beyond exit radius');
  assert.equal(fw.plumeMesh.visible, false);

  // Visor zoom activates plumes from beyond base enter radius
  cam.fov = 30;
  cam.updateProjectionMatrix();
  fw.update(DT, 1.6, { visible: true, outdoors: true, camera: cam });
  assert.equal(plumeM.uploads, 3, 'FOV zoom activates distant geyser plumes');
}

console.log('idlePools: dirty-flags, pooled vectors, and distance culling passed');
