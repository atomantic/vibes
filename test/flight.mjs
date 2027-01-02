import assert from 'node:assert/strict';
import { COURSES, COURSE_LOOK, courseDifficulty, courseSlug, parseSkyRoute, DIFFICULTY, Flight, flightMedal, formatTime, invertedAt, PULSE, SAMPLE_RATE, surgeAt, DOWNDRAFT, ECHO, TWISTS, GLIDE, STATIC, downdraftAt, staticAt, FRAY, frayRadius, TETHER, tetherAt, THERMAL, thermalAt, DRAIN, drainAt, HEAT, heatAt, CRESCENDO, crescendoAt, SWELL, swellAt, GYRE, gyreAngle, STALL, stallAt, SNAG, KNOT, knotAt, SPARK, sparkAt, DIVE, diveAt, WEIGHT, LATCH, latchAt, BEAT, beatAt, SPRING, SIPHON, BLOOM, bloomRadius, LEDGER, SLIPSTREAM, slipstreamAt, POLARITY, polarityAt, GRAVITY, gravityWellAt, gravityWindAt, gravityRideAt, PRISM, prismChordAt, prismRideAt, AETHER, aetherWindAt, aetherRideAt, aetherRadius, APERTURE, apertureRadius, apertureRideAt, CARVE, carveRideAt, OVERBURN, overburnRideAt, parseBest } from '../src/flight.js';

assert.equal(COURSE_LOOK.length, COURSES.length, 'one sky palette per course');
for (const [i, course] of COURSES.entries()) {
  assert.ok(course.look?.canyon, course.name + ' carries its own look');
  assert.equal(COURSE_LOOK[i], course.look, course.name + ' reads its own palette');
}
for (const course of COURSES) {
  assert.ok(!course.twist || TWISTS[course.twist], course.name + ' names a known twist');
}
for (const [key, twist] of Object.entries(TWISTS)) {
  assert.ok(typeof twist.blurb === 'string' && twist.blurb.length > 0, key + ' defines a non-empty blurb');
  if (key === 'classic') continue;
  assert.ok(typeof twist.tip === 'string' && twist.tip.length > 0, key + ' defines a non-empty tip');
  assert.ok(twist.tip.length <= 65, `${key} tip exceeds 65 chars (${twist.tip.length}): ${twist.tip}`);
}
const tiers = COURSES.map(c => courseDifficulty(c).tier);
DIFFICULTY.forEach((name, tier) => assert.ok(tiers.includes(tier), 'some course is rated ' + name));

const dt = 1 / 120;
function fly(index, boostGates) {
  const r = new Flight(index);
  assert.equal(r.projectedTime, null);
  // Aim at each gate with legal stick inputs.
  for (let tick = 0; tick < 6000 && !r.finished; tick++) {
    // Lead a drifting gate and lean into the wind.
    const t = Math.max(.13, (r.gates[r.next].d - r.d) / r.speed);
    const gate = r.gateAt(r.next, r.elapsed + t);
    const aim = (v, wind, max) => Math.min(1, Math.max(-1, (v / t * 1.07 - wind) / max));
    // A reversal course flips the control axes on the half-cycle, so the
    // stick the pilot finds itself pushing is the mirrored aim.
    const flip = r.twist === 'reversal' && invertedAt(r.elapsed) ? -1 : 1;
    // A glide or weight course responds lazily — the stick is hotter to
    // close the same gap and to hold a clean line through the sweep. A
    // weight course is only sluggish while boosting, but the stick is hot
    // for the same reason: the kite still spends the same energy reaching
    // the target.
    const gain = r.twist === 'glide' || r.twist === 'weight' ? 1.5 : 1;
    let stick = (aim(gate.x - r.x, r.wind.x, 29)) * gain;
    let height = (aim(gate.y - r.y, r.wind.y, 22)) * gain;
    // A gyre course rotates the control frame, so the pilot pushes the stick
    // inversely rotated to the field's own angle and lands on the same line
    // the chart left — aiming with the field, not against it.
    if (r.twist === 'gyre') {
      const ang = gyreAngle(r.elapsed);
      const c = Math.cos(ang), s = Math.sin(ang);
      const a = stick * c + height * s;
      const b = -stick * s + height * c;
      stick = Math.min(1, Math.max(-1, a));
      height = Math.min(1, Math.max(-1, b));
    }
    r.step(dt, flip * Math.min(1, Math.max(-1, stick)), flip * Math.min(1, Math.max(-1, height)), r.next < boostGates);
    assert.ok(r.charge >= 0 && r.charge <= 1);
  }
  assert.ok(r.finished);
  assert.equal(r.projectedTime, r.time);
  assert.deepEqual(r.missed, []);
  return r;
}

for (const [i, course] of COURSES.entries()) {
  const r = fly(i, course.points.length);
  assert.equal(r.perfect, course.points.length, course.name);
  assert.equal(r.penalty, 0);
  assert.equal(flightMedal(course, r.time).name, 'Gold');
  assert.equal(flightMedal(course, r.time + 3).name, 'Silver');
  assert.equal(flightMedal(course, fly(i, 8).time).name, 'Silver');
  assert.equal(flightMedal(course, fly(i, 0).time).name, 'Bronze');
  for (const [index, medal] of course.medals.entries()) {
    assert.equal(flightMedal(course, medal.limit + .0004), medal);
    assert.equal(flightMedal(course, medal.limit + .0006), course.medals[index + 1] ?? null);
  }
  assert.equal(flightMedal(course, null), null);
  assert.equal(r.samples.length, 1 + Math.floor(r.elapsed * SAMPLE_RATE));
  assert.ok(r.samples.every((p, j) => !j || p[2] > r.samples[j - 1][2]));
  const slow = new Flight(i);
  const cruiseTime = course.points.length * course.spacing / course.speed;
  // A surge, heat, crescendo, stall, knot or spark course's cruise speed
  // varies under the kite, so neither its closed-form finish time nor its
  // projected finish time has a constant-speed closed form.
  const surge = course.twist === 'surge' || course.twist === 'heat' || course.twist === 'crescendo' || course.twist === 'stall' || course.twist === 'knot' || course.twist === 'spark' || course.twist === 'latch' || course.twist === 'slipstream' || course.twist === 'gravity' || course.twist === 'prism' || course.twist === 'aether' || course.twist === 'resonance' || course.twist === 'aperture' || course.twist === 'carve' || course.twist === 'overburn' || course.twist === 'prismLock' || course.twist === 'phaseShift';
  for (let tick = 0; tick < 6000 && !slow.finished; tick++) {
    if (slow.step(dt, 0, 0, false) && !surge) {
      // A ledger course refunds seconds off the clock, so its closed form
      // carries the bank back.
      const rebated = course.twist === 'ledger' ? slow.rebated : 0;
      assert.ok(Math.abs(slow.projectedTime - cruiseTime - slow.penalty + rebated) < 1e-6);
    }
  }
  assert.ok(slow.finished && slow.time > r.time);
  if (!surge) assert.ok(Math.abs(slow.elapsed - cruiseTime) < 1e-6);
  // Wind and swaying gates move the judged positions, so only still air
  // over fixed gates has a closed-form list of misses. Breathing rings move
  // the judged window, so pulse is excluded too. Static buzzes the idle kite
  // off line, so it is excluded as well — the idle miss list is not closed-form.
  // Fray narrows the judged window as the kite runs, so the charted-radius
  // closed form is wrong for it too. Swell moves the judged positions with a
  // traveling wave, so the idle miss list is not closed-form for it either.
  // Bloom opens the judged window as the streak builds, so the closed form
  // is wrong for it too.
  if (!['gale', 'drift', 'pulse', 'downdraft', 'static', 'fray', 'swell', 'snag', 'beat', 'bloom', 'polarity', 'gravity', 'aether', 'resonance', 'aperture', 'prismLock', 'phaseShift'].includes(course.twist)) {
    assert.deepEqual(slow.missed, course.points.flatMap(([x,y], j) => Math.hypot(x,y) > course.radius ? [j + 1] : []));
  }
  assert.equal(flightMedal(course, slow.time), null);
  assert.equal(slow.penalty, 3 * (slow.next - slow.hits));
  assert.ok(slow.penalty > 0);
  console.log(course.name, r.perfect, 'perfect gates in', formatTime(r.time));
}
assert.equal(formatTime(59.9999), '1:00.000');

// Arcade routes: every course has its own address, and anything else is not
// a Sky Run address at all.
const slugs = COURSES.map(courseSlug);
assert.equal(new Set(slugs).size, slugs.length, 'course slugs are unique');
slugs.forEach((slug, i) => {
  assert.match(slug, /^[a-z0-9]+(-[a-z0-9]+)*$/);
  assert.equal(parseSkyRoute('#/sky/' + slug), i);
});
assert.equal(courseSlug({ name: 'Moiré' }), 'moire');
assert.equal(parseSkyRoute('#/sky/FIRST-LIGHT/'), 0);
assert.equal(parseSkyRoute('#/sky'), -1);
assert.equal(parseSkyRoute('#/sky/'), -1);
assert.equal(parseSkyRoute('#/sky/%'), -1);
assert.equal(parseSkyRoute('#/sky/%E0%A4%A'), -1);
assert.equal(parseSkyRoute('#/sky/no-such-course'), -1);
for (const hash of ['', '#', '#/', '#/skyline', '#sky', '#/sky/a/b']) assert.equal(parseSkyRoute(hash), null, hash);

