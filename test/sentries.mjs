// Exercise encounters on the simulation clock with no renderer or DOM.
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const THREE = await import('three');
const { Wardens } = await import('../src/wardens.js');

function patrol(boss = false, surfaceAt = () => 0) {
  const events = { hits: [], shots: [], phases: [], waves: [], cleared: [], warnings: [] };
  const wardens = new Wardens(new THREE.Scene(), {
    mats: { shipHullDark: new THREE.MeshBasicMaterial(), rust: new THREE.MeshBasicMaterial() },
    surfaceAt,
    on: {
      hit: (n) => events.hits.push(n),
      shot: (at) => events.shots.push(at.clone()),
      phase: (w, phase) => events.phases.push(phase),
      nova: (at) => events.waves.push(at.clone()),
      cleared: (site) => events.cleared.push(site.id),
      warn: (site) => events.warnings.push(site.id),
    },
  });
  const site = wardens.sites.find((s) => s.boss === boss);
  const target = site.home.clone();
  target.x += 12;
  const team = wardens.members.filter((w) => w.site === site);
  // Isolate just the attack being exercised without changing the other patrols.
  for (const w of team) w.wait = 100;
  let t = 0;
  const tick = (n = 1, dt = 0.05, exposed = true) => {
    for (let i = 0; i < n; i++) {
      t += dt;
      wardens.update(dt, t, { visible: true, exposed, target });
    }
  };
  return { wardens, site, team, target, tick, ...events };
}

{
  const { wardens, site, team, target, tick, shots, hits, warnings, cleared } = patrol();
  tick(80);
  assert.deepEqual(warnings, [site.id]);
  assert.equal(wardens.fighting, false);
  assert.deepEqual(shots, []);
  assert.equal(new Set(team.map((w) => w.name)).size, 3);
  const [anchor] = team;
  wardens.provoke(site.id);
  anchor.wait = 1;
  tick();
  assert.ok(anchor.locked && anchor.field.outer.mesh.visible);
  const iris = new THREE.Color();
  wardens.eye.getColorAt(wardens.members.indexOf(anchor), iris);
  assert.ok(iris.g > 0.6 && iris.b < 0.3, 'a gold eye marks the interrupt window');
  const lock = anchor.aim.clone();
  assert.ok(wardens.telegraph.count > 0);
  tick(8, 0, false);
  assert.equal(anchor.wait, 0.95, 'pausing never breaks a lock');
  target.z += 4;
  tick(20);
  assert.deepEqual(shots, [lock], 'ground column strikes its marked location');
  assert.deepEqual(hits, [], 'one sidestep escapes the column');

  anchor.wait = 0.95;
  tick();
  wardens.damage(anchor, 10, { crit: true });
  tick(20);
  assert.equal(shots.length, 1, 'critical interrupt cancelled the cast');
  assert.ok(!anchor.field.outer.mesh.visible);
  tick(24);
  assert.deepEqual(hits, [18], 'standing inside the next marked column takes damage once');
  for (const w of team) wardens.damage(w, w.maxHp);
  tick();
  assert.deepEqual(cleared, [site.id]);
  assert.ok(!anchor.field.outer.mesh.visible && wardens.telegraph.count === 0);
  const color = new THREE.Color();
  for (const w of team) {
    wardens.dial.getColorAt(wardens.members.indexOf(w), color);
    assert.equal(color.getHex(), 0x7fffe0, 'cleared segments match the mint vault lamps at rest');
  }
}

{
  const { wardens, site, team: [anchor, talon, lancer], tick } = patrol();
  wardens.provoke(site.id);
  talon.wait = 0.2;
  tick();
  assert.equal(wardens.telegraph.count, 2, 'each dart gets its own lock line');
  tick(4);
  assert.equal(wardens.boltMesh.count, 2);
  assert.ok(talon.vel.length() > 5, 'the Talon uses recoil to leap away');
  const origin = new THREE.Vector3(0, 1, 0), ray = new THREE.Vector3(0, 0, -1);
  anchor.pos.set(0, 1, -5);
  lancer.pos.set(0, 1, -12);
  assert.equal(wardens.hit(origin, ray, 30).warden, anchor);
  assert.equal(wardens.hit(origin, ray, 30, 0, anchor).warden, lancer, 'piercing rounds can select the next hull');
}

