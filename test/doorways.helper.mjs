import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Controls } from '../src/controls.js';
import { Interactables } from '../src/interact.js';
import { DECK, ORBIT } from '../src/worldData.js';

// Exercise the actual batched walls, exterior trim, moving panels and navigation
// together. A walk test alone passes even when an opaque wall fills a doorway.
export function checkDoorways(ship, mats) {
  const pilot = Object.assign(Object.create(Controls.prototype), {
    allowed: ship.allowed, obstacles: ship.obstacles, pos: new THREE.Vector3(),
  });
  const meshes = [];
  ship.group.traverse(o => { if (o.isMesh) meshes.push(o); });
  const ray = new THREE.Raycaster();
  ray.layers.enableAll();
  function cast(x, y, z, dx, dz, distance) {
    ray.set(new THREE.Vector3(x, y, z), new THREE.Vector3(dx, 0, dz));
    ray.far = distance;
    return ray.intersectObjects(meshes, false);
  }

  assert.equal(ship.doors.length, 19);
  for (const door of ship.doors) {
    const { center, zones, mesh, obstacle } = door;
    const { x, y, z } = center;
    const { width, depth, height } = mesh.geometry.parameters;
    const dx = width < depth ? 1 : 0, dz = 1 - dx;
    const name = zones.join(' / ');
    assert.equal(pilot.canStandAt(x, y, z), false, name + ' closed');
    assert.ok(pilot.canStandAt(x, y, z, false, { restoring: true }), name + ' can restore');
    door.update(1, new THREE.Vector3(x, y + 4.5, z), zones[0]);
    assert.equal(door.open, false, name + ' ignores other decks');
    const approach = new THREE.Vector3(x - dx * 0.8, y, z - dz * 0.8);
    door.update(0.1, approach, pilot.regionAt(approach.x, approach.z, y)?.zone);
    assert.ok(door.lift > 0 && !pilot.canStandAt(x, y, z), name + ' still opening');
    door.update(1, approach, zones[0]);
    assert.ok(pilot.canStandAt(x, y, z), name + ' open');
    const half = height * mesh.scale.y / 2;
    assert.ok(Math.abs(ORBIT.y + mesh.position.y - half - obstacle.y0) < 1e-6, name + ' lower edge');
    assert.ok(ORBIT.y + mesh.position.y + half <= y + height + 1e-6, name + ' stays below ceiling');

    pilot.pos.copy(center);
    const end = zones.includes('flightDeck') ? 1.5 : 0.8;
    for (let i = -8; i <= end * 10; i++) {
      assert.ok(pilot._free(x + i * dx / 10, z + i * dz / 10, y), name + ' approach at ' + i / 10);
    }
    door.update(1, new THREE.Vector3(x + 5, y, z), zones[1]);
    assert.ok(!pilot.canStandAt(x, y, z), name + ' closes again');
    door.update(0, center, zones[1]);
    assert.ok(pilot.canStandAt(x, y, z), name + ' opens around restored pilot');
  }

  ship.group.updateMatrixWorld(true);
  for (const { center, zones, mesh } of ship.doors) {
    const { width, depth } = mesh.geometry.parameters;
    const dx = width < depth ? 1 : 0, dz = 1 - dx;
    const edge = Math.max(width, depth) / 2 - 0.15;
    const end = zones.includes('flightDeck') ? 1.3 : 0.43;
    for (const u of [-edge, 0, edge]) {
      const x = center.x + dz * u, z = center.z + dx * u;
      for (const h of [0.15, 1.65, 1.95]) {
        for (const side of [-1, 1]) {
          const start = side > 0 ? -0.43 : end;
          const hits = cast(x + dx * start, center.y + h, z + dz * start, dx * side, dz * side, end + 0.43);
          assert.equal(hits.length, 0, zones.join(' / ') + ' obstructed at ' + hits[0]?.point.toArray());
        }
      }
    }
  }

  const { y } = ORBIT, lower = y + DECK.lower;
  const window = cast(-5.95, y + 1.9, 0, -1, 0, 2);
  assert.ok(window.length && window.every(hit => hit.object.material === mats.glass), 'gallery overlooks Engineering');
  assert.ok(cast(-5.95, y - 1.2, 0, -1, 0, 2).length, 'solid bulkhead between window and door');
  assert.equal(cast(11.3, y - 2.25 + 1.8, 4.1, 0, 1, 0.8).length, 0, 'mid-landing headroom');
  assert.equal(cast(15.5, lower + 0.15, 4.1, 0, 1, 0.7).length, 0, 'lower landing clear of hull rails');
  pilot.pos.set(-1, lower, 3);
  assert.ok(pilot._free(14.8, 4.45, lower), 'walk off the last stair');
  assert.equal(pilot._free(14.67, 3.82, lower), false, 'solid stair partition');
  for (const x of [-17.6, -15.2, -10.8]) {
    for (const z of [-3.45, 3.45]) assert.equal(pilot._free(x, z, lower), false, 'solid coolant manifold');
  }
  for (const x of [-5, -2.4, 2]) assert.equal(pilot._free(x, 4.35, lower), false, 'solid hangar wall');
  for (const x of [-11.6, 9.6]) {
    for (const z of [8, 20]) assert.equal(pilot._free(x, z, lower), false, 'solid landing beacon');
  }
  assert.equal(pilot.floorAt(-1, 25, { near: lower, vehicle: true }), lower, 'shuttle cradle available');
  assert.equal(pilot.floorAt(-1, 25, { near: lower }), null, 'no walking off the apron');
  assert.equal(pilot.regionAt(-1, 25, lower), null);

  const driveCore = { realm: 'aboard', zone: 'engineering' };
  const reach = { mode: 'walk', aboard: true, visibleZones: new Set(['engineering', 'hangar']) };
  assert.equal(Interactables.prototype._usable(driveCore, { ...reach, zone: 'hangar' }), false);
  assert.equal(Interactables.prototype._usable(driveCore, { ...reach, zone: 'engineering' }), true);
}
