// Node test for how things handle: turning to a marker, the rover round rocks,
// the shuttle through rings, a finger on a prop, and the view on a tall screen.
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();
const THREE = await import('three');
const { Controls } = await import('../src/controls.js');
const { Interactables } = await import('../src/interact.js');
const { Rover, Shuttle } = await import('../src/vehicles.js');
const { SerathBiomes } = await import('../src/biomes.js');

const DT = 1 / 60;
const input = (more = {}) => ({ keys: new Set(), axis: { x: 0, y: 0 }, lookDX: 0, lookDY: 0, ...more });
const camera = () => new THREE.PerspectiveCamera(70, 1, 0.1, 100);

{ // The view: as set on a wide screen, wider on a tall one, never past 100 degrees.
  const ctl = Object.create(Controls.prototype);
  ctl.camera = { aspect: 16 / 9 };
  ctl.fov = 70;
  assert.equal(ctl.view, 70);
  ctl.camera.aspect = 390 / 844;
  assert.ok(ctl.view > 85 && ctl.view <= 100, `held upright: ${ctl.view.toFixed(0)} degrees`);
  ctl.fov = 95;
  assert.ok(ctl.view <= 100);
}

{ // Turning to a marker: one turn of the head on foot, and a look round cancels it.
  const ctl = Object.create(Controls.prototype);
  Object.assign(ctl, { mode: 'walk', pos: new THREE.Vector3(), eye: 1.6, yaw: 0, pitch: 0, sensitivity: 1, facing: null });
  ctl.faceTo({ pos: new THREE.Vector3(-10, 1.6, 0) });
  for (let i = 0; i < 120 && ctl.facing; i++) ctl._turn(DT);
  assert.ok(Math.abs(ctl.yaw - Math.PI / 2) < 0.05 && Math.abs(ctl.pitch) < 0.05, 'faces west');
  assert.equal(ctl.facing, null, 'and is done');
  ctl.yaw = 3;
  ctl.faceTo({ pos: new THREE.Vector3(1, 1.6, 10) });
  ctl._turn(DT);
  assert.ok(ctl.yaw > 3, 'the short way round');
  ctl._look(4, 0, 0.005);
  assert.equal(ctl.facing, null, 'until the player looks round');
  ctl.faceTo({ pos: undefined });
  ctl._turn(DT);
  assert.equal(ctl.facing, null, 'a marker that has gone is let go');

  // Floating, it follows a target that moves on, straight up included.
  const target = { pos: new THREE.Vector3(0, 0, -10) };
  Object.assign(ctl, { mode: 'eva', yaw: 0, pitch: 0 });
  ctl.faceTo(target);
  for (let i = 0; i < 60; i++) ctl._turn(DT);
  target.pos = new THREE.Vector3(0, 40, -1);
  for (let i = 0; i < 200; i++) ctl._turn(DT);
  assert.ok(ctl.facing && ctl.pitch > 1.3, 'still on it');
}

{ // Rover turret aim holds after a look and throughout a sustained burst.
  const rover = new Rover(new THREE.Group(), [], { floorAt: () => 0, free: () => true });
  const cam = camera();
  const update = (seconds, controls = {}) => rover.update(seconds, input(controls), cam);
  const aim = () => [rover.cam.orbit, rover.cam.lift];
  update(DT);
  const resting = cam.getWorldDirection(new THREE.Vector3());
  assert.ok(resting.y < 0, 'untouched chase camera looks down');
  update(2);
  assert.deepEqual(cam.getWorldDirection(new THREE.Vector3()), resting, 'idle view stays at its resting angle');

  update(DT, { lookDX: 100, lookDY: 100 });
  const aimed = aim();
  assert.deepEqual(aimed, [-0.4, -0.3], 'look movement keeps its full yaw and pitch');
  for (let i = 0; i < 90; i++) update(DT);
  assert.deepEqual(aim(), aimed, 'keeps the look for 1.5 seconds');
  update(DT);
  assert.ok(aim().every((angle, i) => Math.abs(angle) < Math.abs(aimed[i])), 'starts to settle after 1.5 seconds');
  for (let i = 0; i < 600; i++) update(DT);
  assert.ok(cam.getWorldDirection(new THREE.Vector3()).distanceTo(resting) < 1e-5, 'settles behind the rover');

  update(DT, { lookDX: 100, lookDY: 100 });
  const firingAim = aim();
  for (let i = 0; i < 300; i++) update(DT, { fire: true });
  assert.deepEqual(aim(), firingAim, 'keeps aim through a five-second burst');
  for (let i = 0; i < 90; i++) update(DT);
  assert.deepEqual(aim(), firingAim, 'keeps aim for 1.5 seconds after release');
  update(DT);
  assert.ok(aim().every((angle, i) => Math.abs(angle) < Math.abs(firingAim[i])), 'settles after release');
}

