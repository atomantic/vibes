// Unit tests for the living plains: the baked field, the animals, the
// Leviathan's flight and the jetpack. No browser needed.
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();
globalThis.matchMedia ??= () => ({ matches: false });
const THREE = await import('three');
const { Fauna } = await import('../src/fauna.js');
const { Meadow } = await import('../src/flora.js');
const { SONGS } = await import('../src/worldData.js');
const { createFieldUniforms } = await import('../src/field.js');
const { SerathBiomes } = await import('../src/biomes.js');
const { Leviathan, LENGTH, CEILING } = await import('../src/leviathan.js');
const { Controls } = await import('../src/controls.js');

const toon = { make: (o) => new THREE.MeshBasicMaterial({ color: o.color }) };
const ground = (x, z) => Math.sin(x * 0.03) * 2 + Math.cos(z * 0.04) * 2 - 3;
const finite = (v) => Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
const triangles = (m) => (m.geometry.index ?? m.geometry.attributes.position).count / 3 * (m.count ?? m.geometry.instanceCount);
const covers = (o, p) => {
  const h = Controls._spanAt(o, p.x, p.z, 0);
  return h && h.y0 <= p.y && p.y <= h.y1 && o.y0 <= h.y0 && o.y1 >= h.y1;
};
const still = (o) => o.dx === 0 && o.dy === 0 && o.dz === 0;
function checkDisplacement(o, previous) {
  assert.ok(!still(o), `${o.species} ${o.part} moves`);
  for (const axis of ['x', 'y', 'z']) assert.equal(o['d' + axis], o[axis] - previous[axis]);
}

// --- Plant culling must preserve the same roots through a wrap or a turn.
{
  const data = new Uint16Array(512 * 512 * 4);
  for (let i = 1; i < data.length; i += 4) data[i] = THREE.DataUtils.toHalfFloat(1);
  const texture = new THREE.DataTexture(data, 512, 512, THREE.RGBAFormat, THREE.HalfFloatType);
  const meadow = new Meadow(new THREE.Scene(), toon, createFieldUniforms({ texture }));
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 2600);
  const tick = () => meadow.update(0.05, { camera, sun: 0.2 });
  const grass = meadow.grass.geometry;
  const submitted = () => grass.attributes.aSeed.array.slice(0, grass.instanceCount * 4);
  const check = () => {
    tick();
    const active = submitted(), roots = new Set();
    for (let i = 0; i < active.length; i += 4) roots.add(active[i] + ',' + active[i + 1]);
    const { radius, seeds } = meadow.patches[0];
    const wrap = (v, eye) => v + Math.round((eye - v) / (radius * 2)) * radius * 2;
    const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const p = new THREE.Vector3();
    let inView = 0;
    for (let i = 0; i < seeds.length; i += 4) {
      p.set(wrap(seeds[i], camera.position.x), 0, wrap(seeds[i + 1], camera.position.z));
      if (p.distanceTo(camera.position) > radius * 0.93 || !frustum.containsPoint(p)) continue;
      assert.ok(roots.has(seeds[i] + ',' + seeds[i + 1]), 'all visible roots stay planted');
      inView++;
    }
    assert.ok(inView > 2000 && grass.instanceCount < seeds.length / 8, 'under half the grass submitted at eye level');
  };
  camera.position.set(0, 1.6, 0);
  check();
  const initial = submitted(), version = grass.attributes.aSeed.version;
  tick();
  assert.equal(grass.attributes.aSeed.version, version, 'no seed upload at rest');
  camera.rotation.y = Math.PI;
  check();
  camera.position.set(-112.2, 1.6, 58.1);
  camera.rotation.y = 0.85;
  check();
  camera.position.set(0, 1.6, 0);
  camera.rotation.y = 0;
  check();
  assert.deepEqual(submitted(), initial);
  meadow.setAmount(0.25);
  tick();
  assert.ok(grass.instanceCount > 0 && grass.instanceCount < initial.length / 8, 'density setting reduces every patch');
  meadow.setAmount(1);
  camera.position.x = 700;
  tick();
  assert.equal(grass.instanceCount + meadow.stalks.geometry.instanceCount, 0, 'no draws outside the living field');
}

