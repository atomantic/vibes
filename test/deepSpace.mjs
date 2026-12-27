// Headless Three scenes, real orbital weapon simulation and pack accounting.
import assert from 'node:assert/strict';
import { registerThreeLoader, mockLocalStorage } from './helpers.mjs';

registerThreeLoader();
const THREE = await import('three');
const { STAR_SYSTEMS } = await import('../src/galaxyMap.js');
const { DeepSpace, SURVEYS } = await import('../src/deepSpace.js');
const { SpaceMiner } = await import('../src/spaceMining.js');
const { FieldSurvey } = await import('../src/fieldSurvey.js');
const { Pack, ITEMS } = await import('../src/inventory.js');
const { Codex } = await import('../src/codex.js');

mockLocalStorage();
const scene = new THREE.Scene();
const field = new DeepSpace(scene);
const origin = new THREE.Vector3(0, 1100, 0);
const eye = new THREE.Vector3(0, 1108, 22);
const forward = new THREE.Vector3(0, 0, -1);
const step = 1 / 60;
const [home, ...destinations] = STAR_SYSTEMS;
assert.deepEqual(Object.keys(SURVEYS).sort(), destinations.map(s => s.id).sort());
assert.equal(new Set(Object.values(SURVEYS).map(row => row.name)).size, destinations.length);
assert.equal(new Set(Object.values(SURVEYS).map(row => row.observation)).size, destinations.length);
assert.equal(field.active, false);
assert.equal(field.update(step, 0, eye, origin), 0);

