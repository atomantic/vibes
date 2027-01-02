import { clamp, damp } from './util.js';

// Clean flights at cruise earn bronze. Silver takes some boost, and
// even at full boost a single three-second miss costs gold.
const targets = (gold, silver, bronze) => [
  { name: 'Gold', limit: gold },
  { name: 'Silver', limit: silver },
  { name: 'Bronze', limit: bronze },
];

// A twist changes how a course flies, not just how it looks. Each one has its
// own scenery kit in raceway.js and a difficulty weight. Courses without a
// twist are classic canyon runs.
export const TWISTS = {
  classic: { name: 'Classic', kit: 'canyon', weight: 0,
    blurb: 'A clean racing line through the canyon spires.' },
  gale: { name: 'Gale', kit: 'islands', weight: .3,
    tip: 'Crosswinds push the kite. Lean into the gusts.',
    blurb: 'Crosswinds shove the kite off line. Lean into the gusts.' },
  drift: { name: 'Drift', kit: 'shards', weight: .35,
    tip: 'Gates sway on their moorings. Aim ahead of them.',
    blurb: 'Gates sway on their moorings. Aim where they will be.' },
  blackout: { name: 'Blackout', kit: 'towers', weight: .25,
    tip: 'Night run: only the next two gates are lit.',
    blurb: 'A night run. Only the next two gates are lit.' },
  fumes: { name: 'Fumes', kit: 'columns', weight: .3,
    tip: 'Only perfect passes refill boost.',
    blurb: 'Only perfect passes refill boost. Precision buys speed.' },
  pulse: { name: 'Pulse', kit: 'beacons', weight: .35, group: 'gate',
    tip: 'Gates breathe wide and narrow. Fly the open ring.',
    blurb: 'Each gate breathes. The wide ring is your window — fly it when it is open.' },
  surge: { name: 'Surge', kit: 'surges', weight: .3, group: 'pace',
    tip: 'Cruise pace rises and ebbs along the lane.',
    blurb: 'The pace surges and ebbs along the course. Ride the rise, hold through the fall.' },
  reversal: { name: 'Reversal', kit: 'mirror', weight: .35, group: 'line',
    tip: 'Control axes flip every 3 seconds.',
    blurb: 'The flight field inverts — the control axes flip every few seconds.' },
  downdraft: { name: 'Downdraft', kit: 'funnels', weight: .3, group: 'wind',
    tip: 'Sinking air drags you down. Hold an upward line.',
    blurb: 'A sinking air mass drags the kite downward — the stick works in Y, all the way up.' },
  echo: { name: 'Echo', kit: 'echoes', weight: .35, group: 'line',
    tip: 'Stick input arrives a beat late. Aim early.',
    blurb: 'The flight field stores the stick and plays it back a beat late — every flick overshoots, so aim early.' },
  glide: { name: 'Glide', kit: 'rafts', weight: .3, group: 'line',
    tip: 'Low-drag kite carries momentum. Hold, don\'t chase.',
    blurb: 'The kite is so light it glides — every stick input rolls off slowly and the kite keeps its speed after you let go. Hold the line, do not chase it.' },
  static: { name: 'Static', kit: 'static', weight: .3, group: 'wind',
    tip: 'High-frequency jitter buzzes both axes. Ride it.',
    blurb: 'The field buzzes — a seeded high-frequency jitter in both axes never lets the kite sit still, so you ride the static rather than chase the line.' },
  fray: { name: 'Fray', kit: 'frays', weight: .3, group: 'gate',
    tip: 'Gate rings narrow steadily through the course.',
    blurb: 'The charted ring frays — the window for a clean pass narrows steadily as the course runs, so the late stitch is harder to pass than the early one.' },
  tether: { name: 'Tether', kit: 'tethers', weight: .3, group: 'line',
    tip: 'Harness tugs back to center. Hold the corners.',
    blurb: 'A slack harness lashed to the lane pulls the kite back toward dead centre — the lane is narrow, the stick is loud, and the fight is holding the corners.' },
  thermal: { name: 'Thermal', kit: 'thermals', weight: .3, group: 'wind',
    tip: 'Faster up high, slower down low. Ride high air.',
    blurb: 'A rising thermal paces the kite — faster up high, dragged in the low air. Ride the warm current on the high line.' },
  drain: { name: 'Drain', kit: 'drains', weight: .3, group: 'pace',
    tip: 'Full boost flies fast; an empty tank drags.',
    blurb: 'The boost meter is the throttle — a full tank flies the cruise pace and a nearly-empty tank drags, so a gold run is a budget, not a button.' },
  heat: { name: 'Heat', kit: 'heats', weight: .3, group: 'pace',
    tip: 'Perfect passes build speed; a miss resets pace.',
    blurb: 'Every perfect pass builds the heat — the pace climbs with the chain and a miss vents it back to cruise, so a gold run is a streak, not a sprint.' },
  crescendo: { name: 'Crescendo', kit: 'stairs', weight: .3, group: 'pace',
    tip: 'Speed climbs steadily from launch to finish.',
    blurb: 'The pace climbs with the course — cruise at the launch, hot at the finish, so a gold run is a build-up, not a straight sprint.' },
  swell: { name: 'Swell', kit: 'swells', weight: .3, group: 'gate',
    tip: 'Gates lift and sink on a traveling wave.',
    blurb: 'The lane rides a traveling wave — every gate lifts and sinks as the swell rolls downrange, so the ring you fly is never where the chart left it.' },
  gyre: { name: 'Gyre', kit: 'gyres', weight: .35, group: 'wind',
    tip: 'Control axes rotate steadily as you fly.',
    blurb: 'The flight field rotates — the axes turn as the course runs, so the stick the pilot pushes is never quite the direction the kite flies.' },
  stall: { name: 'Stall', kit: 'stalls', weight: .3, group: 'pace',
    tip: 'Wing drops to a crawl on a steady beat.',
    blurb: 'The wing loses lift on a steady beat — the pace drops to a crawl for a beat, then airs itself back out, so a gold run is a rhythm, not a sprint.' },
  snag: { name: 'Snag', kit: 'snags', weight: .3, group: 'line',
    tip: 'Missed gates yank the kite sideways off line.',
    blurb: 'The line snags — a missed gate yanks the kite sideways away from the gate it just ripped through, so the penalty is felt in the line, not just on the clock.' },
  knot: { name: 'Knot', kit: 'knots', weight: .3, group: 'line',
    tip: 'Missed gates tangle the line and slow your pace.',
    blurb: 'The line knots — a missed gate tangles the line and the kite drags at a dead-weight pace for a beat, then the knot slips free, so the miss is felt in the pace as well as on the clock.' },
  spark: { name: 'Spark', kit: 'sparks', weight: .3, group: 'pace',
    tip: 'Perfect passes ignite a brief speed flare.',
    blurb: 'A perfect pass ignites a flare — the kite flares hot for a beat, then the flare burns out, so the pace rides the streak, not the clock: a perfect flight is a streak of flame, not a straight sprint.' },
  dive: { name: 'Dive', kit: 'dives', weight: .3, group: 'pace',
    tip: 'Diving builds speed; climbing drags pace.',
    blurb: 'The kite rides its own descent — diving accelerates the pace, climbing drags it, so a gold run is a dive, not a sprint held at cruise.' },
  weight: { name: 'Weight', kit: 'weights', weight: .3, group: 'line',
    tip: 'Boosting makes steering heavy. Burn wisely.',
    blurb: 'The kite digs into the wind while boosting — the boost that buys the pace costs the stick — so a gold run is a budget of when to burn it, not a button held the whole way.' },
  latch: { name: 'Latch', kit: 'latches', weight: .3, group: 'gate',
    tip: 'Each gate locks a brief burst of pace.',
    blurb: 'The line catches on every gate — a sharp ratchet of pace locked into place at each crossing, then slipping loose as the next gate comes up, so a gold run is a rhythm, not a sprint held on cruise.' },
  beat: { name: 'Beat', kit: 'beats', weight: .3, group: 'wind',
    tip: 'Wind gusts hard from side to side on a rhythm.',
    blurb: 'The wind gusts on a steady rhythm — the kite is shoved hard in one direction for a beat, then dies down and the field swings back, so a gold run is a rocking stride against the beat, not a straight line.' },
  spring: { name: 'Spring', kit: 'springs', weight: .3, group: 'line',
    tip: 'Elastic steering overshoots and settles.',
    blurb: 'The line is elastic — the kite is pulled toward the stick\'s aim and rings through it, overshooting and settling, so a gold run is a settling rhythm, not a straight chase.' },
  siphon: { name: 'Siphon', kit: 'siphons', weight: .3, group: 'pace',
    tip: 'Missed gates drain boost charge from the tank.',
    blurb: 'The line is a siphon — a missed gate rips boost charge from the kite through the harness, so the tank is the economy: a gold run is a clean line, not a button held the whole way.' },
  bloom: { name: 'Bloom', kit: 'blooms', weight: .3, group: 'gate',
    tip: 'Perfect streak widens the next ring; a miss resets.',
    blurb: 'The window opens with the streak — every perfect pass widens the ring for the next gate, a miss vents it back to the charted line — so a gold run is a streak of open rings, not a sprint held at the charted line.' },
  ledger: { name: 'Ledger', kit: 'ledgers', weight: .3, group: 'gate',
    tip: 'Perfect passes bank seconds off the clock.',
    blurb: 'The clock is the streak — every perfect pass banks seconds on the time sheet, a miss keeps the usual three seconds — so a gold run is a chain of credits, not a sprint held at the charted line.' },
  slipstream: { name: 'Slipstream', kit: 'slipstreams', weight: .35, group: 'wind',
    tip: 'Hold the ring centerline for speed and boost.',
    blurb: 'Hold the wake — flying tight to the upcoming ring\'s centerline builds a high-speed slipstream that accelerates the kite and trickles boost fuel; drifting wide drops you into slow air.' },
  polarity: { name: 'Polarity', kit: 'rifts', weight: .35, group: 'wind',
    tip: 'Lateral shear flips Solar/Void at every gate.',
    blurb: 'The phase lane alternates — Solar gates pull starboard and Void gates pull port, snapping the lateral shear cleanly at every crossing. Anticipate the flip or barrel-roll through it.' },
  gravity: { name: 'Gravity Well', kit: 'wells', weight: .35, group: 'wind',
    tip: 'Orbiting singularity pulls off-axis; skim near it to slingshot.',
    blurb: 'An orbiting gravity well sweeps the canyon perimeter, bending the kite radially toward its core while rewarding close horizon skims with a +22% gravitational slingshot surge.' },
  prism: { name: 'Prism', kit: 'prisms', weight: .35, group: 'line',
    tip: 'Ride the glowing gate-to-gate beam for +32% rail speed.',
    blurb: 'Every gate pair projects a live Harmonic Conduit beam — riding tight along the diagonal chord between gates locks Prism Resonance (+32% speed and boost trickle), while drifting off the rail drags pace.' },
  aether: { name: 'Aether', kit: 'aethers', weight: .35, group: 'wind',
    tip: 'Ride rising sky-island plumes high to build Aether Glide.',
    blurb: 'Floating sky-island plumes lift the kite on alternating updrafts — soaring above +1.5 m charges Aether Glide (+26% pace and +14% wider rings), while sinking low vents the charge.' },
  resonance: { name: 'Resonance', kit: 'resonators', weight: .35, group: 'pace',
    tip: 'Clean gates pulse pace & crisp stick; 3-chain chord boosts.',
    blurb: 'Every clean gate strikes a decaying harmonic tempo pulse (+28% peak pace & sharper stick); every 3rd consecutive ring fires a Choir Chord (+0.25 boost & +14% wider ring), while a miss briefly damps speed.' },
  aperture: { name: 'Aperture', kit: 'apertures', weight: .35, group: 'gate',
    tip: 'Irises breathe; boost or bullseye locks the next gate wide.',
    blurb: 'Mechanical astrolabe irises breathe open and shut around every gate — boosting or threading a bullseye locks the next aperture wide open (+22% ring & +10% focus pace), while a miss snaps it tight.' },
  carve: { name: 'Carve', kit: 'ribbons', weight: .3, group: 'line',
    tip: 'Hold smooth banking arcs to build Carve Flow & exit pace.',
    blurb: 'Sweeping canyon slip-ribbons reward smooth sustained banks — carving clean arcs charges Carve Flow (+22% exit pace & crisp gyro handling), while twitchy reversals bleed momentum.' },
  overburn: { name: 'Overburn', kit: 'furnaces', weight: .4, group: 'pace',
    tip: 'Boost heats core for +28% pace; clean gates vent flameout.',
    blurb: 'Uncapped afterburn coils stack up to +28% extra speed as boost heats the core; clean gate passes vent thermal load, while redlining or running dry triggers a 1.05s flameout drag.' },
  prismLock: { name: 'Keystone', kit: 'keystones', weight: .35, group: 'gate',
    tip: 'Hold the gate centerline on approach to unlock wider rings.',
    blurb: 'Crystalline keystone irises start tight around each gate — holding clean alignment on approach unlocks up to +28% wider rings and a +20% harmonic slipstream kick.' },
  phaseShift: { name: 'Split Phase', kit: 'splitMonoliths', weight: .35, group: 'gate',
    tip: 'Cross the canyon midline to match each gate’s Solar/Void phase.',
    blurb: 'Gates alternate between Solar Gold and Void Amethyst realms across the centerline — matching a gate’s phase opens its ring by +24% and surges speed by +22%, while mismatching narrows the aperture.' },
};
export const twistOf = course => TWISTS[course.twist] ?? TWISTS.classic;

// Surge: the cruise speed of the kite rises and falls as the flight runs —
// the lane surges into faster air and slackens into slower, so gold pace is
// about riding the swells rather than chasing a fixed speed. The swing is
// bounded at ±26% around cruise and repeats every ~4.6 s per course seed.
const SURGE = { swing: .26, tempo: 1.36 };
export const surgeAt = (t, seed = 0) => 1 + SURGE.swing * Math.sin(SURGE.tempo * t + seed * 1.1);

// Reversal: the flight field periodically inverts the control axes — the same
// stick input drives the kite the other way for a full REVERSAL.period, then
// the field swings back. Distinct from gale (the world moves around the kite)
// and from drift (the gates move around): the stick itself is the moving
// part. Each half-cycle is REVERSAL.period seconds, so the axes flip every
// third second and settle again every 3 s later.
const REVERSAL = { period: 3.0 };
export const invertedAt = (t) => Math.floor(t / REVERSAL.period) % 2 === 1;

// Downdraft: a steady sinking air mass that drags the kite downward at a
// fixed rate, with a shallow slow ripple so the pull never reads as a
// metronome. Distinct from Gale — the world does not move around the kite;
// the air itself is falling. The vertical pull is bounded around 3.6 m/s so
// the stick must hold an upward brace all the way up the course.
export const DOWNDRAFT = { sink: 3.6, ripple: .9, rate: .31 };
export const downdraftAt = (t, seed = 0) => ({ x: 0, y: -(DOWNDRAFT.sink + DOWNDRAFT.ripple * Math.sin(DOWNDRAFT.rate * t + seed)) });

// Echo: the flight field records the stick and plays it back late — every
// flick the pilot makes is stored and applied ECHO.lag seconds later, so the
// stick is always one beat behind the pilot and fast corrections overshoot.
// Distinct from Gale (the world moves), Drift (the gates move) and Reversal
// (the input inverts): nothing moves and nothing inverts — the input arrives
// late. The delay is a fixed .22 s so the stored input is always the same
// age, which keeps the lag honest and bounded rather than a drifting guess.
export const ECHO = { lag: .22 };

// Glide: the kite is so light that the stick never bites — the velocity the
// kite carries builds slowly and outlives the stick, so every input is a
// lazy, heavy roll rather than a step. Distinct from Gale (the world moves
// around the kite), Drift (the gates move around), Echo (the input arrives
// late) and Downdraft (the air sinks): nothing moves and no input is deferred —
// the kite itself responds lazily and keeps its speed after the stick goes
// neutral. The per-axis response rate is a third of the classic rate, so an
// idle glide never reads as broken — it just glides.
export const GLIDE = { damp: 3.4 };

// Static: the field buzzes — a seeded, high-frequency jitter in both axes
// that never settles, so the kite is never at rest and every gate has to be
// met mid-buzz. Distinct from Gale (a slow sweeping gust) and Downdraft (a
// steady sink): the buzz is short-period and both-axis, so the pilot rides
// the static instead of leaning into one direction. Both components are
// bounded around 4.5 m/s so the buzz never overwhelms the stick.
export const STATIC = { amp: 3.6, rate: 6.3 };
export const staticAt = (t, seed = 0) => ({
  x: STATIC.amp * Math.sin(STATIC.rate * t + seed * 1.7) + STATIC.amp * .5 * Math.sin(STATIC.rate * 2.63 * t + seed * 2.9),
  y: STATIC.amp * .7 * Math.sin(STATIC.rate * 1.37 * t + seed * 1.3),
});

// Fray: the charted ring frays. The window for a clean pass narrows steadily
// as the course runs — from the full charted radius at launch to FRAY.floor of
// it by the finish line — so a late gate demands a truer line than an early
// one. Distinct from Pulse (the ring breathes around its charted radius on a
// per-gate rhythm) and from every other twist: nothing moves, nothing
// inverts, nothing delays, nothing varies the pace — the window itself pinches.
export const FRAY = { floor: .58 };
export const frayRadius = (course, d) => {
  const total = course.points.length * course.spacing;
  const k = clamp(d / total, 0, 1);
  return course.radius * (1 - (1 - FRAY.floor) * k);
};

// Tether: a slack harness lashed to the lane — a steady restoring force drags
// the kite back toward dead centre, bounded per axis so it never outweighs the
// stick outright. Distinct from every other twist: nothing moves (unlike Drift),
// nothing inverts (unlike Reversal), nothing delays (unlike Echo), no pace
// varies (unlike Surge), no window shrinks (unlike Fray), no response changes
// (unlike Glide) and no air pushes (unlike Gale, Downdraft or Static) — a
// position-dependent force the kite feels at every instant, inert at the centre
// so an idle flight holds its line.
export const TETHER = { rate: 2.6, bound: 15 };
const pull = raw => (Object.is(raw, -0) || raw === 0) ? 0 : clamp(raw, -TETHER.bound, TETHER.bound);
export const tetherAt = (x, y) => ({ x: pull(-x * TETHER.rate), y: pull(-y * TETHER.rate) });

// Thermal: a rising air current paces the kite by altitude — faster up high,
// dragged in the low air — so the lane's own altitude is the fight. Distinct
// from Surge (the pace varies with time along the course) and from Glide
// (the response is lazy, the pace is never varied): nothing moves, nothing
// inverts, nothing delays, nothing varies the window — the current itself
// flavours the pace, inert at dead centre so an idle flight is untouched.
// The lift is bounded by the kite's own ±14 m envelope, so the pace stays
// within a ±30% window and never outweighs the stick.
export const THERMAL = { lift: .3, span: 14 };
export const thermalAt = y => 1 + THERMAL.lift * clamp(y / THERMAL.span, -1, 1);

// Drain: the boost meter is the throttle. The cruise pace rides the tank —
// a full tank flies at cruise, an empty tank drags down to DRAIN.floor of
// it — so the tank is the flight's own economy, inert at full tank and an
// idle flight, and never out of bounds. Distinct from Surge (the pace
// swells with the clock) and Thermal (the pace rides the altitude): here
// nothing moves or inverts or varies the ring — the pace the kite flies is
// a function of what is left in the tank, which is a function of the flight
// itself. The window is bounded by the kite's own tank, so the drag stays
// inside a −30% window and never outweighs the stick.
export const DRAIN = { floor: .7 };
export const drainAt = charge => DRAIN.floor + (1 - DRAIN.floor) * clamp(charge, 0, 1);

// Heat: the pace runs hot — every perfect pass builds the chain and the
// kite flies hotter than its cruise, a miss vents the heat back to zero and
// a clear pass holds it. Distinct from Surge (the pace rides the clock),
// Thermal (the pace rides the altitude) and Drain (the pace rides the tank):
// here nothing moves or inverts or varies the ring — the pace the kite
// flies is a function of the streak, which is a function of the flight's
// own passes, and the chain never resets on a clear pass, so the flight is
// a streak rather than a sprint. The window is bounded by the cap, so the
// hottest flight stays inside a +30% window and never outweighs the stick.
export const HEAT = { gain: .05, cap: 6 };
export const heatAt = chain => 1 + HEAT.gain * Math.max(0, Math.min(chain, HEAT.cap));

// Crescendo: the pace builds with the course — the kite flies at cruise at
// the launch and runs hot at the finish, so the run is a build-up rather
// than a sprint held at a constant pace. Distinct from Surge (the pace
// rides the clock), Thermal (the pace rides the altitude), Drain (the pace
// rides the tank) and Heat (the pace rides the streak): here nothing moves
// or inverts or varies the ring — the pace the kite flies is a function of
// how far the course has already been flown. The rise is bounded by the
// course's own progress, so a gold run stays inside a +30% window and never
// outweighs the stick.
export const CRESCENDO = { gain: .3 };
export const crescendoAt = (d, course) => 1 + CRESCENDO.gain * clamp(d / (course.points.length * course.spacing), 0, 1);

// Gyre: the flight field rotates — a stick input the pilot intends is
// applied in a frame that turns with the clock, so the direction the kite
// flies is never quite the direction the pilot points. Distinct from Reversal
// (the axes flip on a fixed half-cycle) and from Echo (the input arrives
// late) and nothing else: nothing inverts and nothing arrives late — the
// axes rotate continuously at a fixed rate, so the pilot keeps aiming off-axis
// like a lost compass. The rotation is unbounded over the flight, so a long
// course turns the field past every angle several times.
export const GYRE = { rate: .3 };
export const gyreAngle = t => t * GYRE.rate;

// Stall: the wing loses lift on a steady beat — the pace drops to a floor
// for a hold, then airs back out over a short recovery, then flies clean
// until the next rhythm. Distinct from Surge (a continuous sine swing) and
// Crescendo (a monotonic build): here the pace is a hard periodic drop with
// a sharp recovery, so the flight is a rhythm rather than a swing — a wind-
// ward trough that repeats at a fixed period. The first stall comes after a
// clean launch beat so the kite never opens a run already at the bottom of
// the drop. The window is bounded by the floor, so the stall never outweighs
// the stick.
export const STALL = { floor: .42, period: 3.8, hold: 1.05, recover: .42, delay: 1.8 };
export const stallAt = t => {
  if (t < STALL.delay) return 1;
  const phase = (t - STALL.delay) % STALL.period;
  if (phase < STALL.hold) return STALL.floor;
  const k = (phase - STALL.hold) / STALL.recover;
  if (k >= 1) return 1;
  return STALL.floor + (1 - STALL.floor) * k;
};

// Snag: a missed gate snags the kite's line — the kite tears free of the catch and is shoved sideways away from the gate it just ripped through, so the penalty is felt in the line as well as on the clock. Distinct from every other twist: nothing moves and nothing inverts, nothing delays, nothing varies the ring, the pace or the controls — the miss itself is the moving part, and it is bounded so a single snag veers the kite a few metres rather than off the course. The vertical shove is weaker than the lateral one, since the y-axis moves slower for the same stick input; both decay exponentially, so the kick never outlasts the moment.
export const SNAG = { kickX: 16, kickY: 12, decay: 6 };

// Knot: a missed gate knots the kite's line — the pace drops to a floor for
// a hold, then the knot slips free over a short recovery, then the flight
// is clean again. Distinct from every other twist: the knot is event-
// triggered, never on a clock (unlike Surge or Stall), never a function of
// the altitude, the tank or the streak (unlike Thermal, Drain or Heat), and
// it is inert when the line is clean — a perfect flight reads exactly like
// a classic one. The hold is bounded by the floor so a single knot drags
// the kite to a crawl and then frees it, so a gold run is a streak, not a
// sprint.
export const KNOT = { floor: .42, hold: 1.15, recover: .55 };
export const knotAt = remaining => {
  if (remaining <= 0) return 1;
  if (remaining > KNOT.recover) return KNOT.floor;
  return KNOT.floor + (1 - KNOT.floor) * (1 - remaining / KNOT.recover);
};

// Spark: a perfect pass ignites a flare — the kite flares hot for a beat
// and the flare burns out over a short window, so the pace a kite flies is
// a fading flame riding the streak, not a sprint held at cruise. Distinct
// from Surge (the pace rides the clock), Thermal (the altitude), Drain (the
// tank), Heat (the chain), Crescendo (the progress) and Stall/Knot (a hard
// periodic drop and a miss-triggered floor): here the pace the kite flies
// is one-shot per perfect pass — a full flare that burns back to cruise —
// so a single perfect is a streak of flame, not a growing ladder. A clear
// pass leaves the flare burning down, and a miss vents it outright. The
// window is bounded by the flare's own decay, so a perfect flight stays
// inside a +28% window and never outweighs the stick.
export const SPARK = { gain: .28, reset: .6 };
export const sparkAt = level => 1 + SPARK.gain * level;

// Dive: the pace the kite flies rides its own descent — a diving kite
// picks up speed, a climbing kite drags down. Distinct from Thermal (the
// pace rides the altitude — where the kite sits, never how it moved),
// Downdraft (a steady sinking push — a constant force, not a pace
// variation), Glide (a lazy response with an unvaried pace) and every
// other pace twist: here the pace reads the kite's own motion — the rate
// of the descent — never the geometry, the clock, the tank, the chain or
// the progress. Inert when level, and the window is bounded so the dive
// never outweighs the stick.
export const DIVE = { gain: .3, span: 11 };
export const diveAt = vy => 1 - DIVE.gain * clamp(vy / DIVE.span, -1, 1);