{ // Rocks in the way: { x, z, r }.
  const world = (rocks) => ({ floorAt: () => 0, free: (x, z, margin) => rocks.every((o) => Math.hypot(x - o.x, z - o.z) > o.r + margin) });
  const drive = (rocks, sec, more, setup) => {
    const rover = new Rover(new THREE.Group(), [], world(rocks)), cam = camera();
    setup?.(rover);
    let still = 0, worst = 0;
    for (let t = 0; t < sec; t += DT) {
      const { x, z } = rover;
      rover.update(DT, input({ axis: { x: 0, y: 1 }, ...more }), cam);
      still = Math.hypot(rover.x - x, rover.z - z) < 0.01 && t > 1 ? still + DT : 0;
      worst = Math.max(worst, still);
    }
    return { rover, worst };
  };
  const { rover, worst } = drive([{ x: 40, z: 1, r: 4 }], 8);
  assert.ok(rover.x > 60, `past a boulder without steering (x = ${rover.x.toFixed(0)})`);
  assert.ok(worst < 0.2, 'and without stopping');
  assert.ok(Math.abs(rover.heading) < 1.2, 'the nose has turned past it, not back');

  // Steering for a marker, through a field of them.
  const rocks = [[30, -20, 5], [50, -62, 7], [38, -48, 4], [70, -80, 6], [12, -30, 5]].map(([x, z, r]) => ({ x, z, r }));
  const goal = { pos: new THREE.Vector3(80, 0, -110) };
  const led = drive(rocks, 14, {}, (r) => { r.facing = goal; });
  assert.ok(Math.hypot(led.rover.x - 80, led.rover.z + 110) < 60 && led.rover.facing === null, 'finds the marker with the throttle alone, then lets go');
  const taken = drive([], 1, { axis: { x: -0.8, y: 1 } }, (r) => { r.facing = goal; });
  assert.equal(taken.rover.facing, null, 'a hand on the stick takes over');
  assert.ok(taken.rover.heading > 0, 'and steers');

  // A wall dead ahead still stops it.
  const wall = { floorAt: () => 0, free: (x) => x < 20 };
  const stuck = new Rover(new THREE.Group(), [], wall), cam = camera();
  for (let i = 0; i < 300; i++) stuck.update(DT, input({ axis: { x: 0, y: 1 } }), cam);
  assert.ok(stuck.x < 20, 'nothing drives through a wall');
}

