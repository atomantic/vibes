// Node tests for SunShadow dirty checking (src/sunShadow.js) and
// signature-based material deduplication (src/materials.js).
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const THREE = await import('three');
const { SunShadow, createDynamicCasterTracker, isSurfaceShadowVisible, BAY_WINDOW_BOX, BAY_AIRLOCK_BOX } = await import('../src/sunShadow.js');
const { ToonPost } = await import('../src/post.js');
const { Toon, Builder } = await import('../src/builder.js');
const { materialSignature, createMaterialRegistry, createMaterials } = await import('../src/materials.js');
const { buildRoom } = await import('../src/room.js');
const { buildHallway } = await import('../src/hallway.js');
const { buildPod } = await import('../src/annex.js');
const { rng } = await import('../src/util.js');

// --- SunShadow dirty checking ---
{
  const renderer = { shadowMap: { enabled: false, type: null } };
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  const shadow = new SunShadow(renderer, sun, { size: 2048, every: 1 });
  const focus = new THREE.Vector3(10, 0, -20);
  const dir = new THREE.Vector3(0.4, 0.8, 0.44).normalize();

  // First active update positions the shadow camera and flags needsUpdate.
  sun.shadow.needsUpdate = false;
  shadow.update(focus, dir, { active: true, strength: 1 });
  assert.equal(sun.shadow.needsUpdate, true, 'first active update sets needsUpdate');

  // Stationary calls with unchanged focus and dir leave needsUpdate false.
  sun.shadow.needsUpdate = false;
  for (let i = 0; i < 6; i++) {
    shadow.update(focus, dir, { active: true, strength: 1 });
  }
  assert.equal(sun.shadow.needsUpdate, false, 'stationary calls do not trigger shadow redraw');

  // Sub-texel jitter within the same snapped texel leaves needsUpdate false.
  const tinyMove = focus.clone().add(new THREE.Vector3(0.001, 0, 0.001));
  shadow.update(tinyMove, dir, { active: true, strength: 1 });
  assert.equal(sun.shadow.needsUpdate, false, 'sub-texel focus move does not trigger shadow redraw');

  // Moving across a texel boundary sets needsUpdate true.
  const movedFocus = focus.clone().add(new THREE.Vector3(5, 0, 0));
  shadow.update(movedFocus, dir, { active: true, strength: 1 });
  assert.equal(sun.shadow.needsUpdate, true, 'crossing texel boundary sets needsUpdate');

  // Stationary again at new focus leaves needsUpdate false.
  sun.shadow.needsUpdate = false;
  shadow.update(movedFocus, dir, { active: true, strength: 1 });
  assert.equal(sun.shadow.needsUpdate, false, 'stationary at new focus leaves needsUpdate false');

  // Changing sun direction sets needsUpdate true.
  const newDir = new THREE.Vector3(0.5, 0.75, 0.43).normalize();
  shadow.update(movedFocus, newDir, { active: true, strength: 1 });
  assert.equal(sun.shadow.needsUpdate, true, 'changing sun dir sets needsUpdate');

  // Dynamic caster movement triggers a redraw even when focus & dir are unchanged.
  sun.shadow.needsUpdate = false;
  shadow.update(movedFocus, newDir, { active: true, strength: 1, dynamicMoved: true });
  assert.equal(sun.shadow.needsUpdate, true, 'dynamicMoved triggers shadow redraw');

  // Leaving surface (active: false) and returning sets needsUpdate true immediately.
  sun.shadow.needsUpdate = false;
  shadow.update(movedFocus, newDir, { active: false, strength: 1 });
  assert.equal(sun.shadow.needsUpdate, false, 'inactive update does not redraw');
  shadow.update(movedFocus, newDir, { active: true, strength: 1 });
  assert.equal(sun.shadow.needsUpdate, true, 're-entering active surface triggers immediate redraw');

  // Toggling setEnabled marks shadow dirty.
  sun.shadow.needsUpdate = false;
  shadow.setEnabled(false);
  assert.equal(sun.castShadow, false);
  sun.shadow.needsUpdate = false;
  shadow.setEnabled(true);
  assert.equal(sun.castShadow, true);
  assert.equal(sun.shadow.needsUpdate, true, 're-enabling shadows flags needsUpdate');

  // markDirty() forces a shadow redraw on a stationary frame (e.g. after WebGL context restore).
  const throttledSun = new THREE.DirectionalLight(0xffffff, 1);
  const throttledShadow = new SunShadow(renderer, throttledSun, { size: 1024, every: 3 });
  throttledShadow.update(movedFocus, newDir, { active: true, strength: 1 });
  throttledSun.shadow.needsUpdate = false;
  throttledShadow.update(movedFocus, newDir, { active: true, strength: 1 });
  assert.equal(throttledSun.shadow.needsUpdate, false, 'stationary frame skips redraw before markDirty');
  throttledShadow.markDirty();
  assert.equal(throttledShadow.dirty, true, 'markDirty sets dirty flag');
  throttledShadow.update(movedFocus, newDir, { active: true, strength: 1 });
  assert.equal(throttledSun.shadow.needsUpdate, true, 'markDirty forces immediate redraw even on stationary throttled frame');
  assert.equal(throttledShadow.dirty, false, 'dirty flag clears after forced redraw');
}

