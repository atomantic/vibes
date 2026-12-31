import * as THREE from 'three';
import { cameraZoomScale, noise2, rng as makeRng } from './util.js';

const ASTEROID_FAR_STEP = 1 / 15 - 1e-4;
const ASTEROID_OFF_STEP = 1 / 6 - 1e-4;
const ASTEROID_NEAR_DIST = 360;

const _frustum = new THREE.Frustum();
const _projScreen = new THREE.Matrix4();
const _boundSphere = new THREE.Sphere();
const _camPos = new THREE.Vector3();

function rock(r, radius, detail, index) {
  let g = new THREE.IcosahedronGeometry(radius, detail);
  if (g.index) g = g.toNonIndexed();
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = noise2(v.x * 0.9 / radius + index * 11.3, v.z * 0.9 / radius + v.y * 0.5 / radius + index * 7.1);
    v.multiplyScalar(1 + (n - 0.5) * 0.7);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  if (r) g.scale(r.range(0.7, 1.4), r.range(0.6, 1.2), r.range(0.7, 1.4));
  g.computeVertexNormals();
  return g;
}

const ORE_SPECS = [
  { item: 'quartz', name: 'Lilac Quartz Asteroid', color: 0xffa6e6, hp: 3, yield: { quartz: 12, ferrite: 6 } },
  { item: 'beryl', name: 'Cyan Beryl Asteroid', color: 0x9df3ff, hp: 3, yield: { beryl: 12, ferrite: 6 } },
  { item: 'quartz', name: 'Lilac Quartz Asteroid', color: 0xffa6e6, hp: 3, yield: { quartz: 12, ferrite: 6 } },
  { item: 'sungold', name: 'Sungold Vein Asteroid', color: 0xffc94d, hp: 4, yield: { sungold: 10, ferrite: 8 } },
  { item: 'beryl', name: 'Cyan Beryl Asteroid', color: 0x9df3ff, hp: 3, yield: { beryl: 12, ferrite: 6 } },
];

