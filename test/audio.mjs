// Pure-node tests for src/audio.js, against a minimal recording Web Audio
// mock: idle beds stay bounded, every table voice engages and reports
// telemetry, and a silent voice stops and disconnects its nodes. The same
// file also pins the pure offline synthesis layer (Sabine RT60, zone IR
// impulse responses and footstep PCM) that those voices and beds are built
// from — no mock needed, just the exported generators.
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();
const THREE = await import('three');

function param(value) {
  return {
    value,
    last: undefined,
    lastTc: undefined,
    targetCalls: 0,
    valueCalls: 0,
    setTargetAtTime(v, _t, tc) { this.last = v; this.lastTc = tc; this.targetCalls++; },
    setValueAtTime(v) { this.last = v; this.valueCalls++; },
    linearRampToValueAtTime(v, t) { this.last = v; this.linear = { value: v, time: t }; },
    exponentialRampToValueAtTime(v) { this.last = v; },
    cancelScheduledValues() {},
    get eff() { return this.last ?? this.value; },
  };
}

class MockCtx {
  constructor() {
    this.nodes = [];
    this.currentTime = 1;
    this.sampleRate = 8000;
    this.state = 'running';
    this.destination = this._node('dest');
    this.listener = this._node('listener', ['positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ']);
  }
  _node(kind, params = []) {
    const n = {
      kind,
      out: [],
      connect(d) { this.out.push(d); return d?.kind ? d : undefined; },
      disconnect() { this.out = []; this.disconnected = true; },
    };
    for (const p of params) n[p] = param(0);
    this.nodes.push(n);
    return n;
  }
  _source(kind, params) {
    const n = this._node(kind, params);
    n.start = (...args) => { n.started = true; n.args = args; };
    n.stop = (time) => { n.stopped = true; n.stopTime = time; };
    return n;
  }
  resume() { return Promise.resolve(); }
  suspend() { return Promise.resolve(); }
  createGain() { const n = this._node('gain', ['gain']); n.gain.value = 1; return n; }
  createOscillator() { return this._source('osc', ['frequency', 'detune']); }
  createBufferSource() {
    const n = this._source('buf', ['playbackRate', 'detune']);
    n.playbackRate.value = 1;
    return n;
  }
  createBiquadFilter() { return this._node('filter', ['frequency', 'Q', 'gain']); }
  createPanner() { return this._node('panner', ['positionX', 'positionY', 'positionZ']); }
  createConvolver() { return this._node('conv'); }
  createDynamicsCompressor() { return this._node('comp', ['threshold', 'knee', 'ratio', 'attack', 'release']); }
  createBuffer(ch, len, sr) {
    const data = Array.from({ length: ch }, () => new Float32Array(len));
    return { duration: len / sr, length: len, getChannelData: (i) => data[i] };
  }
  live(kind) { return this.nodes.filter((n) => n.kind === kind && n.started && !n.stopped).length; }
}

globalThis.window = { AudioContext: MockCtx };
const {
  Sound,
  ensureAudioAvailable,
  sabineRT60,
  generateZoneIR,
  generateFootstepSample,
  ZONE_ACOUSTICS,
  FOOTSTEP_SURFACES,
} = await import('../src/audio.js');
const {
  SKY_SHIMMER_DEFS,
  LANDMARK_HUM_DEFS,
  AMBIENT_VOICE_DEFS,
  MAX_DUSK_SKY_VOICES,
  MAX_RETIRING_DUSK_SKY_VOICES,
  DUSK_SKY_HYSTERESIS,
  isOutdoorAudioZone,
  buildDuskSkyPayloads,
} = await import('../src/ambientVoices.js');
const { CUES } = await import('../src/cues.js');
const { FRAMES } = await import('../src/armory.js');

const camera = { position: { y: 2 }, matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] } };
const everything = (active) => {
  const o = {};
  for (const d of SKY_SHIMMER_DEFS) o[d.id] = { active, fade: 0.8 };
  for (const d of LANDMARK_HUM_DEFS) o[d.id] = { active, x: 1, y: 2, z: 3, dist: 6, swell: 0.5, res: 0.7 };
  return o;
};

// Before post-gesture audio tables finish loading, Sound declares every
// ambient telemetry field synchronously and play()/update() remain safe no-ops
// for deferred tables while static beds still initialize synchronously.
{
  const pre = new Sound();
  for (const d of AMBIENT_VOICE_DEFS) {
    assert.ok(d.hum in pre, `${d.hum} is declared synchronously on Sound before unlock`);
    assert.equal(pre[d.hum], null, `${d.hum} starts null before unlock`);
  }
  pre.unlock();
  assert.equal(pre.unlocked, true, 'unlock() initializes Web Audio synchronously');
  assert.ok(pre._nodes, '_init() builds static beds synchronously on unlock()');
  pre.play('door', { at: { x: 1, y: 2, z: 3 }, gain: 0.7 });
  pre.update({ zone: 'outdoors', camera, ...everything(true) });
  assert.deepEqual(pre.ambientStats().voices, [], 'update() before deferred tables load stays safe with no lazy voices');
  await pre.ensureTablesLoaded();
}

const fresh = () => {
  const s = new Sound();
  s.unlock();
  return s;
};

// A positioned recorded cue retires its source, gain and HRTF panner together.
{
  const s = fresh();
  s.soundscape.buffers.set('foley', { duration: 20 });
  const first = s.ctx.nodes.length;
  s.play('door', { at: { x: 1, y: 2, z: 3 }, gain: 0.7 });
  const nodes = s.ctx.nodes.slice(first);
  const src = nodes.find(node => node.kind === 'buf');
  const gain = nodes.find(node => node.kind === 'gain');
  const panner = nodes.find(node => node.kind === 'panner');
  assert.ok(src?.onended && gain && panner, 'recorded positioned cue builds source, gain and panner');
  assert.ok(!src.disconnected && !gain.disconnected && !panner.disconnected, 'recording graph stays connected while playing');
  src.onended();
  assert.ok(src.disconnected && gain.disconnected && panner.disconnected, 'recording completion disconnects its full graph');
}

// --- tables ----------------------------------------------------------------
{
  const ids = AMBIENT_VOICE_DEFS.map((d) => d.id);
  assert.equal(new Set(ids).size, ids.length, 'voice ids are unique');
  const hums = AMBIENT_VOICE_DEFS.map((d) => d.hum);
  assert.equal(new Set(hums).size, hums.length, 'telemetry fields are unique');
  const s = new Sound();
  for (const d of AMBIENT_VOICE_DEFS) {
    assert.ok(d.hum in s, `${d.hum} is declared on Sound`);
    assert.ok(d.voices.length >= 2 && d.filter && d.level > 0, `${d.id} has a filter, voices and level`);
    if (d.kind === 'landmark') assert.ok(d.panner && d.range > 0, `${d.id} is spatial with a range`);
    else assert.ok(!d.panner, `${d.id} is pan-free`);
  }
}

// --- idle unlock builds only the static beds ---------------------------------
{
  const s = fresh();
  s.update({ zone: 'bay', camera });
  const stats = s.ambientStats();
  assert.deepEqual(stats.voices, [], 'no lazy voice is built in the bay');
  assert.ok(stats.oscillators <= 20, `idle oscillators bounded (${stats.oscillators})`);
  assert.ok(stats.panners <= 2, `idle panners bounded (${stats.panners})`);
  assert.equal(s.ctx.live('osc'), stats.oscillators, 'ambientStats matches the live oscillators');
  assert.equal(s.ctx.nodes.filter((n) => n.kind === 'panner').length, 0, 'no HRTF panner exists yet');
}

// --- every table voice engages, reports telemetry and retires ----------------
{
  const s = fresh();
  const idleOsc = s.ambientStats().oscillators;
  s.update({ zone: 'outdoors', camera, ...everything(true) });
  const stats = s.ambientStats();
  assert.equal(stats.voices.length, AMBIENT_VOICE_DEFS.length, 'every engaged voice is built');
  assert.equal(stats.panners, LANDMARK_HUM_DEFS.length, 'one HRTF panner per landmark hum');
  for (const d of SKY_SHIMMER_DEFS) {
    const h = s[d.hum];
    assert.ok(h && h.active && h.gain > 0 && h.gain < 0.05 && h.fade === 0.8, `${d.hum} engages (${JSON.stringify(h)})`);
  }
  for (const d of LANDMARK_HUM_DEFS) {
    const h = s[d.hum];
    assert.ok(h && h.active && h.gain > 0 && h.dist === 6, `${d.hum} engages (${JSON.stringify(h)})`);
  }
  assert.equal(s.cavityHum.res, 0.7, 'cavity reports its resonance');
  assert.equal(s.kiteHum.swell, 0.5, 'kite reports its swell');
  const built = s.ctx.nodes.filter((n) => n.kind === 'panner');

  s.update({ zone: 'outdoors', camera, ...everything(false) });
  for (const d of AMBIENT_VOICE_DEFS) assert.equal(s[d.hum], null, `${d.hum} clears when inactive`);
  assert.equal(s.ambientStats().voices.length, AMBIENT_VOICE_DEFS.length, 'voices linger through their fade');

  s.ctx.currentTime += 3;
  s.update({ zone: 'outdoors', camera });
  assert.deepEqual(s.ambientStats().voices, [], 'silent voices retire after the grace period');
  assert.equal(s.ctx.live('osc'), idleOsc, 'retired voices stop every oscillator');
  assert.ok(built.every((p) => p.disconnected), 'retired voices disconnect their panners');
}

// --- named params, `landmarks` and `sky` maps are equivalent ------------------
{
  const a = fresh();
  const b = fresh();
  a.update({ zone: 'outdoors', camera, horn: { active: true, dist: 10 }, frost: { active: true, fade: 0.5 } });
  b.update({ zone: 'outdoors', camera, landmarks: { horn: { active: true, dist: 10 } }, sky: { frost: { active: true, fade: 0.5 } } });
  assert.deepEqual(a.hornHum, b.hornHum, 'landmarks map drives the horn hum');
  assert.deepEqual(a.frostHum, b.frostHum, 'sky map drives the frost shimmer');
  assert.ok(a.hornHum && a.frostHum, 'both engage');
}

// --- fadeWorld fades live voices; they retire once the world stays quiet ------
{
  const s = fresh();
  s.update({ zone: 'outdoors', camera, gate: { active: true, dist: 4 } });
  const voice = s._voices.get('gate');
  s.fadeWorld();
  assert.equal(voice.bus.gain.eff, 0, 'fadeWorld fades the live voice');
  s.ctx.currentTime += 3;
  s.update({ zone: 'bay', camera });
  assert.ok(!s.ambientStats().voices.includes('gate'), 'faded voice retires');
}

// --- core drone and orbit hum are lazy too ------------------------------------
{
  const s = fresh();
  s.update({ zone: 'engineering', camera, aboard: true, coreMode: 'OVERDRIVE' });
  assert.ok(s.ambientStats().voices.includes('core'), 'core drone builds aboard');
  s.update({ zone: 'space', camera, spaceMix: 0.95 });
  assert.ok(s.ambientStats().voices.includes('orbit') && s.orbitHum, 'orbit hum builds in orbit');
}

// --- play() dispatches every cue through the CUES map -------------------------
{
  const names = Object.keys(CUES);
  assert.equal(names.length, 184, `all 184 cue names are mapped (${names.length})`);
  const s = fresh();
  for (const name of names) {
    for (const opts of [{}, { at: { x: 1, y: 0, z: 2 }, pitch: 1.1, freq: 440 }]) {
      const before = s.ctx.nodes.length;
      s.play(name, opts);
      assert.ok(s.ctx.nodes.length > before + (opts.at ? 1 : 0), `cue ${name} builds its nodes`);
    }
  }
  const before = s.ctx.nodes.length;
  s.play('no-such-cue', { at: { x: 0, y: 0, z: 0 } });
  s.play('toString');
  assert.equal(s.ctx.nodes.length, before, 'unknown and inherited names build nothing');
}

// --- Recordings augment the mix after unlock, with no delayed one-shots. ----
{
  const s = new Sound();
  s.setMusic(false);
  s.setLevel('ambienceLevel', .3);
  s.unlock();
  const { ctx, soundscape: scene, mix } = s;
  assert.equal(mix.music.gain.eff, 0);
  assert.equal(mix.ambience.gain.eff, .3);
  s.setLevel('effectsLevel', 0);
  assert.equal(mix.effects.gain.eff, 0);
  assert.equal(s._ambientSend.gain.eff, .3, 'wet ambience follows its own fader');
  s.setLevel('effectsLevel', .65);
  s.setMusic(true);

  const realFetch = globalThis.fetch;
  const requests = [];
  let finishGlass;
  globalThis.fetch = async url => {
    const name = url.pathname.split('/').pop();
    requests.push(name);
    if (name === 'glass.mp3') await new Promise(resolve => { finishGlass = resolve; });
    if (name === 'orbit.mp3') throw new Error('offline');
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(4) };
  };
  ctx.decodeAudioData = async () => ({ duration: 60.2 });
  const frame = (zone, extra) => s.update({ zone, camera, ...extra });
  try {
    frame('bay');
    frame('bay');
    assert.equal(requests.filter(x => x === 'glass.mp3').length, 1);
    assert.ok(s._nodes.musicBus.gain.eff > 0, 'pad fills in before the first decode');
    assert.equal(s.playEffect('click', .45), false, 'unavailable effects never queue');
    frame('outdoors');
    finishGlass();
    await Promise.all(scene.pending.values());
    assert.equal(scene.live.size, 0, 'old decodes cannot start playback');
    assert.ok(!scene.buffers.has('glass'), 'stale themes do not hold decoded memory');
    frame('outdoors');
    const plains = scene.live.get('plains');
    assert.ok(plains && scene.live.has('meadow'));
    assert.deepEqual(plains.gain.out, [mix.music]);
    assert.equal(s._nodes.musicBus.gain.eff, 0, 'only one score');
    const regular = plains.level;
    s.play('radar');
    frame('outdoors');
    assert.ok(plains.level < regular, 'radar makes space in the score');
    ctx.currentTime += 3;
    frame('outdoors', { listening: true });
    assert.ok(plains.src.stopped && !scene.live.has('plains'));
    frame('outdoors');
    const resumed = scene.live.get('plains');
    assert.equal(resumed.src.args[1], 3);
    plains.src.onended();
    assert.equal(scene.live.get('plains'), resumed, 'old fade cannot stop the new voice');
    resumed.src.onended();
    frame('outdoors');
    assert.ok(!scene.live.has('plains') && s._nodes.musicBus.gain.eff === 0, 'rest between pieces');
    ctx.currentTime += 46;
    frame('outdoors');
    assert.ok(scene.live.has('plains'));

    frame('eva', { spaceMix: 1 });
    await Promise.all(scene.pending.values());
    frame('eva', { spaceMix: 1 });
    assert.equal(requests.filter(x => x === 'orbit.mp3').length, 1, 'offline retry is bounded');
    assert.ok(s._nodes.musicBus.gain.eff > 0 && !scene.live.size, 'only procedural audio in uncached orbit');
    frame('bay');
    await Promise.all(scene.pending.values());
    frame('bay');
    assert.equal(requests.filter(x => x === 'glass.mp3').length, 1, 'reuse compressed recording');
    assert.ok(scene.live.has('glass'));
    s.setFinale(true);
    frame('bay');
    assert.ok(!scene.live.has('glass') && s.finalePad && s._nodes.musicBus.gain.eff > 0);
    ctx.currentTime += 33;
    frame('bay');
    await Promise.all(scene.pending.values());
    frame('bay');
    assert.ok(scene.live.has('glass'), 'the finale does not disable the soundtrack forever');
    s.fadeWorld();
    assert.equal(scene.live.size, 0);
    const run = { course: { speed: 50 }, speed: 50, vx: 0, seed: 0, elapsed: 0 };
    s.updateArcade('race', run, 1);
    await Promise.all(scene.pending.values());
    s.updateArcade('race', run, 1);
    assert.ok(scene.live.has('slip') && !scene.live.has('kite'));
    assert.equal(s.updateArcade('race', run, 0), true);
    const motor = scene.live.get('slip');
    const rate = motor.rate;
    run.speed = 75;
    run.boosting = true;
    s.updateArcade('race', run, 0);
    assert.ok(motor.rate > rate && scene.live.get('kite').src.loop);
    s.setMusic(false);
    s.updateArcade('race', run, 0);
    assert.ok(!scene.live.has('kite') && scene.live.has('slip'), 'music toggle keeps the motor');
    s.updateArcade('paused', run, 0);
    assert.ok(motor.src.stopped && !scene.live.size);
  } finally {
    globalThis.fetch = realFetch;
  }
}

// --- synthesis: sabineRT60, zone IR and footstep PCM ─────────────────────────
// The generators below are the offline bake that the static beds, the lazy
// voices and the footstep bank all come from, so they carry the contract on
// their own: finite output, documented lengths, documented peaks and
// documented determinism — all with no mock involved.
{
  // Textbook Sabine closed form for a uniform-absorption room, clamped to
  // [0.15, 2.2] seconds.
  const dims = [18, 5.2, 16];
  const [w, h, d] = dims;
  const volume = w * h * d;
  const surface = 2 * (w * h + w * d + h * d);
  const reference = Math.min(2.2, Math.max(0.15, (0.161 * volume) / (surface * 0.12)));
  assert.ok(Math.abs(sabineRT60(dims, 0.12) - reference) < 1e-9, 'sabineRT60 matches the closed form');

  // Clamping holds at both ends.
  assert.ok(sabineRT60([0.5, 0.5, 0.5], 0.5) >= 0.15, 'tiny rooms clamp to the minimum tail');
  assert.ok(sabineRT60([60, 8, 60], 0.01) <= 2.2, 'large rooms clamp to the maximum tail');

  // Physics: a bigger room rings longer, more absorption shortens the tail.
  assert.ok(sabineRT60([30, 5.2, 16], 0.12) > sabineRT60(dims, 0.12), 'bigger room rings longer');
  assert.ok(sabineRT60(dims, 0) > sabineRT60(dims, 0.3), 'more absorption shortens the tail');

  // Absorption at zero is clamped rather than divided through — no NaN.
  const zero = sabineRT60(dims, 0);
  assert.ok(Number.isFinite(zero) && zero > 0, `zero absorption stays finite (${zero})`);
}