for (const dodge of [true, false]) {
  const { wardens, site, team, target, tick, hits } = patrol();
  wardens.provoke(site.id);
  const lancer = team[2];
  lancer.wait = 0.65;
  tick();
  assert.ok(lancer.locked);
  if (dodge) target.z += 5;
  tick(14, 0.1);
  assert.deepEqual(hits, dodge ? [] : [23], 'Lancer bolt respects the lock and sweeps the suit between frames');
}

for (const distance of [0, 3.17, 6.4]) {
  // One long frame crosses a thin shield and the player. Whichever the
  // bolt reaches first must stop it, including a muzzle inside cover.
  const { wardens, site, team: [, , lancer], target, tick, hits } = patrol();
  wardens.provoke(site.id);
  const bolt = wardens.bolts[0], obstacle = {}, impacts = [];
  bolt.source = lancer;
  bolt.life = 2;
  bolt.pos.copy(target).add(new THREE.Vector3(-5, 1, 0));
  bolt.vel.set(lancer.role.speed, 0, 0);
  const start = bolt.pos.clone();
  wardens.on.cover = (origin, dir, range) => {
    assert.ok(origin.equals(start) && dir.distanceTo(new THREE.Vector3(1, 0, 0)) < 1e-12);
    assert.equal(range, 0.2 * lancer.role.speed);
    return { t: distance, obstacle };
  };
  wardens.on.impact = (pos, hit, dir) => {
    assert.equal(hit, obstacle);
    assert.ok(pos.distanceTo(start.clone().addScaledVector(dir, distance)) < 1e-8);
    impacts.push(hit);
  };
  tick(2, 0.2);
  assert.equal(bolt.life, 0);
  assert.deepEqual(hits, distance < 5 ? [] : [23]);
  assert.deepEqual(impacts, distance < 5 ? [obstacle] : []);
}

{
  // Impact motion belongs to the visible armor. A player can keep aiming
  // at the same moving target while the struck plate kicks back.
  const { wardens, team: [w], tick } = patrol();
  const index = wardens.members.indexOf(w);
  const m = new THREE.Matrix4(), left = new THREE.Color(), right = new THREE.Color();
  const dir = new THREE.Vector3(0, 0.6, -0.8);
  const point = w.pos.clone().add(new THREE.Vector3(0.75, 0, 0.55));
  const origin = w.pos.clone();
  wardens.damage(w, 22, { dir, point });
  assert.ok(w.pos.equals(origin) && !w.vel.lengthSq() && !w.stagger);
  dir.negate();
  point.setScalar(0);
  tick();
  wardens.body.getMatrixAt(index, m);
  const offset = new THREE.Vector3().setFromMatrixPosition(m).sub(w.pos);
  assert.ok(offset.length() > 0.07 && offset.length() < 0.2);
  assert.ok(offset.normalize().dot(dir) < -0.999, 'kick follows copied projectile direction');
  wardens.wingL.getColorAt(index, left);
  wardens.wingR.getColorAt(index, right);
  assert.ok(right.b > left.b, 'the struck plate heats up most');
  assert.equal(wardens.armor.waves.count, 3);
  tick(6);
  wardens.body.getMatrixAt(index, m);
  assert.ok(new THREE.Vector3().setFromMatrixPosition(m).distanceTo(w.pos) < 0.0001);
  wardens.wingR.getColorAt(index, right);
  assert.equal(right.getHex(), w.color.getHex());
  assert.equal(wardens.armor.waves.count, 0);

  wardens.damage(w, 12, { crit: true });
  wardens.damage(w, 5, { dir });
  tick();
  const wave = wardens.armor.waves;
  assert.equal(wave.count, 6, 'a follow-up pellet cannot erase the critical ripple');
  wave.getColorAt(0, left);
  assert.equal(left.getHex(), 0xffdb72);
  assert.equal(w.hp, w.maxHp - 39, 'all pellets still deal damage');
  tick(7);
  assert.equal(wave.count, 0);
}