// Weight: the kite digs into the wind while boosting — the boost that buys
// the pace costs the stick. The kite is crisp when unboosted (the classic
// response rate) and heavy while burning, so a gold run is a budget of
// when to spend the boost, never a button held the whole way. Distinct from
// Glide (the kite is lazy always, never on the boost) and from Drain (the
// pace rides the tank, the response never changes): here the response itself
// is the variable, and it is inert when unboosted, so a clean level flight
// reads exactly like a classic one. The window is bounded so the heavy kite
// never becomes unflyable — the stick still sets the target, it only takes
// longer to get there.
export const WEIGHT = { heavy: 3.4 };

// Latch: the line catches on every gate — a sharp ratchet of pace locked
// into its floor at each crossing, then airing back out as the next gate
// comes up. Distinct from Stall (a clock-periodic drop, unrelated to the
// kite passing a gate) and Knot (a miss-triggered drag, not an every-gate
// one): the catch fires on every gate — the rhythm is the flight, not a
// fixed beat — so a gold run is a rhythm of catch-and-slip rather than a
// sprint held on cruise. The window is bounded by the floor, so the catch
// never outweighs the stick.
export const LATCH = { floor: .55, hold: .16, recover: .4 };
export const latchAt = remaining => {
  if (remaining <= 0) return 1;
  if (remaining > LATCH.recover) return LATCH.floor;
  return LATCH.floor + (1 - LATCH.floor) * (1 - remaining / LATCH.recover);
};

// Beat: the wind gusts on a steady rhythm — the kite is shoved hard in one
// direction for a hold, the gust releases over a short tail, and the field
// swings back to the other side on the next beat. Distinct from Gale (the
// wind varies downrange in smooth sinusoids the pilot can learn per spot)
// and from Static (a blur of short-period both-axis buzz that never
// settles): here the push is a hard, square-edged rhythm in the lateral axis
// alone, alternating sides every period, so the pilot rides the gusts the
// way a metronome swings — never a steady lean, never a buzz. The window is
// bounded by the amp so the shove never outheads the stick.
export const BEAT = { amp: 7.5, period: 2.4, hold: 1.05, release: .5 };
export const beatAt = (t, seed = 0) => {
  const shifted = t + seed * .31;
  const cycle = Math.floor(shifted / BEAT.period);
  const phase = shifted % BEAT.period;
  const dir = cycle % 2 ? -1 : 1;
  if (phase >= BEAT.hold + BEAT.release) return { x: 0, y: 0 };
  const k = phase < BEAT.hold ? 1 : 1 - (phase - BEAT.hold) / BEAT.release;
  return { x: dir * BEAT.amp * k, y: 0 };
};

// Spring: the line is elastic — the harness is a spring and the kite is the
// mass. The kite is pulled toward the stick's aim and rings through it,
// overshooting, settling and ringing again, so a flick is a ring, never a
// step. Distinct from Glide (a lazy, overdamped roll that never overshoots),
// Echo (the input arrives late), Tether (a pull toward dead centre, never
// toward the aim) and every other response-rate twist: the pull is toward
// the pilot's own aim and the kite is underdamped, so every stick input
// overshoots the target the stick chases. The window is bounded by the
// reach and the damping so the ring stays inside the ±26 / ±14 m envelope
// and never outweighs the stick.
export const SPRING = { reach: 20, yReach: 13.5, stiff: 34, damp: 4.9 };

// Siphon: the line is a siphon — a missed gate rips boost charge out of the
// kite through the harness, so the tank is the flight's own economy. A miss
// costs three seconds AND the boost the next stretch needs; a clean run
// holds the line at full tank and never pays a toll. Distinct from fumes
// (only perfect passes refill the tank — the miss itself never takes
// anything), from drain (the pace rides the tank — misses still just cost
// the clock) and from snag (the miss shoves the kite — the line and the
// geometry never move): here the miss itself is the moving part, and what
// it moves is the tank, a resource the kite was spending on the way through.
// The siphon is bounded at the tank itself — an empty tank cannot go
// negative, so a storm of misses bottoms out at an empty line rather than
// a deficit.
export const SIPHON = { drain: .30 };

// Bloom: the window opens with the streak — every perfect pass widens the
// ring for the next gate, and a miss vents it back to the charted line.
// Distinct from fray (the window pinches steadily with progress — a
// monotonic narrowing, never a streak), pulse (the ring breathes on the
// per-gate rhythm — a rhythm, never a chain) and latch (the pace catches
// on every gate — a clock, never a chain): here the window itself is the
// resource, opening with the streak and venting on a miss, so a gold run
// is a streak of open rings, never a sprint held at the charted line.
// The gain is bounded by the cap, so the widest ring stays inside the
// envelope and never outweighs the stick.
export const BLOOM = { gain: .08, cap: 7 };
export const bloomRadius = (course, bloom) => course.radius * (1 + BLOOM.gain * Math.max(0, Math.min(bloom, BLOOM.cap)));

// Ledger: the clock is the streak. Every perfect pass banks seconds on the
// time sheet — the clock every other twist reads only as the thing it is
// raced against is here the very resource the streak builds. A miss keeps
// the usual three-second penalty and returns nothing. Distinct from Heat
// (the pace rides the streak), Spark (one-shot flame), Bloom (the window
// rides the streak) and Siphon (the tank is the economy): here the clock
// itself is the streak, so a gold run is a chain of credits, not a sprint
// held at a fixed pace. The gain is bounded and the clock cannot run below
// zero, so a run of perfects is a visibly descending clock rather than a
// negative one.
export const LEDGER = { gain: .30 };

// Swell: a traveling wave rolls down the lane — every gate rides it up
// and down, the whole lane bowing and springing under the pilot. Distinct
// from Drift (each gate sways on its own mooring around its own anchor,
// undulating independently) and from Gale (the wind pushes the kite, not
// the geometry) and Downdraft (a steady pull on the kite): the geometry
// itself flows, every gate moving together in one coherent crest rolling
// downrange at a fixed speed, a wave that chases the kite the whole way down
// the course. The lift is bounded at SWELL.amp and the gate then clamped to
// the same ±12.5 m envelope the sway window uses, so the ring never leaves
// readable range.
export const SWELL = { amp: 5.4, speed: 34, period: 132 };
export function swellAt(gate, t) {
  return {
    x: gate.bx,
    y: clamp(gate.by + SWELL.amp * Math.sin((gate.d - SWELL.speed * t) / SWELL.period * Math.PI * 2), -12.5, 12.5),
  };
}

// Gale: a gusting crosswind that varies downrange, in metres per second.
function windAt(d, seed = 0) {
  const gust = .62 + .38 * Math.sin(d / 71 + seed * 1.7);
  return { x: 10.5 * Math.sin(d / 205 + seed) * gust, y: 3.6 * Math.cos(d / 151 + seed * .6) };
}
// Drift: each gate sways around its charted point while it waits.
const SWAY = { x: 4, y: 2.2, rate: 1.25 };
function swayAt(gate, t) {
  return {
    x: clamp(gate.bx + SWAY.x * Math.sin(SWAY.rate * t + gate.phase), -24, 24),
    y: clamp(gate.by + SWAY.y * Math.cos(SWAY.rate * .8 * t + gate.phase * 1.3), -12.5, 12.5),
  };
}

// Pulse: the judged ring breathes around its charted radius, so the window
// for a clean pass opens and closes while you fly it. Each gate breathes on
// its own rhythm, so the field reads as a set of beacons rather than a
// metronome. The swell is bounded at ±24%: wide enough to matter, narrow
// enough that the ring never reads as degenerate.
export const PULSE = { swell: .24, tempo: 2.1 };
function pulseRadius(gate, t, radius) {
  return radius * (1 + PULSE.swell * Math.sin(PULSE.tempo * t + gate.phase));
}

// Difficulty mixes how hard the stick must work between gates, how fast and
// tight the course is, and the twist. Tiers are what the course cards show.
export const DIFFICULTY = ['Easy', 'Medium', 'Hard', 'Expert'];
export function courseDifficulty(course) {
  const pts = [[0, 0], ...course.points];
  const window = course.spacing / (course.speed * 1.55);
  const demand = pts.slice(1).map(([x, y], i) =>
    Math.max(Math.abs(x - pts[i][0]) / 29, Math.abs(y - pts[i][1]) / 22) / window).sort((a, b) => b - a);
  const mean = demand.reduce((a, b) => a + b, 0) / demand.length;
  const peak = demand.slice(0, 5).reduce((a, b) => a + b, 0) / Math.min(5, demand.length);
  const score = 1.2 * mean + .5 * peak + .35 * (course.speed - 48) / 28 + .25 * (12 - course.radius) / 4 + twistOf(course).weight;
  const tier = score < 1 ? 0 : score < 1.35 ? 1 : score < 1.65 ? 2 : 3;
  return { score, tier, name: DIFFICULTY[tier] };
}