{
  const acoustics = ZONE_ACOUSTICS.bay;
  const sr = 48000;
  const ir = generateZoneIR(acoustics, sr, 1001);
  const preSamples = Math.round(ir.preDelay * sr);
  const tailSamples = Math.round(ir.rt60 * sr);

  assert.equal(ir.left.length, preSamples + tailSamples, 'buffer length is pre-delay + tail');
  assert.equal(ir.right.length, ir.left.length, 'both channels share the length');

  // The lead-in is exactly the pre-delay, and it is silent.
  for (let i = 0; i < preSamples; i++) {
    assert.equal(ir.left[i], 0, 'pre-delay is silent (left)');
    assert.equal(ir.right[i], 0, 'pre-delay is silent (right)');
  }

  // Normalized to unit total energy per channel across the tail.
  let eL = 0, eR = 0;
  for (let i = preSamples; i < ir.left.length; i++) {
    eL += ir.left[i] * ir.left[i];
    eR += ir.right[i] * ir.right[i];
  }
  assert.ok(Math.abs(eL - 1) < 0.05, `left channel energy ~1 (${eL.toFixed(4)})`);
  assert.ok(Math.abs(eR - 1) < 0.05, `right channel energy ~1 (${eR.toFixed(4)})`);

  // Deterministic for a seed, decorrelated between channels.
  const again = generateZoneIR(acoustics, sr, 1001);
  assert.deepEqual(again.left, ir.left, 'same seed reproduces the left buffer');
  assert.deepEqual(again.right, ir.right, 'same seed reproduces the right buffer');
  assert.ok(again.left.some((v, i) => v !== again.right[i]), 'left and right are not identical');

  // The tail is faded out at the end, not truncated mid-oscillation.
  const peak = Math.max(...ir.left.map(Math.abs));
  assert.ok(Math.abs(ir.left[ir.left.length - 1]) < 0.1 * peak, 'tail fades out');

  // Every room the engine can instantiate actually builds a finite IR.
  for (const [zone, ac] of Object.entries(ZONE_ACOUSTICS)) {
    const zIr = generateZoneIR(ac, 8000, 7);
    assert.ok(zIr.left.length > 0 && zIr.right.length === zIr.left.length, `${zone} builds a finite IR`);
    for (let i = 0; i < zIr.left.length; i++) {
      assert.ok(Number.isFinite(zIr.left[i]) && Number.isFinite(zIr.right[i]), `${zone} sample ${i} is finite`);
    }
  }
}

{
  for (const surface of FOOTSTEP_SURFACES) {
    const step = generateFootstepSample(surface, 'step', 0, 48000);
    const land = generateFootstepSample(surface, 'land', 0, 48000);
    assert.equal(step.length, Math.round(0.145 * 48000), `${surface} step length`);
    assert.equal(land.length, Math.round(0.22 * 48000), `${surface} land length`);
    const stepPeak = Math.max(...step.map(Math.abs));
    const landPeak = Math.max(...land.map(Math.abs));
    assert.ok(Math.abs(stepPeak - 0.78) < 0.03, `${surface} step peaks at ~0.78 (${stepPeak.toFixed(4)})`);
    assert.ok(Math.abs(landPeak - 0.9) < 0.03, `${surface} land peaks at ~0.9 (${landPeak.toFixed(4)})`);
  }

  // Deterministic per (surface, kind, variant); variants diverge.
  const stepA = generateFootstepSample('deck', 'step', 3, 48000);
  const stepB = generateFootstepSample('deck', 'step', 3, 48000);
  assert.deepEqual(stepA, stepB, 'same (surface, kind, variant) reproduces the buffer');
  const v0 = generateFootstepSample('deck', 'step', 0, 48000);
  const v1 = generateFootstepSample('deck', 'step', 1, 48000);
  assert.ok(v0.some((v, i) => v !== v1[i]), 'different variants differ');

  // Every surface is audibly distinct, and land differs from step.
  for (let i = 0; i < FOOTSTEP_SURFACES.length; i++) {
    for (let j = i + 1; j < FOOTSTEP_SURFACES.length; j++) {
      const bufA = generateFootstepSample(FOOTSTEP_SURFACES[i], 'step', 0, 48000);
      const bufB = generateFootstepSample(FOOTSTEP_SURFACES[j], 'step', 0, 48000);
      let diff = 0;
      for (let k = 0; k < bufA.length; k++) diff += Math.abs(bufA[k] - bufB[k]);
      const meanDiff = diff / bufA.length;
      assert.ok(meanDiff > 0.05, `${FOOTSTEP_SURFACES[i]} and ${FOOTSTEP_SURFACES[j]} are distinct (mean abs diff ${meanDiff.toFixed(4)})`);
    }
  }
  const stepDeck = generateFootstepSample('deck', 'step', 0, 48000);
  const landDeck = generateFootstepSample('deck', 'land', 0, 48000);
  assert.ok(landDeck.slice(0, stepDeck.length).some((v, i) => v !== stepDeck[i]), 'land differs from step');

  // An unknown surface falls back to the deck profile and its seed, matching
  // playFootstep's `?? this._footsteps.deck` fallback.
  assert.deepEqual(generateFootstepSample('no-such-surface', 'step', 0, 48000), stepDeck, 'unknown surface falls back to deck');
}

// --- Exocraft rover cues and adaptive motor response ------------------------
{
  const s = fresh();
  for (const name of ['roverJump', 'roverLand', 'roverBoost', 'roverDriftBoost']) {
    assert.equal(typeof CUES[name], 'function', `${name} cue is registered`);
    s.play(name, { gain: 0.8 });
  }
  s.update({ zone: 'outdoors', camera, rover: { speed: 12, throttle: 1, boosting: false, drifting: false, airborne: false } });
  const baseFreq = s._nodes.roverOsc1.frequency.eff;
  const baseNoise = s._nodes.roverNoiseGain.gain.eff;
  s.update({ zone: 'outdoors', camera, rover: { speed: 22, throttle: 1, boosting: true, drifting: false, airborne: false } });
  assert.ok(s._nodes.roverOsc1.frequency.eff > baseFreq + 20, 'turbo boost sweeps rover motor pitch higher');
  s.update({ zone: 'outdoors', camera, rover: { speed: 14, throttle: 1, boosting: false, drifting: true, airborne: false } });
  assert.ok(s._nodes.roverNoiseGain.gain.eff > baseNoise + 0.15, 'powerslide drift boosts gravel/dust noise');
  s.update({ zone: 'outdoors', camera, rover: { speed: 14, throttle: 0, boosting: false, drifting: false, airborne: true } });
  assert.ok(s._nodes.roverNoiseGain.gain.eff < baseNoise, 'airborne jump unloads tire noise');
}

// --- Ibis-7 shuttle pulse drive, barrel roll & asteroid mining cues ---------
{
  const s = fresh();
  for (const name of ['shuttleBoost', 'shuttleRoll', 'shuttleCannon', 'asteroidHit', 'asteroidCrack']) {
    assert.equal(typeof CUES[name], 'function', `${name} cue is registered`);
    s.play(name, { gain: 0.8 });
  }
  s.update({ zone: 'space', camera, shuttle: { thrust: 0.7, space: 1, landed: false, boosting: false, boostTimer: 0, rollTimer: 0 } });
  const baseLP = s._nodes.thrusterLP.frequency.eff;
  const baseHP = s._nodes.thrusterHP.frequency.eff;
  s.update({ zone: 'space', camera, shuttle: { thrust: 0.7, space: 1, landed: false, boosting: true, boostTimer: 0, rollTimer: 0 } });
  assert.ok(s._nodes.thrusterLP.frequency.eff > baseLP + 400, 'pulse boost opens shuttle thruster lowpass');
  s.update({ zone: 'space', camera, shuttle: { thrust: 0.7, space: 1, landed: false, boosting: false, boostTimer: 0, rollTimer: 0.4 } });
  assert.ok(s._nodes.thrusterHP.frequency.eff > baseHP + 150, 'barrel roll sweeps shuttle thruster highpass');
}

// Every procedural cue releases its entire graph after the last source ends.
{
  const ctx = new MockCtx();
  ctx.createStereoPanner = () => ctx._node('stereo', ['pan']);
  ctx.createWaveShaper = () => ctx._node('drive');
  const noise = {
    pink: ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate),
    white: ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate),
  };
  for (const [name, cue] of Object.entries(CUES)) {
    const first = ctx.nodes.length;
    cue({
      ctx, name, noise, now: ctx.currentTime, vol: 1, pitch: 1, freq: null, delay: 0,
      connectOut: node => node.connect(ctx.destination),
      cleanup: nodes => nodes.forEach(node => node.disconnect()),
    });
    const nodes = ctx.nodes.slice(first);
    const sources = nodes.filter(node => node.started);
    const tail = sources.filter(node => node.onended);
    const end = (node) => {
      const [start, offset = 0, length = Infinity] = node.args;
      let naturalEnd = Infinity;
      if (node.kind === 'buf') {
        assert.equal(node.playbackRate.last, undefined, name + ' uses a constant buffer rate');
        assert.equal(node.detune.last, undefined, name + ' uses constant buffer detune');
        const rate = node.playbackRate.value * 2 ** (node.detune.value / 1200);
        naturalEnd = start + Math.min(length, Math.max(0, node.buffer.duration - offset)) / rate;
      }
      return Math.min(node.stopTime ?? Infinity, naturalEnd);
    };
    const endings = sources.map(end);
    assert.ok(endings.every(Number.isFinite), name + ' schedules an end for every source');
    assert.equal(tail.length, 1, name + ' uses one cleanup');
    assert.equal(end(tail[0]), Math.max(...endings), name + ' lets the last source finish');
    assert.ok(nodes.every(node => !node.disconnected), name + ' keeps nodes connected until then');
    tail[0].onended();
    assert.ok(nodes.every(node => node.disconnected), name + ' releases every node');
  }
}

// --- fray and tether share the 5-node vibrato graph with distinct parameters --
{
  const runCue = (name, { vol = 0.8, pitch = 1.25 } = {}) => {
    const ctx = new MockCtx();
    const first = ctx.nodes.length;
    CUES[name]({
      ctx, name, noise: {}, now: ctx.currentTime, vol, pitch, freq: null, delay: 0,
      connectOut: node => node.connect(ctx.destination),
      cleanup: nodes => nodes.forEach(node => node.disconnect()),
    });
    return { ctx, nodes: ctx.nodes.slice(first) };
  };

  // fray: 5-node vibrato graph (carrier osc, vib LFO, vibGain, bandpass filter, env)
  {
    const vol = 0.8;
    const pitch = 1.25;
    const { ctx, nodes } = runCue('fray', { vol, pitch });
    assert.equal(nodes.length, 5, 'fray builds 5 nodes');
    const [osc, vib, vibGain, filt, env] = nodes;
    assert.equal(osc.type, 'sine');
    assert.equal(osc.frequency.eff, 392 * pitch);
    assert.equal(vib.type, 'sine');
    assert.equal(vib.frequency.value, 11);
    assert.equal(vibGain.gain.value, 55 * pitch);
    assert.deepEqual(vib.out, [vibGain]);
    assert.deepEqual(vibGain.out, [osc.frequency]);
    assert.equal(filt.type, 'bandpass');
    assert.equal(filt.frequency.value, 1400);
    assert.equal(filt.Q.value, 2.2);
    assert.deepEqual(osc.out, [filt]);
    assert.deepEqual(filt.out, [env]);
    assert.deepEqual(env.out, [ctx.destination]);
    assert.equal(env.gain.linear.value, 0.12 * vol);
    assert.equal(env.gain.linear.time, ctx.currentTime + 0.06);
    assert.equal(env.gain.eff, 0.0006);
    assert.equal(osc.stopTime, ctx.currentTime + 0.55 + 0.02);
    assert.equal(vib.stopTime, ctx.currentTime + 0.55 + 0.02);
    vib.onended();
    assert.ok(nodes.every(n => n.disconnected), 'fray releases all 5 nodes');
  }

  // tether: 5-node vibrato graph + 2-node triangle pluck; cleanup waits for longer vibrato source
  {
    const vol = 0.75;
    const pitch = 1.1;
    const { ctx, nodes } = runCue('tether', { vol, pitch });
    assert.equal(nodes.length, 7, 'tether builds 5 vibrato nodes plus 2 pluck nodes');
    const [osc, vib, vibGain, filt, env, pluckOsc, pluckEnv] = nodes;
    assert.equal(osc.type, 'sine');
    assert.equal(osc.frequency.eff, 118 * pitch);
    assert.equal(vib.type, 'sine');
    assert.equal(vib.frequency.value, 5.4);
    assert.equal(vibGain.gain.value, 14 * pitch);
    assert.deepEqual(vib.out, [vibGain]);
    assert.deepEqual(vibGain.out, [osc.frequency]);
    assert.equal(filt.type, 'lowpass');
    assert.equal(filt.frequency.value, 520);
    assert.equal(filt.Q.value, 0.9);
    assert.deepEqual(osc.out, [filt]);
    assert.deepEqual(filt.out, [env]);
    assert.deepEqual(env.out, [ctx.destination]);
    assert.equal(env.gain.linear.value, 0.15 * vol);
    assert.equal(env.gain.linear.time, ctx.currentTime + 0.045);
    assert.equal(env.gain.eff, 0.0006);
    assert.equal(osc.stopTime, ctx.currentTime + 0.62 + 0.02);
    assert.equal(vib.stopTime, ctx.currentTime + 0.62 + 0.02);
    assert.equal(pluckOsc.type, 'triangle');
    assert.equal(pluckOsc.frequency.eff, 262 * pitch);
    assert.equal(pluckOsc.stopTime, ctx.currentTime + 0.18);
    assert.equal(pluckEnv.gain.linear.value, 0.06 * vol);
    assert.equal(pluckEnv.gain.linear.time, ctx.currentTime + 0.008);
    assert.equal(pluckOsc.onended, undefined, 'shorter triangle pluck does not own cue cleanup');
    assert.equal(typeof vib.onended, 'function', 'longer vibrato source owns cue cleanup');
    vib.onended();
    assert.ok(nodes.every(n => n.disconnected), 'tether releases all 7 nodes');
  }
}

// --- The two pulse guns should sustain past the initial impact. -------------
{
  const s = fresh();
  const { ctx } = s;
  const fire = () => {
    const start = ctx.nodes.length;
    s.play('shuttleCannon', { gain: 0.82 });
    return ctx.nodes.slice(start);
  };
  ctx.createStereoPanner = () => ctx._node('stereo', ['pan']);
  const first = fire();
  const wings = first.filter(n => n.kind === 'stereo');
  assert.equal(wings.length, 2);
  assert.ok(wings[0].pan.value * wings[1].pan.value < 0, 'opposite wings');
  for (const wing of wings) {
    assert.deepEqual(wing.out, [s.mix.effects]);
    assert.ok(first.some(n => n.out.includes(wing) && n.gain?.linear?.time >= ctx.currentTime + .05 &&
      n.gain.linear.value > .07), 'each bolt still has body after 50 ms');
  }
  const tails = first.filter(n => n.kind === 'buf' && n.buffer === s._noise.pink);
  assert.equal(tails.length, 2);
  assert.ok(tails.every(n => n.args[2] > .3), 'exhaust outlasts the next round');
  const stagger = Math.abs(tails[0].args[0] - tails[1].args[0]);
  assert.ok(stagger > .005 && stagger < .02, 'two discharges in a single volley');
  ctx.currentTime += .1; // overclocked fighter
  const second = fire();
  tails.find(n => n.onended).onended();
  assert.ok(first.every(n => n.disconnected), 'the last tail releases the entire volley');
  assert.ok(second.every(n => !n.disconnected), 'overlapping volleys retire independently');
}

// --- On-foot volleys. The weapon body and each reflection share one lifetime.
{
  const s = fresh();
  const { ctx } = s;
  ctx.createWaveShaper = () => ctx._node('drive');
  const fire = (frame, name = 'blaster') => {
    const start = ctx.nodes.length;
    s.play(name, { frame });
    const nodes = ctx.nodes.slice(start);
    const sources = nodes.filter(n => n.started);
    const end = n => n.kind === 'buf' ? n.args[0] + n.args[2] : n.stopTime;
    const tails = sources.filter(n => n.onended);
    assert.equal(tails.length, 1, 'one cleanup per discharge');
    assert.equal(end(tails[0]), Math.max(...sources.map(end)), 'let the longest layer finish');
    assert.ok(nodes.some(n => n.out.includes(s.mix.effects)), 'effects bus controls the shot');
    return {
      nodes,
      noise: sources.filter(n => n.kind === 'buf'),
      tones: sources.filter(n => n.kind === 'osc'),
      retire() {
        tails[0].onended();
        assert.ok(nodes.every(n => n.disconnected), 'release all nodes, including panners and drives');
      },
    };
  };
  const rover = fire(); // the rover has no frame, and stereo panning is optional
  const mono = fire('shrike');
  assert.equal(mono.noise.length, 2, 'both barrels fire with a mono context');
  mono.retire();
  ctx.createStereoPanner = () => ctx._node('stereo', ['pan']);
  const shots = Object.fromEntries(FRAMES.map(f => [f.id, fire(f.id)]));
  const { rook, finch, ibis, shrike, afterglow } = shots;
  assert.deepEqual(rover.tones.map(n => n.type), rook.tones.map(n => n.type), 'default to the pulse carbine');
  assert.ok(rook.tones.some(n => n.type === 'sawtooth'), 'carbine plasma carrier');
  assert.ok(finch.noise.some(n => n.args[0] > ctx.currentTime + .16), 'pump cycles after the blast');
  assert.ok(ibis.tones.some(n => n.args[0] > ctx.currentTime && n.stopTime > ctx.currentTime + .4), 'rail coil rings out');
  const ports = shrike.nodes.filter(n => n.kind === 'stereo');
  assert.equal(ports.length, 2);
  assert.ok(ports[0].pan.value * ports[1].pan.value < 0, 'opposing repeater barrels');
  const offset = shrike.noise[1].args[0] - shrike.noise[0].args[0];
  assert.ok(offset > .02 && offset < .05, 'second barrel follows inside one volley');
  assert.equal(afterglow.tones.filter(n => n.stopTime > ctx.currentTime + .6).length, 2, 'two sustaining bow overtones');
  ctx.currentTime += .1;
  const next = fire('shrike');
  for (const shot of [rover, ...Object.values(shots)]) shot.retire();
  assert.ok(next.nodes.every(n => !n.disconnected), 'cleanup leaves the following burst intact');
  next.retire();
  for (const name of ['plasmaLance', 'boltHit', 'boltCrit']) fire(undefined, name).retire();
}