{
  const { wardens, team: [w, talon], target, tick } = patrol();
  const index = wardens.members.indexOf(w);
  const m = new THREE.Matrix4(), color = new THREE.Color();
  const plate = (mesh, side) => {
    mesh.getMatrixAt(index, m);
    return new THREE.Vector3(side * 0.8, 0, 0).applyMatrix4(m);
  };
  const start = plate(wardens.wingL, -1);
  wardens.damage(w, w.hp, { dir: new THREE.Vector3(0, 0, -1) });
  tick(1, 0.001);
  assert.ok(plate(wardens.wingL, -1).distanceTo(start) < 0.02, 'detached plate starts in the socket');
  wardens.armor.waves.getColorAt(0, color);
  assert.equal(color.getHex(), 0x7fffe0, 'defeat echoes the vault dial');
  tick(5);
  const left = plate(wardens.wingL, -1);
  assert.ok(left.distanceTo(plate(wardens.wingR, 1)) > 3, 'the wings fly apart');
  assert.equal(wardens.hit(w.pos.clone().add(new THREE.Vector3(0, 0, 4)), new THREE.Vector3(0, 0, -1), 5), null);
  tick(5, 0);
  assert.ok(left.equals(plate(wardens.wingL, -1)), 'pause freezes tumbling armor');
  tick(24);
  wardens.wingR.getMatrixAt(index, m);
  assert.equal(m.getMaxScaleOnAxis(), 0);
  assert.equal(wardens.armor.waves.count, 0);
  wardens.damage(talon, 100);
  tick();
  wardens.update(0, 0, { visible: false, exposed: false, target });
  assert.equal(wardens.armor.waves.count + wardens.shardMesh.count, 0, 'no debris carries into orbit');
  wardens.reset();
  wardens.wingR.getMatrixAt(index, m);
  assert.ok(wardens.pristine && m.getMaxScaleOnAxis() > 0, 'reset reattaches the armor');
}

{
  // A low ridge occludes the target and delays the charge until sight returns.
  let wall = true;
  const { wardens, site, team, tick, shots } = patrol(false, (x) => wall && x > 132 && x < 134 ? 15 : 0);
  wardens.provoke(site.id);
  team[0].wait = 0.05;
  tick();
  assert.deepEqual(shots, []);
  assert.equal(team[0].charge, 0);
  wall = false;
  tick(32);
  assert.equal(shots.length, 1);
}

for (const jump of [true, false]) {
  const { wardens, team: [boss], target, tick, hits, phases, waves } = patrol(true);
  wardens.damage(boss, boss.maxHp * 0.4);
  assert.equal(boss.phase, 2);
  boss.wait = 0.48;
  tick();
  assert.equal(wardens.telegraph.count, 4, 'forked salvo reserves a centre gap');
  tick(10);
  assert.equal(wardens.boltMesh.count, 4);
  assert.equal(boss.spread.length, 3, 'next salvo covers the centre');
  wardens.damage(boss, boss.maxHp * 0.3);
  assert.equal(boss.phase, 3);
  assert.deepEqual(phases, [2, 3]);
  assert.equal(waves.length, 1);
  assert.equal(waves[0].x, boss.pos.x);
  assert.equal(waves[0].z, boss.pos.z);
  assert.ok(waves[0].distanceTo(target) > 1, 'wave originates beneath the Overlord');
  const arrival = 0.48 + waves[0].distanceTo(target) / 15;
  tick(1, arrival - 0.08);
  assert.ok(!hits.includes(20), 'the warning and lead-up do no damage');
  if (jump) target.y += 0.5;
  tick(3);
  assert.equal(hits.filter((n) => n === 20).length, jump ? 0 : 1, 'jump clears the advancing rim');
  target.y = 0;
  tick(5);
  assert.equal(hits.filter((n) => n === 20).length, jump ? 0 : 1, 'the interior is safe');
  wardens.damage(boss, boss.maxHp);
  assert.ok(!wardens.nova.active && !wardens.nova.ring.mesh.visible, 'defeat cancels a live nova');
  wardens.reset();
  assert.ok(wardens.pristine);
  assert.equal(boss.phase, 1);
  assert.ok(!boss.locked && !wardens.telegraph.count && !wardens.boltMesh.count);
}