// Each twist changes the simulation in the way its card promises.
const byTwist = twist => COURSES.findIndex(c => c.twist === twist);
{
  const r = new Flight(byTwist('gale'));
  for (let i = 0; i < 240; i++) r.step(dt, 0, 0, false);
  assert.ok(Math.hypot(r.wind.x, r.wind.y) > 1 && Math.abs(r.x) > 1, 'gale pushes an idle kite off line');
}
{
  const r = new Flight(byTwist('drift'));
  const start = { x: r.gates[3].x, y: r.gates[3].y };
  for (let i = 0; i < 120; i++) r.step(dt, 0, 0, false);
  assert.ok(Math.hypot(r.gates[3].x - start.x, r.gates[3].y - start.y) > .5, 'drift gates sway');
  while (!r.next) r.step(dt, 0, 0, false);
  const judged = { x: r.gates[0].x, y: r.gates[0].y };
  for (let i = 0; i < 60; i++) r.step(dt, 0, 0, false);
  assert.deepEqual({ x: r.gates[0].x, y: r.gates[0].y }, judged, 'a flown gate stays where it was judged');
}
{
  const r = new Flight(byTwist('fumes'));
  assert.ok(r.charge < .5, 'fumes starts with a low tank');
  // The first gate is dead centre: a pass 4 m wide clears without refuelling.
  r.x = r.gates[0].x + 4;
  const charge = r.charge;
  let result;
  while (!(result = r.step(dt, 0, 0, false)));
  assert.ok(result === 'clear' && r.charge === charge, 'fumes refuels only on perfect passes');
  r.x = r.gates[1].x;
  r.y = r.gates[1].y;
  while (!(result = r.step(dt, 0, 0, false)));
  assert.ok(result === 'perfect' && r.charge > charge);
}
{
  const r = new Flight(byTwist('pulse'));
  const gate = r.gates[3];
  let lo = Infinity, hi = -Infinity;
  for (let t = 0; t < 8; t += .1) {
    const v = r.liveRadius(gate, t);
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  assert.ok(hi - lo > .1 * r.course.radius, 'pulse rings breathe');
  assert.ok(lo >= r.course.radius * (1 - PULSE.swell) && hi <= r.course.radius * (1 + PULSE.swell),
    'pulse stays within its swell');
  // Wide enough that a pass decided against the shrunk window is decided
  // differently at the widened window.
  assert.ok(hi - lo >= r.course.radius * .4, 'the breathing is wide enough to be felt');
}
assert.equal(new Flight(0).wind.x, 0);

{
  // Surge: the cruise speed the kite flies is the cruise speed of the course
  // at elapsed time shifted by the lane's own breath, so an idle kite does
  // not fly at a constant pace.
  const r = new Flight(byTwist('surge'));
  // Idle flight, no wind: the ring a gate offers and the judged radius stay
  // fixed, so the only moving part is the pace.
  const start = r.speed;
  for (let i = 0; i < 300; i++) r.step(dt, 0, 0, false);
  assert.ok(Math.abs(r.speed - start) > 1, 'surge moves the cruise speed over time');
  for (let t = 0; t < 6; t += .1) {
    assert.ok(Math.abs(surgeAt(t, r.seed) - 1) <= .26, 'surge stays within its swing');
  }
  // A boost multiplies the surge, so the two senses reinforce rather than
  // cancel: the fastest pace is still above the cruise speed.
  const b = new Flight(byTwist('surge'));
  let fastest = 0;
  for (let i = 0; i < 240; i++) {
    b.step(dt, 0, 0, true);
    fastest = Math.max(fastest, b.speed);
  }
  assert.ok(fastest > b.course.speed * 1.4, 'surge lets boost push well past cruise');
}

// Reversal: holding one stick direction, the kite accelerates forward, then
// past the half-cycle flip the same stick drives it the other way.
{
  const r = new Flight(byTwist('reversal'));
  for (let i = 0; i < 150; i++) r.step(dt, 1, 0, false);
  const vxNormal = r.vx;
  assert.ok(vxNormal > 1, 'reversal: the kite accelerates on one side first');
  for (let i = 0; i < 400; i++) r.step(dt, 1, 0, false);
  assert.ok(r.inverted, 'reversal: the flight has crossed the flip half-cycle');
  assert.ok(r.vx < 0, 'reversal inverts the controls on the half-cycle');
  // The inversion only mirrors the stick — pace, ring and judged position
  // are untouched, so the closed-form idle-flight checks hold as-is.
  assert.equal(r.liveRadius(r.gates[0], r.elapsed), r.course.radius, 'reversal keeps the charted ring');
  assert.equal(r.speed, r.course.speed, 'reversal keeps the cruise speed');
}

// Echo: the field stores the stick and plays it back a beat late — the kite
// holds still until the lag elapses, then accelerates on the stored input,
// and the pace and the charted ring are untouched.
{
  const r = new Flight(byTwist('echo'));
  for (let i = 0; i < 20; i++) r.step(dt, 1, 0, false);
  assert.ok(Math.abs(r.x) < 0.01, 'echo holds the kite still during the lag');
  for (let i = 0; i < 80; i++) r.step(dt, 1, 0, false);
  assert.ok(Math.abs(r.x) > 1, 'echo plays the stored stick back after the lag elapses');
  // The response is a fixed lag, not a drifting guess: the applied input is
  // the one the pilot pushed ECHO.lag seconds ago, so the kite always chases
  // a .22 s-old stick rather than something newer or older.
  assert.ok(ECHO.lag > 0 && ECHO.lag < 1, 'the echo lag is a bounded constant');
  assert.equal(r.liveRadius(r.gates[0], r.elapsed), r.course.radius, 'echo keeps the charted ring');
  assert.equal(r.speed, r.course.speed, 'echo keeps the cruise speed');
}

// Downdraft: an idle kite is pulled down off line, the pull is bounded, and
// none of the other senses (pace, ring, judged position) move.
{
  const r = new Flight(byTwist('downdraft'));
  for (let i = 0; i < 240; i++) r.step(dt, 0, 0, false);
  assert.ok(r.wind.y < -2, 'downdraft pulls the kite down');
  assert.ok(r.y < -1.2, 'downdraft drags an idle kite off line');
  for (let t = 0; t < 6; t += .1) {
    assert.ok(Math.abs(downdraftAt(t, r.seed).y + DOWNDRAFT.sink) <= DOWNDRAFT.ripple, 'downdraft stays within its ripple');
  }
  // The pull only moves the kite — pace and charted ring are untouched, so
  // the closed-form idle-flight checks hold (the direction of the miss list
  // does not).
  assert.equal(r.liveRadius(r.gates[0], r.elapsed), r.course.radius, 'downdraft keeps the charted ring');
  assert.equal(r.speed, r.course.speed, 'downdraft keeps the cruise speed');
}

// Glide: the response is lazy and the kite keeps its speed after the stick goes
// neutral — the kite never reads as broken, it just glides — and none of the
// other senses (pace, ring, judged position) move.
{
  const r = new Flight(byTwist('glide'));
  for (let i = 0; i < 30; i++) r.step(dt, 1, 0, false);
  const glideBuilt = r.vx;
  const classic = new Flight(0);
  for (let i = 0; i < 30; i++) classic.step(dt, 1, 0, false);
  // The kite answers the stick measurably later than a classic kite.
  assert.ok(glideBuilt > 8, 'glide: the kite is picking up speed');
  assert.ok(glideBuilt < classic.vx * .75, 'glide: the kite builds slower than a classic kite');
  for (let i = 0; i < 120; i++) r.step(dt, 1, 0, false);
  const built = r.vx;
  for (let i = 0; i < 10; i++) r.step(dt, 0, 0, false);
  assert.ok(r.vx > built * .5, 'glide: the kite keeps its speed after the stick goes neutral');
  for (let i = 0; i < 10; i++) classic.step(dt, 0, 0, false);
  assert.ok(r.vx > classic.vx * 1.5, 'glide: the kite keeps far more speed after release than a classic kite');
  assert.ok(Math.abs(GLIDE.damp) > 0 && GLIDE.damp < 10, 'the glide rate stays bounded');
  assert.equal(r.liveRadius(r.gates[0], r.elapsed), r.course.radius, 'glide keeps the charted ring');
  assert.equal(r.speed, r.course.speed, 'glide keeps the cruise speed');
}

// Static: the field buzzes — an idle kite is nudged off line in both axes,
// the pull never settles, and none of the other senses (pace, ring, judged
// position) move.
{
  const r = new Flight(byTwist('static'));
  for (let i = 0; i < 240; i++) r.step(dt, 0, 0, false);
  assert.ok(Math.abs(r.wind.x) > 1 || Math.abs(r.wind.y) > 1, 'static buzzes the kite off line');
  assert.ok(Math.abs(r.x) > .5 || Math.abs(r.y) > .2, 'static drags an idle kite off line');
  let moved = 0, t = 0;
  while (t < 6) {
    const a = staticAt(t, r.seed), b = staticAt(t + .1, r.seed);
    if (Math.hypot(a.x - b.x, a.y - b.y) > .2) moved++;
    t += .1;
  }
  assert.ok(moved >= 20, 'static never settles');
  for (let t = 0; t < 6; t += .1) {
    assert.ok(Math.abs(staticAt(t, r.seed).x) <= STATIC.amp * 1.5 && Math.abs(staticAt(t, r.seed).y) <= STATIC.amp * .7,
      'static stays within its amplitude');
  }
  // The buzz only moves the kite — pace and charted ring are untouched, so
  // the closed-form idle-flight checks hold.
  assert.equal(r.liveRadius(r.gates[0], r.elapsed), r.course.radius, 'static keeps the charted ring');
  assert.equal(r.speed, r.course.speed, 'static keeps the cruise speed');
}

// Fray: the charted ring narrows steadily as the course runs — full at the
// start, the floor at the finish, never widening again — and the pace and
// the judged positions are untouched.
{
  const r = new Flight(byTwist('fray'));
  const course = r.course;
  const total = course.points.length * course.spacing;
  assert.equal(frayRadius(course, 0), course.radius, 'fray starts at the charted radius');
  assert.ok(Math.abs(frayRadius(course, total) - course.radius * FRAY.floor) < 1e-9,
    'fray reaches its floor at the finish line');
  assert.ok(frayRadius(course, -5) === course.radius, 'fray never widens past the charted radius');
  assert.ok(frayRadius(course, total + 50) === course.radius * FRAY.floor, 'fray never widens past the floor');
  let last = frayRadius(course, 0);
  for (let d = 0; d < total; d += total / 60) {
    const v = frayRadius(course, d);
    assert.ok(v <= last + 1e-12 && v >= course.radius * FRAY.floor * .999, 'the frayed window never widens and never breaches the floor');
    last = v;
  }
  assert.equal(r.liveRadius(r.gates[0], 0), r.course.radius, 'fray judges the first gate at the charted radius');
  for (let i = 0; i < 240; i++) r.step(dt, 0, 0, false);
  assert.equal(r.liveRadius(r.gates[0], r.elapsed), frayRadius(course, r.d), 'fray judges by the kite’s own progress');
  assert.equal(r.speed, r.course.speed, 'fray keeps the cruise speed');
  assert.equal(r.wind.x, 0);
  assert.equal(r.wind.y, 0);
}

// Tether: the harness drags the kite back toward dead centre — an off-centre
// kite is pulled back toward centre, the pull is bounded per axis and inert
// at centre — and the pace and the charted ring are untouched.
{
  // The pull is inert at the centre and bounded per axis.
  assert.deepEqual(tetherAt(0, 0), { x: 0, y: 0 }, 'tether is inert at dead centre');
  for (let t = -12; t <= 12; t += 1) {
    const expected = Math.min(Math.abs(t) * TETHER.rate, TETHER.bound);
    assert.ok(Math.abs(tetherAt(t, t).x) <= TETHER.bound && Math.abs(tetherAt(t, t).x) >= expected - 1e-9, 'tether pulls inward per axis and stays within its rate');
    assert.ok(Math.sign(tetherAt(t, t).x) === -Math.sign(t) || t === 0, 'tether pull points at dead centre');
    assert.ok(Math.abs(tetherAt(t, t).y) <= TETHER.bound && tetherAt(t, 0).y === 0, 'tether y pull follows the y offset only');
  }
  assert.ok(Math.abs(tetherAt(12, 0).x) <= TETHER.bound && Math.abs(tetherAt(100, 0).x) <= TETHER.bound, 'tether never exceeds its bound');
  // ...so an off-centre kite is dragged back toward centre.
  const off = new Flight(byTwist('tether'));
  off.x = 10; off.y = 5;
  const x0 = off.x, y0 = off.y;
  for (let i = 0; i < 120; i++) off.step(dt, 0, 0, false);
  assert.ok(Math.abs(off.x) < x0 * .6 && Math.abs(off.y) < y0 * .6, 'tether drags an off-centre kite back toward centre');
  // Centre stays centre: the pull is 0 at dead centre, so idle flight holds the line.
  const idle = new Flight(byTwist('tether'));
  for (let i = 0; i < 120; i++) idle.step(dt, 0, 0, false);
  assert.ok(Math.abs(idle.x) < 1e-12 && Math.abs(idle.y) < 1e-12, 'tether leaves an idle centre kite alone');
  // Anchor the wiring: the kite's displayed wind is the pull, and pace and
  // charted ring are untouched.
  assert.ok(off.wind.x !== 0 || off.wind.y !== 0, 'tether wires the pull into the kite wind');
  assert.equal(idle.liveRadius(idle.gates[0], idle.elapsed), idle.course.radius, 'tether keeps the charted ring');
  assert.equal(idle.speed, idle.course.speed, 'tether keeps the cruise speed');
}

// Thermal: the pace rises with altitude and drags in the low air — an idle
// centre kite flies at cruise, an off-centre kite flies faster up high and
// slower low — and none of the other senses (ring, judged positions) move.
{
  assert.equal(thermalAt(0), 1, 'thermal is inert at dead centre');
  assert.equal(thermalAt(14), 1 + THERMAL.lift, 'thermal peaks at the top of the envelope');
  assert.equal(thermalAt(-14), 1 - THERMAL.lift, 'thermal bottoms out at the base of the envelope');
  assert.ok(thermalAt(200) === 1 + THERMAL.lift && thermalAt(-200) === 1 - THERMAL.lift,
    'thermal never exceeds its lift window');
  for (let t = -14; t <= 14; t += 2) {
    assert.ok(Math.abs(thermalAt(t) - 1) <= THERMAL.lift + 1e-12 && thermalAt(t) >= 1 - THERMAL.lift - 1e-12,
      'thermal stays within its bounded window');
  }
  // ...so an off-centre kite changes pace with altitude. With no input the
  // kite holds its altitude, so let the pace converge before comparing.
  const high = new Flight(byTwist('thermal'));
  high.y = 10;
  for (let i = 0; i < 160; i++) high.step(dt, 0, 0, false);
  const highPace = high.speed;
  const low = new Flight(byTwist('thermal'));
  low.y = -10;
  for (let i = 0; i < 160; i++) low.step(dt, 0, 0, false);
  const lowPace = low.speed;
  const centre = new Flight(byTwist('thermal'));
  for (let i = 0; i < 160; i++) centre.step(dt, 0, 0, false);
  assert.ok(highPace > centre.speed && lowPace < centre.speed, 'thermal paces a kite differently by altitude');
  assert.ok(highPace > lowPace * 1.4, 'thermal lift is wide enough to be felt');
  assert.equal(centre.ride, 1, 'thermal reads as a no-op at dead centre');
  assert.ok(high.ride > 1 && low.ride < 1, 'thermal wires the altitude into the pace');
  const idle = new Flight(byTwist('thermal'));
  for (let i = 0; i < 120; i++) idle.step(dt, 0, 0, false);
  assert.equal(idle.liveRadius(idle.gates[0], idle.elapsed), idle.course.radius, 'thermal keeps the charted ring');
  assert.equal(idle.speed, idle.course.speed, 'thermal keeps cruise speed at dead centre');
  assert.equal(idle.ride, 1, 'thermal keeps the cruise pace at dead centre');
  assert.equal(idle.wind.x, 0);
  assert.equal(idle.wind.y, 0);
}

// Drain: the pace rides the boost meter — a full tank flies at cruise, an
// empty tank drags down to the floor, the kite is inert at full tank and
// the judged positions are untouched.
{
  assert.equal(drainAt(1), 1, 'drain flies at cruise on a full tank');
  assert.equal(drainAt(0), DRAIN.floor, 'drain drags down to the floor on an empty tank');
  assert.equal(drainAt(-.5), DRAIN.floor, 'drain never widens past the floor');
  assert.equal(drainAt(2), 1, 'drain never widens past cruise');
  for (let t = 0; t <= 1; t += .1) {
    assert.ok(Math.abs(drainAt(t) - 1) <= 1 - DRAIN.floor + 1e-12, 'drain stays within its window');
    assert.ok(drainAt(t) <= 1 + 1e-12 && drainAt(t) >= DRAIN.floor - 1e-12, 'drain stays within its bounds');
  }
  const low = new Flight(byTwist('drain'));
  low.charge = 0;
  for (let i = 0; i < 160; i++) low.step(dt, 0, 0, false);
  const lowPace = low.speed;
  const full = new Flight(byTwist('drain'));
  for (let i = 0; i < 160; i++) full.step(dt, 0, 0, false);
  assert.ok(lowPace < full.speed * .85, 'drain drags a nearly-empty tank down');
  assert.ok(lowPace < full.speed * DRAIN.floor * 1.4, 'drain drags the pace well toward the floor');
  assert.equal(full.speed, full.course.speed, 'drain keeps cruise pace on a full tank');
  assert.equal(full.ride, 1, 'drain reads as a no-op on a full tank');
  assert.ok(low.ride < 1, 'drain wires the tank into the pace');
  // Centre stays centre: the pull is the tank, not the altitude, so idle
  // flight holds the line exactly and keeps the charted ring.
  assert.equal(full.liveRadius(full.gates[0], full.elapsed), full.course.radius, 'drain keeps the charted ring');
  assert.equal(full.wind.x, 0);
  assert.equal(full.wind.y, 0);
}

// Heat: the pace climbs with the streak of perfect passes — a full streak
// flies hotter than cruise, a miss vents it back to cruise — and the
// judged ring and positions are untouched.
{
  assert.equal(heatAt(0), 1, 'heat flies at cruise on an empty chain');
  assert.ok(Math.abs(heatAt(HEAT.cap) - (1 + HEAT.gain * HEAT.cap)) < 1e-9, 'heat peaks at the cap');
  assert.equal(heatAt(HEAT.cap * 4), 1 + HEAT.gain * HEAT.cap, 'heat never exceeds its cap');
  assert.equal(heatAt(-5), 1, 'heat never dips below cruise');
  for (let t = 0; t <= HEAT.cap; t += .1) {
    assert.ok(heatAt(t) >= 1 && heatAt(t) <= 1 + HEAT.gain * HEAT.cap + 1e-9, 'heat stays within its window');
  }
  const r = new Flight(byTwist('heat'));
  r.chain = HEAT.cap;
  r.step(dt, 0, 0, false);
  assert.equal(r.ride, 1 + HEAT.gain * HEAT.cap, 'heat wires the chain into the pace');
  assert.ok(r.speed > r.course.speed, 'heat makes a hot kite fly hotter than cruise');
  // A perfect pass builds the chain; a clear pass holds it; a miss vents it.
  const p = new Flight(byTwist('heat'));
  p.x = p.gates[0].x; p.y = p.gates[0].y;
  let result = p.step(dt, 0, 0, false);
  while (!result) result = p.step(dt, 0, 0, false);
  assert.equal(result, 'perfect', 'a kite held dead on the gate passes it perfectly');
  assert.equal(p.chain, 1, 'a perfect pass builds the heat');
  assert.equal(p.perfect, 1);
  // A clear pass holds the streak rather than growing it.
  p.x = p.gates[1].bx + 3; p.y = p.gates[1].by;
  result = p.step(dt, 0, 0, false);
  while (!result) result = p.step(dt, 0, 0, false);
  assert.equal(result, 'clear', 'a pass outside the perfect window is a clear pass');
  assert.equal(p.chain, 1, 'a clear pass holds the heat');
  // A miss vents the heat.
  p.x = p.gates[2].bx + 20; p.y = p.gates[2].by + 20;
  result = p.step(dt, 0, 0, false);
  while (!result) result = p.step(dt, 0, 0, false);
  assert.equal(result, 'miss', 'a kite held clear of the ring misses it');
  assert.equal(p.chain, 0, 'a miss vents the heat');
  // The chased kite stays centre: judged positions and the charted ring are
  // untouched, and the idle heat kite keeps the charted ring.
  const idle = new Flight(byTwist('heat'));
  for (let i = 0; i < 120; i++) idle.step(dt, 0, 0, false);
  assert.equal(idle.liveRadius(idle.gates[0], idle.elapsed), idle.course.radius, 'heat keeps the charted ring');
  assert.equal(idle.wind.x, 0);
  assert.equal(idle.wind.y, 0);
}

// Crescendo: the pace climbs with the course — cruise at the launch, hot at
// the finish — the judged ring and positions are untouched, and a gold run
// is a build-up, not a sprint.
{
  const course = COURSES[byTwist('crescendo')];
  const total = course.points.length * course.spacing;
  assert.equal(crescendoAt(0, course), 1, 'crescendo flies at cruise at the launch');
  assert.ok(Math.abs(crescendoAt(total, course) - (1 + CRESCENDO.gain)) < 1e-9, 'crescendo peaks at the finish');
  assert.equal(crescendoAt(total * 2, course), 1 + CRESCENDO.gain, 'crescendo never exceeds its rise');
  assert.equal(crescendoAt(-5, course), 1, 'crescendo never dips below cruise');
  for (let d = 0; d <= total; d += total / 40) {
    assert.ok(crescendoAt(d, course) >= 1 && crescendoAt(d, course) <= 1 + CRESCENDO.gain + 1e-9, 'crescendo stays within its window');
  }
  let last = 1;
  for (let d = 0; d <= total; d += total / 60) {
    const v = crescendoAt(d, course);
    assert.ok(v >= last - 1e-12, 'crescendo never falls as the course runs');
    last = v;
  }
  // Wired in: the ride runs hot as the kite flows, and the pace it flies is
  // the course's own progress, not anything else in the field.
  const r = new Flight(byTwist('crescendo'));
  r.d = total * .5;
  r.step(dt, 0, 0, false);
  assert.ok(Math.abs(r.ride - (1 + CRESCENDO.gain * .5)) < 1e-6, 'crescendo wires the progress into the pace');
  assert.ok(r.speed > r.course.speed, 'crescendo makes a flown kite fly faster than cruise');
  // Idle flight holds the line: no wind, no sway, no ring change — the pace
  // is the only sense that moves.
  const idle = new Flight(byTwist('crescendo'));
  for (let i = 0; i < 120; i++) idle.step(dt, 0, 0, false);
  assert.equal(idle.liveRadius(idle.gates[0], idle.elapsed), idle.course.radius, 'crescendo keeps the charted ring');
  assert.equal(idle.wind.x, 0);
  assert.equal(idle.wind.y, 0);
}

// Swell: the lane rides a traveling wave — every gate lifts and sinks as the
// crest rolls downrange, so the ring the pilot flies is never where the chart
// left it. The pace, the judged ring and the kite's own physics are untouched.
{
  // The wave lifts a gate off its charted line — bounded by the swell amplitude.
  const r = new Flight(byTwist('swell'));
  const gate = r.gates[0];
  let lo = Infinity, hi = -Infinity, moved = 0;
  for (let t = 0; t < 8; t += .1) {
    const { x, y } = swellAt(gate, t);
    assert.equal(x, gate.bx, 'swell keeps the charted x');
    lo = Math.min(lo, y); hi = Math.max(hi, y);
    if (Math.abs(y - gate.by) > .5) moved++;
  }
  assert.ok(moved >= 20, 'swell lifts a gate off its charted line');
  assert.ok(Math.abs(hi - gate.by) <= SWELL.amp + 1e-9 && Math.abs(lo - gate.by) <= SWELL.amp + 1e-9,
    'swell stays within its amplitude');
  // The swell rides the course's own distance downrange — the gates tremble
  // as the crest rolls past, not once per gate on its own rhythm.
  let maxSpread = 0;
  for (let t = 0; t < 8; t += .1) {
    const ys = r.gates.map(g => swellAt(g, t).y);
    const spread = Math.max(...ys) - Math.min(...ys);
    maxSpread = Math.max(maxSpread, spread);
  }
  assert.ok(maxSpread > 1, 'swell rocks the whole lane as one coherent wave');
  // The idle kite holds its own physics: no wind, no ride change, no ring
  // change — the geometry is the only thing that moves.
  const idle = new Flight(byTwist('swell'));
  for (let i = 0; i < 120; i++) idle.step(dt, 0, 0, false);
  assert.equal(idle.liveRadius(idle.gates[0], idle.elapsed), idle.course.radius, 'swell keeps the charted ring');
  assert.equal(idle.wind.x, 0);
  assert.equal(idle.wind.y, 0);
  assert.equal(idle.speed, idle.course.speed, 'swell keeps the cruise pace');
  // The geometry the pilot flies is the moving lane: a later gate has left
  // its charted position, and a flown gate stays where it was judged.
  assert.ok(Math.abs(idle.gates[1].y - idle.gates[1].by) > .5, 'swell moves the judged gates ahead of the kite');
  assert.equal(idle.gates[0].x, idle.gates[0].bx, 'swell keeps the charted x');
  // A flown gate is frozen where it was judged.
  while (!idle.next) idle.step(dt, 0, 0, false);
  const judged = { x: idle.gates[0].x, y: idle.gates[0].y };
  for (let i = 0; i < 60; i++) idle.step(dt, 0, 0, false);
  assert.deepEqual({ x: idle.gates[0].x, y: idle.gates[0].y }, judged, 'a flown gate stays where it was judged');
  // gateAt agrees with the pure function — the pilot can anticipate the wave.
  assert.deepEqual(idle.gateAt(idle.next, 3.7), swellAt(idle.gates[idle.next], 3.7));
}

// Gyre: the flight field rotates — a stick input the pilot intends is applied
// rotated by the field's own angle, so the direction the kite flies is never
// quite the direction the pilot points. The geometry, the pace, the judged
// ring and the wind are all untouched: only the axes rotate.
{
  // The field rotates monotonically with elapsed time.
  let prev = -1e-9;
  for (let t = 0; t < 6; t += .1) {
    const ang = gyreAngle(t);
    assert.ok(ang >= prev, 'the field rotates monotonically');
    assert.equal(ang, t * GYRE.rate, 'gyre rotates at the fixed field rate');
    prev = ang;
  }
  // The rotation is what the pilot is aiming against: a unit stick at zero
  // rotation points along +x, at ninety degrees it points along +y.
  const r = new Flight(byTwist('gyre'));
  const gate = r.gates[0];
  assert.equal(gyreAngle(0), 0, 'the field starts unrotated');
  // An idle kite: the rotation of a zero stick is a zero stick, so the idle
  // flight reads exactly like a classic flight — same pace, no wind, and the
  // gates never move.
  for (let i = 0; i < 120; i++) r.step(dt, 0, 0, false);
  assert.equal(r.wind.x, 0);
  assert.equal(r.wind.y, 0);
  assert.equal(r.speed, r.course.speed, 'gyre keeps the cruise pace');
  assert.equal(r.liveRadius(gate, r.elapsed), r.course.radius, 'gyre keeps the charted ring');
  assert.equal(r.gates[1].x, r.gates[1].bx, 'gyre leaves the gates where the chart left them');
  assert.equal(r.gates[1].y, r.gates[1].by, 'gyre leaves the gates where the chart left them');
  // A stick pushed into the rotating frame points the kite off line — the
  // field carries the motion away from the pilot's intent. A unit stick at
  // zero rotation points the kite along +x; by the time the field has turned,
  // the same stick flies along the rotated direction.
  const rail = new Flight(byTwist('gyre'));
  for (let i = 0; i < 240; i++) rail.step(dt, 1, 0, false);
  const ang = gyreAngle(rail.elapsed);
  assert.ok(ang > .5 && ang < 1.0, 'the field has rotated a good way through a short flight');
  assert.ok(rail.vy > 0 && rail.vy / rail.vx > .2, 'gyre carries the kite off line by the field angle');
}

// Stall: the wing loses lift on a steady beat — the pace drops to a floor
// for a hold, airs back out over a short recovery, then flies clean until
// the next rhythm. The geometry, the judged ring and the wind are all
// untouched: only the pace, driven by the clock, moves.
{
  // The first beat is clean — no stall during the launch window.
  assert.equal(stallAt(0), 1, 'the wing starts clean');
  for (let t = 0; t < STALL.delay; t += .1) assert.equal(stallAt(t), 1, 'the wing flies clean through the launch window');
  // The floor is reached during the first hold and the recovery ramps back
  // to cruise by the end of a full period.
  assert.equal(stallAt(STALL.delay + .5), STALL.floor, 'the pace drops to the floor during the first hold');
  assert.equal(stallAt(STALL.delay + STALL.hold + STALL.recover), 1, 'the pace recovers to cruise after the hold');
  // The rhythm repeats at the period, and never exceeds cruise or dips below the floor.
  for (let t = STALL.delay; t < STALL.delay + 3 * STALL.period; t += .1) {
    const v = stallAt(t);
    assert.ok(v >= STALL.floor - 1e-12 && v <= 1 + 1e-12, 'stall stays within its floor and cruise bounds');
  }
  // ...so the idle kite spends its first seconds at cruise speed, then stalls.
  const r = new Flight(byTwist('stall'));
  for (let i = 0; i < 60; i++) r.step(dt, 0, 0, false);
  assert.equal(r.ride, 1, 'stall keeps the cruise pace through the launch window');
  // The idle kite flies clean (the stick and the wind are both zero), keeps
  // the charted ring and the geometry — only its pace moves.
  assert.equal(r.wind.x, 0);
  assert.equal(r.wind.y, 0);
  assert.equal(r.liveRadius(r.gates[0], r.elapsed), r.course.radius, 'stall keeps the charted ring');
  // Stalling slows the kite well below cruise in the hold window — the
  // pace it flies is the course's own cruise speed multiplied by the ride.
  const slow = new Flight(byTwist('stall'));
  for (let i = 0; i < 280; i++) slow.step(dt, 0, 0, false);
  assert.ok(slow.speed < slow.course.speed * .55, 'stall slows an idle kite');
  // The ride holds exactly on the floor through the hold, then ramps
  // monotonically back to cruise through the recovery.
  for (let t = STALL.delay; t < STALL.delay + STALL.hold; t += .05) {
    assert.equal(stallAt(t), STALL.floor, 'the pace stays on the floor through the hold');
  }
  let prev = -Infinity;
  for (let t = STALL.delay + STALL.hold; t < STALL.delay + STALL.hold + STALL.recover; t += .05) {
    const v = stallAt(t);
    assert.ok(v >= prev - 1e-12 && v <= 1 + 1e-12, 'the recovery ramps up monotonically to cruise');
    prev = v;
  }
  // The ride the pilot flies is the stall multiplier — the whole timing
  // question of a gold run is riding the rhythm, not the line.
  const ridden = new Flight(byTwist('stall'));
  ridden.elapsed = STALL.delay + .5;
  ridden.step(dt, 0, 0, false);
  assert.ok(Math.abs(ridden.ride - STALL.floor) < 1e-6, 'stall wires the clock into the ride');
}

// Snag: the line snags on a miss — the kite is shoved sideways away from
// the gate it just ripped through, so the penalty is felt in the line as
// well as on the clock. The geometry, the judged ring and the pace are
// all untouched: the miss itself is the moving part.
{
  // The shove is bounded, and the vertical one never outweighs the lateral.
  assert.ok(SNAG.kickX > 0 && SNAG.kickY > 0, 'snag shoves in both axes');
  assert.ok(SNAG.kickY <= SNAG.kickX, 'the vertical shove is bounded below the lateral one');
  assert.ok(SNAG.kickX <= 30 && SNAG.kickY <= 24, 'the shove stays bounded');
  assert.ok(SNAG.decay >= 1 && SNAG.decay <= 12, 'the shove decays at a bounded rate');
  // The idle flight starts with the line slack.
  const idle = new Flight(byTwist('snag'));
  assert.equal(idle.shoveX, 0, 'snag starts with the line slack');
  assert.equal(idle.shoveY, 0, 'snag starts with the line slack');
  // A miss shoves the kite away from the missed gate — toward the side it
  // was on when it missed.
  const r = new Flight(byTwist('snag'));
  r.x = 14; r.y = 0;
  let result;
  while (!(result = r.step(dt, 0, 0, false))) {}
  assert.equal(result, 'miss', 'a kite held off-centre misses the gate');
  assert.equal(r.chain, 0, 'a miss vents the streak');
  assert.ok(Math.abs(r.shoveX) > 1, 'a miss shoves the kite sideways');
  assert.ok(Math.sign(r.shoveX) === Math.sign(r.x - r.gates[0].x), 'the shove points away from the missed gate');
  // ...and the shove decays back to slack.
  const before = Math.abs(r.shoveX);
  for (let i = 0; i < 60; i++) r.step(dt, 0, 0, false);
  assert.ok(Math.abs(r.shoveX) < before * .5, 'the shove decays back to slack');
  // The shove carries the kite across the lane — the penalty is felt in
  // the line, not just on the clock.
  const shoved = new Flight(byTwist('snag'));
  shoved.x = 14;
  let res;
  while (!(res = shoved.step(dt, 0, 0, false))) {}
  assert.equal(res, 'miss');
  const xBefore = shoved.x;
  for (let i = 0; i < 30; i++) shoved.step(dt, 0, 0, false);
  assert.ok(Math.abs(shoved.x - xBefore) > 0.5, 'the shove carries the kite across the lane');
  // Centre stays centre: the ring, the pace, the ride and the wind are
  // all untouched, so the closed-form elapsed/projected-time checks still
  // hold for a snag course. Only the miss list is no longer closed-form —
  // a shove moves the kite into further misses — so it is excluded above.
  for (let i = 0; i < 240; i++) idle.step(dt, 0, 0, false);
  assert.equal(idle.liveRadius(idle.gates[0], idle.elapsed), idle.course.radius, 'snag keeps the charted ring');
  assert.equal(idle.speed, idle.course.speed, 'snag keeps the cruise pace');
  assert.equal(idle.ride, 1, 'snag keeps the cruise ride');
  assert.equal(idle.wind.x, 0);
  assert.equal(idle.wind.y, 0);
}

// Knot: a missed gate knots the line — the pace drops to a floor for a
// hold, then the knot slips free back to cruise. The geometry, the judged
// ring and the wind are all untouched: only the pace, driven by the miss,
// moves.
{
  // The constants stay bounded: a dead-weight floor, a short hold and a
  // short release.
  assert.ok(KNOT.floor > 0 && KNOT.floor < 1, 'knot floor sits between cruise and a crawl');
  assert.ok(KNOT.hold > 0 && KNOT.hold <= 2, 'the knot hold is bounded');
  assert.ok(KNOT.recover > 0 && KNOT.recover <= 1.5, 'the knot release is bounded');
  // The ride is cruise when the line is clean, the floor through the hold,
  // and ramps back to cruise through the release.
  assert.equal(knotAt(0), 1, 'a clean line flies at cruise');
  const fresh = KNOT.hold + KNOT.recover;
  assert.equal(knotAt(fresh), KNOT.floor, 'a fresh knot is at the floor');
  assert.equal(knotAt(KNOT.recover), KNOT.floor, 'the knot is still on the floor at the end of the hold');
  let prev = Infinity;
  for (let t = 0; t <= KNOT.recover; t += .05) {
    const v = knotAt(t);
    assert.ok(v <= prev + 1e-12 && v >= KNOT.floor - 1e-12 && v <= 1 + 1e-12, 'the release stays bounded and worsens monotonically as the hold approaches');
    prev = v;
  }
  assert.ok(Math.abs(knotAt(KNOT.recover * .5) - (KNOT.floor + (1 - KNOT.floor) * .5)) < 1e-9, 'the release is half-way through at half the recovery');
  assert.ok(Math.abs(knotAt(KNOT.recover - .01) - (KNOT.floor + (1 - KNOT.floor) * .01 / KNOT.recover)) < 1e-9, 'the release is near the floor at the end of the hold');
  // A perfect flight never knots: the line is clean and the kite flies at
  // cruise, the geometry untouched, so the closed-form perfect run holds.
  const idle = new Flight(byTwist('knot'));
  for (let i = 0; i < 120; i++) idle.step(dt, 0, 0, false);
  assert.equal(idle.knot, 0, 'a clean line never knots');
  assert.equal(idle.ride, 1, 'a clean line keeps the cruise pace');
  assert.equal(idle.wind.x, 0);
  assert.equal(idle.wind.y, 0);
  assert.equal(idle.liveRadius(idle.gates[0], idle.elapsed), idle.course.radius, 'knot keeps the charted ring');
  // A miss knots the line: the kite drags at the floor for a beat, then
  // the knot slips free.
  const r = new Flight(byTwist('knot'));
  r.x = 14;
  let result;
  while (!(result = r.step(dt, 0, 0, false))) {}
  assert.equal(result, 'miss', 'a kite held off-centre misses the gate');
  assert.equal(r.chain, 0, 'a miss vents the streak');
  assert.ok(r.knot > KNOT.hold, 'a miss knots the line for a hold');
  r.step(dt, 0, 0, false);
  assert.ok(r.ride <= KNOT.floor + 1e-12, 'a fresh knot holds the floor');
  const before = r.knot;
  for (let i = 0; i < 30; i++) r.step(dt, 0, 0, false);
  assert.ok(r.knot < before, 'the knot burns down over the flight');
  assert.ok(r.ride <= 1, 'the knot never exceeds cruise');
}

// Spark: a perfect pass ignites a flare — the kite flares hot for a
// beat, then the flare burns back to cruise. The ring, the gates and the
// wind are untouched: only the pace, driven by the passes the pilot
// made, changes. A clear pass leaves the flare burning down; a miss
// vents it outright.
{
  const spark = byTwist('spark');
  // The constants stay bounded: a flare that lifts the pace without
  // ever leaving readable range, and a burn rate the kite can outfly.
  assert.ok(SPARK.gain > 0 && SPARK.gain <= .5, 'a flare lifts the pace inside a readable window');
  assert.ok(SPARK.reset > 0 && SPARK.reset <= 2, 'the flare burns back to cruise over a short window');
  // The ride is cruise with no flare, and the full flare at a fresh one.
  assert.equal(sparkAt(0), 1, 'a clean line flies at cruise');
  assert.ok(Math.abs(sparkAt(1) - (1 + SPARK.gain)) < 1e-9, 'a fresh flare lifts the pace by the flare gain');
  for (let t = 0; t <= 1; t += .1) {
    const v = sparkAt(t);
    assert.ok(v >= 1 && v <= 1 + SPARK.gain + 1e-9, 'the flare stays bounded between cruise and full');
  }
  // The pilot-made flare: a perfect pass re-ignites it to a full flare,
  // a clear pass leaves the flare burning down, and a miss vents it.
  const idle = new Flight(spark);
  for (let i = 0; i < 60; i++) idle.step(dt, 0, 0, false);
  assert.equal(idle.wind.x, 0);
  assert.equal(idle.wind.y, 0);
  assert.equal(idle.liveRadius(idle.gates[0], idle.elapsed), idle.course.radius, 'spark keeps the charted ring');
  // A kite held dead on the start gate passes it perfectly — the flare
  // ignites at the launch itself and burns back to cruise over the window.
  const r = new Flight(spark);
  let firstResult;
  while (!(firstResult = r.step(dt, 0, 0, false))) {}
  assert.equal(firstResult, 'perfect', 'a kite held dead on the start gate passes it perfectly');
  assert.equal(r.perfect, 1, 'the perfect pass counts');
  assert.equal(r.spark, 1, 'a perfect pass re-ignites the flare to a full one');
  // The flare reads hot on the very next step — the pace is not clean
  // for the kite that just ignited it.
  r.step(dt, 0, 0, false);
  assert.ok(r.ride > 1, 'a fresh flare reads as a hot pace');
  // The flare burns back to cruise over its window — the pace never
  // outlasts the flare it ignited.
  const armed = r.spark;
  for (let i = 0; i < Math.ceil((SPARK.reset + .2) * 120); i++) r.step(dt, 0, 0, false);
  assert.equal(r.spark, 0, 'the flare burns back to cruise');
  assert.equal(r.ride, 1, 'the flare never exceeds cruise once it is gone');
  assert.ok(r.spark < armed, 'the flare burns down');
  // A miss vents the flare outright — the flame goes out, the kite falls
  // back to the cruise pace, and the streak starts over.
  const p = new Flight(spark);
  p.x = p.gates[0].bx; p.y = p.gates[0].by;
  let pResult;
  while (!(pResult = p.step(dt, 0, 0, false))) {}
  assert.equal(pResult, 'perfect', 'a kite held dead on the start gate passes it perfectly');
  // Run until the flare burns down, then pass the next gate cleanly.
  for (let i = 0; i < Math.ceil(SPARK.reset * 60) + 10; i++) p.step(dt, 0, 0, false);
  p.x = p.gates[1].bx + 12; p.y = p.gates[1].by + 12;
  let pMiss;
  while (!(pMiss = p.step(dt, 0, 0, false))) {}
  assert.equal(pMiss, 'miss', 'a kite held clear of the ring misses the gate');
  assert.equal(p.spark, 0, 'a miss vents the flare');
  assert.equal(p.ride, 1, 'a vented flare returns the kite to cruise');
}

// Dive: the pace the kite flies rides its own descent — diving accelerates
// the kite, climbing drags it, level is cruise. The ring, the gates, the
// wind and the starting pace are untouched: only the pace, driven by the
// kite's own motion, changes.
{
  const dive = byTwist('dive');
  // The constants stay bounded: a dive that lifts the pace without
  // ever leaving readable range, and a climb that drags the kite inside
  // its own envelope.
  assert.ok(DIVE.gain > 0 && DIVE.gain <= .5, 'a dive lifts the pace inside a readable window');
  assert.ok(DIVE.span > 0 && DIVE.span <= 30, 'the dive rides a bounded span of vertical speed');
  // The ride reads the kite's own motion: level is cruise, a full dive
  // is the hot ceiling and a full climb is the low floor.
  assert.equal(diveAt(0), 1, 'a level kite flies at cruise');
  assert.ok(Math.abs(diveAt(-DIVE.span) - (1 + DIVE.gain)) < 1e-9, 'a full dive lifts the pace by the dive gain');
  assert.ok(Math.abs(diveAt(DIVE.span) - (1 - DIVE.gain)) < 1e-9, 'a full climb drags the pace by the dive gain');
  for (let vy = -30; vy <= 30; vy += 5) {
    const v = diveAt(vy);
    assert.ok(v >= 1 - DIVE.gain - 1e-9 && v <= 1 + DIVE.gain + 1e-9, 'the dive stays bounded inside its own window');
  }
  // The idle flight: a level kite in still air reads exactly like a
  // classic one — the ring, the pace and the wind are all untouched.
  const idle = new Flight(dive);
  for (let i = 0; i < 60; i++) idle.step(dt, 0, 0, false);
  assert.equal(idle.wind.x, 0);
  assert.equal(idle.wind.y, 0);
  assert.equal(idle.ride, 1, 'a level idle flight flies at cruise');
  assert.equal(idle.liveRadius(idle.gates[0], idle.elapsed), idle.course.radius, 'dive keeps the charted ring');
  // A kite pushed down drops into the dive — the pace climbs past cruise
  // as the kite descends.
  const r = new Flight(dive);
  for (let i = 0; i < 90; i++) r.step(dt, 0, -1, false);
  assert.ok(r.vy < 0, 'a kite pushed down descends');
  assert.ok(r.ride > 1, 'a descending kite flies hotter than cruise');
  assert.ok(r.ride <= 1 + DIVE.gain + 1e-9, 'a full-dive pace stays inside its window');
  // A kite pushed up climbs — the pace drags under cruise.
  const up = new Flight(dive);
  for (let i = 0; i < 90; i++) up.step(dt, 0, 1, false);
  assert.ok(up.vy > 0, 'a kite pushed up climbs');
  assert.ok(up.ride < 1, 'a climbing kite flies under cruise');
}

// Weight: the kite digs into the wind while boosting — the boost that buys
// the pace costs the stick — so the gold run is a budget of when to burn
// the boost, never a button held the whole way. The kite is crisp when
// unboosted and heavy while burning: the window is bounded so the heavy
// kite never becomes unflyable.
{
  const weight = byTwist('weight');
  assert.ok(WEIGHT.heavy > 0 && WEIGHT.heavy <= 10, 'weight is a bounded response rate, never a crisp step');
  const idle = new Flight(weight);
  for (let i = 0; i < 60; i++) idle.step(dt, 0, 0, false);
  assert.equal(idle.wind.x, 0);
  assert.equal(idle.wind.y, 0);
  assert.equal(idle.ride, 1, 'a level idle flight flies at cruise');
  assert.equal(idle.liveRadius(idle.gates[0], idle.elapsed), idle.course.radius, 'weight keeps the charted ring');
  // The idle kite is the classic kite: same response, same ring, same pace.
  // A boosted kite responds slower than the same kite unboosted — the
  // sluggishness is the mechanic, not the pace.
  const r = new Flight(weight);
  const classic = new Flight(0);
  for (let i = 0; i < 30; i++) r.step(dt, 1, 0, true);
  for (let i = 0; i < 30; i++) classic.step(dt, 1, 0, true);
  assert.ok(r.boosting, 'the kite is boosting');
  assert.ok(r.vx > 0, 'a boosted kite still moves toward the stick');
  assert.ok(r.vx < classic.vx, 'a boosted kite responds slower than the classic kite');
  // The unboosted kite is crisp: it converges on the same target as the
  // classic kite in a single beat.
  const unboosted = new Flight(weight);
  const classicIdle = new Flight(0);
  for (let i = 0; i < 30; i++) unboosted.step(dt, 1, 0, false);
  for (let i = 0; i < 30; i++) classicIdle.step(dt, 1, 0, false);
  assert.ok(Math.abs(unboosted.vx - classicIdle.vx) < 1e-9, 'an unboosted weight kite is the crisp classic kite');
  // The heavy response is bounded — the stick still sets the target, only the
  // rate to reach it slows. A boosted kite converges on the same ceiling.
  for (let i = 0; i < 240; i++) r.step(dt, 1, 0, true);
  assert.ok(r.vx > classic.vx - 1e-6, 'the heavy response converges on the same target');
}

// Latch: the line catches on every gate — a sharp ratchet of pace locked
// into place at each crossing, then slipping loose as the next gate comes
// up. The catch is gate-triggered (never a clock beat, never a miss, never
// a perfect), so the rhythm the course sets is the rhythm the flight keeps.
{
  const latch = byTwist('latch');
  // The constants stay bounded: the catch holds the pace at a floor and
  // ramps back to cruise, never a crawl and never an inversion.
  assert.ok(LATCH.floor > 0 && LATCH.floor < 1, 'a catch drops the pace but never past a crawl');
  assert.ok(LATCH.hold > 0 && LATCH.recover > 0, 'the catch has a hold and a recovery');
  // The ride reads the catch: free between gates, floor while locked, then
  // a smooth ramp back to cruise.
  assert.equal(latchAt(0), 1, 'a free line flies at cruise');
  assert.equal(latchAt(LATCH.hold + LATCH.recover), LATCH.floor, 'a fresh catch is locked at the floor');
  assert.ok(latchAt(LATCH.recover / 2) > LATCH.floor && latchAt(LATCH.recover / 2) < 1, 'the catch ramps back to cruise');
  for (let remaining = 0; remaining <= LATCH.hold + LATCH.recover + .1; remaining += .1) {
    const v = latchAt(remaining);
    assert.ok(v >= LATCH.floor - 1e-9 && v <= 1 + 1e-9, 'the catch stays bounded inside its own window');
  }
  const idle = new Flight(latch);
  for (let i = 0; i < 60; i++) idle.step(dt, 0, 0, false);
  assert.equal(idle.wind.x, 0, 'the catch keeps the idle kite in still air');
  assert.equal(idle.wind.y, 0);
  assert.equal(idle.ride, 1, 'a free idle flight flies at cruise');
  assert.equal(idle.liveRadius(idle.gates[0], idle.elapsed), idle.course.radius, 'latch keeps the charted ring');
  // The catch fires at every gate crossed — perfect, clear or miss
  // alike — and never on a clock. Wait for the first gate crossing and
  // check the line is locked in.
  const r = new Flight(latch);
  let crossed = false;
  for (let i = 0; i < 600 && !r.finished; i++) {
    const prev = r.next;
    r.step(dt, 0, 0, false);
    if (r.next > prev) { crossed = true; break; }
  }
  assert.ok(crossed, 'the kite crossed a gate');
  assert.ok(r.next >= 1, 'the catch fires on a crossing');
  assert.ok(r.latch > 0, 'the catch is locked on a crossing');
  // The locked line runs slower than cruise — the catch is felt in the
  // pace, not just in the instrument. Boost is off, so the catch is the
  // only thing slowing the kite.
  const speedAtCross = r.speed;
  for (let i = 0; i < 60; i++) r.step(dt, 0, 0, false);
  assert.ok(r.speed < speedAtCross, 'the catch pulls the kite off the cruise line');
  assert.ok(r.speed < r.course.speed, 'the locked line runs slower than cruise');
  // The catch then slips free: the ride ramps back to cruise as the clock
  // burns through the hold and the recovery.
  for (let i = 0; i < 200; i++) r.step(dt, 0, 0, false);
  assert.equal(r.latch, 0, 'the catch slips free after the hold');
}

// Beat: the wind gusts hard on a steady clock — a square-edged lateral
// shove that alternates sides each period, never a steady lean and never a
// vertical push — so a gold run is a rocking stride against the beat, not a
// straight line. Distinct from Gale (smooth downrange gusts) and Static
// (short-period both-axis buzz): the push is hard and lateral, inert
// between gusts.
{
  const beat = byTwist('beat');
  // The constants stay bounded: the gust is a real push, never a shove past
  // the stick's own envelope, and each beat holds, releases and settles.
  assert.ok(BEAT.amp > 0 && BEAT.amp < 20, 'the gust is a bounded push, never an unflyable shove');
  assert.ok(BEAT.period > BEAT.hold + BEAT.release, 'each beat holds, releases and settles');
  assert.ok(BEAT.hold > 0 && BEAT.release > 0, 'the gust has a hold and a release');
  // The gust is lateral only — it never pushes the kite vertically.
  for (let t = 0; t < 20; t += .05) {
    const v = beatAt(t, 0);
    assert.ok(Math.abs(v.x) <= BEAT.amp + 1e-9, 'the gust stays bounded inside its own window');
    assert.equal(v.y, 0, 'the gust never pushes vertically');
  }
  // The first gust pushes one way; the next beat swings the other way;
  // between gusts, the wind dies to nothing. The direction alternates each
  // period, so the shove is a rhythm rather than a steady lean.
  assert.ok(beatAt(0.4, 0).x > 0, 'the first gust pushes hard');
  assert.ok(beatAt(BEAT.period + 0.4, 0).x < 0, 'the next beat swings the other way');
  assert.ok(Math.abs(beatAt(BEAT.hold + BEAT.release + .05, 0).x) < 1e-9, 'the gust settles between beats');
  assert.equal(Math.sign(beatAt(0, 0).x), 1, 'the first gust opens hard');
  // The idle flight keeps the charted ring and the cruise pace: the
  // rhythm reads on the line, not on the window or the pace.
  const idle = new Flight(beat);
  for (let i = 0; i < 60; i++) idle.step(dt, 0, 0, false);
  assert.equal(idle.ride, 1, 'a free idle flight flies at cruise');
  assert.equal(idle.liveRadius(idle.gates[0], idle.elapsed), idle.course.radius, 'beat keeps the charted ring');
  assert.equal(idle.speed, idle.course.speed, 'beat keeps the cruise speed');
  // The shove itself never pushes vertically — the wind is the lateral axis.
  // And the stick holds a full gust: a kite pushed hard still carries the
  // same cruise speed, so the wind is a force on the line, not a pace.
  const r = new Flight(beat);
  let shoved = false;
  for (let i = 0; i < 300; i++) {
    r.step(dt, 0, 0, false);
    if (Math.abs(r.wind.x) > 1) shoved = true;
  }
  assert.ok(shoved, 'the gust shoves the idle kite');
  assert.ok(Math.abs(r.x) > 1, 'the shove is felt in the line');
  assert.equal(r.wind.y, 0, 'the gust never pushes vertically');
  // The gust is hard and bounded at every instant — it never shoves past
  // its own amp, so the kite never flies away from the lane.
  const r2 = new Flight(beat);
  for (let i = 0; i < 1200 && !r2.finished; i++) {
    r2.step(dt, 0, 0, false);
    assert.ok(Math.abs(r2.wind.x) <= BEAT.amp + 1e-9);
  }
}

// Spring: the line is elastic — the kite is pulled toward the stick's aim
// and rings through it, overshooting and settling, so a flick is a ring,
// never a step. Distinct from Glide (a lazy, overdamped roll that never
// overshoots), Echo (the input arrives late) and Tether (a pull toward
// dead centre, never toward the aim): the pull is toward the aim itself
// and the kite is underdamped, so every stick input overshoots the target
// the stick chases.
{
  const spring = byTwist('spring');
  // The constants stay bounded: the pull is inside the envelope the classic
  // kite uses, and the kite is underdamped — a real ring, never a frozen line.
  assert.ok(SPRING.reach > 0 && SPRING.reach <= 24, 'the pull is bounded by the aim envelope');
  assert.ok(SPRING.yReach > 0 && SPRING.yReach <= 14, 'the vertical pull is bounded by the envelope');
  assert.ok(SPRING.stiff > 0 && SPRING.damp > 0, 'the harness is stiff and damped');
  const zeta = SPRING.damp / (2 * Math.sqrt(SPRING.stiff));
  assert.ok(zeta > 0 && zeta < 1, 'the kite is underdamped — every input overshoots');
  // The idle flight: no stick, no wind, no pace twist — the line is
  // straight and the ring never starts.
  const idle = new Flight(spring);
  for (let i = 0; i < 60; i++) idle.step(dt, 0, 0, false);
  assert.equal(idle.x, 0, 'an idle flight holds the line');
  assert.equal(idle.y, 0, 'the idle kite holds its height');
  assert.equal(idle.wind.x, 0, 'the spring course keeps the idle kite in still air');
  assert.equal(idle.wind.y, 0);
  assert.equal(idle.ride, 1, 'a free idle flight flies at cruise');
  assert.equal(idle.liveRadius(idle.gates[0], idle.elapsed), idle.course.radius, 'spring keeps the charted ring');
  assert.equal(idle.speed, idle.course.speed, 'spring keeps the cruise speed');
  // The kite is pulled toward the aim and overshoots it: a full stick is a
  // reach, never a clipped step, so the kite is somewhere deep past the
  // charted line inside one beat — then it rings back.
  const r = new Flight(spring);
  for (let i = 0; i < 120; i++) r.step(dt, 1, 0, false);
  assert.ok(r.x > SPRING.reach - .5, 'the kite is pulled toward the aim past the charted line');
  assert.ok(Math.abs(r.vx) > 1, 'the pull drives the kite into a ring, never a step');
  // The ring overshoots its own target: after the stick is released the
  // kite swings back past the resting line and settles at the centre.
  const r2 = new Flight(spring);
  let peak = 0;
  for (let i = 0; i < 120; i++) {
    r2.step(dt, 1, 0, false);
    peak = Math.max(peak, r2.x);
  }
  for (let i = 0; i < 400; i++) r2.step(dt, 0, 0, false);
  assert.ok(peak > SPRING.reach, 'the kite overshoots the aim it chases');
  assert.ok(Math.abs(r2.x) < .5, 'the ring settles at the centre');
  // The vertical axis rings the same way — the whole harness is elastic.
  const r3 = new Flight(spring);
  for (let i = 0; i < 120; i++) r3.step(dt, 0, 1, false);
  assert.ok(r3.y > SPRING.yReach - .5, 'the vertical pull overshoots the aim too');
  assert.ok(Math.abs(r3.vy) > 1, 'the vertical harness rings as well');
  // The idle kite flies the cone straight: no stick, no wind — it never
  // leaves the centre, so the miss list is exactly the charted closed form
  // for the kite that never moves.
  const r4 = new Flight(spring);
  for (let i = 0; i < 6000 && !r4.finished; i++) r4.step(dt, 0, 0, false);
  assert.ok(r4.finished, 'the idle flight finishes');
  assert.deepEqual(r4.missed, r4.course.points.flatMap(([x, y], j) => Math.hypot(x, y) > r4.course.radius ? [j + 1] : []), 'the idle flight reads the charted miss list');
}

// Siphon: the line is a siphon — a missed gate rips boost charge out of the
// kite through the harness, so the tank is the economy: a gold run is a
// clean line, never a button held the whole way. Distinct from fumes (only
// perfect passes refill the tank — the miss never takes anything), from
// drain (the pace rides the tank — a miss still just costs the clock) and
// from snag (the miss shoves the kite — the line is never the moving part):
// here the miss itself is the moving part, and what it moves is the tank.
{
  const siphon = byTwist('siphon');
  // The constant stays bounded: the siphon is the tank itself, so a full
  // siphon never takes a third of the charge, and never negative.
  assert.ok(SIPHON.drain > 0 && SIPHON.drain <= .3, 'the siphon is a bounded theft');
  // The idle flight starts at full tank and untouched: no wind, no pace
  // change, no geometry — the line is clean and the gauge reads zero.
  const idle = new Flight(siphon);
  assert.equal(idle.siphoned, 0, 'a fresh flight owes nothing');
  assert.equal(idle.charge, 1, 'a fresh flight starts at full tank');
  for (let i = 0; i < 120; i++) idle.step(dt, 0, 0, false);
  assert.equal(idle.wind.x, 0, 'siphon keeps the idle kite in still air');
  assert.equal(idle.wind.y, 0);
  assert.equal(idle.liveRadius(idle.gates[0], idle.elapsed), idle.course.radius, 'siphon keeps the charted ring');
  assert.equal(idle.speed, idle.course.speed, 'siphon keeps the cruise speed');
  assert.equal(idle.ride, 1, 'a fresh flight flies at cruise');
  // The kite is the moving part of the miss: hold the kite off-centre,
  // let it miss the first gate — the siphon rips the charge out of it.
  const r = new Flight(siphon);
  r.x = r.gates[0].bx + 12;
  const chargeBefore = r.charge;
  let result;
  while (!(result = r.step(dt, 0, 0, false))) {}
  assert.equal(result, 'miss', 'a kite held off-centre misses the gate');
  assert.ok(r.siphoned > 0, 'the siphon stole charge on the miss');
  assert.equal(r.charge, Math.max(0, chargeBefore - SIPHON.drain), 'the siphon stole the exact bounded theft');
  assert.ok(r.charge < chargeBefore, 'the miss shrinks the tank');
  // The charge can never go negative — a storm of misses bottoms out at
  // an empty line, never a deficit.
  const empty = new Flight(siphon);
  empty.charge = .1;
  empty.x = empty.gates[0].bx + 12;
  let result2;
  while (!(result2 = empty.step(dt, 0, 0, false))) {}
  assert.equal(result2, 'miss');
  assert.equal(empty.charge, 0, 'the siphon cannot take more than is left');
  assert.ok(empty.siphoned <= .1, 'the siphon only takes what is left');
  // The thief reads on the gauge: a storm of misses reads as a total theft.
  const thief = new Flight(siphon);
  thief.charge = 1;
  thief.x = thief.gates[0].bx + 12;
  let result3;
  while (!(result3 = thief.step(dt, 0, 0, false))) {}
  assert.equal(result3, 'miss');
  for (let i = 0; i < 6000 && !thief.finished; i++) thief.step(dt, 0, 0, false);
  assert.ok(thief.siphoned > 0.5, 'a storm of misses steals deep');
  assert.ok(thief.siphoned <= (thief.missed.length * SIPHON.drain), 'the theft never exceeds the siphon rate');
  assert.equal(thief.charge, 0, 'the tank bottoms out at an empty line');
  // The perfect run never siphons: a full-line flight pays nothing.
  // fly() asserts the flight finishes without a miss.
  const perfect = fly(siphon, COURSES[siphon].points.length);
  assert.equal(perfect.siphoned, 0, 'the perfect flight never siphons');
  assert.equal(perfect.missed.length, 0);
  // And the closed-form checks hold for a siphon course: the kite is never
  // off line in an idle flight, so the charted miss list is the closed form.
  const r2 = new Flight(siphon);
  for (let i = 0; i < 6000 && !r2.finished; i++) r2.step(dt, 0, 0, false);
  assert.ok(r2.finished, 'the idle siphon flight finishes');
  assert.deepEqual(r2.missed, r2.course.points.flatMap(([x, y], j) => Math.hypot(x, y) > r2.course.radius ? [j + 1] : []), 'the idle flight reads the charted miss list');
}

// Bloom: the window opens with the streak — every perfect pass widens the
// ring for the next gate, a miss vents it back to the charted line. Distinct
// from fray (the window pinches steadily with progress — a monotonic
// narrowing, never a streak), from pulse (the ring breathes on the per-gate
// rhythm — a rhythm, never a chain) and from latch (the pace catches on
// every gate — a clock, never a chain): here the window itself is the
// resource, opening with the streak and venting on a miss.
{
  const bloom = byTwist('bloom');
  // The constant stays bounded: the opening ring must never overreach the
  // charted envelope and never widen before the streak earns it.
  assert.ok(BLOOM.gain > 0 && BLOOM.gain <= .1, 'the bloom is a bounded widening');
  assert.ok(BLOOM.cap >= 5 && BLOOM.cap <= 12, 'the bloom has a bounded streak cap');
  assert.equal(bloomRadius({ radius: 8 }, 0), 8, 'a fresh streak judges at the charted line');
  assert.equal(bloomRadius({ radius: 8 }, 1), 8 * 1.08, 'one perfect widens the ring by the gain');
  assert.equal(bloomRadius({ radius: 8 }, BLOOM.cap + 4), 8 * (1 + BLOOM.gain * BLOOM.cap), 'the bloom never outgrows the cap');
  assert.ok(bloomRadius({ radius: 8 }, -2) === 8, 'a negative streak is inert');
  // The kite is the moving part of the streak: hold the kite off-centre,
  // let it miss the first gate — the bloom vents outright, the window snaps
  // back to the charted line, and the gauge reads zero.
  const r = new Flight(bloom);
  r.x = r.gates[0].bx + 12;
  const bloomBefore = r.bloom;
  let result;
  while (!(result = r.step(dt, 0, 0, false))) {}
  assert.equal(result, 'miss', 'a kite held off-centre misses the gate');
  assert.equal(r.bloom, 0, 'the miss vents the bloom outright');
  assert.equal(bloomBefore, 0, 'a fresh flight owes nothing widened');
  assert.equal(r.liveRadius(r.gates[0], r.elapsed), r.course.radius, 'the miss snaps the ring back to the charted line');
  // The streak builds: a perfect pass widens the ring for the next gate.
  // fly() asserts the flight finishes without a miss.
  const streak = fly(bloom, COURSES[bloom].points.length);
  assert.equal(streak.missed.length, 0, 'the perfect flight never misses');
  assert.ok(streak.bloom > 0, 'a perfect flight builds the bloom');
  assert.ok(streak.bloom <= BLOOM.cap, 'the bloom never outgrows the cap');
  assert.equal(streak.perfect, streak.course.points.length, 'the perfect flight is all perfect');
  // The widest ring is the one the perfect run ends on — the streak is the
  // whole fight, so the cap is the bloom's own envelope.
  const widest = new Flight(bloom);
  widest.bloom = BLOOM.cap;
  assert.equal(widest.liveRadius(widest.gates[0], widest.elapsed), widest.course.radius * (1 + BLOOM.gain * BLOOM.cap), 'a streak at the cap judges at the widest ring');
  // The idle flight still finishes and the penalty lands: the misses are
  // every gate further off than the charted line, and the streak window only
  // ever grows past them — the bloom builds on perfects that only happen
  // after the misses.
  const r2 = new Flight(bloom);
  for (let i = 0; i < 6000 && !r2.finished; i++) r2.step(dt, 0, 0, false);
  assert.ok(r2.finished, 'the idle bloom flight finishes');
  assert.equal(r2.penalty, 3 * (r2.next - r2.hits), 'the idle flight reads its charted penalty');
  assert.ok(r2.hits > 0, 'a clean idle flight still lands gates near the line');
}

// Ledger: the clock is the streak — every perfect pass banks seconds on the
// time sheet, a miss keeps the usual three seconds, so a gold run is a chain
// of credits, not a sprint held at a fixed pace. Distinct from heat (the
// pace rides the streak), spark (the flare burns down), bloom (the window
// rides the streak) and siphon (the tank is the economy): here the clock is
// the very resource the streak builds, and a miss returns nothing.
{
  const ledger = byTwist('ledger');
  // The constant stays bounded: the credit is a small bank per perfect gate.
  assert.ok(LEDGER.gain > 0 && LEDGER.gain <= .5, 'the credit is a bounded bank');
  // A fresh flight banks nothing and reads the raw clock.
  const fresh = new Flight(ledger);
  assert.equal(fresh.rebated, 0, 'a fresh flight banks no seconds');
  assert.equal(fresh.time, fresh.elapsed, 'a fresh flight reads the raw clock');
  // The kite is the moving part of the bank: a kite held off line misses —
  // the miss keeps the usual three-second penalty, and no credit is banked.
  const r = new Flight(ledger);
  r.x = r.gates[0].bx + 12;
  const bankedBefore = r.rebated;
  let result;
  while (!(result = r.step(dt, 0, 0, false))) {}
  assert.equal(result, 'miss', 'a kite held off-centre misses the gate');
  assert.equal(r.rebated, bankedBefore, 'a miss banks nothing');
  assert.ok(r.penalty > 0, 'a miss keeps the three-second penalty');
  // The streak builds: a perfect flight banks one credit per gate, and the
  // clock reads elapsed + penalty − the bank.
  // fly() asserts the flight finishes without a miss.
  const streak = fly(ledger, COURSES[ledger].points.length);
  assert.equal(streak.perfect, streak.course.points.length, 'the perfect flight is all perfect');
  assert.ok(Math.abs(streak.rebated - LEDGER.gain * streak.course.points.length) < 1e-9, 'a perfect flight banks one credit per gate');
  assert.equal(streak.time, Math.max(0, streak.elapsed + streak.penalty - streak.rebated), 'the clock reads elapsed plus penalty minus the bank');
  assert.ok(streak.rebated > 0, 'a perfect flight banks seconds');
  // The bank can never pull the clock below zero.
  const negative = new Flight(ledger);
  negative.rebated = 1e6;
  assert.equal(negative.time, 0, 'the clock cannot run below zero');
  // The idle flight finishes, lands its misses and never banks anything:
  // the idle line is never a perfect, so the clock reads the raw time.
  const idle = new Flight(ledger);
  for (let i = 0; i < 6000 && !idle.finished; i++) idle.step(dt, 0, 0, false);
  assert.ok(idle.finished, 'the idle ledger flight finishes');
  assert.ok(Math.abs(idle.rebated - LEDGER.gain * idle.perfect) < 1e-9, 'the idle flight banks exactly what it perfects');
  assert.equal(idle.penalty, 3 * (idle.next - idle.hits), 'the idle flight reads its charted penalty');
  assert.equal(idle.time, Math.max(0, idle.elapsed + idle.penalty - idle.rebated), 'the idle clock reads the bank');
}

// Slipstream: hugging the upcoming gate's centerline builds wake speed & boost
// charge; drifting wide bleeds wake down, and a miss resets it to zero.
{
  const idx = byTwist('slipstream');
  const r = new Flight(idx);
  assert.equal(r.slip, 0);
  r.charge = 0.5;
  for (let i = 0; i < 60; i++) r.step(dt, 0, 0, false);
  assert.ok(r.slip > 0.5, `aligned flight builds slipstream wake (${r.slip.toFixed(2)})`);
  assert.ok(r.ride > 1.1, `slipstream wake accelerates pace (${r.ride.toFixed(2)})`);
  assert.ok(r.charge > 0.5, 'slipstream wake trickles boost fuel while unboosted');
  r.x = r.gates[r.next].x + SLIPSTREAM.band + 6;
  const before = r.slip;
  for (let i = 0; i < 30; i++) r.step(dt, 0, 0, false);
  assert.ok(r.slip < before, 'drifting wide bleeds off the slipstream wake');
  assert.ok(slipstreamAt(0) < 1 && slipstreamAt(1) > 1.2);
}

// Polarity: lateral shear flips between Solar (+X) and Void (-X) at every gate crossing.
{
  const idx = byTwist('polarity');
  assert.ok(idx >= 0, 'a polarity course exists');
  assert.equal(polarityAt(0).x, POLARITY.shear, 'even gate pulls Solar (+X)');
  assert.equal(polarityAt(1).x, -POLARITY.shear, 'odd gate pulls Void (-X)');
  const r = new Flight(idx);
  r.step(dt, 0, 0, false);
  assert.equal(r.wind.x, POLARITY.shear, 'first gate applies Solar shear');
  while (r.next === 0 && !r.finished) r.step(dt, 0, 0, false);
  r.step(dt, 0, 0, false);
  assert.equal(r.wind.x, -POLARITY.shear, 'crossing gate 1 snaps shear to Void (-X)');
}

// Gravity Well: orbiting singularity pulls radially and grants slingshot boost on horizon skims.
{
  const idx = byTwist('gravity');
  assert.ok(idx >= 0, 'a gravity course exists');
  const well = gravityWellAt(1.0, idx);
  const pull = gravityWindAt(0, 0, 1.0, idx);
  assert.ok(Math.hypot(pull.x, pull.y) > 0, 'gravity well pulls kite radially');
  assert.ok(Math.abs(gravityRideAt(well.x, well.y, 1.0, idx) - (1 + GRAVITY.boost)) < 1e-9, 'horizon skim reaches peak slingshot boost');
  assert.equal(gravityRideAt(-well.x, -well.y, 1.0, idx), 1, 'distant flight stays at baseline cruise');
  const r = new Flight(idx);
  r.step(dt, 0, 0, false);
  assert.ok(Math.hypot(r.wind.x, r.wind.y) > 0, 'gravity flight applies radial well pull');
}

// Prism: riding the live chord bridging consecutive gates accelerates cruise pace and trickles boost.
{
  const idx = byTwist('prism');
  assert.ok(idx >= 0, 'a prism course exists');
  const chord = prismChordAt({ x: 0, y: 0, d: 0 }, { x: 12, y: 6, d: 100 }, 50);
  assert.deepEqual(chord, { x: 6, y: 3 }, 'prismChordAt interpolates midpoint along gate chord');
  assert.ok(prismRideAt(0) === PRISM.floor && prismRideAt(1) === PRISM.peak);
  const r = new Flight(idx);
  for (let i = 0; i < 60; i++) r.step(dt, 0, 0, false);
  assert.ok(r.prism > 0.3 && r.ride > 1, 'riding the launch chord locks Prism Resonance');
}

// Aether: sky-island updraft columns lift the kite; soaring high builds Aether Glide pace and widens rings.
{
  const idx = byTwist('aether');
  assert.ok(idx >= 0, 'an aether course exists');
  assert.ok(aetherWindAt(0, idx).y > 0, 'aether updraft lifts kite');
  assert.ok(aetherRideAt(0) === AETHER.floor && aetherRideAt(1) === AETHER.peak);
  assert.ok(aetherRadius(COURSES[idx], 1) > COURSES[idx].radius, 'aether glide widens ring radius');
  const r = new Flight(idx);
  for (let i = 0; i < 90; i++) r.step(dt, 0, 0.4, false);
  assert.ok(r.aether > 0.3 && r.ride > 1 && r.wind.y > 0, 'soaring high builds Aether Glide');
}

// Aperture: breathing astrolabe irises lock wide open (+22% ring & +10% pace) on boost/clean pass, pinch tight on miss.
{
  const idx = byTwist('aperture');
  assert.ok(idx >= 0, 'an aperture course exists');
  const course = COURSES[idx];
  assert.equal(courseDifficulty(course).tier, 0, 'Solstice Crown is rare Easy tier');
  assert.equal(apertureRideAt(0), 1);
  assert.ok(Math.abs(apertureRideAt(1) - (1 + APERTURE.paceBonus)) < 1e-9);
  const lockedR = apertureRadius(course, { phase: 0 }, 0, 1, 0);
  const pinchedR = apertureRadius(course, { phase: 0 }, 0, 0, 1);
  assert.ok(lockedR > course.radius * 1.18, 'full aperture lock widens ring up to +22%');
  assert.ok(pinchedR < course.radius * 0.72, 'miss pinch tightens next ring to 68%');
  const r = new Flight(idx);
  for (let i = 0; i < 40; i++) r.step(dt, 0, 0, true);
  assert.ok(r.apertureLock > 0.2 && r.ride > 1, 'boosting locks aperture wide and raises pace');
  const rMiss = new Flight(idx);
  while (rMiss.next < 2 && !rMiss.finished) rMiss.step(dt, 1, 1, false);
  assert.ok(rMiss.missed.length > 0 && rMiss.aperturePinched === 1, 'missing a gate pinches the aperture tight');
}

// Carve: first-ever Easy line-group course — smooth sustained lateral arcs build Carve Flow (+22% exit pace).
{
  const idx = byTwist('carve');
  assert.ok(idx >= 0, 'a carve course exists');
  const course = COURSES[idx];
  assert.equal(courseDifficulty(course).tier, 0, 'Ribbon Drift fills the Easy line-group gap');
  assert.equal(carveRideAt(0), 1);
  assert.ok(Math.abs(carveRideAt(1) - (1 + CARVE.paceBonus)) < 1e-9);
  const r = new Flight(idx);
  for (let i = 0; i < 60; i++) r.step(dt, 0.85, 0, false);
  assert.ok(r.carve > 0.25 && r.ride > 1, 'smooth lateral banking builds Carve Flow');
}

// Overburn: first-ever Expert pace-group course — boosting heats core up to +28% pace; redlining triggers flameout.
{
  const idx = byTwist('overburn');
  assert.ok(idx >= 0, 'an overburn course exists');
  const course = COURSES[idx];
  assert.equal(courseDifficulty(course).tier, 3, 'Crucible Burn fills the Expert pace-group gap');
  assert.equal(overburnRideAt(0, 0), 1);
  assert.ok(Math.abs(overburnRideAt(1, 0) - (1 + OVERBURN.paceBonus)) < 1e-9);
  assert.equal(overburnRideAt(0.5, 0.5), OVERBURN.flameoutPace);
  const r = new Flight(idx);
  for (let i = 0; i < 40; i++) r.step(dt, 0, 0, true);
  assert.ok(r.overburn > 0.1 && r.ride > 1, 'boosting heats Overburn core and boosts pace');
  for (let i = 0; i < 300 && r.flameout === 0 && !r.finished; i++) r.step(dt, 1, 1, true);
  assert.ok(r.flameout > 0 && r.ride < 1, 'redlining without clean vents triggers Flameout drag');
}

// Stored personal bests: only well-formed records survive a read.
assert.equal(parseBest(null), null, 'no stored record reads as none');
assert.equal(parseBest('not json'), null, 'a corrupt record reads as none');
assert.equal(parseBest(JSON.stringify({ time: -1, samples: [] })), null, 'a non-positive time is rejected');
assert.equal(parseBest(JSON.stringify({ time: 12, samples: [[1, 2]] })), null, 'a malformed ghost sample is rejected');
const stored = { time: 12.5, samples: [[0, 1, 2], [3, 4, 5]] };
assert.deepEqual(parseBest(JSON.stringify(stored)), stored, 'a well-formed record round-trips');