// --- Detail changes affect only rendered geometry. The scanner and the
// animation system retain one set of transforms as the camera pulls back.
{
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 2600);
  const fauna = new Fauna(new THREE.Scene(), { toon, ground, camera, field: { density: () => 1 }, mesas: [] });
  const ctx = { visible: true, viewer: new THREE.Vector3(), speed: 0, facing: 0, night: 0, outdoors: false };
  fauna.update(0.05, 1, ctx);
  const phase = fauna.flock.body.geometry.attributes.aRayPhase;
  const count = (detail) => detail.parts.reduce((sum, p) => sum + triangles(p.mesh), 0);
  for (const detail of fauna.detail) {
    const pos = detail.species.members[0].pos;
    camera.position.copy(pos);
    fauna.update(0, 1, ctx);
    const close = count(detail);
    assert.equal(detail.far, false);
    const transforms = detail.species.body.instanceMatrix.array.slice();
    camera.position.set(0, 350, 0);
    fauna.update(0, 1, ctx);
    assert.ok(count(detail) < close / 2, 'distant wildlife costs less than half as many triangles');
    assert.deepEqual(detail.species.body.instanceMatrix.array, transforms);
    assert.equal(fauna.flock.body.geometry.attributes.aRayPhase, phase, 'wing beats survive switching');
    for (const { mesh } of detail.parts) {
      assert.ok(mesh.frustumCulled, 'dynamic group can be culled');
      for (const m of detail.species.members) assert.ok(mesh.boundingSphere.containsPoint(m.pos));
    }
    camera.position.copy(pos);
    fauna.update(0, 1, ctx);
    assert.equal(count(detail), close, 'full geometry returns on approach');
  }

  const field = { density: (x) => x >= 0 ? 1 : 0 };
  const biomes = new SerathBiomes(new THREE.Scene(), { camera, ground, field, isClear: (x, z) => z < -25 });
  const trees = biomes.group.getObjectByName('Bulb-tree trunks');
  assert.ok(trees.count > 0);
  const root = new THREE.Matrix4();
  for (let i = 0; i < trees.count; i++) {
    trees.getMatrixAt(i, root);
    assert.ok(root.elements[12] >= 0 && root.elements[14] < -25, 'trees respect the meadow mask and obstacle checks');
  }
  const cost = () => biomes.groveParts.reduce((sum, [mesh]) => sum + triangles(mesh), 0);
  camera.position.copy(biomes.groveCenter);
  biomes.update(0, 1);
  const near = cost();
  camera.position.set(0, 1, 0);
  biomes.update(0, 1);
  assert.ok(cost() < near / 3);
  camera.position.copy(biomes.wreckCenter);
  biomes.update(0, 1);
  assert.equal(biomes.moths.visible, false);
  biomes.update(0, 0.34);
  assert.ok(biomes.sparks.visible && biomes.sparks.count > 0);
  assert.ok(biomes.sparks.instanceMatrix.array.every(Number.isFinite), 'rupture sparks follow finite flight paths');
  biomes.groundLink = true;
  biomes.update(0, 0.34, true, 0.4);
  assert.equal(biomes.sparks.visible, false, 'reconnecting kills the arc');
  const daytime = new THREE.Matrix4(), dusk = new THREE.Matrix4();
  assert.equal(biomes.moths.visible, true);
  biomes.moths.getMatrixAt(0, daytime);
  biomes.update(0, 1, true, 0.05);
  biomes.moths.getMatrixAt(0, dusk);
  assert.ok(daytime.elements[13] > dusk.elements[13] + 1, 'moths descend to the wreck at dusk');
  biomes.reset();
  biomes.update(0, 1, true, 0.05);
  assert.equal(biomes.moths.visible, false);

  // Follow the entire formation through its first grazing stop and turn.
  // A clear path for the lead animal alone can still strand a rider.
  const caps = biomes.obstacles.filter((o) => o.fungal === 'cap');
  const herd = fauna.obstacles.filter((o) => o.species === 'strider');
  fauna.reset();
  for (let i = 0; i < 1400; i++) {
    fauna.update(0.05, i * 0.05, ctx);
    if (i % 5) continue;
    for (const o of herd) {
      for (const cap of caps) {
        if (o.y0 > cap.y1 + 1.8 || o.y1 < cap.y0) continue;
        if ((o.x - cap.x) ** 2 + (o.z - cap.z) ** 2 > (o.r + cap.r) ** 2) continue;
        const span = o.span(cap.x, cap.z, cap.r);
        assert.ok(!span || span.y0 > cap.y1 + 1.8 || span.y1 < cap.y0,
          `Strider ${o.part} must leave room on cap ${cap.mushroom}`);
      }
    }
  }
}

// The western grazing stop used to put a hoof across the Dusk Gate prompt
// and a calf through the lintel. Check the whole turn, including the rest.
{
  const gate = { x: -186, z: -64 };
  const fauna = new Fauna(new THREE.Scene(), { toon, ground, field: { density: () => 1 }, mesas: [], gate });
  const herd = fauna.obstacles.filter((o) => o.species === 'strider');
  const viewer = new THREE.Vector3(gate.x + 4.8, ground(gate.x + 4.8, gate.z), gate.z);
  const ctx = { visible: true, viewer, speed: 0, facing: 0, night: 0, outdoors: true };
  const floor = ground(gate.x, gate.z);
  let passed = false;
  for (let i = 0; i < 4200; i++) {
    fauna.update(0.05, i * 0.05, ctx);
    const lead = fauna.herd.members[0].pos;
    if (lead.x < gate.x && lead.z < gate.z - 25) passed = true;
    for (const o of herd) {
      assert.ok(!Controls._intersects(o, gate.x, floor, gate.z, 7, 6.5), `Strider ${o.part} crosses the Dusk Gate dais`);
      assert.ok(!Controls._intersects(o, viewer.x, viewer.y, viewer.z, 0.35, 1.8), 'gate approach stays clear');
    }
  }
  assert.ok(passed, 'the herd continues past the gate');
}