// --- Dynamic caster tracker & throttled SunShadow invalidation integration ---
{
  const renderer = { shadowMap: { enabled: false, type: null } };
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  const shadow = new SunShadow(renderer, sun, { size: 2048, every: 2 });
  const roverGroup = new THREE.Group();
  const shipGroup = new THREE.Group();
  roverGroup.position.set(8, -2.25, -22);
  shipGroup.position.set(-4, -2.25, -33);
  const tracker = createDynamicCasterTracker([roverGroup, shipGroup]);
  const focus = new THREE.Vector3(10, 0, -20);
  const dir = new THREE.Vector3(0.4, 0.8, 0.44).normalize();

  // First sample initializes cached poses (never stuck at NaN) and initial update redraws.
  sun.shadow.needsUpdate = false;
  assert.equal(tracker.poll(), true, 'first poll initializes samples and reports moved');
  shadow.update(focus, dir, { active: true, strength: 1, dynamicMoved: true });
  assert.equal(sun.shadow.needsUpdate, true, 'initial active update redraws');

  // Stationary frames report no movement and do not redraw.
  sun.shadow.needsUpdate = false;
  for (let i = 0; i < 4; i++) {
    const moved = tracker.poll();
    assert.equal(moved, false, 'stationary caster poll returns false');
    shadow.update(focus, dir, { active: true, strength: 1, dynamicMoved: moved });
  }
  assert.equal(sun.shadow.needsUpdate, false, 'stationary frames do not redraw');

  // Advance until the next frame is a throttled frame (frame % every !== 0).
  while ((shadow.frame % shadow.every) === 0) {
    shadow.update(focus, dir, { active: true, strength: 1, dynamicMoved: tracker.poll() });
  }
  assert.notEqual(shadow.frame % shadow.every, 0, 'aligned to a throttled frame');

  // One-frame rover position edit on a throttled frame must be latched and refresh on the next unthrottled frame.
  sun.shadow.needsUpdate = false;
  roverGroup.position.x += 0.5;
  const movedOnThrottled = tracker.poll();
  assert.equal(movedOnThrottled, true, 'rover position edit detected after initialization');
  shadow.update(focus, dir, { active: true, strength: 1, dynamicMoved: movedOnThrottled });
  assert.equal(sun.shadow.needsUpdate, false, 'throttled frame itself skips redraw while latching movement');

  // Rover is now stationary again, camera & sun unchanged -> next unthrottled frame MUST redraw.
  const movedNext = tracker.poll();
  assert.equal(movedNext, false, 'no further rover movement on next frame');
  shadow.update(focus, dir, { active: true, strength: 1, dynamicMoved: movedNext });
  assert.equal(sun.shadow.needsUpdate, true, 'latched movement triggers redraw on next unthrottled frame');

  // Once refreshed, subsequent stationary frames stop redrawing.
  sun.shadow.needsUpdate = false;
  for (let i = 0; i < 4; i++) {
    shadow.update(focus, dir, { active: true, strength: 1, dynamicMoved: tracker.poll() });
  }
  assert.equal(sun.shadow.needsUpdate, false, 'latch clears after shadow refresh');

  // One-frame ship rotation edit (yaw and pitch) on a throttled frame with every: 3.
  const sun3 = new THREE.DirectionalLight(0xffffff, 1);
  const shadow3 = new SunShadow(renderer, sun3, { size: 1024, every: 3 });
  shadow3.update(focus, dir, { active: true, strength: 1, dynamicMoved: tracker.poll() });
  sun3.shadow.needsUpdate = false;
  // Frame 0 (unthrottled) -> advances frame to 1 (throttled).
  shadow3.update(focus, dir, { active: true, strength: 1, dynamicMoved: tracker.poll() });
  assert.equal(shadow3.frame % shadow3.every, 1, 'aligned to throttled frame 1 of 3');

  shipGroup.rotation.y += 0.1;
  const rotMoved = tracker.poll();
  assert.equal(rotMoved, true, 'ship yaw edit detected');
  shadow3.update(focus, dir, { active: true, strength: 1, dynamicMoved: rotMoved });
  assert.equal(sun3.shadow.needsUpdate, false, 'frame 1 of 3 throttled');

  // Frame 2 of 3 (still throttled), no new movement.
  shadow3.update(focus, dir, { active: true, strength: 1, dynamicMoved: tracker.poll() });
  assert.equal(sun3.shadow.needsUpdate, false, 'frame 2 of 3 still throttled');

  // Frame 3 of 3 (unthrottled), unchanged camera/sun -> latched rotation edit triggers refresh.
  shadow3.update(focus, dir, { active: true, strength: 1, dynamicMoved: tracker.poll() });
  assert.equal(sun3.shadow.needsUpdate, true, 'latched ship rotation refreshes on unthrottled frame');

  // Pitch/roll edits are also detected via quaternion tracking.
  shipGroup.rotation.x += 0.08;
  assert.equal(tracker.poll(), true, 'ship pitch edit detected via quaternion');

  // Sub-threshold increments accumulate against the last recorded pose until exceeding threshold.
  roverGroup.position.z += 0.005;
  assert.equal(tracker.poll(), false, 'sub-threshold movement ignored');
  roverGroup.position.z += 0.006;
  assert.equal(tracker.poll(), true, 'accumulated movement crossing threshold triggers invalidation');
}