// Flight coordinates are metres, positive Y up and distance downrange.
// Each course starts straight and introduces one manoeuvre at a time.
// A course may set `twist` to one of the TWISTS keys above. Every course
// carries its own `look`: what the washed-out base sky is tinted into, the
// canyon fog colour and the canyon's own materials — each course is its own
// canyon, not just a different sky over the same spires. The first course's
// canyon is the historical default (identical seeds and palette), so existing
// saves look exactly as before.
export const COURSES = [
  { name: 'First Light', speed: 48, radius: 12, spacing: 110, medals: targets(25, 32, 42), points: [
    [0,0], [9,0], [17,4], [6,8], [-9,6], [-18,0], [-14,-7], [0,-9],
    [13,-3], [18,6], [7,10], [-7,4], [-16,-3], [-9,-7], [0,0],
  ],
  look: { tint: null, fog: 0xffab99, canyon: { rock: 0x573577, cap: 0xd16985, dark: 0x251b4f, light: 0xffbb68, crystal: 0x65f7ff, water: 0x573578, streak: 0xffebc7 } } },
  { name: 'Rift Valley', speed: 55, radius: 10, spacing: 104, medals: targets(26, 32, 42), points: [
    [0,0], [-12,-4], [-21,-9], [-3,-4], [13,6], [20,10], [6,1], [-13,-7],
    [-16,6], [1,10], [18,3], [5,-8], [-14,-10], [-20,4], [-2,9], [16,-1],
    [7,-10], [-10,-2], [0,8],
  ],
  look: { tint: 'hue-rotate(-115deg) brightness(.8)', fog: 0x859de6, canyon: { rock: 0x4a4d7a, cap: 0x8a95c9, dark: 0x22264a, light: 0xdfe7ff, crystal: 0x8ef4ff, water: 0x3d4172, streak: 0xd9e4ff } } },
  { name: 'Terminal Velocity', speed: 64, radius: 8, spacing: 98, medals: targets(25, 31, 41), points: [
    [0,0], [15,6], [3,10], [-14,0], [-18,-10], [2,-4], [19,7], [0,10],
    [-19,5], [0,-6], [20,-9], [9,6], [-10,9], [-21,-4], [0,0], [21,8],
    [7,-9], [-13,-6], [-2,10], [16,2], [1,-10], [-18,1], [0,8],
  ],
  look: { tint: 'hue-rotate(-42deg) saturate(1.6)', fog: 0xf782cb, canyon: { rock: 0x6e3a63, cap: 0xc76ba8, dark: 0x33152f, light: 0xffc4e3, crystal: 0x9ff0ff, water: 0x5d3560, streak: 0xffd6ec } } },
  { name: 'Ember Drift', twist: 'fumes', speed: 68, radius: 8, spacing: 96, medals: targets(22.5, 28.5, 33.5), points: [
    [0,0], [11,0], [-12,3], [2,-8], [16,-2], [9,9], [-11,-6], [2,-12],
    [-2,3], [15,-7], [19,5], [-4,9], [0,-9], [-9,2], [8,0], [14,-4],
    [-5,-7], [11,7], [-6,5], [1,-8], [12,10], [-6,-3],
  ],
  look: { tint: 'hue-rotate(-14deg) saturate(2.1) brightness(.96)', fog: 0xff7043, canyon: { rock: 0x6b3a2a, cap: 0xe07840, dark: 0x2e1a14, light: 0xffd9a0, crystal: 0xffd166, water: 0x5a2d20, streak: 0xffd9a0 } } },
  { name: 'Starfall', speed: 68, radius: 8, spacing: 102, medals: targets(22.5, 30.5, 35.5), points: [
    [0,0], [11,2], [-6,8], [-13,-2], [-1,-8], [10,-4], [15,5], [3,9],
    [-9,4], [-11,-6], [0,-9], [12,-5], [9,8], [-4,6], [-10,-2], [6,-8],
    [14,-3], [-8,9], [2,-5], [11,2], [-5,-7], [1,4],
  ],
  look: { tint: 'hue-rotate(-75deg) saturate(1.35) brightness(.92)', fog: 0x5b4b8c, canyon: { rock: 0x41365f, cap: 0x7a6ba8, dark: 0x1c1733, light: 0xcabdff, crystal: 0x9ff0ff, water: 0x2d2547, streak: 0xd9ccff } } },
  // Sharp switch-backs: gates alternate sides by 20+ m, so holding boost
  // through every turn is the only way to keep gold pace.
  { name: 'Duskline', speed: 70, radius: 9, spacing: 100, medals: targets(19.5, 25.5, 29.5), points: [
    [0,0], [12,4], [-11,-5], [10,-3], [-12,5], [10,7], [-11,-5], [9,-5],
    [-10,6], [11,-6], [-10,4], [10,-7], [-11,-2], [10,8], [-10,-4], [11,1],
    [-8,7], [10,-2], [-4,-8], [2,3],
  ],
  // Desaturated slate dusk — distinct from every saturated course look.
  look: { tint: 'saturate(.32) brightness(.72) contrast(1.22)', fog: 0x43475f, canyon: { rock: 0x3e4256, cap: 0x5e6480, dark: 0x1c1e2a, light: 0xb8c0d4, crystal: 0x8ef4ff, water: 0x2b2e3c, streak: 0xdfe3ee } } },
  // Long, sweeping crescent: gates arc away on a wide radius, so smooth boost
  // through the middle dip earns gold more than rapid flicks. 20 gates at a dense
  // 94 m spacing with the field's fastest cruise speed.
  { name: 'Meridian', speed: 72, radius: 8, spacing: 94, medals: targets(19.5, 25.5, 29), points: [
    [0,0], [16,2], [22,9], [15,15], [3,14], [-10,14], [-20,12], [-23,3], [-14,-5], [-3,-9],
    [9,-8], [17,-3], [16,5], [8,11], [-4,14], [-15,10], [-19,0], [-12,-10], [0,-13], [10,-8],
  ],
  // A cold teal dawn: the sky shifts from the base violet-peach into a jade
  // lit-through-fog look, distinct from every other course.
  look: { tint: 'hue-rotate(138deg) saturate(1.18) brightness(1.02)', fog: 0x1d5c63, canyon: { rock: 0x335c5f, cap: 0x52a39e, dark: 0x16333a, light: 0xa8f5d8, crystal: 0xc8ffe8, water: 0x1f4440, streak: 0xa8f5d8 } } },
  // A tight coil: gates spiral around the lane on a near-golden rotation at
  // alternating radii, so the stick flicks are short and frequent rather than
  // one smooth arc. 27 gates at a dense spacing with the field's fastest cruise.
  { name: 'Zenith', twist: 'drift', speed: 74, radius: 8, spacing: 92, medals: targets(23.5, 31.5, 36.5), points: [
    [0,0], [4.4,0.8], [3.5,4.9], [-2.5,7.3], [-9.9,4.3], [-12.5,-3.9], [-1.8,-3.5], [2.7,-5.2],
    [8.4,-2.5], [9.8,4.4], [3.4,10.9], [-2.4,3.2], [-6.6,1.1], [-7.2,-4.4], [-1.4,-9.4], [8.5,-8.7],
    [4.5,-0.2], [4.8,4], [-0.2,7.6], [-8.2,6.3], [-13.2,-1], [-2.8,-3], [1,-5.6], [7.4,-4.2],
    [10.8,2.1], [6.6,9.8], [-1.3,3.7],
  ],
  // A golden-hour look: the sky shifts from the base violet-peach into warm
  // amber with a lit-through-haze fog, distinct from every other course.
  look: { tint: 'hue-rotate(38deg) saturate(1.5) brightness(1.12)', fog: 0xd08a4a, canyon: { rock: 0x6b4a26, cap: 0xd09a4a, dark: 0x2c1e10, light: 0xffdca0, crystal: 0xfff3b0, water: 0x583f1e, streak: 0xffdca0 } } },
  // Slack tide: lunging far to one side, then settling back to the centre,
  // alternating each cluster. 25 gates at a tied-densest spacing with the
  // field's fastest cruise speed.
  { name: 'Aurora', twist: 'gale', speed: 76, radius: 8, spacing: 92, medals: targets(22.5, 29.5, 35.5), points: [
    [0,0],
    [14,2], [20,5], [11,0], [1,-3],
    [-8,4], [-17,7], [-10,1], [0,-4],
    [11,6], [19,3], [8,-5], [-1,-8],
    [-11,-2], [-19,3], [-9,7], [3,5],
    [14,-5], [21,-9], [6,-11], [0,-5],
    [-6,2], [0,6], [7,5], [0,1],
  ],
  // A deep crimson dusk: distinct from every other course's sky and canyon.
  look: { tint: 'hue-rotate(-30deg) saturate(1.9) brightness(.88)', fog: 0x5e1f2c, canyon: { rock: 0x5a2634, cap: 0xd15f5a, dark: 0x26111a, light: 0xffc2a8, crystal: 0xffd0b0, water: 0x4a1e28, streak: 0xffc2a8 } } },
  // Highline: a vertical ridge — gates climb and dip across a narrow
  // horizontal envelope, so the stick works mostly in Y. 25 gates at a tied-densest
  // spacing with the field's fastest cruise speed.
  { name: 'Highline', twist: 'gale', speed: 76, radius: 8, spacing: 92, medals: targets(22, 28.5, 34), points: [
    [0,0],
    [2,-5], [5,-6],
    [-1,-3], [1,-6],
    [-6,-2], [-4,2],
    [2,4], [7,3],
    [6,-1], [-1,-2],
    [-5,0], [-2,5],
    [5,8], [10,7],
    [2,3], [-5,4],
    [-1,-1], [6,-4],
    [4,3], [-3,6],
    [3,9], [-2,7],
    [-1,3], [0,0],
  ],
  // A cool silver-blue polar dawn: distinct from every warm/saturated look.
  look: { tint: 'hue-rotate(-105deg) saturate(1.25) brightness(1.08)', fog: 0x6f7fae, canyon: { rock: 0x2e3a5c, cap: 0x7f8fc4, dark: 0x171f33, light: 0xbfd0ff, crystal: 0xa8ffe8, water: 0x26304e, streak: 0xcdd8ff } } },
  // Lowline: the mirror of Highline — gates sweep the full horizontal envelope
  // in long, wide arcs while the vertical stays almost flat, so the stick works
  // mostly in X. 25 gates at a tied-densest spacing with the field's fastest
  // cruise speed.
  { name: 'Lowline', twist: 'gale', speed: 76, radius: 8, spacing: 92, medals: targets(21.5, 28, 34), points: [
    [0,0],
    [16,-1], [22,2], [11,3], [1,-2],
    [-11,1], [-20,4], [-9,-3], [0,-4],
    [10,1], [19,-2], [9,4], [0,3],
    [-9,-2], [-18,-4], [-8,2], [1,4],
    [10,-1], [19,2], [7,-3],
    [-4,-2], [-15,-1], [-5,1], [8,-2], [0,0],
  ],
  // A verdant highland dawn: a fresh green sky distinct from the teal dawn,
  // amber golden hour and the crimson dusk.
  look: { tint: 'hue-rotate(96deg) saturate(1.35) brightness(1.04)', fog: 0x3a7d5a, canyon: { rock: 0x2f4a33, cap: 0x5c9a62, dark: 0x16241a, light: 0xd8f5c0, crystal: 0xc8ffd8, water: 0x243a2a, streak: 0xd8f5c0 } } },
  // Vortex: a tightening spiral — gates rotate on a near-golden step while the
  // envelope shrinks from a 14.5 m arc to a 3.0 m pinch, so the stick traces a
  // tightening circle that ends dead centre. Unlike Zenith's alternating-radii
  // coil, the radius shrinks monotonically, and unlike Meridian's wide crescent
  // the whole path collapses toward the finish. 22 gates at a 104 m spacing
  // with a near-fastest cruise speed.
  { name: 'Vortex', twist: 'blackout', speed: 74, radius: 8, spacing: 104, medals: targets(22.5, 28.5, 33), points: [
    [0,0],
    [13.9,-4], [-2.2,-13.7], [-13.3,0.5], [-1.1,12.7], [11.9,2.5],
    [3.7,-11], [-9.9,-4.7], [-5.6,8.8], [7.6,6.3], [6.7,-6.4],
    [-5.2,-7], [-7.1,4.1], [3,7], [6.7,-1.9], [-1,-6.3],
    [-5.9,0.2], [-0.4,5.3], [4.6,1], [1.3,-3.9], [-3.2,-1.5], [-1.6,2.5],
  ],
  // An abyssal nightfall: a dark indigo-dusk sky and a dark glass-rock canyon
  // distinct from the silver-blue polar dawn and every warm tint.
  look: { tint: 'hue-rotate(-40deg) saturate(.75) brightness(.66)', fog: 0x141a30, canyon: { rock: 0x1e1b3a, cap: 0x2e2450, dark: 0x0e0a1c, light: 0x7ee0d8, crystal: 0x8cffe8, water: 0x141226, streak: 0xc9b8ff } } },
  // Corona: a widening spiral — gates rotate on a near-golden step while the
  // envelope grows from a 3.0 m pinch to a 9.5 m bloom, so the stick traces
  // an opening circle that ends wide. The mirror image of Vortex: the radius
  // grows monotonically rather than collapsing, so the fight is about holding
  // a smooth arc outward instead of coiling inward. 22 gates at a 104 m spacing
  // with a near-fastest cruise speed.
  { name: 'Corona', twist: 'drift', speed: 74, radius: 8, spacing: 104, medals: targets(22.5, 28.5, 33), points: [
    [0,0],
    [-3.31,0.14], [2.56,-2.55], [-0.18,3.92], [-2.72,-3.25], [4.51,0.61],
    [-3.99,2.77], [1.13,-5.04], [2.72,4.75], [-5.51,-1.76], [5.53,-2.56],
    [-2.47,5.91], [-2.27,-6.32], [6.22,3.27], [-7.09,1.87], [4.14,-6.43],
    [1.34,7.84], [-6.53,-5.06], [8.54,-0.7], [-6.03,6.52], [0.05,-9.19],
    [6.38,7.04],
  ],
  // A radiant rose-gold sunrise: a brightened warm sky with a near-black
  // violet canyon and gold lamplight, distinct from the golden amber of Zenith
  // and the peachy base of First Light.
  look: { tint: 'hue-rotate(12deg) saturate(1.4) brightness(1.2)', fog: 0xf0d8c2, canyon: { rock: 0x35264d, cap: 0x6e4f86, dark: 0x150c22, light: 0xffd98c, crystal: 0xffe9b0, water: 0x20152f, streak: 0xffe9b0 } } },
  // Compass: the gates step 90° through the cardinal points at a fixed 12.5 m
  // radius, so the stick traces a perfect diamond — right lobe, up lobe, left
  // lobe, down lobe, then back — instead of a spiral, ridge or switch-back.
  // Every gate is a full 90° flick away from the last, and the course ends dead
  // centre. 24 gates (1 start + 22 cardinal + 1 finish) at a 94 m spacing with
  // the field's fastest cruise speed.
  { name: 'Compass', speed: 76, radius: 8, spacing: 94, medals: targets(21.5, 28, 32), points: [
    [0,0],
    [12.5,0], [0,12.5], [-12.5,0], [0,-12.5],
    [12.5,0], [0,12.5], [-12.5,0], [0,-12.5],
    [12.5,0], [0,12.5], [-12.5,0], [0,-12.5],
    [12.5,0], [0,12.5], [-12.5,0], [0,-12.5],
    [12.5,0], [0,12.5], [-12.5,0], [0,-12.5],
    [12.5,0], [0,12.5],
    [0,0],
  ],
  // A pale surveyor's dawn: a washed-out misty sky over a cold slate-grey
  // canyon, deliberately softer and desaturated than every other look —
  // distinct from Duskline's slate dusk (dark and contrasty) and the polar
  // dawn's saturation.
  look: { tint: 'saturate(.55) brightness(1.1) contrast(.9)', fog: 0xb9c9c4, canyon: { rock: 0x3d444c, cap: 0x6d7680, dark: 0x191d24, light: 0xd6dbd4, crystal: 0x8fe0ff, water: 0x1d242b, streak: 0xe9eae0 } } },
  // Hourglass: the gates rotate on a near-golden step while the envelope
  // pinches in the middle — a narrow ~2.9 m waist at both ends blooming into
  // a 10.5 m middle — so the stick traces a legume/hourglass that is neither a
  // spiral, a ridge nor a switch-back. Unlike Vortex's monotonic collapse and
  // Corona's monotonic growth, the radius pinches at both ends, so the course
  // starts and ends dead centre. 24 gates (1 start + 22 envelope + 1 finish)
  // at a 94 m spacing with the field's fastest cruise speed.
  { name: 'Hourglass', twist: 'fumes', speed: 76, radius: 8, spacing: 94, medals: targets(21.5, 28, 32), points: [
    [0,0],
    [-2.88,-0.31], [2.57,-2.09], [-0.38,3.96], [-3.10,-3.72],
    [5.82,0.49], [-5.23,4.48], [0.56,-7.90], [5.84,6.66], [-9.61,-0.57],
    [7.57,-6.81], [-0.49,10.45], [-7.10,-7.69], [10.17,0.35], [-7.00,6.62],
    [0.19,-8.86], [5.51,5.69], [-6.89,-0.06], [4.14,-4.11], [0.01,4.84],
    [-2.84,-2.79], [3.31,-0.05], [-2.00,2.09],
    [0,0],
  ],
  // A bronze stasis: a desaturated warm parchment sky over a dark umber
  // canyon, the waiting-between-sand hours of an hourglass — deliberately
  // sepia and desaturated rather than saturated amber, jade or violet, and
  // distinct from Compass's silver-slate surveyor's dawn.
  look: { tint: 'saturate(.6) sepia(.28) brightness(1.02)', fog: 0x8a6a4a, canyon: { rock: 0x3d2c22, cap: 0x6a4a36, dark: 0x1a120c, light: 0xe8d0a8, crystal: 0xffc858, water: 0x241a12, streak: 0xf0dfb8 } } },
  // Infinity: the gates trace a figure-eight — a smooth x = sin t, y = sin 2t
  // loop that crosses the centre between the two lobes — so the stick sweeps
  // through two mirrored diamonds per loop: up-over the right lobe, back
  // through the crossing, then up-over the left lobe. Unlike Meridian's
  // smooth crescent, the spirals' monotonic envelopes and Compass's cardinal
  // 90° flicks, the stick crosses itself and sweeps back through the centre
  // twice, so the two loops read as mirrored characters rather than one
  // continuous arc — distinct from every other course's signature. 25 gates
  // (1 start + 23 envelope + 1 finish) at a 94 m spacing with the field's
  // fastest cruise speed.
  { name: 'Infinity', twist: 'drift', speed: 76, radius: 8, spacing: 94, medals: targets(21.5, 28, 32), points: [
    [0,0],
    [3.88,4.25], [7.5,7.36], [10.61,8.5], [12.99,7.36],
    [14.49,4.25], [15,0],
    [14.49,-4.25], [12.99,-7.36], [10.61,-8.5], [7.5,-7.36],
    [3.88,-4.25],
    [0,0],
    [-3.88,4.25], [-7.5,7.36], [-10.61,8.5], [-12.99,7.36],
    [-14.49,4.25], [-15,0],
    [-14.49,-4.25], [-12.99,-7.36], [-10.61,-8.5], [-7.5,-7.36],
    [-3.88,-4.25],
    [0,0],
  ],
  // A double-star mint: a bright saturated teal-mint sky over a cold glass-
  // teal canyon, the double-sun look of a figure-eight — deliberately vivid
  // and crystalline rather than Meridian's muted jade dawn, Lowline's verdant
  // highlands or Vortex's abyssal nightfall.
  look: { tint: 'hue-rotate(132deg) saturate(1.6) brightness(1.04)', fog: 0x1d4a44, canyon: { rock: 0x22333a, cap: 0x4a7a68, dark: 0x101a20, light: 0xa8f0d8, crystal: 0xfff3b0, water: 0x18242c, streak: 0xd9f5e8 } } },
  // Trefoil: the gates trace a three-lobed cloverleaf — r = cos 3t through the
  // lower-left, upper-left and right petals — so the stick sweeps three
  // distinct out-and-back pikes: out over one lobe, back through the centre,
  // out over the next and back, then out over the last and back. Unlike
  // Hourglass's pinched-ends squeeze and Infinity's two mirrored diamond lobes,
  // the stick crosses the centre three times and visits three lobes, each
  // swept at a different angle — a three-pronged spear rather than a crescent,
  // a spiral or a switch-back. 25 gates (1 start + 23 envelope + 1 finish) at a
  // 94 m spacing with the field's fastest cruise speed.
  { name: 'Trefoil', speed: 76, radius: 8, spacing: 94, medals: targets(21.5, 28, 32), points: [
    [0,0],
    [-4.1,-3.14], [-6.75,-6.75], [-7.59,-9.89], [-6.75,-11.69], [-4.77,-11.52],
    [-2.47,-9.22], [-0.67,-5.12],
    [0,0],
    [-0.67,5.12], [-2.47,9.22], [-4.77,11.52], [-6.75,11.69], [-7.59,9.89],
    [-6.75,6.75], [-4.1,3.14],
    [0,0],
    [4.77,-1.98], [9.22,-2.47], [12.37,-1.63], [13.5,0], [12.37,1.63],
    [9.22,2.47], [4.77,1.98],
    [0,0],
  ],
  // A Triple-bloom asterism: a dusty magenta bloom over a plum-glass
  // canyon, the three-pronged stars of a trefoil — deliberately vivid but
  // desaturated rather than Aurora's saturated crimson, Starfall's muted violet
  // or Zenith's golden amber.
  look: { tint: 'hue-rotate(-52deg) saturate(1.35) brightness(1.06)', fog: 0x4a2c5c, canyon: { rock: 0x3d2a4a, cap: 0x8a5a8a, dark: 0x18101f, light: 0xffc4e3, crystal: 0xb0a0ff, water: 0x2a1c38, streak: 0xf5dceb } } },
  // Helix: the gates trace a rising corkscrew — x = 10.5 sin(~1.75 rotations
  // of t) while the envelope climbs steadily from about -8 to +8 — so the
  // stick sweeps a gentle climb through the lower lane into the upper lane,
  // rotating through ~1.6 turns across the gates. Unlike Zenith's
  // alternating-radii coil and Vortex's collapse, the radius is constant and
  // the envelope rises monotonically; like Hourglass and Trefoil it starts
  // and ends dead centre, but the rise keeps the lane read as a helix rather
  // than a coil, a figure-eight or a cloverleaf. 24 gates (1 start + 22
  // envelope + 1 finish) at a 94 m spacing with the field's fastest cruise
  // speed.
  { name: 'Helix', twist: 'gale', speed: 76, radius: 8, spacing: 94, medals: targets(21.5, 28, 32), points: [
    [0,0],
    [4.83,-8.22], [8.58,-7.43], [10.40,-6.65], [9.89,-5.87], [7.17,-5.09], [2.83,-4.30],
    [-2.14,-3.52], [-6.63,-2.74], [-9.63,-1.96], [-10.48,-1.17], [-8.97,-0.39], [-5.46,0.39],
    [-0.72,1.17], [4.18,1.96], [8.14,2.74], [10.28,3.52], [10.11,4.30], [7.67,5.09], [3.52,5.87],
    [-1.43,6.65], [-6.06,7.43], [-9.32,8.22],
    [0,0],
  ],
  // A thin-air crest: a pale, near-white sky with a frosted slate-blue
  // canyon — the thin, washed-out air of the upper lane — deliberately
  // desaturated and pale rather than the rose-gold vividness of Corona or the
  // slate dusk of Duskline.
  look: { tint: 'brightness(1.42) saturate(1.06) contrast(.95)', fog: 0xe9e2d4, canyon: { rock: 0x3f4a5e, cap: 0x7d8aa0, dark: 0x242d3c, light: 0xf0ebdd, crystal: 0x9ff0ff, water: 0x2b3547, streak: 0xf6ecd6 } } },
  // Stairway: the gates zigzag full-width — the stick snaps 21 m between
  // opposite edges every gate — while the envelope climbs steadily from about
  // -8 m to +9 m, so the stick sweeps a steep, stair-stepped climb through the
  // lane rather than a spiral, a ridge or a switch-back. Unlike Duskline's
  // flat alternating sides, the lane rises monotonically the whole way; unlike
  // Highline's narrow ridge and Helix's corkscrew, the sweep is full-width
  // with a near-stepped rise. 24 gates (1 start + 22 envelope + 1 finish) at a
  // 94 m spacing with the field's fastest cruise speed.
  { name: 'Stairway', twist: 'blackout', speed: 76, radius: 8, spacing: 94, medals: targets(21.5, 28, 32), points: [
    [0,0],
    [10.5,-8.18], [-10.5,-7.36], [10.5,-6.55], [-10.5,-5.73], [10.5,-4.91], [-10.5,-4.09],
    [10.5,-3.27], [-10.5,-2.45], [10.5,-1.64], [-10.5,-0.82], [10.5,0], [-10.5,0.82],
    [10.5,1.64], [-10.5,2.45], [10.5,3.27], [-10.5,4.09], [10.5,4.91], [-10.5,5.73],
    [10.5,6.55], [-10.5,7.36], [10.5,8.18], [-10.5,9],
    [0,0],
  ],
  // A midnight slate: a deep indigo-dusk sky over a steel-blue canyon with
  // cyan glass — the thin air of the night climb, deliberately dark and
  // cool rather than the pale surveyor's dawn or the abyssal nightfall.
  look: { tint: 'hue-rotate(-72deg) saturate(.9) brightness(.62)', fog: 0x1a2436, canyon: { rock: 0x1f2a44, cap: 0x3d4f6e, dark: 0x0f1420, light: 0x9fc4e0, crystal: 0x8ef4ff, water: 0x1a2438, streak: 0xa8c8e8 } } },
  // Weave: the gates trace a crossing weave — the lane swings out to the
  // upper-right lobe, dips to the lower centre, rises to the far-left lobe,
  // then crosses the centre mid-course, peaks at the top centre and sweeps the
  // lower-left bottom back to the centre finish. Unlike Compass's 90° cardinal
  // diamond and Infinity's two-lobe figure-eight, the path visits the centre
  // mid-course; unlike Zenith's alternating-radii coil, the lobes are
  // asymmetric — a right lobe and a left lobe at different heights. 25 gates
  // (1 start + 23 envelope + 1 finish) at a 94 m spacing with the field's
  // fastest cruise speed.
  { name: 'Weave', twist: 'gale', speed: 76, radius: 8, spacing: 94, medals: targets(21.5, 28, 32), points: [
    [0,0],
    [6.5,5.66], [11.26,8], [13,5.66], [11.26,0], [6.5,-5.66], [0,-8],
    [-6.5,-5.66], [-11.26,0], [-13,5.66], [-11.26,8], [-6.5,5.66], [0,0],
    [6.5,-5.66], [11.26,-8], [13,-5.66], [11.26,0], [6.5,5.66], [0,8],
    [-6.5,5.66], [-11.26,0], [-13,-5.66], [-11.26,-8], [-6.5,-5.66],
    [0,0],
  ],
  // An emerald tide: a saturated deep-green sky over a glass-teal canyon — the
  // emerald-water colour of the weave — deliberately verdant and lustrous
  // rather than Meridian's muted jade dawn, Infinity's bright double-star mint
  // or Lowline's soft highland green.
  look: { tint: 'hue-rotate(158deg) saturate(1.35) brightness(1.04)', fog: 0x173c34, canyon: { rock: 0x24382e, cap: 0x3f7550, dark: 0x0c1f18, light: 0xa8e0b8, crystal: 0xd9ffe8, water: 0x182e24, streak: 0xc8f0b8 } } },
  // Nova: the gates trace a five-pointed star outline — five apices on a
  // 72-degree step with a valley midway between each — then sweep a second,
  // smaller star rotated a half-step inside the first, and finish dead centre.
  // The path points at five directions like a starburst rather than the three
  // lobes of Trefoil, the four cardinals of Compass or the two-lobed figure
  // of Infinity: a genuine five-pointed asterism, neither spiral nor ridge nor
  // lattice. 22 gates (1 start + 20 envelope + 1 finish) at a 94 m spacing
  // with the field's fastest cruise speed.
  { name: 'Nova', twist: 'drift', speed: 76, radius: 8, spacing: 94, medals: targets(19.5, 26.5, 30), points: [
    [0,0],
    [0,-12.5], [3.29,-4.53], [11.89,-3.86], [5.33,1.73], [7.35,10.11], [0,5.6],
    [-7.35,10.11], [-5.33,1.73], [-11.89,-3.86], [-3.29,-4.53],
    [4.04,-5.56], [2.93,-0.95], [6.54,2.12], [1.81,2.49], [0,6.88], [-1.81,2.49],
    [-6.54,2.12], [-2.93,-0.95], [-4.04,-5.56], [0,-3.08],
    [0,0],
  ],
  // A deep emerald dusk: a saturated, dimmed green sky over a dark glass-
  // green canyon with warm amber starlight crystals — deliberately darker and
  // more saturated than Lowline's pale verdant highlands, Meridian's jade
  // dawn and Weave's luminous emerald tide.
  look: { tint: 'hue-rotate(115deg) saturate(1.5) brightness(.78)', fog: 0x123326, canyon: { rock: 0x1c3527, cap: 0x3d6b4a, dark: 0x0b1a12, light: 0xd9f0c8, crystal: 0xffd071, water: 0x16281d, streak: 0xffe8b0 } } },
  // Nadir: a descending funnel — the lane drops steadily from about +8.5 to
  // -8.5 while the lateral envelope collapses from the full sides at the top
  // to a narrow pinch at the bottom — like plunging down a funnel, neither a
  // spiral, a staircase nor a ridge: the lane falls unrotated and the sweep
  // narrows as it falls, distinct from Stairway's climb and from Vortex's
  // rotating tightening spiral. 22 gates (1 start + 20 envelope + 1 finish)
  // at a 94 m spacing with the field's fastest cruise speed.
  { name: 'Nadir', twist: 'fumes', speed: 76, radius: 8, spacing: 94, medals: targets(19, 25.5, 29.5), points: [
    [0,0],
    [10.5,8.5], [10.09,7.61], [-9.67,6.71], [-9.26,5.82], [-8.84,4.92],
    [8.43,4.03], [8.01,3.13], [-7.6,2.24], [-7.18,1.34], [-6.77,0.45],
    [6.36,-0.45], [5.94,-1.34], [5.53,-2.24], [-5.11,-3.13], [-4.7,-4.03],
    [4.28,-4.92], [3.87,-5.82], [3.45,-6.71], [-3.04,-7.61], [-2.63,-8.5],
    [0,0],
  ],
  // A plunging emerald dusk: a saturated teal-green sky over a steel-blue
  // canyon — the plunging-into-depths look of a funnel — deliberately
  // saturated and teal-tinted rather than Stairway's midnight slate, Vortex's
  // abyssal nightfall or Weave's brighter emerald tide.
  look: { tint: 'hue-rotate(-100deg) saturate(1.45) brightness(1.0)', fog: 0x182748, canyon: { rock: 0x2b3f66, cap: 0x5e7fa8, dark: 0x131c30, light: 0xc4dcf5, crystal: 0xa8f2ff, water: 0x1f2c4a, streak: 0xd6e6ff } } },
  // Apex: a crest-shaped zigzag — the lane rises from about -7 m at the start
  // to a +9 m peak midway, then falls symmetrically back to about -7 m,
  // while the stick snaps full-width (±10.5 m) in irregular 1–4 gate blocks, so
  // the lane reads as a crest rather than a climb, a descent or a ridge: long
  // sustained sweeps through the valley to either side of the peak, distinct
  // from Stairway's steep steady climb (per-gate snaps), from Nadir's falling
  // narrowing sweep and from the narrow ridges of Highline/Lowline. 22 gates
  // (1 start + 20 envelope + 1 finish) at a 94 m spacing with the field's
  // fastest cruise speed.
  { name: 'Apex', twist: 'fumes', speed: 76, radius: 8, spacing: 94, medals: targets(18.5, 25, 29), points: [
    [0,0],
    [10.5,-4.5], [10.5,-2.06], [10.5,0.26], [10.5,2.41],
    [-10.5,4.31], [-10.5,5.94],
    [10.5,7.25], [10.5,8.21], [10.5,8.81],
    [-10.5,9.0], [-10.5,8.81], [-10.5,8.21],
    [10.5,7.25], [10.5,5.94],
    [-10.5,4.31], [-10.5,2.41], [-10.5,0.26],
    [10.5,-2.06],
    [-10.5,-4.5], [-10.5,-7.0],
    [0,0],
  ],
  // A rose-alpenglow summit: a luminous, vivid violet-blue sky over a warm
  // dusty-plum canyon with peach lamplight — the cresting dawn of a peak,
  // deliberately rosy and luminous rather than the midnight slate of Stairway,
  // the plunging teal of Nadir or the rose-gold glare of Corona.
  look: { tint: 'hue-rotate(-58deg) saturate(1.5) brightness(1.12)', fog: 0x2a3355, canyon: { rock: 0x2e2440, cap: 0x8a5f8c, dark: 0x140d20, light: 0xffd9b8, crystal: 0xaef2ff, water: 0x1c1530, streak: 0xffe0c0 } } },
  // Moiré: the gates trace a 3:2 Lissajous — three horizontal lobes over two
  // vertical ones — so the stick sweeps a dense lattice of small, frequent
  // flicks rather than one smooth arc: the path passes the vertical centre
  // axis at four gates (start, two passes and the finish). Distinct from
  // Infinity's 1:2 figure-eight (two mirrored lobes), Compass's four
  // cardinal flicks, Trefoil's three petals and Nova's five-point star.
  // 22 gates (1 start + 20 envelope + 1 finish) at a 94 m spacing with the
  // field's fastest cruise speed.
  { name: 'Moiré', twist: 'blackout', speed: 76, radius: 8, spacing: 94, medals: targets(18.5, 25, 29), points: [
    [0,0],
    [9.38,5.07], [11.70,8.38], [5.21,8.77], [-5.21,6.12],
    [-11.70,1.34], [-9.38,-3.90], [0,-7.79], [9.38,-8.97],
    [11.70,-7.04], [5.21,-2.65], [-5.21,2.65], [-11.70,7.04],
    [-9.38,8.97], [0,7.79], [9.38,3.90], [11.70,-1.34],
    [5.21,-6.12], [-5.21,-8.77], [-11.70,-8.38], [-9.38,-5.07],
    [0,0],
  ],
  // An indigo-glass nocturne: a dark, steep-contrast sky over a cold plum
  // canyon with brass lamplight and copper glass — the night interference
  // pattern of a moiré, deliberately moodier than Vortex's abyssal nightfall
  // (a hue-shifted indigo) and Stairway's midnight slate (a steel-blue night),
  // and still the base sky's own violet-peach hues rather than a color rotation.
  look: { tint: 'brightness(.6) contrast(1.26) saturate(.78)', fog: 0x241c34, canyon: { rock: 0x2c2436, cap: 0x51445e, dark: 0x14101c, light: 0xeec27e, crystal: 0xff9e64, water: 0x1c1626, streak: 0xdcc8de } } },
  // Twin Peaks: the lane rises twice — a first crest, a dip back down into
  // a valley, then a higher second crest — so the stick sweeps two out-and-back
  // peaks with a settle between them, like plunging up the lower valley to a
  // first ridge-line, back down into the notch, and up again to the summit.
  // Distinct from Apex's single symmetric crest (one peak, one ramp), Stairway's
  // monotonic climb, Nadir's falling funnel and Highline/Lowline's narrow
  // envelopes, and from Compass/Weave's centre-crossing paths: the lane falls
  // only at the end, the two peaks are separated by a dip that stays well above
  // the start, and the sweep keeps its full-width stick snaps in 1–4 gate blocks.
  // 22 gates (1 start + 20 envelope + 1 finish) at a 94 m spacing with the
  // field's fastest cruise speed.
  { name: 'Twin Peaks', twist: 'fumes', speed: 76, radius: 8, spacing: 94, medals: targets(18.5, 25, 29), points: [
    [0,0],
    [10.5,-4.5], [10.5,-2.06], [10.5,0.26], [10.5,2.41],
    [-10.5,3.85], [-10.5,5.37], [-10.5,6.71],
    [10.5,4.92], [10.5,3.66], [-10.5,3.00], [-10.5,3.66],
    [-10.5,4.92], [-10.5,6.28], [-10.5,7.36], [-10.5,8.18], [10.5,8.71], [10.5,8.81],
    [-10.5,6.17], [-10.5,3.66], [10.5,0.26],
    [0,0],
  ],
  // A twin-beacon alpenglow: a warm, saturated apricot alpenglow sky over
  // a cold dark plum canyon with copper-capped spires and amber lamplight —
  // the warm, two-summit ridge of the course, deliberately brighter and more
  // saturated than Zenith's golden-hour amber (a deeper, single-summit glow)
  // and distinct from both Apex's rosy rose-alpenglow and the thin pale
  // air of Helix's crest.
  look: { tint: 'hue-rotate(24deg) saturate(1.55) brightness(1.18)', fog: 0x53314a, canyon: { rock: 0x2c2033, cap: 0xe0854c, dark: 0x18101c, light: 0xffc27e, crystal: 0xfff0b8, water: 0x241a2e, streak: 0xffe0ae } } },
  // Trident: a 1:3 Lissajous — x = 12.5 sin t (one sideways lobe, right then
  // left) while y = 8.5 sin 3t (three vertical ripples spread evenly over the
  // same sweep) — so the stick sweeps a single wide right-to-left lobe that
  // ripples three times vertically rather than the flat chase of Infinity's
  // 1:2 figure-eight or Moiré's 3:2 lattice: one sideways lobe with three
  // prongs, not three sideways lobes with two ripples. Unlike Zenith's
  // tightening coil and Helix's rising corkscrew, the lane never settles
  // into a monotonic slope — it sweeps one lobe and ripples three times on
  // the way, settling dead centre. 22 gates (1 start + 20 envelope + 1 finish)
  // at a 94 m spacing with the field's fastest cruise speed.
  { name: 'Trident', twist: 'fumes', speed: 76, radius: 8, spacing: 94, medals: targets(18.5, 25, 29), points: [
    [0,0],
    [3.68,6.65], [7.04,8.29], [9.77,3.69], [11.64,-3.69], [12.47,-8.29],
    [12.19,-6.65], [10.83,0], [8.50,6.65], [5.42,8.29], [1.86,3.69],
    [-1.86,-3.69], [-5.42,-8.29], [-8.50,-6.65], [-10.83,0], [-12.19,6.65],
    [-12.47,8.29], [-11.64,3.69], [-9.77,-3.69], [-7.04,-8.29], [-3.68,-6.65],
    [0,0],
  ],
  // A plunging teal-aurora nocturne: a cold, saturated teal-mint storm sky over
  // a charcoal-glass canyon with white-icy spire caps, lavender lamplight and
  // electric cyan glass — the three-prong beacon look of the course, deliberately
  // electric and brighter than the past abyssal nightfalls (Vortex, Stairway)
  // and cooler than the emerald tide of Weave. Distinct from the warm amber
  // twin-beacon alpenglow of Twin Peaks and the rose-alpenglow summit of Apex.
  look: { tint: 'hue-rotate(-84deg) saturate(1.7) brightness(1.02)', fog: 0x241d38, canyon: { rock: 0x352e52, cap: 0xd8d4e8, dark: 0x14101f, light: 0xcfe8ff, crystal: 0x6fffe8, water: 0x1e1a33, streak: 0xe8f0ff } } },
  // Horseshoe: an open ring — the lane arcs a near-complete circle at a
  // constant 11.2 m radius, sweeping through 330 degrees from the right edge
  // over the top, around the left and back to the right, leaving a 30
  // degree opening at the right and never settling into a monotonic slope.
  // Unlike Vortex's monotonic collapse and Corona's monotonic growth, the
  // radius holds constant; unlike Zenith's alternating-radii coil and
  // Helix's rising corkscrew, the lane is a flat circumnavigation. The stick
  // traces one unbroken ring that only dips in and out at the start and the
  // finish. 22 gates (1 start + 20 envelope + 1 finish) at a 94 m spacing
  // with the field's fastest cruise speed.
  { name: 'Horseshoe', speed: 76, radius: 8, spacing: 94, medals: targets(18.5, 25, 29), points: [
    [0,0],
    [10.82, 2.90], [9.46, 6.00], [7.24, 8.55], [4.36, 10.32], [1.08, 11.15],
    [-2.30, 10.96], [-5.47, 9.78], [-8.13, 7.70], [-10.06, 4.92], [-11.07, 1.69],
    [-11.07, -1.69], [-10.06, -4.92], [-8.13, -7.70], [-5.47, -9.78], [-2.30, -10.96],
    [1.08, -11.15], [4.36, -10.32], [7.24, -8.55], [9.46, -6.00], [10.82, -2.90],
    [0,0],
  ],
  // An olive-gold aperture: a warm, saturated jade-gold midday sky over a
  // muted khaki rock canyon with honey-capped spires, cream lamplight and mint
  // glass — the wide-open ring's open sky — deliberately mid-bright and
  // verdant-warm rather than Zenith's golden-hour amber, Lowline's verdant
  // dawn or Weave's luminous emerald tide, and distinct from every blue/teal
  // night look in the catalogue.
  look: { tint: 'hue-rotate(70deg) saturate(1.45) brightness(1.05)', fog: 0x2e4026, canyon: { rock: 0x4a5230, cap: 0xc9a85e, dark: 0x1f2414, light: 0xf2e0a0, crystal: 0xaef2c8, water: 0x2a331c, streak: 0xf6ecc8 } } },
  // Quadfoil: a four-petal rose — the lane traces r = 11.4 sin(2t) with
  // the petals aimed at the four diagonals (NE, SE, SW, NW) instead of the
  // cardinals — so the stick sweeps four out-and-back pikes, each returning
  // through the centre between petals. Unlike Trefoil's three petals at 120°
  // spacing and Nova's five apices (a starburst), the lobes are at 90°
  // spacing on the diagonals; unlike Compass's cardinal-point chords, the
  // path sweeps through the centre rather than cutting chords across the
  // quadrants. 22 gates (1 start + 20 envelope + 1 finish) at a 94 m spacing
  // with the field's fastest cruise speed.
  { name: 'Quadfoil', twist: 'fumes', speed: 76, radius: 8, spacing: 94, medals: targets(18.5, 25, 29), points: [
    [0,0],
    [3.48, 0.55], [8.22, 4.19], [8.06, 8.06], [4.19, 8.22], [0.55, 3.48],
    [0.55, -3.48], [4.19, -8.22], [8.06, -8.06], [8.22, -4.19], [3.48, -0.55],
    [-3.48, -0.55], [-8.22, -4.19], [-8.06, -8.06], [-4.19, -8.22], [-0.55, -3.48],
    [-0.55, 3.48], [-4.19, 8.22], [-8.06, 8.06], [-8.22, 4.19], [-3.48, 0.55],
    [0,0],
  ],
  // A petal dusk: a warm, luminous rose-gold bloom over a dusty plum-mauve
  // canyon with peach lamplight and cream-pink glass — the four-petal clover
  // look of the course, deliberately rosy and luminous rather than Aurora's
  // deeper crimson dusk (a redder, darker bloom), the warmer apricot of Twin
  // Peaks or the dusty plum of Apex, and distinct from every slate, night and
  // verdant look in the catalogue.
  look: { tint: 'hue-rotate(-18deg) saturate(1.35) brightness(1.13)', fog: 0x63324a, canyon: { rock: 0x4a2c42, cap: 0xcf7a8a, dark: 0x22121f, light: 0xffc9a8, crystal: 0xffe0d0, water: 0x2c1e2c, streak: 0xffe0d0 } } },
  // Heartbeat: the lane traces a breathing ring — the gates sweep a full circle
  // at a steady rotation while the radius swells from a narrow 3.3 m waist to a
  // 10.7 m bloom three times across the course, so the stick traces one smooth
  // ring that pulses like a heartbeat rather than coiling, tapering, diving
  // or climbing. Unlike Horseshoe's constant-radius open ring and Vortex's
  // collapse and Corona's growth, the radius is the feature, not the
  // rotation; unlike Zenith's alternating-radii coil the swell is a steady
  // smooth sinusoid, and unlike Hourglass's pinched-middle squeeze the waists
  // land mid-course and at both ends, never as one pinch at the start.
  // 22 gates (1 start + 20 envelope + 1 finish) at a 94 m spacing with the
  // field's fastest cruise speed.
  { name: 'Heartbeat', twist: 'blackout', speed: 76, radius: 8, spacing: 94, medals: targets(18.5, 25, 29), points: [
    [0,0],
    [2.40, 2.23], [0.37, 5.24], [-5.49, 6.80], [-10.62, 1.51], [-7.78, -5.42],
    [-1.29, -5.97], [1.79, -3.00], [3.76, -1.09], [6.25, 3.15], [3.50, 9.46],
    [-4.05, 9.69], [-7.20, 3.25], [-4.28, -1.44], [-1.56, -2.88], [1.32, -5.09],
    [7.38, -4.69], [10.54, 1.96], [5.64, 7.63], [-0.69, 6.06], [-2.65, 2.27],
    [0,0],
  ],
  // An obsidian pulse: a near-black ember-amber sky over a dark glass-obsidian
  // canyon with incandescent gold lamplight, copper spire caps and amber glass —
  // the heartbeat glowing in the dark — deliberately darker and moodier than
  // every past night look (Vortex's abyssal indigo, Stairway's midnight slate,
  // Moiré's indigo-glass nocturne, Trident's teal aurora), warmer and more
  // saturated than Zenith's bright golden hour, and distinct from every
  // verdant, slate and dusk look in the catalogue.
  look: { tint: 'hue-rotate(42deg) saturate(1.7) brightness(.62) contrast(1.18)', fog: 0x3a2418, canyon: { rock: 0x2c1e22, cap: 0xe3a44e, dark: 0x100b09, light: 0xffd98c, crystal: 0xffc858, water: 0x181008, streak: 0xf0d0a0 } } },
  // Reticle: the lane traces a cardinal plus — the stick sweeps out through
  // the right, up, left and down pikes and back through the dead-centre pass
  // between each, so the stick reads as a crosshair rather than any spiral,
  // ring, ridge or crest. Unlike Quadfoil's four petals on the diagonals,
  // the pikes aim at the cardinal points; unlike Compass's cardinal chords
  // that cut across the quadrants, the path passes dead centre between
  // pikes; unlike Trefoil's three 120-degree pikes, the path is four
  // orthogonal pikes. 22 gates (1 start + 20 envelope + 1 finish) at a 94 m
  // spacing with the field's fastest cruise speed.
  { name: 'Reticle', twist: 'drift', speed: 76, radius: 8, spacing: 94, medals: targets(18.5, 25, 29), points: [
    [0,0],
    [6.25, 0], [12.5, 0], [6.25, 0], [2.5, 0], [0, 0],
    [0, 6.25], [0, 12.5], [0, 6.25], [0, 2.5], [0, 0],
    [-6.25, 0], [-12.5, 0], [-6.25, 0], [-2.5, 0], [0, 0],
    [0, -6.25], [0, -12.5], [0, -6.25], [0, -2.5], [0, 0],
    [0, 0],
  ],
  // A cold indigo dawn: a luminous deep-indigo-blue sky over a dark
  // slate-indigo canyon with lavender-steel-capped spires, cool silver-blue
  // lamplight and icy cyan glass — the crosshair in the cold dawn — deliberately
  // more saturated and luminous than Starfall's muted violet and Duskline's
  // slate dusk, and distinct from the warm silver-blue polar dawn of Highline
  // and every dark night look (Vortex, Stairway, Moiré, Trident, Heartbeat).
  look: { tint: 'hue-rotate(-48deg) saturate(1.42) brightness(1.02)', fog: 0x3d4470, canyon: { rock: 0x252a4a, cap: 0x6f74a8, dark: 0x12142a, light: 0xd4daf2, crystal: 0xaef2ff, water: 0x1a1f38, streak: 0xdde2ff } } },
  // Octave: the lane traces an eight-pointed star outline — eight apices on
  // a 45-degree step with a tight 5.0 m valley midway between each — so the
  // stick traces a genuine eight-pointed asterism rather than the three
  // petals of Trefoil, the four diagonal petals of Quadfoil, the four
  // cardinal pikes of Reticle or Nova's stacked five-point stars: a single
  // clean outline with every 45-degree turn a full 45-degree sweep, and no
  // dead-centre gate mid-course. Unlike every other course, the valleys hold
  // a waist, so the stick whips between apices rather than sweeping a smooth
  // arc. 18 gates (1 start + 16 envelope + 1 finish) at a 94 m spacing with
  // the field's fastest cruise speed.
  { name: 'Octave', twist: 'drift', speed: 76, radius: 8, spacing: 94, medals: targets(16.5, 21, 26), points: [
    [0,0],
    [12.5, 0], [4.62, 1.91], [8.84, 8.84], [1.91, 4.62], [0, 12.5], [-1.91, 4.62],
    [-8.84, 8.84], [-4.62, 1.91], [-12.5, 0], [-4.62, -1.91], [-8.84, -8.84],
    [-1.91, -4.62], [0, -12.5], [1.91, -4.62], [8.84, -8.84], [4.62, -1.91],
    [0,0],
  ],
  // An aurora emerald: a deep emerald-teal storm sky over a dark indigo-violet
  // canyon with mint ice-glass spires, silver lamplight and pale silver streaks
  // — the eight-pointed star lit by the northern lights — deliberately verdant
  // and saturated rather than Weave's luminous emerald tide, Highline's soft
  // verdant highlands, Meridian's jade dawn or Stairway's midnight slate.
  look: { tint: 'hue-rotate(-135deg) saturate(1.12) brightness(.78)', fog: 0x2a1f45, canyon: { rock: 0x281f45, cap: 0x7a68a8, dark: 0x100b22, light: 0xe0ccf0, crystal: 0xaef2e0, water: 0x1c1532, streak: 0xecd9f5 } } },
  // Serpent: the lane sweeps a long, smooth side-to-side wave — just under
  // three full oscillations across the full ±12.5 m envelope while the lane
  // rides a gentle arc ridge (rising to a 3.0 m crest at mid-course and
  // settling back to the centre line at the finish) — so the stick traces a
  // slithering wave rather than a snap-zigzag, a spiral, a crescent or a
  // ridge. Unlike
  // Stairway's steep climb with per-gate snaps, Highline/Lowline's narrow
  // envelopes, Meridian's single smooth crescent and Weave's criss-cross
  // lattice, the oscillation is one unbroken smooth wave run dead centre of
  // the envelope with the vertical ripple small and symmetric. 25 gates
  // (1 start + 23 envelope + 1 finish) at a 94 m spacing with the field's
  // fastest cruise speed.
  { name: 'Serpent', twist: 'blackout', speed: 76, radius: 8, spacing: 94, medals: targets(21.5, 28.0, 32.0), points: [
    [0,0],
    [8.84,0.39], [12.50,0.78], [8.84,1.15], [0.00,1.50], [-8.84,1.83], [-12.50,2.12], [-8.84,2.38], [0.00,2.60], [8.84,2.77], [12.50,2.90], [8.84,2.97],
    [0.00,3.00], [-8.84,2.97], [-12.50,2.90], [-8.84,2.77], [0.00,2.60], [8.84,2.38], [12.50,2.12], [8.84,1.83], [0.00,1.50], [-8.84,1.15], [-12.50,0.78], [-8.84,0.39],
    [0,0],
  ],
  // A dusk-sand serpent: a deep teal-navy sky over a charcoal-slate canyon
  // with warm amber lamplight, hot ember crystals and pale sand streaks — the
  // slither across the dry desert — deliberately inky and cool rather than
  // Octave's saturated aurora emerald, Highline's silver polar dawn, Helix's
  // pale thin-air crest or Heartbeat's ember-amber obsidian dusk.
  look: { tint: 'hue-rotate(-64deg) saturate(1.1) brightness(.62)', fog: 0x16323a, canyon: { rock: 0x1f2a2e, cap: 0x3d5a5e, dark: 0x0d1215, light: 0xf0d9b0, crystal: 0xffd071, water: 0x131c20, streak: 0xe6d9c2 } } },
  // Orbit: the lane ramps out from the centre and sweeps a wide ellipse — a
  // roughly 312-degree out-and-back circumnavigation with no snaps,
  // just one smooth continuous lap — then ramps back to the centre finish —
  // so the stick traces one unbroken elliptical ring rather than a spiral,
  // a ridge, a lattice or a snap-zigzag. Unlike Horseshoe's flat 330° circle
  // and Heartbeat's pulsing ring, the lap holds a fixed wide ellipse (a 12.5 m
  // half-width x 7.5 m half-height), and unlike Meridian's single smooth
  // crescent and Serpent's smooth side-to-side wave the lane returns to its
  // own centre line before the finish. 25 gates (1 start + 23 envelope + 1
  // finish) at a 94 m spacing with the field's fastest cruise speed.
  { name: 'Orbit', twist: 'blackout', speed: 76, radius: 8, spacing: 94, medals: targets(21.5, 28.0, 32.0), points: [
    [0,0],
    [2.3,0.60], [4.9,1.20], [7.7,1.90],
    [11.41,3.06], [9.06,5.17], [5.67,6.69], [1.62,7.44], [-2.61,7.34], [-6.54,6.39],
    [-9.72,4.72], [-11.78,2.50], [-12.50,0], [-11.78,-2.50], [-9.72,-4.72],
    [-6.54,-6.39], [-2.61,-7.34], [1.62,-7.44], [5.67,-6.69], [9.06,-5.17], [11.41,-3.06],
    [9.60,-2.25], [6.00,-1.45], [2.90,-0.65],
    [0,0],
  ],
  // An icy total eclipse: a cold teal-indigo sky over a near-black charcoal
  // canyon with silver-blue spire caps, icy teal lamplight and pale ice-glass —
  // the ring of light around the dark disc — deliberately darker and colder
  // than every past night look (Vortex's abyssal indigo, Stairway's midnight
  // slate, Moiré's indigo-glass nocturne, Heartbeat's ember-amber obsidian
  // and Serpent's dusk-sand teal-navy) and distinct from every warm, verdant,
  // rose and silver-blue look in the catalogue.
  look: { tint: 'hue-rotate(-86deg) saturate(1.25) brightness(.58)', fog: 0x16202e, canyon: { rock: 0x1e2738, cap: 0x8a9cb4, dark: 0x0e1218, light: 0xa9d3ee, crystal: 0xa8ffe8, water: 0x16202e, streak: 0xd4e4f5 } } },
  // Swell: the lane swells from a 2.5 m narrow ripple into a full 12.5 m
  // side-to-side wave — the envelope broadens monotonically across the course
  // as the flight runs, so it is a single crescendo rather than a flat wave —
  // so the stick traces one broadening wave rather than a spiral, a ridge, a
  // lattice or a snap-zigzag. Unlike Serpent's uniform-amplitude smooth wave,
  // the swing thickens as the flight runs; unlike Vortex's shrinking spiral
  // and Corona's growing ring the wave is one flat swell with no rotation and
  // no ring, just a line that broadens as it runs. The lane holds a small
  // symmetric crest (a gentle 1.6 m rise at mid-course), starts pinned dead
  // centre, and ends at the full left extreme — a full-width flick back to
  // the centre finish. Unlike Orbit's ramp-out wide ellipse and Helix's rising
  // corkscrew, the lane never settles off-centre; unlike Aurora's lunging
  // clusters the lane never stops sweeping. 25 gates (1 start + 23 envelope +
  // 1 finish) at a 94 m spacing with the field's fastest cruise speed.
  { name: 'Swell', twist: 'gale', speed: 76, radius: 8, spacing: 94, medals: targets(21.5, 28.0, 32.0), points: [
    [0,0],
    [2.00,0.22], [3.36,0.43], [2.95,0.64],
    [0.58,0.83], [-2.70,1.01], [-5.00,1.17],
    [-4.74,1.31], [-1.61,1.42], [2.95,1.51],
    [6.45,1.57], [6.68,1.60], [3.07,1.60],
    [-2.73,1.57], [-7.62,1.51], [-8.69,1.42],
    [-4.91,1.31], [2.01,1.17], [8.44,1.01],
    [10.66,0.83], [7.07,0.64], [-0.79,0.43],
    [-8.82,0.22], [-12.50,0.00],
    [0,0],
  ],
  // An aquatic lagoon dusk: a luminous green-teal sky over a dark glass-teal
  // canyon with mint spire caps, silver lamplight and bright cyan glass — the
  // gathering swell at a coast — deliberately saturated and shimmering rather
  // than Serpent's inky dusk-sand teal-navy, Octave's violet aurora emerald,
  // Weave's luminous emerald tide or Quadfoil's rose petal dusk, and distinct
  // from the jade dawn of Meridian, the midnight slate of Stairway and every
  // warm, slate and slate-blue look in the catalogue.
  look: { tint: 'hue-rotate(212deg) saturate(1.32) brightness(1.04)', fog: 0x17404b, canyon: { rock: 0x27424c, cap: 0x5a9081, dark: 0x101f27, light: 0xd0f0e2, crystal: 0xaef5ff, water: 0x14303b, streak: 0xd8f2e8 } } },
  // Plunge: the lane spirals on a constant radius while the envelope falls — a
  // descending corkscrew through just under three full rotations, from about +8
  // m to about -8 m — so the stick traces one smooth helix that descends instead
  // of climbing. Unlike Helix's rising corkscrew, the lane falls monotonically;
  // unlike Nadir's falling funnel, the sweep holds a constant 11.5 m radius
  // rather than pinching to a narrow waist; unlike Stairway's stepped climb and
  // Apex's crest, the lane never snaps and never crests; unlike Vortex's
  // shrinking spiral the radius never shrinks. 25 gates (1 start + 23 envelope +
  // 1 finish) at a 94 m spacing with the field's fastest cruise speed.
  { name: 'Plunge', twist: 'blackout', speed: 76, radius: 8, spacing: 94, medals: targets(21.5, 28.0, 32.0), points: [
    [0,0],
    [0.00,8.00], [8.13,7.27], [11.50,6.55], [8.13,5.82], [0.00,5.09], [-8.13,4.36],
    [-11.50,3.64], [-8.13,2.91], [0.00,2.18], [8.13,1.45], [11.50,0.73], [8.13,0.00],
    [0.00,-0.73], [-8.13,-1.45], [-11.50,-2.18], [-8.13,-2.91], [0.00,-3.64], [8.13,-4.36],
    [11.50,-5.09], [8.13,-5.82], [0.00,-6.55], [-8.13,-7.27], [-11.50,-8.00],
    [0,0],
  ],
  // A plunging trench: a near-black teal-abyss sky over a cold abyssal canyon
  // with pale mint spire caps, stark teal lamplight and pale ice-glass — the
  // descent into the deep — deliberately darker and more desaturated than every
  // past teal look (Weave's luminous emerald tide, Swell's luminous lagoon dusk
  // and Meridian's jade dawn), distinct from Vortex's abyssal indigo, Stairway's
  // midnight slate, Moiré's indigo-glass nocturne, Heartbeat's ember-amber
  // obsidian and Orbit's icy total eclipse.
  look: { tint: 'hue-rotate(150deg) saturate(.55) brightness(.5) contrast(1.14)', fog: 0x0d1a20, canyon: { rock: 0x182028, cap: 0x2e4a4a, dark: 0x0a0f14, light: 0x7fe0d0, crystal: 0xa8ffe8, water: 0x0f1a20, streak: 0xd0f2e8 } } },
  // Tornado: the lane swirls on a steady rotation while the envelope falls —
  // a descending corkscrew whose radius shrinks from an 11.5 m ring at the top
  // to a 3.0 m pinch at the base, so the stick traces a falling, tightening
  // funnel rather than a flat descend, a rising corkscrew or a flat-sweep
  // funnel. Unlike Plunge's constant-radius descend and Nadir's narrowing
  // flat funnel, the radius shrinks monotonically as the lane falls, so the
  // gates cluster into a tight knot at the base; unlike Vortex's tightening
  // spiral the radius shrinks while the lane falls monotonically, and unlike
  // Helix's rising corkscrew the lane never rises. 25 gates (1 start +
  // 23 envelope + 1 finish) at a 94 m spacing with the field's fastest cruise
  // speed.
  { name: 'Tornado', twist: 'gale', speed: 76, radius: 8, spacing: 94, medals: targets(21.5, 28.0, 32.0), points: [
    [0,0],
    [7.88,7.33], [10.79,6.67], [7.38,6.00], [0.00,5.33], [-6.88,4.67],
    [-9.37,4.00], [-6.38,3.33], [0.00,2.67], [5.88,2.00], [7.96,1.33],
    [5.38,0.67], [0.00,0.00], [-4.88,-0.67], [-6.54,-1.33], [-4.38,-2.00],
    [0.00,-2.67], [3.87,-3.33], [5.13,-4.00], [3.37,-4.67], [0.00,-5.33],
    [-2.87,-6.00], [-3.71,-6.67], [-2.37,-7.33],
    [0,0],
  ],
  // A storm-shadow vortex: a near-black violet storm sky over a cold
  // slate-charcoal canyon with electric-teal glass and pale silver-blue
  // lamplight — the eye of the funnel — deliberately desaturated and stark
  // rather than amber, teal or verdant, and distinct from Moiré's brass-copper
  // indigo nocturne, Vortex's abyssal indigo and Plunge's teal trench.
  look: { tint: 'contrast(1.3) brightness(.72) saturate(.68) hue-rotate(-12deg)', fog: 0x1e1a2c, canyon: { rock: 0x262334, cap: 0x453f5c, dark: 0x110f18, light: 0xbcc2e0, crystal: 0x6fffe8, water: 0x17141f, streak: 0xe0d8ee } } },
  // Pendulum: the lane sweeps side to side with a steadily decaying amplitude —
  // a pendulum losing energy — flat and level throughout while the stick traces
  // a big 12.5 m swing that tapers to a 2.5 m wiggle over two-and-a-half full
  // oscillations, so it is neither a wave nor a ridge nor a spiral but a flat
  // damped swing. Unlike Serpent's constant-amplitude side-to-side wave and
  // Swell's broadening swing, the envelope shrinks monotonically as the flight
  // runs; unlike Vortex's collapse and Plunge's funnel, the lane never dips or
  // rotates and holds a perfectly flat lane; unlike Lowline's wide lateral sweep
  // the sweep is not one steady glide but a sequence of decaying swings —
  // the stick widens and tapers twice-and-a-half across the course. 25 gates
  // (1 start + 23 envelope + 1 finish) at a 94 m spacing with the field's
  // fastest cruise speed.
  { name: 'Pendulum', twist: 'drift', speed: 76, radius: 8, spacing: 94, medals: targets(21.5, 28.0, 32.0), points: [
    [0,0],
    [7.36,0], [11.27,0], [10.39,0], [5.42,0], [-1.36,0], [-7.07,0],
    [-9.50,0], [-7.94,0], [-3.35,0], [2.16,0], [6.28,0], [7.50,0],
    [5.62,0], [1.73,0], [-2.39,0], [-5.05,0], [-5.37,0], [-3.54,0],
    [-0.60,0], [2.08,0], [3.46,0], [3.22,0], [1.78,0],
    [0,0],
  ],
  // A brass pendulum room: a muted deep-teal-glass sky over a dark glass-
  // teal canyon with brass spire caps, warm cream lamplight and mint glass —
  // the swinging weight in still air — deliberately mid-bright and muted
  // rather than saturated or verdant, distinct from Weave's luminous emerald
  // tide, Lowline's verdant highlands, Plunge's near-black teal trench and
  // Serpent's inky dusk-sand teal-navy.
  look: { tint: 'hue-rotate(155deg) saturate(.98) brightness(.74) contrast(1.08)', fog: 0x14323a, canyon: { rock: 0x1f2e2e, cap: 0xd4b06a, dark: 0x0e1616, light: 0xf0deb0, crystal: 0xbef2d8, water: 0x142428, streak: 0xdfc99e } } },
  // Tide: the lane swells on a flat line — a lateral wave whose envelope grows
  // from a narrow ripple to a 12.2 m swing as the flight runs, then shrinks
  // back to a ripple at the finish, so the stick traces a broadening-then-
  // narrowing crescendo rather than one steady swing or one flat glide. Unlike
  // Swell's monotonic broadening wave, Pendulum's monotonic decay and Serpent's
  // constant-amplitude wave, the sweep thickens and then thins; unlike Helix's
  // corkscrew and Heartbeat's pulsing ring, the lane never rotates or dips.
  // 25 gates (1 start + 23 envelope + 1 finish) at a 94 m spacing with a
  // 74 m/s cruise speed, and the breathing ring — each gate's window swells
  // and shrinks on its own rhythm, so the sweep is the easy part and the
  // judgement window is the fight.
  { name: 'Tide', twist: 'pulse', speed: 74, radius: 8, spacing: 94, medals: targets(22.0, 28.5, 33.0), points: [
    [0,0],
    [3.46,0], [5.51,0], [2.2,0], [-4.87,0], [-9.33,0], [-6.01,0],
    [3.4,0], [11.08,0], [9.83,0], [0,0], [-10.3,0], [-12.17,0],
    [-3.93,0], [7.35,0], [12.15,0], [6.85,0], [-3.4,0], [-9.73,0],
    [-7.55,0], [0,0], [5.76,0], [5.51,0], [1.32,0],
    [0,0],
  ],
  // A phosphorescent beacon: a deep, vivid teal-indigo night sky over a
  // charcoal-glass canyon with bright mint spire caps — the breathing ring —
  // deliberately dark and vivid rather than Plunge's desaturated teal trench
  // (150°, saturate .55), Pendulum's muted brass teal-glass room, Swell's
  // luminous lagoon dusk or Weave's bright emerald tide, and distinct from
  // every warm, slate and ember look in the catalogue.
  look: { tint: 'hue-rotate(150deg) saturate(1.28) brightness(.58) contrast(1.14)', fog: 0x182832, canyon: { rock: 0x1e2c33, cap: 0x4be8c2, dark: 0x0c1216, light: 0xbff0dc, crystal: 0xa8ffe0, water: 0x131e24, streak: 0xd8f0e2 } } },
  // Undertow: the lane seesaws — the gates step between +7.6 and -7.6 m in
  // three-gate blocks while the lateral sweep eases forward on a single broad
  // lobe — so the stick holds a smooth sideways glide and snaps high or low
  // on a steady rhythm. Unlike Stairway's per-gate x snaps and Twin Peaks'
  // two crests, the lane rides a constant-amplitude seesaw that starts and
  // ends flat centre; unlike Meridian's smooth crescent it never arcs; unlike
  // Serpent's and Swell's broad waves it never swells — it just seesaws.
  // 25 gates (1 start + 23 envelope + 1 finish) at a 94 m spacing with the
  // field's fastest cruise speed, and the surge twist: the lane's pace rises
  // and falls underneath the seesaw.
  { name: 'Undertow', twist: 'surge', speed: 74, radius: 8, spacing: 94, medals: targets(22.5, 29.5, 34.5), points: [
    [0,0],
    [1.19,7.6], [2.36,7.6], [3.5,7.6], [4.58,-7.6], [5.58,-7.6], [6.5,-7.6],
    [7.32,7.6], [8.02,7.6], [8.6,7.6], [9.04,-7.6], [9.33,-7.6], [9.48,-7.6],
    [9.48,7.6], [9.33,7.6], [9.04,7.6], [8.6,-7.6], [8.02,-7.6], [7.32,-7.6],
    [6.5,7.6], [5.58,7.6], [4.58,7.6], [3.5,-7.6], [2.36,-7.6],
    [0,0],
  ],
  // A flare: a hot, contrasty sunrise over a near-black basalt canyon with
  // white-hot slab caps, cream lamplight and mint glass — the stacked-slab
  // wave front in the making. Deliberately hotter and darker than every
  // ember and amber look (Zenith's golden amber, Heartbeat's obsidian pulse,
  // Twin Peaks' twin-beacon alpenglow), distinct from every slate, teal,
  // verdant and night look in the catalogue.
  look: { tint: 'hue-rotate(-14deg) saturate(1.75) brightness(1.1) contrast(1.12)', fog: 0x6b2f16, canyon: { rock: 0x241612, cap: 0xf2e0c0, dark: 0x100a06, light: 0xffffdf, crystal: 0xa8ffe8, water: 0x1a100a, streak: 0xffe8c8 } } },
  // Flipside: the lane traces a dense double-wave — x sweeps one and three-
  // quarter rotations while the lane rides a slightly slower vertical
  // ripple, so the stick sweeps a linked lattice of long arcs rather than a
  // spiral, a ridge or a clean sine wave. Unlike Serpent's single smooth
  // oscillation and Moiré's 3:2 Lissajous, the path is exactly one and three-
  // quarter horizontal rotations over twenty-three envelope gates; unlike
  // Infinity's figure-eight and Orbit's wide ellipse, the lane never settles
  // into a single lobe. The
  // reversal twist does the rest: every few seconds the control axes flip,
  // so the lattice the stick traces reads twice — once as charted, once
  // inverted — making every pass a question of timing, never just aim.
  // 25 gates (1 start + 23 envelope + 1 finish) at 76 m/s cruise with a tight
  // 8 m ring and the field's tied-densest 94 m spacing.
  { name: 'Flipside', twist: 'reversal', speed: 76, radius: 8, spacing: 94, medals: targets(22.0, 28.5, 33.0), points: [
    [0,0],
    [5.31,4.3], [9.52,1.75], [11.77,-2.04], [11.59,-4.38], [9.02,-3.61], [4.59,-0.27],
    [-0.78,3.26], [-6.0,4.47], [-9.98,2.51], [-11.9,-1.24], [-11.36,-4.11], [-8.49,-4.05],
    [-3.86,-1.11], [1.57,2.62], [6.67,4.49], [10.39,3.17], [11.97,-0.41], [11.09,-3.69],
    [7.91,-4.35], [3.11,-1.92], [-2.34,1.88], [-7.31,4.34], [-10.76,3.71],
    [0,0],
  ],
  // A mirrored dawn: a cool, pale silver-mint sky over a dark glass canyon
  // with bright polished caps and frost-lit crystal — the mirrored world of
  // the reversal, deliberately pale and polished rather than saturated or
  // warm, distinct from the beacons of Pulse, the slabs of Surge, the
  // aurora emerald of Octave and the icy eclipse of Orbit.
  look: { tint: 'hue-rotate(196deg) saturate(.72) brightness(1.06) contrast(.94)', fog: 0x2a3a44, canyon: { rock: 0x24323a, cap: 0xb8e0d8, dark: 0x0d1418, light: 0xecf9f4, crystal: 0xa8f4ee, water: 0x141e24, streak: 0xd8f2ea } } },
  // Ascent: the lane climbs steadily from deep lane to the upper lane on a
  // smooth lateral sway — the stick works in both axes, but the whole fight
  // is the rising ground against the sinking air, so the ascent is always
  // a climb: a short, smooth rise that never snaps and never plateaus, unlike
  // Stairway's per-gate full-width snaps and Highline's narrow ridge. Unlike
  // Plunge's descending corkscrew the lane only rises, and unlike Nadir's
  // falling funnel it never falls — the stick holds a constant upward brace
  // all the way to the summit. 25 gates (1 start + 23 envelope + 1 finish) at
  // 94 m spacing with the field's near-fastest cruise, and the downdraft twist:
  // a steady sinking air mass drags the kite downward, so the lane is the
  // climb and the altitude is the fight.
  { name: 'Ascent', twist: 'downdraft', speed: 74, radius: 8, spacing: 94, medals: targets(21.5, 28.5, 33.0), points: [
    [0,0],
    [9.04,-6.78], [10.45,-6.07], [9.9,-5.35], [7.48,-4.63], [3.66,-3.91],
    [-0.85,-3.2], [-5.2,-2.48], [-8.57,-1.76], [-10.33,-1.04], [-10.15,-0.33],
    [-8.06,0.39], [-4.45,1.11], [-0.01,1.83], [4.44,2.54], [8.05,3.26],
    [10.15,3.98], [10.34,4.7], [8.58,5.41], [5.22,6.13], [0.87,6.85],
    [-3.64,7.57], [-7.47,8.28], [-9.89,9.0],
    [0,0],
  ],
  // A sinking smog: a dim, desaturated cold-slate sky over a dark slate-
  // charcoal canyon with mint glass spire caps and falling pale light —
  // the sinking air mass — deliberately muted and grim rather than any
  // saturated or verdant look, distinct from Plunge's teal trench and
  // Pendulum's brass pendulum room.
  look: { tint: 'saturate(.52) brightness(.7) contrast(1.1) hue-rotate(-105deg)', fog: 0x1c2129, canyon: { rock: 0x232a33, cap: 0x4b5f6a, dark: 0x0e1218, light: 0xc4d8d0, crystal: 0xaef2e0, water: 0x161c24, streak: 0xd4e6dc } } },
  // Echo Chamber: the lane sweeps a single full lateral arc — a smooth right
  // crescent that returns through the centre to a left crescent — while the
  // ride dips into a shallow four-and-a-half-metre trough mid-course, so the
  // whole course reads as one wide, smooth bow rather than any spiral, ridge,
  // crest, lattice or saw-tooth. Unlike Meridian's steep 15-metre crest the
  // sweep stays low and wide, and unlike Serpent's flat single wave and
  // Undertow's seesaw the lane never snaps and never rides a monotonic ridge;
  // unlike Orbit's wide ellipse the arc doubles back through the centre instead
  // of circling. The echo twist does the rest: the stick is stored and played
  // back a beat late, so every flick the stick traces is an anticipation, not
  // a reaction. 25 gates (1 start + 23 envelope + 1 finish) at a 94 m spacing
  // with the field's near-fastest cruise speed.
  { name: 'Echo Chamber', twist: 'echo', speed: 76, radius: 8, spacing: 94, medals: targets(21.5, 28.0, 32.0), points: [
    [0,0],
    [3.36,-0.59], [6.5,-1.16], [9.19,-1.72], [11.26,-2.25], [12.56,-2.74], [13,-3.18],
    [12.56,-3.57], [11.26,-3.9], [9.19,-4.16], [6.5,-4.35], [3.36,-4.46], [0,-4.5],
    [-3.36,-4.46], [-6.5,-4.35], [-9.19,-4.16], [-11.26,-3.9], [-12.56,-3.57],
    [-13,-3.18], [-12.56,-2.74], [-11.26,-2.25], [-9.19,-1.72], [-6.5,-1.16], [-3.36,-0.59],
    [0,0],
  ],
  // A glass choir: a pale silver-mint sky over a dark ice-glass canyon with
  // frost-lit caps and radiant silver rings — the stored-and-replayed echo —
  // deliberately cool and polished rather than saturated or warm, distinct
  // from the mirrored dawn of Reversal (a pale-mint slab world) and the
  // phosphorescent beacon of Pulse (a vivid teal-indigo beacon), and from
  // every verdant, slate and ember look in the catalogue.
  look: { tint: 'hue-rotate(186deg) saturate(.52) brightness(1.08) contrast(.94)', fog: 0x2c3a44, canyon: { rock: 0x2a3138, cap: 0xaebfb6, dark: 0x12181e, light: 0xe4f2ea, crystal: 0xaee8e0, water: 0x1c242c, streak: 0xe8f5ee } } },
  // Zephyr: a broad, low double swell — the lane opens wide to the right,
  // sweeps back through the centre to a wide left lobe, then returns to the
  // finish, all through a gentle rise rather than a dip. Unlike Echo Chamber
  // the lane never rides a monotonic trough and never snaps: the whole fight
  // is holding a clean line across the sweep while the kite glides, so every
  // flick is a question of where the line will be when it lands. 24 gates
  // (1 start + 22 envelope + 1 finish) at a 94 m spacing with the field's
  // near-fastest cruise speed.
  { name: 'Zephyr', twist: 'glide', speed: 74, radius: 8, spacing: 94, medals: targets(20.5, 27.5, 31.5), points: [
    [0,0],
    [4.8,1.2], [9.4,2.0], [11.6,1.9], [10.4,0.6], [6.8,-0.8], [2.4,-1.4],
    [-1.8,-1.2], [-6.2,-0.4], [-9.8,0.5], [-11.0,1.9], [-9.2,3.0],
    [-5.2,3.3], [-1.2,2.9], [2.6,2.7], [6.4,3.1], [9.4,3.7], [10.6,4.3],
    [9.0,4.9], [5.6,5.0], [1.8,4.6], [-1.6,4.0],
    [0,0],
  ],
  // A powdered morning: a pale milky-apricot sky over a misted grey-lavender
  // canyon with cream lamplight and mint glass — the floaty, thin-air look of
  // the course. Deliberately milky and muted rather than saturated, distinct
  // from Highline's pale thin-air crest, Reversal's polished mirrored dawn and
  // Echo Chamber's glass choir, and from every verdant, slate and ember look.
  look: { tint: 'brightness(1.16) saturate(.62) contrast(.94) hue-rotate(14deg)', fog: 0xd6cdc2, canyon: { rock: 0x403a4e, cap: 0x8f8496, dark: 0x1c1a24, light: 0xe6dde8, crystal: 0xcfeee4, water: 0x28243a, streak: 0xf2e8dd } } },
  // Hum: a fast lateral shimmer riding a gentle 4-metre crest — the lane
  // sweeps the full ±11.5 m envelope on a steady ~4.6-gate beat while the
  // vertical rides a smooth half-arc up and back, so the stick sweeps a dense
  // zig-zag rather than any spiral, ridge, lattice or crest: low swells
  // underneath a high-frequency beat, not a flat wave. Unlike Stairway's
  // per-gate full-width snaps and Pendulum's decaying swing, the sweep keeps
  // its amplitude and rhythm the whole way; unlike Zephyr's broad double
  // swell the shimmer never settles into a broad arc. The static twist does
  // the rest: the field buzzes in both axes, so every pass is met mid-buzz.
  // 25 gates (1 start + 23 envelope + 1 finish) at a 94 m spacing with the
  // field's near-fastest cruise speed.
  { name: 'Hum', twist: 'static', speed: 74, radius: 8, spacing: 94, medals: targets(21.0, 28.5, 32.5), points: [
    [0,0],
    [11.26,1.12], [4.6,1.66], [-9.38,2.17], [-8.43,2.65], [5.93,3.08], [10.86,3.47],
    [-1.49,3.8], [-11.47,4.07], [-3.19,4.28], [10.16,4.42], [7.35,4.49], [-7.16,4.49],
    [-10.27,4.42], [2.96,4.28], [11.48,4.07], [1.73,3.8], [-10.78,3.47], [-6.14,3.08],
    [8.27,2.65], [9.51,2.17], [-4.38,1.66], [-11.3,1.12], [-0.24,0.56],
    [0,0],
  ],
  // An electric statics dawn: a cold indigo-slate sky over a charcoal-glass
  // canyon with teal-mint arc-glass and cold silver-blue lamplight — the
  // crackling-field look of the course, deliberately electric and stark
  // rather than any saturated or warm look, and distinct from Pulse's
  // phosphorescent beacon (a vivid teal-indigo), Echo Chamber's glass choir
  // (pale and milky) and Zephyr's powdered apricot.
  look: { tint: 'hue-rotate(-76deg) saturate(1.35) brightness(.92) contrast(1.12)', fog: 0x1a2230, canyon: { rock: 0x252c3a, cap: 0x6fd8c0, dark: 0x0e141c, light: 0xb8d8e8, crystal: 0x6fffe8, water: 0x131a24, streak: 0xd8f2e8 } } },
  // Hairline: a fine, stitched climb — the lane snaps full-width (±8.5 m)
  // every gate while the lane rides a steady climb from about -4.5 m to
  // +8.0 m, and the sweep narrows gradually as the stitch rises, so the
  // stick works a dense thread of full-width flicks rather than a smooth
  // arc. Unlike Stairway's per-gate snaps that hold their amplitude the
  // whole way up, the sweep tightens toward the summit; unlike Highline's
  // narrow ridge and Pendulum's decaying amplitude, the lane climbs rather
  // than leveling, and unlike Nadir's falling funnel it only rises. The
  // fray twist does the rest: the ring narrows steadily through the climb,
  // so the late stitch is a precision pass. 24 gates (1 start + 22 envelope
  // + 1 finish) at a 94 m spacing with a near-fastest cruise speed.
  { name: 'Hairline', twist: 'fray', speed: 74, radius: 8, spacing: 94, medals: targets(20.0, 27.0, 31.0), points: [
    [0,0],
    [8.5,-4.5], [-8.5,-3.9], [8.5,-3.3], [-8.5,-2.7], [8.5,-2.1], [-8.5,-1.5], [8.5,-0.9],
    [-8.5,-0.3], [8.5,0.3], [-8.5,0.9], [8.5,1.5], [-8.5,2.1], [8.5,2.7], [-8.5,3.3],
    [8.5,3.9], [-8.4,4.5], [8.0,5.1], [-7.6,5.7], [7.2,6.3], [-6.9,6.9], [6.5,7.5],
    [-6.0,8.0],
    [0,0],
  ],
  // A spun-silk dawn: a pale, desaturated warm-bone sky over a dark graphite
  // canyon with pearlescent caps, warm cream lamplight and a thin mint thread
  // of crystal — the fine hairline of light across the course — deliberately
  // washed out and muted rather than vivid, distinct from Hourglass's bronze
  // stasis (a sepia brown) and Zephyr's powdered apricot (milky-lavender).
  look: { tint: 'saturate(.58) brightness(1.16) contrast(.88) hue-rotate(38deg)', fog: 0xd9cfbc, canyon: { rock: 0x4a4038, cap: 0x8f8272, dark: 0x201a16, light: 0xf5ead2, crystal: 0xfff0b8, water: 0x2e2822, streak: 0xe8dfc6 } } },
  // Shackle: a narrow, harness-laced climb — the lane holds a tight three-gate
  // block in a ±8 m corridor while the envelope rises steadily from about -2.5
  // m to +6.5 m, then snaps to the opposite corridor for the next block, so
  // the stick snaps across a 16 m gap and holds the corridor the whole time —
  // neither Highline's narrow ridge, Stairway's per-gate full-width snaps nor
  // Hairline's tightening sweep. The tether does the rest: the harness pulls
  // the kite back toward centre, so every hold is a constant brace and every
  // flick is the fight. 21 gates (1 start + 18 envelope + 1 summit + 1 finish)
  // at a 94 m spacing.
  { name: 'Shackle', twist: 'tether', speed: 74, radius: 8, spacing: 94, medals: targets(19.5, 26.5, 31.0), points: [
    [0,0],
    [8,-2.5], [8,-2.0], [8,-1.5],
    [-8,-0.9], [-8,-0.4], [-8,0.1],
    [8,0.7], [8,1.2], [8,1.7],
    [-8,2.3], [-8,2.8], [-8,3.3],
    [8,3.9], [8,4.4], [8,4.9],
    [-8,5.5], [-8,6.0], [-8,6.5],
    [0,7.1],
    [0,0],
  ],
  // A mooring-deck dusk: a damp, desaturated slate-teal sky over a graphite
  // mooring canyon with ochre lamplight, taut cable-steel caps and cold
  // mint-slick glass — deliberately muted and wet rather than saturated or
  // warm, distinct from Pendulum's muted brass teal-glass room, Hairline's
  // washed-out spun silk and the darker nights in the catalogue.
  look: { tint: 'saturate(.62) brightness(.84) contrast(1.08) hue-rotate(-32deg)', fog: 0x1d262e, canyon: { rock: 0x232b35, cap: 0x56656f, dark: 0x0d1218, light: 0xd8d2c4, crystal: 0x7fe8d0, water: 0x18222b, streak: 0xe8e0c8 } } },
  // Uplift: a high-riding shelf — the lane sweeps the full ±12.5 m envelope
  // on a gentle three-quarter crescent while the envelope rides low-to-high
  // above the centre line (about -1.5 m at the first dip to +9.5 m at the
  // crest), so the stick traces one long, smooth bow over a warm current.
  // Unlike Ascent's narrow-sway monotonic climb and Hairline's tightening
  // staircase, the sweep holds its width the whole way; unlike the ridges
  // of Highline/Lowline and the cresting waves of Serpent/Swell, the lane
  // is never flat and never climbs monotonically — it rides the high shelf
  // and dips back to the finish. The thermal does the rest: the higher the
  // kite rides, the faster it flies, so the whole course is the altitude.
  // 24 gates (1 start + 22 envelope + 1 finish) at a 94 m spacing.
  { name: 'Uplift', twist: 'thermal', speed: 74, radius: 8, spacing: 94, medals: targets(20.0, 27.5, 32.0), points: [
    [0,0],
    [2.8,6.57], [5.41,8.54], [7.67,9.46], [9.42,9.13], [10.55,7.6],
    [11,5.25], [10.71,2.6], [9.73,0.28], [8.1,-1.18], [5.95,-1.44],
    [3.4,-0.45], [0.63,1.57], [-2.18,4.16], [-4.85,6.7], [-7.2,8.63],
    [-9.08,9.48], [-10.36,9.07], [-10.96,7.48], [-10.84,5.09], [-10.01,2.45],
    [-8.52,0.17], [-6.47,-1.23],
    [0,0],
  ],
  // A hot ember dawn: a saturated coral-orange sky over a dark basalt canyon
  // with white-hot slab caps, amber lamplight and mint glass — the rising
  // current made visible — deliberately saturated and hot rather than
  // Zenith's golden-hour amber, Heartbeat's ember-amber obsidian dusk or
  // Apex's rose-alpenglow summit, and distinct from every slate, teal and
  // verdant look in the catalogue.
  look: { tint: 'hue-rotate(-10deg) saturate(1.78) brightness(1.08) contrast(1.1)', fog: 0x53220f, canyon: { rock: 0x3a1d12, cap: 0xe8823e, dark: 0x180b05, light: 0xffc47e, crystal: 0xa8ffe0, water: 0x26120a, streak: 0xffc088 } } },
  // Drought: a descending funnel on a gentle wave — the lane rides a steady
  // descent from +4.6 m to −5.0 m while the stick sweeps a smooth
  // ~1.5-rotation wave across the full ±11.5 m envelope, so the lane
  // reads as a falling smooth wave rather than any spiral, ridge, crest,
  // staircase or funnel. Unlike Nadir's falling funnel the sweep keeps
  // its full width the whole way down; unlike Plunge's descending
  // corkscrew the lane never rotates; unlike Tornado's tightening funnel
  // the sweep never pinches; unlike Ascent's smooth sway climb the lane
  // only falls rather than rises; unlike Stairway's full-width snaps the
  // sweep never steps. The drain twist does the rest: the kite's pace
  // rides the tank, so the descent is a budget — every hold of boost spends
  // the very pace the lane demands, and an empty tank on the falling line
  // is a long drag. 25 gates (1 start + 23 envelope + 1 finish) at a 94 m spacing.
  { name: 'Drought', twist: 'drain', speed: 76, radius: 8, spacing: 94, medals: targets(21.0, 28.5, 32.5), points: [
    [0,0],
    [7.92,4.57], [10.59,4.13], [11.5,3.7], [10.51,3.26], [7.78,2.83], [3.77,2.39],
    [-0.87,1.96], [-5.36,1.52], [-8.97,1.09], [-11.09,0.65], [-11.38,0.22],
    [-9.79,-0.22], [-6.57,-0.65], [-2.27,-1.09], [2.41,-1.52], [6.69,-1.96],
    [9.86,-2.39], [11.4,-2.83], [11.06,-3.26], [8.88,-3.7], [5.24,-4.13],
    [0.73,-4.57], [-3.9,-5.0],
    [0,0],
  ],
  // A dry parchment dusk: a washed-out sandy sky over a dark terracotta
  // canyon with pale cool glass — the tank running dry made visible —
  // deliberately dry and dusty rather than dew-cold, distinct from the
  // muted slick teal-glass look of the corridor and every slate, teal and
  // verdant look in the catalogue.
  look: { tint: 'saturate(.58) sepia(.2) brightness(1.04)', fog: 0xb89a78, canyon: { rock: 0x40372e, cap: 0xa8825c, dark: 0x181310, light: 0xeeddba, crystal: 0xd6efe0, water: 0x221c15, streak: 0xf0ddba } } },
  // Kindle: a rising smooth wave — the lane climbs steadily from about -4.5 m
  // to about +5.5 m while the stick sweeps a smooth, full-width wave (±10.5 m)
  // at a ~5.75-gate beat, four full rotations across the course — so the stick
  // traces one unbroken rising wave rather than a spiral, a ridge, a crest, a
  // sawtooth, a funnel or a staircase. Unlike Ascent's narrow-sway monotonic
  // climb the sweep holds its full width the whole way up; unlike Drought's
  // descending wave the lane only rises; unlike Uplift's high shelf and Helix's
  // rising corkscrew the lane never settles into a shelf or a rotation. The
  // heat twist does the rest: the pace climbs with every perfect pass, so the
  // rise is a streak, not a glide — every stitch repays the climb the lane
  // demands. 25 gates (1 start + 23 envelope + 1 finish) at a 94 m spacing.
  { name: 'Kindle', twist: 'heat', speed: 74, radius: 8, spacing: 94, medals: targets(17.0, 23.5, 27.0), points: [
    [0,0],
    [5.46,-4.08], [10.48,-3.67], [4.18,-3.25], [-6.63,-2.83], [-10.28,-2.42], [-2.83,-2],
    [7.67,-1.58], [9.89,-1.17], [1.43,-0.75], [-8.58,-0.33], [-9.32,0.08], [0,0.5],
    [9.32,0.92], [8.58,1.33], [-1.43,1.75], [-9.89,2.17], [-7.67,2.58],
    [2.83,3.0], [10.28,3.42], [6.63,3.83], [-4.18,4.25], [-10.48,4.67], [-5.46,5.08],
    [0,0],
  ],
  // A smoldering amber forge: a deep burnt-bronze sky over a dark graphite
  // canyon with ember caps, molten lamplight and hot copper glass — the
  // chain of heat building up the course made visible — deliberately hotter
  // and darker than Zenith's golden amber and Apex's rose-alpenglow, distinct
  // from the flare's stark white-hot slabs and every slate, teal and verdant
  // look in the catalogue.
  look: { tint: 'saturate(1.32) brightness(.78) contrast(1.2) hue-rotate(-14deg)', fog: 0x2a1408, canyon: { rock: 0x241a12, cap: 0xc46a3a, dark: 0x0f0906, light: 0xffd6a8, crystal: 0xff9f4f, water: 0x140d07, streak: 0xffd9b8 } } },
  // Climax: an accelerating zigzag — the lane sweeps ±9.0 m while the beat
  // between flicks tightens monotonically toward the finish, from a broad
  // five-gate lobe through a three-gate thread to per-gate snaps, over a
  // small symmetric crest (the lane never climbs — the pace does the work of
  // the climb). Distinct from Stairway's constant per-gate snaps, Hairline's
  // narrowing sweep and Apex's single crest: the beat itself is the variable
  // and ends in the fastest flick pair the course asks of the stick. The
  // crescendo twist does the rest: the kite runs faster and faster toward
  // the finish, so the tightening beat is the escalation, not just the shape.
  // 25 gates (1 start + 23 envelope + 1 finish) at a 94 m spacing.
  { name: 'Climax', twist: 'crescendo', speed: 74, radius: 8, spacing: 94, medals: targets(18.5, 25.0, 28.5), points: [
    [0,0],
    [9,0.19], [9,0.38], [9,0.56], [9,0.73], [9,0.88],
    [-9,1.02], [-9,1.14], [-9,1.24], [-9,1.32],
    [9,1.37], [9,1.40], [9,1.40],
    [-9,1.37], [-9,1.32],
    [9,1.24], [9,1.14],
    [-9,1.02], [-9,0.88],
    [9,0.73], [9,0.56],
    [-9,0.38], [-9,0.19],
    [9,0.00],
    [0,0],
  ],
  // A rising dawn of an ascent: a rose-amber sky that warms toward the
  // summit over a cool slate-violet canyon with gold caps, rose lamplight and
  // copper glass — the build-up to the finish made visible — deliberately
  // rose-gold and luminous rather than Zenith's deeper amber or Twin Peaks'
  // apricot alpenglow, and distinct from the flare's white-hot slabs and
  // every slate, teal and verdant look in the catalogue.
  look: { tint: 'hue-rotate(-8deg) saturate(1.42) brightness(1.12) contrast(1.04)', fog: 0x3d1f33, canyon: { rock: 0x2b2138, cap: 0xe0995a, dark: 0x130e1c, light: 0xffd9a8, crystal: 0xffc46e, water: 0x1e1526, streak: 0xffe0b0 } } },
  // Crest: a pure side-to-side slalom — the chart never climbs or dips, so
  // the lane holds flat in the vertical and the whole shape is a wide,
  // steady weave right, left, right, then a full-width flick back to the
  // centre finish. Unlike Climax's accelerating zigzag and Stairway's
  // constant per-gate snaps the beat holds a steady rhythm the whole way —
  // the wave is the variable. Unlike Swell's broadening swell the sweep
  // never broadens; unlike Plunge's descending corkscrew the lane never
  // rotates and never falls. The swell twist does the rest: every gate
  // rides a traveling wave down the lane, so the ring you fly is never
  // where the chart left it. 25 gates (1 start + 23 envelope + 1 finish) at
  // a 94 m spacing.
  { name: 'Crest', twist: 'swell', speed: 72, radius: 8, spacing: 94, medals: targets(21.4, 29.0, 33.0), points: [
    [0,0],
    [4.6,0.35], [8.8,0.36], [11.6,0.28], [8.8,0.10], [3.0,-0.12], [-2.8,-0.30],
    [-8.2,-0.34], [-11.4,-0.26], [-9.0,-0.10], [-3.8,0.06], [1.8,0.22],
    [7.8,0.32], [11.2,0.28], [7.4,0.10], [2.2,-0.16], [-3.6,-0.30],
    [-8.8,-0.28], [-11.6,-0.14], [-7.4,0.12], [-2.2,0.34], [3.4,0.40],
    [8.6,0.32], [6.2,0.10],
    [0,0],
  ],
  // A silver-sea dawn: a cool, pale teal-glass sky over a dark slate-glass
  // canyon with mint spire caps, silver-mint lamplight and pale ice-glass —
  // the rolling swell made visible — deliberately paler and brighter than
  // Pendulum's muted brass room and Plunge's near-black teal trench, distinct
  // from Weave's emerald tide and Swell's luminous lagoon dusk, and from the
  // teal trenches and every warm, rose and silver-blue look in the catalogue.
  look: { tint: 'hue-rotate(172deg) saturate(1.3) brightness(1.02) contrast(1.1)', fog: 0x14384a, canyon: { rock: 0x22303c, cap: 0x7fd6c0, dark: 0x0e1620, light: 0xd6efe2, crystal: 0xf0fbff, water: 0x12202c, streak: 0xc8e6dc } } },
  // Whirl: a spiral spool — the gates trace one near-full turn around the
  // lane, winding out to the rim and back in — so the stick circles the
  // centre twice, out over the swing and back through the crossing. Unlike
  // Infinity's figure-eight and Trefoil's cloverleaf the stick never
  // crosses the centre twice: the lane unspools outward and collapses back
  // to the centre finish, one continuous curl, not a straight line or a
  // zig-zag. The gyre twist does the rest: every turn the field rotates,
  // so the chart never lies — the stick the pilot pushes is rotated by the
  // field, so the spool winds twice — once in the chart, once in the field.
  // 22 gates (1 start + 20 envelope + 1 finish) at a 94 m spacing.
  { name: 'Whirl', twist: 'gyre', speed: 74, radius: 8, spacing: 94, medals: targets(21.0, 25.0, 33.0), points: [
    [0,0],
    [3.9,2.0], [2.1,4.2], [-2.0,5.3], [-6.9,4.1], [-10.1,0.5],
    [-9.6,-4.1], [-4.9,-7.9], [2.4,-8.9], [9.4,-6.5],
    [13.1,-1.4], [11.9,4.3], [6.2,8.3], [-1.5,9.0],
    [-8.0,6.4], [-10.9,1.8], [-9.4,-2.8], [-4.8,-5.4],
    [0.3,-5.5], [3.8,-3.6], [4.6,-1.0],
    [0,0],
  ],
  // A cold-dusk steel: a deep slate-indigo sky over a dark steel-slate
  // canyon with silver-blue spire caps, pale ice lamplight and frost-glass
  // — the turning field made visible against the warm horizon — deliberately
  // cool and muted rather than saturated, distinct from Reversal's pale
  // silver-mint mirror slabs, Echo Chamber's glass choir and every warm,
  // verdant or ember look in the catalogue.
  look: { tint: 'hue-rotate(-40deg) saturate(.62) brightness(.86) contrast(1.1)', fog: 0x1c2836, canyon: { rock: 0x22303a, cap: 0x8fa8ba, dark: 0x0e141b, light: 0xd9e8f2, crystal: 0xbae8ff, water: 0x151f28, streak: 0xdceaf2 } } },
  // Vale: a symmetric dip — the lane drops from the centre to a trough at
  // mid-course and rises back, riding a smooth full-width wave the whole way
  // down. Unlike Drought's descending smooth wave (the lane never rises) and
  // Ascent's monotonic climb, the lane falls and returns on one slope either
  // side of the dip; unlike Echo Chamber's smooth double-back bow and
  // Apex's symmetric crest the sweep never snaps and never crests — it is
  // one continuous wave over a flat dip, so the stick holds a steady rhythm
  // through the valley instead of gathering speed on a rise. The stall
  // twist does the rest: the wing periodically drops out of the wind on the
  // same cadence, so the dip is the beat and the trough is the rhythm.
  // 22 gates (1 start + 20 envelope + 1 finish) at a 94 m spacing.
  { name: 'Vale', twist: 'stall', speed: 74, radius: 8, spacing: 94, medals: targets(24.5, 31.5, 36.5), points: [
    [0,0],
    [6.9,-1.12], [11.04,-2.21], [10.77,-3.25], [6.19,-4.22], [-0.86,-5.10],
    [-7.57,-5.86], [-11.25,-6.50], [-10.43,-6.98], [-5.45,-7.31],
    [1.71,-7.48], [8.19,-7.48], [11.40,-7.31], [10.04,-6.98],
    [4.68,-6.50], [-2.56,-5.86], [-8.77,-5.10], [-11.48,-4.22],
    [-9.60,-3.25], [-3.88,-2.21], [3.39,-1.12],
    [0,0],
  ],
  // A dusk of empty wings: a pale, low-hanging honey dusk over a dark
  // soot-basalt canyon with ochre sock-pipe caps, pale lamplight and a thin
  // amber glass thread — the stall made visible against a calm horizon —
  // deliberately wash-out and unhurried rather than vivid, distinct from
  // the deep embers of the Kindle flare and every slate, teal and verdant
  // look in the catalogue.
  look: { tint: 'saturate(.66) sepia(.28) brightness(.92) contrast(1.06)', fog: 0x33240e, canyon: { rock: 0x2a1f14, cap: 0xd9a44a, dark: 0x120c06, light: 0xf5dfb2, crystal: 0xffd27a, water: 0x1a1108, streak: 0xe8cfa0 } } },
  // Snatch: a fencing line — the stick stitches tight diagonal lunges up
  // the left half of the lane before a wide right-hand hook carries the
  // lane out to the full envelope, snaps it back and sweeps the centre
  // finish. Unlike Crest's flat side-to-side slalom, the lane climbs and
  // dips the whole way; unlike Stairway's stepped climb and Vale's smooth
  // dip the sweep never glides smoothly; unlike Whirl's spool and Weave's
  // crossing lobes the stick is never a circle or a figure, just the
  // stitch-and-snap rhythm of a line caught and ripping out. The snag
  // twist does the rest: a missed gate tears the kite sideways off the
  // stitch, so the fence is the line and the yank is the miss.
  // 22 gates (1 start + 20 envelope + 1 finish) at a 94 m spacing.
  { name: 'Snatch', twist: 'snag', speed: 74, radius: 8, spacing: 94, medals: targets(19.5, 25.0, 30.0), points: [
    [0,0],
    [6.2,1.8], [-6.2,3.6], [6.2,5.4], [-6.2,7.2], [6.2,9.0], [-6.6,10.8], [5.8,7.0],
    [10.6,4.6], [12.6,2.2], [11.2,-0.6], [7.2,-3.4], [2.2,-5.2], [-3.2,-6.2], [-8.4,-5.2],
    [-11.6,-3.0], [-11.0,-0.4], [-7.6,1.6], [-3.4,2.8], [0,2.6],
    [0,0],
  ],
  // A strained indigo flare: a dark violet-storm dusk over a bruised plum
  // canyon with rose spire caps, cold pink lamplight and a pale amber glass
  // thread — the caught line made visible against a strained horizon —
  // deliberately taut and electric rather than calm, distinct from the
  // slate-indigo of the Whirl drift, the amber of the Kindle flare, the
  // silver-sea calm of the Crest and every warm, jade and verdant look.
  look: { tint: 'hue-rotate(-58deg) saturate(1.28) brightness(.88) contrast(1.14)', fog: 0x241428, canyon: { rock: 0x251c2e, cap: 0xb0566e, dark: 0x100d18, light: 0xf0d8e4, crystal: 0xffa8c8, water: 0x180f1c, streak: 0xf6d8e2 } } },
  // Skein: a rope drawn from a coil — the stick winds out of the ground and
  // tightens into a braided climb to the top of the lane, then kinks through
  // a tight diagonal braid of sharp hand-over-hand swings, then unravels
  // back down the lane and releases into the centre finish. Unlike Crest's
  // flat side-to-side slalom the lane climbs the whole way; unlike Stairway's
  // stepped climb and Vale's smooth dip it never glides smoothly; unlike
  // Whirl's spool and Weave's crossing lobes it is never a circle or figure,
  // just the kink-and-untangle rhythm of a cord drawn through a knot. The
  // knot twist does the rest: a missed gate tangles the line and the kite
  // drags dead-weight for a beat, so the braid is the line and the tangle is
  // the miss.
  // 22 gates (1 start + 20 envelope + 1 finish) at a 94 m spacing.
  { name: 'Skein', twist: 'knot', speed: 74, radius: 8, spacing: 94, medals: targets(20.0, 25.5, 31.0), points: [
    [0,0],
    [4.5,2.5], [8,4.5], [9.5,7], [7.5,9.5], [3.5,10.8], [-1.5,11],
    [-6,9.6], [5.5,8.6], [-6.5,6.6], [6.5,4.8], [-6,3], [5.5,1.4], [-4.5,-0.3], [4.5,-1.8], [-3.2,-3.6],
    [-1,-5.6], [1.5,-7], [3.2,-4.6], [2.2,-2.2], [0.6,-0.8], [0,0],
  ],
  // A burnt umber dusk: a deep brown-black horizon over a soot-umber canyon
  // with copper spire caps, pale paper lamplight and a burnt-brass glass
  // thread — the knotted line made visible against a caught horizon —
  // deliberately harsh and unhurried rather than luminous, distinct from
  // the indigo strain of the Snatch flare and the honey-dusk calm of the
  // Stall and every teal, silver and jade look in the catalogue.
  look: { tint: 'saturate(.7) hue-rotate(18deg) brightness(.88) contrast(1.16)', fog: 0x241a10, canyon: { rock: 0x27201a, cap: 0xc97a3e, dark: 0x120d09, light: 0xf2dfc2, crystal: 0xff9e5a, water: 0x1c140e, streak: 0xeed6b0 } } },
  // Flare: a flame drawn in profile — the lane rises out of the ground in a
  // tight neck, flares wide at the top like the crown of a pyre, then falls
  // away through a narrowing tail back into the centre finish. Unlike
  // Crest's flat side-to-side slalom the lane rides the whole way; unlike
  // Skein's kinked rope and its braid the stick is never a hand-over-hand
  // zigzag, just the steep-and-release rhythm of a pyre standing and going
  // out. The spark twist does the rest: every perfect pass ignites a flare,
  // so the flame-crown of the lane is the flame the streak builds.
  // 22 gates (1 start + 20 envelope + 1 finish) at a 94 m spacing.
  { name: 'Flare', twist: 'spark', speed: 74, radius: 8, spacing: 94, medals: targets(19.0, 25.5, 31.5), points: [
    [0,0],
    [2.5,4.5], [4.2,8.5], [5.2,11], [3.8,12.5],
    [0.5,12.8], [-3.2,11.8], [-2.8,9.6], [-5.6,10], [-5.2,7], [-2.4,6.2],
    [-1.2,8.6], [2.4,9.4], [4.6,7.2], [3.6,4.4], [1.8,1.6],
    [-0.6,-1.2], [-3.2,-2.6], [-2.4,-5.2], [0.2,-3.6], [1.6,-2.2], [0,0],
  ],
  // A hunter's ember dusk: a cold gunmetal-and-crimson sky over a shadowed
  // granite canyon with pale green-glass spires, ink-black smoke streaks
  // and a cold white flame — the ignited flare made visible against a storm
  // horizon — deliberately harsh and hungry rather than shimmering, distinct
  // from the burnt umber Snatch dusk, the copper Skein flare and every
  // warm amber and gold-lit look in the catalogue.
  look: { tint: 'hue-rotate(-18deg) saturate(1.22) brightness(.86) contrast(1.24)', fog: 0x1a1626, canyon: { rock: 0x221f2b, cap: 0x8ce6d2, dark: 0x0e0c14, light: 0xe2fbe8, crystal: 0x59f7c0, water: 0x14111c, streak: 0xc9fde4 } } },
  // Descent: a ski run in profile — the lane starts level, then drops away
  // downrange through a gentle lateral slalom, carving the whole way toward
  // the bottom of the canyon and finishing at the base. Unlike Flare's
  // flame-crown (rise, crown, fall away) and Skein's braid the lane never
  // rides back home — it stays down, so the dive is the whole course, and
  // the kite's own descent is the only thing moving the pace the whole way.
  // The dive twist does the rest: every metre the kite loses is a metre of
  // pace, so a gold run is a dive, not a sprint held at cruise.
  // 21 gates (1 start + 19 envelope + 1 finish) at a 94 m spacing.
  { name: 'Descent', twist: 'dive', speed: 74, radius: 8, spacing: 94, medals: targets(18.0, 24.5, 29.5), points: [
    [0,0],
    [2.4,-1.6], [4.8,-3.6], [2.2,-5.6],
    [-1.6,-6.6], [-4.6,-8.2], [-5.6,-10.0],
    [-3.2,-11.2], [0.0,-11.9], [3.4,-11.0],
    [4.8,-9.0], [2.2,-7.8], [-0.6,-7.9],
    [-3.6,-8.9], [-4.8,-10.6], [-2.2,-11.8],
    [0.6,-12.0], [3.6,-10.6], [3.0,-8.6],
    [-0.4,-8.3], [0.8,-9.9],
  ],
  // A glider's late light: a low, cold slate sky over a deep charcoal canyon
  // with pale ice-glass spires and a thin pale streak — the dive made
  // visible against a sinking horizon — deliberately still and unhurried
  // rather than vivid, distinct from the hunter's flare dusk, the soot-basalt
  // stall and every warm, amber and verdant look in the catalogue.
  look: { tint: 'hue-rotate(18deg) saturate(.58) brightness(.9) contrast(1.12)', fog: 0x141c26, canyon: { rock: 0x1b232e, cap: 0xa8dce8, dark: 0x0a1017, light: 0xe4f2f8, crystal: 0x8fd4ea, water: 0x0d141d, streak: 0xd6ecf6 } } },
  // Ballast: a wide, level, deliberate run — the lane holds its vertical
  // almost flat the whole way and the whole shape is one broad lobe, right
  // through a gentle crest and back again — so the fight is a long
  // ballasted glide rather than a flick, a spiral, a ridge or a snap-zigzag.
  // Unlike Crest's flat side-to-side slalom the sweep never snaps gate to
  // gate; unlike Undertow's seesaw the lane never steps; unlike Weave's
  // crossing lobes the stick is never a lattice — a wide, smooth bow that
  // never climbs or dips hard and never leaves the lane flat. The weight
  // twist does the rest: every hold of boost digs the kite into the wind,
  // so the straights are the boost territory and the curves are the ease-off.
  // 24 gates (1 start + 22 envelope + 1 finish) at a 94 m spacing.
  { name: 'Ballast', twist: 'weight', speed: 76, radius: 8, spacing: 94, medals: targets(20.0, 27.0, 31.5), points: [
    [0,0],
    [3.5,0.3], [6.5,0.5], [9.3,0.7], [11.8,0.9], [11.9,2.0], [10.1,3.2],
    [6.8,4.1], [2.6,4.5], [-2.6,4.3], [-7.2,3.6],
    [-10.9,2.5], [-12.0,1.4], [-11.2,0.2], [-8.0,-0.8],
    [-4.0,-1.6], [0.6,-2.0], [5.5,-1.8], [9.5,-1.1],
    [11.6,-0.1], [10.8,0.9], [7.4,1.9],
    [3.2,2.4], [0,0],
  ],
  // A heavy cargo deck: a muted brass-and-soot sky over a deep bronze-green
  // canyon with thick cream lamplight and a heavy amber glass thread — the
  // ballast run made visible against a dull, heavy horizon — deliberately
  // muted and weighty rather than vivid, distinct from the flare's white-hot
  // slabs, the kindle flare's saturated ember and every slate, teal and
  // verdant look in the catalogue.
  look: { tint: 'saturate(.78) sepia(.18) brightness(.92) contrast(1.1)', fog: 0x23201a, canyon: { rock: 0x2b241c, cap: 0xc4975c, dark: 0x100c08, light: 0xf0ddba, crystal: 0xd6a25e, water: 0x181310, streak: 0xe8d2a8 } } },
  // Ratchet: a steady rhythmic stair-step — the lane flicks gate after
  // gate between a narrow pair of offsets, never a sweep, a spiral or a
  // switch-back, so the stick never settles and never snaps wide — it
  // flicks a short distance, rhythm after rhythm, steady as a cog. Unlike
  // Duskline's full-width snaps (a 21 m flick every gate) and Crest's
  // broad smooth sweep, the flick never leaves a ±10 m band and the
  // stick is never a lattice — a steady rocking, never a duel. The latch
  // twist does the rest: every catch lands at a gate, so the rhythm the
  // course sets is the rhythm the kite must hold.
  // 22 gates (1 start + 20 envelope + 1 finish) at a 94 m spacing.
  { name: 'Ratchet', twist: 'latch', speed: 74, radius: 8, spacing: 94, medals: targets(21.0, 27.5, 32.5), points: [
    [0,0],
    [-5.0,0.5], [8.6,1.1], [-5.8,0.7], [9.0,1.5], [-5.2,1.0], [8.5,0.5],
    [-9.2,1.8], [5.3,0.9], [-5.6,0.6], [9.0,1.5], [-5.5,1.1], [8.6,0.6],
    [-8.8,1.4], [5.6,0.8], [-5.6,1.2], [9.0,0.7], [-8.4,1.5], [5.6,1.0],
    [-6.2,0.5], [0,0],
  ],
  // A machinist's dusk: a washed-out hazard-amber sky over a near-black
  // anthracite canyon with orange spire caps, cream lamplight and a
  // bright safety-orange glass thread — the ratchet catch made visible
  // against an industrial horizon — deliberately hotter and more saturated
  // than the calm dusks of the Dive and the Ballast run, distinct from the
  // embers of Kindle, the flare dusk of Spark and every slate, teal and
  // verdant look in the catalogue.
  look: { tint: 'hue-rotate(18deg) saturate(1.3) brightness(.84) contrast(1.18)', fog: 0x211812, canyon: { rock: 0x1f1913, cap: 0xd77a3a, dark: 0x0d0906, light: 0xffe2bd, crystal: 0xffb34d, water: 0x17100a, streak: 0xf2d8b0 } } },
  // Rocker: a running rocking — broad side-to-side lobes rolling the lane
  // across the centre on a steady rhythm, never a sweep, a flick or a
  // switch-back, so the stick traces a waving line the whole way downrange
  // rather than holding one side. Unlike Crest's single broad flat sweep
  // the lane rolls end over end, and unlike the latch's steady stair-step
  // the stick is never a lattice — a wave, not a metronome of flicks. The
  // beat twist does the rest: the wind shoves hard on a steady clock, so
  // the rhythm the course sets is the rhythm the kite must hold.
  // 23 gates (1 start + 21 envelope + 1 finish) at a 94 m spacing.
  { name: 'Rocker', twist: 'beat', speed: 74, radius: 8, spacing: 94, medals: targets(21.5, 28.5, 33.5), points: [
    [0,0],
    [6.5,0.3], [10.5,0.7], [11.0,0.3], [7.0,-0.1], [1.5,-0.4], [-4.0,-0.2],
    [-9.0,0.4], [-11.0,0.8], [-10.0,0.3], [-5.0,-0.3], [-0.5,-0.7], [4.5,-0.3],
    [9.5,0.2], [11.0,0.6], [9.0,0.1], [4.0,-0.5], [-1.0,-0.6], [-6.0,-0.2],
    [-9.5,0.1], [-6.0,0.3], [-2.0,0.1], [0,0],
  ],
  // A frosted teal dawn: a vivid cold-azure sky over a near-black slate
  // canyon with silver-blue spire caps, ice-white lamplight and a bright
  // ice-blue glass thread — the wind rhythm made visible against a cold
  // horizon — deliberately more saturated and cooler than the calm dusks of
  // Latch and Weight, distinct from the jade-lit Teal dawn and every slate,
  // teal and verdant look in the catalogue.
  look: { tint: 'hue-rotate(-118deg) saturate(1.35) brightness(1.02) contrast(1.12)', fog: 0x22303e, canyon: { rock: 0x222c3a, cap: 0x8fa3b3, dark: 0x0e141c, light: 0xdce8f2, crystal: 0x8ff2ff, water: 0x1a2431, streak: 0xeaf2fa } } },
  // Twang: a taut-tension course — broad lateral lobes on a nearly flat lane,
  // never a sweep, a flick or a switch-back, so the kite's overshoot is the
  // whole fight. Unlike the Rocker's steady rocking the lane neither rolls
  // end over end nor flicks between sides — it merely lies low and broad,
  // which is exactly the condition the spring makes hard: the kite rings
  // through a static line, never through a moving one. The spring twist does
  // the rest: the kite is pulled toward the aim and overshoots it, so the
  // stick must lead the line rather than chase it.
  // 21 gates (1 start + 19 envelope + 1 finish) at a 96 m spacing.
  { name: 'Twang', twist: 'spring', speed: 72, radius: 9, spacing: 96, medals: targets(21.0, 26.0, 30.5), points: [
    [0,0],
    [6.0,0.2], [9.5,0.6], [8.5,0.1], [4.5,-0.3], [0.0,-0.4], [-5.0,-0.2],
    [-9.0,0.2], [-8.5,0.6], [-4.5,0.8], [0.5,0.9], [5.5,0.7], [9.5,0.3],
    [8.0,-0.3], [3.5,-0.6], [-1.5,-0.5], [-6.0,-0.1], [-8.0,0.1], [-3.5,0.4],
    [1.0,0.2], [0,0],
  ],
  // A spring saffron: a vivid amber sky over a deep umber canyon with bright
  // copper spire caps, brass lamplight and a bright amber glass thread — the
  // harness and the ring made visible against a hot horizon — deliberately
  // deeper and warmer than the pale brass of the Ballast run and the calm
  // frost of the Beat, distinct from the embers of Kindle and every slate,
  // teal and verdant look in the catalogue.
  look: { tint: 'hue-rotate(30deg) saturate(1.5) brightness(.9) contrast(1.14)', fog: 0x241812, canyon: { rock: 0x261a12, cap: 0xd9944e, dark: 0x0f0a06, light: 0xffe2b0, crystal: 0xffc978, water: 0x1b120c, streak: 0xf2d6ae } } },
  // Runoff: a broad descending sweep — the lane runs off downrange, and
  // drops steadily as it sweeps, so the fight is a clean line in a lane
  // that never holds a straight profile. Unlike the Twang's broad flat
  // lobes and the Apex's crest-shaped zigzag, the envelope drops from the
  // top to the bottom of the range in a wide arc rather than snapping
  // between edges — the pilot fights a full-width descend that rewards a
  // clean line over a button held the whole way, the condition the siphon
  // makes hard: the tank is the economy, so each gate a pilot misses is a
  // charge the kite pays for on the next stretch.
  // 22 gates (1 start + 20 envelope + 1 finish) at a 94 m spacing.
  { name: 'Runoff', twist: 'siphon', speed: 72, radius: 9, spacing: 94, medals: targets(21.5, 27.5, 33.5), points: [
    [0,0],
    [4.5,5.5], [9.0,6.5], [12.5,5.0], [11.0,2.5],
    [6.5,0.5], [1.0,-0.8], [-4.5,-1.4],
    [-9.5,-2.2], [-12.5,-4.2], [-11.0,-6.3],
    [-6.0,-6.8], [-0.5,-6.2], [5.0,-5.0],
    [9.5,-3.9], [10.5,-1.4],
    [6.0,-0.4], [0.5,0.7], [-5.0,1.5],
    [-8.5,1.0], [-4.0,0.6],
    [0,0],
  ],
  // A runoff jade: a cold damp-teal dusk over a near-black jade canyon with
  // sea-glass lamplight and a pale green-teal glass thread — the siphon's
  // own look, deliberately cool and sea-wet against the saturated saffron
  // of the Twang, the silver-blue slate of the Beat and every verdant look
  // in the catalogue.
  look: { tint: 'hue-rotate(-98deg) saturate(.95) brightness(.86) contrast(1.16)', fog: 0x0c1a20, canyon: { rock: 0x14202a, cap: 0x5fb0a8, dark: 0x060d12, light: 0xc4e4e2, crystal: 0x45e8c4, water: 0x081118, streak: 0xa8e8d8 } } },
  // Crown: a wide-to-narrow slalom — the lane opens wide at the launch and
  // narrows steadily to a tight needle over the finish — so the stick traces
  // a full-width flick early and a pinch late, like a wide arc closing into
  // a fist. Unlike the Twang's broad flat lobes, the Runoff's broad descend
  // and the Apex's crest-shaped zigzag, the envelope narrows monotonically,
  // flat in the vertical, never a rotation, a ridge or a staircase. The bloom
  // twist does the rest: the ring opens with the streak, so the early wide
  // flicks stay wide and the late tight ones are the fight — a streak of
  // open rings, never a sprint held at the charted line.
  // 22 gates (1 start + 20 envelope + 1 finish) at a 94 m spacing.
  { name: 'Crown', twist: 'bloom', speed: 72, radius: 8, spacing: 94, medals: targets(21.0, 27.0, 32.0), points: [
    [0,0],
    [11.0,-0.8], [-10.2,1.0], [8.8,1.5], [-7.6,-0.5], [6.4,1.2],
    [-5.4,-0.8], [4.5,1.0], [-3.8,-0.5], [3.2,0.8], [-2.6,-0.3],
    [2.2,0.5], [-1.8,-0.2], [1.5,0.3], [-1.2,-0.3], [1.0,0.2],
    [-0.8,-0.2], [0.7,0.2], [-0.5,-0.1], [0.4,0.1],
    [-0.3,-0.1],
    [0,0],
  ],
  // A dawn of an open bloom: a warm cream-gold sky over a dark verdigris
  // canyon with bright jade caps, honey lamplight and pale jade glass — the
  // ring opening made visible — deliberately warm-lit and crisp rather than
  // muted, jade or verdant, distinct from every slate, ember, teal and
  // neutral look in the catalogue.
  look: { tint: 'hue-rotate(50deg) saturate(1.38) brightness(1.05) contrast(1.08)', fog: 0x3d2a16, canyon: { rock: 0x2a2a1c, cap: 0xd9a84a, dark: 0x141008, light: 0xf2e2b0, crystal: 0xc8e8d0, water: 0x1c2212, streak: 0xe8d8a0 } } },
  // Dividend: a full-width arch — the lane sweeps a smooth full-envelope
  // oscillation while it rises through a gentle crest and descends back to
  // the centre finish — so the stick traces one arched slalom rather than
  // a spiral, ridge, lattice or snap-zigzag. Unlike Apex's crest-shaped
  // zigzag, the sweep never snaps: the stick glides through one smooth
  // crest, never a per-gate step; unlike Echo Chamber's flat double-back bow
  // and Ballast's level lobe, the lane climbs — the crest is the course —
  // and unlike Crest's flat side-to-side slalom the lane never holds a flat
  // profile. The ledger does the rest: the clock is the resource, so every
  // gate is a stitch the pilot makes to bank seconds on the time sheet.
  // 22 gates (1 start + 20 envelope + 1 finish) at a 94 m spacing.
  { name: 'Dividend', twist: 'ledger', speed: 74, radius: 8, spacing: 94, medals: targets(13.0, 18.5, 22.5), points: [
    [0,0],
    [3.68,0.97], [7.04,1.92], [9.77,2.82], [11.64,3.66], [12.47,4.42], [12.19,5.08],
    [10.83,5.63], [8.5,6.05], [5.42,6.34], [1.86,6.48], [-1.86,6.48], [-5.42,6.34],
    [-8.5,6.05], [-10.83,5.63], [-12.19,5.08], [-12.47,4.42], [-11.64,3.66],
    [-9.77,2.82], [-7.04,1.92], [-3.68,0.97],
    [0,0],
  ],
  // A ledger teal: a cool moonlit-mint dusk over a dark glass canyon with
  // pale arclight spire caps, silver-mint lamplight and pale mint glass — the
  // banked seconds made visible against a calm horizon — deliberately cool
  // and still rather than warm, saturated or amber, distinct from every
  // saffron and jade look in the catalogue and from every slate, ember and
  // verdant look.
  look: { tint: 'hue-rotate(168deg) saturate(.78) brightness(.82) contrast(1.08)', fog: 0x16222c, canyon: { rock: 0x1c2628, cap: 0x7fb8a8, dark: 0x0c1014, light: 0xd8eae0, crystal: 0xaaf2dc, water: 0x121a1e, streak: 0xe0f0e6 } } },
  // Halcyon Wake: a high-speed comet-tail double weave at 82 m/s with tight
  // 7.2 m rings and wide 102 m spacing — rewarding pilots who snap early onto
  // the next gate's centerline to build full slipstream acceleration.
  { name: 'Halcyon Wake', twist: 'slipstream', speed: 82, radius: 7.2, spacing: 102, medals: targets(14.0, 18.2, 22.0), points: [
    [0,0],
    [4.6,1.8], [8.8,3.2], [10.4,1.2], [7.2,-2.4], [1.4,-4.4], [-5.2,-3.8],
    [-9.8,-1.0], [-10.2,2.6], [-6.4,4.8], [-0.8,4.0], [5.4,1.2], [9.6,-2.0],
    [8.8,-4.2], [3.6,-3.4], [-2.8,-0.8], [-8.0,2.2], [-7.4,4.4], [-3.2,2.6],
    [0,0],
  ],
  look: { tint: 'hue-rotate(196deg) saturate(1.12) brightness(.84) contrast(1.1)', fog: 0x101e36, canyon: { rock: 0x162038, cap: 0x7ad4ff, dark: 0x090d1a, light: 0xddf4ff, crystal: 0x7ef6ff, water: 0x0d172c, streak: 0xffe49a } } },
  // Prism Rift: a Split-Polarity expert canyon sprint at 84 m/s with tight
  // 6.9 m rings — Solar and Void lateral shear flips sharply on every gate.
  { name: 'Prism Rift', twist: 'polarity', speed: 84, radius: 6.9, spacing: 100, medals: targets(16.8, 20.5, 24.4), points: [
    [0,0],
    [-5.8,2.2], [5.4,3.8], [-6.4,1.0], [6.6,-2.2], [-5.2,-3.8], [5.8,-1.4],
    [-7.2,2.4], [7.4,4.0], [-6.0,1.6], [6.2,-2.4], [-7.6,-3.6], [6.8,-0.8],
    [-5.4,2.8], [5.6,3.4], [-6.2,-1.2], [5.2,-3.0], [-4.2,1.6], [3.4,2.2],
    [0,0],
  ],
  look: { tint: 'hue-rotate(278deg) saturate(1.18) brightness(.86) contrast(1.12)', fog: 0x221036, canyon: { rock: 0x24163c, cap: 0xffcf66, dark: 0x0e081c, light: 0xf4e0ff, crystal: 0xd49bff, water: 0x170c2b, streak: 0xffcf66 } } },
  // Event Horizon: an orbiting singularity canyon sprint at 80 m/s with 7.4 m
  // rings — the moving gravity well pulls radially and rewards close horizon
  // skims with a gravitational slingshot surge.
  { name: 'Event Horizon', twist: 'gravity', speed: 80, radius: 7.4, spacing: 98, medals: targets(16.5, 20.8, 24.8), points: [
    [0,0],
    [7.2,2.6], [10.4,5.0], [5.8,6.2], [-2.8,5.4], [-9.4,2.2], [-10.8,-2.8],
    [-6.2,-5.6], [1.6,-5.8], [8.8,-3.4], [11.0,1.4], [6.6,5.2], [-1.4,6.0],
    [-8.6,3.4], [-10.4,-1.8], [-5.4,-5.2], [2.4,-5.0], [8.2,-1.6], [4.6,2.8],
    [0,0],
  ],
  look: { tint: 'hue-rotate(256deg) saturate(1.26) brightness(.78) contrast(1.18)', fog: 0x160a2a, canyon: { rock: 0x1b1130, cap: 0xffd066, dark: 0x090514, light: 0xf4e4ff, crystal: 0x9b7cff, water: 0x120824, streak: 0xffd87a } } },
  // Prism Conduit: an iridescent sky-rail canyon run at 86 m/s with 7.0 m
  // rings and long 104 m diagonal chords — stay locked onto the beam bridging
  // each gate pair to ignite full Prism Resonance.
  { name: 'Prism Conduit', twist: 'prism', speed: 86, radius: 7.0, spacing: 104, medals: targets(13.8, 17.0, 20.5), points: [
    [0,0],
    [6.4,2.8], [11.8,4.6], [6.8,1.2], [-1.8,-3.2], [-9.6,-4.4], [-11.2,0.8],
    [-5.6,5.2], [3.2,5.6], [10.8,1.8], [9.4,-3.8], [1.6,-5.2], [-7.8,-2.4],
    [-10.6,3.0], [-4.4,5.4], [4.8,3.6], [9.8,-1.6], [4.2,-3.6], [-2.8,-1.2],
    [0,0],
  ],
  look: { tint: 'hue-rotate(152deg) saturate(1.22) brightness(.88) contrast(1.12)', fog: 0x162634, canyon: { rock: 0x1c2838, cap: 0xffb8a6, dark: 0x0b121c, light: 0xe6fff8, crystal: 0x7fffe0, water: 0x111f2c, streak: 0xffd6a6 } } },
  // Aether Spires: a serene, rare Easy-tier soaring run at 58 m/s with wide
  // 10.5 m harmonic rings floating above sky-island updrafts — ride high thermals
  // to charge Aether Glide speed and expanded catch rings.
  { name: 'Aether Spires', twist: 'aether', speed: 58, radius: 10.5, spacing: 112, medals: targets(23.0, 30.0, 36.0), points: [
    [0,0],
    [6,3], [11,6], [6,8], [-2,6], [-10,3], [-12,-1],
    [-6,-4], [2,-2], [10,2], [12,6], [5,8], [-4,7],
    [-11,4], [-8,-1], [0,-3], [8,1], [4,5], [0,3],
  ],
  look: { tint: 'hue-rotate(24deg) saturate(1.18) brightness(1.06)', fog: 0x8cc2e0, canyon: { rock: 0x3b4d6e, cap: 0xffe29a, dark: 0x1a243d, light: 0xfff4d6, crystal: 0x7ce8ff, water: 0x2c4a6b, streak: 0xffe9b5 } } },
  // Choir Harmonics: rare Easy-tier melodic run (56 m/s, 10.2 m rings, 106 m spacing)
  // built around the Resonance twist — chain clean rings for decaying harmonic pace
  // surges, sharper stick response, and every-3rd-gate Choir Chord boost refills.
  { name: 'Choir Harmonics', twist: 'resonance', speed: 56, radius: 10.2, spacing: 106, medals: targets(21.2, 29.0, 36.0), points: [
    [0,0],
    [-6,2], [-11,5], [-4,7], [5,5], [12,2], [11,-3],
    [4,-5], [-4,-3], [-11,1], [-9,6], [-1,8], [8,6],
    [12,1], [7,-4], [-2,-5], [-9,-1], [-4,3], [0,1],
  ],
  look: { tint: 'hue-rotate(-28deg) saturate(1.26) brightness(1.02)', fog: 0x4b3b75, canyon: { rock: 0x342856, cap: 0xffd27a, dark: 0x18122b, light: 0xfff0c8, crystal: 0x7fffe0, water: 0x261d42, streak: 0x9ef6ff } } },
  // Solstice Crown: rare Easy-tier gate-group run (60 m/s, 10.8 m wide irises,
  // 108 m spacing) featuring the Aperture twist — breathing mechanical irises
  // lock wide open (+22% ring & +10% focus pace) when boosted or centered cleanly.
  { name: 'Solstice Crown', twist: 'aperture', speed: 60, radius: 10.8, spacing: 108, medals: targets(22.0, 29.5, 35.5), points: [
    [0,0],
    [7,2.4], [12,5.2], [5,7.0], [-4,5.4], [-11.5,2.2], [-12,-2.6],
    [-5,-5.2], [3.5,-4.0], [11.5,-0.4], [10.5,4.8], [2,7.2], [-7.5,5.0],
    [-12,0.2], [-7.5,-4.6], [1.5,-5.2], [9.5,-1.8], [5.5,3.0], [0,1.2],
  ],
  look: { tint: 'hue-rotate(14deg) saturate(1.24) brightness(1.02) contrast(1.06)', fog: 0x3a2638, canyon: { rock: 0x2e2136, cap: 0xffca68, dark: 0x160f1c, light: 0xfff1cc, crystal: 0x7fffe0, water: 0x22172c, streak: 0xffd98a } } },
  // Ribbon Drift: first-ever Easy-tier line-group course (rare 58 m/s, wide 10.6 m
  // rings, 108 m spacing, 18 sweeping S-curve gates) with the Carve twist.
  { name: 'Ribbon Drift', twist: 'carve', speed: 58, radius: 10.6, spacing: 108, medals: targets(20.5, 27.5, 34.0), points: [
    [0,0],
    [5.5,1.6], [10.5,3.4], [8.5,5.0], [3.0,4.6], [-3.5,2.8], [-9.5,0.4],
    [-11.0,-2.4], [-6.5,-4.4], [-0.5,-4.0], [6.0,-2.0], [10.5,1.0], [8.5,4.2],
    [2.5,5.4], [-4.5,3.8], [-9.5,0.8], [-5.0,-2.4], [0,-0.4],
  ],
  look: { tint: 'hue-rotate(-148deg) saturate(1.22) brightness(1.04)', fog: 0x45698f, canyon: { rock: 0x2c4263, cap: 0xff9c7a, dark: 0x152236, light: 0xfff3d6, crystal: 0x6ef3ff, water: 0x223859, streak: 0x9ef6ff } } },
  // Crucible Burn: first-ever Expert-tier pace-group course (rare hyper 84 m/s,
  // tight 7.1 m rings, 100 m spacing, 20 sharp gates) with the Overburn twist.
  { name: 'Crucible Burn', twist: 'overburn', speed: 84, radius: 7.1, spacing: 100, medals: targets(15.6, 21.2, 25.0), points: [
    [0,0],
    [9.5,3.0], [-4.0,6.5], [-13.5,1.5], [-5.0,-5.5], [10.5,-6.0], [14.5,2.5],
    [3.5,7.2], [-11.0,4.5], [-14.0,-3.8], [-1.5,-7.0], [12.0,-3.2], [13.5,4.8],
    [0.5,7.4], [-12.5,3.0], [-10.0,-5.8], [4.5,-6.5], [14.0,-0.5], [6.5,5.2], [0,0.6],
  ],
  look: { tint: 'hue-rotate(34deg) saturate(1.42) brightness(0.92) contrast(1.12)', fog: 0x3b1721, canyon: { rock: 0x2c1420, cap: 0xff7b42, dark: 0x14080e, light: 0xffdf7a, crystal: 0xffa642, water: 0x260d18, streak: 0xffb866 } } },
  // Zephyr Meadow: first-ever Easy-tier Gale course (gentle 56 m/s, wide 10.8 m
  // rings, 108 m spacing, 16 breezy sweeping gates) for crosswind onboarding.
  { name: 'Zephyr Meadow', twist: 'gale', speed: 56, radius: 10.8, spacing: 108, medals: targets(21.4, 27.2, 33.5), points: [
    [0,0],
    [5.0,1.4], [9.5,3.2], [6.5,4.8], [1.0,3.8], [-5.5,1.6], [-9.8,-1.4],
    [-6.0,-3.8], [0.5,-3.2], [6.8,-0.8], [9.5,2.6], [4.0,4.8], [-3.0,3.4],
    [-8.5,0.4], [-4.5,-2.8], [0,0.2],
  ],
  look: { tint: 'hue-rotate(-118deg) saturate(1.16) brightness(1.06)', fog: 0x62a8a4, canyon: { rock: 0x2c5259, cap: 0xffe4a8, dark: 0x142c33, light: 0xfff6dc, crystal: 0x7fffe0, water: 0x21444c, streak: 0xb8fff0 } } },
  // Valkyrie Spire: Expert gate-group course (rare 82 m/s, tight 7.4 m rings,
  // long 106 m spacing, 18 gates) showcasing the Keystone (prismLock) twist.
  { name: 'Valkyrie Spire', twist: 'prismLock', speed: 82, radius: 7.4, spacing: 106, medals: targets(14.6, 18.2, 22.0), points: [
    [0,0],
    [8.5,2.6], [-3.5,6.4], [-12.5,2.0], [-4.5,-5.2], [9.5,-5.4], [13.2,2.2],
    [2.5,6.8], [-10.5,4.0], [-12.8,-3.5], [-1.0,-6.4], [11.0,-2.8], [12.5,4.5],
    [0.5,6.6], [-11.5,2.4], [-8.5,-5.0], [5.0,-5.4], [0,0.5],
  ],
  look: { tint: 'hue-rotate(-16deg) saturate(1.34) brightness(0.98) contrast(1.08)', fog: 0x2d3266, canyon: { rock: 0x232852, cap: 0xffcf66, dark: 0x10132e, light: 0xfff3d0, crystal: 0x7ef6ff, water: 0x1a1f45, streak: 0xffe49c } } },
  // Twin Horizon: first-ever Easy-tier Drift course (rare 52 m/s, wide 11.2 m
  // gently swaying rings, 108 m spacing, 16 gates) for drift-line onboarding.
  { name: 'Twin Horizon', twist: 'drift', speed: 52, radius: 11.2, spacing: 108, medals: targets(23.5, 29.0, 35.5), points: [
    [0,0],
    [4.4,1.0], [-4.8,2.0], [5.4,2.4], [-10.6,1.2], [6.2,-1.6], [-5.2,-2.4],
    [4.6,-1.6], [-4.8,1.2], [5.6,2.4], [-10.6,1.6], [5.2,-1.0], [-4.6,-2.2],
    [4.2,-1.0], [-4.0,1.0], [0.8,0.4],
  ],
  look: { tint: 'hue-rotate(18deg) saturate(1.28) brightness(1.04)', fog: 0x4b356e, canyon: { rock: 0x352454, cap: 0xffcf66, dark: 0x18102b, light: 0xfff1c4, crystal: 0xd49bff, water: 0x261840, streak: 0xffdf88 } } },
  // Paradox Divide: Expert-tier Split Phase slalom (rare 84 m/s, tight 7.2 m
  // rings, 108 m spacing, 18 high-contrast Solar/Void polarity crossings).
  { name: 'Paradox Divide', twist: 'phaseShift', speed: 84, radius: 7.2, spacing: 108, medals: targets(14.8, 18.2, 22.0), points: [
    [0,0],
    [6.8,2.2], [-7.4,4.2], [8.2,1.4], [-8.6,-3.4], [7.6,-4.4], [-7.0,2.0],
    [8.8,4.4], [-8.2,1.0], [7.4,-3.8], [-8.8,-1.8], [7.8,3.4], [-7.4,4.4],
    [8.4,-1.4], [-8.0,-4.0], [6.8,-2.2], [-6.0,2.6], [1.0,0.4],
  ],
  look: { tint: 'hue-rotate(-36deg) saturate(1.42) brightness(0.94) contrast(1.12)', fog: 0x251a48, canyon: { rock: 0x1d143b, cap: 0xffb84d, dark: 0x0c081d, light: 0xfff5d4, crystal: 0xd49bff, water: 0x150e2e, streak: 0x8ef4ff } } },
];