// --- Collision follows the rig while leaving room under the belly and
// between legs. Probe the drawn pose independently of the hull bounds.
{
  const fauna = new Fauna(new THREE.Scene(), { toon, ground, field: { density: () => 1 }, mesas: [] });
  const ctx = { visible: true, viewer: new THREE.Vector3(), speed: 0, facing: 0, night: 0, outdoors: true };
  const hulls = fauna.obstacles, striders = hulls.filter((o) => o.species === 'strider');
  const torso = striders.find((o) => o.part === 'body'), ray = hulls.find((o) => o.species === 'skyray');
  const ctl = Object.assign(Object.create(Controls.prototype), {
    allowed: [{ all: true, y: ground }], obstacles: hulls, jetFlight: true,
  });
  const m = new THREE.Matrix4();
  const wing = fauna.detail[1].parts[0].high.attributes;
  let tip = 0;
  for (let i = 1; i < wing.position.count; i++) if (wing.position.getZ(i) > wing.position.getZ(tip)) tip = i;
  function checkPose(t) {
    const hip = fauna.herd.members[0].pos;
    assert.ok(covers(torso, hip));
    const { x, y, z } = hip, floor = ground(x, z), h = torso.span(x, z, 0.35);
    ctl.pos = hip.clone();
    assert.ok(ctl.canStandAt(x, floor, z), 'a walker fits under the belly');
    assert.ok(!ctl.canStandAt(x, y, z, true), 'boosting through the hide is blocked');
    assert.equal(ctl._ceiling(floor + 1.8, y + 12), h.y0, 'a swept ascent stops at the belly');
    assert.equal(ctl.floorAt(x, z, { near: y + 12 }), h.y1, 'a descent lands on the back');
    for (const [part, x, y] of [['head', 0.8, 0], ['neckSeg', 0, 0.5], ['tailSeg', 0, 0.5], ['thigh', 0, 0.5], ['shin', 0, 0.5], ['hoof', 0, 0.25]]) {
      const mesh = fauna.herd[part];
      for (let i = 0; i < mesh.count / fauna.herd.members.length; i++) {
        mesh.getMatrixAt(i, m);
        assert.ok(covers(striders.find((o) => o.part === part && o.i === i), new THREE.Vector3(x, y, 0).applyMatrix4(m)), `${part} ${i} is solid`);
      }
    }
    assert.ok(covers(ray, fauna.flock.members[0].pos), 'manta body');
    const p = new THREE.Vector3().fromBufferAttribute(wing.position, tip);
    const u = wing.aFlex.getX(tip), v = wing.aFlex.getY(tip);
    const [phase, glide] = fauna.flock.phaseData;
    p.y += Math.sin(t * 3.1 + phase - u * 2.5 - v * 1.4) * u ** 1.32 * 1.15 * glide + u * u * 0.22;
    fauna.flock.body.getMatrixAt(0, m);
    assert.ok(covers(ray, p.applyMatrix4(m)), 'wing tip follows the flex shader through a banking turn');
  }
  fauna.update(0.05, 0, ctx);
  checkPose(0);
  const start = fauna.herd.members[0].pos.clone();
  for (let i = 1; i <= 300; i++) {
    const previous = new THREE.Vector3().copy(torso);
    fauna.update(0.05, i * 0.05, ctx);
    if (i === 300) checkDisplacement(torso, previous);
  }
  checkPose(15);
  assert.ok(!covers(torso, start), 'a moving Strider leaves no ghost at the starting pose');
  fauna.update(0, 15, { ...ctx, visible: false });
  assert.ok(hulls.every((o) => !o.active && !o.span(o.x, o.z, 1)));
  fauna.update(0, 15, ctx);
  assert.equal(fauna.obstacles, hulls);
  assert.ok(hulls.every(still), 'no motion inherited on reappearance');
  fauna.reset();
  assert.ok(hulls.every((o) => !o.active));
}