{ // Exocraft Rover dynamics: turbo boost cell, 0.72G jump jets, powerslide drift & reset.
  const open = { floorAt: () => 0, free: () => true };
  const events = [];
  const pivots = [new THREE.Group(), new THREE.Group()];
  const boostPlumes = new THREE.Group();
  const jumpPlumes = new THREE.Group();
  const brakeLamps = new THREE.Group();
  const dustMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), 40);
  const rover = new Rover(new THREE.Group(), [], open, {
    steerPivots: pivots, boostPlumes, jumpPlumes, brakeLamps, dustMesh,
    onEvent: (ev, data) => events.push({ ev, data }),
  });
  const cam = camera();

  // Turbo boost burns fuel, exceeds 14 m/s cruise, flares plumes, and kicks FOV.
  const boostKeys = new Set(['KeyW', 'ShiftLeft']);
  for (let i = 0; i < 90; i++) rover.update(DT, input({ keys: boostKeys }), cam);
  assert.ok(rover.speed > 18, `turbo exceeds cruise (${rover.speed.toFixed(1)} m/s)`);
  assert.ok(rover.boostFuel < 0.7, `turbo consumes fuel (${rover.boostFuel.toFixed(2)})`);
  assert.equal(boostPlumes.visible, true, 'turbo flares rear plumes');
  assert.ok(rover.fovKick > 2, `turbo kicks camera FOV (${rover.fovKick.toFixed(1)})`);
  assert.ok(events.some((e) => e.ev === 'boostStart'), 'boostStart event fired');
  assert.ok(dustMesh.count > 0, 'fast driving kicks up Serath dust');

  // Releasing boost lets the cell recharge after a short delay.
  const fuelAfterBurn = rover.boostFuel;
  for (let i = 0; i < 90; i++) rover.update(DT, input({ keys: new Set(['KeyW']) }), cam);
  assert.ok(rover.boostFuel > fuelAfterBurn + 0.1, 'boost cell recharges cleanly');

  // Powerslide drift (KeyX + steer) charges and releases a drift mini-turbo.
  const driftKeys = new Set(['KeyW', 'KeyA', 'KeyX']);
  let peakCharge = 0;
  for (let i = 0; i < 55; i++) {
    rover.update(DT, input({ keys: driftKeys }), cam);
    peakCharge = Math.max(peakCharge, rover.driftCharge);
  }
  assert.equal(rover.drifting, true, 'enters powerslide drift');
  assert.ok(peakCharge >= 0.5, `drift charges while turning (${peakCharge.toFixed(2)})`);
  assert.ok(pivots[0].rotation.y > 0.2, 'front wheels articulate into the turn');
  assert.equal(brakeLamps.visible, true, 'brake/drift lamps illuminate');
  rover.update(DT, input({ keys: new Set(['KeyW']) }), cam);
  assert.equal(rover.drifting, false, 'releasing X ends drift');
  assert.ok(rover.surgeTimer > 0.3, 'charged drift release triggers mini-turbo surge');
  assert.ok(events.some((e) => e.ev === 'driftBoost'), 'driftBoost event fired');

  // Jump thrusters launch the rover under 0.72G gravity and land with suspension squash.
  rover.update(DT, input({ keys: new Set(['KeyW']), jump: true }), cam);
  assert.equal(rover.airborne, true, 'jump jets launch airborne');
  assert.equal(jumpPlumes.visible, true, 'ventral jump plumes flare');
  let apex = 0;
  for (let i = 0; i < 110; i++) {
    rover.update(DT, input({ keys: new Set(['KeyW']) }), cam);
    apex = Math.max(apex, rover.airY);
  }
  assert.ok(apex > 1.5, `jump reaches meaningful low-G apex (${apex.toFixed(2)} m)`);
  assert.equal(rover.airborne, false, 'lands back on terrain');
  assert.ok(events.some((e) => e.ev === 'jump') && events.some((e) => e.ev === 'land'), 'jump and land events fire');

  // Circuit gate surge refills fuel cleanly.
  rover.boostFuel = 0.2;
  rover.surge(0.35, 5.5, 0.65);
  assert.ok(Math.abs(rover.boostFuel - 0.55) < 1e-6, 'surge refills boost cell');

  // Reset returns every exocraft state and FX to pristine parked defaults.
  rover.reset();
  assert.equal(rover.boostFuel, 1);
  assert.equal(rover.airborne, false);
  assert.equal(rover.drifting, false);
  assert.equal(rover.surgeTimer, 0);
  assert.equal(boostPlumes.visible, false);
  assert.equal(jumpPlumes.visible, false);
  assert.equal(dustMesh.count, 0);
  assert.equal(pivots[0].rotation.y, 0);
}