// Split Phase (phaseShift): gates alternate Solar (+1) and Void (-1) across the
// canyon centerline. Flying on the gate's matching polarity side charges
// phaseSync (0..1), opening the gate up to 1.24× and surging pace by +22%.
export const PHASE_SHIFT = {
  riseRate: 1.75, decayRate: 1.15, minScale: 0.82, maxScale: 1.24, floorPace: 0.94, paceBonus: 0.22,
};
export const phaseShiftRideAt = (sync) => PHASE_SHIFT.floorPace + (1 + PHASE_SHIFT.paceBonus - PHASE_SHIFT.floorPace) * clamp(sync, 0, 1);
export const phaseShiftRadius = (course, sync = 0) => course.radius * (PHASE_SHIFT.minScale + (PHASE_SHIFT.maxScale - PHASE_SHIFT.minScale) * clamp(sync, 0, 1));

// Keystone (prismLock): holding tight alignment to the upcoming gate centerline
// within lockWindow charges keystone lock (0..1), opening the crystalline iris
// from 0.78× up to 1.28× radius and delivering a +20% harmonic pace kick.
export const KEYSTONE = {
  band: 4.4, lockWindow: 112, riseRate: 1.55, decayRate: 1.05,
  minScale: 0.78, maxScale: 1.28, floorPace: 0.95, paceBonus: 0.20,
};
export const keystoneRideAt = (lock) => KEYSTONE.floorPace + (1 + KEYSTONE.paceBonus - KEYSTONE.floorPace) * clamp(lock, 0, 1);
export const keystoneRadius = (course, lock = 0) => course.radius * (KEYSTONE.minScale + (KEYSTONE.maxScale - KEYSTONE.minScale) * clamp(lock, 0, 1));