// --- Fauna: ten minutes of roaming stays on the ground, out of the mesas and finite.
{
  const mesas = [{ x: -60, z: -120, r: 20 }, { x: 40, z: -180, r: 25 }];
  const heard = new Set();
  let steps = 0;
  const fauna = new Fauna(new THREE.Scene(), {
    toon, ground, field: { density: () => 1 }, mesas,
    on: { step: () => steps++, call: (s) => heard.add(s) },
  });
  const viewer = new THREE.Vector3(0, -3, -60);
  const ctx = { visible: true, viewer, speed: 0, facing: 0, night: 0, outdoors: true, calm: false, leader: null };
  // A distant Skyray under the reticle wins over a near one outside the prompt's cone.
  {
    const spots = fauna.flock.members.map((m) => m.pos.clone()), eye = new THREE.Vector3(), [far, close, ...rest] = fauna.flock.members;
    for (const m of rest) m.pos.set(0, 0, 400);
    far.pos.set(0, 0, -50);
    close.pos.set(12 * Math.sin(0.56), 0, -12 * Math.cos(0.56));
    assert.ok(fauna.spot('skyray', eye, new THREE.Vector3(0, 0, -1)).equals(far.pos));
    fauna.flock.members.forEach((m, i) => m.pos.copy(spots[i]));
  }
  const start = fauna.herd.members[0].pos.clone();
  let far = 0;
  for (let i = 0; i < 12000; i++) {
    fauna.update(0.05, i * 0.05, ctx);
    const m = fauna.herd.members[0];
    far = Math.max(far, m.pos.distanceTo(start));
    if (i % 200) continue;
    for (const s of fauna.herd.members) {
      assert.ok(finite(s.pos), 'strider position is finite');
      for (const b of mesas) assert.ok(Math.hypot(s.pos.x - b.x, s.pos.z - b.z) > b.r * 0.8, 'striders walk round mesas');
      for (const f of s.feet) if (f.t >= 1) assert.ok(Math.abs(f.at.y - ground(f.at.x, f.at.z)) < 1e-6, 'a planted foot is on the ground');
    }
    for (const r of fauna.flock.members) assert.ok(finite(r.pos) && r.pos.y > 2, 'skyrays stay in the air');
    for (const g of fauna.warren.members) assert.ok(finite(g.pos), 'glimmer position is finite');
  }
  assert.ok(far > 40, `the herd travels (${far.toFixed(0)} m)`);
  assert.ok(steps > 100, 'feet land');
  assert.equal(heard.size, SONGS.length, 'every species calls by itself');
  // standing still draws the glimmers in
  const near = Math.min(...fauna.warren.members.map((g) => g.pos.distanceTo(viewer)));
  viewer.set(fauna.warren.home.x + 9, 0, fauna.warren.home.y); viewer.y = ground(viewer.x, viewer.z);
  for (let i = 0; i < 600; i++) fauna.update(0.05, i * 0.05, ctx);
  assert.ok(Math.min(...fauna.warren.members.map((g) => g.pos.distanceTo(viewer))) < 4, `glimmers come to a still visitor (from ${near.toFixed(0)} m)`);
  for (const s of SONGS) {
    const at = fauna.spot(s.id, viewer, new THREE.Vector3(0, 0, -1));
    assert.ok(finite(at), `${s.id} can be aimed at`);
  }
}