// --- Material signature & registry ---
{
  const toon = new Toon();
  const base = toon.make({ color: 0x4c4458 });
  const cloneSame = base.clone();
  const cloneDiff = base.clone();
  cloneDiff.color.setHex(0x8a6a3c);
  const animated = base.clone();

  assert.equal(materialSignature(base), materialSignature(cloneSame), 'identical toon clones share signature');
  assert.notEqual(materialSignature(base), materialSignature(cloneDiff), 'different colors have different signatures');

  const exclude = new Set([animated]);
  const reg = createMaterialRegistry([base], { exclude });
  assert.equal(reg.intern(cloneSame), base, 'identical static clone reuses base material');
  assert.equal(reg.intern(cloneDiff), cloneDiff, 'distinct static clone is registered');
  assert.equal(reg.intern(animated), animated, 'excluded animated material is never replaced');
  assert.notEqual(reg.intern(animated), base, 'excluded animated material remains independent');
}

// --- SunShadow.mark size filtering and cast: false ---
{
  const toon = new Toon();
  const root = new THREE.Group();
  const bigMat = toon.make({ color: 0x6b5b7b });
  const glassMat = toon.make({ color: 0x99ccff, transparent: true, opacity: 0.4 });
  const bigMesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), bigMat); // radius ~1.73 m
  const tinyMesh = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 6), bigMat); // radius 0.2 m
  const scaledGroup = new THREE.Group();
  scaledGroup.scale.setScalar(5);
  const scaledMesh = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 6), bigMat); // world radius 1.0 m
  scaledGroup.add(scaledMesh);
  const glassMesh = new THREE.Mesh(new THREE.BoxGeometry(3, 3, 3), glassMat);
  const basicMesh = new THREE.Mesh(new THREE.BoxGeometry(3, 3, 3), new THREE.MeshBasicMaterial());
  root.add(bigMesh, tinyMesh, scaledGroup, glassMesh, basicMesh);

  SunShadow.mark(root);
  assert.equal(bigMesh.receiveShadow, true, 'large toon mesh receives shadows');
  assert.equal(bigMesh.castShadow, true, 'large toon mesh casts shadows');
  assert.equal(tinyMesh.receiveShadow, true, 'sub-meter toon mesh still receives shadows');
  assert.equal(tinyMesh.castShadow, false, 'sub-meter toon mesh skipped as shadow caster');
  assert.equal(scaledMesh.castShadow, true, 'world-scaled mesh >= minRadius casts shadows');
  assert.equal(glassMesh.receiveShadow, true, 'transparent toon mesh receives shadows');
  assert.equal(glassMesh.castShadow, false, 'transparent toon mesh never casts shadows');
  assert.equal(basicMesh.castShadow, false, 'non-toon mesh untouched');

  // cast: false keeps receiveShadow = true while disabling all casters
  SunShadow.mark(root, { cast: false });
  assert.equal(bigMesh.receiveShadow, true, 'cast:false preserves receiveShadow');
  assert.equal(bigMesh.castShadow, false, 'cast:false disables castShadow on large mesh');
  assert.equal(scaledMesh.castShadow, false, 'cast:false disables castShadow on scaled mesh');
}