{ // Rings on a thumb: turn to the marker, push the stick, and go through.
  const sky = { floorAt: () => 0 };
  const rings = [[10, 560, -110], [120, 740, -210], [210, 960, -280], [130, 1280, -170]].map((p) => new THREE.Vector3(...p));
  const fly = (assist) => {
    const shuttle = new Shuttle(new THREE.Group(), sky, {}), cam = camera(), p = shuttle.group.position;
    p.set(0, 60, 0);
    Object.assign(shuttle, { landed: false });
    let t = 0, next = 0;
    for (; t < 90 && next < rings.length; t += DT) {
      const ring = rings[next];
      if (assist) {
        shuttle.goal = { pos: ring, halt: 0 };
        if (!shuttle.facing && p.distanceTo(ring) > 40) shuttle.facing = { pos: ring, halt: 0 };
      } else { // the nose turned to it by hand, flat out
        const to = ring.clone().sub(p), yaw = Math.atan2(-to.z, to.x) - shuttle.yaw;
        shuttle.yaw += Math.max(-0.02, Math.min(0.02, Math.atan2(Math.sin(yaw), Math.cos(yaw)) * 0.05));
        shuttle.pitch += Math.max(-0.017, Math.min(0.017, (Math.atan2(to.y, Math.hypot(to.x, to.z)) - shuttle.pitch) * 0.05));
      }
      shuttle.update(DT, input({ axis: { x: 0, y: 1 } }), cam);
      if (p.distanceTo(ring) < 24) { next++; shuttle.boost(); shuttle.facing = null; }
    }
    return { next, t };
  };
  const helped = fly(true);
  assert.equal(helped.next, rings.length, `all of them (${helped.next} in ${helped.t.toFixed(0)} s)`);
  assert.ok(helped.t < 40, `in good time (${helped.t.toFixed(0)} s)`);

  // Something to stop at.
  const shuttle = new Shuttle(new THREE.Group(), sky, {}), cam = camera(), p = shuttle.group.position;
  p.set(0, 900, 0);
  shuttle.landed = false;
  const relay = { pos: new THREE.Vector3(400, 900, 0), halt: 40 };
  shuttle.goal = relay;
  let fastest = 0;
  for (let i = 0; i < 60 * 13; i++) { shuttle.update(DT, input({ axis: { x: 0, y: 1 } }), cam); fastest = Math.max(fastest, shuttle.speed); }
  assert.ok(fastest > 80, 'full speed in the open');
  assert.ok(p.distanceTo(relay.pos) < 60 && shuttle.speed < 8, `eases to a crawl beside it (${p.distanceTo(relay.pos).toFixed(0)} m, ${shuttle.speed.toFixed(0)} m/s)`);
  shuttle.yaw = Math.PI; // turn away
  for (let i = 0; i < 60 * 4; i++) shuttle.update(DT, input({ axis: { x: 0, y: 1 } }), cam);
  assert.ok(shuttle.speed > 40, 'and lets go when the pilot leaves');
}

{ // Ibis-7 Shuttle pulse boost, barrel roll, gate fuel refill, cracked-asteroid bypass & reset.
  const sky = { floorAt: () => 0 };
  const events = [];
  const rock = new THREE.Mesh();
  rock.position.set(140, 700, 120);
  rock.userData = { r: 14, cracked: false };
  const shuttle = new Shuttle(new THREE.Group(), sky, {
    asteroids: [rock],
    onEvent: (ev, data) => events.push({ ev, data }),
  });
  const cam = camera();
  shuttle.group.position.set(0, 700, 0);
  shuttle.landed = false;

  // Pulse boost (KeyR) burns fuel, pushes past normal orbital cruise, kicks FOV, and fires boostStart.
  const pulseKeys = new Set(['KeyW', 'KeyR']);
  for (let i = 0; i < 90; i++) shuttle.update(DT, input({ keys: pulseKeys }), cam);
  assert.ok(shuttle.boostFuel < 0.7, `pulse boost consumes fuel (${shuttle.boostFuel.toFixed(2)})`);
  assert.ok(shuttle.speed > 180, `pulse boost accelerates sharply (${shuttle.speed.toFixed(1)} m/s)`);
  assert.ok(shuttle.fovKick > 4, `pulse boost kicks camera FOV (${shuttle.fovKick.toFixed(1)})`);
  assert.ok(events.some((e) => e.ev === 'boostStart'), 'boostStart event fired');

  // Releasing KeyR lets the pulse cell recharge after regen delay.
  const fuelAfter = shuttle.boostFuel;
  for (let i = 0; i < 90; i++) shuttle.update(DT, input({ keys: new Set(['KeyW']) }), cam);
  assert.ok(shuttle.boostFuel > fuelAfter + 0.1, 'pulse boost cell recharges');

  // Gate surge refills pulse fuel and unlocks boostLock.
  shuttle.boostFuel = 0.05;
  shuttle.boostLock = true;
  shuttle.boost();
  assert.ok(shuttle.boostFuel >= 0.45 && !shuttle.boostLock, 'gate surge refills pulse cell and clears boostLock');

  // Aileron barrel roll (KeyZ) spins and applies a lateral evasive dodge impulse.
  const zBefore = shuttle.vel.z;
  shuttle.update(DT, input({ keys: new Set(['KeyZ']) }), cam);
  assert.ok(shuttle.rollTimer > 0.5, 'KeyZ triggers barrel roll');
  assert.ok(Math.abs(shuttle.vel.z - zBefore) > 10, 'barrel roll adds lateral dodge impulse');
  assert.ok(events.some((e) => e.ev === 'roll'), 'roll event fired');

  // Cracked asteroids no longer block the shuttle.
  rock.userData.cracked = true;
  shuttle.group.position.copy(rock.position);
  shuttle.vel.set(10, 0, 0);
  shuttle.update(DT, input(), cam);
  assert.ok(shuttle.group.position.distanceTo(rock.position) < 5, 'cracked asteroid is skipped by collision');

  // Reset restores every pulse/roll field cleanly.
  shuttle.reset();
  assert.equal(shuttle.boostFuel, 1);
  assert.equal(shuttle.boosting, false);
  assert.equal(shuttle.boostLock, false);
  assert.equal(shuttle.rollTimer, 0);
  assert.equal(shuttle.fovKick, 0);
}

