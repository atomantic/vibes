// Node tests for SunShadow dirty checking (src/sunShadow.js) and
// signature-based material deduplication (src/materials.js).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const root = new URL('../vendor/three/', import.meta.url).href;
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === 'three') return { url: root + 'three.module.min.js', shortCircuit: true };
    return next(spec, ctx);
  },
});

const THREE = await import('three');
const { SunShadow } = await import('../src/sunShadow.js');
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
