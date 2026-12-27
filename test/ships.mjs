import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const THREE = await import('three');
const { SHIP_CLASSES, SHIP_CLASS_IDS, SHIP_THEMES, SHIP_THEME_IDS, getShipClass, getShipTheme } = await import('../src/ships.js');
const { parseGLB } = await import('../src/glbLoader.js');
const { Builder } = await import('../src/builder.js');
const { Controls } = await import('../src/controls.js');
const { buildShip } = await import('../src/ship.js');
const { Shuttle } = await import('../src/vehicles.js');
const { SpaceMiner } = await import('../src/spaceMining.js');
const { SpaceCombat } = await import('../src/spaceCombat.js');
const { Pack } = await import('../src/inventory.js');
const { Codex } = await import('../src/codex.js');
const { rng } = await import('../src/util.js');

function fakeMats() {
  const m = (color = 0xcccccc) => new THREE.MeshBasicMaterial({ color });
  const base = {
    screens: [m(0x33ccff), m(0x33ffcc), m(0xffcc33)],
  };
  return new Proxy(base, {
    get(target, prop) {
      if (!(prop in target)) target[prop] = m(0x9999aa);
      return target[prop];
    },
  });
}

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
}

check('catalog defines 3 distinct NMS-style starship classes with clear niches', () => {
  assert.deepEqual(SHIP_CLASS_IDS, ['fighter', 'explorer', 'hauler']);
  const f = SHIP_CLASSES.fighter;
  const e = SHIP_CLASSES.explorer;
  const h = SHIP_CLASSES.hauler;
  assert.ok(f.stats.damage > e.stats.damage && f.stats.damage > h.stats.damage);
  assert.ok(f.stats.maneuver > e.stats.maneuver && f.stats.maneuver > h.stats.maneuver);
  assert.ok(e.stats.hyperdrive > f.stats.hyperdrive && e.stats.hyperdrive > h.stats.hyperdrive);
  assert.ok(h.stats.shield > e.stats.shield && h.stats.shield > f.stats.shield);
  assert.ok(h.stats.cargo > e.stats.cargo && h.stats.cargo > f.stats.cargo);
  assert.ok(f.mods.dmgMul > h.mods.dmgMul && f.mods.turnMul > h.mods.turnMul);
  assert.ok(e.mods.pulseMul > f.mods.pulseMul && e.mods.warpDurMul < f.mods.warpDurMul);
  assert.ok(h.mods.shieldMax > e.mods.shieldMax && h.mods.yieldMul > f.mods.yieldMul);
  assert.equal(getShipClass('nonexistent').id, 'fighter');
  assert.equal(SHIP_THEME_IDS.length, 5);
  assert.equal(getShipTheme('nonexistent').id, 'kestrel');
});

const glbBuffers = {};
for (const id of SHIP_CLASS_IDS) {
  const file = path.resolve(process.cwd(), `src/assets/ship_${id}.glb`);
  assert.ok(fs.existsSync(file), `Missing Blender starship GLB: ${file}`);
  const nodeBuf = fs.readFileSync(file);
  glbBuffers[id] = nodeBuf.buffer.slice(nodeBuf.byteOffset, nodeBuf.byteOffset + nodeBuf.byteLength);
}

