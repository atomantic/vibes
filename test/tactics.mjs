// Pure-Node unit tests for Frontier Raider tactical solver (src/tactics.js).
import assert from 'node:assert/strict';
import {
  DEFAULT_MAX_ATTACKERS,
  FLUSH_LOS_SECONDS,
  OPTIMAL_BANDS,
  SMOKE_COOLDOWN,
  assignTactics,
  blocksLOS,
  flankSpot,
  generateCoverCandidates,
  scoreCoverSpot,
  shouldFlushSmoke,
} from '../src/tactics.js';

const anchor = { x: 0, y: 0, z: 0 };

// 1. LOS blocking matches height and zone filtering.
const lowRock = { id: 'low', zone: 'outdoors', x: 0, z: -8, r: 1.5, y0: 0, y1: 0.5 };
const tallWall = { id: 'wall', zone: 'outdoors', x0: -2, x1: 2, z0: -10.4, z1: -9.6, y0: 0, y1: 2.0 };
const indoorWall = { id: 'indoor', zone: 'bay', x0: -2, x1: 2, z0: -5.4, z1: -4.6, y0: 0, y1: 3.0 };
assert.equal(blocksLOS({ x: 0, y: 0, z: -15 }, anchor, [lowRock]), false, 'low rock does not block LOS');
assert.equal(blocksLOS({ x: 0, y: 0, z: -15 }, anchor, [indoorWall]), false, 'indoor obstacle ignored');
assert.equal(blocksLOS({ x: 0, y: 0, z: -15 }, anchor, [tallWall]), true, 'outdoor tall wall blocks LOS');
assert.equal(blocksLOS({ x: 8, y: 0, z: -15 }, anchor, [tallWall]), false, 'open flank bypasses wall');

// 2. Single-owner cover slot reservation: no double-booking on a shared barricade.
const singleBarricade = {
  id: 'bar-1',
  zone: 'outdoors',
  x0: -1.6, x1: 1.6, z0: -12.34, z1: -11.66, y0: 0, y1: 1.62,
  barricade: { pos: { x: 0, y: 0, z: -12 }, yaw: 0, hw: 1.6, hd: 0.34, hp: 120, maxHp: 120 },
};
const duo = [
  { id: 'g1', type: 'goliath', pos: { x: -1, y: 0, z: -16 }, dead: false, attackCool: 0 },
  { id: 'j1', type: 'jackal', pos: { x: 1, y: 0, z: -14 }, dead: false, attackCool: 0 },
];
const duoPlan = assignTactics(duo, anchor, [singleBarricade]);
assert.equal(duoPlan.coverUsed.size, 1, 'only one cover slot exists on a single barricade');
assert.equal(duoPlan.assignments.get('g1').slotId, 'bar-1:rear', 'goliath claims prime barricade slot');
assert.equal(duoPlan.assignments.get('j1').slotId, null, 'jackal cannot double-book the barricade');
assert.ok(duoPlan.assignments.get('j1').spot, 'jackal receives an open flank waypoint instead');

// 3. Cover scoring prefers optimal band, intact barricades, and rejects exposed or reserved spots.
const nearBar = {
  id: 'bar-near',
  zone: 'outdoors',
  x0: -1.6, x1: 1.6, z0: -8.34, z1: -7.66, y0: 0, y1: 1.62,
  barricade: { pos: { x: 0, y: 0, z: -8 }, yaw: 0, hw: 1.6, hd: 0.34, hp: 120, maxHp: 120 },
};
const goliathFarBar = {
  id: 'bar-far',
  zone: 'outdoors',
  x0: -1.6, x1: 1.6, z0: -19.34, z1: -18.66, y0: 0, y1: 1.62,
  barricade: { pos: { x: 0, y: 0, z: -19 }, yaw: 0, hw: 1.6, hd: 0.34, hp: 120, maxHp: 120 },
};
const goliathLowHpBar = {
  id: 'bar-weak',
  zone: 'outdoors',
  x0: 2.4, x1: 5.6, z0: -19.34, z1: -18.66, y0: 0, y1: 1.62,
  barricade: { pos: { x: 4, y: 0, z: -19 }, yaw: 0, hw: 1.6, hd: 0.34, hp: 10, maxHp: 120 },
};
const goliathFoe = { id: 'g-score', type: 'goliath', pos: { x: 2, y: 0, z: -21 }, dead: false };
const cands = generateCoverCandidates([nearBar, goliathFarBar, goliathLowHpBar], anchor, { pad: OPTIMAL_BANDS.goliath.pad });
const byId = Object.fromEntries(cands.map((c) => [c.slotId, c]));
const sNear = scoreCoverSpot(byId['bar-near:rear'], goliathFoe, anchor, { obstacles: [nearBar, goliathFarBar, goliathLowHpBar] });
const sFar = scoreCoverSpot(byId['bar-far:rear'], goliathFoe, anchor, { obstacles: [nearBar, goliathFarBar, goliathLowHpBar] });
const sWeak = scoreCoverSpot(byId['bar-weak:rear'], goliathFoe, anchor, { obstacles: [nearBar, goliathFarBar, goliathLowHpBar] });
assert.ok(sFar > sNear, 'goliath prefers cover inside its suppressing band');
assert.ok(sFar > sWeak, 'intact barricade outscores nearly destroyed barricade');
assert.equal(
  scoreCoverSpot(byId['bar-far:rear'], goliathFoe, anchor, {
    obstacles: [goliathFarBar],
    coverUsed: new Set(['bar-far:rear']),
  }),
  -Infinity,
  'reserved slot cannot be reused',
);
assert.equal(
  scoreCoverSpot(byId['bar-far:rear'], goliathFoe, anchor, { obstacles: [] }),
  -Infinity,
  'spot that does not block LOS is rejected',
);