// --- The Leviathan: comes when called, circles, carries a rider, stays in the sky.
{
  const mesaAt = (x, z) => (Math.hypot(x - 90, z + 90) < 30 ? 40 : ground(x, z));
  let arrived = 0, left = 0;
  const lev = new Leviathan(new THREE.Scene(), { toon, mats: { suitWhite: null, suitVisor: null }, surfaceAt: mesaAt, on: { arrive: () => arrived++, leave: () => left++ } });
  const hulls = lev.obstacles, fin = hulls.find((o) => o.part === 'fin');
  function checkWhale() {
    assert.ok(hulls.some((o) => covers(o, lev.seat)), 'solid hide under the saddle');
    const spine = new THREE.Vector3().setFromMatrixPosition(lev.bones[12].matrixWorld);
    assert.ok(hulls.some((o) => covers(o, spine)), 'the rear spine remains solid through a turn');
    const pos = lev.body.geometry.attributes.position;
    for (const part of ['fin', 'rearFin', 'fluke']) {
      for (const side of [1, -1]) {
        let tip = -1;
        for (let i = 0; i < pos.count; i++) {
          const z = pos.getZ(i), x = pos.getX(i) * side;
          if (part === 'fin' ? z > 65 : part === 'rearFin' ? z < 75 || z > 95 : z < 130) continue;
          if (tip < 0 || x > pos.getX(tip) * side) tip = i;
        }
        const p = lev.body.applyBoneTransform(tip, new THREE.Vector3().fromBufferAttribute(pos, tip));
        assert.ok(hulls.some((o) => o.part === part && covers(o, p)), `moving ${part} tip, side ${side}`);
      }
    }
  }
  checkWhale();
  lev.meshes.visible = false;
  assert.ok(hulls.every((o) => !o.active && !o.span(o.x, o.z, 1)));
  lev.meshes.visible = true;
  assert.equal(lev.near, false);
  const call = new THREE.Vector3(10, -3, -60);
  assert.equal(lev.summon(call), true);
  assert.ok(hulls.every(still), 'no sweep across the map when summoned');
  let t = 0;
  for (; lev.state === 'come' && t < 120; t += 0.05) lev.roam(0.05);
  assert.equal(lev.state, 'circle', 'she reaches the caller');
  assert.equal(arrived, 1);
  assert.ok(t > 5 && t < 60, `arrival takes ${t.toFixed(0)} s`);
  const prev = new THREE.Vector3().copy(fin);
  lev.roam(0.05);
  checkDisplacement(fin, prev);
  checkWhale();
  lev.mount();
  assert.ok(hulls.every((o) => !o.active && !o.span(o.x, o.z)), 'no self collision while riding');
  assert.equal(lev.summon(call), false, 'a ridden Leviathan cannot be called');
  const cam = new THREE.PerspectiveCamera();
  const input = { keys: new Set(['ShiftLeft', 'KeyW']), lookDX: 0, lookDY: 0, axis: { x: 0, y: 0 } };
  for (let i = 0; i < 3000; i++) {
    lev.update(0.05, input, cam);
    assert.ok(lev.pos.y > mesaAt(lev.pos.x, lev.pos.z), 'a dive never reaches the rock');
  }
  assert.ok(Math.hypot(lev.pos.x, lev.pos.z + 80) < 900, 'she turns for home at the edge of the plains');
  input.keys = new Set(['Space']);
  for (let i = 0; i < 2000; i++) lev.update(0.05, input, cam);
  assert.ok(lev.pos.y <= CEILING && lev.pos.y > CEILING - 40, 'she climbs to her ceiling and no further');
  assert.ok(finite(cam.position) && cam.position.distanceTo(lev.seat) < 4, 'the rider looks out from the seat');
  assert.ok(lev.seat.distanceTo(lev.pos) < LENGTH, 'the seat is on her back');
  const look = lev.lookYaw;
  lev.facing = { pos: lev.seat.clone().add(new THREE.Vector3(-60 * Math.sin(lev.yaw), -60, -60 * Math.cos(lev.yaw))) };
  lev.update(0.04, input, cam);
  assert.ok(lev.lookYaw > look, 'a rider can look toward a survey bearing');
  lev.update(0.04, { ...input, lookDX: 2 }, cam);
  assert.equal(lev.facing, null, 'manual look takes priority');
  lev.dismount();
  assert.equal(hulls, lev.obstacles);
  assert.ok(hulls.every((o) => o.active && still(o)));
  checkWhale();
  assert.equal(lev.state, 'circle');
  for (let i = 0; i < 4000 && !left; i++) lev.roam(0.05);
  assert.equal(left, 1, 'she leaves after a while');
  lev.reset();
  assert.equal(lev.state, 'far');
}

// --- Rock tops are floors for walkers and not for vehicles.
{
  const ctl = Object.create(Controls.prototype);
  Object.assign(ctl, { surfaces: [], obstacles: [{ x: 0, z: 0, r: 20, mesa: true }], jetAllowed: true, jetFlight: false });
  ctl.mesaTop = (x, z) => (Math.hypot(x, z) < 15 ? 12 : -Infinity);
  ctl.floorAt = () => 0;
  assert.equal(ctl.canStandAt(17, 0, 0), true, 'the foot of the rock can be walked up to');
  ctl.mesaTop = null;
  assert.equal(ctl.canStandAt(17, 0, 0), false, 'without the raster the circle still blocks');
}

