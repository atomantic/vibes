// Pure-Node regression tests for exterior landmark frustum/distance gating,
// throttling, wake triggers, cavity resonance tracking, and starwell sprite guard.
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const noop = () => {};
const grad = { addColorStop: noop };
const ctx2d = new Proxy(
  {
    createRadialGradient: () => grad,
    createLinearGradient: () => grad,
    measureText: () => ({ width: 10 }),
  },
  { get: (t, k) => (k in t ? t[k] : noop) },
);
globalThis.document = {
  createElement: () => ({ width: 256, height: 256, getContext: () => ctx2d }),
};
globalThis.Path2D = class {
  moveTo() {}
  lineTo() {}
  closePath() {}
};

const THREE = await import('three');
const { Toon, Builder } = await import('../src/builder.js');
const { createMaterials } = await import('../src/materials.js');
const { rng, cameraZoomScale } = await import('../src/util.js');
const { LANDMARKS } = await import('../src/landmarks.js');
const {
  buildOutside,
  createLandmarkUpdater,
  LANDMARK_FAR_STEP,
  LANDMARK_OFF_STEP,
  LANDMARK_MAX_STEP_DT,
  LANDMARK_NEAR_DIST,
} = await import('../src/outside.js');

const makeCamera = (pos, target, fov = 70) => {
  const cam = new THREE.PerspectiveCamera(fov, 16 / 9, 0.1, 2000);
  cam.position.set(pos.x, pos.y, pos.z);
  cam.lookAt(target.x, target.y, target.z);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
  return cam;
};

