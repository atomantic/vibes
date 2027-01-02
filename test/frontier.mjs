// Pure-node tests for frontier wonders, orbital landmarks and the Fungal Grove.
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const THREE = await import('three');
const { FrontierWonders } = await import('../src/geysers.js');
const { GEYSER_SITES, PHASE_RIFT_SITES, SKY_RAIL_PYLON_EXCLUSIONS, SKY_ISLAND_EXCLUSIONS, CHOIR_VAULT_EXCLUSIONS, FRONTIER_EXCLUSIONS } = await import('../src/worldData.js');
const { buildSpace } = await import('../src/space.js');
const { TrophyPedestal, TROPHY_SPECS } = await import('../src/trophies.js');
const { SerathBiomes } = await import('../src/biomes.js');
const { Controls } = await import('../src/controls.js');
const { rng } = await import('../src/util.js');

const mat = () => new THREE.MeshBasicMaterial();
const mats = {
  rock: mat(), mesa: mat(), dark: mat(), shipHullDark: mat(), hullDark: mat(),
  frame: mat(), screenBody: mat(), redLamp: mat(), crystal: mat(), crystalCyan: mat(),
};

// 1. Prism Thermal Geysers launch the Exo-Suit skyward and recharge jetpack + dash
{
  const scene = new THREE.Scene();
  const fw = new FrontierWonders(scene, { mats, ground: () => 0 });
  assert.equal(fw.geysers.length, GEYSER_SITES.length);
  assert.equal(FRONTIER_EXCLUSIONS.length, GEYSER_SITES.length + 6 + PHASE_RIFT_SITES.length + SKY_RAIL_PYLON_EXCLUSIONS.length + SKY_ISLAND_EXCLUSIONS.length + CHOIR_VAULT_EXCLUSIONS.length);
  assert.equal(fw.obstacles.length, 8, 'monolith dais + observatory pedestal & 6 dome ribs');
  assert.ok(fw.obstacles.every((o) => Number.isFinite(o.y0) && Number.isFinite(o.y1)));

  const g0 = GEYSER_SITES[0];
  const controls = {
    mode: 'walk', exoAllowed: true, grounded: true, sliding: true, slamming: false,
    pos: new THREE.Vector3(g0.x, 0.2, g0.z),
    vy: 0, jetPower: 1, jetFlight: false, jetArm: 0.2, jetFuel: 0.1,
    dashCharges: 0, dashMax: 2, fovKick: 0,
  };
  const launches = [];
  fw.update(0.016, 1.0, { visible: true, controls, onLaunch: (g) => launches.push(g.id) });
  assert.deepEqual(launches, [g0.id], 'stepping onto a Prism Geyser triggers updraft launch');
  assert.ok(controls.vy >= 19, `updraft launches vertically (${controls.vy})`);
  assert.equal(controls.grounded, false);
  assert.equal(controls.sliding, false);
  assert.equal(controls.jetFuel, 1, 'updraft refills jetpack tank');
  assert.equal(controls.dashCharges, 2, 'updraft restores exo-dash charges');

  // Cooldown prevents double-firing on the very next frame
  fw.update(0.016, 1.016, { visible: true, controls, onLaunch: (g) => launches.push(g.id) });
  assert.equal(launches.length, 1, 'launch cooldown prevents immediate re-trigger');

  // Obsidian Monolith awakening & reset
  assert.equal(fw.awakened, false);
  assert.equal(fw.awaken(), true, 'first awaken returns true');
  assert.equal(fw.awakened, true);
  assert.equal(fw.awaken(), false, 'subsequent awaken returns false');
  fw.update(0.2, 2.0, { visible: true });
  assert.equal(fw.waveRing.visible, true);
  fw.reset();
  assert.equal(fw.awakened, false);
  assert.equal(fw.waveRing.visible, false);

  // Sunken Observatory Astrolabe
  assert.equal(fw.observatoryAwake, false);
  assert.equal(fw.awakenObservatory(), true, 'first observatory sync returns true');
  assert.equal(fw.observatoryAwake, true);
  assert.equal(fw.awakenObservatory(), false);
  fw.reset();
  assert.equal(fw.observatoryAwake, false);

  // Saved state switches each wonder on and off without the shockwave
  const idle = () => [fw.monolithBeamMat.color.getHex(), fw.monolithBeamMat.opacity, fw.astroMat.color.getHex(), fw.astroGoldMat.opacity];
  const dark = idle();
  fw.setAwakened(true);
  assert.equal(fw.awakened, true);
  assert.equal(fw.observatoryAwake, false, 'the monolith does not wake the observatory');
  assert.equal(fw.waveRing.visible, false, 'restoring replays no shockwave');
  assert.notEqual(fw.monolithBeamMat.opacity, dark[1]);
  fw.setObservatoryAwake(true);
  assert.equal(fw.observatoryAwake, true);
  assert.notEqual(fw.astroMat.color.getHex(), dark[2]);
  fw.setAwakened(false);
  fw.setObservatoryAwake(false);
  assert.deepEqual([fw.awakened, fw.observatoryAwake, ...idle()], [false, false, ...dark]);
  fw.awaken();
  fw.setAwakened(true);
  assert.equal(fw.waveRing.visible, true, 'a matching sync leaves a running shockwave alone');
  fw.setAwakened(false);
  assert.equal(fw.waveRing.visible, false, 'switching off ends the shockwave');
}