// Carve: smooth sustained lateral banking charges Carve Flow (0..1), adding up
// to +22% exit pace and crisper handling inertia; abrupt bank reversals bleed flow.
export const CARVE = { minVx: 4.5, chargeRate: 0.65, decayRate: 0.28, reversePenalty: 0.14, paceBonus: 0.22, passBonus: 0.18 };
export const carveRideAt = (carve) => 1 + CARVE.paceBonus * clamp(carve, 0, 1);

// Overburn: boosting ramps thermal afterburn (0..1) for up to +28% stacked speed;
// clean gates vent heat while redlining or emptying boost triggers a 1.05s flameout drag.
export const OVERBURN = { heatRate: 0.50, coolRate: 0.45, paceBonus: 0.28, perfectVent: 0.46, clearVent: 0.22, flameoutSec: 1.05, flameoutPace: 0.68 };
export const overburnRideAt = (burn, flameout = 0) => (flameout > 0 ? OVERBURN.flameoutPace : 1 + OVERBURN.paceBonus * clamp(burn, 0, 1));

// Aperture: breathing astrolabe irises around every gate. Boosting or clean
// bullseyes lock the next iris wide open (+22% radius & +10% pace); a miss
// snaps the next iris tight (68% radius) until cleared.
export const APERTURE = {
  minScale: 0.62, maxScale: 1.08, lockScale: 1.22, missScale: 0.68,
  freq: 1.65, paceBonus: 0.10, lockDecay: 0.24, boostRise: 0.78,
};
export const apertureRideAt = (lock) => 1 + APERTURE.paceBonus * clamp(lock, 0, 1);
export const apertureRadius = (course, gate, t, lock = 0, pinched = 0) => {
  if (pinched > 0) return course.radius * APERTURE.missScale;
  if (lock > 0.05) return course.radius * (1.02 + (APERTURE.lockScale - 1.02) * clamp(lock, 0, 1));
  const mid = (APERTURE.minScale + APERTURE.maxScale) * 0.5;
  const amp = (APERTURE.maxScale - APERTURE.minScale) * 0.5;
  return course.radius * (mid + amp * Math.sin(t * APERTURE.freq + (gate?.phase ?? 0)));
};