// 1. Unit tests on createLandmarkUpdater with spy landmarks (exact step rates,
//    frustum entry wake, indoor throttle, zoom-scaled near radius, MAX_STEP_DT clamp).
{
  const makeSpy = (key, x, z, extra = {}) => {
    const calls = [];
    return {
      key,
      update: extra.update ?? ['shimmer'],
      shimmer: extra.shimmer ?? { range: 52 },
      calls,
      obj: {
        x, y: 0, z, radius: 3,
        update: (dt, a, b) => calls.push({ dt, a, b }),
      },
    };
  };

  const nearLm = makeSpy('nearLm', 0, -40);
  const farInView = makeSpy('farInView', 0, -180);
  const offScreen = makeSpy('offScreen', 0, 180);
  const updater = createLandmarkUpdater([nearLm, farInView, offScreen]);

  const player = new THREE.Vector3(0, 1.7, 0);
  const cam = makeCamera(player, { x: 0, y: 1.7, z: -100 });
  const dt = 1 / 60;

  // Frame 1 forces an immediate pose update for all landmarks.
  updater.update(dt, { t: dt, sun: 0.5, windSwell: 0, player, camera: cam, outdoors: true });
  assert.equal(nearLm.calls.length, 1, 'first frame updates near landmark');
  assert.equal(farInView.calls.length, 1, 'first frame updates far in-view landmark');
  assert.equal(offScreen.calls.length, 1, 'first frame updates off-screen landmark');

  // Run 60 more frames (~1 second) outdoors.
  for (let f = 2; f <= 61; f++) {
    updater.update(dt, { t: f * dt, sun: 0.5, windSwell: 0, player, camera: cam, outdoors: true });
  }
  assert.equal(nearLm.calls.length, 61, 'near in-view landmark runs every frame');
  assert.ok(farInView.calls.length >= 14 && farInView.calls.length <= 17, `far in-view landmark throttles to ~15 Hz (got ${farInView.calls.length})`);
  assert.ok(offScreen.calls.length >= 6 && offScreen.calls.length <= 8, `off-screen landmark throttles to ~6 Hz (got ${offScreen.calls.length})`);

  // Turning camera toward the off-screen landmark forces an immediate update on the entry frame.
  const beforeTurn = offScreen.calls.length;
  const camBack = makeCamera(player, { x: 0, y: 1.7, z: 100 });
  updater.update(dt, { t: 62 * dt, sun: 0.5, windSwell: 0, player, camera: camBack, outdoors: true });
  assert.equal(offScreen.calls.length, beforeTurn + 1, 'entering camera frustum forces an immediate pose update');

  // Indoor mode (!outdoors) throttles even near/in-view landmarks to OFF_STEP (~6 Hz).
  nearLm.calls.length = 0;
  farInView.calls.length = 0;
  for (let f = 0; f < 60; f++) {
    updater.update(dt, { t: 2 + f * dt, sun: 0.5, windSwell: 0, player, camera: cam, outdoors: false });
  }
  assert.ok(nearLm.calls.length >= 6 && nearLm.calls.length <= 8, `indoor mode throttles near landmark to ~6 Hz (got ${nearLm.calls.length})`);
  assert.ok(farInView.calls.length >= 6 && farInView.calls.length <= 8, `indoor mode throttles far landmark to ~6 Hz (got ${farInView.calls.length})`);

  // Zoomed camera FOV extends nearDist via cameraZoomScale so a landmark at 90m runs full-rate.
  const midLm = makeSpy('midLm', 0, -90, { shimmer: undefined, update: [] });
  const zoomUpdater = createLandmarkUpdater([midLm]);
  const zoomCam = makeCamera(player, { x: 0, y: 1.7, z: -100 }, 35);
  assert.ok(LANDMARK_NEAR_DIST * cameraZoomScale(zoomCam) > 90, 'zoomed FOV extends nearDist beyond 90m');
  for (let f = 0; f < 10; f++) {
    zoomUpdater.update(dt, { t: f * dt, sun: 0.5, windSwell: 0, player, camera: zoomCam, outdoors: true });
  }
  assert.equal(midLm.calls.length, 10, 'landmark within zoom-scaled near radius runs at full frame rate');

  // Large accumulated dt is clamped to LANDMARK_MAX_STEP_DT.
  const clampLm = makeSpy('clampLm', 0, 200);
  const clampUpdater = createLandmarkUpdater([clampLm]);
  clampUpdater.update(dt, { t: 0, player, camera: cam, outdoors: true });
  clampLm.calls.length = 0;
  clampUpdater.update(1.5, { t: 1.5, player, camera: cam, outdoors: true });
  assert.equal(clampLm.calls.length, 1, 'step runs after long dt');
  assert.equal(clampLm.calls[0].dt, LANDMARK_MAX_STEP_DT, 'accumulated dt is clamped to MAX_STEP_DT');

  // reset() and markHidden() force immediate pose updates on the next frame.
  const beforeReset = offScreen.calls.length;
  updater.reset();
  updater.update(dt, { t: 5, sun: 0.5, windSwell: 0, player, camera: cam, outdoors: false });
  assert.equal(offScreen.calls.length, beforeReset + 1, 'reset() forces immediate update on next frame');
  const beforeHide = offScreen.calls.length;
  updater.markHidden();
  updater.update(dt, { t: 6, sun: 0.5, windSwell: 0, player, camera: cam, outdoors: false });
  assert.equal(offScreen.calls.length, beforeHide + 1, 'markHidden() forces immediate update when visible again');

  // Exact zoomed-camera held-beam regression: camera at (0, 35, 0) looking at
  // (0, 40, -35), FOV 10, beacon base at (0, 0, -35). The base and a small
  // y+4/r=14 sphere are below the frustum, but the held beam tip (up to 47.5m)
  // is visibly inside the frustum and must animate at full rate (61/61).
  const beamMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.95, 46, 10, 1, true));
  beamMesh.position.set(0, 24.5, -35);
  beamMesh.userData.maxSway = 0.12;
  const ringMesh = new THREE.Mesh(new THREE.RingGeometry(2.6, 3.2, 44));
  ringMesh.rotation.x = -Math.PI / 2;
  ringMesh.position.set(0, 0.14, -35);
  ringMesh.userData.maxScale = 6.5;
  const beaconCalls = [];
  const beaconSpy = {
    key: 'beacon',
    update: [],
    obj: {
      x: 0, y: 0, z: -35,
      beam: beamMesh,
      ring: ringMesh,
      update: (stepDt) => beaconCalls.push(stepDt),
    },
  };
  const zoomedCam = makeCamera({ x: 0, y: 35, z: 0 }, { x: 0, y: 40, z: -35 }, 10);
  const beaconUpdater = createLandmarkUpdater([beaconSpy]);
  for (let f = 1; f <= 61; f++) {
    beaconUpdater.update(dt, {
      t: f * dt, sun: 0.5, windSwell: 0,
      player: zoomedCam.position, camera: zoomedCam, outdoors: true,
    });
  }
  assert.equal(beaconCalls.length, 61, `zoomed camera on held beacon beam tip runs at full rate (got ${beaconCalls.length}/61)`);
}

