// Pure-node checks for src/landmarks.js — the one table main.js wires every
// surface landmark from. Each entry must name a real codex milestone, sound
// cue and hum voice, and its interactable id must be unique, so a new
// landmark cannot silently lose its reset, prompt, glow or hum.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LANDMARKS, landmarkPoint, surveyTrail } from '../src/landmarks.js';
import { MILESTONES } from '../src/codex.js';
import { CUES } from '../src/cues.js';
import { LANDMARK_HUM_DEFS } from '../src/ambientVoices.js';

const FRAME_KEYS = new Set(['t', 'shimmer', 'sun', 'windSwell', 'player']);
const humIds = new Set(LANDMARK_HUM_DEFS.map((d) => d.id));
const unique = (xs, what) => assert.equal(new Set(xs).size, xs.length, `${what} are unique`);

unique(LANDMARKS.map((l) => l.key), 'landmark keys');
unique(LANDMARKS.map((l) => l.milestone), 'landmark milestones');
unique(LANDMARKS.map((l) => l.interact.id), 'landmark interactable ids');
unique(LANDMARKS.map((l) => l.hum.key), 'landmark hum voices');

// Follow the preview from site to site. Distances are measured on the ground
// and use the same interaction anchors as the compass and the player's gaze.
{
  const site = (key, obj) => ({ ...LANDMARKS.find((l) => l.key === key), obj });
  const lagoon = site('lagoon', { x: 80, z: 0, cup: { x: 9, z: 0 } });
  assert.equal(landmarkPoint(lagoon), lagoon.obj.cup);
  const sites = [
    site('spire', { x: 20, z: 0 }), site('beacon', { x: 4, z: 0 }),
    site('lens', { x: 11, z: 0 }), lagoon, site('well', { x: 1, z: 0 }),
  ];
  const log = new Set(['well', 'drone']);
  const start = surveyTrail(sites, log, { x: 0, z: 0 }, null);
  assert.equal(start.logged, 1, 'only landmark discoveries count');
  assert.deepEqual(start.stops.map((lm) => lm.key), ['beacon', 'lagoon', 'lens']);
  const detour = { x: 20, z: 0 };
  assert.deepEqual(surveyTrail(sites, log, detour, start.pin), start, 'moving leaves the trail pinned');
  log.add('ridge');
  const next = surveyTrail(sites, log, detour, start.pin);
  assert.equal(next.pin, 'trail:lagoon', 'the next leg starts at the logged site, even on a remote save');
  log.add('lens');
  assert.deepEqual(surveyTrail(sites, log, detour, next.pin).stops.map((lm) => lm.key), ['lagoon', 'spire'], 'skip early discoveries');
  log.add('lagoon');
  log.add('spire');
  assert.deepEqual(surveyTrail(sites, log, detour, next.pin), { logged: 5, stops: [], pin: null });
}

for (const l of LANDMARKS) {
  const at = `landmark ${l.key}`;
  assert.ok(MILESTONES[l.milestone], `${at}: milestone ${l.milestone} is in codex MILESTONES`);
  assert.equal(typeof l.persistent, 'boolean', `${at}: persistent is a boolean`);
  assert.ok(Array.isArray(l.update) && l.update.length <= 2, `${at}: update lists at most two frame args`);
  for (const k of l.update) assert.ok(FRAME_KEYS.has(k), `${at}: update arg ${k} is a frame key`);
  assert.equal(l.update.includes('shimmer'), Boolean(l.shimmer), `${at}: takes a shimmer exactly when it has a shimmer range`);
  if (l.shimmer) assert.ok(l.shimmer.range > 0, `${at}: shimmer range is positive`);

  const it = l.interact;
  assert.ok(typeof CUES[it.cue] === 'function', `${at}: cue ${it.cue} is a sound cue`);
  assert.ok(it.gain > 0 && it.gain <= 1, `${at}: cue gain in (0, 1]`);
  assert.ok(it.radius > 0 && it.maxDist > it.radius, `${at}: radius and reach`);
  assert.ok(it.anchor || Number.isFinite(it.y), `${at}: prompt height or anchor`);
  for (const k of ['label', 'action', 'flashNew', 'flashRepeat']) assert.ok(it[k], `${at}: ${k} is set`);
  for (const k of it.answers ?? []) assert.ok(LANDMARKS.some((o) => o.key === k), `${at}: answers known landmark ${k}`);

  assert.ok(humIds.has(l.hum.key), `${at}: hum ${l.hum.key} is a LANDMARK_HUM_DEFS voice`);
  assert.ok(Number.isFinite(l.hum.y), `${at}: hum height`);
}

// A held signal is a stored hold; only persistent landmarks gate their hum on it.
for (const l of LANDMARKS.filter((x) => x.persistent)) {
  assert.equal(l.hum.when({ isHeld: () => false }), false, `${l.key}: hum is silent before the hold`);
  assert.equal(l.hum.when({ isHeld: () => true }), true, `${l.key}: hum plays while held`);
}

// Every landmark's handle is built by outside.js under its key.
const outsideSrc = readFileSync(new URL('../src/outside.js', import.meta.url), 'utf8');
for (const l of LANDMARKS) {
  assert.ok(new RegExp(`\\n    ${l.key}: \\{\\n`).test(outsideSrc), `outside.js returns a ${l.key} handle`);
}

// main.js wires landmarks only from the table: no landmark is hand-listed there.
const mainSrc = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
for (const l of LANDMARKS) {
  assert.ok(!mainSrc.includes(`outside.${l.key}.pulse()`), `main.js does not hand-wire ${l.key}`);
  assert.ok(!mainSrc.includes(`outside?.${l.key}?.reset`), `main.js does not hand-reset ${l.key}`);
  assert.ok(!mainSrc.includes(`outside.${l.key}?.hold?.(true)`), `main.js does not hand-restore the ${l.key} hold on boot`);
}

console.log('landmarks OK');