// Asteroid belt above the planet, plus a derelict relay. Returns the asteroid
// entries (each with userData.r for collisions and a slow spin), plus glowing
// crystalline ore asteroids that the Ibis-7 pulse cannon can harvest in orbit.
export function buildSpace(scene, { mats, rng: r, floor = 480, ceiling = 1000 }) {
  const group = new THREE.Group();
  const asteroids = [];
  const crystalAsteroids = [];
  const oreRng = makeRng(4409);
  const shardMat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
  const spireGeo = new THREE.ConeGeometry(0.28, 1.0, 5);
  spireGeo.translate(0, 0.45, 0);
  const up = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();
  const tmpPos = new THREE.Vector3();
  const tmpScale = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpMat = new THREE.Matrix4();
  const tmpParentMat = new THREE.Matrix4();
  const tmpColor = new THREE.Color();
  const identityQuat = new THREE.Quaternion();
  const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);

  // Shared procedural rock geometry pool: 4 medium variants (detail 1) and
  // 2 large variants (detail 2), stretched per-instance by each asteroid's
  // radius and per-asteroid RNG axis scale.
  const MEDIUM_VARIANTS = 4;
  const LARGE_VARIANTS = 2;
  const mediumGeos = Array.from({ length: MEDIUM_VARIANTS }, (_, v) => rock(null, 1, 1, v));
  const largeGeos = Array.from({ length: LARGE_VARIANTS }, (_, v) => rock(null, 1, 2, 100 + v));
  const mediumBuckets = Array.from({ length: MEDIUM_VARIANTS }, () => []);
  const largeBuckets = Array.from({ length: LARGE_VARIANTS }, () => []);
  const asteroidRecords = [];
  const recordByProxy = new Map();
  const spireEntries = [];

  let oreIdx = 0;
  let mediumCount = 0;
  let largeCount = 0;
  const add = (radius, detail, x, y, z, i, allowCrystal = false) => {
    // Preserve exact shared-RNG draw order from rock(r, ...) before rotation/spin.
    const sx = r.range(0.7, 1.4);
    const sy = r.range(0.6, 1.2);
    const sz = r.range(0.7, 1.4);
    const proxy = {
      position: new THREE.Vector3(x, y, z),
      rotation: new THREE.Euler(r.range(0, 6), r.range(0, 6), r.range(0, 6)),
      scale: new THREE.Vector3(1, 1, 1),
      visible: true,
      userData: {
        r: radius * 1.3,
        spin: new THREE.Vector3(r.range(-0.1, 0.1), r.range(-0.1, 0.1), r.range(-0.1, 0.1)),
        cracked: false,
        hitFlash: 0,
        ore: null,
        hp: 2,
        maxHp: 2,
      },
    };
    const baseScale = new THREE.Vector3(radius * sx, radius * sy, radius * sz);
    const rec = {
      proxy,
      baseScale,
      boundRadius: Math.max(baseScale.x, baseScale.y, baseScale.z) * 1.4,
      batch: null,
      batchIdx: -1,
      instanceId: -1,
      spires: null,
      wasHidden: false,
      dirty: false,
      accumDt: 0,
      inView: true,
      lastPosX: x,
      lastPosY: y,
      lastPosZ: z,
      lastRotX: proxy.rotation.x,
      lastRotY: proxy.rotation.y,
      lastRotZ: proxy.rotation.z,
      lastScaleX: 1,
      lastScaleY: 1,
      lastScaleZ: 1,
    };
    if (detail <= 1) {
      const b = mediumCount++ % MEDIUM_VARIANTS;
      rec.instanceId = mediumBuckets[b].length;
      mediumBuckets[b].push(rec);
    } else {
      const b = largeCount++ % LARGE_VARIANTS;
      rec.instanceId = largeBuckets[b].length;
      largeBuckets[b].push(rec);
    }
    if (allowCrystal && i % 4 === 0) {
      const spec = ORE_SPECS[oreIdx++ % ORE_SPECS.length];
      proxy.userData.ore = spec;
      proxy.userData.hp = spec.hp;
      proxy.userData.maxHp = spec.hp;
      proxy.userData.spireCount = 4;
      const spires = [];
      for (let k = 0; k < 4; k++) {
        const theta = (k / 4) * Math.PI * 2 + oreRng.range(-0.3, 0.3);
        const phi = oreRng.range(-0.7, 0.7);
        dir.set(Math.cos(theta) * Math.cos(phi), Math.sin(phi), Math.sin(theta) * Math.cos(phi)).normalize();
        const localMatrix = new THREE.Matrix4().compose(
          tmpPos.copy(dir).multiplyScalar(radius * 0.72),
          tmpQuat.setFromUnitVectors(up, dir),
          tmpScale.setScalar(radius * oreRng.range(0.55, 0.9)),
        );
        const index = spireEntries.length;
        spireEntries.push({ color: spec.color });
        spires.push({ index, localMatrix });
      }
      rec.spires = spires;
      rec.boundRadius = Math.max(rec.boundRadius, radius * 1.8);
      crystalAsteroids.push(proxy);
    }
    asteroidRecords.push(rec);
    recordByProxy.set(proxy, rec);
    asteroids.push(proxy);
  };
  for (let i = 0; i < 70; i++) {
    const a = r.range(0, Math.PI * 2), d = r.range(80, 700);
    add(r.range(5, 22), 1, Math.cos(a) * d, r.range(floor, ceiling), Math.sin(a) * d, i, true);
  }
  for (let i = 0; i < 8; i++) {
    const a = r.range(0, Math.PI * 2), d = r.range(200, 650);
    add(r.range(40, 85), 2, Math.cos(a) * d, r.range(floor + 100, ceiling), Math.sin(a) * d, 100 + i, false);
  }
  // derelict relay: a drum with solar panels and a blinking lamp
  const relay = new THREE.Group();
  relay.add(new THREE.Mesh(new THREE.CylinderGeometry(4, 4, 12, 12), mats.hullDark));
  for (const s of [-1, 1]) {
    const panel = new THREE.Mesh(new THREE.BoxGeometry(0.3, 6, 22), mats.screenBody);
    panel.position.set(s * 14, 0, 0);
    relay.add(panel);
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 10, 8), mats.frame);
    arm.rotation.z = Math.PI / 2;
    arm.position.set(s * 8, 0, 0);
    relay.add(arm);
  }
  // The lamp breathes (blinks) while the relay is down — transparency is what
  // lets the live loop drive its opacity. The screens read R4 as SOS until
  // the black-box telemetry is recovered (the lamp then turns cyan and still
  // blinks, so the derelict reads as a live beacon, not a crashed hulk).
  const lampMat = mats.redLamp.clone();
  lampMat.transparent = true;
  const lamp = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.1, 1.1), lampMat);
  lamp.position.y = 7;
  relay.add(lamp);
  const beaconRing = new THREE.Mesh(
    new THREE.TorusGeometry(6.5, 0.25, 6, 24),
    new THREE.MeshBasicMaterial({ color: 0xff6a6a, transparent: true, opacity: 0.45, fog: false }),
  );
  beaconRing.rotation.x = Math.PI / 2;
  beaconRing.layers.set(1);
  relay.add(beaconRing);
  relay.position.set(260, floor + 220, -340);
  relay.rotation.set(0.4, 0.3, 0.2);
  relay.userData.r = 18;
  relay.userData.isRelay = true;
  relay.userData.spin = new THREE.Vector3(0.02, 0.05, 0);
  relay.userData.lampMat = lampMat;
  relay.userData.beaconRing = beaconRing;
  group.add(relay);
  asteroids.push(relay);

  // --- Vespera Shard: visitable orbital moonlet crowned by an ancient harmonic monolith
  const vesperaPos = new THREE.Vector3(-340, floor + 800, -280);
  const vespera = new THREE.Group();
  vespera.position.copy(vesperaPos);

  const moonGeo = rock(makeRng(9103), 44, 2, 77);
  const moonMesh = new THREE.Mesh(moonGeo, mats.mesa || mats.rock);
  vespera.add(moonMesh);

  // Tilted luminous ring of icy shardlets around Vespera
  const ringPivot = new THREE.Group();
  ringPivot.rotation.set(0.32, 0.2, -0.22);
  const ringBand = new THREE.Mesh(
    new THREE.TorusGeometry(74, 1.4, 6, 48),
    new THREE.MeshBasicMaterial({ color: 0xb8d4ff, transparent: true, opacity: 0.32, fog: false }),
  );
  ringBand.rotation.x = Math.PI / 2;
  ringBand.layers.set(1);
  ringPivot.add(ringBand);
  const vRng = makeRng(9107);
  const shardGeo = new THREE.OctahedronGeometry(2.8, 0);
  const vShards = new THREE.InstancedMesh(shardGeo, shardMat, 18);
  vShards.layers.set(1);
  vShards.frustumCulled = false;
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    const rad = 66 + vRng.range(-7, 11);
    tmpMat.compose(
      tmpPos.set(Math.cos(a) * rad, vRng.range(-3, 3), Math.sin(a) * rad),
      identityQuat,
      tmpScale.setScalar(vRng.range(0.55, 1.35)),
    );
    vShards.setMatrixAt(i, tmpMat);
    vShards.setColorAt(i, tmpColor.setHex(i % 3 === 0 ? 0xffc94d : 0x9df3ff));
  }
  vShards.instanceMatrix.needsUpdate = true;
  if (vShards.instanceColor) vShards.instanceColor.needsUpdate = true;
  ringPivot.add(vShards);
  vespera.add(ringPivot);

  // North-pole Harmonic Monolith Arch & orbital beacon shaft
  const spire = new THREE.Group();
  spire.position.set(0, 44, 0);
  const vBeaconMat = new THREE.MeshBasicMaterial({ color: 0xffa6e6, transparent: true, opacity: 0.72, fog: false });
  const vPillarGeo = new THREE.BoxGeometry(3.2, 26, 3.2);
  for (const s of [-1, 1]) {
    const pil = new THREE.Mesh(vPillarGeo, mats.hullDark);
    pil.position.set(s * 7.5, 12, 0);
    pil.rotation.z = -s * 0.14;
    spire.add(pil);
  }
  const vRingOuter = new THREE.Mesh(new THREE.TorusGeometry(11, 0.55, 8, 32), vBeaconMat);
  vRingOuter.position.y = 19;
  vRingOuter.layers.set(1);
  const vRingInner = new THREE.Mesh(new THREE.TorusGeometry(6.8, 0.45, 8, 28), vBeaconMat);
  vRingInner.position.y = 19;
  vRingInner.rotation.y = Math.PI / 2;
  vRingInner.layers.set(1);
  const vShaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.9, 2.2, 180, 10, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xffa6e6, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide, fog: false }),
  );
  vShaft.position.y = 98;
  vShaft.layers.set(1);
  spire.add(vRingOuter, vRingInner, vShaft);
  vespera.add(spire);

  vespera.userData.r = 56;
  vespera.userData.isRelay = true; // never shattered by pulse cannon
  vespera.userData.isMoonlet = true;
  vespera.userData.spin = new THREE.Vector3(0, 0.015, 0);
  group.add(vespera);
  asteroids.push(vespera);

  // Rich Sungold & Cyan Beryl crystal asteroids orbiting Vespera Shard
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.5;
    add(
      11 + (i % 2) * 3,
      1,
      vesperaPos.x + Math.cos(a) * 105,
      vesperaPos.y + (i % 2 === 0 ? 18 : -16),
      vesperaPos.z + Math.sin(a) * 105,
      200 + i * 4,
      true,
    );
  }

  let vesperaSynced = false;
  const setVesperaSynced = (on) => {
    vesperaSynced = Boolean(on);
    vBeaconMat.color.setHex(vesperaSynced ? 0x8ef4ff : 0xffa6e6);
    vShaft.material.color.setHex(vesperaSynced ? 0x8ef4ff : 0xffa6e6);
    vShaft.material.opacity = vesperaSynced ? 0.34 : 0.22;
  };
  const vesperaHandle = {
    group: vespera,
    pos: vesperaPos,
    beaconPos: new THREE.Vector3(vesperaPos.x, vesperaPos.y + 62, vesperaPos.z),
    get synced() { return vesperaSynced; },
    setSynced: setVesperaSynced,
    update(dt, t) {
      ringPivot.rotation.y += dt * 0.14;
      vRingOuter.rotation.y = t * (vesperaSynced ? 1.1 : 0.45);
      vRingInner.rotation.x = t * (vesperaSynced ? 1.4 : 0.6);
      vBeaconMat.opacity = 0.58 + 0.28 * Math.sin(t * 2.6);
    },
  };

  // --- Cryo-Comet Halcyon: volatile icy comet nucleus with a shimmering ion tail
  const halcyonPos = new THREE.Vector3(420, floor + 1200, -360);
  const halcyon = new THREE.Group();
  halcyon.position.copy(halcyonPos);

  const cometGeo = rock(makeRng(9419), 32, 2, 131);
  const cometMesh = new THREE.Mesh(cometGeo, mats.crystalCyan || mats.rock);
  halcyon.add(cometMesh);

  const hCoreRingMat = new THREE.MeshBasicMaterial({ color: 0x9df3ff, transparent: true, opacity: 0.68, fog: false });
  const hCoreRing = new THREE.Mesh(new THREE.TorusGeometry(46, 0.9, 8, 40), hCoreRingMat);
  hCoreRing.rotation.set(0.45, 0.25, 0.2);
  hCoreRing.layers.set(1);
  halcyon.add(hCoreRing);

  // Shimmering dual-cone ion & dust tail streaming away from the sun
  const hTailOuterMat = new THREE.MeshBasicMaterial({
    color: 0x8ef4ff, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide, fog: false,
  });
  const hTailInnerMat = new THREE.MeshBasicMaterial({
    color: 0xdca6ff, transparent: true, opacity: 0.24, depthWrite: false, side: THREE.DoubleSide, fog: false,
  });
  const tailPivot = new THREE.Group();
  tailPivot.rotation.set(0.18, -0.45, -1.25);
  const tailOuter = new THREE.Mesh(new THREE.ConeGeometry(42, 230, 14, 1, true), hTailOuterMat);
  tailOuter.position.y = 128;
  tailOuter.rotation.x = Math.PI;
  tailOuter.layers.set(1);
  const tailInner = new THREE.Mesh(new THREE.ConeGeometry(22, 165, 12, 1, true), hTailInnerMat);
  tailInner.position.y = 95;
  tailInner.rotation.x = Math.PI;
  tailInner.layers.set(1);
  tailPivot.add(tailOuter, tailInner);
  halcyon.add(tailPivot);

  const hOrbit = new THREE.Group();
  const hRng = makeRng(9421);
  const hShards = new THREE.InstancedMesh(shardGeo, shardMat, 12);
  hShards.layers.set(1);
  hShards.frustumCulled = false;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const rad = 44 + hRng.range(-4, 12);
    tmpMat.compose(
      tmpPos.set(Math.cos(a) * rad, hRng.range(-10, 10), Math.sin(a) * rad),
      identityQuat,
      tmpScale.setScalar(hRng.range(0.5, 1.25)),
    );
    hShards.setMatrixAt(i, tmpMat);
    hShards.setColorAt(i, tmpColor.setHex(i % 3 === 0 ? 0xffa6e6 : 0x9df3ff));
  }
  hShards.instanceMatrix.needsUpdate = true;
  if (hShards.instanceColor) hShards.instanceColor.needsUpdate = true;
  hOrbit.add(hShards);
  halcyon.add(hOrbit);

  halcyon.userData.r = 44;
  halcyon.userData.isRelay = true;
  halcyon.userData.isComet = true;
  halcyon.userData.spin = new THREE.Vector3(0.01, 0.022, 0.008);
  group.add(halcyon);
  asteroids.push(halcyon);

  // Build layer-0 InstancedMesh batches for all 82 belt & Vespera asteroids
  const rockBatches = [];
  const registerBuckets = (geos, buckets) => {
    for (let v = 0; v < geos.length; v++) {
      const bucket = buckets[v];
      if (!bucket.length) continue;
      const mesh = new THREE.InstancedMesh(geos[v], mats.rock, bucket.length);
      mesh.frustumCulled = false;
      const batchIdx = rockBatches.length;
      rockBatches.push(mesh);
      group.add(mesh);
      for (const rec of bucket) {
        rec.batch = mesh;
        rec.batchIdx = batchIdx;
      }
    }
  };
  registerBuckets(mediumGeos, mediumBuckets);
  registerBuckets(largeGeos, largeBuckets);

  // Build single layer-1 InstancedMesh for all 88 crystal ore spires
  const spireMesh = new THREE.InstancedMesh(spireGeo, shardMat, spireEntries.length);
  spireMesh.layers.set(1);
  spireMesh.frustumCulled = false;
  for (let i = 0; i < spireEntries.length; i++) {
    spireMesh.setColorAt(i, tmpColor.setHex(spireEntries[i].color));
  }
  if (spireMesh.instanceColor) spireMesh.instanceColor.needsUpdate = true;
  group.add(spireMesh);

  const orbitalBodies = [relay, vespera, halcyon];
  const dirtyBatches = new Uint8Array(rockBatches.length);
  let farAccum = 0;
  let offAccum = 0;
  const markAsteroidDirty = (asteroid) => {
    const rec = recordByProxy.get(asteroid);
    if (rec) rec.dirty = true;
  };
  const isRecordStateChanged = (rec) => {
    const a = rec.proxy;
    const hidden = a.visible === false || a.userData.cracked;
    if (hidden !== rec.wasHidden) return true;
    if (hidden) return false;
    return (
      a.scale.x !== rec.lastScaleX
      || a.scale.y !== rec.lastScaleY
      || a.scale.z !== rec.lastScaleZ
      || a.position.x !== rec.lastPosX
      || a.position.y !== rec.lastPosY
      || a.position.z !== rec.lastPosZ
      || a.rotation.x !== rec.lastRotX
      || a.rotation.y !== rec.lastRotY
      || a.rotation.z !== rec.lastRotZ
    );
  };
  const writeRecordTransform = (rec) => {
    const a = rec.proxy;
    const hidden = a.visible === false || a.userData.cracked;
    rec.dirty = false;
    if (hidden) {
      rec.batch.setMatrixAt(rec.instanceId, zeroMat);
      if (rec.spires) {
        for (const sp of rec.spires) spireMesh.setMatrixAt(sp.index, zeroMat);
      }
      rec.wasHidden = true;
      return;
    }
    tmpQuat.setFromEuler(a.rotation);
    tmpScale.set(
      rec.baseScale.x * a.scale.x,
      rec.baseScale.y * a.scale.y,
      rec.baseScale.z * a.scale.z,
    );
    tmpMat.compose(a.position, tmpQuat, tmpScale);
    rec.batch.setMatrixAt(rec.instanceId, tmpMat);
    if (rec.spires) {
      tmpParentMat.compose(a.position, tmpQuat, a.scale);
      for (const sp of rec.spires) {
        tmpMat.multiplyMatrices(tmpParentMat, sp.localMatrix);
        spireMesh.setMatrixAt(sp.index, tmpMat);
      }
    }
    rec.wasHidden = false;
    rec.lastPosX = a.position.x;
    rec.lastPosY = a.position.y;
    rec.lastPosZ = a.position.z;
    rec.lastRotX = a.rotation.x;
    rec.lastRotY = a.rotation.y;
    rec.lastRotZ = a.rotation.z;
    rec.lastScaleX = a.scale.x;
    rec.lastScaleY = a.scale.y;
    rec.lastScaleZ = a.scale.z;
  };

  const syncAllAsteroids = () => {
    farAccum = 0;
    offAccum = 0;
    for (const rec of asteroidRecords) {
      rec.accumDt = 0;
      rec.inView = true;
      writeRecordTransform(rec);
    }
    for (const mesh of rockBatches) mesh.instanceMatrix.needsUpdate = true;
    spireMesh.instanceMatrix.needsUpdate = true;
  };
  syncAllAsteroids();

  const updateAsteroids = (dt = 0, { camera = null } = {}) => {
    if (!group.visible) return;
    dirtyBatches.fill(0);
    let spiresDirty = false;

    if (dt <= 0) {
      for (const rec of asteroidRecords) {
        const stateChanged = isRecordStateChanged(rec);
        if (!rec.dirty && !stateChanged) continue;
        const a = rec.proxy;
        const hidden = a.visible === false || a.userData.cracked;
        if (hidden && rec.wasHidden) {
          rec.dirty = false;
          continue;
        }
        writeRecordTransform(rec);
        dirtyBatches[rec.batchIdx] = 1;
        if (rec.spires) spiresDirty = true;
      }
      for (let i = 0; i < rockBatches.length; i++) {
        if (dirtyBatches[i]) rockBatches[i].instanceMatrix.needsUpdate = true;
      }
      if (spiresDirty) spireMesh.instanceMatrix.needsUpdate = true;
      return;
    }

    for (const body of orbitalBodies) {
      const spin = body.userData.spin;
      if (!spin) continue;
      body.rotation.x += spin.x * dt;
      body.rotation.y += spin.y * dt;
      body.rotation.z += spin.z * dt;
    }

    let zoom = 1;
    let farTick = true;
    let offTick = true;
    if (camera) {
      camera.updateMatrixWorld();
      _projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      _frustum.setFromProjectionMatrix(_projScreen);
      camera.getWorldPosition(_camPos);
      zoom = cameraZoomScale(camera);
      farAccum += dt;
      farTick = farAccum >= ASTEROID_FAR_STEP;
      if (farTick) farAccum = 0;
      offAccum += dt;
      offTick = offAccum >= ASTEROID_OFF_STEP;
      if (offTick) offAccum = 0;
    } else {
      farAccum = 0;
      offAccum = 0;
    }

    for (const rec of asteroidRecords) {
      const a = rec.proxy;
      const hidden = a.visible === false || a.userData.cracked;
      if (hidden && rec.wasHidden) {
        rec.dirty = false;
        rec.accumDt = 0;
        continue;
      }
      const stateChanged = isRecordStateChanged(rec);
      rec.accumDt += dt;
      let shouldUpdate = rec.dirty || stateChanged || !camera;
      if (camera) {
        _boundSphere.center.copy(a.position);
        _boundSphere.radius = rec.boundRadius;
        const inView = _frustum.intersectsSphere(_boundSphere);
        const enteredView = inView && !rec.inView;
        rec.inView = inView;
        if (!shouldUpdate) {
          const dx = a.position.x - _camPos.x;
          const dy = a.position.y - _camPos.y;
          const dz = a.position.z - _camPos.z;
          const nearR = ASTEROID_NEAR_DIST * zoom + rec.boundRadius;
          const isNear = dx * dx + dy * dy + dz * dz <= nearR * nearR;
          shouldUpdate = enteredView || (inView && isNear) || (inView ? farTick : offTick);
        }
      }
      if (!shouldUpdate) continue;
      if (!hidden) {
        const stepDt = rec.accumDt;
        const spin = a.userData.spin;
        if (spin && stepDt > 0) {
          a.rotation.x += spin.x * stepDt;
          a.rotation.y += spin.y * stepDt;
          a.rotation.z += spin.z * stepDt;
        }
      }
      rec.accumDt = 0;
      writeRecordTransform(rec);
      dirtyBatches[rec.batchIdx] = 1;
      if (rec.spires) spiresDirty = true;
    }

    for (let i = 0; i < rockBatches.length; i++) {
      if (dirtyBatches[i]) rockBatches[i].instanceMatrix.needsUpdate = true;
    }
    if (spiresDirty) spireMesh.instanceMatrix.needsUpdate = true;
  };

  let halcyonSynced = false;
  const setHalcyonSynced = (on) => {
    halcyonSynced = Boolean(on);
    hCoreRingMat.color.setHex(halcyonSynced ? 0xffd97a : 0x9df3ff);
    hTailOuterMat.color.setHex(halcyonSynced ? 0xffd97a : 0x8ef4ff);
    hTailOuterMat.opacity = halcyonSynced ? 0.28 : 0.18;
    hTailInnerMat.color.setHex(halcyonSynced ? 0x8ef4ff : 0xdca6ff);
  };
  const halcyonHandle = {
    group: halcyon,
    pos: halcyonPos,
    corePos: new THREE.Vector3(halcyonPos.x, halcyonPos.y + 18, halcyonPos.z),
    get synced() { return halcyonSynced; },
    setSynced: setHalcyonSynced,
    update(dt, t) {
      hOrbit.rotation.y -= dt * (halcyonSynced ? 0.35 : 0.16);
      hCoreRing.rotation.z = t * (halcyonSynced ? 0.9 : 0.35);
      hCoreRingMat.opacity = 0.55 + 0.28 * Math.sin(t * 2.9);
      const pulse = 1 + 0.06 * Math.sin(t * 3.4);
      tailInner.scale.set(pulse, 1, pulse);
    },
  };

  scene.add(group);

  const resetAsteroids = () => {
    setVesperaSynced(false);
    setHalcyonSynced(false);
    for (const a of asteroids) {
      if (a.userData.isRelay) continue;
      a.visible = true;
      a.scale.setScalar(1);
      a.userData.cracked = false;
      a.userData.hitFlash = 0;
      a.userData.respawnAt = 0;
      a.userData.hp = a.userData.maxHp ?? 2;
    }
    syncAllAsteroids();
  };

  return {
    group,
    asteroids,
    crystalAsteroids,
    rockBatches,
    spireMesh,
    relay,
    vespera: vesperaHandle,
    halcyon: halcyonHandle,
    updateAsteroids,
    markAsteroidDirty,
    resetAsteroids,
  };
}

