import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();
const THREE = await import('three');
const { Interactables } = await import('../src/interact.js');
const { CRYSTAL_TYPES, crystalName, radarSamples } = await import('../src/codex.js');

const origin = new THREE.Vector3();
const sites = [0, 4, 0, 2, 2, 1, 3, 4].map((typeIndex, index) =>
  ({ typeIndex, index, x: 10 * index, y: 0, z: 0 }));
const log = { crystals: new Set([1]), crystalTypes: new Set([CRYSTAL_TYPES[0].id, CRYSTAL_TYPES[4].id]) };
const heard = radarSamples(sites, log, origin);
assert.deepEqual(heard.map(a => a.index), [3, 5, 6, 0, 2, 4]);
assert.ok(heard.slice(0, 3).every(a => a.fresh));
assert.equal(crystalName(heard[0].typeIndex), 'ROSE SELENITE');
assert.equal(radarSamples(sites, log, new THREE.Vector3(41, 0, 0), 1)[0].index, 4);
assert.ok(!('dist' in sites[0]), 'the scanner never annotates the shared world');
log.crystalTypes = new Set(CRYSTAL_TYPES.map(t => t.id));
assert.deepEqual(radarSamples(sites, log, origin, 3).map(a => a.index), [0, 2, 3]);
log.crystals = new Set(sites.map(a => a.index));
assert.deepEqual(radarSamples(sites, log, origin), []);

const scanner = new Interactables(new THREE.Scene());
const camera = new THREE.PerspectiveCamera();
const advance = dt => scanner.update(dt, dt, camera, { mode: 'walk' });
const [near, far] = scanner.pingBeacons;
heard[0].tint = 0x87efbf;
scanner.triggerPulse(origin, { pingTargets: heard, surface: true });
assert.ok(!near.mesh.visible && near.delay < far.delay);
advance((near.delay + far.delay) / 2);
assert.equal(near.mesh.material.color.getHex(), heard[0].tint);
assert.ok(near.mesh.visible && !far.mesh.visible && scanner.pulse.radius > heard[0].dist);
advance(9);
assert.ok(!scanner.pulse && scanner.pingBeacons.every(b => !b.mesh.visible && !b.target));
scanner.triggerPulse(origin, { pingTargets: heard });
assert.ok(near.mesh.visible && !near.delay, 'immediate returns without the terrain sweep');
scanner.triggerScanBeam(origin);
scanner.clearSignals();
assert.ok(!scanner.pulse && !scanner.scanBeam.visible && !scanner.pulseMesh.visible);
assert.ok(scanner.pingBeacons.every(b => !b.mesh.visible && !b.target));
console.log('Species selection, pulse timing and survey reset OK');
