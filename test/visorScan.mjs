// Pure-Node unit tests for No Man's Sky Analysis Visor Biometric Scanner & Serath Biomes.
import assert from 'node:assert/strict';
import { mockLocalStorage, registerThreeLoader } from './helpers.mjs';
import { Codex } from '../src/codex.js';
import { Pack, STACK } from '../src/inventory.js';

registerThreeLoader();

const THREE = await import('three');
const { VisorScanner, BIO_SPECIES, BIO_TOTAL } = await import('../src/visorScan.js');
const { SerathBiomes } = await import('../src/biomes.js');
const { Controls } = await import('../src/controls.js');
const { traceCover } = await import('../src/cover.js');

assert.ok(BIO_TOTAL >= 9, 'At least 9 distinct scannable species, constructs & biome wonders');

const scene = new THREE.Scene();
const biomes = new SerathBiomes(scene, { ground: () => -2.5 });
assert.ok(biomes.scanTargets.length >= 5, 'Biomes register Fungal Grove, KSS Albatross wreck & First Choir arches as scan targets');
assert.ok(biomes.obstacles.length > 10, 'Biomes register collision obstacles');

// Compare world-space contact with the independently merged, rotated model.
// A circle around the crash site would both miss the prow and seal the gap.
{
  const { wreck, wreckFloor, obstacles } = biomes;
  wreck.updateMatrixWorld(true);
  const point = (x, y, z) => wreck.localToWorld(new THREE.Vector3(x, y, z));
  const floor = (x, z) => Math.max(-2.5, wreckFloor.span(x, z)?.y1 ?? -Infinity);
  const walker = Object.assign(Object.create(Controls.prototype), {
    allowed: [{ all: true, y: floor }], obstacles, jetFlight: true,
  });
  for (const [name, x, z] of [['prow', 18, 0], ['cockpit', 12, 0], ['bridge', -9, 0],
    ['wing', -5, 7], ['port engine', -15, -5.2], ['starboard engine', -15, 5.2], ['recorder', 4.5, 5.4]]) {
    const sky = point(x, 20, z);
    const down = new THREE.Vector3(0, -1, 0);
    const hit = new THREE.Raycaster(sky, down).intersectObject(wreck).find((h) => h.object.isMesh);
    const shot = traceCover(obstacles, sky, down, 25);
    assert.ok(hit && shot?.obstacle.wreck && Math.abs(shot.t - hit.distance) < 0.25, name + ' stops shots at the mesh');
    const top = walker.floorAt(sky.x, sky.z, { near: sky.y });
    assert.ok(top >= hit.point.y && top - hit.point.y < 0.7, name + ' supports a landing');
    assert.ok(walker.canStandAt(sky.x, top, sky.z) && !walker.canStandAt(sky.x, top - 0.1, sky.z), name + ' is solid');
  }
  const aft = point(-12, 0.76, 0);
  assert.ok(walker.canStandAt(...aft.toArray()), 'walk beneath the raised stern');
  walker.pos = aft;
  const ceiling = walker._ceiling(aft.y + 1.8, aft.y + 10);
  assert.ok(ceiling > aft.y + 2.5 && ceiling < aft.y + 3, 'jetpack stops beneath the cargo hold');
  assert.equal(walker.clearanceHeight(...aft.toArray()), aft.y);
  const bow = point(12, 0.76, 0);
  assert.ok(!walker.canStandAt(...bow.toArray()) && !walker.free(bow.x, bow.z), 'neither walker nor rover fits in the bow');
  const recovered = walker.clearanceHeight(...bow.toArray());
  assert.ok(walker.canStandAt(bow.x, recovered, bow.z) && recovered > bow.y + 4, 'clear all overlapping plates');
  const trim = point(11.88, 0.76, 4.27);
  assert.ok(walker.canStandAt(...trim.toArray()), 'stand against the painted bow stripe');
  assert.ok(!walker.canStandAt(...point(11.88, 0.76, 4.21).toArray()), 'plating behind the stripe is solid');
  assert.ok(Math.abs(walker.floorAt(trim.x, trim.z, { near: trim.y }) - trim.y) < 0.01, 'paint is not a step');
  const gap = point(2.3, 0.76, 5.3);
  assert.ok(walker.canStandAt(...gap.toArray()), 'space beside the recorder is open');
}
assert.equal(biomes.claimWreckSalvage(), true, 'KSS Albatross salvage pod claims once');
assert.equal(biomes.claimWreckSalvage(), false, 'KSS Albatross salvage pod deduplicates');
biomes.update(0.05, 1.5, true);

const pack = new Pack(new Codex({ persist: false }));
let completed = null;
const scanner = new VisorScanner({ pack, onComplete: (d) => { completed = d; } });