// 2. Vespera Shard orbital moonlet & Cryo-Comet Halcyon in buildSpace()
{
  const scene = new THREE.Scene();
  const space = buildSpace(scene, { mats, rng: rng(77) });
  assert.ok(space.vespera, 'Vespera Shard moonlet constructed');
  assert.ok(space.halcyon, 'Cryo-Comet Halcyon constructed');
  assert.equal(space.vespera.synced, false);
  assert.equal(space.halcyon.synced, false);
  assert.ok(space.vespera.beaconPos.y > space.vespera.pos.y + 40, 'beacon crowns the north pole');
  assert.ok(space.vespera.group.userData.isRelay && space.vespera.group.userData.isMoonlet, 'moonlet is indestructible');
  assert.ok(space.halcyon.group.userData.isRelay && space.halcyon.group.userData.isComet, 'comet is indestructible');
  space.vespera.setSynced(true);
  space.halcyon.setSynced(true);
  assert.equal(space.vespera.synced, true);
  assert.equal(space.halcyon.synced, true);
  space.vespera.update(0.05, 3.0);
  space.halcyon.update(0.05, 3.0);
  space.resetAsteroids();
  assert.equal(space.vespera.synced, false, 'resetAsteroids resets Vespera sync state');
  assert.equal(space.halcyon.synced, false, 'resetAsteroids resets Halcyon sync state');
}

// 3. Kestrel Bay Expedition Trophy & Relic Pedestal
{
  const scene = new THREE.Scene();
  const pedestal = new TrophyPedestal(scene, { mats });
  assert.equal(pedestal.slots.length, TROPHY_SPECS.length, 'pedestal builds a socket for every relic spec');
  const mockCodex = { milestones: new Set(), finaleCompleted: false };
  assert.equal(pedestal.sync(mockCodex), 0, 'fresh codex has 0 relics lit');
  mockCodex.milestones.add('vespera');
  mockCodex.milestones.add('acePilot');
  mockCodex.finaleCompleted = true;
  assert.equal(pedestal.sync(mockCodex), 3, 'sync illuminates matching relics');
  pedestal.update(0.05, 4.0, true);
  assert.ok(pedestal.summary().includes(`3/${TROPHY_SPECS.length} Relics lit`), 'summary lists lit relic count');
}