{
  let cliff = Infinity;
  const { wardens, team: [boss], target, tick, hits } = patrol(true, (x) => x > cliff ? 15 : 0);
  cliff = (boss.pos.x + target.x) / 2;
  target.y = 15;
  wardens.damage(boss, boss.maxHp * 0.8);
  tick(17);
  assert.ok(!hits.length, 'a mesa summit is safe from a wave below');
  const vertices = wardens.nova.ring.mesh.geometry.attributes.position;
  for (let i = 0; i < vertices.count; i++) assert.ok(vertices.getY(i) < 2, 'wave stays at ground level');
  wardens.update(0, 1, { visible: false, exposed: false, target });
  assert.ok(!wardens.fighting && !wardens.nova.active, 'leaving for orbit cancels attacks');
}

{
  // Gating regression: indoors and distant calm frames skip terrain queries,
  // idle shard matrix writes, and GPU instanced buffer uploads while keeping
  // distant respawn and proximity combat intact.
  let surfaceCalls = 0;
  const { wardens, site, team } = patrol(false, () => { surfaceCalls++; return 0; });
  let shardWrites = 0;
  const origSetMatrix = wardens.shardMesh.setMatrixAt.bind(wardens.shardMesh);
  wardens.shardMesh.setMatrixAt = (idx, mat) => { shardWrites++; return origSetMatrix(idx, mat); };

  const allAttrs = [
    wardens.body.instanceMatrix,
    wardens.trim.instanceMatrix,
    wardens.wingL.instanceMatrix,
    wardens.wingR.instanceMatrix,
    wardens.eye.instanceMatrix,
    wardens.dial.instanceMatrix,
    wardens.telegraph.instanceMatrix,
    wardens.boltMesh.instanceMatrix,
    wardens.shardMesh.instanceMatrix,
    wardens.dial.instanceColor,
    wardens.wingL.instanceColor,
    wardens.wingR.instanceColor,
    wardens.eye.instanceColor,
    wardens.bossCrown.instanceMatrix,
    wardens.bossShields.instanceMatrix,
    wardens.bossPanes.instanceMatrix,
    wardens.bossCore.instanceMatrix,
    wardens.bossCore.instanceColor,
  ];
  const bossAttrs = [
    wardens.bossCrown.instanceMatrix,
    wardens.bossShields.instanceMatrix,
    wardens.bossPanes.instanceMatrix,
    wardens.bossCore.instanceMatrix,
    wardens.bossCore.instanceColor,
  ];
  const snap = (attrs) => attrs.map((a) => a.version);

  // 1. Indoors at station origin (within 110 m of vault-west, but outdoors: false).
  surfaceCalls = 0;
  shardWrites = 0;
  let before = snap(allAttrs);
  const station = new THREE.Vector3(0, 0, 0);
  for (let i = 1; i <= 5; i++) {
    wardens.update(0.05, i * 0.05, { visible: true, exposed: false, outdoors: false, target: station });
  }
  assert.equal(surfaceCalls, 0, 'indoors skips all surfaceAt queries');
  assert.equal(shardWrites, 0, 'idle shards skip ZERO matrix writes');
  assert.deepEqual(snap(allAttrs), before, 'indoors skips all GPU buffer uploads');

  // 2. Outdoors far from all 4 vaults (> 110 m from every vault).
  const farAway = new THREE.Vector3(50, 0, 150);
  for (const s of wardens.sites) assert.ok(Math.hypot(farAway.x - s.home.x, farAway.z - s.home.z) > 140);
  surfaceCalls = 0;
  shardWrites = 0;
  before = snap(allAttrs);
  for (let i = 1; i <= 5; i++) {
    wardens.update(0.05, 1 + i * 0.05, { visible: true, exposed: true, outdoors: true, target: farAway });
  }
  assert.equal(surfaceCalls, 0, 'distant outdoors skips all surfaceAt queries');
  assert.equal(shardWrites, 0, 'distant outdoors skips idle shard writes');
  assert.deepEqual(snap(allAttrs), before, 'distant outdoors skips all GPU buffer uploads');

  // 3. Outdoors within 110 m of a non-boss vault: only that vault's 3 Wardens step;
  // empty telegraph and inactive Sovereign Vault boss buffers skip GPU uploads.
  const nearNonBoss = site.home.clone().add(new THREE.Vector3(50, 0, 0));
  surfaceCalls = 0;
  shardWrites = 0;
  const teleBefore = wardens.telegraph.instanceMatrix.version;
  const bossBefore = snap(bossAttrs);
  const bodyBefore = wardens.body.instanceMatrix.version;
  wardens.update(0.05, 2, { visible: true, exposed: true, outdoors: true, target: nearNonBoss });
  assert.equal(surfaceCalls, 3, 'only the active vault queries surfaceAt');
  assert.equal(shardWrites, 0, 'calm active vault still skips idle shard writes');
  assert.equal(wardens.telegraph.instanceMatrix.version, teleBefore, 'empty telegraph skips matrix upload');
  assert.deepEqual(snap(bossAttrs), bossBefore, 'inactive Sovereign Vault skips boss GPU uploads');
  assert.equal(wardens.body.instanceMatrix.version, bodyBefore + 1, 'active vault uploads body buffer');

  // 4. Outdoors within 110 m of Sovereign Vault: boss buffers update.
  const bossSite = wardens.sites.find((s) => s.boss);
  const nearBoss = bossSite.home.clone().add(new THREE.Vector3(40, 0, 0));
  const bossBeforeNear = snap(bossAttrs);
  wardens.update(0.05, 2.05, { visible: true, exposed: true, outdoors: true, target: nearBoss });
  assert.deepEqual(snap(bossAttrs), bossBeforeNear.map((v) => v + 1), 'active Sovereign Vault uploads boss GPU buffers');

  // 5. Distant dead Wardens still tick respawn timer without surfaceAt, then upload once on respawn.
  for (const w of team) wardens.damage(w, w.maxHp);
  assert.equal(site.cleared, true);
  // Let death shatter and tumbling wings finish cleanly.
  for (let i = 1; i <= 40; i++) {
    wardens.update(0.05, 3 + i * 0.05, { visible: true, exposed: true, outdoors: true, target: nearNonBoss });
  }
  assert.equal(wardens.shardMesh.count, 0);
  surfaceCalls = 0;
  shardWrites = 0;
  before = snap(allAttrs);
  wardens.update(200, 205, { visible: true, exposed: true, outdoors: true, target: farAway });
  assert.equal(surfaceCalls, 0, 'distant respawn timer ticks without surfaceAt');
  assert.equal(shardWrites, 0, 'distant respawn timer skips shard writes');
  assert.deepEqual(snap(allAttrs), before, 'waiting for respawn skips GPU uploads');
  assert.equal(site.cleared, true);

  // Cross the 300 s RESPAWN threshold past 140 m: triggers one draw upload without surfaceAt.
  const bodyPreRespawn = wardens.body.instanceMatrix.version;
  wardens.update(110, 315, { visible: true, exposed: true, outdoors: true, target: farAway });
  assert.equal(surfaceCalls, 0, 'respawn parks without surfaceAt');
  assert.equal(site.cleared, false, 'distant vault respawns after RESPAWN');
  assert.ok(team.every((w) => !w.dead), 'all dead Wardens at distant site respawned');
  assert.equal(wardens.body.instanceMatrix.version, bodyPreRespawn + 1, 'respawn uploads buffers once');

  // Next distant frame returns to zero work.
  before = snap(allAttrs);
  wardens.update(0.05, 315.05, { visible: true, exposed: true, outdoors: true, target: farAway });
  assert.equal(surfaceCalls, 0);
  assert.deepEqual(snap(allAttrs), before, 'post-respawn distant frame returns to zero uploads');

  // 6. Chase -> cool -> return regression: a displaced warden stays active after
  // the site cools down until it returns within the patrol envelope, then goes idle.
  {
    const home = site.home;
    const escaped = home.clone().add(new THREE.Vector3(150, 0, 0));
    const [chaser] = team;
    wardens.provoke(site.id);
    chaser.pos.set(home.x + 60, home.y + 3.4, home.z);
    let simT = 400;
    // Advance past the 3 s leash cooldown while player stays 150 m away.
    for (let i = 0; i < 62; i++) {
      simT += 0.05;
      wardens.update(0.05, simT, { visible: true, exposed: true, outdoors: true, target: escaped });
    }
    assert.equal(site.hostile, false, 'site cools down after 3 s past leash');
    const distAtCool = Math.hypot(chaser.pos.x - home.x, chaser.pos.z - home.z);
    assert.ok(distAtCool > 80, `chaser was displaced outward during cooldown (${distAtCool.toFixed(2)} m)`);

    // Advance 10 s: chaser must actively fly back toward home rather than stranding.
    for (let i = 0; i < 200; i++) {
      simT += 0.05;
      wardens.update(0.05, simT, { visible: true, exposed: true, outdoors: true, target: escaped });
    }
    const distAfter10s = Math.hypot(chaser.pos.x - home.x, chaser.pos.z - home.z);
    assert.ok(distAfter10s < 35, `displaced warden returns toward home over 10 s (got ${distAfter10s.toFixed(2)} m)`);

    // Advance another 10 s: all members settle back inside the patrol envelope, then go idle.
    for (let i = 0; i < 200; i++) {
      simT += 0.05;
      wardens.update(0.05, simT, { visible: true, exposed: true, outdoors: true, target: escaped });
    }
    for (const w of team) {
      const d = Math.hypot(w.pos.x - home.x, w.pos.z - home.z);
      assert.ok(d <= 8, `returning warden settled inside patrol envelope (${d.toFixed(2)} m)`);
    }
    surfaceCalls = 0;
    before = snap(allAttrs);
    simT += 0.05;
    wardens.update(0.05, simT, { visible: true, exposed: true, outdoors: true, target: escaped });
    assert.equal(surfaceCalls, 0, 'settled distant site returns to zero surfaceAt queries');
    assert.deepEqual(snap(allAttrs), before, 'settled distant site returns to zero GPU uploads');
  }

  // 7. Shaft-level (level 2) cooldown/heal semantics: hidden render visibility
  // (visible: false) with simulate: true hides meshes and skips GPU uploads while
  // preserving the 3 s cooldown/heal timer rather than immediately calming.
  {
    const [w] = team;
    wardens.damage(w, 40);
    assert.equal(site.hostile, true);
    assert.equal(w.hp, w.maxHp - 40);
    let simT = 500;
    before = snap(allAttrs);
    // 2 s in lift shaft level 2: still hostile, not healed yet, meshes hidden, 0 GPU uploads.
    for (let i = 0; i < 40; i++) {
      simT += 0.05;
      wardens.update(0.05, simT, { visible: false, simulate: true, exposed: false, outdoors: false, target: station });
    }
    assert.equal(wardens.meshes.visible, false, 'shaft level 2 hides Warden meshes');
    assert.equal(site.hostile, true, 'shaft level 2 does not immediately calm before 3 s');
    assert.equal(w.hp, w.maxHp - 40, 'shaft level 2 does not heal before 3 s cooldown');
    assert.deepEqual(snap(allAttrs), before, 'shaft level 2 skips GPU uploads while hidden');

    // Past 3 s in lift shaft level 2: cools down and heals via _rearm, still 0 GPU uploads.
    for (let i = 0; i < 25; i++) {
      simT += 0.05;
      wardens.update(0.05, simT, { visible: false, simulate: true, exposed: false, outdoors: false, target: station });
    }
    assert.equal(site.hostile, false, 'shaft level 2 cools down after 3 s');
    assert.equal(w.hp, w.maxHp, 'shaft level 2 heals living Wardens on cooldown');
    assert.deepEqual(snap(allAttrs), before, 'still zero GPU uploads while hidden');

    // Rising back into view (visible: true) flushes deferred draw once.
    const bodyBeforeReveal = wardens.body.instanceMatrix.version;
    simT += 0.05;
    wardens.update(0.05, simT, { visible: true, simulate: true, exposed: false, outdoors: false, target: station });
    assert.equal(wardens.meshes.visible, true);
    assert.equal(wardens.body.instanceMatrix.version, bodyBeforeReveal + 1, 'revealing after hidden simulation flushes one draw');
  }
}
console.log('sentries: tactics, locks, interrupts, piercing, cover, armor reactions, vault dials, Sovereign phases, nova timing and gating passed');