// --- Exo-suit tactical mobility cues ----------------------------------------
{
  const s = fresh();
  for (const name of ['exoDash', 'exoSlide', 'exoSlideJump', 'exoSlamStart', 'exoSlam', 'exoSlamHit']) {
    assert.equal(typeof CUES[name], 'function', `${name} cue is registered`);
    s.play(name, { gain: 0.8 });
  }
}

// --- Lazy zone IRs, 2-slot convolver pool, and lazy footstep synthesis -------
{
  // Register 20 extra zones and verify registerZones() stays lightweight (< 50 ms, no synthesis).
  const extraZones = Array.from({ length: 20 }, (_, i) => ({
    id: `_testZone${i}`,
    acoustics: { dims: [10 + i, 4, 8], absorption: 0.15 },
  }));
  const bootSound = new Sound();
  const t0 = performance.now();
  bootSound.registerZones(extraZones);
  const prepMs = performance.now() - t0;
  assert.ok(prepMs < 50, `registerZones stays lightweight (${prepMs.toFixed(2)} ms)`);
  assert.equal(bootSound._irBuffers.size, 0, 'registerZones() allocates no zone IR AudioBuffers');
  assert.equal(bootSound._footsteps, null, 'registerZones() allocates no footstep AudioBuffers');

  const prevRICGlobal = globalThis.requestIdleCallback;
  const prevCancelRICGlobal = globalThis.cancelIdleCallback;
  const installMockRIC = () => {
    const queue = [];
    const cancelled = [];
    let nextId = 1;
    globalThis.requestIdleCallback = (cb, opts) => {
      const id = nextId++;
      queue.push({ id, cb, opts });
      return id;
    };
    globalThis.cancelIdleCallback = (id) => {
      cancelled.push(id);
      const idx = queue.findIndex((item) => item.id === id);
      if (idx !== -1) queue.splice(idx, 1);
    };
    return {
      queue,
      cancelled,
      stepOne(deadline) {
        const item = queue.shift();
        if (!item) return false;
        item.cb(deadline);
        return true;
      },
      drainUntil(pred, maxSlices = 500) {
        let count = 0;
        while (queue.length && !pred() && count < maxSlices) {
          queue.shift().cb({ didTimeout: false, timeRemaining: () => 50 });
          count++;
        }
        return count;
      },
    };
  };
  const restoreRIC = () => {
    if (prevRICGlobal === undefined) delete globalThis.requestIdleCallback;
    else globalThis.requestIdleCallback = prevRICGlobal;
    if (prevCancelRICGlobal === undefined) delete globalThis.cancelIdleCallback;
    else globalThis.cancelIdleCallback = prevCancelRICGlobal;
  };

  try {
    // Unlock at both 44.1 kHz and 48 kHz: exactly 2 ConvolverNodes wired to master, 0 upfront IRs/footsteps.
    for (const rate of [44100, 48000]) {
      const PrevCtx = globalThis.window.AudioContext;
      const ric = installMockRIC();
      let createBufferCalls = 0;
      class RateCtx extends MockCtx {
        constructor() {
          super();
          this.sampleRate = rate;
        }
        createBuffer(ch, len, sr) {
          createBufferCalls++;
          const buf = super.createBuffer(ch, len, sr);
          buf.numberOfChannels = ch;
          buf.sampleRate = sr;
          return buf;
        }
      }
      globalThis.window.AudioContext = RateCtx;
      try {
        const s = new Sound();
        s.unlock();
        const convs = s.ctx.nodes.filter((n) => n.kind === 'conv');
        assert.equal(convs.length, 2, `exactly 2 ConvolverNodes wired at ${rate} Hz (got ${convs.length})`);
        for (const c of convs) {
          assert.equal(c.normalize, false, 'ConvolverNode preserves equal-energy IR scaling');
          assert.ok(c.out.includes(s.master), 'ConvolverNode is wired to master');
          assert.equal(c.buffer, undefined, 'no upfront IR buffer assigned on unlock');
        }
        assert.equal(s._irBuffers.size, 0, `no zone IR synthesized on unlock at ${rate} Hz`);
        assert.deepEqual(Object.keys(s._footsteps), [], `no footsteps synthesized on unlock at ${rate} Hz`);
        assert.equal(createBufferCalls, 2, 'only white and pink noise buffers are allocated on unlock');

        // Enter 'bay': does not block the frame; promotes 'bay' to the front of chunked warmup.
        s.update({ zone: 'bay', camera });
        assert.equal(s._irBuffers.size, 0, 'entering unwarmed bay allocates no IR synchronously');
        assert.equal(createBufferCalls, 2, 'no buffer allocated during Sound.update() on cold zone');
        assert.equal(s._warmupQueue[0]?.type, 'zoneIR', 'missing zone IR promoted to front of warmup queue');
        assert.equal(s._warmupQueue[0]?.zone, 'bay', 'bay is prioritized at front of warmup queue');
        assert.ok(s._reverbPool.every((slot) => slot.zone === null && slot.mix === 0), 'audio stays dry while bay IR builds');

        // Step chunked warmup until bay IR completes: attaches to slot A and fades in over REVERB_FADE_SEC.
        const baySlices = ric.drainUntil(() => s._irBuffers.has('bay'));
        assert.ok(baySlices >= 1, 'bay IR completes across bounded idle slices');
        assert.equal(s._irBuffers.size, 1, 'prioritized bay IR completes before other zones');
        const bayBuf = s._irBuffers.get('bay');
        assert.equal(bayBuf.numberOfChannels, 2, 'zone IR buffer is stereo');
        assert.equal(bayBuf.sampleRate, rate, `zone IR built at ${rate} Hz`);
        const slotA = s._reverbPool.find((slot) => slot.zone === 'bay');
        const slotB = s._reverbPool.find((slot) => slot !== slotA);
        assert.ok(slotA && slotA.conv.buffer === bayBuf, 'slot A holds bay IR buffer once warmup completes');
        assert.equal(slotB.zone, null, 'slot B stays idle until a second room is entered');

        for (let i = 0; i < 6; i++) {
          s.ctx.currentTime += 0.06;
          s.update({ zone: 'bay', camera });
        }
        assert.equal(slotA.mix, 1, 'bay slot reaches full mix after 0.3 s');
        assert.ok(Math.abs(slotA.send.gain.eff - 0.36) < 1e-6, 'bay slot reaches REVERB_WET_GAIN (0.36)');

        // Walk into 'cryo': promotes cryo without blocking, then assigns cryo IR to slot B and crossfades.
        const beforeCryo = createBufferCalls;
        s.ctx.currentTime += 0.05;
        s.update({ zone: 'cryo', camera });
        assert.equal(createBufferCalls, beforeCryo, 'entering unwarmed cryo allocates no IR synchronously');
        assert.equal(s._warmupQueue[0]?.zone, 'cryo', 'cryo promoted to front of warmup queue');
        ric.drainUntil(() => s._irBuffers.has('cryo'));
        assert.equal(slotB.zone, 'cryo', 'slot B takes cryo once chunked IR finishes');
        assert.equal(slotB.conv.buffer, s._irBuffers.get('cryo'), 'slot B holds cryo IR buffer');
        s.ctx.currentTime += 0.05;
        s.update({ zone: 'cryo', camera });
        assert.ok(slotA.mix < 1 && slotA.mix > 0, 'slot A fades down during doorway crossfade');
        assert.ok(slotB.mix > 0 && slotB.mix < 1, 'slot B fades up during doorway crossfade');

        // Rapid back-and-forth back into 'bay' mid-fade: reuses slot A without reassigning buffer.
        const bayMixMid = slotA.mix;
        const cryoMixMid = slotB.mix;
        const beforeBack = createBufferCalls;
        s.ctx.currentTime += 0.05;
        s.update({ zone: 'bay', camera });
        assert.equal(createBufferCalls, beforeBack, 'rapid return to bay reuses cached IR buffer');
        assert.equal(slotA.zone, 'bay', 'slot A still holds bay');
        assert.equal(slotA.conv.buffer, bayBuf, 'slot A buffer untouched mid-fade');
        assert.ok(slotA.mix > bayMixMid, 'bay ramps back up cleanly');
        assert.ok(slotB.mix < cryoMixMid, 'cryo fades back down cleanly');

        // Let bay finish, enter hallway (prioritize + complete, evicting cryo from slot B),
        // then return to cryo: cryo's cached AudioBuffer is reused without calling createBuffer again.
        for (let i = 0; i < 6; i++) {
          s.ctx.currentTime += 0.06;
          s.update({ zone: 'bay', camera });
        }
        assert.equal(slotB.mix, 0, 'slot B faded to 0');
        s.ctx.currentTime += 0.05;
        s.update({ zone: 'hallway', camera });
        ric.drainUntil(() => s._irBuffers.has('hallway'));
        s.ctx.currentTime += 0.05;
        s.update({ zone: 'hallway', camera });
        assert.equal(slotB.zone, 'hallway', 'slot B takes hallway');
        for (let i = 0; i < 6; i++) {
          s.ctx.currentTime += 0.06;
          s.update({ zone: 'hallway', camera });
        }
        const beforeCryoAgain = createBufferCalls;
        s.ctx.currentTime += 0.05;
        s.update({ zone: 'cryo', camera });
        assert.equal(createBufferCalls, beforeCryoAgain, 're-entering cryo reuses cached AudioBuffer');
        assert.equal(slotA.zone, 'cryo', 'inactive slot A loads cached cryo buffer');

        // Leaving an unwarmed zone before its IR finishes caches the IR without attaching it to a slot.
        s.ctx.currentTime += 0.05;
        s.update({ zone: 'pod', camera });
        assert.equal(s._warmupQueue[0]?.zone, 'pod', 'pod promoted to front');
        s.ctx.currentTime += 0.05;
        s.update({ zone: 'outdoors', camera });
        ric.drainUntil(() => s._irBuffers.has('pod'));
        assert.ok(s._irBuffers.has('pod'), 'pod IR still finishes and caches in background');
        assert.ok(s._reverbPool.every((slot) => slot.zone !== 'pod'), 'pod is not attached after leaving for outdoors');

        // Walking outdoors fades both slots to 0.
        for (let i = 0; i < 7; i++) {
          s.ctx.currentTime += 0.06;
          s.update({ zone: 'outdoors', camera });
        }
        assert.equal(slotA.mix, 0, 'slot A fades to 0 outdoors');
        assert.equal(slotB.mix, 0, 'slot B fades to 0 outdoors');
        assert.equal(slotA.send.gain.eff, 0, 'slot A send gain is 0 outdoors');
        assert.equal(slotB.send.gain.eff, 0, 'slot B send gain is 0 outdoors');

        // fadeWorld() fades both pool slots to 0.
        s.ctx.currentTime += 0.05;
        s.update({ zone: 'bay', camera });
        assert.ok(s._reverbPool.some((slot) => slot.mix > 0), 'bay is active before fadeWorld');
        s.fadeWorld();
        for (const slot of s._reverbPool) {
          assert.equal(slot.mix, 0, 'fadeWorld zeros slot mix');
          assert.equal(slot.send.gain.eff, 0, 'fadeWorld fades slot send gain to 0');
        }
      } finally {
        globalThis.window.AudioContext = PrevCtx;
        restoreRIC();
      }
    }

    // Bit-for-bit identity: chunked zone IR synthesis produces identical stereo PCM to generateZoneIR().
    {
      const ric = installMockRIC();
      try {
        const s = fresh();
        const zonesToCheck = ['bay', 'cryo', 'hallway', 'pod', 'airlock', 'cabin', 'cockpit', 'concourse'];
        ric.drainUntil(() => zonesToCheck.every((z) => s._irBuffers.has(z)), 2000);
        for (const [idx, zone] of zonesToCheck.entries()) {
          const cached = s._irBuffers.get(zone);
          assert.ok(cached, `chunked warmup built IR for ${zone}`);
          const direct = generateZoneIR(ZONE_ACOUSTICS[zone], s.ctx.sampleRate, 1000 + (idx + 1) * 37);
          assert.deepEqual(cached.getChannelData(0), direct.left, `${zone} left IR matches generateZoneIR bit-for-bit`);
          assert.deepEqual(cached.getChannelData(1), direct.right, `${zone} right IR matches generateZoneIR bit-for-bit`);
        }
      } finally {
        restoreRIC();
      }
    }

    // Single-variant lazy footstep synthesis and fallback to 'deck'.
    {
      const ric = installMockRIC();
      try {
        let bufAllocCount = 0;
        const s = fresh();
        const origCreateBuffer = s.ctx.createBuffer.bind(s.ctx);
        s.ctx.createBuffer = (...args) => { bufAllocCount++; return origCreateBuffer(...args); };

        assert.deepEqual(Object.keys(s._footsteps), [], 'footstep bank starts empty');
        s.playFootstep('deck', 'step');
        assert.deepEqual(Object.keys(s._footsteps), ['deck'], 'only deck synthesized on first deck step');
        assert.equal(bufAllocCount, 1, 'exactly 1 footstep buffer synthesized synchronously on cold miss');
        assert.equal(s._footsteps.deck.step.length, 1, '1 step variant cached on first deck step');
        assert.equal(s._footsteps.deck.land.length, 0, 'land variants remain unallocated until needed or warmed');

        // Repeat deck step and unknown surface fallback reuse cached 'deck' step with zero allocations.
        const beforeRepeatStep = bufAllocCount;
        s.playFootstep('deck', 'step');
        s.playFootstep('no-such-surface', 'step');
        assert.equal(bufAllocCount, beforeRepeatStep, 'cached deck step and unknown surface fallback allocate no buffers');
        assert.deepEqual(Object.keys(s._footsteps), ['deck'], 'unknown surface does not pollute cache');

        // First deck land allocates exactly 1 land buffer; unknown surface land reuses it.
        s.playFootstep('deck', 'land');
        assert.equal(bufAllocCount, beforeRepeatStep + 1, 'first deck land allocates exactly 1 buffer');
        assert.equal(s._footsteps.deck.land.length, 1);
        s.playFootstep('no-such-surface', 'land');
        assert.equal(bufAllocCount, beforeRepeatStep + 1, 'unknown surface land reuses cached deck land');

        // All 5 surfaces in FOOTSTEP_SURFACES synthesize lazily (1 per surface+kind) and play immediately.
        for (const surface of FOOTSTEP_SURFACES) {
          const beforeNodes = s.ctx.nodes.length;
          s.playFootstep(surface, 'step');
          s.playFootstep(surface, 'land');
          assert.ok(s._footsteps[surface], `${surface} bank is cached`);
          assert.equal(s._footsteps[surface].step.length, 1, `${surface} has 1 step variant before warmup`);
          assert.equal(s._footsteps[surface].land.length, 1, `${surface} has 1 land variant before warmup`);
          const played = s.ctx.nodes.slice(beforeNodes).filter((n) => n.kind === 'buf' && n.started);
          assert.equal(played.length, 2, `${surface} plays both step and land`);
          assert.ok(s._footsteps[surface].step.includes(played[0].buffer), `${surface} step uses matching buffer`);
          assert.ok(s._footsteps[surface].land.includes(played[1].buffer), `${surface} land uses matching buffer`);
        }
        assert.equal(bufAllocCount, FOOTSTEP_SURFACES.length * 2, 'only 1 step + 1 land allocated per surface before warmup');

        // Draining the warmup queue fills all 7 step and 7 land variants for every surface
        // and all stereo IR buffers in ZONE_ACOUSTICS.
        ric.drainUntil(() => ric.queue.length === 0, 2000);
        for (const surface of FOOTSTEP_SURFACES) {
          assert.equal(s._footsteps[surface].step.length, 7, `${surface} warmed to 7 step variants`);
          assert.equal(s._footsteps[surface].land.length, 7, `${surface} warmed to 7 land variants`);
        }
        for (const zone of Object.keys(ZONE_ACOUSTICS)) {
          assert.ok(s._irBuffers.has(zone), `warmup filled stereo IR for ${zone}`);
        }
      } finally {
        restoreRIC();
      }
    }

    // Deadline-budgeted idle warmup via requestIdleCallback + re-unlock safety.
    {
      const ric = installMockRIC();
      try {
        const s = fresh();
        assert.equal(ric.queue.length, 1, 'unlock schedules idle PCM warm-up when available');
        assert.deepEqual(Object.keys(s._footsteps), [], 'no surfaces warmed synchronously');
        assert.equal(s._irBuffers.size, 0, 'no zone IRs warmed synchronously');

        // Exhausted deadline (timeRemaining() === 0, didTimeout === false) yields without doing work.
        ric.stepOne({ didTimeout: false, timeRemaining: () => 0 });
        assert.deepEqual(Object.keys(s._footsteps), [], 'exhausted deadline performs no synthesis');
        assert.equal(ric.queue.length, 1, 'exhausted deadline reschedules warmup');

        // Tight deadline (starts at 3 ms then drops to 0 after 1 unit) warms exactly 1 footstep variant.
        let calls = 0;
        ric.stepOne({ didTimeout: false, timeRemaining: () => (calls++ === 0 ? 3 : 0) });
        const warmedVariants = Object.values(s._footsteps).reduce(
          (acc, bank) => acc + bank.step.length + bank.land.length,
          0,
        );
        assert.equal(warmedVariants, 1, 'tight deadline warms exactly 1 footstep variant per slice');
        assert.equal(ric.queue.length, 1, 'more warmup slices scheduled after yielding');

        // Registering a new zone after unlock enqueues its IR for warmup.
        const dynamicZone = { id: '_dynamicWarmupZone', acoustics: { dims: [8, 4, 6], absorption: 0.2 } };
        try {
          s.registerZones([dynamicZone]);
          assert.equal(s._irBuffers.has(dynamicZone.id), false, 'dynamic registerZones does not synthesize synchronously');
          ric.drainUntil(() => ric.queue.length === 0, 2000);
          for (const surface of FOOTSTEP_SURFACES) {
            assert.equal(s._footsteps[surface].step.length, 7, `${surface} warmed all 7 step variants`);
            assert.equal(s._footsteps[surface].land.length, 7, `${surface} warmed all 7 land variants`);
          }
          assert.ok(s._irBuffers.has(dynamicZone.id), 'dynamically registered zone IR warmed in idle queue');
        } finally {
          delete ZONE_ACOUSTICS[dynamicZone.id];
        }

        // Re-unlocking a Sound instance after its context is cleared cancels pending callbacks,
        // re-arms idle warm-up, resets caches, and ignores stale callbacks from the previous context.
        s.ctx = null;
        s.unlock();
        assert.equal(ric.queue.length, 1, 're-unlock re-arms idle warm-up');
        assert.deepEqual(Object.keys(s._footsteps), [], 're-unlock resets footstep cache');
        assert.equal(s._irBuffers.size, 0, 're-unlock resets zone IR cache');
        const oldEntry = ric.queue[0];
        s.ctx = null;
        s.unlock();
        assert.ok(ric.cancelled.includes(oldEntry.id), 'second re-unlock cancels prior idle callback handle');
        assert.equal(ric.queue.length, 1, 'second re-unlock schedules a fresh warm-up callback');
        oldEntry.cb({ didTimeout: false, timeRemaining: () => 50 });
        assert.deepEqual(Object.keys(s._footsteps), [], 'stale idle callback from prior context is ignored');
        assert.equal(s._irBuffers.size, 0, 'stale idle callback does not populate IR cache');
        ric.drainUntil(() => ric.queue.length === 0, 2000);
        for (const surface of FOOTSTEP_SURFACES) {
          assert.equal(s._footsteps[surface].step.length, 7, `re-unlocked session warms ${surface} step`);
          assert.equal(s._footsteps[surface].land.length, 7, `re-unlocked session warms ${surface} land`);
        }
        assert.ok(Object.keys(ZONE_ACOUSTICS).every((z) => s._irBuffers.has(z)), 're-unlocked session warms all zone IRs');
      } finally {
        restoreRIC();
      }
    }

    // setTimeout fallback when requestIdleCallback is unavailable (e.g. Safari).
    {
      const prevTimeout = globalThis.setTimeout;
      const prevClearTimeout = globalThis.clearTimeout;
      const timers = [];
      const cleared = [];
      let nextTimerId = 1;
      delete globalThis.requestIdleCallback;
      globalThis.setTimeout = (cb, ms) => {
        const id = nextTimerId++;
        timers.push({ id, cb, ms });
        return id;
      };
      globalThis.clearTimeout = (id) => {
        cleared.push(id);
        const idx = timers.findIndex((t) => t.id === id);
        if (idx !== -1) timers.splice(idx, 1);
      };
      try {
        const s = fresh();
        assert.equal(timers.length, 1, 'fallback schedules warmup via setTimeout when requestIdleCallback is missing');
        assert.deepEqual(Object.keys(s._footsteps), [], 'no footsteps warmed synchronously in fallback mode');
        assert.equal(s._irBuffers.size, 0, 'no zone IRs warmed synchronously in fallback mode');

        // Re-unlock cancels pending setTimeout and ignores stale callback.
        const staleTimer = timers[0];
        s.ctx = null;
        s.unlock();
        assert.ok(cleared.includes(staleTimer.id), 're-unlock calls clearTimeout on pending fallback timer');
        assert.equal(timers.length, 1, 're-unlock schedules fresh fallback timer');
        staleTimer.cb();
        assert.deepEqual(Object.keys(s._footsteps), [], 'stale setTimeout callback is ignored');

        // Draining fallback timers warms all footsteps and zone IRs.
        let guard = 0;
        while (timers.length && guard++ < 2000) {
          timers.shift().cb();
        }
        for (const surface of FOOTSTEP_SURFACES) {
          assert.equal(s._footsteps[surface].step.length, 7, `fallback warms all 7 ${surface} step variants`);
          assert.equal(s._footsteps[surface].land.length, 7, `fallback warms all 7 ${surface} land variants`);
        }
        for (const zone of Object.keys(ZONE_ACOUSTICS)) {
          assert.ok(s._irBuffers.has(zone), `fallback warms stereo IR for ${zone}`);
        }
      } finally {
        globalThis.setTimeout = prevTimeout;
        globalThis.clearTimeout = prevClearTimeout;
        restoreRIC();
      }
    }
  } finally {
    for (const z of extraZones) delete ZONE_ACOUSTICS[z.id];
  }
}