// Slipstream: hugging the upcoming gate's centerline builds a wake (0..1) that
// accelerates cruise pace and gently trickles boost fuel; drifting wide bleeds
// it back down into slightly slower air.
export const SLIPSTREAM = { band: 4.5, floor: .94, peak: 1.30, rise: 1.7, fall: 2.1, trickle: .08 };
export const slipstreamAt = (s) => SLIPSTREAM.floor + (SLIPSTREAM.peak - SLIPSTREAM.floor) * clamp(s, 0, 1);

// Polarity: alternating Solar (+X) and Void (-X) lateral phase shear that snaps
// direction every time the kite crosses a gate — distinct from Gale (smooth
// spatial sinusoid) and Beat (clock-based gust).
export const POLARITY = { shear: 7.4 };
export const polarityAt = (gateIndex) => ({ x: (gateIndex % 2 === 0 ? 1 : -1) * POLARITY.shear, y: 0 });

// Gravity Well: an orbiting singularity sweeps the canyon perimeter, pulling
// the kite radially off-axis while rewarding close horizon skims with a +22%
// gravitational slingshot boost.
export const GRAVITY = { orbitX: 16, orbitY: 8.5, rate: 0.72, pull: 6.4, slingDist: 14, boost: 0.22 };
export const gravityWellAt = (t, seed = 0) => ({
  x: Math.cos(t * GRAVITY.rate + seed) * GRAVITY.orbitX,
  y: Math.sin(t * GRAVITY.rate * 1.15 + seed * 0.7) * GRAVITY.orbitY,
});
export const gravityWindAt = (x, y, t, seed = 0) => {
  const well = gravityWellAt(t, seed);
  const dx = well.x - x;
  const dy = well.y - y;
  const dist = Math.hypot(dx, dy);
  const mag = GRAVITY.pull * (1 - clamp(dist / 32, 0, 0.75));
  const inv = 1 / Math.max(dist, 2);
  return { x: dx * inv * mag, y: dy * inv * mag * 0.72 };
};
export const gravityRideAt = (x, y, t, seed = 0) => {
  const well = gravityWellAt(t, seed);
  const dist = Math.hypot(well.x - x, well.y - y);
  if (dist >= GRAVITY.slingDist) return 1;
  return 1 + GRAVITY.boost * (1 - dist / GRAVITY.slingDist);
};

