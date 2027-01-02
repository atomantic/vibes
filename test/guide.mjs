// Node test for the way to the next goal (src/guide.js): which doors it leads
// through, what the marker says, and the way round something solid.
import assert from 'node:assert/strict';
import { gap, NEEDS, ABOARD, Router, nextStop, extractGoalRoute, worthDriving, misses, Detour } from '../src/guide.js';
import { CHAPTERS } from '../src/missions.js';

const at = (x, z, y = 0) => ({ x, y, z });
const door = (a, b, pos, more) => ({ id: `${a}|${b}`, a: { zone: a, pos }, b: { zone: b, pos }, ...more });
const goal = (id, zone, pos, name = id.toUpperCase()) => ({ id, name, zone, pos });

// Every task leads somewhere: a list of things to use, or one of the special cases in main.js.
const special = new Set(['t_drone', 't_out', 't_crystals', 't_survey']);
for (const { id } of CHAPTERS.flatMap((c) => c.tasks)) assert.ok(NEEDS[id]?.length > 1 || special.has(id), `${id} has somewhere to go`);
for (const id of ABOARD) assert.ok(NEEDS[id], `${id} is a task`);

{ // Three rooms in a row, with a pad between the two far ends.
  const pad = { id: 'pad', act: 'PAD', cost: 60, a: { zone: 'east', pos: at(24, 0) }, b: { zone: 'ship', pos: at(0, 0, 3000) } };
  const router = new Router([door('west', 'hall', at(0, 0)), door('hall', 'east', at(20, 0)), pad]);

  const here = router.find('west', at(-5, 0), [goal('desk', 'west', at(-9, 0))]);
  assert.deepEqual([here.path.length, here.dist], [0, 4], 'a thing in the same room needs no doors');

  const there = router.find('west', at(-5, 0), [goal('lamp', 'east', at(26, 0))]);
  assert.deepEqual(there.path.map((p) => p.way.id), ['west|hall', 'hall|east'], 'door by door');
  assert.equal(there.dist, 31, 'the distance is what is walked');

  const up = router.find('east', at(22, 0), [goal('helm', 'ship', at(7, 0, 3000))]);
  assert.equal(up.path[0].way.id, 'pad');
  assert.equal(up.dist, 9, 'cost does not count as distance');
  assert.equal(router.find('east', at(22, 0), [goal('helm', 'ship', at(7, 0, 3000)), goal('lamp', 'west', at(-1, 0))]).goal.id, 'lamp', 'but it does when choosing');

  assert.equal(router.find('west', at(0, 0), [goal('x', 'nowhere', at(0, 0))]), null, 'no way there');
  assert.equal(router.find('west', at(0, 0), []), null, 'nowhere to go');
  pad.open = false;
  assert.equal(router.find('east', at(22, 0), [goal('helm', 'ship', at(7, 0, 3000))]), null, 'a closed way is no way');
}

{ // Two goals about as far away: it does not flicker between them.
  const router = new Router([]), pair = [goal('a', 'yard', at(-10, 0)), goal('b', 'yard', at(10, 0))];
  assert.equal(router.find('yard', at(-1, 0), pair).goal.id, 'a');
  assert.equal(router.find('yard', at(0.7, 0), pair).goal.id, 'a', 'stays with the first when the other is barely nearer');
  assert.equal(router.find('yard', at(4, 0), pair).goal.id, 'b', 'and changes its mind when it clearly is');
}