check('all 3 Blender starship GLBs load, hot-swap, update plumes, and leave cockpit screens 100% clear', () => {
  const scene = new THREE.Scene();
  const ship = buildShip(scene, {
    builder: new Builder(),
    mats: fakeMats(),
    rng: rng(2024),
    autoLoad: false,
  }, new THREE.Vector3(0, 0, 0));

  const walker = Object.assign(Object.create(Controls.prototype), {
    allowed: [...ship.allowed, { all: true, y: -1.3, zone: 'outdoors' }], obstacles: ship.obstacles,
  });
  // Different prominent surfaces on the three actual airframes, in local space.
  const wings = { fighter: [-6, 7], explorer: [-4, 6], hauler: [-1, 7] };

  for (const id of SHIP_CLASS_IDS) {
    assert.ok(parseGLB(glbBuffers[id]).root.children.length > 15, `${id} GLB should contain sculpted subparts`);
    const root = ship.loadFromBuffer(id, glbBuffers[id]);
    let surfaces = 0;
    root.traverse((o) => { surfaces += o.isMesh ? 1 : 0; });
    assert.ok(surfaces < 20, `${id} hull is merged by material (${surfaces} meshes)`);
    ship.setClass(id);
    assert.equal(ship.shipClass, id);
    assert.equal(ship.hullRoot.children[0], root);

    for (const [x, z] of [wings[id], [0, 3.05], [11, 0], [6, 0], [1.3, 2.8]]) {
      const roof = walker.floorAt(x, z, { near: 12 });
      assert.ok(roof > 1.5, `${id} supports landing at ${x}, ${z}`);
      assert.ok(walker.canStandAt(x, roof, z));
      assert.equal(walker.regionAt(x, z, roof).zone, 'outdoors');
      assert.equal(walker.canStandAt(x, roof - 0.2, z), false, 'solid beneath the feet');
    }
    // The shoulder guns and the header must clear a helmet all the way up.
    for (let z = 7.2; z >= 0; z -= 0.05) {
      const y = 0.4 - 1.7 * Math.min(1, Math.max(0, (z - 2.8) / 4));
      assert.ok(walker.canStandAt(1.3, y, z), `${id} ramp blocked at ${z}`);
    }
    assert.equal(walker.canStandAt(1.3, 1.5, 2.8), false, 'no flying through the hatch header');
    assert.equal(walker.floorAt(1, 0, { near: 0.4 }), 0.4, 'ceiling does not replace the cabin floor');
    assert.equal(walker.canStandAt(0, -1.3, 3.05), false, 'reject a saved position inside the hull');

    const activePlumes = ship.exhaustPlumes.filter((p) => p.userData.active).length;
    assert.equal(activePlumes, SHIP_CLASSES[id].plumes.length, `${id} plume count matches spec`);

    // Verify ZERO opaque GLB geometry clips in front of the 3 cockpit screens (x=7.49, y=1.75, z=-1.5/0/+1.5, normal -X)
    ship.group.updateMatrixWorld(true);
    const opaqueMeshes = [];
    ship.hullRoot.traverse((o) => {
      if (o.isMesh && !o.material?.transparent && o.layers.mask === 1) opaqueMeshes.push(o);
    });
    assert.ok(opaqueMeshes.length > 3, `${id} has opaque armor meshes (${opaqueMeshes.length})`);

    const ray = new THREE.Raycaster();
    const dir = new THREE.Vector3(-1, 0, 0);
    for (const sz of [-1.5, 0, 1.5]) {
      for (const dy of [-0.18, 0, 0.18]) {
        for (const dz of [-0.42, 0, 0.42]) {
          ray.set(new THREE.Vector3(7.48, 1.75 + dy, sz + dz), dir);
          ray.far = 0.65;
          const hits = ray.intersectObjects(opaqueMeshes, false);
          assert.equal(hits.length, 0, `${id} GLB must not clip cockpit screen at z=${sz} (hit ${hits[0]?.object?.parent?.name})`);
        }
      }
    }
  }

  ship.setClass('fighter');
  walker.pos = new THREE.Vector3(0, walker.floorAt(0, 0, { near: 12 }), 0);
  ship.setClass('explorer');
  assert.ok(!walker.canStandAt(0, walker.pos.y, 0), 'the replacement spine is taller');
  walker._clearOverlap();
  assert.equal(walker.pos.y, walker.floorAt(0, 0, { near: 12 }), 'swap carries a walker onto the taller roof');
  ship.setClass('fighter');
  const wing = walker.floorAt(-6, 7, { near: 12 });
  ship.group.position.set(20, 4, -40);
  ship.group.rotation.y = Math.PI / 2;
  assert.equal(walker.floorAt(27, -34, { near: 16 }), wing + 4, 'the wing moves with the ship');
  assert.equal(walker.floorAt(-6, 7, { near: 12 }), -1.3, 'no ghost wing on the pad');

  // Live theme recolor updates shared toon material bank
  ship.setTheme('crimson');
  assert.equal(ship.shipTheme, 'crimson');
  assert.equal(ship.materials.hull.color.getHex(), SHIP_THEMES.crimson.hull);
  assert.equal(ship.materials.accent.color.getHex(), SHIP_THEMES.crimson.accent);
  assert.equal(ship.materials.glow.color.getHex(), SHIP_THEMES.crimson.glow);
});

check('Shuttle, SpaceMiner, SpaceCombat, and Pack apply ship class stats cleanly', () => {
  const group = new THREE.Group();
  const world = { floorAt: () => -3, free: () => true };
  const shuttle = new Shuttle(group, world, { spaceAt: 400, maxAlt: 2000 });
  const explorer = getShipClass('explorer');
  const fighter = getShipClass('fighter');
  const hauler = getShipClass('hauler');

  shuttle.setShipSpec(explorer);
  shuttle.startWarp(new THREE.Vector3(0, 600, 0), 0, { dur: 2.0 });
  const expDur = shuttle.warp.dur;
  shuttle.setShipSpec(hauler);
  shuttle.startWarp(new THREE.Vector3(0, 600, 0), 0, { dur: 2.0 });
  const hlrDur = shuttle.warp.dur;
  assert.ok(expDur < hlrDur, `Explorer warp (${expDur}) should be faster than Hauler (${hlrDur})`);

  // SpaceCombat shield & hull scaling
  const combat = new SpaceCombat(new THREE.Scene(), { space: {} });
  combat.setShipSpec(fighter);
  assert.equal(combat.maxShield, 100);
  assert.equal(combat.maxHull, 60);
  combat.setShipSpec(hauler);
  assert.equal(combat.maxShield, 185);
  assert.equal(combat.maxHull, 120);
  assert.equal(combat.shield, 185);

  // SpaceMiner yield & beam heat scaling
  const codex = new Codex();
  const pack = new Pack(codex);
  assert.equal(pack.capacity, 8);
  pack.setShipCargoBonus(hauler.mods.extraSlots);
  assert.equal(pack.capacity, 12);

  const asteroid = new THREE.Object3D();
  asteroid.position.set(120, 0, 0);
  asteroid.userData = { r: 10, hp: 1, maxHp: 1, cracked: false, ore: { name: 'Beryl', item: 'beryl', color: 0x9df3ff, yield: { beryl: 10 } } };
  const miner = new SpaceMiner(new THREE.Scene(), { space: { asteroids: [asteroid] }, combat, pack });
  miner.setShipSpec(hauler);
  miner._crackAsteroid(asteroid, { bonusYield: 1, shuttle });
  assert.equal(pack.count('beryl'), 17, 'Hauler 1.65x yield bonus applies to asteroid harvest');
});

console.log(`ships: ${passed}/${passed} passed`);
