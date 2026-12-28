// Node tests for SunShadow dirty checking (src/sunShadow.js) and
// signature-based material deduplication (src/materials.js).
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const THREE = await import('three');
const { SunShadow, createDynamicCasterTracker } = await import('../src/sunShadow.js');
const { Toon } = await import('../src/builder.js');
const { materialSignature, createMaterialRegistry } = await import('../src/materials.js');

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

console.log('sunShadow and material registry tests passed');