// --- Migrated tone() cues: waveform, frequency, detune, stop time & cleanup -
{
  const s = fresh();
  const { ctx } = s;
  const playCue = (name, opts) => {
    const start = ctx.nodes.length;
    s.play(name, opts);
    const nodes = ctx.nodes.slice(start);
    return {
      nodes,
      oscs: nodes.filter((n) => n.kind === 'osc'),
    };
  };

  // Non-detuned migrated cue: scan (4 alternating sine/triangle notes, no detune)
  {
    const now = ctx.currentTime;
    const { nodes, oscs } = playCue('scan', { pitch: 1 });
    assert.equal(oscs.length, 4, 'scan builds 4 tonal oscillators');
    assert.deepEqual(oscs.map((o) => o.type), ['sine', 'triangle', 'sine', 'triangle'], 'scan alternates waveforms');
    assert.deepEqual(oscs.map((o) => o.frequency.eff), [330, 440, 554.37, 659.25], 'scan schedules chord frequencies');
    assert.ok(oscs.every((o) => o.detune.last === undefined && o.detune.eff === 0), 'scan omits detune scheduling');
    assert.ok(Math.abs(oscs[3].stopTime - (now + 3 * 0.065 + 0.55)) < 1e-9, 'scan schedules final stop time');
    oscs[3].onended();
    assert.ok(nodes.every((n) => n.disconnected), 'scan cleanup disconnects all nodes');
  }

  // Non-detuned migrated cue: dock (3 sine chimes + 1 triangle rumble)
  {
    const now = ctx.currentTime;
    const { nodes, oscs } = playCue('dock', { pitch: 1 });
    assert.equal(oscs.length, 4, 'dock builds 3 chime oscillators plus rumble');
    assert.deepEqual(oscs.map((o) => o.type), ['sine', 'sine', 'sine', 'triangle'], 'dock preserves chime + rumble types');
    assert.deepEqual(oscs.slice(0, 3).map((o) => o.frequency.eff), [440, 554.37, 659.25], 'dock chime frequencies match');
    assert.ok(oscs.every((o) => o.detune.last === undefined), 'dock omits detune scheduling');
    assert.ok(Math.abs(oscs[2].stopTime - (now + 0.18 + 0.52)) < 1e-9, 'dock chime stop time matches');
    assert.ok(Math.abs(oscs[3].stopTime - (now + 0.64)) < 1e-9, 'dock rumble stop time matches');
    oscs[2].onended();
    assert.ok(nodes.every((n) => n.disconnected), 'dock cleanup disconnects all nodes');
  }

  // Detuned migrated cue (scheduled detune automation): choir
  {
    const now = ctx.currentTime;
    const { nodes, oscs } = playCue('choir', { pitch: 1 });
    assert.equal(oscs.length, 5, 'choir builds 5 species voices');
    assert.ok(oscs.every((o) => o.type === 'sine'), 'choir uses sine oscillators');
    assert.deepEqual(oscs.map((o) => o.frequency.eff), [412.0, 528.0, 349.23, 659.25, 784.0], 'choir frequencies match');
    assert.deepEqual(oscs.map((o) => o.detune.last), [-10, -5, 0, 5, 10], 'choir schedules exact cent detunes including 0');
    assert.ok(Math.abs(oscs[4].stopTime - (now + 4 * 0.055 + 2.3)) < 1e-9, 'choir final stop time matches');
    oscs[4].onended();
    assert.ok(nodes.every((n) => n.disconnected), 'choir cleanup disconnects all nodes');
  }

  // Detuned migrated cues (constant detune offsets): sagetree & roost
  {
    const now = ctx.currentTime;
    const { nodes, oscs } = playCue('sagetree', { pitch: 1 });
    assert.equal(oscs.length, 5, 'sagetree builds thunk, 3 cascade voices, and swell');
    assert.deepEqual(oscs.map((o) => o.type), ['triangle', 'sine', 'sine', 'sine', 'sine'], 'sagetree waveforms match');
    assert.deepEqual(oscs.slice(1, 4).map((o) => o.frequency.eff), [392.0, 493.88, 587.33], 'sagetree cascade frequencies match');
    assert.deepEqual(oscs.slice(1, 4).map((o) => o.detune.eff), [-5, 0, 5], 'sagetree applies constant detune offsets');
    assert.equal(oscs[0].detune.eff, 0, 'sagetree thunk omits detune');
    assert.equal(oscs[4].detune.eff, 0, 'sagetree swell omits detune');
    assert.ok(Math.abs(oscs[3].stopTime - (now + 0.06 + 2 * 0.09 + 1.02)) < 1e-9, 'sagetree cascade stop time matches');
    oscs[3].onended();
    assert.ok(nodes.every((n) => n.disconnected), 'sagetree cleanup disconnects all nodes');
  }

  {
    const now = ctx.currentTime;
    const { nodes, oscs } = playCue('roost', { pitch: 1 });
    assert.equal(oscs.length, 5, 'roost builds pluck, 3 cascade voices, and breath');
    assert.deepEqual(oscs.map((o) => o.type), ['triangle', 'sine', 'sine', 'sine', 'sine'], 'roost waveforms match');
    assert.deepEqual(oscs.slice(1, 4).map((o) => o.frequency.eff), [784.00, 987.77, 1174.66], 'roost cascade frequencies match');
    assert.deepEqual(oscs.slice(1, 4).map((o) => o.detune.eff), [-5, 0, 5], 'roost applies constant detune offsets');
    assert.ok(Math.abs(oscs[3].stopTime - (now + 0.16 + 2 * 0.12 + 0.95)) < 1e-9, 'roost cascade stop time matches');
    oscs[3].onended();
    assert.ok(nodes.every((n) => n.disconnected), 'roost cleanup disconnects all nodes');
  }

  // Refactored helper families: chimetree, compass, driftstone, milestone, kite, goalScore
  {
    const now = ctx.currentTime;
    const { nodes, oscs } = playCue('chimetree', { pitch: 1 });
    assert.equal(oscs.length, 6, 'chimetree builds knock, 4 cascade voices, and low anchor');
    assert.deepEqual(oscs.map((o) => o.type), ['triangle', 'sine', 'sine', 'sine', 'sine', 'triangle'], 'chimetree waveforms match');
    assert.deepEqual(oscs.slice(1, 5).map((o) => o.frequency.eff), [587.33, 880.0, 1174.66, 1568.0], 'chimetree cascade frequencies match');
    assert.deepEqual(oscs.slice(1, 5).map((o) => o.detune.last), [-9, -3, 3, 9], 'chimetree schedules exact set detune automation');
    assert.ok(oscs[0].detune.last === undefined && oscs[5].detune.last === undefined, 'chimetree knock and anchor omit detune');
    assert.ok(Math.abs(oscs[4].stopTime - (now + 0.12 + 3 * 0.13 + 1.0)) < 1e-9, 'chimetree cascade stop time matches');
    oscs[4].onended();
    assert.ok(nodes.every((n) => n.disconnected), 'chimetree cleanup disconnects all nodes');
  }

  {
    const now = ctx.currentTime;
    const { nodes, oscs } = playCue('compass', { pitch: 1 });
    assert.equal(oscs.length, 5, 'compass builds tick, anchor, 2 cascade voices, and breath');
    assert.deepEqual(oscs.map((o) => o.type), ['triangle', 'triangle', 'sine', 'sine', 'sine'], 'compass waveforms match');
    assert.deepEqual(oscs.slice(2, 4).map((o) => o.frequency.eff), [293.66, 440.0], 'compass cascade frequencies match');
    assert.deepEqual(oscs.slice(2, 4).map((o) => o.detune.eff), [-3, 3], 'compass applies constant numeric detune offsets');
    assert.ok(oscs.slice(2, 4).every((o) => o.detune.last === undefined), 'compass does not schedule set detune automation');
    assert.ok(Math.abs(oscs[3].stopTime - (now + 0.15 + 0.16 + 0.95)) < 1e-9, 'compass cascade stop time matches');
    oscs[3].onended();
    assert.ok(nodes.every((n) => n.disconnected), 'compass cleanup disconnects all nodes');
  }

  {
    const now = ctx.currentTime;
    const { nodes, oscs } = playCue('driftstone', { pitch: 1 });
    assert.equal(oscs.length, 4, 'driftstone builds notch and 3 triangle ladder voices');
    assert.ok(oscs.every((o) => o.type === 'triangle'), 'driftstone uses triangle oscillators');
    assert.deepEqual(oscs.slice(1, 4).map((o) => o.frequency.eff), [523.25, 659.25, 784.0], 'driftstone ladder frequencies match');
    assert.deepEqual(oscs.slice(1, 4).map((o) => o.detune.last), [-7, 0, 7], 'driftstone schedules exact set detune automation');
    assert.ok(Math.abs(oscs[3].stopTime - (now + 0.06 + 2 * 0.09 + 1.35)) < 1e-9, 'driftstone ladder stop time matches');
    oscs[3].onended();
    assert.ok(nodes.every((n) => n.disconnected), 'driftstone cleanup disconnects all nodes');
  }

  {
    const now = ctx.currentTime;
    const { nodes, oscs } = playCue('milestone', { pitch: 1 });
    assert.equal(oscs.length, 5, 'milestone builds anchor, 3 triad voices, and shimmer');
    assert.deepEqual(oscs.map((o) => o.type), ['sine', 'triangle', 'triangle', 'triangle', 'sine'], 'milestone waveforms match');
    assert.deepEqual(oscs.map((o) => o.frequency.eff), [196, 392, 523.25, 659.25, 783.99], 'milestone frequencies match');
    assert.ok(oscs.every((o) => o.detune.last === undefined && o.detune.eff === 0), 'milestone omits detune');
    assert.ok(Math.abs(oscs[0].stopTime - (now + 1.5)) < 1e-9, 'milestone anchor stop time matches');
    assert.ok(Math.abs(oscs[4].stopTime - (now + 0.30 + 1.15)) < 1e-9, 'milestone shimmer stop time matches');
    oscs[0].onended();
    assert.ok(nodes.every((n) => n.disconnected), 'milestone cleanup disconnects all nodes');
  }

  {
    const now = ctx.currentTime;
    const { nodes, oscs } = playCue('kite', { pitch: 1 });
    const bufs = nodes.filter((n) => n.kind === 'buf');
    assert.equal(oscs.length, 4, 'kite builds 3 whistle cascade voices and swell');
    assert.ok(oscs.every((o) => o.type === 'sine'), 'kite uses sine oscillators');
    assert.deepEqual(oscs.slice(0, 3).map((o) => o.frequency.eff), [1318.5 * 1.5, 1760.0 * 1.5, 2637.0 * 1.5], 'kite whistle pitch sweeps match');
    assert.equal(oscs[3].frequency.eff, 659.25, 'kite swell frequency matches');
    assert.ok(oscs.every((o) => o.detune.last === undefined && o.detune.eff === 0), 'kite omits detune');
    assert.equal(bufs.length, 1, 'kite builds one pink-noise sweep');
    assert.ok(Math.abs(bufs[0].stopTime - (now + 0.90)) < 1e-9, 'kite preserves explicit noise stop time');
    assert.ok(Math.abs(oscs[2].stopTime - (now + 0.10 + 2 * 0.09 + 0.75)) < 1e-9, 'kite cascade stop time matches');
    oscs[2].onended();
    assert.ok(nodes.every((n) => n.disconnected), 'kite cleanup disconnects all nodes');
  }

  {
    const now = ctx.currentTime;
    const { nodes, oscs } = playCue('goalScore', { pitch: 1 });
    assert.equal(oscs.length, 4, 'goalScore builds 4 arpeggio voices');
    assert.deepEqual(oscs.map((o) => o.type), ['triangle', 'sine', 'triangle', 'sine'], 'goalScore alternates triangle/sine');
    assert.deepEqual(oscs.map((o) => o.frequency.eff), [523.25, 659.25, 783.99, 1046.5], 'goalScore frequencies match');
    assert.ok(oscs.every((o) => o.detune.last === undefined && o.detune.eff === 0), 'goalScore omits detune');
    assert.ok(Math.abs(oscs[3].stopTime - (now + 3 * 0.055 + 0.68)) < 1e-9, 'goalScore final stop time matches');
    oscs[3].onended();
    assert.ok(nodes.every((n) => n.disconnected), 'goalScore cleanup disconnects all nodes');

    const ch = playCue('chapterComplete', { pitch: 1 });
    assert.equal(ch.oscs.length, 5, 'chapterComplete builds 5 arpeggio voices');
    assert.deepEqual(ch.oscs.map((o) => o.type), ['triangle', 'sine', 'triangle', 'sine', 'triangle'], 'chapterComplete alternates triangle/sine');
    assert.deepEqual(ch.oscs.map((o) => o.frequency.eff), [349.23, 440, 523.25, 659.25, 783.99], 'chapterComplete frequencies match');
    assert.ok(Math.abs(ch.oscs[4].stopTime - (now + 4 * 0.095 + 0.68)) < 1e-9, 'chapterComplete final stop time matches');
    ch.oscs[4].onended();
    assert.ok(ch.nodes.every((n) => n.disconnected), 'chapterComplete cleanup disconnects all nodes');
  }
}