// 2. Full buildOutside integration: GPU buffer uploads, Meridian Lens answers,
//    held-signal zoomed-camera bounds, expanded ring bounds, Piezo Cavity
//    resonance, and Starwell hidden-stars opacity guard.
{
  const toon = new Toon();
  const mats = createMaterials(toon);
  const scene = new THREE.Scene();
  const props = new Builder();
  const outside = await buildOutside(scene, { mats, rng: rng(4242), props });

  // Collect the 6 GPU buffers uploaded by roost (2) and chimetree (4).
  const roostMeshes = [];
  outside.roost.group.traverse((o) => { if (o.isInstancedMesh) roostMeshes.push(o); });
  const chimeMeshes = [];
  outside.chimetree.crown.traverse((o) => { if (o.isInstancedMesh) chimeMeshes.push(o); });
  const chimeInk = outside.chimetree.crown.children.find((o) => o.isLineSegments);
  const trackedAttrs = [
    ...roostMeshes.map((m) => m.instanceMatrix),
    ...chimeMeshes.map((m) => m.instanceMatrix),
    chimeInk.geometry.attributes.position,
  ];
  assert.equal(trackedAttrs.length, 6, 'tracks all 6 GPU buffer attributes from roost and chimetree');

  const countVersions = () => trackedAttrs.reduce((sum, attr) => sum + attr.version, 0);

  // Idle player at (0, 0, 0) looking +Z (away from distant landmarks, shimmer === 0).
  const origin = new THREE.Vector3(0, 1.7, 0);
  const idleCam = makeCamera(origin, { x: 0, y: 1.7, z: 100 });
  const dt = 1 / 60;

  // First frame poses all landmarks.
  outside.landmarkUpdater.update(dt, { t: dt, sun: 0.5, windSwell: 0, player: origin, camera: idleCam, outdoors: true });

  // Over 60 subsequent idle frames, verify far landmarks do NOT upload on every frame
  // and that most idle frames record 0 GPU buffer uploads.
  let zeroUploadFrames = 0;
  const vBefore = countVersions();
  for (let f = 2; f <= 61; f++) {
    const vf0 = countVersions();
    outside.landmarkUpdater.update(dt, { t: f * dt, sun: 0.5, windSwell: 0, player: origin, camera: idleCam, outdoors: true });
    if (countVersions() === vf0) zeroUploadFrames++;
  }
  const totalUploads = countVersions() - vBefore;
  assert.ok(zeroUploadFrames >= 50, `at least 50/60 idle frames record 0 GPU uploads (got ${zeroUploadFrames}/60)`);
  assert.ok(totalUploads < 60, `total GPU uploads over 60 idle frames drops from 360 to <60 (got ${totalUploads})`);

  // Interacting with Meridian Lens wakes beacon, spire, and cavity immediately.
  const lensDef = LANDMARKS.find((l) => l.key === 'lens');
  assert.deepEqual(lensDef.interact.answers, ['beacon', 'spire', 'cavity']);
  const wakeCounts = { beacon: 0, spire: 0, cavity: 0 };
  for (const key of lensDef.interact.answers) {
    const origUpdate = outside[key].update;
    outside[key].update = (...args) => {
      wakeCounts[key]++;
      return origUpdate(...args);
    };
  }
  // Trigger lens pulse + answers (same pattern as src/main.js).
  outside.lens.pulse();
  for (const key of lensDef.interact.answers) outside[key].pulse();
  // Immediately on the next frame (even while off-screen), all three answer landmarks update!
  outside.landmarkUpdater.update(dt, { t: 2.0, sun: 0.5, windSwell: 0, player: origin, camera: idleCam, outdoors: true });
  for (const key of lensDef.interact.answers) {
    assert.equal(wakeCounts[key], 1, `Meridian Lens answer wakes ${key} immediately on next frame`);
  }

  // Zoomed-camera regression on real buildOutside held signals (beacon, spire,
  // lens, hollow): aiming a narrow FOV=10 camera at the upper held beam while
  // the base sits outside the frustum must sustain full-rate updates (61/61)
  // even after any transient wake timer is cleared.
  const heldSpecs = [
    { key: 'beacon', camY: 35, lookY: 40 },
    { key: 'spire', camY: 35, lookY: 40 },
    { key: 'lens', camY: 28, lookY: 33 },
    { key: 'hollow', camY: 28, lookY: 33 },
  ];
  for (const { key, camY, lookY } of heldSpecs) {
    const obj = outside[key];
    obj.hold(true);
    outside.landmarkUpdater.reset();
    let count = 0;
    const origUpdate = obj.update;
    obj.update = (...args) => {
      count++;
      return origUpdate(...args);
    };
    const cam = makeCamera(
      { x: obj.x, y: obj.y + camY, z: obj.z + 35 },
      { x: obj.x, y: obj.y + lookY, z: obj.z },
      10,
    );
    for (let f = 1; f <= 61; f++) {
      outside.landmarkUpdater.update(dt, {
        t: f * dt, sun: 0.5, windSwell: 0, player: cam.position, camera: cam, outdoors: true,
      });
    }
    obj.update = origUpdate;
    assert.equal(count, 61, `real outside.${key} held beam tip in zoomed FOV=10 frustum runs at full rate (got ${count}/61)`);
  }

  // Expanded ring bounds regression: aiming a narrow FOV=10 camera at the outer
  // edge of the beacon/spire pulse rings (with the base outside the frustum)
  // must keep the landmark visible and updating at full rate.
  for (const { key, offsetX } of [{ key: 'beacon', offsetX: 19 }, { key: 'spire', offsetX: 28 }]) {
    const obj = outside[key];
    outside.landmarkUpdater.reset();
    let count = 0;
    const origUpdate = obj.update;
    obj.update = (...args) => {
      count++;
      return origUpdate(...args);
    };
    const cam = makeCamera(
      { x: obj.x + offsetX, y: obj.y + 8, z: obj.z + 35 },
      { x: obj.x + offsetX, y: obj.y + 0.14, z: obj.z },
      10,
    );
    for (let f = 1; f <= 61; f++) {
      outside.landmarkUpdater.update(dt, {
        t: f * dt, sun: 0.5, windSwell: 0, player: cam.position, camera: cam, outdoors: true,
      });
    }
    obj.update = origUpdate;
    assert.equal(count, 61, `real outside.${key} expanded ring edge in zoomed FOV=10 frustum runs at full rate (got ${count}/61)`);
  }

  // Stillwater Lagoon shader clock regression: near & visible advances uTime
  // at full rate on a 0.05s step, while off-screen deliberately holds uTime
  // across 0.05s (< LANDMARK_OFF_STEP) and catches up once the throttle elapses.
  outside.lagoon.reset();
  outside.landmarkUpdater.reset();
  let lagoonUpdateCalls = 0;
  const origLagoonUpdate = outside.lagoon.update;
  outside.lagoon.update = (...args) => {
    lagoonUpdateCalls++;
    return origLagoonUpdate(...args);
  };
  const nearLagoonPos = new THREE.Vector3(outside.lagoon.x + 20, outside.lagoon.y + 1.7, outside.lagoon.z);
  const nearLagoonCam = makeCamera(nearLagoonPos, { x: outside.lagoon.x, y: outside.lagoon.y, z: outside.lagoon.z });
  outside.landmarkUpdater.update(dt, { t: 1.0, sun: 0.5, windSwell: 0, player: nearLagoonPos, camera: nearLagoonCam, outdoors: true });
  lagoonUpdateCalls = 0;
  const tNear0 = outside.lagoon.uniforms.uTime.value;
  outside.landmarkUpdater.update(0.05, { t: 1.05, sun: 0.5, windSwell: 0, player: nearLagoonPos, camera: nearLagoonCam, outdoors: true });
  const tNear1 = outside.lagoon.uniforms.uTime.value;
  assert.ok(tNear1 > tNear0, `lagoon uTime advances at full rate when near and visible (tNear0=${tNear0}, tNear1=${tNear1})`);
  assert.equal(lagoonUpdateCalls, 1, 'lagoon update runs immediately on a 0.05s step when near and visible');

  // Move off-screen: a 0.05s step deliberately holds uTime, then stepping past
  // LANDMARK_OFF_STEP (~0.167s) catches uTime up cleanly to simulation time.
  lagoonUpdateCalls = 0;
  const tOff0 = outside.lagoon.uniforms.uTime.value;
  outside.landmarkUpdater.update(0.05, { t: 1.10, sun: 0.5, windSwell: 0, player: origin, camera: idleCam, outdoors: true });
  const tOffHold = outside.lagoon.uniforms.uTime.value;
  assert.equal(tOffHold, tOff0, `lagoon uTime deliberately holds on a 0.05s off-screen step (tOff0=${tOff0}, tOffHold=${tOffHold})`);
  assert.equal(lagoonUpdateCalls, 0, 'lagoon JS update throttles on a 0.05s step while off-screen');

  outside.landmarkUpdater.update(0.05, { t: 1.15, sun: 0.5, windSwell: 0, player: origin, camera: idleCam, outdoors: true });
  outside.landmarkUpdater.update(0.05, { t: 1.20, sun: 0.5, windSwell: 0, player: origin, camera: idleCam, outdoors: true });
  outside.landmarkUpdater.update(0.05, { t: 1.25, sun: 0.5, windSwell: 0, player: origin, camera: idleCam, outdoors: true });
  const tOffCatchup = outside.lagoon.uniforms.uTime.value;
  outside.lagoon.update = origLagoonUpdate;
  assert.ok(tOffCatchup > tOffHold, `lagoon uTime catches up after off-screen throttle interval (tOffHold=${tOffHold}, tOffCatchup=${tOffCatchup})`);
  assert.equal(tOffCatchup, 1.25, 'lagoon uTime catches up to exact simulation time t');
  assert.equal(lagoonUpdateCalls, 1, 'lagoon update fires once on off-screen catch-up');

  // Cavity sun-driven resonance stays accurate for ambient hum queries even while throttled.
  outside.cavity.reset();
  outside.landmarkUpdater.reset();
  // First frame at bright sun -> not resonating.
  outside.landmarkUpdater.update(dt, { t: 0, sun: 0.5, windSwell: 0, player: origin, camera: idleCam, outdoors: true });
  assert.equal(outside.cavity.isResonating(), false, 'cavity is not resonating at bright sun');
  // Advance ~2s at twilight sun (0.10) while throttled off-screen.
  for (let f = 1; f <= 120; f++) {
    outside.landmarkUpdater.update(dt, { t: f * dt, sun: 0.10, windSwell: 0, player: origin, camera: idleCam, outdoors: true });
  }
  assert.equal(outside.cavity.isResonating(), true, 'cavity becomes resonating at twilight even while throttled');
  assert.ok(outside.cavity.resonance > 0.9, `cavity resonance tracks target accurately (got ${outside.cavity.resonance.toFixed(3)})`);

  // Starwell hidden-stars guard: when starwellStarsGroup.visible is false,
  // updateStarwell skips all 26 star.mat.opacity writes.
  outside.starwell.reset();
  const stars = outside.starwell.stars;
  assert.equal(stars.length, 26, 'starwell has 26 star sprites');
  const starsGroup = stars[0].sprite.parent;
  assert.equal(starsGroup.visible, false, 'starwellStarsGroup starts hidden after reset');

  let opacityWrites = 0;
  for (const star of stars) {
    let val = star.mat.opacity;
    Object.defineProperty(star.mat, 'opacity', {
      configurable: true,
      get: () => val,
      set: (v) => { opacityWrites++; val = v; },
    });
  }
  outside.starwell.update(dt, 0);
  assert.equal(starsGroup.visible, false, 'starwellStarsGroup stays hidden at shimmer 0');
  assert.equal(opacityWrites, 0, 'updateStarwell skips all 26 starwellStars opacity writes when hidden');

  // When shimmer becomes positive, starwellStarsGroup turns visible and all 26 stars update.
  outside.starwell.update(dt, 0.8);
  assert.equal(starsGroup.visible, true, 'starwellStarsGroup turns visible when shimmer > 0');
  assert.equal(opacityWrites, 26, 'updateStarwell updates all 26 starwellStars opacities when visible');
}

assert.ok(LANDMARK_FAR_STEP < LANDMARK_OFF_STEP, 'FAR_STEP is faster than OFF_STEP');
console.log('landmarkThrottling OK');
