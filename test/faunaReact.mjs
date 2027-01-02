// Unit tests for startled Serath fauna reactivity (Striders, Skyrays, Glimmers):
// disturbance radius/decay, stampede steering, mesa/water avoidance, map bounds,
// extra dust, startled chorus cue, collision hull integrity, and calm recovery.
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();
globalThis.matchMedia ??= () => ({ matches: false });
const THREE = await import('three');
const { Fauna } = await import('../src/fauna.js');
const { Controls } = await import('../src/controls.js');
const { CUES } = await import('../src/cues.js');
const { LAGOON } = await import('../src/fieldCore.js');

const toon = { make: (o) => new THREE.MeshBasicMaterial({ color: o.color }) };
const ground = (x, z) => Math.sin(x * 0.03) * 1.5 + Math.cos(z * 0.04) * 1.5 - 3;
const finite = (v) => Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
const covers = (o, p) => {
  const h = Controls._spanAt(o, p.x, p.z, 0);
  return Boolean(h && h.y0 <= p.y && p.y <= h.y1);
};

// 1. Audio cue for startled Strider chorus is registered in CUES.
assert.equal(typeof CUES.striderStartle, 'function', 'striderStartle cue is registered');

// 2. Disturbance radius, invalid inputs, and Strider stampede + recovery + hull integrity.
{
  const mesas = [{ x: -55, z: -112, r: 16 }];
  const calls = [];
  const startles = [];
  const fauna = new Fauna(new THREE.Scene(), {
    toon,
    ground,
    field: { density: () => 1 },
    mesas,
    water: LAGOON,
    on: {
      call: (species, pos) => calls.push({ species, pos: pos.clone() }),
      startle: (species, pos, intensity) => startles.push({ species, pos: pos.clone(), intensity }),
    },
  });
  const ctx = { visible: true, viewer: new THREE.Vector3(0, -3, -40), speed: 0, facing: 0, night: 0, outdoors: true };
  fauna.update(0.05, 0.05, ctx);

  // Invalid or far-away disturbance does nothing.
  assert.equal(fauna.disturb(null, 50, 1).disturbed, false, 'null origin ignored');
  assert.equal(fauna.disturb({ x: 0, y: 0, z: 0 }, 0, 1).disturbed, false, 'zero radius ignored');
  assert.equal(fauna.disturb({ x: 500, y: 0, z: 500 }, 20, 1).disturbed, false, 'out-of-radius blast does not startle');
  assert.equal(fauna.herd.isStartled, false);

  // Blast near Strider leader triggers stampede (6-12 s) and startled chorus call.
  const lead = fauna.herd.members[0];
  const blast = new THREE.Vector3(lead.pos.x + 8, lead.pos.y, lead.pos.z + 6);
  const res = fauna.disturb(blast, 55, 1.2);
  assert.ok(res.disturbed && res.striders > 0, 'nearby blast startles Striders');
  assert.ok(lead.startled >= 6 && lead.startled <= 12, `startled duration in 6..12 s (got ${lead.startled})`);
  assert.ok(calls.some((c) => c.species === 'striderStartle'), 'emits striderStartle chorus call');
  assert.ok(startles.some((s) => s.species === 'strider'), 'emits startle hook for strider');

  const initialDistFromBlast = Math.hypot(lead.pos.x - blast.x, lead.pos.z - blast.z);
  let maxSpeed = 0;
  let sawDust = false;
  const leadBodyHull = fauna.obstacles.find((o) => o.species === 'strider' && o.part === 'body' && o.i === 0);

  // Simulate 5 seconds of stampede.
  for (let i = 1; i <= 100; i++) {
    fauna.update(0.05, 0.05 + i * 0.05, ctx);
    maxSpeed = Math.max(maxSpeed, lead.speed);
    if (fauna.herd.dustMesh.visible && fauna.herd.dustMesh.count > 0) sawDust = true;
    for (const s of fauna.herd.members) {
      assert.ok(finite(s.pos), 'stampeding strider position stays finite');
      for (const m of mesas) {
        assert.ok(Math.hypot(s.pos.x - m.x, s.pos.z - m.z) > m.r * 0.85, 'stampeding strider avoids mesas');
      }
      assert.ok(Math.hypot(s.pos.x - LAGOON.x, s.pos.z - LAGOON.z) > LAGOON.r * 0.85, 'stampeding strider avoids lagoon water');
    }
    assert.ok(covers(leadBodyHull, lead.pos), 'Strider collision hull stays aligned during stampede');
  }
  const fledDist = Math.hypot(lead.pos.x - blast.x, lead.pos.z - blast.z);
  assert.ok(maxSpeed > 5.0, `Strider sprints during stampede (maxSpeed=${maxSpeed.toFixed(2)})`);
  assert.ok(fledDist > initialDistFromBlast + 12, `Strider flees radially away (${initialDistFromBlast.toFixed(1)} -> ${fledDist.toFixed(1)} m)`);
  assert.ok(sawDust, 'stampeding Striders kick extra dust');

  // Drive Striders toward the western map edge repeatedly; verify they stay in-bounds and never get stuck off-map.
  for (let wave = 0; wave < 4; wave++) {
    fauna.disturb({ x: lead.pos.x + 12, y: lead.pos.y, z: lead.pos.z }, 60, 1.5);
    for (let i = 0; i < 60; i++) fauna.update(0.05, 10 + wave * 3 + i * 0.05, ctx);
  }
  for (const s of fauna.herd.members) {
    assert.ok(s.pos.x >= -240 && s.pos.x <= 200 && s.pos.z >= -260 && s.pos.z <= 60, 'Striders remain within Serath plains bounds');
  }

  // Let stampede decay completely (14 s); verify calm recovery and song readiness.
  for (let i = 0; i < 280; i++) fauna.update(0.05, 30 + i * 0.05, ctx);
  assert.equal(fauna.herd.isStartled, false, 'Striders calm back down after startled timer decays');
  assert.ok(lead.speed <= 4.3, 'Strider speed returns to normal gait after calming');
  fauna.answer('strider');
  assert.ok(lead.call > 2.0, 'song discovery / answer works once calmed');
  const aimed = fauna.spot('strider', ctx.viewer, new THREE.Vector3(0, 0, -1));
  assert.ok(finite(aimed), 'spot() resolves cleanly after recovery');
}