// --- Web Audio compatibility fallbacks & graceful disable -------------------
{
  const savedWindow = globalThis.window;
  const savedWarn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args);

  // Non-identity camera matrix: position (10, 2, -5), forward (0, 0, -1), up (0, 1, 0)
  // Column-major: col0=(1,0,0,0), col1=(0,1,0,0), col2=(0,0,1,0), col3=(10,2,-5,1)
  const testCam = {
    position: { x: 10, y: 2, z: -5 },
    matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 2, -5, 1] },
  };

  // Firefox-like standard AudioContext: PannerNode has AudioParams, but
  // AudioListener only exposes legacy setPosition/setOrientation (bug 1283029).
  class FirefoxListenerMockCtx extends MockCtx {
    constructor() {
      super();
      const listener = this._node('listener');
      listener.posCalls = [];
      listener.oriCalls = [];
      listener.setPosition = (x, y, z) => listener.posCalls.push([x, y, z]);
      listener.setOrientation = (fx, fy, fz, ux, uy, uz) => listener.oriCalls.push([fx, fy, fz, ux, uy, uz]);
      this.listener = listener;
    }
  }

  class PartialMockCtx extends MockCtx {
    constructor() {
      super();
      this.listener = this._node('listener');
    }
    createPanner() {
      return this._node('panner');
    }
  }

  try {
    // 1. Standard AudioContext + AudioParam spatial setters
    globalThis.window = { AudioContext: MockCtx };
    const std = new Sound();
    std.unlock();
    std.update({ zone: 'bay', camera: testCam });
    const stdListener = std.ctx.listener;
    assert.deepEqual(
      [stdListener.positionX.eff, stdListener.positionY.eff, stdListener.positionZ.eff],
      [10, 2, -5],
      'standard listener updates positionX/Y/Z AudioParams',
    );
    assert.deepEqual(
      [
        stdListener.forwardX.eff + 0, stdListener.forwardY.eff + 0, stdListener.forwardZ.eff + 0,
        stdListener.upX.eff + 0, stdListener.upY.eff + 0, stdListener.upZ.eff + 0,
      ],
      [0, 0, -1, 0, 1, 0],
      'standard listener updates forwardX/Y/Z and upX/Y/Z AudioParams',
    );
    std.play('scan', { at: { x: 4, y: 5, z: -6 } });
    const stdPanner = std.ctx.nodes.find((n) => n.kind === 'panner');
    assert.ok(stdPanner, 'spatial cue creates a panner under standard AudioContext');
    assert.deepEqual(
      [stdPanner.positionX.eff, stdPanner.positionY.eff, stdPanner.positionZ.eff],
      [4, 5, -6],
      'standard panner updates positionX/Y/Z AudioParams',
    );

    // 2. Standard unprefixed AudioContext with Firefox-like listener (setPosition/setOrientation)
    //    and modern PannerNode AudioParams (Mozilla bug 1283029)
    globalThis.window = { AudioContext: FirefoxListenerMockCtx };
    const ff = new Sound();
    ff.unlock();
    assert.equal(ff.disabled, false, 'Sound initializes with Firefox-like AudioListener');
    assert.equal(ff.unlocked, true, 'Sound unlocks with Firefox-like AudioListener');
    assert.ok(ff.ctx instanceof FirefoxListenerMockCtx, 'uses standard unprefixed AudioContext constructor');
    ff.update({ zone: 'bay', camera: testCam });
    assert.deepEqual(ff.ctx.listener.posCalls.at(-1), [10, 2, -5], 'listener falls back to setPosition');
    assert.deepEqual(
      ff.ctx.listener.oriCalls.at(-1).map((v) => v + 0),
      [0, 0, -1, 0, 1, 0],
      'listener falls back to setOrientation',
    );
    ff.play('scan', { at: { x: 4, y: 5, z: -6 } });
    const ffPanner = ff.ctx.nodes.find((n) => n.kind === 'panner');
    assert.ok(ffPanner, 'spatial cue creates a panner under Firefox-like AudioContext');
    assert.deepEqual(
      [ffPanner.positionX.eff, ffPanner.positionY.eff, ffPanner.positionZ.eff],
      [4, 5, -6],
      'panner still uses positionX/Y/Z AudioParams when listener uses legacy setters',
    );
    assert.equal(warnings.length, 0, 'no warnings emitted for Firefox-like AudioListener');

    // 3. Partial Web Audio implementation lacking both AudioParams and legacy setters
    globalThis.window = { AudioContext: PartialMockCtx };
    const partial = new Sound();
    partial.unlock();
    assert.equal(partial.disabled, false, 'Sound initializes on partial Web Audio implementation');
    partial.update({ zone: 'bay', camera: testCam });
    partial.play('scan', { at: { x: 1, y: 2, z: 3 } });
    assert.equal(warnings.length, 0, 'partial listener/panner without spatial setters does not throw');

    // 4. Missing AudioContext disables cleanly
    globalThis.window = {};
    const missing = new Sound();
    const missingReasons = [];
    missing.setUnavailableHandler((reason) => missingReasons.push(reason));
    missing.unlock();
    assert.equal(missing.disabled, true, 'Sound disables when no AudioContext is available');
    assert.equal(missing.ctx, null, 'no AudioContext is created when Web Audio is unavailable');
    assert.equal(missing.unlocked, false, 'Sound does not unlock without Web Audio');
    assert.equal(missing.unavailableReason, 'AudioContext not supported', 'exposes unavailableReason');
    assert.deepEqual(missingReasons, ['AudioContext not supported'], 'notifies unavailable handler once');
    assert.equal(warnings.length, 1, 'warns once when Web Audio is unavailable');
    missing.unlock();
    missing.update({ zone: 'bay', camera: testCam });
    missing.play('scan');
    assert.equal(warnings.length, 1, 'subsequent calls stay silent after disabling');
    assert.equal(missingReasons.length, 1, 'unavailable handler is not re-fired');

    // 5. AudioContext constructor throwing disables cleanly and never retries
    let attempts = 0;
    globalThis.window = {
      AudioContext: class BrokenCtx {
        constructor() {
          attempts++;
          throw new Error('Hardware audio blocked');
        }
      },
    };
    const broken = new Sound();
    const brokenReasons = [];
    broken.setUnavailableHandler((reason) => brokenReasons.push(reason));
    broken.unlock();
    broken.unlock();
    broken.update({ zone: 'bay', camera: testCam });
    assert.equal(attempts, 1, 'failed AudioContext is never re-created');
    assert.equal(broken.disabled, true, 'Sound disables when AudioContext throws');
    assert.equal(broken.unavailableReason, 'Hardware audio blocked', 'captures thrown error reason');
    assert.deepEqual(brokenReasons, ['Hardware audio blocked'], 'notifies unavailable handler on throw');
    // Late handler registration still receives the already-disabled state.
    const lateReasons = [];
    broken.setUnavailableHandler((reason) => lateReasons.push(reason));
    assert.deepEqual(lateReasons, ['Hardware audio blocked'], 'late handler receives current unavailable state');
  } finally {
    globalThis.window = savedWindow;
    console.warn = savedWarn;
  }
}

// --- Pause ducking: propulsion silences, ambience & music duck, menu cues work ---
{
  const s = fresh();
  const rover = { speed: 18, throttle: 0.9, boosting: true, drifting: false, airborne: false };
  const shuttle = { thrust: 0.85, space: 0.1, landed: false, boosting: true, cockpit: false };
  const crystal = { dist: 5, scanned: false, freq: 440, x: 1, y: 1, z: 1 };
  const horn = { active: true, dist: 5, x: 2, y: 0, z: 2 };
  const frost = { active: true, fade: 0.9 };

  // Build up active beds, vehicles, EVA, lazy voices, and fallback pad across frames
  for (let i = 0; i < 40; i++) {
    s.ctx.currentTime += 1 / 30;
    s.update({
      zone: 'outdoors',
      camera,
      rover,
      shuttle,
      evaThrust: 0.8,
      crystal,
      horn,
      frost,
      paused: false,
    });
  }
  const activeWind = s._nodes.windBus.gain.eff;
  const activeRover = s._nodes.roverBus.gain.eff;
  const activeThruster = s._nodes.thrusterBus.gain.eff;
  const activeEva = s._nodes.evaBus.gain.eff;
  const activePad = s._nodes.musicBus.gain.eff;
  const activeCrystal = s.crystalHum.gain;
  const activeHorn = s.hornHum.gain;
  const activeFrost = s.frostHum.gain;
  assert.ok(activeWind > 0.1, 'wind bed is active before pause');
  assert.ok(activeRover > 0.1, 'rover motor is active before pause');
  assert.ok(activeThruster > 0.1, 'shuttle thruster is active before pause');
  assert.ok(activeEva > 0.1, 'EVA pack is active before pause');
  assert.ok(activePad > 0.05, 'fallback music pad is active before pause');
  assert.ok(activeCrystal > 0.02 && activeHorn > 0.005 && activeFrost > 0.005, 'lazy voices are active before pause');

  // Pause: vehicle/thruster/EVA buses ramp to 0; ambience, lazy voices & pad duck
  s.ctx.currentTime += 1 / 30;
  s.update({
    zone: 'outdoors',
    camera,
    rover,
    shuttle,
    evaThrust: 0.8,
    crystal,
    horn,
    frost,
    paused: true,
  });
  assert.equal(s._nodes.roverBus.gain.eff, 0, 'roverBus ramps to 0 while paused');
  assert.equal(s._nodes.thrusterBus.gain.eff, 0, 'thrusterBus ramps to 0 while paused');
  assert.equal(s._nodes.evaBus.gain.eff, 0, 'evaBus ramps to 0 while paused');
  assert.ok(s._nodes.windBus.gain.eff > 0 && s._nodes.windBus.gain.eff < activeWind * 0.5, 'windBus ducks while paused');
  assert.ok(s._nodes.musicBus.gain.eff > 0 && s._nodes.musicBus.gain.eff < activePad * 0.5, 'fallback musicBus pad ducks while paused');
  assert.ok(s.crystalHum.gain < activeCrystal * 0.5, 'crystal hum ducks while paused');
  assert.ok(s.hornHum.gain < activeHorn * 0.5, 'landmark hum ducks while paused');
  assert.ok(s.frostHum.gain < activeFrost * 0.5, 'sky shimmer ducks while paused');
  assert.equal(s.ctx.state, 'running', 'AudioContext stays running while paused');

  // Menu cues still play while paused
  s.soundscape.buffers.set('foley', { duration: 20 });
  const nodesBeforeCue = s.ctx.nodes.length;
  assert.equal(s.playEffect('click', 0.16), true, 'menu click effect plays while paused');
  s.play('chime', { gain: 0.5 });
  assert.ok(s.ctx.nodes.length > nodesBeforeCue, 'menu cues still play while paused');

  // Resume restores gains smoothly
  s.ctx.currentTime += 1 / 30;
  s.update({
    zone: 'outdoors',
    camera,
    rover,
    shuttle,
    evaThrust: 0.8,
    crystal,
    horn,
    frost,
    paused: false,
  });
  assert.ok(s._nodes.roverBus.gain.eff > 0.1, 'roverBus restores on resume');
  assert.ok(s._nodes.thrusterBus.gain.eff > 0.1, 'thrusterBus restores on resume');
  assert.ok(s._nodes.evaBus.gain.eff > 0.1, 'evaBus restores on resume');
  assert.ok(s._nodes.windBus.gain.eff > activeWind * 0.8, 'windBus restores on resume');
  assert.ok(s._nodes.musicBus.gain.eff > activePad * 0.8, 'fallback musicBus pad restores on resume');

  // Station, cabin, suit, core, and orbit beds also duck while paused, and orbitPing is skipped
  const s2 = fresh();
  s2.registerZones([{ id: 'engineering' }]);
  for (let i = 0; i < 40; i++) {
    s2.ctx.currentTime += 1 / 30;
    s2.update({ zone: 'engineering', camera, aboard: true, coreMode: 'OVERDRIVE', paused: false });
  }
  const activeStation = s2._nodes.stationBus.gain.eff;
  const activeCore = s2._voices.get('core').bus.gain.eff;
  assert.ok(activeStation > 0.1, 'stationBus is active before pause');
  assert.ok(activeCore > 0.05, 'core voice is active before pause');
  s2.ctx.currentTime += 1 / 30;
  s2.update({ zone: 'engineering', camera, aboard: true, coreMode: 'OVERDRIVE', paused: true });
  assert.ok(s2._nodes.stationBus.gain.eff > 0 && s2._nodes.stationBus.gain.eff < activeStation * 0.5, 'stationBus ducks while paused');
  assert.ok(s2._voices.get('core').bus.gain.eff > 0 && s2._voices.get('core').bus.gain.eff < activeCore * 0.5, 'core voice ducks while paused');

  // Cabin and suit beds duck while paused
  const sCabin = fresh();
  for (let i = 0; i < 40; i++) {
    sCabin.ctx.currentTime += 1 / 30;
    sCabin.update({ zone: 'cabin', camera, paused: false });
  }
  const activeCabin = sCabin._nodes.cabinBus.gain.eff;
  assert.ok(activeCabin > 0.1, 'cabinBus is active before pause');
  sCabin.ctx.currentTime += 1 / 30;
  sCabin.update({ zone: 'cabin', camera, paused: true });
  assert.ok(sCabin._nodes.cabinBus.gain.eff > 0 && sCabin._nodes.cabinBus.gain.eff < activeCabin * 0.5, 'cabinBus ducks while paused');

  const sSuit = fresh();
  for (let i = 0; i < 40; i++) {
    sSuit.ctx.currentTime += 1 / 30;
    sSuit.update({ zone: 'eva', camera, spaceMix: 0.95, paused: false });
  }
  const activeSuit = sSuit._nodes.suitBus.gain.eff;
  const activeOrbit = sSuit.orbitHum.gain;
  assert.ok(activeSuit > 0.1, 'suitBus is active before pause');
  assert.ok(activeOrbit > 0.01, 'orbitHum is active before pause');
  sSuit.ctx.currentTime += 1 / 30;
  sSuit.update({ zone: 'eva', camera, spaceMix: 0.95, paused: true });
  assert.ok(sSuit._nodes.suitBus.gain.eff > 0 && sSuit._nodes.suitBus.gain.eff < activeSuit * 0.5, 'suitBus ducks while paused');
  assert.ok(sSuit.orbitHum.gain < activeOrbit * 0.5, 'orbitHum ducks while paused');

  // Deep orbit: orbitPing must not fire while paused even if timer is at 0
  const s3 = fresh();
  s3._orbitPingTimer = 0.001;
  s3.ctx.currentTime += 1 / 30;
  s3.update({ zone: 'eva', camera, spaceMix: 0.95, paused: true });
  const nodesAfterPausedOrbit = s3.ctx.nodes.length;
  s3.ctx.currentTime += 1 / 30;
  s3.update({ zone: 'eva', camera, spaceMix: 0.95, paused: true });
  assert.equal(s3.ctx.nodes.length, nodesAfterPausedOrbit, 'orbitPing does not fire while paused');
  assert.ok(s3._orbitPingTimer > 0, 'orbitPing timer does not count down while paused');
}

// --- Soundscape.world() stops slip foley and ducks meadow/hull loops on pause ---
{
  const s = fresh();
  const scene = s.soundscape;
  // Pre-seed decoded buffers so soundscape.world() starts loops synchronously
  for (const name of ['meadow', 'hull', 'slip', 'plains', 'glass']) {
    scene.buffers.set(name, { duration: 60.2 });
  }
  const shuttle = { landed: false, thrust: 0.7 };
  scene.world({ zone: 'outdoors', camera, shuttle, sun: 0.4, jetting: true, paused: false }, true);
  assert.ok(scene.live.has('meadow'), 'meadow loop starts outdoors');
  assert.ok(scene.live.has('slip'), 'slip foley starts while jetting');
  const meadowActive = scene.live.get('meadow').level;
  const slipVoice = scene.live.get('slip');

  scene.world({ zone: 'outdoors', camera, shuttle, sun: 0.4, jetting: true, paused: true }, true);
  assert.equal(scene.live.has('slip'), false, 'slip foley stops during pause');
  assert.equal(slipVoice.gain.gain.eff, 0, 'slip foley gain ramps to 0 on pause');
  assert.ok(scene.live.get('meadow').level < meadowActive * 0.5, 'meadow loop ducks during pause');
  assert.equal(scene.live.get('plains').level, 0.14, 'recorded score ducks during pause');

  scene.world({ zone: 'bay', camera, paused: false }, true);
  const hullActive = scene.live.get('hull').level;
  scene.world({ zone: 'bay', camera, paused: true }, true);
  assert.ok(scene.live.get('hull').level < hullActive * 0.5, 'hull loop ducks during pause');
}