{ // Skimming the grove in the shuttle, including a 50 ms frame at full gate surge.
  const cam = camera(), hits = [];
  const launch = (obstacle, id = 'fighter') => {
    const obstacles = Array.isArray(obstacle) ? obstacle : [obstacle];
    const world = { floorAt: () => 0, flightObstacles: () => obstacles };
    const ship = new Shuttle(new THREE.Group(), world, {
      onEvent: (kind, data) => { if (kind === 'surfaceContact') hits.push(data); },
    });
    ship.setShipSpec({ id, mods: { speedMul: 1.18 } });
    ship.group.position.set(0, 8, 0);
    ship.landed = false;
    ship.boostTimer = 1;
    return ship;
  };
  const grove = new SerathBiomes(new THREE.Scene(), {
    camera: cam, ground: () => 0, field: { density: () => 0 }, isClear: () => false,
  });
  const cap = grove.obstacles.find((o) => o.fungal === 'cap');
  const stem = grove.obstacles.filter((o) => o.fungal === 'stalk' && o.mushroom === cap.mushroom);
  const stalk = stem.find((o) => o.y0 < 5.7 && o.y1 > 5.7);
  const ship = launch(stem), p = ship.group.position;
  p.set(stalk.x - 21, 4, stalk.z);
  ship.vel.x = 245;
  ship.update(0.05, input({ boost: true }), cam);
  assert.ok(p.x > stalk.x - 20 && p.x < stalk.x - 16 && ship.vel.x <= 0, 'the nose catches a thin stalk even in a long frame');
  assert.ok(hits.length === 1 && stem.includes(hits[0].obstacle) && hits[0].speed > 200, 'one hard impact per sweep');
  for (let i = 0; i < 90; i++) ship.update(DT, input({ climb: true, axis: { x: i < 18 ? 1 : 0, y: -1 } }), cam);
  assert.ok(p.x < stalk.x - 29 && p.y > cap.y1 && ship.yaw < -0.5, 'turn, back away and climb clear');

  const dive = launch(cap);
  dive.group.position.set(cap.x, cap.y1 + 5, cap.z);
  dive.vel.y = -230;
  dive.update(0.05, input({ descend: true }), cam);
  assert.ok(dive.group.position.y >= cap.y1 && dive.vel.y >= 0, 'a steep dive stops on the crown');
  const under = launch(cap);
  under.group.position.set(cap.x, cap.y0 - 7.5, cap.z);
  under.vel.x = 245;
  under.update(0.05, input({ boost: true }), cam);
  assert.ok(under.group.position.x > cap.x + 11, 'open air below the lip stays clear');
  under.group.position.set(cap.x, cap.y0 - 7.5, cap.z);
  under.vel.set(0, 230, 0);
  under.update(0.05, input({ climb: true }), cam);
  assert.ok(under.group.position.y < cap.y0 && under.vel.y <= 0, 'the canopy blocks ascent from below');

  for (const id of ['fighter', 'explorer', 'hauler']) {
    const wing = { wildlife: true, x: 6.4, z: 9, r: 0.8, y0: 6, y1: 14 };
    const side = launch(wing, id);
    side.vel.x = 245;
    side.update(0.05, input({ boost: true }), cam);
    assert.equal(hits.at(-1).obstacle, wing, id + ' wing stops at a creature well outside the fuselage');
  }
  // The moving tip crosses the nose mid-frame and is clear by the end.
  const tip = { wildlife: true, x: 24.1, z: 1.9, r: 0.28, y0: 8, y1: 11, dz: 2.6 };
  const crossing = launch(tip);
  crossing.vel.x = 245;
  crossing.update(0.05, input({ boost: true }), cam);
  assert.ok(crossing.vel.z < 0 && crossing.vel.x > 0, 'a glancing hit deflects but does not halt the ship');

  const beast = { wildlife: true, x: 17.5, z: 0, r: 1.5, y0: 4, y1: 14, dx: -1.2 };
  const hover = launch(beast);
  hover.update(0.05, input(), cam);
  assert.ok(hover.group.position.x < -0.5 && hover.vel.x < 0, 'a moving creature can nudge a hovering shuttle');
  beast.dx = 1.2;
  beast.x += beast.dx;
  hover.vel.set(0, 0, 0);
  const at = hover.group.position.clone();
  hover.update(0.05, input(), cam);
  assert.ok(hover.group.position.equals(at), 'the shuttle releases when the creature moves away');

  hover.group.position.y = 700;
  hover.world.flightObstacles = () => assert.fail('orbital flight queried surface obstacles');
  hover.update(DT, input({ boost: true }), cam);
}