// --- Relaxed texel-proportional sun-direction dirty check ---
{
  const renderer = { shadowMap: { enabled: false, type: null } };
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  const shadow = new SunShadow(renderer, sun, { size: 2048, every: 1 });
  const focus = new THREE.Vector3(0, 0, 0);
  const dir0 = new THREE.Vector3(0.3, 0.85, -0.43).normalize();

  shadow.update(focus, dir0, { active: true, strength: 1 });
  sun.shadow.needsUpdate = false;

  // Imperceptible dayCycle drift (1e-4 and 1e-3) must NOT trigger a redraw.
  const driftSmall = dir0.clone().add(new THREE.Vector3(1e-4, 0, 0)).normalize();
  shadow.update(focus, driftSmall, { active: true, strength: 1 });
  assert.equal(sun.shadow.needsUpdate, false, '1e-4 sun drift skipped');

  const driftSubTexel = dir0.clone().add(new THREE.Vector3(1.5e-3, 0, 0)).normalize();
  shadow.update(focus, driftSubTexel, { active: true, strength: 1 });
  assert.equal(sun.shadow.needsUpdate, false, 'sub-texel 1.5e-3 sun drift skipped');

  // Larger visible sun shift (> dirEps) MUST trigger a redraw.
  const driftVisible = dir0.clone().add(new THREE.Vector3(0.01, 0, 0)).normalize();
  shadow.update(focus, driftVisible, { active: true, strength: 1 });
  assert.equal(sun.shadow.needsUpdate, true, 'visible sun direction shift triggers redraw');
}

