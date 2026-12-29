// Guard the articulated survey crew's fit, draw cost and interaction states.
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';
registerThreeLoader();

const THREE = await import('three');
const { Crew, CREW, crewFigure } = await import('../src/crew.js');
const { Toon } = await import('../src/builder.js');

const toon = new Toon();
const mats = { suitWhite: toon.make({ color: 0xeae6f5 }) };
const crew = new Crew(new THREE.Scene(), { mats, toon });
const ready = [];
const bounds = new THREE.Box3();
for (const { figure, who } of crew.members) {
  const sleeper = crewFigure(mats, toon, who, { asleep: true });
  assert.equal(sleeper.userData.lids, null, 'sleeping faces have permanently closed eyes');
  assert.ok(figure.userData.lids.visible);
  for (const body of [sleeper, figure]) {
    let meshes = 0, triangles = 0;
    body.traverse((node) => {
      if (node.userData.inkReady) ready.push(node.userData.inkReady);
      if (!node.isMesh) return;
      meshes++;
      const { attributes, index } = node.geometry;
      triangles += index.count / 3;
      assert.equal(node.material.vertexColors, true);
      for (const a of Object.values(attributes)) {
        assert.equal(a.count, attributes.position.count);
        assert.ok(a.array.every(Number.isFinite), 'no invalid colours, positions or normals');
      }
      assert.ok(index.array.every(i => i < attributes.position.count));
    });
    assert.ok(meshes <= 8, 'painted details batched by pivot and layer');
    assert.ok(triangles < 10000, 'bound the geometry in the always-loaded bay');
    bounds.setFromObject(body, true);
    assert.equal(bounds.min.y, 0, 'the crew stand on the floor');
    assert.ok(bounds.max.y > 1.65 && bounds.max.y < 2, who.name + ' fits the pod');
  }
  assert.ok(bounds.setFromObject(sleeper, true).max.x < 0.4);
  assert.ok(bounds.min.x > -0.4);
  assert.ok(bounds.max.z < 0.3 && bounds.min.z > -0.3, 'no mug or hand through the back of the pod');
}
await Promise.all(ready);

crew.setUp(true);
const { figure, who } = crew.members[0];
const { head, lids, mouth, upperBody } = figure.userData;
const eye = figure.localToWorld(new THREE.Vector3(0.65, 1.9, 1.1));
let blink = false, opening = false;
for (let i = 0; i < 340; i++) {
  crew.update(i / 60, 1 / 60, eye);
  if (!lids.visible) blink = true;
  if (blink && lids.visible && lids.scale.y === 1) opening = true;
  assert.ok(Math.abs(upperBody.position.y - 1.04) < 0.01);
}
assert.ok(blink && opening, 'lids close and reopen');
assert.ok(head.rotation.x < 0 && head.rotation.y > 0, 'tracks a player above and to the left');
const lines = ['A test line.', 'One more.'];
assert.equal(crew.talk(who.id, lines).line, lines[0]);
crew.update(6, 1 / 30, eye);
assert.ok(mouth.scale.y > 1, 'talk animates the mouth');
const before = [mouth.scale.y, head.rotation.x, lids.scale.y];
crew.update(7, 0, new THREE.Vector3());
assert.deepEqual([mouth.scale.y, head.rotation.x, lids.scale.y], before, 'pause holds the pose');
assert.equal(crew.talk(who.id, lines).line, lines[1]);
crew.talk(CREW[1].id, lines);
crew.update(7, 1 / 30, eye);
assert.equal(mouth.scale.y, 1, 'dialogue interruption ends the old speaker’s motion');
crew.setUp(false);
assert.equal(crew.strangers.length, CREW.length);
assert.ok(crew.members.every(({ figure, turn }) => !turn && figure.userData.mouth.scale.y === 1));
assert.ok(crew.obstacles.every(o => o.y1 < 0));
console.log('crew: sleeping and awake geometry, tracking, blinks, speech interruption, pause and reset passed');