{ // A finger on a prop: the nearest thing to it, a little further than the reticle reaches.
  const things = Object.create(Interactables.prototype);
  Object.assign(things, { items: [], _toTarget: new THREE.Vector3(), _targetPos: new THREE.Vector3() });
  const used = [];
  const add = (id, pos, more) => things.add({ id, pos: new THREE.Vector3(...pos), radius: 0.6, maxDist: 4, onInteract: () => used.push(id), ...more });
  add('cup', [0, 1, -3]);
  add('lamp', [1.2, 1, -3]);
  add('far', [0, 1, -30]);
  add('chair', [-1.5, 1, -3], { enabled: () => false });
  const tap = (x, y, z) => things.pick(new THREE.Ray(new THREE.Vector3(0, 1, 0), new THREE.Vector3(x, y, z).normalize()), { mode: 'walk', aboard: false })?.id;
  assert.equal(tap(0, 0, -1), 'cup');
  assert.equal(tap(1.1, 0, -3), 'lamp');
  assert.equal(tap(-1.5, 0, -3), undefined, 'what is switched off cannot be used');
  assert.equal(tap(0, 0, 1), undefined, 'nothing behind');
  assert.equal(tap(0.55, 0, -3), 'cup', 'near enough');
  add('song', [4, 6, -30], { radius: 9, maxDist: 48, near: 12 });
  assert.equal(tap(4, 3.5, -30), 'cup', 'not the animal singing far behind it');
  assert.equal(tap(3.5, 8.5, -30), 'song', 'which can be tapped over the top of it');
}

{ // The reticle: a landmark at hand comes before an animal singing far behind it.
  const things = Object.create(Interactables.prototype);
  Object.assign(things, { items: [], pingBeacons: [], marker: new THREE.Mesh(), _camDir: new THREE.Vector3(), _toTarget: new THREE.Vector3(), _targetPos: new THREE.Vector3() });
  const cam = camera();
  const aim = () => things.update(DT, 0, cam, { mode: 'walk', aboard: false })?.id;
  things.add({ id: 'song', pos: new THREE.Vector3(0, 2, -14), radius: 9, maxDist: 48, near: 12 });
  assert.equal(aim(), 'song', 'heard from afar');
  things.add({ id: 'spire', pos: new THREE.Vector3(0, 0, -6), radius: 3.4, maxDist: 11 });
  assert.equal(aim(), 'spire');
  cam.rotation.y = 0.9;
  assert.equal(aim(), undefined);
}
console.log('handling: rover, shuttle, view, touch and reticle tests passed');