// Stars that live inside the sky rig so they follow the camera.
// Skips stars within ~40 deg of the nadir so none ever draw over Serath.
// Stars now live in src/outside.js and are re-exported above.

function planetTexture(r) {
  const w = 512, h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#9c7eb8';
  ctx.fillRect(0, 0, w, h);

  const blotch = (x, y, rx, ry, rot, fill) => {
    for (const ox of [0, -w, w]) {
      ctx.save();
      ctx.translate(x + ox, y);
      ctx.rotate(rot);
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  };

  // mesa blotches in violet, mauve, and rose tones
  const mesaColors = ['#7c5b99', '#b996d4', '#d4a3d4', '#8966a8', '#e0b4dc'];
  for (let i = 0; i < 90; i++) {
    blotch(
      r.range(0, w),
      r.range(16, h - 16),
      r.range(10, 44),
      r.range(5, 18),
      r.range(-0.5, 0.5),
      r.pick(mesaColors),
    );
  }

  // pink crystal specks and sparse cyan glints
  for (let i = 0; i < 160; i++) {
    const x = r.range(0, w), y = r.range(14, h - 14);
    const rad = r.range(0.8, 2.2);
    ctx.fillStyle = r.chance(0.82) ? '#ffa6e6' : '#9df3ff';
    for (const ox of [0, -w, w]) {
      ctx.beginPath();
      ctx.arc(x + ox, y, rad, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

// Orbit backdrop added to skyRig: Serath below the camera with toon-lit crescent,
// lilac-blue atmospheric rim, and inked limb. Smoothly fades & scales from a wide
// curved planetary horizon during ascent to a complete orbital globe beneath Shearwater.
export function buildOrbitBackdrop(r = makeRng(73)) {
  const group = new THREE.Group();
  const uniforms = {
    tMap: { value: planetTexture(r) },
    uSunDir: { value: new THREE.Vector3(0.14, 0.16, -0.98).normalize() },
    uRimColor: { value: new THREE.Color(0xb6c6ff) },
    uInkColor: { value: new THREE.Color(0x1d1626) },
  };
  const planet = new THREE.Mesh(
    new THREE.SphereGeometry(430, 64, 48),
    new THREE.ShaderMaterial({
      uniforms,
      fog: false,
      depthWrite: false,
      // Fade via constant-alpha blending (blendAlpha) so the fragment alpha stays
      // free to carry the bloom glow mask; the mask itself fades with the planet.
      transparent: true,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.ConstantAlphaFactor,
      blendDst: THREE.OneMinusConstantAlphaFactor,
      blendSrcAlpha: THREE.ConstantAlphaFactor,
      blendDstAlpha: THREE.OneMinusConstantAlphaFactor,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormalW = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D tMap;
        uniform vec3 uSunDir;
        uniform vec3 uRimColor;
        uniform vec3 uInkColor;
        varying vec2 vUv;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        void main() {
          vec3 N = normalize(vNormalW);
          vec3 V = normalize(cameraPosition - vWorldPos);
          float ndv = clamp(dot(N, V), 0.0, 1.0);
          float ndl = dot(N, normalize(uSunDir));

          vec3 surf = texture2D(tMap, vUv).rgb;
          float band = smoothstep(-0.12, -0.04, ndl) * 0.55 + smoothstep(0.18, 0.26, ndl) * 0.45;
          vec3 lit = mix(vec3(0.22, 0.17, 0.32), vec3(1.12, 1.02, 1.15), band);
          vec3 col = surf * lit;

          float fresnel = pow(1.0 - ndv, 2.7);
          float dayRim = smoothstep(-0.3, 0.45, ndl);
          col = mix(col, uRimColor, clamp(fresnel * (0.28 + 0.72 * dayRim) * 0.92, 0.0, 0.85));

          float limb = smoothstep(0.11, 0.035, ndv);
          col = mix(col, uInkColor, limb);

          // alpha is the glow mask read by the bloom pass: the sunlit atmosphere rim blooms
          gl_FragColor = vec4(col, fresnel * dayRim * 0.6);
        }`,
    })
  );
  planet.material.blendAlpha = 1;
  planet.position.set(0, -700, 0);
  planet.layers.set(1);
  planet.frustumCulled = false;
  planet.renderOrder = -1;
  group.add(planet);
  group.userData.uSunDir = uniforms.uSunDir;
  group.userData.planet = planet;
  group.userData.setOrbitView = (opacity, altMix) => {
    const op = Math.max(0, Math.min(1, opacity));
    const am = Math.max(0, Math.min(1, altMix));
    const ease = am * am * (3 - 2 * am);
    planet.material.blendAlpha = op;
    planet.position.y = -820 + ease * 120;
    planet.scale.setScalar(1.62 - ease * 0.62);
  };
  return group;
}