// --- Regression: pause, hidden-realm, GPU dirty-flagging, and proximity hull culling.
{
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 2600);
  const fauna = new Fauna(new THREE.Scene(), { toon, ground, camera, field: { density: () => 1 }, mesas: [] });
  const gpuBuffers = () => [
    fauna.herd.body.instanceMatrix,
    fauna.herd.lamps.instanceMatrix,
    fauna.herd.neckSeg.instanceMatrix,
    fauna.herd.head.instanceMatrix,
    fauna.herd.jaw.instanceMatrix,
    fauna.herd.sac.instanceMatrix,
    fauna.herd.eyes.instanceMatrix,
    fauna.herd.tailSeg.instanceMatrix,
    fauna.herd.tailLantern.instanceMatrix,
    fauna.herd.thigh.instanceMatrix,
    fauna.herd.shin.instanceMatrix,
    fauna.herd.kneeCap.instanceMatrix,
    fauna.herd.hoof.instanceMatrix,
    fauna.herd.dustMesh.instanceMatrix,
    fauna.herd.lamps.instanceColor,
    fauna.herd.eyes.instanceColor,
    fauna.herd.tailLantern.instanceColor,
    fauna.flock.body.instanceMatrix,
    fauna.flock.body.geometry.attributes.aRayPhase,
    fauna.warren.body.instanceMatrix,
    fauna.warren.head.instanceMatrix,
    fauna.warren.earL.instanceMatrix,
    fauna.warren.earR.instanceMatrix,
    fauna.warren.tail.instanceMatrix,
    fauna.warren.lights.instanceMatrix,
    fauna.warren.earLights.instanceMatrix,
    fauna.warren.lights.instanceColor,
    fauna.warren.earLights.instanceColor,
  ];
  const versions = () => gpuBuffers().map((b) => b.version);

  // Instrument WildlifeHull.pose on this fauna's obstacles to count rebuilds.
  let poseCalls = 0;
  for (const o of fauna.obstacles) {
    const orig = o.pose.bind(o);
    o.pose = (box) => { poseCalls++; return orig(box); };
  }

  const ctx = { visible: true, viewer: new THREE.Vector3(), speed: 0, facing: 0, night: 0, outdoors: true };
  // Initial visible pose
  fauna.update(0.05, 1, ctx);
  assert.ok(poseCalls > 0, 'initial visible pose builds hulls');

  // Repeated paused (dt === 0) frames must not upload GPU buffers or rebuild hulls,
  // while camera movement still toggles WildlifeDetail LoD.
  const vPaused = versions();
  poseCalls = 0;
  const leadPos = fauna.herd.members[0].pos.clone();
  const bodyBefore = fauna.herd.body.instanceMatrix.array.slice();
  camera.position.copy(leadPos);
  fauna.update(0, 1, ctx);
  assert.equal(fauna.detail[0].far, false);
  camera.position.set(0, 400, 0);
  fauna.update(0, 1, ctx);
  assert.equal(fauna.detail[0].far, true, 'camera motion toggles WildlifeDetail while paused');
  camera.position.copy(leadPos);
  fauna.update(0, 1, ctx);
  assert.equal(fauna.detail[0].far, false, 'WildlifeDetail returns to near while paused');
  assert.deepEqual(versions(), vPaused, 'zero GPU buffer uploads on paused dt === 0 frames');
  assert.equal(poseCalls, 0, 'zero WildlifeHull.pose calls on paused dt === 0 frames');
  assert.deepEqual(fauna.herd.body.instanceMatrix.array, bodyBefore, 'paused LoD switch does not mutate matrices');

  // Hidden-realm gating (visible: false) hides hulls and performs zero work on subsequent ticks.
  poseCalls = 0;
  fauna.update(0.05, 2, { ...ctx, visible: false });
  assert.equal(fauna.group.visible, false);
  assert.ok(fauna.obstacles.every((o) => !o.active), 'hidden realm hides all hulls');
  const vHidden = versions();
  for (let i = 0; i < 5; i++) fauna.update(0.05, 2 + i * 0.05, { ...ctx, visible: false });
  assert.deepEqual(versions(), vHidden, 'zero GPU uploads while hidden');
  assert.equal(poseCalls, 0, 'zero hull pose calls while hidden');

  // Reappearing at dt === 0 restores hulls with zero first-frame displacement.
  fauna.update(0, 2.25, ctx);
  assert.equal(fauna.group.visible, true);
  assert.ok(fauna.obstacles.every(still), 'zero displacement on reappearance');

  // Idle throat sac and dust buffers do not upload when inactive, and sac uploads when calling.
  fauna.reset();
  fauna.update(0.05, 0, ctx);
  const sacV0 = fauna.herd.sac.instanceMatrix.version;
  const dustV0 = fauna.herd.dustMesh.instanceMatrix.version;
  fauna.update(0.05, 0.05, ctx);
  assert.equal(fauna.herd.sac.instanceMatrix.version, sacV0, 'idle throat sac skips GPU upload');
  assert.equal(fauna.herd.dustMesh.instanceMatrix.version, dustV0, 'idle dust skips GPU upload');
  fauna.answer('strider');
  fauna.update(0.05, 0.1, ctx);
  assert.equal(fauna.herd.sac.visible, true);
  assert.ok(fauna.herd.sac.instanceMatrix.version > sacV0, 'active throat sac uploads GPU buffer');
  for (let i = 0; i < 80; i++) fauna.update(0.05, 0.15 + i * 0.05, ctx);
  assert.equal(fauna.herd.sac.visible, false);
  const sacAfter = fauna.herd.sac.instanceMatrix.version;
  fauna.update(0.05, 5, ctx);
  assert.equal(fauna.herd.sac.instanceMatrix.version, sacAfter, 'deflated throat sac stops uploading after transition');

  // Indoor / collide: false keeps all 155 hulls hidden without calling pose.
  poseCalls = 0;
  fauna.update(0.05, 5.05, { ...ctx, collide: false, colliders: [] });
  assert.ok(fauna.obstacles.every((o) => !o.active), 'collide: false hides all 155 hulls');
  assert.equal(poseCalls, 0, 'collide: false skips all hull pose calls');

  // Distant colliders keep all 155 hulls hidden without calling pose.
  const farAway = new THREE.Vector3(900, 0, 900);
  poseCalls = 0;
  fauna.update(0.05, 5.1, { ...ctx, collide: true, colliders: [farAway] });
  assert.ok(fauna.obstacles.every((o) => !o.active), 'distant collider keeps all hulls hidden');
  assert.equal(poseCalls, 0, 'distant collider skips all hull pose calls');

  // Approaching a Strider activates its hulls with zero first-frame displacement.
  const nearLead = fauna.herd.members[0].pos.clone();
  poseCalls = 0;
  fauna.update(0.05, 5.15, { ...ctx, collide: true, colliders: [nearLead] });
  const leadBody = fauna.obstacles.find((o) => o.species === 'strider' && o.part === 'body' && o.i === 0);
  assert.ok(leadBody.active, 'nearby Strider hull activates on approach');
  assert.ok(poseCalls > 0 && poseCalls < fauna.obstacles.length, 'only nearby animal hulls rebuild');
  assert.ok(still(leadBody), 're-entering collision reach produces zero initial displacement');

  // Moving away again hides hulls cleanly without further pose calls.
  poseCalls = 0;
  fauna.update(0.05, 5.2, { ...ctx, collide: true, colliders: [farAway] });
  assert.ok(!leadBody.active, 'leaving collision reach hides Strider hull');
  assert.equal(poseCalls, 0, 'leaving collision reach does not call pose');
}