// --- Indoor window frustum gating & becameActive refresh ---
{
  const cam = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 2600);
  cam.position.set(0, 1.7, 0);
  cam.lookAt(0, 1.7, -10); // facing Observation Bay front window (-z)
  cam.updateMatrixWorld();

  assert.equal(BAY_WINDOW_BOX.min.x, -6.5, 'BAY_WINDOW_BOX matches room window x0');
  assert.equal(BAY_WINDOW_BOX.max.x, 6.5, 'BAY_WINDOW_BOX matches room window x1');
  assert.equal(BAY_AIRLOCK_BOX.min.x, -8.6, 'BAY_AIRLOCK_BOX matches airlock x0');
  assert.equal(BAY_AIRLOCK_BOX.max.x, -6.8, 'BAY_AIRLOCK_BOX matches airlock x1');
  assert.equal(isSurfaceShadowVisible(cam, 'bay'), true, 'bay facing front window keeps shadows active');
  assert.equal(isSurfaceShadowVisible(cam, 'hallway'), false, 'sealed hallway disables exterior shadows');
  assert.equal(isSurfaceShadowVisible(cam, 'pod'), true, 'pod with panoramic exterior windows keeps shadows active');
  assert.equal(isSurfaceShadowVisible(cam, 'outdoors'), true, 'outdoors always keeps shadows active');
  assert.equal(isSurfaceShadowVisible(cam, 'airlock'), true, 'airlock always keeps shadows active');

  // Facing the airlock opening with the front window completely out of frustum MUST stay active.
  cam.position.set(-7.6, 1.6, -5.8);
  cam.lookAt(-8.6, 1.4, -7.8);
  cam.updateMatrixWorld();
  assert.equal(isSurfaceShadowVisible(cam, 'bay', BAY_WINDOW_BOX, null), false, 'sanity: front window is out of frustum in this airlock view');
  assert.equal(isSurfaceShadowVisible(cam, 'bay'), true, 'bay facing airlock opening keeps shadows active even with window out of view');

  // Turn to face the back wall (+z): both bay window and airlock are behind camera.
  cam.position.set(0, 1.7, 0);
  cam.lookAt(0, 1.7, 10);
  cam.updateMatrixWorld();
  assert.equal(isSurfaceShadowVisible(cam, 'bay'), false, 'bay facing back wall pauses exterior shadows');

  // Verify SunShadow skips redraws while facing back wall and forces refresh when turning back.
  const renderer = { shadowMap: { enabled: false, type: null } };
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  const shadow = new SunShadow(renderer, sun, { size: 2048, every: 3 });
  const focus = new THREE.Vector3(0, 1.7, 0);
  const dir = new THREE.Vector3(0.4, 0.8, 0.44).normalize();

  shadow.update(focus, dir, { active: true, strength: 1 });
  sun.shadow.needsUpdate = false;
  for (let i = 0; i < 6; i++) {
    shadow.update(focus, dir, { active: isSurfaceShadowVisible(cam, 'bay'), strength: 1 });
  }
  assert.equal(sun.shadow.needsUpdate, false, 'stationary bay_facing_back emits 0 shadow redraws');

  // Turn back toward window -> becameActive forces immediate refresh even when throttled.
  cam.lookAt(0, 1.7, -10);
  cam.updateMatrixWorld();
  shadow.update(focus, dir, { active: isSurfaceShadowVisible(cam, 'bay'), strength: 1 });
  assert.equal(sun.shadow.needsUpdate, true, 'turning back toward bay window immediately refreshes shadows');
}