// Prism: riding close to the live 3D diagonal chord bridging the previous gate
// to the next gate builds Prism Resonance (0..1), boosting cruise pace up to
// +32% and trickling boost fuel; drifting off the beam drags pace to 0.86x.
export const PRISM = { band: 4.2, floor: .86, peak: 1.32, rise: 2.1, fall: 2.4, trickle: .09 };
export const prismChordAt = (prev, gate, d) => {
  const d0 = prev ? prev.d : 0;
  const x0 = prev ? prev.x : 0;
  const y0 = prev ? prev.y : 0;
  const span = Math.max(1, gate.d - d0);
  const u = clamp((d - d0) / span, 0, 1);
  return { x: x0 + (gate.x - x0) * u, y: y0 + (gate.y - y0) * u };
};
export const prismRideAt = (level) => PRISM.floor + (PRISM.peak - PRISM.floor) * clamp(level, 0, 1);

// Aether: floating sky-island updraft columns lift the kite on alternating
// vertical currents — soaring above +1.5 m builds Aether Glide (+26% pace,
// +14% wider harmonic gate rings, and gentle boost fuel trickle), while
// dipping below -4 m vents the charge down to 0.90x.
export const AETHER = {
  lift: 3.2, swing: 1.8, period: 165, highY: 1.5, lowY: -4.0,
  floor: .90, peak: 1.26, rise: 1.4, fall: 1.8, ringGain: .14, trickle: .07,
};
export const aetherWindAt = (d, seed = 0) => ({
  x: 0,
  y: AETHER.lift + AETHER.swing * Math.sin(d / AETHER.period * Math.PI * 2 + seed * 1.3),
});
export const aetherRideAt = (level) => AETHER.floor + (AETHER.peak - AETHER.floor) * clamp(level, 0, 1);
export const aetherRadius = (course, level) => course.radius * (1 + AETHER.ringGain * clamp(level, 0, 1));