// 4. Jet through the clearing, up into the gills and down onto the dome.
{
  const ground = -2.5;
  const grove = new SerathBiomes(new THREE.Scene(), { ground: () => ground });
  const controls = Object.assign(Object.create(Controls.prototype), {
    allowed: [{ all: true, y: ground, zone: 'outdoors' }], obstacles: grove.obstacles,
    pos: new THREE.Vector3(), jetFlight: true, canDrop: true,
  });
  const stalks = grove.obstacles.filter(o => o.fungal === 'stalk');
  const caps = grove.obstacles.filter(o => o.fungal === 'cap');
  const m = new THREE.Matrix4(), p = new THREE.Vector3();
  for (const [part, solids] of [stalks, caps].entries()) {
    const [mesh, near] = grove.groveParts[part];
    assert.equal(mesh.count, 54);
    assert.ok(solids.every(o => o.zone === 'outdoors' && !o.low));
    const pos = near.attributes.position;
    for (let i = 0; i < mesh.count; i++) {
      const sections = solids.filter(o => o.mushroom === i);
      mesh.getMatrixAt(i, m);
      for (let j = 0; j < pos.count; j++) {
        p.fromBufferAttribute(pos, j).applyMatrix4(m);
        assert.ok(sections.some(o => {
          const span = Controls._spanAt(o, p.x, p.z, 0);
          return span && o.y0 <= span.y0 && span.y0 <= p.y && p.y <= span.y1 && span.y1 <= o.y1;
        }), `solid covers mushroom ${i}, part ${part}, vertex ${j} even for a zero-width shot`);
      }
    }
  }

  const [cap, small] = caps, [stalk] = stalks;
  const x = cap.x + cap.r * 0.6, z = cap.z, span = cap.span(x, z, 0.35);
  controls.pos.set(x, ground, z);
  assert.equal(controls._ceiling(ground + 1.8, 40), span.y0, 'jet ascent stops at the underside');
  assert.ok(controls.canStandAt(x, span.y0 - 1.8, z), 'the shelter beneath the cap stays open');
  assert.ok(!controls.canStandAt(x, span.y0 - 1.7, z), 'head cannot pass into the gills');
  assert.ok(!controls.canStandAt(x, ground + 11, z), 'high jet flight hits the flank above the old low-obstacle cutoff');
  assert.equal(controls.floorAt(x, z, { near: 40 }), span.y1, 'descent catches the cap');
  assert.ok(controls.canStandAt(x, span.y1, z));
  assert.equal(controls.regionAt(x, z, span.y1), cap);
  assert.ok(cap.span(cap.x, z, 0.35).y1 > span.y1, 'dome rises toward the centre');
  assert.equal(cap.span(cap.x + cap.r + 1, z), null, 'clear beyond the rim');
  assert.ok(cap.span(cap.x + cap.r + 1, z, 2), 'a wider ship section clips the rim');
  assert.ok(!controls.free(stalk.x, stalk.z), 'the rover hits the root');
  const root = stalk.span(stalk.x + 1.25, stalk.z);
  assert.ok(root.y0 < ground && root.y1 < ground + 3, 'flared root narrows into a clear passage above');
  const bendX = stalk.x - 1.3, bendZ = stalk.z + 0.8;
  const bends = stalks.filter(o => o.mushroom === 0 && o.span(bendX, bendZ, 0.35));
  assert.ok(bends.length >= 2 && controls.canStandAt(bendX, ground + 4, bendZ),
    'there is open air between the flared root and tilted upper stem');
  assert.ok(!controls.canStandAt(small.x, small.y, small.z), 'clusters are solid too');
  assert.equal(controls.floorAt(small.x, small.z, { near: small.y1 }), small.span(small.x, small.z, 0.35).y1);

  const ambient = grove.sporeMesh.count, color = new THREE.Color();
  assert.ok(grove.pulseCap(cap, { x, y: span.y1, z }));
  assert.ok(!grove.pulseCap(cap, cap), 'multiple pellets share one response');
  grove.update(0.1, 0.1);
  grove.groveParts[1][0].getColorAt(0, color);
  assert.ok(grove.sporeMesh.count > ambient && color.g > 1);
  grove.sporeMesh.getMatrixAt(ambient, m);
  assert.ok(p.setFromMatrixPosition(m).y > span.y1, 'landing throws motes above the dome');
  grove.update(1, 1.1);
  grove.groveParts[1][0].getColorAt(0, color);
  assert.equal(color.g, 1);
  assert.equal(grove.sporeMesh.count, ambient);
  for (const o of stalks) grove.pulseCap(o, o);
  grove.update(0.1, 1.2);
  assert.equal(grove.sporeMesh.count, grove.sporeMesh.instanceMatrix.count, 'bursts fit the existing spore pool');
  grove.sporeMesh.getMatrixAt(ambient, m);
  assert.ok(p.setFromMatrixPosition(m).y < cap.span(cap.x, cap.z).y0, 'a stem hit releases motes from the gills');
  grove.reset();
  assert.equal(grove.sporeMesh.count, ambient);
  const quiet = new SerathBiomes(new THREE.Scene(), { reducedMotion: true });
  assert.ok(quiet.pulseCap(quiet.obstacles.find(o => o.fungal)));
  quiet.update(0.25, 0.25);
  quiet.groveParts[1][0].getColorAt(0, color);
  assert.ok(quiet.sporeMesh.count === ambient && color.g > 1, 'reduced motion keeps the tint without spawning motes');
}

console.log('frontier: geysers, obsidian monolith, Vespera Shard, trophy pedestal and Fungal Grove passed');