const shuttle = {
  group: new THREE.Group(),
  get forward() { return new THREE.Vector3(1, 0, 0).applyQuaternion(this.group.quaternion); },
};
const layouts = new Set();
for (const system of destinations) {
  const { id, conflictTier, primaryOre } = system;
  const t = field.enter(system);
  assert.equal(field.active, true);
  assert.equal(field.system, system);
  assert.equal(scene.children.length, 1);
  assert.equal(t, field.target);
  assert.equal(t.name, SURVEYS[id].name);
  assert.ok(t.pos.distanceTo(origin) > 150 && t.pos.distanceTo(origin) < 355, id + ' reachable');
  assert.ok(t.pos.clone().sub(origin).normalize().dot(forward) > .93, id + ' inside view at arrival');
  assert.ok(t.observation.length > 60);
  for (const [item, count] of Object.entries(t.reward)) {
    assert.ok(ITEMS[item] && count > 0 && Number.isSafeInteger(count));
  }
  assert.equal(field.update(step, 2, eye, origin), 0, 'safe at arrival');
  assert.equal(field.warning, '');
  assert.equal(field.surveyed, false);
  assert.equal(field.solids.length, field.asteroids.length + 1);
  assert.equal(field.solids.at(-1).position, t.pos);
  const snapshot = () => JSON.stringify(field.asteroids.map(a => [a.position.toArray(), a.userData.ore]));
  const layout = snapshot();
  assert.ok(!layouts.has(layout));
  layouts.add(layout);

  const route = new THREE.Line3(origin, t.pos);
  const mines = field.asteroids.filter(a => a.userData.mine);
  assert.equal(mines.length, [0, 0, 1, 3][conflictTier]);
  for (const a of field.asteroids) {
    const { r, hp, ore } = a.userData;
    assert.ok(a.position.distanceTo(origin) + r < 450, id + ' inside flight radius');
    assert.ok(a.position.distanceTo(origin) - r > 75, id + ' clear spawn');
    assert.equal(hp, ore.hp);
    assert.ok(ITEMS[ore.item]);
    const p = route.closestPointToPoint(a.position, true, new THREE.Vector3());
    assert.ok(p.distanceTo(a.position) > r + 7, id + ' clear approach');
  }
  const codex = new Codex();
  const pack = new Pack(codex);
  const survey = new FieldSurvey(field, pack);
  assert.equal(pack.completeSurvey(id, t.reward), false, 'cannot claim an unvisited survey');
  codex.edit(() => codex.visitedSystems.add(id));
  const olderTab = new Codex();
  assert.equal(olderTab.visitedSystems.has(id), true, 'arrival persists before completion');
  assert.equal(olderTab.fieldSurveys.has(id), false);
  assert.equal(survey.card.name, system.name);
  assert.equal(survey.card.count, layouts.size - 1);
  assert.equal(survey.sample(mines[0]), false, 'mine salvage cannot count as a survey sample');
  assert.equal(survey.update(t.pos), undefined, 'approach alone does not count');
  const miner = new SpaceMiner(new THREE.Scene(), {
    space: field, pack, onHarvest: (_, body) => survey.sample(body),
  });
  shuttle.group.position.copy(origin);
  shuttle.group.rotation.set(0, Math.PI / 2, 0);
  const aim = miner.findTarget(origin, shuttle.forward);
  assert.ok(aim?.isCrystal, id + ' immediate lock');
  assert.equal(aim.item, primaryOre, id + ' advertised mineral');
  assert.equal(survey.targets(origin)[0].pos, aim.asteroid.position, 'HUD leads to a lockable vein');
  for (let i = 0; i < 120 && !aim.asteroid.userData.cracked; i++) {
    miner.update(step, { active: true, firing: true, shuttle });
  }
  assert.equal(aim.asteroid.visible, false);
  assert.equal(pack.count(primaryOre), aim.asteroid.userData.ore.yield[primaryOre]);
  assert.equal(survey.sampled, true);
  assert.equal(survey.targets(origin)[0].pos, t.pos, 'lead switches to relic after harvest');
  const near = t.pos.clone().add(new THREE.Vector3(0, 0, 82));
  assert.equal(survey.update(t.pos.clone().add(new THREE.Vector3(0, 0, 86))), undefined);
  if (system === destinations[0]) {
    // Room for just the first item must not grant a partial reward.
    const fill = pack.add('ferrite', 1000);
    const full = { ...codex.pack };
    assert.equal(survey.update(near), 'full');
    assert.equal(survey.update(near), undefined, 'cargo warning fires only once');
    assert.equal(survey.logged, false);
    assert.deepEqual(codex.pack, full);
    pack.drop('ferrite', fill);
  }
  const before = { ...codex.pack };
  assert.equal(survey.update(near), 'logged');
  assert.equal(field.surveyed, true);
  assert.equal(survey.card.count, layouts.size);
  for (const [item, qty] of Object.entries(t.reward)) {
    assert.equal(pack.count(item), (before[item] ?? 0) + qty);
  }
  const paid = { ...codex.pack };
  assert.equal(survey.update(near), undefined);
  assert.equal(new Pack(olderTab).completeSurvey(id, t.reward), false, 'stale tab cannot claim twice');
  assert.deepEqual(olderTab.pack, paid);
  codex.reload();
  assert.equal(survey.logged, true);
  assert.deepEqual(codex.pack, paid);
  miner.reset();
  assert.ok(aim.asteroid.visible && !aim.asteroid.userData.cracked);
  if (mines.length) {
    const mine = mines[0];
    const approach = mine.position.clone().sub(origin).normalize();
    const warning = mine.position.clone().addScaledVector(approach, -75);
    const danger = mine.position.clone().addScaledVector(approach, -32);
    assert.equal(field.update(step, 3, eye, warning), 0);
    assert.match(field.warning, /mine/i);
    assert.equal(field.update(step, 4, eye, danger), conflictTier === 3 ? 38 : 26);
    assert.equal(field.update(step, 4 + step, eye, danger), 0, 'pulse cooldown');
    shuttle.group.position.copy(warning);
    shuttle.group.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), approach);
    assert.equal(miner.findTarget(warning, approach)?.asteroid, mine);
    miner.toggleWeapon();
    for (let i = 0; i < 120 && mine.visible; i++) miner.update(step, { active: true, firing: true, shuttle });
    assert.equal(mine.visible, false, 'beam disarms mine');
    assert.equal(field.update(2, 6, eye, danger), 0, 'disarmed mine is safe');
    assert.equal(field.warning, '');
    miner.update(46);
    assert.equal(mine.visible, true);
    assert.ok(field.update(step, 53, eye, danger) > 0, 'replenished mine is armed');
  }
  field.update(step, 60, eye, t.pos);
  field.update(2, 62, eye, t.pos);
  field.group.updateMatrixWorld();
  const assets = new Set();
  field.group.traverse(o => {
    assert.ok(o.matrixWorld.elements.every(Number.isFinite));
    if (o.geometry) assets.add(o.geometry);
    if (o.material) assets.add(o.material);
    if (o.isInstancedMesh) assets.add(o);
    const volume = o.material?.uniforms?.field?.value;
    if (volume) assets.add(volume);
  });
  assert.ok([...assets].some(o => o.isData3DTexture), 'shared noise volume');
  const disposed = new Set();
  for (const asset of assets) asset.addEventListener('dispose', () => {
    assert.ok(!disposed.has(asset), 'release shared resources only once');
    disposed.add(asset);
  });
  field.enter(system);
  survey.reset();
  assert.equal(survey.sample(aim.asteroid), false, 'already logged');
  assert.equal(survey.update(near), undefined);
  assert.equal(field.surveyed, true);
  assert.equal(assets.size, disposed.size, 'released every GPU asset on warp');
  assert.equal(snapshot(), layout, id + ' deterministic return');
  field.enter(home);
  assert.equal(survey.card, null);
  // Unload the hold before the next journey, retaining all observations.
  for (const [item, qty] of Object.entries(codex.pack)) pack.drop(item, qty);
  assert.equal(field.active, false);
  assert.equal(field.surveyed, false);
  assert.equal(scene.children.length, 0);
  assert.equal(field.solids.length, 0);
  assert.equal(field.asteroids.length, 0);
}
field.leave();
const finalLog = new Codex();
assert.equal(finalLog.fieldSurveys.size, destinations.length);
assert.equal(finalLog.visitedSystems.size, STAR_SYSTEMS.length);
finalLog.reset();
assert.equal(new Codex().fieldSurveys.size, 0);
console.log('deepSpace: 13 surveys, approach lanes, mining, sentries, cargo, reload and cleanup passed');