// --- Dirty-checking: AudioParam & listener calls drop to 0 when steady -------
{
  function countParamCalls(ctx) {
    let targets = 0;
    let values = 0;
    for (const node of ctx.nodes) {
      for (const v of Object.values(node)) {
        if (v && typeof v === 'object' && typeof v.targetCalls === 'number') {
          targets += v.targetCalls;
          values += v.valueCalls;
        }
      }
    }
    return { targets, values };
  }

  function makeCam(px, py, pz, yaw = 0) {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    return {
      position: { y: py },
      matrixWorld: {
        elements: [
          c, 0, -s, 0,
          0, 1, 0, 0,
          s, 0, c, 0,
          px, py, pz, 1,
        ],
      },
    };
  }

  // 1. Stationary outdoors: first frame initializes everything; steady-state frames emit 0 calls
  const s = fresh();
  const parkedRover = { speed: 0, throttle: 0, boosting: false, drifting: false, airborne: false };
  const landedShuttle = { thrust: 0, space: 0, landed: true, boosting: false, cockpit: false };
  const cam0 = makeCam(12, 2, -8, 0);

  const initBefore = countParamCalls(s.ctx);
  s.update({ zone: 'outdoors', camera: cam0, rover: parkedRover, shuttle: landedShuttle });
  const initAfter = countParamCalls(s.ctx);
  assert.equal(initAfter.values - initBefore.values, 9, 'first frame initializes all 9 listener AudioParams');
  assert.ok(initAfter.targets - initBefore.targets >= 21, 'first frame initializes all 21 continuous AudioParams');

  // Settle the 0.5s wind bed crossfade
  for (let i = 0; i < 40; i++) {
    s.ctx.currentTime += 1 / 30;
    s.update({ zone: 'outdoors', camera: cam0, rover: parkedRover, shuttle: landedShuttle });
  }

  // Repeated stationary frames should schedule 0 setTargetAtTime and 0 setValueAtTime calls
  const steadyBefore = countParamCalls(s.ctx);
  for (let i = 0; i < 10; i++) {
    s.ctx.currentTime += 1 / 60;
    s.update({ zone: 'outdoors', camera: cam0, rover: parkedRover, shuttle: landedShuttle });
  }
  const steadyAfter = countParamCalls(s.ctx);
  assert.equal(steadyAfter.targets - steadyBefore.targets, 0, 'stationary outdoors frames emit 0 setTargetAtTime calls');
  assert.equal(steadyAfter.values - steadyBefore.values, 0, 'stationary outdoors frames emit 0 setValueAtTime calls');

  // 2. Camera movement: translation only, rotation only, and sub-epsilon jitter
  const camJitter = makeCam(12 + 1e-5, 2, -8 - 1e-5, 1e-5);
  const jitterBefore = countParamCalls(s.ctx);
  s.ctx.currentTime += 1 / 60;
  s.update({ zone: 'outdoors', camera: camJitter, rover: parkedRover, shuttle: landedShuttle });
  const jitterAfter = countParamCalls(s.ctx);
  assert.equal(jitterAfter.values - jitterBefore.values, 0, 'sub-epsilon camera jitter emits 0 listener calls');
  assert.equal(s._listenerPos, camJitter.matrixWorld.elements, '_listenerPos always tracks latest camera matrix');

  const camMoved = makeCam(15, 2, -8, 0);
  const moveBefore = countParamCalls(s.ctx);
  s.ctx.currentTime += 1 / 60;
  s.update({ zone: 'outdoors', camera: camMoved, rover: parkedRover, shuttle: landedShuttle });
  const moveAfter = countParamCalls(s.ctx);
  assert.equal(moveAfter.values - moveBefore.values, 3, 'pure translation updates only the 3 position AudioParams');
  assert.equal(s.ctx.listener.positionX.eff, 15, 'listener positionX updates on translation');

  const camRotated = makeCam(15, 2, -8, Math.PI / 4);
  const rotBefore = countParamCalls(s.ctx);
  s.ctx.currentTime += 1 / 60;
  s.update({ zone: 'outdoors', camera: camRotated, rover: parkedRover, shuttle: landedShuttle });
  const rotAfter = countParamCalls(s.ctx);
  assert.equal(rotAfter.values - rotBefore.values, 6, 'pure rotation updates only the 6 orientation AudioParams');

  // 3. Exact transition to 0 always schedules even from a tiny non-zero cached value
  const tinyParam = s._nodes.stationBus.gain;
  s._setTarget(tinyParam, 0.1, s.ctx.currentTime, 0.03);
  s._setTarget(tinyParam, 5e-5, s.ctx.currentTime, 0.03);
  const zeroBefore = tinyParam.targetCalls;
  s._setTarget(tinyParam, 0, s.ctx.currentTime, 0.03);
  assert.equal(tinyParam.targetCalls - zeroBefore, 1, 'exact transition from tiny non-zero to 0 always schedules');
  assert.equal(tinyParam.eff, 0, 'exact transition to 0 sets target to 0');
  s._setTarget(tinyParam, 0, s.ctx.currentTime, 0.03);
  assert.equal(tinyParam.targetCalls - zeroBefore, 1, 'subsequent 0 target is skipped once cached at 0');

  // 4. Pause toggles schedule ducking/restore, then settle back to 0 calls
  const pauseToggleBefore = countParamCalls(s.ctx);
  s.ctx.currentTime += 1 / 60;
  s.update({ zone: 'outdoors', camera: camRotated, rover: parkedRover, shuttle: landedShuttle, paused: true });
  const pauseToggleAfter = countParamCalls(s.ctx);
  assert.ok(pauseToggleAfter.targets > pauseToggleBefore.targets, 'pausing schedules ducked bus targets');

  const pausedSteadyBefore = countParamCalls(s.ctx);
  for (let i = 0; i < 5; i++) {
    s.ctx.currentTime += 1 / 60;
    s.update({ zone: 'outdoors', camera: camRotated, rover: parkedRover, shuttle: landedShuttle, paused: true });
  }
  const pausedSteadyAfter = countParamCalls(s.ctx);
  assert.equal(pausedSteadyAfter.targets - pausedSteadyBefore.targets, 0, 'repeated paused frames emit 0 setTargetAtTime calls');
  assert.equal(pausedSteadyAfter.values - pausedSteadyBefore.values, 0, 'repeated paused frames emit 0 setValueAtTime calls');

  const windBeforeResume = s._nodes.windBus.gain.eff;
  s.ctx.currentTime += 1 / 60;
  s.update({ zone: 'outdoors', camera: camRotated, rover: parkedRover, shuttle: landedShuttle, paused: false });
  assert.ok(s._nodes.windBus.gain.eff > windBeforeResume * 2, 'resuming from pause restores windBus gain');

  // 5. Vehicle motion updates affected params and drops back to 0 when steady or parked
  const movingRover = { speed: 12, throttle: 0.7, boosting: false, drifting: false, airborne: false };
  const activeShuttle = { thrust: 0.6, space: 0.2, landed: false, boosting: false, cockpit: false };
  const vehBefore = countParamCalls(s.ctx);
  s.ctx.currentTime += 1 / 60;
  s.update({ zone: 'outdoors', camera: camRotated, rover: movingRover, shuttle: activeShuttle });
  const vehAfter = countParamCalls(s.ctx);
  assert.ok(vehAfter.targets > vehBefore.targets, 'vehicle motion schedules rover and thruster AudioParams');
  assert.ok(s._nodes.roverBus.gain.eff > 0.1 && s._nodes.thrusterBus.gain.eff > 0.1, 'vehicle buses engage on motion');

  const vehSteadyBefore = countParamCalls(s.ctx);
  s.ctx.currentTime += 1 / 60;
  s.update({ zone: 'outdoors', camera: camRotated, rover: movingRover, shuttle: activeShuttle });
  const vehSteadyAfter = countParamCalls(s.ctx);
  assert.equal(vehSteadyAfter.targets - vehSteadyBefore.targets, 0, 'steady vehicle cruise emits 0 setTargetAtTime calls');

  s.ctx.currentTime += 1 / 60;
  s.update({ zone: 'outdoors', camera: camRotated, rover: parkedRover, shuttle: landedShuttle });
  assert.equal(s._nodes.roverBus.gain.eff, 0, 'parked rover returns roverBus gain to 0');
  assert.equal(s._nodes.thrusterBus.gain.eff, 0, 'landed shuttle returns thrusterBus gain to 0');
  const postParkBefore = countParamCalls(s.ctx);
  s.ctx.currentTime += 1 / 60;
  s.update({ zone: 'outdoors', camera: camRotated, rover: parkedRover, shuttle: landedShuttle });
  const postParkAfter = countParamCalls(s.ctx);
  assert.equal(postParkAfter.targets - postParkBefore.targets, 0, 'steady parked state returns to 0 setTargetAtTime calls');

  // 6. fadeWorld syncs target cache so the next update restores every active bus gain cleanly
  const preFadeWind = s._nodes.windBus.gain.eff;
  const preFadeMusic = s._nodes.musicBus.gain.eff;
  assert.ok(preFadeWind > 0.1, 'windBus is audible before fadeWorld');
  assert.ok(preFadeMusic > 0.05, 'musicBus is audible before fadeWorld');
  s.fadeWorld();
  assert.equal(s._nodes.windBus.gain.eff, 0, 'fadeWorld fades windBus to 0');
  assert.equal(s._nodes.musicBus.gain.eff, 0, 'fadeWorld fades musicBus to 0');

  s.ctx.currentTime += 1 / 60;
  s.update({ zone: 'outdoors', camera: camRotated, rover: parkedRover, shuttle: landedShuttle });
  assert.ok(Math.abs(s._nodes.windBus.gain.eff - preFadeWind) < 1e-6, 'next update after fadeWorld restores windBus gain');
  assert.ok(Math.abs(s._nodes.musicBus.gain.eff - preFadeMusic) < 1e-6, 'next update after fadeWorld restores musicBus gain');

  // 7. Firefox-like AudioListener setPosition/setOrientation fallbacks also dirty-check position & orientation
  const savedWindow = globalThis.window;
  try {
    class LegacyListenerDirtyCtx extends MockCtx {
      constructor() {
        super();
        const listener = this._node('listener');
        listener.posCalls = 0;
        listener.oriCalls = 0;
        listener.setPosition = () => { listener.posCalls++; };
        listener.setOrientation = () => { listener.oriCalls++; };
        this.listener = listener;
      }
    }
    globalThis.window = { AudioContext: LegacyListenerDirtyCtx };
    const ff = new Sound();
    ff.unlock();
    ff.update({ zone: 'outdoors', camera: cam0 });
    assert.equal(ff.ctx.listener.posCalls, 1, 'fallback listener sets position on first frame');
    assert.equal(ff.ctx.listener.oriCalls, 1, 'fallback listener sets orientation on first frame');
    ff.ctx.currentTime += 1 / 60;
    ff.update({ zone: 'outdoors', camera: cam0 });
    assert.equal(ff.ctx.listener.posCalls, 1, 'fallback listener skips redundant setPosition');
    assert.equal(ff.ctx.listener.oriCalls, 1, 'fallback listener skips redundant setOrientation');
    ff.ctx.currentTime += 1 / 60;
    ff.update({ zone: 'outdoors', camera: camMoved });
    assert.equal(ff.ctx.listener.posCalls, 2, 'fallback listener calls setPosition on translation');
    assert.equal(ff.ctx.listener.oriCalls, 1, 'fallback listener skips setOrientation on pure translation');
  } finally {
    globalThis.window = savedWindow;
  }

  // 8. Lazy ambient voices delta-check bus gain, frequency sweeps, and panner positions,
  //    and clear cached parameter targets on retirement.
  {
    const lv = fresh();
    const camSteady = makeCam(10, 2, -6, 0);
    const frostInput = { active: true, fade: 0.8 };
    const gateInput = { active: true, x: 25, y: 2, z: -10, dist: 8 };

    // Settle static beds first so we isolate lazy voice AudioParam calls
    for (let i = 0; i < 40; i++) {
      lv.ctx.currentTime += 1 / 30;
      lv.update({ zone: 'outdoors', camera: camSteady });
    }

    // First audible frame builds voices, glides bus gain, jumps sweeps (fresh), and sets panner position
    const cometInput = { active: true, fade: 0.7 };
    lv.ctx.currentTime += 1 / 60;
    lv.update({ zone: 'outdoors', camera: camSteady, frost: frostInput, comet: cometInput, gate: gateInput });
    const frostVoice = lv._voices.get('frost');
    const cometVoice = lv._voices.get('comet');
    const gateVoice = lv._voices.get('gate');
    assert.ok(frostVoice && cometVoice && gateVoice, 'frost, comet, and gate voices built on first audible frame');
    assert.equal(frostVoice.bus.gain.targetCalls, 1, 'fresh sky voice schedules initial gain glide');
    assert.equal(frostVoice.bus.gain.lastTc, frostVoice.def.gainTc, 'fresh sky voice uses def.gainTc');
    assert.equal(cometVoice.bus.gain.targetCalls, 1, 'fresh comet voice schedules initial gain glide');
    assert.equal(cometVoice.bus.gain.lastTc, cometVoice.def.gainTc, 'fresh comet voice uses def.gainTc');
    assert.equal(gateVoice.bus.gain.targetCalls, 1, 'fresh landmark voice schedules initial gain glide');
    assert.equal(gateVoice.panner.positionX.valueCalls, 1, 'fresh landmark sets panner positionX');
    assert.equal(gateVoice.panner.positionY.valueCalls, 1, 'fresh landmark sets panner positionY');
    assert.equal(gateVoice.panner.positionZ.valueCalls, 1, 'fresh landmark sets panner positionZ');
    assert.ok(frostVoice.paramTargets.size > 0, 'fresh sky voice caches initial sweep targets');

    // Repeated steady frames with identical inputs schedule 0 AudioParam calls on both voices
    const beforeSteady = countParamCalls(lv.ctx);
    for (let i = 0; i < 10; i++) {
      lv.ctx.currentTime += 1 / 60;
      lv.update({ zone: 'outdoors', camera: camSteady, frost: frostInput, comet: cometInput, gate: gateInput });
    }
    const afterSteady = countParamCalls(lv.ctx);
    assert.equal(afterSteady.targets - beforeSteady.targets, 0, 'steady lazy voices emit 0 setTargetAtTime calls');
    assert.equal(afterSteady.values - beforeSteady.values, 0, 'steady landmark panner emits 0 setValueAtTime calls');

    // Sub-epsilon deltas (gain <= 1e-4, freq <= 0.05 Hz, pos <= 1e-4) are skipped
    const beforeSubEps = countParamCalls(lv.ctx);
    lv.ctx.currentTime += 1 / 60;
    lv.update({
      zone: 'outdoors',
      camera: camSteady,
      frost: { active: true, fade: 0.8 + 1e-5 },
      comet: { active: true, fade: 0.7 + 1e-5 },
      gate: { active: true, x: 25 + 5e-5, y: 2 - 5e-5, z: -10 + 5e-5, dist: 8 },
    });
    const afterSubEps = countParamCalls(lv.ctx);
    assert.equal(afterSubEps.targets - beforeSubEps.targets, 0, 'sub-epsilon voice gain and sweep deltas are skipped');
    assert.equal(afterSubEps.values - beforeSubEps.values, 0, 'sub-epsilon panner jitter is skipped');

    // Above-epsilon changes in fade/dist and panner coordinates do schedule updates
    const gainCallsBefore = frostVoice.bus.gain.targetCalls;
    const freqCallsBefore = frostVoice.filter.frequency.targetCalls;
    const panCallsBefore = gateVoice.panner.positionX.valueCalls;
    lv.ctx.currentTime += 1 / 60;
    lv.update({
      zone: 'outdoors',
      camera: camSteady,
      frost: { active: true, fade: 0.5 },
      comet: cometInput,
      gate: { active: true, x: 26, y: 2, z: -10, dist: 12 },
    });
    assert.equal(frostVoice.bus.gain.targetCalls - gainCallsBefore, 1, 'above-epsilon gain change schedules setTargetAtTime');
    assert.equal(frostVoice.filter.frequency.targetCalls - freqCallsBefore, 1, 'above-epsilon frequency sweep schedules setTargetAtTime');
    assert.equal(gateVoice.panner.positionX.valueCalls - panCallsBefore, 1, 'above-epsilon panner move updates position');

    // Silencing schedules setTargetAtTime(0, now, def.gainTc) once and skips redundant calls with same TC
    const silenceBefore = frostVoice.bus.gain.targetCalls;
    const cometSilenceBefore = cometVoice.bus.gain.targetCalls;
    lv.ctx.currentTime += 1 / 60;
    lv.update({ zone: 'outdoors', camera: camSteady });
    assert.equal(frostVoice.bus.gain.targetCalls - silenceBefore, 1, 'silencing frost schedules zero target once');
    assert.equal(frostVoice.bus.gain.eff, 0, 'silenced frost targets 0');
    assert.equal(frostVoice.bus.gain.lastTc, 0.22, 'silenced frost uses its 0.22s gainTc');
    assert.equal(cometVoice.bus.gain.targetCalls - cometSilenceBefore, 1, 'silencing comet schedules zero target once');
    assert.equal(cometVoice.bus.gain.eff, 0, 'silenced comet targets 0');
    assert.equal(cometVoice.bus.gain.lastTc, 0.3, 'silenced comet uses its 0.3s gainTc');

    lv.ctx.currentTime += 1 / 60;
    lv.update({ zone: 'outdoors', camera: camSteady });
    assert.equal(frostVoice.bus.gain.targetCalls - silenceBefore, 1, 'grace-period silence frames skip redundant same-TC zero target');
    assert.equal(cometVoice.bus.gain.targetCalls - cometSilenceBefore, 1, 'grace-period comet silence frames skip redundant same-TC zero target');

    // fadeWorld() while already silencing at 0.22s/0.3s must still reschedule with the urgent 0.08s TC
    lv.ctx.currentTime += 1 / 60;
    lv.fadeWorld();
    assert.equal(frostVoice.bus.gain.targetCalls - silenceBefore, 2, 'fadeWorld reschedules silencing frost when TC changes to 0.08');
    assert.equal(frostVoice.bus.gain.eff, 0, 'fadeWorld keeps frost target at 0');
    assert.equal(frostVoice.bus.gain.lastTc, 0.08, 'fadeWorld applies urgent 0.08s TC to frost');
    assert.equal(cometVoice.bus.gain.targetCalls - cometSilenceBefore, 2, 'fadeWorld reschedules silencing comet when TC changes to 0.08');
    assert.equal(cometVoice.bus.gain.eff, 0, 'fadeWorld keeps comet target at 0');
    assert.equal(cometVoice.bus.gain.lastTc, 0.08, 'fadeWorld applies urgent 0.08s TC to comet');

    // Repeated fadeWorld() with the same 0.08s TC skips redundant scheduling
    lv.ctx.currentTime += 1 / 60;
    lv.fadeWorld();
    assert.equal(frostVoice.bus.gain.targetCalls - silenceBefore, 2, 'repeated fadeWorld skips redundant 0.08s zero target');
    assert.equal(cometVoice.bus.gain.targetCalls - cometSilenceBefore, 2, 'repeated fadeWorld skips redundant 0.08s comet zero target');

    // Retirement clears cached parameter targets so retired nodes retain no AudioParam refs
    lv.ctx.currentTime += 3;
    lv.update({ zone: 'outdoors', camera: camSteady });
    assert.ok(!lv._voices.has('frost') && !lv._voices.has('comet') && !lv._voices.has('gate'), 'silent voices retire after grace period');
    assert.equal(frostVoice.paramTargets.size, 0, 'retireAmbientVoice clears cached paramTargets');
    assert.equal(frostVoice.gainTarget, undefined, 'retireAmbientVoice clears cached gainTarget');
    assert.equal(frostVoice.gainTc, undefined, 'retireAmbientVoice clears cached gainTc');
  }

  // 9. Genuine outdoor -> indoor -> outdoor dusk producer/lifecycle transition via buildDuskSkyPayloads:
  //    steady outdoor dusk stays < 5 AudioParam events/frame, indoor silences & reuses during grace period,
  //    retires to 20 static oscillators / 0 sky voices past grace, and rebuilds cleanly on return outdoors.
  {
    const dusk = fresh();
    const camSteady = makeCam(0, 2, 0, 0);
    const skyHums = [
      { key: 'lantern', humKey: 'lantern', duskStart: 0.34, duskSpan: 0.24 },
      { key: 'frostmere', humKey: 'frost', duskStart: 0.4, duskSpan: 0.28 },
      { key: 'saltmere', humKey: 'salt', duskStart: 0.36, duskSpan: 0.26 },
      { key: 'dunemere', humKey: 'dune', duskStart: 0.38, duskSpan: 0.28 },
      { key: 'riftmere', humKey: 'rift', duskStart: 0.4, duskSpan: 0.3 },
      { key: 'tidemere', humKey: 'tide', duskStart: 0.42, duskSpan: 0.3 },
      { key: 'shardmere', humKey: 'shard', duskStart: 0.4, duskSpan: 0.28 },
      { key: 'moonlet', humKey: 'umbral', duskStart: 0.44, duskSpan: 0.3 },
      { key: 'ringmere', humKey: 'ringmere', duskStart: 0.4, duskSpan: 0.28 },
      { key: 'vigil', humKey: 'vigil', duskStart: 0.46, duskSpan: 0.34 },
      { key: 'halo', humKey: 'halo', duskStart: 0.4, duskSpan: 0.28 },
      { key: 'aurora', humKey: 'aurora', duskStart: 0.5, duskSpan: 0.32 },
      { key: 'stormmere', humKey: 'stormmere', duskStart: 0.42, duskSpan: 0.3 },
      { key: 'phasemere', humKey: 'phase', duskStart: 0.4, duskSpan: 0.28 },
      { key: 'armillary', humKey: 'armillary', duskStart: 0.42, duskSpan: 0.3 },
    ];
    const cosmicSky = {
      comet: {},
      cometState: () => ({ active: true, fade: 0.7 }),
      skyHums,
    };
    for (const { key } of skyHums) cosmicSky[key] = {};
    const landmarks = {
      gate: { active: true, x: 12, y: 2, z: -8, dist: 8 },
      horn: { active: true, x: -10, y: 2, z: 6, dist: 10 },
    };
    const stepDusk = ({ zone, aboard = false, sun = 0.1, lm = landmarks }) => {
      const { cometHum, skyHumPayloads } = buildDuskSkyPayloads({ aboard, zone, cosmicSky, sun });
      dusk.update({ ...skyHumPayloads, comet: cometHum, zone, aboard, sun, camera: camSteady, landmarks: lm });
      return { cometHum, skyHumPayloads };
    };

    // Producer zone/aboard gating checks
    assert.equal(isOutdoorAudioZone('outdoors'), true, 'outdoors is an outdoor audio zone');
    assert.equal(isOutdoorAudioZone('miningCamp'), true, 'miningCamp is an outdoor audio zone');
    assert.equal(isOutdoorAudioZone('bay'), false, 'bay is not an outdoor audio zone');
    assert.equal(isOutdoorAudioZone('airlock'), false, 'airlock is not an outdoor audio zone');
    const campProduced = buildDuskSkyPayloads({ aboard: false, zone: 'miningCamp', cosmicSky, sun: 0.1 });
    assert.equal(Object.keys(campProduced.skyHumPayloads).length, MAX_DUSK_SKY_VOICES, 'miningCamp caps dusk sky shimmers to MAX_DUSK_SKY_VOICES');
    assert.ok(campProduced.cometHum?.active, 'miningCamp produces comet hum in its separate slot');
    const aboardProduced = buildDuskSkyPayloads({ aboard: true, zone: 'outdoors', cosmicSky, sun: 0.1 });
    assert.deepEqual(aboardProduced, { cometHum: null, skyHumPayloads: {} }, 'aboard gates off sky and comet payloads');

    // Phase 1: Outdoor dusk builds capped sky voices (3 + comet) + 2 static landmarks and stays < 5 AudioParam events/frame
    for (let i = 0; i < 40; i++) {
      dusk.ctx.currentTime += 1 / 30;
      stepDusk({ zone: 'outdoors' });
    }
    assert.equal(dusk.ambientStats().voices.length, MAX_DUSK_SKY_VOICES + 1 + 2, 'capped sky voices (3 + comet) + 2 landmarks built outdoors');

    const before = countParamCalls(dusk.ctx);
    dusk.ctx.currentTime += 1 / 60;
    stepDusk({ zone: 'outdoors' });
    const after = countParamCalls(dusk.ctx);
    const frameEvents = (after.targets - before.targets) + (after.values - before.values);
    assert.ok(frameEvents < 5, `steady-state outdoor dusk emits < 5 AudioParam events/frame (got ${frameEvents})`);

    // Phase 2: Outdoor -> Indoor transition gates payloads via producer and begins graceful fade-out
    const frostBeforeIndoor = dusk._voices.get('frost');
    const cometBeforeIndoor = dusk._voices.get('comet');
    const frostCallsPreIndoor = frostBeforeIndoor.bus.gain.targetCalls;
    const cometCallsPreIndoor = cometBeforeIndoor.bus.gain.targetCalls;
    dusk.ctx.currentTime += 1 / 60;
    const indoorProduced = stepDusk({ zone: 'bay', lm: {} });
    assert.deepEqual(indoorProduced, { cometHum: null, skyHumPayloads: {} }, 'indoor producer emits empty sky payloads and null comet');
    assert.equal(frostBeforeIndoor.bus.gain.targetCalls - frostCallsPreIndoor, 1, 'indoor transition schedules frost silence once');
    assert.equal(frostBeforeIndoor.bus.gain.eff, 0, 'indoor frost targets 0');
    assert.equal(frostBeforeIndoor.bus.gain.lastTc, 0.22, 'indoor frost fades with 0.22s TC');
    assert.equal(cometBeforeIndoor.bus.gain.targetCalls - cometCallsPreIndoor, 1, 'indoor transition schedules comet silence once');
    assert.equal(cometBeforeIndoor.bus.gain.lastTc, 0.3, 'indoor comet fades with 0.3s TC');
    assert.ok(frostBeforeIndoor.silentSince !== null && cometBeforeIndoor.silentSince !== null, 'silencing voices enter grace period');

    // Phase 3: Indoor -> Outdoor within grace period reuses the existing voice instances (no rebuild)
    dusk.ctx.currentTime += 0.2;
    const reuseProduced = stepDusk({ zone: 'outdoors' });
    assert.equal(Object.keys(reuseProduced.skyHumPayloads).length, MAX_DUSK_SKY_VOICES, 'returning outdoors restores capped sky payloads');
    assert.ok(reuseProduced.cometHum?.active, 'returning outdoors restores comet payload');
    assert.equal(dusk._voices.get('frost'), frostBeforeIndoor, 'frost voice instance is reused within grace period');
    assert.equal(dusk._voices.get('comet'), cometBeforeIndoor, 'comet voice instance is reused within grace period');
    assert.equal(frostBeforeIndoor.silentSince, null, 'reused frost clears silentSince');
    assert.equal(cometBeforeIndoor.silentSince, null, 'reused comet clears silentSince');
    assert.ok(frostBeforeIndoor.bus.gain.eff > 0, 'reused frost glides back to audible gain');
    assert.equal(frostBeforeIndoor.bus.gain.targetCalls - frostCallsPreIndoor, 2, 'reused frost schedules restore glide');

    // Phase 4: Outdoor -> Indoor past grace period retires all sky voices to 20 static oscillators & 0 steady events
    for (let i = 0; i < 40; i++) {
      dusk.ctx.currentTime += 0.1;
      stepDusk({ zone: 'bay', lm: {} });
    }
    const indoorStats = dusk.ambientStats();
    assert.equal(indoorStats.oscillators, 20, 'indoor dusk settles to 20 static oscillators');
    assert.deepEqual(indoorStats.voices, [], 'indoor dusk retires all sky voices');
    assert.equal(frostBeforeIndoor.paramTargets.size, 0, 'retired frost clears cached paramTargets');
    assert.equal(frostBeforeIndoor.gainTarget, undefined, 'retired frost clears cached gainTarget');
    assert.equal(frostBeforeIndoor.gainTc, undefined, 'retired frost clears cached gainTc');
    const inBefore = countParamCalls(dusk.ctx);
    dusk.ctx.currentTime += 1 / 60;
    stepDusk({ zone: 'bay', lm: {} });
    const inAfter = countParamCalls(dusk.ctx);
    assert.equal((inAfter.targets - inBefore.targets) + (inAfter.values - inBefore.values), 0, 'steady indoor dusk emits 0 AudioParam events');

    // Phase 5: Indoor -> Outdoor after retirement cleanly rebuilds capped sky voices
    dusk.ctx.currentTime += 1 / 60;
    stepDusk({ zone: 'outdoors', lm: {} });
    assert.equal(dusk.ambientStats().voices.length, MAX_DUSK_SKY_VOICES + 1, 'capped sky voices (3 + comet) rebuild on return outdoors');
    assert.ok(dusk.ambientStats().oscillators <= 35, `outdoor dusk oscillators bounded with comet (got ${dusk.ambientStats().oscillators})`);
    assert.notEqual(dusk._voices.get('frost'), frostBeforeIndoor, 'post-retirement frost is a freshly built voice');
    assert.notEqual(dusk._voices.get('comet'), cometBeforeIndoor, 'post-retirement comet is a freshly built voice');
  }

  // 10. Regression: top-K dusk sky voice cap, oscillator/DSP node ceiling, camera look
  //     alignment, hysteresis stability, and graceful retirement of displaced voices.
  {
    assert.equal(MAX_DUSK_SKY_VOICES, 3, 'default dusk sky voice cap is 3');
    assert.ok(DUSK_SKY_HYSTERESIS > 0, 'dusk sky hysteresis is positive');

    const skyHums = [
      { key: 'lantern', humKey: 'lantern', duskStart: 0.34, duskSpan: 0.24 },
      { key: 'frostmere', humKey: 'frost', duskStart: 0.4, duskSpan: 0.28 },
      { key: 'saltmere', humKey: 'salt', duskStart: 0.36, duskSpan: 0.26 },
      { key: 'dunemere', humKey: 'dune', duskStart: 0.38, duskSpan: 0.28 },
      { key: 'riftmere', humKey: 'rift', duskStart: 0.4, duskSpan: 0.3 },
      { key: 'tidemere', humKey: 'tide', duskStart: 0.42, duskSpan: 0.3 },
      { key: 'shardmere', humKey: 'shard', duskStart: 0.4, duskSpan: 0.28 },
      { key: 'moonlet', humKey: 'umbral', duskStart: 0.44, duskSpan: 0.3 },
      { key: 'ringmere', humKey: 'ringmere', duskStart: 0.4, duskSpan: 0.28 },
      { key: 'vigil', humKey: 'vigil', duskStart: 0.46, duskSpan: 0.34 },
      { key: 'halo', humKey: 'halo', duskStart: 0.4, duskSpan: 0.28 },
      { key: 'aurora', humKey: 'aurora', duskStart: 0.5, duskSpan: 0.32 },
      { key: 'stormmere', humKey: 'stormmere', duskStart: 0.42, duskSpan: 0.3 },
      { key: 'phasemere', humKey: 'phase', duskStart: 0.4, duskSpan: 0.28 },
      { key: 'armillary', humKey: 'armillary', duskStart: 0.42, duskSpan: 0.3 },
    ];

    const sceneNode = { parent: null };
    const skyRigNode = { parent: sceneNode, position: { x: 250, y: 12, z: -180 } };
    const giantGroupNode = { parent: skyRigNode, position: { x: 826, y: 526, z: -1455 } };
    const makeSkyObj = (x, y, z) => ({ group: { parent: skyRigNode, position: { x, y, z } } });

    let cometActive = true;
    const cosmicSky = {
      comet: {},
      cometState: () => ({ active: cometActive, fade: cometActive ? 0.7 : 0 }),
      skyHums,
      lantern: makeSkyObj(-900, 180, -400),
      frostmere: makeSkyObj(900, 200, -300),
      saltmere: makeSkyObj(0, 150, 900),
      dunemere: makeSkyObj(100, 140, 880),
      riftmere: makeSkyObj(850, 180, 300),
      tidemere: makeSkyObj(880, 160, 420),
      shardmere: makeSkyObj(-700, 260, -700),
      // Nested moonlet orbiting giantGroup (parent -> giantGroup -> skyRig -> scene)
      moonlet: { group: { parent: giantGroupNode, position: { x: 100, y: 80, z: 30 } } },
      ringmere: makeSkyObj(-980, 120, -100),
      vigil: makeSkyObj(600, 520, -400),
      halo: makeSkyObj(0, 720, -500),
      // Aurora: group at origin, mesh carries sky offset
      aurora: { group: { parent: skyRigNode, position: { x: 0, y: 0, z: 0 } }, mesh: { position: { x: -195, y: 522, z: -620 } } },
      stormmere: makeSkyObj(-600, 500, -400),
      phasemere: makeSkyObj(520, 220, 620),
      armillary: makeSkyObj(450, 600, -420),
    };

    // At sun 0.20 outdoors & miningCamp: at most 3 skyHumPayloads + separate cometHum
    for (const zone of ['outdoors', 'miningCamp']) {
      const out = buildDuskSkyPayloads({ aboard: false, zone, cosmicSky, sun: 0.2 });
      const keys = Object.keys(out.skyHumPayloads);
      assert.ok(keys.length > 0 && keys.length <= MAX_DUSK_SKY_VOICES, `${zone} at sun 0.20 emits <= ${MAX_DUSK_SKY_VOICES} sky payloads (got ${keys.length})`);
      assert.ok(out.cometHum?.active, `${zone} at sun 0.20 keeps cometHum in its separate slot`);
    }

    // Oscillator & DSP node ceiling at sun 0.20 with comet active (<= 35 osc, <= 4 voices, <= 38 DSP nodes)
    const capSound = fresh();
    const camSteady = makeCam(0, 2, 0, 0);
    const withComet = buildDuskSkyPayloads({ aboard: false, zone: 'outdoors', cosmicSky, sun: 0.2 });
    capSound.update({ ...withComet.skyHumPayloads, comet: withComet.cometHum, zone: 'outdoors', sun: 0.2, camera: camSteady });
    const statsWithComet = capSound.ambientStats();
    let skyDspNodes = 0;
    for (const v of capSound._voices.values()) skyDspNodes += v.nodes.length;
    assert.ok(statsWithComet.voices.length <= MAX_DUSK_SKY_VOICES + 1, `at most 4 active sky voices with comet (got ${statsWithComet.voices.length})`);
    assert.ok(statsWithComet.oscillators <= 35, `peak outdoor dusk oscillators <= 35 with comet (got ${statsWithComet.oscillators})`);
    assert.equal(capSound.ctx.live('osc'), statsWithComet.oscillators, 'live oscillator count matches ambientStats');
    assert.ok(skyDspNodes <= 38, `active dusk sky DSP nodes <= 38 with comet (got ${skyDspNodes})`);

    // Without comet: <= 32 live oscillators and <= 3 active sky voices
    cometActive = false;
    capSound.ctx.currentTime += 0.1;
    const noComet = buildDuskSkyPayloads({ aboard: false, zone: 'outdoors', cosmicSky, sun: 0.2 });
    assert.equal(noComet.cometHum, null, 'inactive comet emits null cometHum');
    capSound.update({ ...noComet.skyHumPayloads, comet: noComet.cometHum, zone: 'outdoors', sun: 0.2, camera: camSteady });
    capSound.ctx.currentTime += 3;
    capSound.update({ ...noComet.skyHumPayloads, comet: noComet.cometHum, zone: 'outdoors', sun: 0.2, camera: camSteady });
    const statsNoComet = capSound.ambientStats();
    assert.ok(statsNoComet.voices.length <= MAX_DUSK_SKY_VOICES, `at most 3 active sky voices without comet (got ${statsNoComet.voices.length})`);
    assert.ok(statsNoComet.oscillators <= 32, `peak outdoor dusk oscillators <= 32 without comet (got ${statsNoComet.oscillators})`);

    // Custom maxVoices cap works and never blocks cometHum
    cometActive = true;
    const customCap = buildDuskSkyPayloads({ aboard: false, zone: 'outdoors', cosmicSky, sun: 0.2, maxVoices: 2 });
    assert.equal(Object.keys(customCap.skyHumPayloads).length, 2, 'custom maxVoices caps skyHumPayloads to 2');
    assert.ok(customCap.cometHum?.active, 'custom maxVoices preserves separate cometHum slot');

    // Camera look alignment selects bodies in view (including aurora mesh offset & nested moonlet)
    const lookSouth = buildDuskSkyPayloads({
      aboard: false,
      zone: 'outdoors',
      cosmicSky,
      sun: 0.2,
      cameraDir: { x: 0, y: 0.15, z: 1 },
      activeKeys: new Set(),
    });
    assert.ok('salt' in lookSouth.skyHumPayloads || 'dune' in lookSouth.skyHumPayloads, 'looking south favors southern bodies (salt/dune)');

    const lookMoonlet = buildDuskSkyPayloads({
      aboard: false,
      zone: 'outdoors',
      cosmicSky,
      sun: 0.2,
      cameraDir: { x: 826, y: 526, z: -1455 },
      activeKeys: new Set(),
    });
    assert.ok('umbral' in lookMoonlet.skyHumPayloads, 'looking toward giantGroup/moonlet favors umbral via parent offset');

    const lookAurora = buildDuskSkyPayloads({
      aboard: false,
      zone: 'outdoors',
      cosmicSky,
      sun: 0.2,
      cameraDir: { x: -195, y: 522, z: -620 },
      activeKeys: new Set(),
    });
    assert.ok('aurora' in lookAurora.skyHumPayloads, 'looking toward aurora favors aurora via mesh.position');

    // Hysteresis holds active sky voices steady during minor sun drift and small camera jitter
    const hystKeys = new Set();
    const baseLook = buildDuskSkyPayloads({
      aboard: false,
      zone: 'outdoors',
      cosmicSky,
      sun: 0.2,
      cameraDir: { x: -0.9, y: 0.2, z: -0.4 },
      activeKeys: hystKeys,
    });
    const baseSelected = Object.keys(baseLook.skyHumPayloads).sort();
    const jitterLook = buildDuskSkyPayloads({
      aboard: false,
      zone: 'outdoors',
      cosmicSky,
      sun: 0.205,
      cameraDir: { x: -0.87, y: 0.23, z: -0.43 },
      activeKeys: hystKeys,
    });
    assert.deepEqual(Object.keys(jitterLook.skyHumPayloads).sort(), baseSelected, 'minor sun drift and camera jitter keep active sky voices steady');

    // Large camera pan swaps voices cleanly and Sound retires displaced voices through _silenceVoice + VOICE_GRACE_SEC
    const panSound = fresh();
    const panKeys = new Set();
    const west = buildDuskSkyPayloads({
      aboard: false,
      zone: 'outdoors',
      cosmicSky,
      sun: 0.2,
      cameraDir: { x: -1, y: 0.15, z: -0.1 },
      activeKeys: panKeys,
    });
    panSound.update({ ...west.skyHumPayloads, zone: 'outdoors', sun: 0.2, camera: camSteady });
    const westVoices = Object.keys(west.skyHumPayloads);

    panSound.ctx.currentTime += 1 / 60;
    const south = buildDuskSkyPayloads({
      aboard: false,
      zone: 'outdoors',
      cosmicSky,
      sun: 0.2,
      cameraDir: { x: 0.1, y: 0.15, z: 1 },
      activeKeys: panKeys,
    });
    const southVoices = Object.keys(south.skyHumPayloads);
    const displaced = westVoices.filter((id) => !southVoices.includes(id));
    assert.ok(displaced.length > 0, 'large camera pan swaps at least one sky voice');
    panSound.update({ ...south.skyHumPayloads, maxRetiringSkyVoices: MAX_RETIRING_DUSK_SKY_VOICES, zone: 'outdoors', sun: 0.2, camera: camSteady });
    for (const id of displaced) {
      const v = panSound._voices.get(id);
      assert.ok(v && v.silentSince !== null && v.bus.gain.eff === 0, `displaced voice ${id} enters _silenceVoice fade`);
    }
    // Mid-grace transient budget: active + retiring non-comet sky voices stay bounded even before retirement
    assert.ok(
      panSound.ambientStats().voices.length <= MAX_DUSK_SKY_VOICES + MAX_RETIRING_DUSK_SKY_VOICES,
      `mid-grace pan live sky voices <= ${MAX_DUSK_SKY_VOICES + MAX_RETIRING_DUSK_SKY_VOICES} (got ${panSound.ambientStats().voices.length})`,
    );
    assert.ok(
      panSound.ambientStats().oscillators <= 44,
      `mid-grace pan oscillators bounded <= 44 without comet (got ${panSound.ambientStats().oscillators})`,
    );
    panSound.ctx.currentTime += 3;
    panSound.update({ ...south.skyHumPayloads, maxRetiringSkyVoices: MAX_RETIRING_DUSK_SKY_VOICES, zone: 'outdoors', sun: 0.2, camera: camSteady });
    for (const id of displaced) {
      assert.ok(!panSound._voices.has(id), `displaced voice ${id} retires after VOICE_GRACE_SEC`);
    }
    assert.ok(panSound.ambientStats().oscillators <= 32, `post-pan oscillators stay <= 32 without comet (got ${panSound.ambientStats().oscillators})`);

    // Rapid 15-pan camera sweep at 1/60s intervals (well inside the 1.32s grace window) across
    // all 15 real SKY_SHIMMER_DEFS bodies without passing maxRetiringSkyVoices explicitly:
    // default Sound.update bounds retiring sky voices to MAX_RETIRING_DUSK_SKY_VOICES (evicting
    // oldest-silenced first), preventing a 15-voice / 80-oscillator / 150-node DSP spike.
    const spinSound = fresh();
    const idleLiveNodes = spinSound.ctx.nodes.filter((n) => !n.disconnected).length;
    const spinKeys = new Set();
    const seenSkyBodies = new Set();
    // 15 directions aimed toward all 15 sky bodies in cosmicSky (spread across the dome)
    const spinDirs = [
      { x: -900, y: 180, z: -400 },   // lantern
      { x: 0, y: 150, z: 900 },       // saltmere
      { x: 900, y: 200, z: -300 },    // frostmere
      { x: -980, y: 120, z: -100 },   // ringmere
      { x: 850, y: 180, z: 300 },     // riftmere
      { x: -700, y: 260, z: -700 },   // shardmere
      { x: 520, y: 220, z: 620 },     // phasemere
      { x: 926, y: 606, z: -1425 },   // moonlet
      { x: 100, y: 140, z: 880 },     // dunemere
      { x: -600, y: 500, z: -400 },   // stormmere
      { x: 880, y: 160, z: 420 },     // tidemere
      { x: 0, y: 720, z: -500 },      // halo
      { x: 600, y: 520, z: -400 },    // vigil
      { x: -195, y: 522, z: -620 },   // aurora
      { x: 450, y: 600, z: -420 },    // armillary
    ];
    let peakSkyVoices = 0;
    let peakLiveOscs = 0;
    let peakSkyDspNodes = 0;
    let peakCtxLiveNodes = 0;
    for (const dir of spinDirs) {
      spinSound.ctx.currentTime += 1 / 60; // 16.7 ms per pan — 15 pans = 0.25s, all inside 1.32s grace
      const spun = buildDuskSkyPayloads({
        aboard: false,
        zone: 'outdoors',
        cosmicSky,
        sun: 0.2,
        cameraDir: dir,
        activeKeys: spinKeys,
      });
      const payloadKeys = Object.keys(spun.skyHumPayloads);
      assert.ok(
        payloadKeys.length <= MAX_DUSK_SKY_VOICES,
        `rapid 15-pan payload count <= ${MAX_DUSK_SKY_VOICES} (got ${payloadKeys.length})`,
      );
      for (const k of payloadKeys) seenSkyBodies.add(k);
      // Omit maxRetiringSkyVoices to verify default Sound.update enforces the retiring-pool cap
      spinSound.update({
        ...spun.skyHumPayloads,
        zone: 'outdoors',
        sun: 0.2,
        camera: camSteady,
      });
      let retiringCount = 0;
      let liveSkyDspNodes = 0;
      for (const v of spinSound._voices.values()) {
        liveSkyDspNodes += v.nodes.length;
        if (v.def.kind === 'sky' && v.def.id !== 'comet' && v.silentSince !== null) retiringCount++;
      }
      const stats = spinSound.ambientStats();
      const liveOscs = spinSound.ctx.live('osc');
      const liveCtxNodes = spinSound.ctx.nodes.filter((n) => !n.disconnected).length;
      peakSkyVoices = Math.max(peakSkyVoices, stats.voices.length);
      peakLiveOscs = Math.max(peakLiveOscs, liveOscs);
      peakSkyDspNodes = Math.max(peakSkyDspNodes, liveSkyDspNodes);
      peakCtxLiveNodes = Math.max(peakCtxLiveNodes, liveCtxNodes);
      assert.ok(
        retiringCount <= MAX_RETIRING_DUSK_SKY_VOICES,
        `rapid 15-pan retiring sky voices <= ${MAX_RETIRING_DUSK_SKY_VOICES} (got ${retiringCount})`,
      );
      assert.ok(
        stats.voices.length <= MAX_DUSK_SKY_VOICES + MAX_RETIRING_DUSK_SKY_VOICES,
        `rapid 15-pan live sky voices <= ${MAX_DUSK_SKY_VOICES + MAX_RETIRING_DUSK_SKY_VOICES} (got ${stats.voices.length})`,
      );
      assert.equal(liveOscs, stats.oscillators, 'rapid 15-pan MockCtx live oscillators match ambientStats');
      assert.ok(
        liveOscs <= 44,
        `rapid 15-pan live oscillators <= 44 without comet (got ${liveOscs})`,
      );
      assert.ok(
        liveSkyDspNodes <= 60,
        `rapid 15-pan live sky DSP nodes <= 60 without comet (got ${liveSkyDspNodes})`,
      );
      assert.ok(
        liveCtxNodes <= idleLiveNodes + 60,
        `rapid 15-pan total connected MockCtx nodes <= idle (${idleLiveNodes}) + 60 (got ${liveCtxNodes})`,
      );
    }
    assert.ok(
      seenSkyBodies.size > MAX_DUSK_SKY_VOICES + MAX_RETIRING_DUSK_SKY_VOICES,
      `rapid 15-pan sweep activated > ${MAX_DUSK_SKY_VOICES + MAX_RETIRING_DUSK_SKY_VOICES} distinct sky bodies (got ${seenSkyBodies.size})`,
    );
    assert.ok(
      peakSkyVoices <= MAX_DUSK_SKY_VOICES + MAX_RETIRING_DUSK_SKY_VOICES
        && peakLiveOscs <= 44
        && peakSkyDspNodes <= 60
        && peakCtxLiveNodes <= idleLiveNodes + 60,
      `rapid 15-pan peaks stayed bounded (voices=${peakSkyVoices}, oscs=${peakLiveOscs}, skyNodes=${peakSkyDspNodes}, ctxNodes=${peakCtxLiveNodes})`,
    );

    // Hard concurrent budget option: maxRetiringSkyVoices: 0 retires displaced voices immediately
    spinSound.ctx.currentTime += 0.05;
    const hardSpun = buildDuskSkyPayloads({
      aboard: false,
      zone: 'outdoors',
      cosmicSky,
      sun: 0.2,
      cameraDir: { x: -1, y: 0.15, z: -0.1 },
      activeKeys: spinKeys,
    });
    spinSound.update({
      ...hardSpun.skyHumPayloads,
      maxRetiringSkyVoices: 0,
      zone: 'outdoors',
      sun: 0.2,
      camera: camSteady,
    });
    assert.ok(
      spinSound.ambientStats().voices.length <= MAX_DUSK_SKY_VOICES,
      `maxRetiringSkyVoices: 0 enforces hard live voice ceiling <= ${MAX_DUSK_SKY_VOICES} (got ${spinSound.ambientStats().voices.length})`,
    );
    assert.ok(
      spinSound.ambientStats().oscillators <= 32,
      `maxRetiringSkyVoices: 0 enforces hard live oscillator ceiling <= 32 (got ${spinSound.ambientStats().oscillators})`,
    );

    // Real THREE.js rotated/scaled nested fixture: giantGroup.lookAt/rotateZ/rotateX -> umbralGroup
    // With camera aimed at the true world-relative moon direction [0.1984, 0.4103, -0.8901] and
    // maxVoices: 1, umbral (score ~1.22143) must beat rift (score ~1.21074) rather than losing
    // to naive local-sum direction [0.2874, 0.5364, -0.7935] (score ~1.20004).
    {
      const scene = new THREE.Scene();
      const skyRig = new THREE.Group();
      skyRig.position.set(250, 12, -180);
      scene.add(skyRig);

      const giantGroup = new THREE.Group();
      giantGroup.position.set(826, 526, -1455);
      giantGroup.lookAt(0, 0, 0);
      giantGroup.rotateZ(0.31);
      giantGroup.rotateX(0.19);
      skyRig.add(giantGroup);

      const umbralGroup = new THREE.Group();
      const umbralAngle = 2.3;
      umbralGroup.position.set(
        Math.cos(umbralAngle) * 523,
        Math.sin(umbralAngle) * 490,
        Math.sin(umbralAngle) * 183,
      );
      giantGroup.add(umbralGroup);

      // Compute true world-relative moon direction and place rift ~18.85° away so its
      // score (~1.21074) sits strictly between naive umbral (~1.20004) and true umbral (~1.22143).
      umbralGroup.updateWorldMatrix(true, false);
      skyRig.updateWorldMatrix(true, false);
      const trueMoonDir = new THREE.Vector3()
        .setFromMatrixPosition(umbralGroup.matrixWorld)
        .sub(new THREE.Vector3().setFromMatrixPosition(skyRig.matrixWorld))
        .normalize();
      assert.ok(
        Math.abs(trueMoonDir.x - 0.1984) < 1e-3
          && Math.abs(trueMoonDir.y - 0.4103) < 1e-3
          && Math.abs(trueMoonDir.z - (-0.8901)) < 1e-3,
        `THREE moon fixture matches true world-relative direction (got ${trueMoonDir.toArray().map((n) => n.toFixed(4))})`,
      );

      // Build rift direction at cos(theta) = sqrt((1.21074 - 0.022/0.035) / 0.65) from trueMoonDir
      const targetCos = Math.sqrt((1.21074 - 0.022 / 0.035) / 0.65);
      const targetSin = Math.sqrt(1 - targetCos * targetCos);
      const ortho = new THREE.Vector3(0, 1, 0).cross(trueMoonDir).normalize();
      const riftDir = trueMoonDir.clone().multiplyScalar(targetCos).addScaledVector(ortho, targetSin).normalize();
      const riftGroup = new THREE.Group();
      riftGroup.position.copy(riftDir).multiplyScalar(1000);
      skyRig.add(riftGroup);

      // Also verify real THREE aurora (origin group + offset mesh) and scaled nested parent
      const auroraGroup = new THREE.Group();
      const auroraMesh = new THREE.Mesh();
      auroraMesh.position.set(-195, 522, -620);
      auroraGroup.add(auroraMesh);
      skyRig.add(auroraGroup);

      const realCosmicSky = {
        skyRig,
        skyHums: [
          { key: 'riftmere', humKey: 'rift', duskStart: 0.4, duskSpan: 0.3 },
          { key: 'moonlet', humKey: 'umbral', duskStart: 0.44, duskSpan: 0.3 },
          { key: 'aurora', humKey: 'aurora', duskStart: 0.5, duskSpan: 0.32 },
        ],
        riftmere: { group: riftGroup },
        moonlet: { group: umbralGroup },
        aurora: { group: auroraGroup, mesh: auroraMesh },
      };

      // Without explicit cameraPos (resolves skyRig from cosmicSky / scene)
      const pickMoon = buildDuskSkyPayloads({
        aboard: false,
        zone: 'outdoors',
        cosmicSky: realCosmicSky,
        sun: 0.05,
        cameraDir: trueMoonDir,
        maxVoices: 1,
        activeKeys: new Set(),
      });
      assert.deepEqual(
        Object.keys(pickMoon.skyHumPayloads),
        ['umbral'],
        'rotated THREE giantGroup -> moonlet selects umbral over rift when camera aims at true moon direction',
      );

      // With explicit cameraPos (matching src/main.js) and without cosmicSky.skyRig
      const pickMoonViaCamPos = buildDuskSkyPayloads({
        aboard: false,
        zone: 'outdoors',
        cosmicSky: { ...realCosmicSky, skyRig: undefined },
        sun: 0.05,
        cameraDir: trueMoonDir,
        cameraPos: skyRig.position,
        maxVoices: 1,
        activeKeys: new Set(),
      });
      assert.deepEqual(
        Object.keys(pickMoonViaCamPos.skyHumPayloads),
        ['umbral'],
        'explicit cameraPos also selects umbral over rift for rotated THREE nested fixture',
      );

      // Looking at real THREE aurora selects aurora via mesh world position
      const auroraDir = new THREE.Vector3(-195, 522, -620).normalize();
      const pickAurora = buildDuskSkyPayloads({
        aboard: false,
        zone: 'outdoors',
        cosmicSky: realCosmicSky,
        sun: 0.05,
        cameraDir: auroraDir,
        cameraPos: skyRig.position,
        maxVoices: 1,
        activeKeys: new Set(),
      });
      assert.deepEqual(
        Object.keys(pickAurora.skyHumPayloads),
        ['aurora'],
        'real THREE aurora selects aurora via world transform of offset mesh',
      );
    }

    // Indoor dusk (bay & airlock) and aboard: true still gate all sky voices to 20 static oscillators
    for (const opts of [{ zone: 'bay', aboard: false }, { zone: 'airlock', aboard: false }, { zone: 'outdoors', aboard: true }]) {
      const gated = buildDuskSkyPayloads({ ...opts, cosmicSky, sun: 0.2, cameraDir: { x: 0, y: 0.2, z: -1 } });
      assert.deepEqual(gated, { cometHum: null, skyHumPayloads: {} }, `gated (${opts.zone}, aboard=${opts.aboard}) emits empty sky payloads and null comet`);
    }
    panSound.ctx.currentTime += 0.1;
    panSound.update({ zone: 'airlock', sun: 0.2, camera: camSteady });
    panSound.ctx.currentTime += 3;
    panSound.update({ zone: 'airlock', sun: 0.2, camera: camSteady });
    assert.equal(panSound.ambientStats().oscillators, 20, 'airlock dusk settles to 20 static oscillators');
    assert.deepEqual(panSound.ambientStats().voices, [], 'airlock dusk retires all sky voices');
  }
}