// Resonance: clean gates trigger a decaying harmonic tempo pulse (+28% peak pace
// and sharper stick response); every 3rd consecutive ring strikes a Choir Chord
// (+0.25 boost refill & +14% wider next ring), while a miss damps pace briefly.
export const RESONANCE = {
  peak: .28, decay: .38, missFloor: .86, missHold: 1.5,
  chordEvery: 3, chordBoost: .25, chordRadius: .14, crispInertia: 14,
};
export const resonanceRideAt = (level, broke = 0) => (
  broke > 0 ? RESONANCE.missFloor : 1 + RESONANCE.peak * clamp(level, 0, 1)
);
export const resonanceRadius = (course, chordReady) => (
  course.radius * (chordReady ? 1 + RESONANCE.chordRadius : 1)
);

// One palette per course, read from each course's own `look`, so a palette can
// never slide onto a neighbouring course when courses are reordered.
export const COURSE_LOOK = COURSES.map(c => c.look);

export const SAMPLE_RATE = 15;

// URL-safe course names for arcade routes: 'Moiré' -> 'moire'.
export const courseSlug = course => course.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Arcade routes live in the hash so static hosting needs no rewrites:
// #/sky is the course picker and #/sky/<slug> flies that course. Returns null
// for any other hash, -1 for the picker (or an unknown course), or the
// course index.
export function parseSkyRoute(hash) {
  const match = /^#\/sky(?:\/([^/?#]*))?\/?$/.exec(hash);
  if (!match) return null;
  if (!match[1]) return -1;
  let slug;
  try { slug = decodeURIComponent(match[1]).toLowerCase(); } catch { return -1; }
  return COURSES.findIndex(c => courseSlug(c) === slug);
}
// Judge the same millisecond the pilot sees on the clock.
const milliseconds = seconds => Math.round(seconds * 1000);
export function flightMedal(course, seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return course.medals.find(m => milliseconds(seconds) <= milliseconds(m.limit)) ?? null;
}

export const formatTime = seconds => {
  const ms = milliseconds(seconds);
  return Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0')
    + '.' + String(ms % 1000).padStart(3, '0');
};

// What each twist changes about a flight, as optional hooks the Flight calls
// at fixed points in its step. A twist absent from this map (classic, blackout)
// flies the plain simulation. Hooks taking `f` receive the flight itself;
// gateAt and refuel are pure and never see it.
//   startCharge          boost charge at the launch
//   gateAt(gate, t)      where a waiting gate sits at time t
//   liveRadius(f, gate, t) the ring the pilot must fly through
//   input(f, x, y)       the stick as the field applies it: [x, y]
//   tick(f, dt)          per-step timer decay, before the pace is set
//   ride(f)              pace multiplier on the cruise speed
//   wind(f)              the air pushing the kite: { x, y }
//   inertia(f)           stick response rate (classic 10)
//   steer(f, x, y, dt)   replaces the stick-to-velocity response
//   onCross(f)           every gate crossing, before it is judged
//   onMiss(f, gate)      a missed gate
//   chain(f, perfect)    the streak after a clean pass (default chain + 1)
//   onPass(f, perfect)   a clean pass
//   refuel(perfect)      boost refilled by a clean pass
const decay = (key, rate = 1) => (f, dt) => { if (f[key] > 0) f[key] = Math.max(0, f[key] - dt / rate); };
const TWIST_BEHAVIOR = {
  gale: { wind: f => windAt(f.d, f.seed) },
  drift: { gateAt: swayAt },
  fumes: { startCharge: .3, refuel: perfect => perfect ? .34 : 0 },
  pulse: { liveRadius: (f, gate, t) => pulseRadius(gate, t, f.course.radius) },
  surge: { ride: f => surgeAt(f.elapsed, f.seed) },
  // The pilot's current intention is applied the other way around for a full
  // half-cycle.
  reversal: {
    input(f, x, y) {
      f.inverted = invertedAt(f.elapsed);
      return f.inverted ? [-x, -y] : [x, y];
    },
  },
  downdraft: { wind: f => downdraftAt(f.elapsed, f.seed) },
  // Store the raw stick and read back whatever the pilot pushed lag seconds
  // ago — the newest entry at or before the lag cutoff — so every flick lands
  // one beat late. Entries older than the read are stale and pruned; an empty
  // history (launch, before the first entry ages into range) means zero input,
  // so the kite holds its line.
  echo: {
    input(f, x, y) {
      f.inputHistory.push([f.elapsed, x, y]);
      const target = f.elapsed - ECHO.lag;
      for (let i = f.inputHistory.length - 1; i >= 0; i--) {
        if (f.inputHistory[i][0] > target) continue;
        const [, rx, ry] = f.inputHistory[i];
        f.inputHistory.splice(0, i);
        return [rx, ry];
      }
      return [0, 0];
    },
  },
  // The stick never bites, and the kite outlives the input that began its drift.
  glide: { inertia: () => GLIDE.damp },
  static: { wind: f => staticAt(f.elapsed, f.seed) },
  fray: { liveRadius: f => frayRadius(f.course, f.d) },
  tether: { wind: f => tetherAt(f.x, f.y) },
  thermal: { ride: f => thermalAt(f.y) },
  drain: { ride: f => drainAt(f.charge) },
  // The chain is the heat: a perfect pass builds it, a clear pass holds it,
  // and a miss vents it back to zero.
  heat: { ride: f => heatAt(f.chain), chain: (f, perfect) => perfect ? f.chain + 1 : f.chain },
  crescendo: { ride: f => crescendoAt(f.d, f.course) },
  swell: { gateAt: swellAt },
  // The stick the pilot intends is applied rotated by the field's own angle.
  gyre: {
    input(f, x, y) {
      const ang = gyreAngle(f.elapsed);
      const c = Math.cos(ang), s = Math.sin(ang);
      return [x * c - y * s, x * s + y * c];
    },
  },
  stall: { ride: f => stallAt(f.elapsed) },
  // The miss tears the kite sideways, away from the gate it just ripped through.
  snag: {
    onMiss(f, gate) {
      f.shoveX = Math.sign(f.x - gate.x || 1) * SNAG.kickX;
      f.shoveY = Math.sign(f.y - gate.y || 1) * SNAG.kickY;
    },
  },
  // A miss tangles the line: the pace drops to a floor for a hold, then the
  // knot slips free over a short recovery.
  knot: {
    tick: decay('knot'),
    ride: f => knotAt(f.knot),
    onMiss(f) { f.knot = KNOT.hold + KNOT.recover; },
  },
  // A perfect pass re-ignites a full flare, a clear pass leaves it burning
  // down, and a miss vents it outright.
  spark: {
    tick: decay('spark', SPARK.reset),
    ride: f => sparkAt(f.spark),
    onMiss(f) { f.spark = 0; },
    onPass(f, perfect) { if (perfect) f.spark = 1; },
  },
  // The pace reads the smoothed vertical velocity from the previous step.
  dive: { ride: f => diveAt(f.vy) },
  // The boost digs the kite into the wind, so the stick goes heavy while burning.
  weight: { inertia: f => f.boosting ? WEIGHT.heavy : 10 },
  // The line locks at every gate the kite passes — perfect, clear or miss alike.
  latch: {
    tick: decay('latch'),
    ride: f => latchAt(f.latch),
    onCross(f) { f.latch = LATCH.hold + LATCH.recover; },
  },
  beat: { wind: f => beatAt(f.elapsed, f.seed) },
  // The harness is an underdamped spring pulling the kite toward the stick's
  // aim, so every input overshoots and rings.
  spring: {
    steer(f, x, y, dt) {
      f.vx += (SPRING.stiff * (x * SPRING.reach - f.x) - SPRING.damp * f.vx) * dt;
      f.vy += (SPRING.stiff * (y * SPRING.yReach - f.y) - SPRING.damp * f.vy) * dt;
    },
  },
  // A miss rips boost charge out of the tank; an empty tank cannot go negative.
  siphon: {
    onMiss(f) {
      const before = f.charge;
      f.charge = Math.max(0, f.charge - SIPHON.drain);
      f.siphoned += before - f.charge;
    },
  },
  // A perfect pass widens the next ring, a clear pass holds it, and a miss
  // snaps it back to the charted line.
  bloom: {
    liveRadius: f => bloomRadius(f.course, f.bloom),
    onMiss(f) { f.bloom = 0; },
    onPass(f, perfect) { if (perfect) f.bloom = Math.min(f.bloom + 1, BLOOM.cap); },
  },
  // A perfect pass banks seconds on the time sheet; a miss returns nothing.
  ledger: { onPass(f, perfect) { if (perfect) f.rebated += LEDGER.gain; } },
  // Slipstream: real-time alignment with the upcoming gate builds wake speed and
  // trickles boost charge; drifting off-axis bleeds wake back down.
  slipstream: {
    tick(f, dt) {
      const gate = f.gates[f.next];
      const off = gate ? Math.hypot(gate.x - f.x, gate.y - f.y) : SLIPSTREAM.band + 1;
      const inWake = off <= SLIPSTREAM.band;
      f.slip = clamp(f.slip + (inWake ? SLIPSTREAM.rise : -SLIPSTREAM.fall) * dt, 0, 1);
      if (inWake && !f.boosting) f.charge = Math.min(1, f.charge + SLIPSTREAM.trickle * f.slip * dt);
    },
    ride: f => slipstreamAt(f.slip),
    onMiss(f) { f.slip = 0; },
  },
  // Polarity: gate-indexed alternating Solar (+X) / Void (-X) lateral phase shear.
  polarity: {
    wind: f => polarityAt(f.next),
  },
  // Gravity Well: orbiting singularity pulls radially and slingshots speed on close skims.
  gravity: {
    wind: f => gravityWindAt(f.x, f.y, f.elapsed, f.seed),
    ride: f => gravityRideAt(f.x, f.y, f.elapsed, f.seed),
  },
  // Prism: riding the live diagonal chord bridging consecutive gates locks
  // Prism Resonance for +32% rail pace and steady boost trickle.
  prism: {
    tick(f, dt) {
      const gate = f.gates[f.next];
      const prev = f.next > 0 ? f.gates[f.next - 1] : null;
      const chord = gate ? prismChordAt(prev, gate, f.d) : null;
      const off = chord ? Math.hypot(chord.x - f.x, chord.y - f.y) : PRISM.band + 1;
      const onBeam = off <= PRISM.band;
      f.prism = clamp(f.prism + (onBeam ? PRISM.rise : -PRISM.fall) * dt, 0, 1);
      if (onBeam && !f.boosting) f.charge = Math.min(1, f.charge + PRISM.trickle * f.prism * dt);
    },
    ride: f => prismRideAt(f.prism),
    onMiss(f) { f.prism = 0; },
  },
  // Aether: sky-island updraft columns lift the kite; soaring high charges
  // Aether Glide for faster cruise pace, wider gate rings, and boost trickle.
  aether: {
    tick(f, dt) {
      if (f.y >= AETHER.highY) {
        f.aether = clamp(f.aether + AETHER.rise * dt, 0, 1);
        if (!f.boosting) f.charge = Math.min(1, f.charge + AETHER.trickle * f.aether * dt);
      } else if (f.y <= AETHER.lowY) {
        f.aether = clamp(f.aether - AETHER.fall * dt, 0, 1);
      } else {
        f.aether = clamp(f.aether - AETHER.fall * 0.25 * dt, 0, 1);
      }
    },
    wind: f => aetherWindAt(f.d, f.seed),
    ride: f => aetherRideAt(f.aether),
    liveRadius: f => aetherRadius(f.course, f.aether),
    onMiss(f) { f.aether = 0; },
  },
  // Resonance: decaying harmonic pace pulse on clean passes, sharper stick feel,
  // and every-3rd-gate Choir Chord boost refill + expanded catch ring.
  resonance: {
    tick(f, dt) {
      if (f.resonance > 0) f.resonance = Math.max(0, f.resonance - RESONANCE.decay * dt);
      if (f.resonanceBroke > 0) f.resonanceBroke = Math.max(0, f.resonanceBroke - dt);
    },
    ride: f => resonanceRideAt(f.resonance, f.resonanceBroke),
    inertia: f => (f.resonance > 0.2 ? RESONANCE.crispInertia : 10),
    liveRadius: f => resonanceRadius(f.course, f.resonanceChord),
    onPass(f, perfect) {
      f.resonanceBroke = 0;
      f.resonance = clamp(f.resonance + (perfect ? 0.58 : 0.44), 0, 1);
      f.resonanceChord = false;
      if (f.chain > 0 && f.chain % RESONANCE.chordEvery === 0) {
        f.resonanceChord = true;
        f.chords++;
        f.charge = Math.min(1, f.charge + RESONANCE.chordBoost);
      }
    },
    onMiss(f) {
      f.resonance = 0;
      f.resonanceChord = false;
      f.resonanceBroke = RESONANCE.missHold;
    },
  },
  // Aperture: mechanical astrolabe irises breathe with time; boosting or clean
  // passes lock the next aperture wide open (+22% ring & +10% pace), while a
  // miss snaps it tight until a clean gate restores focus.
  aperture: {
    tick(f, dt) {
      if (f.boosting) f.apertureLock = clamp(f.apertureLock + APERTURE.boostRise * dt, 0, 1);
      else if (f.apertureLock > 0) f.apertureLock = Math.max(0, f.apertureLock - APERTURE.lockDecay * dt);
      const gate = f.gates[f.next] ?? f.gates.at(-1);
      f.apertureOpen = apertureRadius(f.course, gate, f.elapsed, f.apertureLock, f.aperturePinched) / f.course.radius;
    },
    ride: f => apertureRideAt(f.apertureLock),
    liveRadius: (f, gate, t) => apertureRadius(f.course, gate, t, f.apertureLock, f.aperturePinched),
    onPass(f, perfect) {
      f.aperturePinched = 0;
      f.apertureLock = clamp(f.apertureLock + (perfect ? 0.85 : 0.42), 0, 1);
    },
    onMiss(f) {
      f.apertureLock = 0;
      f.aperturePinched = 1;
    },
  },
  // Carve: smooth sustained lateral arcs build Carve Flow (+22% exit pace &
  // crisp gyro stability); jerky reversals bleed flow.
  carve: {
    tick(f, dt) {
      const avx = Math.abs(f.vx);
      if (avx >= CARVE.minVx) {
        const sign = Math.sign(f.vx);
        if (f._carveSign && sign !== f._carveSign && Math.abs(f._prevVx || 0) >= CARVE.minVx) {
          f.carve = Math.max(0, f.carve - CARVE.reversePenalty);
        } else {
          f.carve = clamp(f.carve + CARVE.chargeRate * dt, 0, 1);
        }
        f._carveSign = sign;
      } else {
        f.carve = Math.max(0, f.carve - CARVE.decayRate * dt);
      }
      f._prevVx = f.vx;
    },
    ride: f => carveRideAt(f.carve),
    inertia: f => 10 + f.carve * 5,
    onPass(f, perfect) {
      f.carve = clamp(f.carve + (perfect ? CARVE.passBonus : CARVE.passBonus * 0.55), 0, 1);
    },
    onMiss(f) {
      f.carve *= 0.35;
    },
  },
  // Overburn: boosting ramps thermal afterburn (+28% stacked speed); clean
  // gates vent heat while redlining or emptying boost triggers a flameout drag.
  overburn: {
    tick(f, dt) {
      if (f.flameout > 0) {
        f.flameout = Math.max(0, f.flameout - dt);
        f.overburn = Math.max(0, f.overburn - OVERBURN.coolRate * 1.4 * dt);
        return;
      }
      if (f.boosting) {
        f.overburn = clamp(f.overburn + OVERBURN.heatRate * dt, 0, 1);
        if (f.overburn >= 1 || f.charge <= 0.01) {
          f.flameout = OVERBURN.flameoutSec;
          f.overburn = 0;
        }
      } else {
        f.overburn = Math.max(0, f.overburn - OVERBURN.coolRate * dt);
      }
    },
    ride: f => overburnRideAt(f.overburn, f.flameout),
    onPass(f, perfect) {
      f.overburn = Math.max(0, f.overburn - (perfect ? OVERBURN.perfectVent : OVERBURN.clearVent));
      if (perfect && f.flameout > 0) f.flameout = Math.max(0, f.flameout - 0.5);
    },
    onMiss(f) {
      if (f.boosting) {
        f.overburn = clamp(f.overburn + 0.16, 0, 1);
        if (f.overburn >= 1) {
          f.flameout = OVERBURN.flameoutSec;
          f.overburn = 0;
          f.ride = OVERBURN.flameoutPace;
        }
      }
    },
  },
  // Keystone (prismLock): holding tight alignment on approach opens the
  // crystalline gate iris (0.78×..1.28×) and delivers a +20% slipstream kick.
  prismLock: {
    tick(f, dt) {
      const gate = f.gates[f.next];
      if (!gate) return;
      const distAhead = gate.d - f.d;
      const err = Math.hypot(gate.x - f.x, gate.y - f.y);
      if (distAhead <= KEYSTONE.lockWindow && err <= KEYSTONE.band) {
        f.keystone = clamp(f.keystone + KEYSTONE.riseRate * dt, 0, 1);
      } else {
        f.keystone = Math.max(0, f.keystone - KEYSTONE.decayRate * dt);
      }
    },
    ride: f => keystoneRideAt(f.keystone),
    liveRadius: (f) => keystoneRadius(f.course, f.keystone),
    onPass(f, perfect) {
      f.keystone = clamp(f.keystone * 0.5 + (perfect ? 0.5 : 0.25), 0, 1);
    },
    onMiss(f) {
      f.keystone = 0;
    },
  },
  // Split Phase (phaseShift): alternating Solar (+1) and Void (-1) polarity gates.
  // Crossing into the upcoming gate's polarity half charges phaseSync (0..1),
  // widening the aperture and firing a +22% Twin-Phase pace surge.
  phaseShift: {
    tick(f, dt) {
      const gate = f.gates[f.next];
      if (!gate) return;
      const want = gate.x >= 0 ? 1 : -1;
      const kitePhase = f.x >= 0 ? 1 : -1;
      f.phasePolarity = kitePhase;
      const matched = (kitePhase === want) || Math.abs(gate.x) < 1.5;
      if (matched) {
        f.phaseSync = clamp(f.phaseSync + PHASE_SHIFT.riseRate * dt, 0, 1);
      } else {
        f.phaseSync = Math.max(0, f.phaseSync - PHASE_SHIFT.decayRate * dt);
      }
    },
    ride: f => phaseShiftRideAt(f.phaseSync),
    liveRadius: (f) => phaseShiftRadius(f.course, f.phaseSync),
    onPass(f, perfect) {
      f.phaseSync = clamp(f.phaseSync * 0.55 + (perfect ? 0.45 : 0.25), 0, 1);
    },
    onMiss(f) {
      f.phaseSync = 0;
    },
  },
};
const NOOP_MOD = {};

export class Flight {
  constructor(index) {
    this.course = COURSES[index];
    this.twist = this.course.twist ?? 'classic';
    this.mod = TWIST_BEHAVIOR[this.twist] ?? NOOP_MOD;
    this.seed = index;
    this.gates = this.course.points.map(([x, y], i) =>
      ({ x, y, bx: x, by: y, phase: i * 1.9 + index, d: (i + 1) * this.course.spacing }));
    this.x = this.y = this.d = this.vx = this.vy = 0;
    this.rollTimer = 0;
    this.rollDir = 0;
    this.rollCool = 0;
    this.rollAngle = 0;
    this.shoveX = this.shoveY = 0;
    this.knot = 0;
    this.spark = 0;
    this.latch = 0;
    this.siphoned = 0;
    this.bloom = 0;
    this.rebated = 0;
    this.slip = 0;
    this.prism = 0;
    this.aether = 0;
    this.resonance = 0;
    this.resonanceBroke = 0;
    this.resonanceChord = false;
    this.chords = 0;
    this.apertureLock = 0;
    this.aperturePinched = 0;
    this.apertureOpen = 1;
    this.carve = 0;
    this._carveSign = 0;
    this._prevVx = 0;
    this.overburn = 0;
    this.flameout = 0;
    this.keystone = 0;
    this.phaseSync = 0.5;
    this.phasePolarity = 1;
    this.speed = this.course.speed;
    this.elapsed = this.penalty = this.next = this.hits = this.perfect = this.chain = this.maxChain = 0;
    this.missed = [];
    this.wind = { x: 0, y: 0 };
    this.charge = this.mod.startCharge ?? 1;
    this.inverted = false;
    this.ride = 1;
    this.inputHistory = [];
    this.samples = [[0, 0, 0]];
    this.sway();
  }

  // Where gate i will sit at a given time: fixed unless the course moves it.
  gateAt(i, t) {
    const gate = this.gates[i];
    return this.mod.gateAt ? this.mod.gateAt(gate, t) : gate;
  }

  // The ring a gate offers the pilot at a given time: the charted radius
  // unless the twist breathes, frays or blooms it. Moving a gate never
  // changes its ring.
  liveRadius(gate, t) {
    return this.mod.liveRadius ? this.mod.liveRadius(this, gate, t) : this.course.radius;
  }

  // Gates already flown keep the position they were judged at.
  sway() {
    const offset = this.mod.gateAt;
    if (!offset) return;
    for (let i = this.next; i < this.gates.length; i++) Object.assign(this.gates[i], offset(this.gates[i], this.elapsed));
  }

  get finished() { return this.next === this.gates.length; }
  get time() { return Math.max(0, this.elapsed + this.penalty - this.rebated); }

  // Extrapolate average flying speed after the first gate. A penalty
  // already incurred counts once, regardless of where it happened.
  get projectedTime() {
    if (!this.next) return null;
    if (this.finished) return this.time;
    return Math.max(0, this.elapsed * this.gates.at(-1).d / this.d + this.penalty - this.rebated);
  }

  // Active Snap Barrel-Roll (Q/E or LB/RB): quick lateral dodge impulse +
  // 360° visual roll that deflects 75% of crosswind gusts for 0.36s.
  // Never fires unless invoked explicitly, leaving autopilot/idle physics untouched.
  triggerRoll(dir) {
    if (this.finished || this.rollCool > 0 || this.rollTimer > 0) return false;
    const sign = dir < 0 ? -1 : 1;
    this.rollDir = sign;
    this.rollTimer = 0.36;
    this.rollCool = 1.05;
    this.vx += sign * 18;
    return true;
  }

  step(dt, x, y, boost) {
    if (this.finished) return;
    const mod = this.mod;
    if (mod.input) [x, y] = mod.input(this, x, y);
    this.boosting = boost && this.charge > 0;
    if (this.rollCool > 0) this.rollCool = Math.max(0, this.rollCool - dt);
    if (this.rollTimer > 0) {
      this.rollTimer = Math.max(0, this.rollTimer - dt);
      this.rollAngle = this.rollTimer > 0 ? this.rollDir * Math.PI * 2 * (1 - this.rollTimer / 0.36) : 0;
    } else {
      this.rollAngle = 0;
    }
    mod.tick?.(this, dt);
    this.ride = mod.ride ? mod.ride(this) : 1;
    this.speed = damp(this.speed, this.course.speed * (this.boosting ? 1.55 : 1) * this.ride, 4, dt);
    const gate = this.gates[this.next];
    const crossing = this.d + this.speed * dt >= gate.d;
    // Carry overshoot through intermediate gates. Only the finish line
    // ends a physics step early.
    if (crossing && this.next === this.gates.length - 1) dt = (gate.d - this.d) / this.speed;
    this.elapsed += dt;
    this.sway();
    if (this.boosting) this.charge = Math.max(0, this.charge - dt * .29);
    if (mod.wind) this.wind = mod.wind(this);
    if (mod.steer) mod.steer(this, x, y, dt);
    else {
      const inertia = mod.inertia ? mod.inertia(this) : 10;
      this.vx = damp(this.vx, x * 29, inertia, dt);
      this.vy = damp(this.vy, y * 22, inertia, dt);
    }
    this.shoveX = damp(this.shoveX, 0, SNAG.decay, dt);
    this.shoveY = damp(this.shoveY, 0, SNAG.decay, dt);
    const windMul = this.rollTimer > 0 ? 0.25 : 1;
    const rollDrift = this.rollTimer > 0 ? this.rollDir * 14 * (this.rollTimer / 0.36) : 0;
    this.x = clamp(this.x + (this.vx + this.wind.x * windMul + this.shoveX + rollDrift) * dt, -26, 26);
    this.y = clamp(this.y + (this.vy + this.wind.y * windMul + this.shoveY) * dt, -14, 14);
    this.d += this.speed * dt;
    if (this.elapsed * SAMPLE_RATE >= this.samples.length) {
      this.samples.push([
        Math.round(this.x * 100) / 100,
        Math.round(this.y * 100) / 100,
        Math.round(this.d * 100) / 100,
      ]);
    }
    if (!crossing) return;
    this.next++;
    mod.onCross?.(this);
    const radius = this.liveRadius(gate, this.elapsed);
    const error = Math.hypot(gate.x - this.x, gate.y - this.y);
    if (error > radius) {
      this.missed.push(this.next);
      this.chain = 0;
      this.penalty += 3;
      mod.onMiss?.(this, gate);
      return 'miss';
    }
    this.hits++;
    const perfect = error <= radius * .35;
    this.chain = mod.chain ? mod.chain(this, perfect) : this.chain + 1;
    if (this.chain > this.maxChain) this.maxChain = this.chain;
    if (perfect) this.perfect++;
    mod.onPass?.(this, perfect);
    const refuel = mod.refuel ? mod.refuel(perfect) : perfect ? .55 : .22;
    this.charge = Math.min(1, this.charge + refuel);
    return perfect ? 'perfect' : 'clear';
  }
}

// A stored personal best: a finite time with a well-formed ghost trajectory.
// Anything else (missing, corrupt, hand-edited) reads back as no record.
export const parseBest = raw => {
  try {
    const data = JSON.parse(raw);
    if (data?.time > 0 && Number.isFinite(data.time) && Array.isArray(data.samples)
      && data.samples.every(p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite))) return data;
  } catch { /* not JSON */ }
  return null;
};