{ // The marker: the next door, then through it, named after the goal.
  const router = new Router([
    door('lab', 'spine', at(0, 0)), door('spine', 'cabin', at(6, 3)),
    { id: 'lift', act: 'LIFT', a: { zone: 'spine', pos: at(12, 0) }, b: { zone: 'low', pos: at(12, 0, -5) } },
  ]);
  const log = goal('log', 'cabin', at(6, 8), 'CREW LOG'), core = goal('core', 'low', at(2, 0, -5), 'DRIVE CORE');
  const stop = (zone, pos, g) => nextStop(pos, router.find(zone, pos, [g]));
  assert.equal(stop('lab', at(-8, -2), log).id, 'lab|spine');
  assert.equal(stop('lab', at(-8, -2), log).name, 'CREW LOG');
  assert.equal(stop('lab', at(-1, 2), log).id, 'lab|spine', 'right beside the door frame, still the door');
  assert.equal(stop('lab', at(-3, -1.5), log).id, 'spine|cabin', 'in line with the next door, on to that one');
  assert.equal(stop('spine', at(6, 0), log).id, 'log', 'straight through an open door');

  const down = stop('lab', at(-8, 0), core);
  assert.deepEqual([down.name, down.dist, down.left], ['LIFT', 20, 30], 'names what has to be worked first, and says how far it is in all');

  // extractGoalRoute: multi-room doorway breadcrumb trail, skipping passed doors, stopping at act steps
  const multiRoute = extractGoalRoute(at(-8, -2), router.find('lab', at(-8, -2), [log]));
  assert.equal(multiRoute.length, 4, 'start -> lab|spine -> spine|cabin -> goal');
  assert.deepEqual(multiRoute[0], { x: -8, y: 0, z: -2 });
  assert.deepEqual(multiRoute[1], { x: 0, y: 0, z: 0 });
  assert.deepEqual(multiRoute[2], { x: 6, y: 0, z: 3 });
  assert.deepEqual(multiRoute[3], { x: 6, y: 0, z: 8 });

  const skippedRoute = extractGoalRoute(at(-3, -1.5), router.find('lab', at(-3, -1.5), [log]));
  assert.equal(skippedRoute.length, 3, 'passed doorway is skipped from breadcrumb trail');
  assert.deepEqual(skippedRoute[1], { x: 6, y: 0, z: 3 });
  assert.deepEqual(skippedRoute[2], { x: 6, y: 0, z: 8 });

  const actRoute = extractGoalRoute(at(-8, 0), router.find('lab', at(-8, 0), [core]));
  assert.equal(actRoute.length, 3, 'route stops at the act step (lift) without jumping across realms');
  assert.deepEqual(actRoute[2], { x: 12, y: 0, z: 0 }, 'terminates on the lift position');
}

// Walking to the rover pays off on a long trip, not for a few steps.
assert.equal(worthDriving(at(0, 0), at(10, 0), at(0, 300)), true);
assert.equal(worthDriving(at(0, 0), at(10, 0), at(0, 25)), false);
assert.equal(worthDriving(at(0, 0), at(200, 0), at(0, 150)), false, 'the rover is further off than the goal');

{ // Lines and boxes.
  const box = { lo: at(-2, -2, -2), hi: at(2, 2, 2) };
  assert.equal(misses(at(-9, 0), at(9, 0), box), false, 'straight through');
  assert.equal(misses(at(-9, 0), at(-5, 0), box), true, 'stops short of it');
  assert.equal(misses(at(-9, 3), at(9, 3), box), true, 'alongside');
  assert.equal(misses(at(-9, 1), at(1, -9), box), true, 'cuts the corner');
  assert.equal(misses(at(0, 0), at(9, 0), box), false, 'from inside');
}

{ // From one side of a wall to the other.
  const wall = { lo: at(-10, -1, -5), hi: at(10, 1, 5) }, clear = (a, b) => misses(a, b, wall);
  const round = new Detour([at(-13, -4), at(-13, 4), at(13, -4), at(13, 4), at(0, -4), at(0, 4)], clear);
  const far = { id: 'far', pos: at(6, 1.5), out: at(6, 5) };
  let pos = at(4, -3), steps = 0, looks = 0;
  const sees = (p) => { looks++; return clear(pos, p); };
  const first = round.next(pos, far, sees);
  assert.deepEqual([first.pos.x, first.pos.z], [13, -4], 'round the near end');
  assert.ok(first.dist > gap(pos, far.pos) * 2, 'the distance goes all the way round');
  let left = Infinity;
  while (gap(pos, far.pos) > 1 && steps++ < 200) {
    const next = round.next(pos, far, sees), d = gap(pos, next.pos);
    assert.ok(next.dist < left + 1e-6 || steps === 1, 'always nearer'); left = next.dist;
    const to = { x: pos.x + (next.pos.x - pos.x) / d * 0.5, y: 0, z: pos.z + (next.pos.z - pos.z) / d * 0.5 };
    assert.ok(clear(pos, to), 'never into the wall');
    pos = to;
  }
  assert.ok(steps < 80, `gets there (${steps} steps)`);
  assert.ok(looks / steps < 5, `without looking round too often (${(looks / steps).toFixed(1)} a step)`);
}
console.log('guide: all routing tests passed');