// --- Deferred audio table import failure retries on next gesture / ensureAudioAvailable ---
{
  const ambientMod = await import('../src/ambientVoices.js');
  let attempts = 0;
  const errorEvents = [];
  const flaky = new Sound({
    loadTables: () => {
      attempts += 1;
      if (attempts === 1) return Promise.reject(new Error('Simulated network error'));
      return Promise.resolve({ CUES, ambientVoices: ambientMod });
    },
  });
  flaky.setTablesErrorHandler((reason) => errorEvents.push(reason));

  // First gesture: AudioContext starts running, but table import fails.
  flaky.unlock();
  assert.equal(flaky.ctx.state, 'running', 'AudioContext is running after first unlock');
  assert.equal(flaky.tablesLoaded, false, 'tablesLoaded is false before tables resolve');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(attempts, 1, 'first unlock attempted table import once');
  assert.equal(flaky.tablesLoaded, false, 'tablesLoaded remains false after import rejection');
  assert.match(flaky.tablesError, /Simulated network error/, 'tablesError records failure reason');
  assert.deepEqual(errorEvents, ['Simulated network error'], 'tables error handler notified on failure');

  // Early cue / ambient calls stay safe no-ops and never trigger frame-rate retries.
  const nodesBeforeFailPlay = flaky.ctx.nodes.length;
  flaky.play('door', { gain: 0.7 });
  flaky.update({ zone: 'outdoors', camera, ...everything(true) });
  assert.equal(flaky.ctx.nodes.length, nodesBeforeFailPlay, 'play() drops cue safely while tables are absent');
  assert.deepEqual(flaky.ambientStats().voices, [], 'update() spawns no lazy voices while tables are absent');
  assert.equal(attempts, 1, 'play() and update() do not retry failed table imports at frame rate');

  // Next gesture / ensureAudioAvailable retries even though AudioContext is already running,
  // and concurrent unlock() calls while that retry is in flight are deduplicated.
  const ok = ensureAudioAvailable(flaky);
  assert.equal(ok, true, 'ensureAudioAvailable returns true when AudioContext is running');
  flaky.unlock();
  await flaky.ensureTablesLoaded();
  assert.equal(attempts, 2, 'ensureAudioAvailable + concurrent unlock() deduplicated to a single retry');
  assert.equal(flaky.tablesLoaded, true, 'tablesLoaded becomes true after retry succeeds');
  assert.equal(flaky.tablesError, null, 'tablesError clears after recovery');
  assert.deepEqual(errorEvents, ['Simulated network error', null], 'tables error handler notified of recovery');

  // Cues and ambient voices now synthesize normally.
  const nodesBeforeCue = flaky.ctx.nodes.length;
  flaky.play('door', { gain: 0.7 });
  assert.ok(flaky.ctx.nodes.length > nodesBeforeCue, 'play() synthesizes cues after table recovery');
  flaky.ctx.currentTime += 0.2;
  flaky.update({ zone: 'outdoors', camera, ...everything(true) });
  assert.ok(flaky.ambientStats().voices.length > 0, 'update() activates ambient voices after table recovery');
}

console.log('audio: all ambient voice and cue tests passed');