// --- ToonPost bounded outline far plane & safe restoration ---
{
  const observedFars = [];
  let currentRT = null;
  const clearColor = new THREE.Color(0x000000);
  let clearAlpha = 1;
  let shouldThrow = false;

  const fakeRenderer = {
    autoClear: true,
    extensions: { has: () => false },
    getRenderTarget: () => currentRT,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    setRenderTarget: (rt) => { currentRT = rt; },
    getClearColor: (target) => target.copy(clearColor),
    getClearAlpha: () => clearAlpha,
    setClearColor: (col, a = 1) => { clearColor.copy(col); clearAlpha = a; },
    clear: () => {},
    render: (_scene, cam) => {
      observedFars.push({ rt: currentRT, far: cam.far, p22: cam.projectionMatrix.elements[10] });
      if (shouldThrow) throw new Error('simulated normal pass error');
    },
  };

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 2600);
  const fullP22 = camera.projectionMatrix.elements[10];
  const post = new ToonPost(fakeRenderer, scene, camera, { outlineFar: 165 });
  post.uniforms.uBloom.value = 0;

  post.render(1.0);
  assert.equal(camera.far, 2600, 'camera.far restored to full far plane after render()');
  assert.equal(camera.projectionMatrix.elements[10], fullP22, 'projectionMatrix restored after render()');
  assert.equal(post.uniforms.uNormalFar.value, 165, 'uNormalFar uniform matches bounded outlineFar');
  assert.equal(post.uniforms.uFar.value, 2600, 'uFar uniform keeps full camera.far');

  const normalPass = observedFars.find((e) => e.rt === post.normalRT);
  const scenePass = observedFars.find((e) => e.rt === post.sceneRT);
  assert.ok(normalPass, 'normalRT pass executed');
  assert.ok(scenePass, 'sceneRT pass executed');
  assert.equal(normalPass.far, 165, 'normalRT renders with bounded outlineFar');
  assert.notEqual(normalPass.p22, fullP22, 'projectionMatrix updated for bounded outlineFar during normalRT');
  assert.equal(scenePass.far, 2600, 'sceneRT renders with full camera.far');
  assert.equal(scenePass.p22, fullP22, 'sceneRT uses full camera projectionMatrix');
  assert.equal(post.uniforms.tVisibleDepth.value, post.sceneRT.depthTexture);
  assert.equal(post.sceneRT.depthTexture.format, THREE.DepthFormat);
  assert.notEqual(post.sceneRT.depthTexture, post.normalRT.depthTexture);

  // A foreground detail can occlude ink even if it skips the normals pass.
  // The same depth must remain available to the fog with outlines disabled.
  const packed = new ToonPost(fakeRenderer, scene, camera, { stencil: true });
  packed.uniforms.uOutline.value = packed.uniforms.uBloom.value = 0;
  packed.setSize(800, 600);
  packed.setSize(390, 844);
  observedFars.length = 0;
  packed.render(1.1);
  assert.equal(packed.sceneRT.depthTexture.format, THREE.DepthStencilFormat);
  assert.equal(packed.sceneRT.depthTexture.type, THREE.UnsignedInt248Type);
  assert.equal(packed.uniforms.tVisibleDepth.value, packed.sceneRT.depthTexture);
  assert.ok(!observedFars.some((e) => e.rt === packed.normalRT));
  assert.ok(observedFars.some((e) => e.rt === packed.sceneRT));

  // Verify camera.far and projectionMatrix are restored even if drawNormals throws.
  shouldThrow = true;
  assert.throws(() => post.drawNormals(), /simulated normal pass error/);
  assert.equal(camera.far, 2600, 'camera.far restored after drawNormals error');
  assert.equal(camera.projectionMatrix.elements[10], fullP22, 'projectionMatrix restored after drawNormals error');

  // Verify composite shader decodes tDepth with uNormalFar, preserves prior 25% orbital/space
  // fade when unbounded, and fades smoothly to 0 before uNormalFar when bounded on surface.
  const frag = post.compositeMat.fragmentShader;
  assert.ok(frag.includes('perspectiveDepthToViewZ(z, uNear, uNormalFar)'), 'linDepth decodes tDepth with uNormalFar');
  assert.ok(frag.includes('(uNormalFar - z * (uNormalFar - uNear)) / (uNormalFar * uNear)'), 'invDepth uses uNormalFar');
  assert.ok(frag.includes('smoothstep(60.0, 450.0, dist) * 0.75'), 'unbounded realms keep original 25% >450m silhouette fade');
  assert.ok(frag.includes('uNormalFar < uFar - 0.5') && frag.includes('uNormalFar * 0.92'), 'bounded surface realm fades to zero before uNormalFar');

  // Verify default / orbital (outlineFar = Infinity) leaves camera.far untouched and uNormalFar === uFar.
  shouldThrow = false;
  observedFars.length = 0;
  const orbitalPost = new ToonPost(fakeRenderer, scene, camera);
  orbitalPost.uniforms.uBloom.value = 0;
  assert.equal(orbitalPost.outlineFar, Infinity, 'ToonPost defaults to unbounded outlineFar for non-surface realms');
  orbitalPost.render(2.0);
  assert.equal(orbitalPost.uniforms.uNormalFar.value, 2600, 'unbounded realm sets uNormalFar equal to full camera.far');
  const orbNormal = observedFars.find((e) => e.rt === orbitalPost.normalRT);
  assert.equal(orbNormal.far, 2600, 'unbounded normalRT renders with full camera.far');
  assert.equal(orbNormal.p22, fullP22, 'unbounded normalRT keeps full projectionMatrix');
}