// Aim straight at the Bioluminescent Fungal Grove
const fungalTarget = biomes.scanTargets.find((t) => t.id === 'fungal');
const origin = fungalTarget.pos.clone().add(new THREE.Vector3(0, 0, 24));
const dir = new THREE.Vector3(0, 0, -1);

const mid = scanner.update(0.5, { active: true, origin, dir, biomes });
assert.ok(mid && mid.id === 'fungal' && mid.progress > 0.3 && mid.progress < 0.7, 'VisorScanner locks onto biome target and advances progress');
assert.equal(completed, null, 'Not yet complete mid-scan');

const done = scanner.update(0.8, { active: true, origin, dir, biomes });
assert.ok(done && done.scanned && done.progress === 1, 'VisorScanner completes scan at 100%');
assert.ok(completed && completed.id === 'fungal' && completed.count === 1, 'onComplete fires with discovery count');
assert.equal(pack.count('beryl'), BIO_SPECIES.fungal.reward.beryl, 'Discovery resource reward deposited into pack');

// Already-scanned species reports scanned immediately without re-awarding
completed = null;
const repeat = scanner.update(0.5, { active: true, origin, dir, biomes });
assert.equal(repeat.scanned, true, 'Repeat visor look recognizes already-scanned discovery');
assert.equal(completed, null, 'Already-scanned species does not duplicate reward');

const aim = { active: true, origin, dir, biomes };
const store = mockLocalStorage();
for (const ferriteRoom of [0, 10]) {
  store.clear();
  const codex = new Codex({ listen: false });
  const cargo = new Pack(codex);
  const discoveries = [];
  let blocked = 0;
  const visor = new VisorScanner({
    codex,
    pack: cargo,
    onComplete: (event) => discoveries.push(event),
    onFull: () => blocked++,
  });
  const wreckAim = {
    active: true,
    origin: new THREE.Vector3(0, 0, 24),
    dir,
    biomes: { scanTargets: [{ id: 'freighter', pos: new THREE.Vector3() }] },
  };
  visor.skillYieldMul = 1.5;
  const ferrite = cargo.capacity * STACK - ferriteRoom;
  cargo.add('ferrite', ferrite);
  assert.equal(visor.update(1.2, wreckAim).scanned, false, 'a blocked scan stays unclaimed');
  assert.equal(blocked, 1);
  assert.deepEqual(discoveries, []);
  assert.equal(codex.scannedBio.has('freighter'), false);
  assert.equal(cargo.count('ferrite'), ferrite, 'a partial fit deposits none of the batch');
  assert.equal(cargo.count('sungold'), 0);
  visor.update(1.2, wreckAim);
  assert.equal(blocked, 1, 'holding the visor on target reports full only once');

  cargo.drop('ferrite', 2 * STACK);
  assert.equal(visor.update(1.2, wreckAim).scanned, false, 'making room still requires another scan attempt');
  visor.update(0);
  cargo.onChange = () => {
    const saved = new Codex({ listen: false });
    assert.equal(saved.scannedBio.has('freighter'), true, 'the pack edit saves the scan with the reward');
    assert.equal(saved.pack.ferrite, ferrite - 2 * STACK + 38);
    assert.equal(saved.pack.sungold, 15);
  };
  assert.equal(visor.update(1.2, wreckAim).scanned, true);
  assert.equal(discoveries.length, 1);
  assert.deepEqual(discoveries[0].deposited, { ferrite: 38, sungold: 15 });
}

{
  store.clear();
  const stale = new Codex({ listen: false });
  const cargo = new Pack(stale);
  const visor = new VisorScanner({
    codex: stale,
    pack: cargo,
    onComplete: () => assert.fail('a discovery saved by another tab must not pay twice'),
    onFull: () => assert.fail('a saved discovery must not report full'),
  });
  assert.equal(visor.update(0.5, aim).scanned, false);
  const other = new Codex({ listen: false });
  const otherVisor = new VisorScanner({ codex: other, pack: new Pack(other) });
  assert.equal(otherVisor.update(1.2, aim).scanned, true);
  assert.equal(stale.scannedBio.has('fungal'), false, 'the first tab has not seen a storage event');
  assert.equal(visor.update(0.8, aim).scanned, true, 'completion adopts the already-recorded scan');
  assert.equal(cargo.count('beryl'), BIO_SPECIES.fungal.reward.beryl);
  assert.equal(visor.update(1.2, aim).scanned, true);
}

for (const codex of [null, new Codex({ persist: false })]) {
  const visor = new VisorScanner({ codex });
  assert.equal(visor.update(1.2, aim).scanned, true, 'a scanner without a pack still records discoveries');
  assert.equal(visor.count, 1);
}

console.log('visorScan & biomes: Analysis Visor biometric scanning, rewards, Fungal Grove, Wreck & Choir Arches passed');