// --- Cached planted foot normals and visibility/LOD/indoor update throttling.
{
  // 1. Cached planted foot normals avoid repeated _groundNormal sampling while staying accurate on touchdown.
  let groundCalls = 0;
  const countedGround = (x, z) => { groundCalls++; return ground(x, z); };
  const faunaNoCam = new Fauna(new THREE.Scene(), {
    toon, ground: countedGround, field: { density: () => 1 }, mesas: [],
  });
  const calmCtx = { visible: true, viewer: new THREE.Vector3(), speed: 0, facing: 0, night: 0, outdoors: true, calm: true };
  // Initial reset populates each foot's cached normal matching _groundNormal.
  const expected = new THREE.Vector3();
  for (const m of faunaNoCam.herd.members) {
    for (const f of m.feet) {
      faunaNoCam.herd._groundNormal(f.at.x, f.at.z, expected);
      assert.ok(f.normal.distanceTo(expected) < 1e-6, 'reset caches accurate planted foot normal');
    }
  }
  // Stepping while calm (all 20 feet planted, t >= 1) only calls ground() in _home (20 calls), not 4x per foot in _pose.
  groundCalls = 0;
  faunaNoCam.herd.update(1 / 60, 0.1, calmCtx);
  assert.equal(groundCalls, 20, 'planted feet reuse cached normals instead of calling _groundNormal every frame');

  // Walk until at least one foot lifts and lands; verify touchdown refreshes f.normal to match terrain slope.
  const walkCtx = { ...calmCtx, calm: false };
  const lifted = new Set();
  let landed = false;
  for (let i = 0; i < 200 && !landed; i++) {
    faunaNoCam.herd.update(0.05, i * 0.05, walkCtx);
    for (const m of faunaNoCam.herd.members) {
      for (const f of m.feet) {
        if (f.t < 1) lifted.add(f);
        else if (lifted.has(f)) {
          faunaNoCam.herd._groundNormal(f.at.x, f.at.z, expected);
          assert.ok(f.normal.distanceTo(expected) < 1e-6, 'touchdown refreshes cached foot normal');
          landed = true;
          break;
        }
      }
      if (landed) break;
    }
  }
  assert.ok(landed, 'a walking Strider foot completes a swing and touchdown');

  // 2. Per-species frustum, indoor, and far-LOD throttling + re-entry + collider fallback.
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 2600);
  const fauna = new Fauna(new THREE.Scene(), {
    toon, ground, camera, field: { density: () => 1 }, mesas: [],
  });
  const dt = 1 / 60;
  const farAway = new THREE.Vector3(900, 0, 900);
  const baseCtx = { visible: true, viewer: new THREE.Vector3(), speed: 0, facing: 0, night: 0, outdoors: true, collide: true, colliders: [farAway] };

  // Initial pose
  camera.position.set(0, 5, 0);
  camera.lookAt(0, 5, 200);
  fauna.update(dt, dt, baseCtx);

  // Off-frustum: looking +Z while all fauna are in -Z -> ~6 Hz (~6 uploads in 60 frames).
  let t = dt;
  const hV0 = fauna.herd.body.instanceMatrix.version;
  const fV0 = fauna.flock.body.instanceMatrix.version;
  const wV0 = fauna.warren.body.instanceMatrix.version;
  for (let i = 0; i < 60; i++) {
    t += dt;
    fauna.update(dt, t, baseCtx);
  }
  const hOff = fauna.herd.body.instanceMatrix.version - hV0;
  const fOff = fauna.flock.body.instanceMatrix.version - fV0;
  const wOff = fauna.warren.body.instanceMatrix.version - wV0;
  assert.ok(hOff >= 5 && hOff <= 7, `off-frustum herd throttles to ~6 Hz (got ${hOff})`);
  assert.ok(fOff >= 5 && fOff <= 7, `off-frustum flock throttles to ~6 Hz (got ${fOff})`);
  assert.ok(wOff >= 5 && wOff <= 7, `off-frustum warren throttles to ~6 Hz (got ${wOff})`);

  // Indoors (in frustum, outdoors: false) -> ~15 Hz (~15 uploads in 60 frames), while Skyray timeUniform advances every frame.
  const herdPos = fauna.herd.members[0].pos;
  camera.position.set(0, 5, 0);
  camera.lookAt(herdPos);
  const indoorCtx = { ...baseCtx, outdoors: false, collide: false, colliders: [] };
  t += dt;
  fauna.update(dt, t, indoorCtx); // re-entry step
  const hIn0 = fauna.herd.body.instanceMatrix.version;
  const fIn0 = fauna.flock.body.instanceMatrix.version;
  for (let i = 0; i < 60; i++) {
    t += dt;
    fauna.update(dt, t, indoorCtx);
    assert.equal(fauna.flock.timeUniform.value, t, 'Skyray wing timeUniform stays at 60 Hz when throttled');
  }
  const hIn = fauna.herd.body.instanceMatrix.version - hIn0;
  const fIn = fauna.flock.body.instanceMatrix.version - fIn0;
  assert.ok(hIn >= 14 && hIn <= 16, `indoor herd throttles to ~15 Hz (got ${hIn})`);
  assert.ok(fIn >= 14 && fIn <= 16, `indoor flock throttles to ~15 Hz (got ${fIn})`);

  // Far LOD outdoors (in frustum, detail.far === true) -> ~15 Hz.
  camera.position.set(0, 120, 220);
  camera.lookAt(herdPos);
  t += dt;
  fauna.update(dt, t, baseCtx);
  assert.equal(fauna.detail[0].far, true, 'distant camera puts herd in far LOD');
  const hFar0 = fauna.herd.body.instanceMatrix.version;
  for (let i = 0; i < 60; i++) {
    t += dt;
    fauna.update(dt, t, baseCtx);
  }
  const hFar = fauna.herd.body.instanceMatrix.version - hFar0;
  assert.ok(hFar >= 14 && hFar <= 16, `far-LOD herd throttles to ~15 Hz (got ${hFar})`);

  // Frustum re-entry + close-range outdoors: steps immediately on entry and runs at 60 Hz.
  camera.position.set(0, 5, 0);
  camera.lookAt(0, 5, 200);
  t += dt;
  fauna.update(dt, t, baseCtx); // ensure herd is off-frustum
  const hRe0 = fauna.herd.body.instanceMatrix.version;
  camera.position.set(herdPos.x, herdPos.y + 4, herdPos.z + 25);
  camera.lookAt(herdPos);
  t += dt;
  fauna.update(dt, t, baseCtx);
  assert.equal(fauna.herd.body.instanceMatrix.version, hRe0 + 1, 'entering frustum steps herd immediately');
  for (let i = 0; i < 15; i++) {
    t += dt;
    fauna.update(dt, t, baseCtx);
  }
  assert.equal(fauna.herd.body.instanceMatrix.version, hRe0 + 16, 'visible near outdoors herd steps at 60 Hz');

  // Full-rate collider fallback: off-frustum herd with a nearby collider steps every frame, while warren stays throttled.
  camera.position.set(0, 5, 0);
  camera.lookAt(0, 5, 200);
  t += dt;
  fauna.update(dt, t, baseCtx);
  const leadBody = fauna.obstacles.find((o) => o.species === 'strider' && o.part === 'body' && o.i === 0);
  const hCol0 = fauna.herd.body.instanceMatrix.version;
  const wCol0 = fauna.warren.body.instanceMatrix.version;
  for (let i = 0; i < 20; i++) {
    t += dt;
    const nearLead = fauna.herd.members[0].pos.clone();
    fauna.update(dt, t, { ...baseCtx, colliders: [nearLead] });
    assert.ok(leadBody.active, 'nearby collider keeps off-frustum Strider hull active');
  }
  assert.equal(fauna.herd.body.instanceMatrix.version - hCol0, 20, 'nearby collider forces 60 Hz herd updates');
  assert.ok(fauna.warren.body.instanceMatrix.version - wCol0 <= 3, 'unrelated off-frustum species stays throttled');
}
console.log('wildlife tests passed');
