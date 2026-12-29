// World-space weapon feedback stays coupled to the active tool even during
// frame swaps. None of the moving parts may move the gameplay aim point.
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();
const THREE = await import('three');
const { Toon } = await import('../src/builder.js');
const { FRAMES } = await import('../src/armory.js');
const { buildFrameModel, buildFieldTool } = await import('../src/frameModels.js');
const { WeaponFx } = await import('../src/weaponFx.js');
const { Gear } = await import('../src/gear.js');

const toon = new Toon();
const mats = { suitWhite: toon.make(), shipHullDark: toon.make({ color: 0x281531 }), screenBody: toon.make({ color: 0x203040 }) };
function assertBatched(model) {
  let draws = 0;
  model.traverse((part) => {
    if (!part.geometry) return;
    draws++;
    for (const a of Object.values(part.geometry.attributes)) {
      assert.ok(a.array.every(Number.isFinite));
    }
  });
  assert.ok(draws <= 7, 'two batched assemblies plus a single dial');
}

for (const frame of FRAMES) {
  const model = buildFrameModel(mats, frame);
  assertBatched(model);
  const { gauge, indicate, cycle, flare, tip } = model.userData;
  const colors = gauge.geometry.attributes.color;
  const idle = colors.array.slice(), version = colors.version;
  indicate(1, 1);
  assert.equal(colors.version, version, 'steady state does not upload dial geometry');
  indicate(0.5, 1);
  const low = colors.array.slice();
  assert.notDeepEqual(low, idle, 'reserve follows heat');
  indicate(0.5, 0.5);
  assert.notDeepEqual(colors.array, low, 'lance changes without a heat change');
  indicate(0.5, 0.5, true);
  assert.ok(gauge.geometry.drawRange.start > 0, 'jam replaces the chevron with a cross');
  indicate(1, 1, false, true);
  assert.notDeepEqual(colors.array.slice(0, 12), idle.slice(0, 12), 'overclock changes the reserve lamps');
  indicate(1, 1);
  assert.equal(gauge.geometry.drawRange.start, 0);
  assert.deepEqual(colors.array.slice(0, 240), idle.slice(0, 240), 'jam clears cleanly');

  const breech = model.getObjectByName('Breech');
  const pose = (charge, reduced = false) => {
    cycle(0, 0, reduced, charge);
    model.updateMatrixWorld();
    assert.ok(flare.getWorldPosition(new THREE.Vector3()).distanceTo(tip) < 1e-6);
    return breech.matrix.toArray();
  };
  const rest = pose(1);
  assert.notDeepEqual(pose(0.42), rest, frame.name + ' mechanism shows recharge after the shot');
  assert.deepEqual(pose(0.42, true), rest);
  assert.deepEqual(pose(1), rest);
}

for (const id of ['multitool', 'grapple']) {
  const tool = buildFieldTool(mats, id);
  assertBatched(tool);
  const { drive, tip } = tool.userData;
  const rotor = tool.getObjectByName(id === 'multitool' ? 'Collet' : 'Winch');
  const idle = rotor.quaternion.clone();
  drive(0.1, 1, 0.6, false, false, false, true);
  assert.ok(idle.angleTo(rotor.quaternion) < 1e-6, 'no rotation in reduced motion');
  drive(0.1, 1, 0.6);
  assert.ok(idle.angleTo(rotor.quaternion) > 0.1);
  const moving = rotor.quaternion.clone();
  drive(0, 1, 0.6);
  assert.ok(moving.angleTo(rotor.quaternion) < 1e-6, 'pause freezes motion');
  drive(0.1, -1, 1);
  assert.ok(idle.angleTo(rotor.quaternion) < 1e-6, 'rewinds with line travel');
  assert.deepEqual(tip.toArray(), [0, 0.01, id === 'grapple' ? -0.3 : -0.4]);
}

// In portrait the fire control sits over the usual right shoulder position.
// The muzzle, collision probe and rendered barrel must still agree.
const blaster = buildFrameModel(mats, FRAMES[0]);
const rig = {
  hand: new THREE.Group(), claw: new THREE.Group(), hook: { state: 'idle' },
  controls: {}, models: { blaster }, tool: 'blaster', _draw: 1, _kick: 0,
  _q: new THREE.Quaternion(), _v: new THREE.Vector3(), _tip: new THREE.Vector3(),
  cover: () => null,
};
rig.hand.add(blaster);
function dialOffset(aspect, zoom) {
  rig.camera = new THREE.PerspectiveCamera(70, aspect, 0.01, 200);
  rig.controls.adsZoom = zoom;
  Gear.prototype._placeHand.call(rig, 0, true);
  const { gauge, flare } = blaster.userData;
  assert.ok(flare.getWorldPosition(new THREE.Vector3()).distanceTo(rig._tip) < 1e-6);
  return gauge.getWorldPosition(new THREE.Vector3()).project(rig.camera).x;
}
assert.ok(Math.abs(dialOffset(390 / 844, 0)) < 0.1, 'portrait dial between thumbs');
assert.ok(dialOffset(16 / 9, 0) > 0.3, 'landscape hip fire stays to the side');
assert.ok(Math.abs(dialOffset(16 / 9, 1)) < 0.1, 'aiming centers the instrument');

const scene = new THREE.Scene();
const hand = new THREE.Group();
hand.position.set(24, 3, -9);
hand.rotation.set(0.43, -0.56, -0.36);
hand.updateMatrixWorld(true);
for (const reduced of [false, true]) {
  const fx = new WeaponFx(scene, reduced);
  fx.vent(hand);
  fx.update(0, true);
  const live = fx.particles.filter((p) => p.ttl > 0);
  if (reduced) {
    assert.equal(live.length, 0);
    assert.equal(fx.strokes.mesh.visible, false);
  } else {
    const sources = live.map((p) => hand.worldToLocal(p.pos.clone()));
    assert.ok(sources.some((p) => p.x > 0) && sources.some((p) => p.x < 0));
    assert.ok(sources.every((p) => p.length() < 0.2), 'both ports travel with the hand');
    assert.equal(fx.strokes.mesh.geometry.instanceCount, live.length);
  }
  fx.impact(hand.position, new THREE.Vector3(0, -1, 0), 'rook', 'critical');
  fx.update(1 / 60, true);
  const instances = fx.strokes.mesh.geometry;
  assert.ok(instances.attributes.head.array.every(Number.isFinite), 'vertical impacts stay finite');
  assert.equal(instances.instanceCount === 1, reduced);
  fx.update(0.6, true);
  fx.update(0, true);
  assert.equal(instances.instanceCount, 0, 'vent and impact expire in the shared pool');
}
console.log('Weapon instruments, moving tools, discharge and cooling passed.');