// 3. Skyrays bank sharply upward and scatter outward, keeping collision hulls intact.
{
  const fauna = new Fauna(new THREE.Scene(), {
    toon, ground, field: { density: () => 1 }, mesas: [],
  });
  const ctx = { visible: true, viewer: new THREE.Vector3(), speed: 0, facing: 0, night: 0, outdoors: true };
  fauna.update(0.05, 0.05, ctx);

  const ray0 = fauna.flock.members[0];
  const yBefore = ray0.pos.y;
  const origin = new THREE.Vector3(ray0.pos.x, ray0.pos.y - 10, ray0.pos.z);
  const res = fauna.disturb(origin, 65, 1.3);
  assert.ok(res.skyrays > 0, 'blast beneath flock startles Skyrays');
  assert.equal(fauna.flock.isStartled, true);

  const rayHull = fauna.obstacles.find((o) => o.species === 'skyray');
  let maxY = yBefore;
  for (let i = 1; i <= 50; i++) {
    fauna.update(0.05, 0.05 + i * 0.05, ctx);
    maxY = Math.max(maxY, ray0.pos.y);
    assert.ok(finite(ray0.pos), 'scattered Skyray position is finite');
    assert.ok(covers(rayHull, ray0.pos), 'Skyray collision hull stays aligned during scatter');
  }
  assert.ok(maxY > yBefore + 6, `Skyray climbs sharply on disturbance (${yBefore.toFixed(1)} -> ${maxY.toFixed(1)} m)`);

  // Decay back to calm.
  for (let i = 0; i < 200; i++) fauna.update(0.05, 5 + i * 0.05, ctx);
  assert.equal(fauna.flock.isStartled, false, 'Skyrays recover after disturbance passes');
}

// 4. Glimmers dart back toward their warren burrow and flash defensively.
{
  const fauna = new Fauna(new THREE.Scene(), {
    toon, ground, field: { density: () => 1 }, mesas: [],
  });
  const ctx = { visible: true, viewer: new THREE.Vector3(0, -3, 0), speed: 0, facing: 0, night: 0, outdoors: true };
  fauna.update(0.05, 0.05, ctx);

  // Move a Glimmer 9 m away from its burrow home before disturbing.
  const g0 = fauna.warren.members[0];
  g0.pos.set(fauna.warren.home.x + 9, ground(fauna.warren.home.x + 9, fauna.warren.home.y), fauna.warren.home.y);
  g0.from.copy(g0.pos);
  g0.to.copy(g0.pos);
  g0.hop = 1;
  g0.wait = 0;
  const startDistHome = Math.hypot(g0.pos.x - fauna.warren.home.x, g0.pos.z - fauna.warren.home.y);

  const res = fauna.disturb({ x: g0.pos.x + 3, y: g0.pos.y, z: g0.pos.z }, 40, 1.2);
  assert.ok(res.glimmers > 0, 'blast startles Glimmers');
  assert.equal(fauna.warren.isStartled, true);

  const c1 = new THREE.Color();
  const c2 = new THREE.Color();
  fauna.update(0.05, 0.1, ctx);
  fauna.warren.lights.getColorAt(0, c1);
  fauna.update(0.05, 0.27, ctx);
  fauna.warren.lights.getColorAt(0, c2);
  assert.ok(
    Math.abs(c1.r - c2.r) + Math.abs(c1.g - c2.g) + Math.abs(c1.b - c2.b) > 0.15,
    'startled Glimmers flash defensively',
  );

  for (let i = 0; i < 60; i++) fauna.update(0.05, 0.35 + i * 0.05, ctx);
  const endDistHome = Math.hypot(g0.pos.x - fauna.warren.home.x, g0.pos.z - fauna.warren.home.y);
  assert.ok(endDistHome < startDistHome - 3, `Glimmer darts back toward burrow (${startDistHome.toFixed(1)} -> ${endDistHome.toFixed(1)} m)`);

  for (let i = 0; i < 200; i++) fauna.update(0.05, 5 + i * 0.05, ctx);
  assert.equal(fauna.warren.isStartled, false, 'Glimmers calm down after danger passes');
}

console.log('faunaReact tests passed');