// --- Real buildRoom / buildHallway / buildPod structural shell vs interior shadow casters ---
{
  const priorDoc = globalThis.document;
  const grad = { addColorStop() {} };
  const ctx = new Proxy({}, { get: (_, k) => (String(k).startsWith('create') ? () => grad : () => {}) });
  globalThis.document = { createElement: () => ({ width: 64, height: 64, getContext: () => ctx }) };
  try {
    const scene = new THREE.Scene();
    const toon = new Toon();
    const mats = createMaterials(toon);

    const rb = new Builder();
    const rsb = new Builder();
    const room = buildRoom(scene, { builder: rb, shellBuilder: rsb, mats, rng: rng(1337), lights: scene });
    const roomGroup = rb.finish(scene);
    const roomShellGroup = rsb.finish(roomGroup);

    const hb = new Builder();
    const hsb = new Builder();
    buildHallway(scene, { builder: hb, shellBuilder: hsb, mats, rng: rng(99), lights: scene });
    buildPod(scene, { builder: hb, shellBuilder: hsb, mats, rng: rng(777), lights: scene });
    const hallGroup = hb.finish(scene);
    const hallShellGroup = hsb.finish(hallGroup);

    // Mirror src/main.js shadow-caster marking
    for (const root of [roomGroup, hallGroup]) SunShadow.mark(root, { cast: false });
    for (const root of [roomShellGroup, hallShellGroup]) SunShadow.mark(root);
    for (const d of room.doors) SunShadow.mark(d.mesh, { cast: !!d.exterior });

    const roomShellMeshes = roomShellGroup.children.filter((o) => o.isMesh && o.material?.isMeshToonMaterial);
    const roomInteriorMeshes = roomGroup.children.filter((o) => o !== roomShellGroup && o.isMesh && o.material?.isMeshToonMaterial);
    assert.ok(roomShellMeshes.length >= 4, 'roomShellGroup contains walls, roof/floor slabs, frames, and ramp');
    assert.ok(roomShellMeshes.every((m) => m.castShadow && m.receiveShadow), 'all structural room shell meshes cast and receive shadows');
    assert.ok(roomShellMeshes.some((m) => m.material === mats.wall), 'opaque exterior walls and airlock tower are in roomShellGroup');
    assert.ok(roomShellMeshes.some((m) => m.material === mats.dark), 'ceiling/floor slabs are in roomShellGroup');
    assert.ok(roomShellMeshes.some((m) => m.material === mats.base), 'exterior airlock ramp is in roomShellGroup');
    assert.ok(roomInteriorMeshes.length >= 8, 'roomGroup keeps interior detail meshes separate');
    assert.ok(roomInteriorMeshes.every((m) => !m.castShadow && m.receiveShadow), 'interior room detail receives shadows without casting');

    const hallShellMeshes = hallShellGroup.children.filter((o) => o.isMesh && o.material?.isMeshToonMaterial);
    const hallInteriorMeshes = hallGroup.children.filter((o) => o !== hallShellGroup && o.isMesh && o.material?.isMeshToonMaterial);
    assert.ok(hallShellMeshes.length >= 3, 'hallShellGroup contains hallway/pod walls, roofs, and pod mullions');
    assert.ok(hallShellMeshes.every((m) => m.castShadow && m.receiveShadow), 'all hallway/pod structural shell meshes cast and receive shadows');
    assert.ok(hallInteriorMeshes.every((m) => !m.castShadow && m.receiveShadow), 'interior hallway/pod detail receives shadows without casting');

    // Exterior sliding airlock doors cast shadows; interior hallway door does not.
    assert.equal(room.doors.length, 3, 'room builds hallway door + 2 airlock doors');
    assert.equal(room.doors[0].exterior, false, 'hallway door is interior');
    assert.equal(room.doors[0].mesh.castShadow, false, 'interior hallway door does not cast exterior sun shadows');
    assert.equal(room.doors[1].exterior, true, 'inner airlock door is exterior-facing');
    assert.equal(room.doors[1].mesh.castShadow, true, 'inner airlock door casts sun shadows');
    assert.equal(room.doors[2].exterior, true, 'outer airlock door is exterior-facing');
    assert.equal(room.doors[2].mesh.castShadow, true, 'outer airlock door casts sun shadows');
  } finally {
    globalThis.document = priorDoc;
  }
}

console.log('sunShadow and material registry tests passed');