// 4. Coordinated roles (`suppress`, `flank-left`, `flank-right`) and no duplicate cover reservations.
const coverField = [
  goliathFarBar,
  { id: 'obs-l', zone: 'outdoors', x: -7, z: -7, r: 1.2, y0: 0, y1: 2.0 },
  { id: 'obs-r', zone: 'outdoors', x: 7, z: -7, r: 1.2, y0: 0, y1: 2.0 },
  { id: 'obs-l2', zone: 'outdoors', x: -10, z: -5, r: 1.2, y0: 0, y1: 2.0 },
];
const squad = [
  { id: 'g1', type: 'goliath', pos: { x: 0, y: 0, z: -22 }, dead: false, attackCool: 0 },
  { id: 'j1', type: 'jackal', pos: { x: -8, y: 0, z: -12 }, dead: false, attackCool: 0 },
  { id: 's1', type: 'stalker', pos: { x: 8, y: 0, z: -12 }, dead: false, attackCool: 0 },
  { id: 'j2', type: 'jackal', pos: { x: -5, y: 0, z: -14 }, dead: false, attackCool: 0.2 },
];
const plan = assignTactics(squad, anchor, coverField);
assert.equal(plan.assignments.get('g1').role, 'suppress', 'goliath takes suppress role');
assert.equal(plan.assignments.get('g1').slotId, 'bar-far:rear', 'goliath holds rear barricade');
const flankRoles = ['j1', 's1', 'j2'].map((id) => plan.assignments.get(id).role);
assert.ok(flankRoles.includes('flank-left') && flankRoles.includes('flank-right'), 'flankers split left and right');
const usedSlots = [...plan.assignments.values()].map((a) => a.slotId).filter(Boolean);
assert.equal(new Set(usedSlots).size, usedSlots.length, 'every reserved cover slot is unique');
assert.equal(plan.coverUsed.size, usedSlots.length, 'coverUsed tracks all reserved slots');

// 5. Explicit simultaneous attacker budget invariant (`maxAttackers`).
assert.equal(plan.attackers.length, DEFAULT_MAX_ATTACKERS, 'attacker count capped at default budget (2)');
const attackingRoles = plan.attackers.map((id) => plan.assignments.get(id).role);
assert.ok(attackingRoles.includes('suppress'), 'attacker budget pairs a suppressor');
assert.ok(attackingRoles.some((r) => r.startsWith('flank-')), 'attacker budget pairs a flanker');

const capOne = assignTactics(squad, anchor, coverField, { maxAttackers: 1 });
assert.equal(capOne.attackers.length, 1, 'maxAttackers=1 strictly enforced');

// Active windup is preserved, staggered/ducking foes are excluded from budget.
const busySquad = [
  { id: 'g1', type: 'goliath', pos: { x: 0, y: 0, z: -20 }, dead: false, duckT: 1.0, attackCool: 0 },
  { id: 'j1', type: 'jackal', pos: { x: -6, y: 0, z: -10 }, dead: false, charge: 0.4, attackCool: 0 },
  { id: 'j2', type: 'jackal', pos: { x: 6, y: 0, z: -10 }, dead: false, stagger: 0.8, attackCool: 0 },
  { id: 's1', type: 'stalker', pos: { x: 3, y: 0, z: -11 }, dead: false, attackCool: 0.1 },
];
const busyPlan = assignTactics(busySquad, anchor, coverField, { maxAttackers: 2 });
assert.equal(busyPlan.assignments.get('j1').canAttack, true, 'charging foe keeps attacker slot');
assert.equal(busyPlan.assignments.get('g1').canAttack, false, 'ducking goliath yields attacker slot');
assert.equal(busyPlan.assignments.get('j2').canAttack, false, 'staggered foe yields attacker slot');
assert.equal(busyPlan.assignments.get('s1').canAttack, true, 'ready stalker fills second slot');

// 6. Open flank waypoint sits laterally clear of direct line.
const fl = flankSpot(anchor, { x: 0, z: -1 }, -1, 10);
const fr = flankSpot(anchor, { x: 0, z: -1 }, 1, 10);
assert.ok(Math.abs(fl.x) > 4 && Math.abs(fr.x) > 4 && Math.sign(fl.x) !== Math.sign(fr.x), 'flank spots separate laterally');

// 7. Flushing smoke gating helper.
assert.equal(shouldFlushSmoke({ losBrokenT: FLUSH_LOS_SECONDS - 0.1, flushCooldown: 0, hasFlusher: true, smokeActive: false }), false);
assert.equal(shouldFlushSmoke({ losBrokenT: FLUSH_LOS_SECONDS + 0.1, flushCooldown: 0, hasFlusher: true, smokeActive: false }), true);
assert.equal(shouldFlushSmoke({ losBrokenT: 6, flushCooldown: SMOKE_COOLDOWN, hasFlusher: true, smokeActive: false }), false);
assert.equal(shouldFlushSmoke({ losBrokenT: 6, flushCooldown: 0, hasFlusher: true, smokeActive: true }), false);
assert.equal(shouldFlushSmoke({ losBrokenT: 6, flushCooldown: 0, hasFlusher: false, smokeActive: false }), false);

console.log('tactics tests passed');
