// One-shot sound cues for Sound.play(): one handler per cue name in CUES.
// Each handler builds its short-lived Web Audio nodes from the shared play
// context — ctx, now, vol (clamped gain), pitch, freq, delay, the cue name,
// optional weapon frame ID, the looping noise buffers, connectOut (routes to
// the cue output) and the nodes and lifetime owned by that cue.
import { clamp } from './util.js';

// Frequencies of the 5 crystal channels (Rose Selenite -> Choir Spire), used to
// build the Overdrive chord-lock fanfare. Mirrors SYNTH_CHANNELS in toys.js.
const SYNTH_OVERDRIVE_HZ = [349.23, 412.0, 528.0, 659.25, 784.0];

// Automation steps for an AudioParam: ['set' | 'lin' | 'exp' | 'tgt', ...args].
const AUTOMATION = {
  set: 'setValueAtTime',
  lin: 'linearRampToValueAtTime',
  exp: 'exponentialRampToValueAtTime',
  tgt: 'setTargetAtTime',
};
function automate(param, steps) {
  if (typeof steps === 'number') {
    param.value = steps;
    return;
  }
  for (const [op, ...args] of steps) param[AUTOMATION[op]](...args);
}

// Older cues build their graphs directly. Track every scheduled source so
// releasing a filter, envelope or panner waits for the whole cue.
function trackSource({ lifetime }, source, end) {
  if (end >= lifetime.end) {
    lifetime.end = end;
    lifetime.source = source;
  }
}

function stopSource(c, source, end) {
  source.stop(end);
  trackSource(c, source, end);
}

function startNoise(c, source, start, offset, duration, stop) {
  if (duration === undefined) source.start(start);
  else source.start(start, offset, duration);
  if (stop !== undefined) source.stop(stop);
  const remaining = Math.max(0, source.buffer.duration - (offset ?? 0));
  const end = start + Math.min(duration ?? Infinity, remaining);
  trackSource(c, source, Math.min(end, stop ?? Infinity));
}

function makeFilter(ctx, { type, frequency, q }) {
  const filter = ctx.createBiquadFilter();
  filter.type = type;
  automate(filter.frequency, frequency);
  if (q !== undefined) filter.Q.value = q;
  return filter;
}

// A voice schedules its source and adds its graph to the cue's lifetime.
function tone(c, type, frequency, gain, start, stop, { filter, detune } = {}) {
  const { ctx, nodes, connectOut } = c;
  const osc = ctx.createOscillator();
  osc.type = type;
  automate(osc.frequency, frequency);
  if (detune !== undefined) automate(osc.detune, detune);
  const outputFilter = filter ? makeFilter(ctx, filter) : null;
  const env = ctx.createGain();
  automate(env.gain, gain);
  if (outputFilter) {
    osc.connect(outputFilter).connect(env);
    nodes.push(outputFilter);
  } else {
    osc.connect(env);
  }
  connectOut(env);
  osc.start(start);
  stopSource(c, osc, stop);
  nodes.push(osc, env);
  return osc;
}

function noiseBurst(c, buffer, filter, gain, start, { offset, duration, stop }) {
  const { ctx, nodes, connectOut } = c;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const band = makeFilter(ctx, filter);
  const env = ctx.createGain();
  automate(env.gain, gain);
  source.connect(band).connect(env);
  connectOut(env);
  startNoise(c, source, start, offset, duration, stop);
  nodes.push(source, band, env);
}

// Standard 3-point set -> linear attack -> exponential decay gain envelope.
function expEnv(t, peak, attack, decay, start = 0.0006, end = start) {
  return [['set', start, t], ['lin', peak, t + attack], ['exp', end, t + decay]];
}

// Sine carrier with sine-LFO pitch vibrato, biquad filter, and gain envelope.
function vibratoTone(c, { dur, freqStart, freqEnd, freqRamp, vibRate, vibDepth, filter, peak, attack }) {
  const { ctx, now, vol, pitch, connectOut } = c;
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freqStart * pitch, now);
  osc.frequency.exponentialRampToValueAtTime(freqEnd * pitch, now + dur * freqRamp);
  const vib = ctx.createOscillator();
  vib.type = 'sine';
  vib.frequency.value = vibRate;
  const vibGain = ctx.createGain();
  vibGain.gain.value = vibDepth * pitch;
  vib.connect(vibGain);
  vibGain.connect(osc.frequency);
  const filt = makeFilter(ctx, filter);
  const env = ctx.createGain();
  automate(env.gain, expEnv(now, peak * vol, attack, dur, 0.0008, 0.0006));
  osc.connect(filt).connect(env);
  connectOut(env);
  osc.start(now);
  vib.start(now);
  stopSource(c, osc, now + dur + 0.02);
  stopSource(c, vib, now + dur + 0.02);
  c.nodes.push(osc, vib, vibGain, filt, env);
}

const ALT_TRI_SINE = (i) => (i % 2 === 0 ? 'triangle' : 'sine');

// Timed sequence of pitched notes (uniform step or explicit [hz, delay] pairs)
// with optional waveform selector, sqrt/linear gain scaling, pitch sweep, and
// constant or scheduled detune.
function playArpeggio(c, notes, {
  at = 0, step = 0, type = 'sine', gain, sqrt = false, gainStep = 0,
  attack, decay, decayStep = 0, decayAt, envStart = 0.0006, envEnd = envStart,
  stop, stopAt, sweep, detune, scheduleDetune = false,
}) {
  const { now, vol, pitch } = c;
  const center = (notes.length - 1) / 2;
  notes.forEach((entry, i) => {
    const [hz, st] = Array.isArray(entry) ? [entry[0], now + entry[1]] : [entry, now + at + i * step];
    const freq = sweep
      ? [['set', hz * pitch, st], ['exp', hz * sweep[0] * pitch, st + sweep[1]]]
      : [['set', hz * pitch, st]];
    const raw = (gain + i * gainStep) * vol;
    const peak = sqrt ? raw / Math.sqrt(notes.length) : raw;
    const dec = decayAt !== undefined ? (now + decayAt) - st : decay + i * decayStep;
    const end = stopAt !== undefined ? now + stopAt : st + stop;
    const opts = {};
    if (detune !== undefined) {
      const cents = typeof detune === 'function' ? detune(i) : (i - center) * detune;
      opts.detune = scheduleDetune ? [['set', cents, st]] : cents;
    }
    tone(c, typeof type === 'function' ? type(i) : type, freq,
      expEnv(st, peak, attack, dec, envStart, envEnd), st, end, opts);
  });
}

// Bandpass pink-noise sweep with 2- or 3-point frequency contour and expEnv.
function playNoiseSweep(c, {
  at = 0, q, freq, gain, attack, decay, envStart = 0.0006, envEnd = envStart,
  duration, stop, offsetScale = 1,
}) {
  const { now, vol, pitch, noise } = c;
  const t = now + at;
  const steps = freq.map(([hz, dt], i) => [i === 0 ? 'set' : 'exp', hz * pitch, t + dt]);
  const life = stop !== undefined
    ? { stop: t + stop }
    : { offset: Math.random() * offsetScale, duration };
  noiseBurst(c, noise.pink, { type: 'bandpass', q, frequency: steps },
    expEnv(t, gain * vol, attack, decay, envStart, envEnd), t, life);
}

// Anchor tone + timed arpeggio + 1-2 trailing shimmer tones for fanfare cues.
function playFanfare(c, { anchor, arp, shimmers }) {
  const { now, vol, pitch } = c;
  tone(c, anchor.type, [['set', anchor.hz * pitch, now]],
    expEnv(now, anchor.gain * vol, anchor.attack, anchor.decay, 0.0008, 0.0006),
    now, now + anchor.stop);
  playArpeggio(c, arp.notes, arp);
  for (const s of shimmers) {
    const t = now + s.at;
    const freq = s.toHz
      ? [['set', s.hz * pitch, t], ['exp', s.toHz * pitch, t + s.glide]]
      : [['set', s.hz * pitch, t]];
    tone(c, 'sine', freq,
      expEnv(t, s.gain * vol, s.attack, s.decay, s.envStart ?? 0.0006, 0.0006),
      t, t + s.stop);
  }
}

function doorCue(c) {
  const { now, vol, noise } = c;
  noiseBurst(c, noise.pink,
    {
      type: 'bandpass',
      q: 2.2,
      frequency: [['set', 260, now], ['exp', 920, now + 0.16], ['exp', 320, now + 0.48]],
    },
    [['set', 0.001, now], ['lin', 0.42 * vol, now + 0.04], ['exp', 0.0008, now + 0.5]],
    now, { offset: Math.random() * 2, duration: 0.52 });
}

function liftoffCue(c) {
  const { now, vol, noise } = c;
  tone(c, 'sine',
    [['set', 112, now], ['exp', 32, now + 0.48]],
    [['set', 0.001, now], ['lin', 0.55 * vol, now + 0.025], ['exp', 0.0008, now + 0.52]],
    now, now + 0.54,
  );

  noiseBurst(c, noise.pink,
    { type: 'lowpass', frequency: [['set', 240, now], ['exp', 75, now + 0.46]] },
    [['set', 0.001, now], ['lin', 0.32 * vol, now + 0.03], ['exp', 0.0008, now + 0.48]],
    now, { offset: 0.4, duration: 0.5 });
}

function landingCue(c) {
  const { now, vol, noise } = c;
  tone(c, 'triangle',
    [['set', 86, now], ['exp', 26, now + 0.24]],
    [['set', 0.001, now], ['lin', 0.52 * vol, now + 0.012], ['exp', 0.0008, now + 0.28]],
    now, now + 0.3,
  );

  noiseBurst(c, noise.pink,
    { type: 'bandpass', frequency: 130, q: 1.4 },
    [['set', 0.001, now], ['lin', 0.36 * vol, now + 0.01], ['exp', 0.0008, now + 0.22]],
    now, { offset: 1.1, duration: 0.24 });
}

// Autopilot engage: a soft ascending two-tone chime over a low rumble,
// clearly distinct from the generic dock-door swoosh and from liftoff.
function dockCue(c) {
  const { now, vol, pitch } = c;
  const seq = [[440, 0], [554.37, 0.09], [659.25, 0.18]];
  seq.forEach(([hz, delay]) => {
    const st = now + delay;
    tone(c, 'sine',
      [['set', hz * pitch, st]],
      [['set', 0.0005, st], ['lin', 0.17 * vol, st + 0.02], ['exp', 0.0006, st + 0.5]],
      st, st + 0.52);
  });
  tone(c, 'triangle',
    [['set', 82, now], ['exp', 56, now + 0.5]],
    [['set', 0.0008, now], ['lin', 0.13 * vol, now + 0.05], ['exp', 0.0006, now + 0.62]],
    now, now + 0.64,
  );
}

// Photo-mode capture: a tight mechanical click (band-limited noise) with
// a small reflective ping behind it — the soft "clack" of a shutter.
function shutterCue(c) {
  const { now, vol, pitch, noise } = c;
  noiseBurst(c, noise.pink,
    { type: 'bandpass', frequency: [['set', 2350, now]], q: 4.5 },
    [['set', 0.0008, now], ['lin', 0.36 * vol, now + 0.007], ['exp', 0.0006, now + 0.085]],
    now, { offset: Math.random() * 2, duration: 0.1 });

  tone(c, 'sine',
    [['set', 1480 * pitch, now + 0.05], ['exp', 920 * pitch, now + 0.15]],
    [['set', 0.0006, now + 0.05], ['lin', 0.1 * vol, now + 0.062], ['exp', 0.0006, now + 0.21]],
    now + 0.05, now + 0.23,
  );
}

function scanCue(c) {
  const { now, vol, pitch, name } = c;
  const notes = name === 'gate' ? [392, 587.33, 784, 1174.66] : [330, 440, 554.37, 659.25];
  notes.forEach((hz, i) => {
    const st = now + i * 0.065;
    tone(c, i % 2 === 0 ? 'sine' : 'triangle',
      [['set', hz * pitch, st]],
      [['set', 0.0005, st], ['lin', 0.16 * vol, st + 0.02], ['exp', 0.0005, st + 0.52]],
      st, st + 0.55);
  });
}

function chimeCue(c) {
  const { now, vol, pitch, name } = c;
  const f0 = name === 'coreShift' ? 110 * pitch : name === 'alert' ? 440 : 620 * pitch;
  const f1 = name === 'coreShift' ? 220 * pitch : name === 'alert' ? 554.37 : 880 * pitch;
  const dur = name === 'coreShift' ? 0.55 : 0.24;
  tone(c, name === 'coreShift' ? 'sawtooth' : 'triangle',
    [['set', f0, now], ['exp', f1, now + dur * 0.7]],
    [['set', 0.001, now], ['lin', 0.22 * vol, now + 0.015], ['exp', 0.0008, now + dur]],
    now, now + dur + 0.02, { filter: { type: 'lowpass', frequency: name === 'coreShift' ? 520 : 2400 } });
}

// Reversal field flip: two glassy partials sliding against each other
// to make the half-cycle reversal legible as a sound, then settling.
function flipCue(c) {
  const { now, vol, pitch } = c;
  const gates = [[620, 880], [880, 620]];
  const [f0, f1] = gates[Math.floor(Math.random() * gates.length)];
  const dur = 0.3;
  for (const [f, hzMul] of [[f0, .5], [f1, 2]]) {
    tone(c, 'sine',
      [['set', f * pitch, now], ['exp', f * hzMul * pitch, now + dur * .8]],
      [['set', 0.0008, now], ['lin', 0.12 * vol, now + 0.02], ['exp', 0.0006, now + dur]],
      now, now + dur + 0.02,
    );
  }
}

// Downdraft: a deep air-mass rumble — a heavy sine sagging downward
// through a low-pass filter, like the air giving way under the kite.
function sinkCue(c) {
  const { now, vol, pitch } = c;
  const dur = 0.9;
  tone(c, 'sine',
    [['set', 96 * pitch, now], ['exp', 56 * pitch, now + dur * 0.8]],
    [['set', 0.0008, now], ['lin', 0.15 * vol, now + 0.12], ['exp', 0.0006, now + dur]],
    now, now + dur + 0.02, { filter: { type: 'lowpass', frequency: 380 } });
}

// Echo: a taut glass pluck with the same line replayed a beat later,
// quieter and slightly detuned — the stored command coming back out of
// the field, like a tape's second pass over the same line.
function echoCue(c) {
  const { now, vol, pitch } = c;
  const dur = 0.24;
  for (const [delay, vel, detune] of [[0, .2, 1], [0.19, .1, .985]]) {
    const st = now + delay;
    tone(c, 'sine',
      [['set', 1046 * detune * pitch, st], ['exp', 1568 * detune * pitch, st + dur * 0.7]],
      [['set', 0.0008, st], ['lin', vel * vol, st + 0.012], ['exp', 0.0006, st + dur]],
      st, st + dur + 0.02,
    );
  }
}

// Glide: a soft, weightless swell — a glass tone that rises slowly and
// hangs rather than striking, like the kite settling into a long, easy
// slide instead of driving it hard.
function glideCue(c) {
  const { now, vol, pitch } = c;
  const dur = 0.7;
  tone(c, 'sine',
    [['set', 660 * pitch, now], ['exp', 990 * pitch, now + dur * .55]],
    [['set', 0.0008, now], ['lin', 0.11 * vol, now + 0.18], ['exp', 0.0006, now + dur]],
    now, now + dur + 0.02, { filter: { type: 'bandpass', frequency: 1400, q: 1.4 } });
}

// Static: a crackling field-buzz — several short bursts of high-passed
// noise over a thin sawtooth tone sagging downward, like static caught
// on a band. Distinct from 'sink' (a deep air-mass rumble), 'flip'
// (two glass partials) and 'echo' (a pluck replayed): this one is a
// swarm of short crackles riding one thin, low-energy tone.
function staticCue(c) {
  const { now, vol, pitch, noise } = c;
  const dur = 0.6;
  for (let i = 0; i < 6; i++) {
    const st = now + i * 0.085;
    noiseBurst(c, noise.white,
      { type: 'bandpass', q: 5, frequency: [['set', 2400 + (i % 3) * 900, st]] },
      [['set', 0.0008, st], ['lin', 0.1 * vol, st + 0.012], ['exp', 0.0006, st + 0.075]],
      st, { offset: Math.random() * 3, duration: 0.08, stop: st + 0.09 });
  }
  tone(c, 'sawtooth',
    [['set', 1900 * pitch, now], ['exp', 1420 * pitch, now + dur]],
    [['set', 0.0006, now], ['lin', 0.045 * vol, now + 0.05], ['exp', 0.0006, now + dur]],
    now, now + dur + 0.02,
  );
}

// Fray: a thin taut string fraying — a sine line sagging a fifth while
// a faint bandpass shimmer ticks underneath, like a thread under
// tension finally giving. Distinct from 'glide' (a soft weightless
// swell) and 'static' (a swarm of crackles): this one is a single tight
// tone with a faint fiber-like shimmer, the sound of a window pinching.
function frayCue(c) {
  vibratoTone(c, {
    dur: 0.55,
    freqStart: 620,
    freqEnd: 392,
    freqRamp: 0.85,
    vibRate: 11,
    vibDepth: 55,
    filter: { type: 'bandpass', frequency: 1400, q: 2.2 },
    peak: 0.12,
    attack: 0.06,
  });
}

// Tether: a slack harness snapping taut — a low heavy sine sagging
// gently while a slow spring wobble kicks underneath, like a mooring
// line taking the load. Distinct from 'fray' (a thin line sagging a
// fifth) and 'glide' (a soft weightless swell): this one is a deep,
// elastic twang with a small plucked attack, the sound of a line drawn
// tight around the kite.
function tetherCue(c) {
  const { now, vol, pitch } = c;
  vibratoTone(c, {
    dur: 0.62,
    freqStart: 168,
    freqEnd: 118,
    freqRamp: 0.8,
    vibRate: 5.4,
    vibDepth: 14,
    filter: { type: 'lowpass', frequency: 520, q: 0.9 },
    peak: 0.15,
    attack: 0.045,
  });
  tone(c, 'triangle',
    [['set', 392 * pitch, now], ['exp', 262 * pitch, now + 0.09]],
    [['set', 0.0006, now], ['lin', 0.06 * vol, now + 0.008], ['exp', 0.0006, now + 0.16]],
    now, now + 0.18,
  );
}

// Thermal: a rising warm current — a stack of three low-energy tones
// climbing in a warm arc while a faint bandpass shimmer trails beneath,
// like warm air lifting the kite and carrying it up the lane. Distinct
// from 'sink' (a deep sag), 'glide' (a single soft weightless swell)
// and 'tether' (a deep elastic twang): this one rises and swells, it
// never sinks.
function thermalCue(c) {
  const { now, vol, pitch } = c;
  const dur = 0.9;
  const freqs = [392, 523.25, 659.25];
  freqs.forEach((f, i) => {
    const st = now + i * 0.055;
    tone(c, 'sine',
      [['set', f * pitch, st], ['exp', f * 1.35 * pitch, st + dur * 0.72]],
      [['set', 0.0006, st], ['lin', (0.085 - i * 0.011) * vol, st + 0.11], ['exp', 0.0006, st + dur]],
      st, st + dur + 0.02,
    );
  });
  tone(c, 'triangle',
    [['set', 1046 * pitch, now], ['exp', 1568 * pitch, now + dur * 0.7]],
    [['set', 0.0006, now], ['lin', 0.032 * vol, now + 0.22], ['exp', 0.0006, now + dur]],
    now, now + dur + 0.02, { filter: { type: 'bandpass', frequency: 2400, q: 1.8 } });
}

// Drain: a tank running down — a low sine line stepping down in three
// detuning stages while a thin shimmer thins beneath, distinct from
// 'fray' (one taut sag) and 'sink' (a single deep plunge): this one
// descends in steps, the sound of a charge band emptying toward the finish.
function drainCue(c) {
  const { now, vol, pitch } = c;
  const dur = 0.9;
  const steps = [[330, 0.32], [262, 0.27], [196, 0.24]];
  steps.forEach(([f, span], i) => {
    const st = now + i * 0.09;
    tone(c, 'sine',
      [['set', f * pitch, st], ['exp', f * .78 * pitch, st + span]],
      [['set', 0.0006, st], ['lin', (0.11 - i * 0.014) * vol, st + 0.05], ['exp', 0.0006, st + span + 0.18]],
      st, st + span + 0.2, { filter: { type: 'lowpass', frequency: 900 } });
  });
  // A thinning shimmer beneath the steps, fading with the tank.
  tone(c, 'triangle',
    [['set', 523 * pitch, now], ['exp', 392 * pitch, now + dur * 0.75]],
    [['set', 0.0006, now], ['lin', 0.028 * vol, now + 0.16], ['exp', 0.0006, now + dur]],
    now, now + dur + 0.02, { filter: { type: 'bandpass', frequency: 1700, q: 2.0 } });
}

// Heat: the chain clicking into place — a warm sawtooth line climbing
// in four bright steps while a soft bandpass shimmer swells beneath,
// like a ladder of light cells lighting up one rung at a time. Distinct
// from 'thermal' (a smooth warm arc of sines) and 'drain' (a descending
// step-tone): this one climbs in steps and never crests, the sound of a
// streak building.
function heatCue(c) {
  const { now, vol, pitch } = c;
  const dur = 0.9;
  const steps = [[330, 0.30], [415.5, 0.28], [494, 0.27], [622, 0.24]];
  steps.forEach(([f, span], i) => {
    const st = now + i * 0.075;
    tone(c, 'sawtooth',
      [['set', f * pitch, st], ['exp', f * 1.32 * pitch, st + span]],
      [['set', 0.0006, st], ['lin', (0.075 + i * 0.011) * vol, st + 0.045], ['exp', 0.0006, st + span + 0.18]],
      st, st + span + 0.2, { filter: { type: 'lowpass', frequency: 1450 } });
  });
  // A soft shimmer swelling beneath the steps, brighter as the chain climbs.
  tone(c, 'triangle',
    [['set', 1046 * pitch, now], ['exp', 1318 * pitch, now + dur * 0.75]],
    [['set', 0.0006, now], ['lin', 0.034 * vol, now + 0.2], ['exp', 0.0006, now + dur]],
    now, now + dur + 0.02, { filter: { type: 'bandpass', frequency: 2200, q: 2.2 } });
}

// Crescendo: an accelerando of bright ticks — short sawtooth blips
// climbing in pitch as they shorten, the tempo itself building toward
// the finish, with a soft triangle riser swelling beneath. Distinct
// from 'heat' (a warm sawtooth line climbing in four steady steps) and
// 'thermal' (a smooth warm arc of sines): this one races — the pace
// builds the whole time, the sound of the course accelerating.
function crescendoCue(c) {
  const { now, vol, pitch } = c;
  const dur = 0.62;
  const steps = [[523.25, 0.10, 0.13], [587.33, 0.085, 0.145], [659.25, 0.072, 0.16], [783.99, 0.062, 0.175], [987.77, 0.054, 0.19], [1174.66, 0.047, 0.205], [1396.91, 0.041, 0.22]];
  let tickAt = now;
  steps.forEach(([f, span, gain], i) => {
    const st = tickAt;
    tickAt += span;
    tone(c, 'sawtooth',
      [['set', f * pitch, st]],
      [['set', 0.0006, st], ['lin', gain * vol, st + 0.012], ['exp', 0.0006, st + span + 0.04]],
      st, st + span + 0.05, { filter: { type: 'bandpass', frequency: 1700 + i * 240, q: 2.2 } });
  });
  tone(c, 'triangle',
    [['set', 392 * pitch, now], ['exp', 784 * pitch, now + dur]],
    [['set', 0.0006, now], ['lin', 0.026 * vol, now + 0.28], ['exp', 0.0006, now + dur]],
    now, now + dur + 0.02,
  );
}

// Swell: a slow rolling crest — a deep sine whose pitch rides a
// quarter arc up and down, like a wave cresting and falling, with a
// soft octave shimmer falling in behind it. Distinct from 'sink' (a
// single sag), 'thermal' (a rising arc) and 'glide' (a weightless
// swell that hangs): this one rises and falls — the crest passes
// through, then the swell eases back.
function swellCue(c) {
  const { now, vol, pitch } = c;
  const dur = 1.05;
  tone(c, 'sine',
    [['set', 104 * pitch, now], ['lin', 156 * pitch, now + dur * .42], ['lin', 104 * pitch, now + dur * .92]],
    [['set', 0.0008, now], ['lin', 0.12 * vol, now + dur * .38], ['lin', 0.0006, now + dur]],
    now, now + dur + 0.02, { filter: { type: 'lowpass', frequency: 420 } });
  // A soft shimmer of high partials swelling with the crest and falling
  // behind it, like light breaking over the crest of the wave.
  tone(c, 'triangle',
    [['set', 1046 * pitch, now + dur * .18], ['lin', 1568 * pitch, now + dur * .55], ['lin', 1046 * pitch, now + dur]],
    [['set', 0.0006, now + dur * .15], ['lin', 0.035 * vol, now + dur * .5], ['exp', 0.0006, now + dur]],
    now + dur * .15, now + dur + 0.02, { filter: { type: 'bandpass', frequency: 1500, q: 1.6 } });
}

// Gyre: a slow turning — a low glass hum whose pitch sweeps a full
// ratchet-arc with a soft thin spin-shimmer riding in behind it, so the
// turning field reads as a spool of thread rather than anything else.
// Distinct from 'flip' (two glassy partials sliding) and 'glide'
// (a soft weightless rise that hangs): this one winds — the field
// itself turns, like an arbor on a thread.
function gyreCue(c) {
  const { now, vol, pitch } = c;
  const dur = 0.95;
  tone(c, 'sine',
    [['set', 196 * pitch, now], ['lin', 294 * pitch, now + dur * .45], ['lin', 196 * pitch, now + dur * .92]],
    [['set', 0.0008, now], ['lin', 0.11 * vol, now + dur * .4], ['lin', 0.0006, now + dur]],
    now, now + dur + 0.02, { filter: { type: 'lowpass', frequency: 520 } });
  // A thin spin arc — a bandpassed triangle sweeping upward over the
  // same arc, like a hairline of light being wound onto the spool.
  tone(c, 'triangle',
    [['set', 1175 * pitch, now + dur * .12], ['lin', 1760 * pitch, now + dur * .62]],
    [['set', 0.0006, now + dur * .12], ['lin', 0.032 * vol, now + dur * .5], ['exp', 0.0006, now + dur]],
    now + dur * .12, now + dur + 0.02, { filter: { type: 'bandpass', frequency: 2600, q: 2.2 } });
}

// Stall: a wing losing lift — a low warm tone sagging down through a
// low-pass filter, hanging dead at the bottom and then airing itself
// back out into a thin release-breath, so the drop and the recovery
// read as one gesture. Distinct from 'sink' (a single sag that never
// hangs and never recovers) and 'thermal' (a smooth warm rise, never
// a drop): this one sags, hangs, and remembers.
function stallCue(c) {
  const { now, vol, pitch } = c;
  const dur = 1.05;
  tone(c, 'sine',
    [
      ['set', 196 * pitch, now],
      ['exp', 82 * pitch, now + dur * .42],
      ['set', 82 * pitch, now + dur * .6],
      ['lin', 246 * pitch, now + dur * .97],
    ],
    [
      ['set', 0.0008, now],
      ['lin', 0.12 * vol, now + dur * .38],
      ['set', 0.12 * vol, now + dur * .58],
      ['exp', 0.0006, now + dur],
    ],
    now, now + dur + 0.02, { filter: { type: 'lowpass', frequency: 520 } });
  // A thin release-breath off the sag — a bandpassed triangle rising
  // out of the stall like a sigh getting air back.
  tone(c, 'triangle',
    [['set', 660 * pitch, now + dur * .6], ['lin', 1100 * pitch, now + dur * .95]],
    [['set', 0.0006, now + dur * .58], ['lin', 0.03 * vol, now + dur * .8], ['exp', 0.0006, now + dur]],
    now + dur * .58, now + dur + 0.02, { filter: { type: 'bandpass', frequency: 2100, q: 2.2 } });
}

// Snag: the line catching and ripping free — a bright, hard snap at
// the first yank, a taut low vibration dying off fast underneath,
// then a thin airy rip of the line tearing away. Distinct from 'fray'
// (a thin string sagging a fifth, no snap) and 'tether' (a deep
// elastic twang that tightens): this one starts with the catch and
// then lets go, so the whole gesture reads as the line giving.
function snagCue(c) {
  const { now, vol, pitch } = c;
  const dur = 0.72;
  // The snap — a fast, brief, high attack.
  tone(c, 'sawtooth',
    [['set', 2200 * pitch, now], ['exp', 1100 * pitch, now + dur * .28]],
    [['set', 0.0007, now], ['lin', 0.13 * vol, now + 0.012], ['exp', 0.0005, now + dur * .34]],
    now, now + dur * .36, { filter: { type: 'bandpass', frequency: 1800, q: 2.4 } });
  // The taut line — a low triangle vibrating and dying away, like a
  // string going tight and then quiet.
  tone(c, 'triangle',
    [['set', 108 * pitch, now + 0.02], ['exp', 72 * pitch, now + dur * .7]],
    [['set', 0.0006, now], ['lin', 0.10 * vol, now + 0.05], ['exp', 0.0006, now + dur]],
    now + 0.02, now + dur + 0.02, { filter: { type: 'lowpass', frequency: 520 } });
  // The rip — a thin bandpass flutter trailing off the line as it tears
  // away, the snag letting go.
  tone(c, 'triangle',
    [['set', 1568 * pitch, now + dur * .55], ['exp', 660 * pitch, now + dur * .95]],
    [['set', 0.0006, now + dur * .52], ['lin', 0.024 * vol, now + dur * .72], ['exp', 0.0006, now + dur]],
    now + dur * .52, now + dur + 0.02, { filter: { type: 'bandpass', frequency: 2400, q: 2.0 } });
}

// Knot: the line tangles and slips free — a low, straining creak
// that the line holds for a beat, then a thin pluck of the knot
// letting go. Distinct from 'stall' (a warm tone sagging to a
// hang and back), 'snag' (a bright snap) and 'fray' (a thin string
// sagging a fifth): this one is a deep strain-and-release, the kite
// dragging like a dead weight and then snapping back.
function knotCue(c) {
  const { now, vol, pitch } = c;
  const dur = 1.0;
  // The catch — a deep sawtooth straining under the knot, wobbled
  // slowly, low-passed, like a line under lashing tension.
  tone(c, 'sawtooth',
    [['set', 72 * pitch, now], ['lin', 96 * pitch, now + dur * .3], ['lin', 52 * pitch, now + dur * .72]],
    [['set', 0.0007, now], ['lin', 0.11 * vol, now + 0.05], ['exp', 0.0005, now + dur * .78]],
    now, now + dur * .8, { filter: { type: 'lowpass', frequency: 420 } });
  // The slip — a thin high pluck of the knot letting go, a feathery
  // rise-and-let-go, like a line springing back off a snag.
  tone(c, 'triangle',
    [['set', 1180 * pitch, now + dur * .56], ['exp', 520 * pitch, now + dur * .88]],
    [['set', 0.0006, now + dur * .52], ['lin', 0.09 * vol, now + dur * .66], ['exp', 0.0006, now + dur]],
    now + dur * .52, now + dur + 0.02, { filter: { type: 'bandpass', frequency: 2200, q: 2.4 } });
}

// Spark: the flare igniting — a fast, bright zap of sawtooth sweeping
// up like a spark thrown outward, scattering a few thin high-passed
// crackles over a soft triangle shimmer that blooms and fades, like
// a flare bursting and going out. Distinct from 'heat' (a warm
// sawtooth line climbing in four steady steps), 'crescendo' (an
// accelerando of ticks) and 'static' (a swarm of crackles sagging
// under a thin sawtooth): this one snaps up fast and dies in a
// flare, never a steady ladder or an accelerando.
function sparkCue(c) {
  const { now, vol, pitch, noise } = c;
  const dur = 0.62;
  // The zap — a sawtooth sweeping up fast, low-passed, like a spark
  // bursting outward.
  tone(c, 'sawtooth',
    [['set', 340 * pitch, now], ['exp', 1250 * pitch, now + dur * .22], ['exp', 390 * pitch, now + dur * .62]],
    [['set', 0.0006, now], ['lin', 0.12 * vol, now + 0.035], ['exp', 0.0006, now + dur * .58]],
    now, now + dur * .6, { filter: { type: 'lowpass', frequency: 2100 } });
  // The crackle — three short high-passed noise flicks scattering
  // over the zap, like sparks flinging off the flare.
  for (let i = 0; i < 3; i++) {
    const st = now + i * 0.052;
    noiseBurst(c, noise.white,
      { type: 'bandpass', frequency: [['set', 3200 + (i % 2) * 1100, st]], q: 4.2 },
      [['set', 0.0006, st], ['lin', 0.065 * vol, st + 0.01], ['exp', 0.0006, st + 0.055]],
      st, { offset: Math.random() * 3, duration: 0.06, stop: st + 0.065 });
  }
  // The bloom — a soft triangle shimmer that swells beneath the zap
  // and fades, like the heat of a flare dying out.
  tone(c, 'triangle',
    [['set', 1180 * pitch, now], ['exp', 680 * pitch, now + dur * .78]],
    [['set', 0.0006, now], ['lin', 0.05 * vol, now + dur * .18], ['exp', 0.0006, now + dur]],
    now, now + dur + 0.02, { filter: { type: 'bandpass', frequency: 2400, q: 1.9 } });
}

// Dive: the kite leaving the cruise — a long, low sweep down through the
// air, like a wing dropping into a fall, with a faint thin line-whistle
// galloping along the trail behind it. Distinct from 'sink' (a single
// sag that never falls far and never whistles) and 'thermal' (a warm
// rise, never a fall): this one falls, and keeps falling — the kite
// dropping out of the cruise and the pace settling into the drop.
function diveCue(c) {
  const { now, vol, pitch } = c;
  const dur = 0.78;
  // The fall — a sawtooth sweeping down fast, low-passed, like the kite
  // dropping off the cruise line.
  tone(c, 'sawtooth',
    [['set', 430 * pitch, now], ['exp', 96 * pitch, now + dur * .78]],
    [['set', 0.0006, now], ['lin', 0.09 * vol, now + dur * .3], ['exp', 0.0006, now + dur]],
    now, now + dur + 0.02, { filter: { type: 'lowpass', frequency: 1150 } });
  // The whistle — a thin bandpassed triangle galloping behind the fall,
  // like the line chirping in the dive.
  tone(c, 'triangle',
    [['set', 2380 * pitch, now], ['exp', 1270 * pitch, now + dur * .85]],
    [['set', 0.0006, now], ['lin', 0.034 * vol, now + dur * .22], ['exp', 0.0006, now + dur]],
    now, now + dur + 0.02, { filter: { type: 'bandpass', frequency: 3300, q: 3.0 } });
}

// Weight: the kite digging into the wind — a heavy thud with a low
// groan behind it, like a laden line settling on the windlass.
// Distinct from 'stall' (a hard drop and a sharp recover), 'dive' (a
// long fall that keeps falling) and 'knot' (a tangled rattle): this one
// is heavy and still — a slow thud the line drags after it, never a
// flutter, never a lift.
function weightCue(c) {
  const { now, vol, pitch } = c;
  const dur = 0.66;
  tone(c, 'sine',
    [['set', 150 * pitch, now], ['exp', 68 * pitch, now + dur * .7]],
    [['set', 0.0006, now], ['lin', 0.11 * vol, now + dur * .28], ['exp', 0.0006, now + dur]],
    now, now + dur + 0.02, { filter: { type: 'lowpass', frequency: 520 } });
  // The groan — a thin triangle creaking down the line, like rope paying
  // out under load, faint enough to never overpower the thud.
  tone(c, 'triangle',
    [['set', 420 * pitch, now + .05], ['exp', 140 * pitch, now + dur * .85]],
    [['set', 0.0006, now + .05], ['lin', 0.045 * vol, now + dur * .34], ['exp', 0.0006, now + dur]],
    now + .05, now + dur + 0.02, { filter: { type: 'bandpass', frequency: 900, q: 1.7 } });
}

// Latch: the line catching at the gate — a sharp metallic click of
// the latch jaws clamping, then a faint feathered release of the
// air off the catch, the ratchet working through its catch.
// Distinct from 'knot' (a deep sawtooth straining under the line),
// 'snag' (a bright snap with a spin-out) and 'stall' (a warm tone
// sagging to a hold and back): this one is bright and short — a
// quick click of the jaws and a soft let-go, never a long rattle.
function latchCue(c) {
  const { now, vol, pitch, noise } = c;
  const dur = 0.5;
  // The click — a short high-passed noise flick at the tips, like the
  // jaws clamping home.
  noiseBurst(c, noise.white,
    { type: 'bandpass', frequency: [['set', 2700 * pitch, now]], q: 3.6 },
    [['set', 0.0006, now], ['lin', 0.085 * vol, now + 0.012], ['exp', 0.0006, now + 0.075]],
    now, { offset: Math.random() * 3, duration: 0.09, stop: now + 0.095 });
  // The jaw — a short triangle tick falling home, like the latch
  // dropping the catch.
  tone(c, 'triangle',
    [['set', 760 * pitch, now], ['exp', 1420 * pitch, now + 0.032]],
    [['set', 0.0006, now], ['lin', 0.05 * vol, now + 0.02], ['exp', 0.0006, now + 0.115]],
    now, now + 0.125,
  );
  // The release — a thin feathery rise of the air slipping off the
  // latch, like the ratchet letting the catch go.
  tone(c, 'sine',
    [['set', 1180 * pitch, now + 0.07], ['exp', 620 * pitch, now + dur]],
    [['set', 0.0006, now + 0.07], ['lin', 0.042 * vol, now + 0.15], ['exp', 0.0006, now + dur]],
    now + 0.07, now + dur + 0.02, { filter: { type: 'bandpass', frequency: 1900, q: 2.1 } });
}

// Beat: the wind shove on a hard beat — a band-passed noise burst
// swelling hard off a low body, like the gust itself arriving and
// then dying. Distinct from 'static' (a blur of short-period
// crackles), 'stall' (a warm tone sagging under itself) and 'latch'
// (a sharp click): this is one hard lateral shove with no click and
// no sag, so the beat lands as a rhythm rather than a buzz.
function beatCue(c) {
  const { now, vol, pitch, noise } = c;
  const dur = 0.62;
  // The gust — band-passed white noise swelling hard and then dying.
  noiseBurst(c, noise.white,
    {
      type: 'bandpass',
      frequency: [['set', 320 * pitch, now], ['exp', 190 * pitch, now + dur * .8]],
      q: 1.2,
    },
    [['set', 0.0006, now], ['lin', 0.11 * vol, now + dur * .22], ['exp', 0.0006, now + dur]],
    now, { offset: Math.random() * 3, duration: 1.4, stop: now + dur + 0.02 });
  // The body — a low triangle riding under the shove, the gust's own
  // weight on the plane, dying as the gust lets go.
  tone(c, 'triangle',
    [['set', 74 * pitch, now], ['exp', 52 * pitch, now + dur]],
    [['set', 0.0006, now], ['lin', 0.06 * vol, now + dur * .18], ['exp', 0.0006, now + dur]],
    now, now + dur + 0.02, { filter: { type: 'lowpass', frequency: 240 } });
}

// Spring: the elastic harness — a short pitched pluck with a fast
// downward pitch slip and a bright shimmer — the spring releasing.
// Distinct from 'snag' (a tearing noise burst), 'latch' (a sharp
// click) and 'beat' (a hard lateral shove): this is a soft twang,
// never a tear, never a click, never a shove — a spring note riding
// the line, so the flick reads as the ring rather than as a bang.
function springCue(c) {
  const { now, vol, pitch } = c;
  const dur = 0.46;
  // The pluck — a sine that drops as the spring lets go, the ring itself.
  tone(c, 'sine',
    [['set', 196 * pitch, now], ['exp', 94 * pitch, now + dur * .72]],
    [['set', 0.0006, now], ['lin', 0.13 * vol, now + 0.02], ['exp', 0.0006, now + dur]],
    now, now + dur + 0.02, { filter: { type: 'lowpass', frequency: 720 } });
  // The shimmer — a bright overtone riding the ring down, the spring's
  // own decay heard on the line rather than the pace.
  tone(c, 'triangle',
    [['set', 470 * pitch, now]],
    [['set', 0.0006, now], ['lin', 0.05 * vol, now + 0.03], ['exp', 0.0006, now + dur * .55]],
    now, now + dur * .58 + 0.02, { filter: { type: 'bandpass', frequency: 660, q: 2.4 } });
}

// Siphon: the line is a siphon — the charge ripped from the kite.
// A low whistle sliding down the line, a fine rattle ticking beneath —
// the harness draining. Distinct from 'drain' (three descending sine
// stages with a thinning shimmer) and 'fray' (one taut sag): this one
// slides in a single whistle with a buzz underneath, a siphon drawing
// through a line, never a ladder of steps, never a taut sag.
function siphonCue(c) {
  const { now, vol, pitch } = c;
  const dur = 0.46;
  // The draw — a sawtooth whistle sliding down the line.
  tone(c, 'sawtooth',
    [['set', 540 * pitch, now], ['exp', 168 * pitch, now + dur * .8]],
    [['set', 0.0006, now], ['lin', 0.11 * vol, now + 0.03], ['exp', 0.0006, now + dur]],
    now, now + dur + 0.02, { filter: { type: 'lowpass', frequency: 760 } });
  // The rattle — a low buzz ticking beneath the whistle, the drain's
  // own engine, steady and thin, never a step, never a shimmer.
  tone(c, 'square',
    [['set', 92 * pitch, now], ['exp', 46 * pitch, now + dur * .75]],
    [['set', 0.0006, now], ['lin', 0.045 * vol, now + 0.04], ['exp', 0.0006, now + dur * .82]],
    now, now + dur + 0.02, { filter: { type: 'bandpass', frequency: 135, q: 3.0 } });
}

// Bloom: the ring opening with the streak — a soft warm swell with a
// bright shimmer, petals opening. Distinct from 'spark' (a flare
// bursting) and 'heat' (a warm sawtooth line climbing in steps):
// this is a slow opening breath, never a burst, never a ladder, so the
// perfect pass reads as the window opening rather than a bang.
function bloomCue(c) {
  const { now, vol, pitch } = c;
  const dur = 0.5;
  // The swell — a warm sine swelling in, the window opening.
  tone(c, 'sine',
    [['set', 220 * pitch, now], ['exp', 330 * pitch, now + dur * .6]],
    [['set', 0.0006, now], ['lin', 0.1 * vol, now + dur * .28], ['exp', 0.0006, now + dur]],
    now, now + dur + 0.02, { filter: { type: 'lowpass', frequency: 720 } });
  // The shimmer — a bright triangle riding the opening, the window's
  // own new light.
  tone(c, 'triangle',
    [['set', 660 * pitch, now], ['exp', 990 * pitch, now + dur * .5]],
    [['set', 0.0006, now], ['lin', 0.048 * vol, now + dur * .32], ['exp', 0.0006, now + dur]],
    now, now + dur + 0.02, { filter: { type: 'bandpass', frequency: 1180, q: 2.6 } });
}

// Ledger: the clock is the streak — a soft register stamp, the banked
// seconds taking the credit. Distinct from 'spark' (a flare burst),
// 'bloom' (a slow opening breath) and 'heat' (a warm sawtooth line):
// this is a sharp, short tick — the register taking the credit — never
// a burst, never a breath, never a ladder.
function ledgerCue(c) {
  const { now, vol, pitch } = c;
  const dur = 0.34;
  // The stamp — a short rising square chirp, the register taking the hit.
  tone(c, 'square',
    [['set', 880 * pitch, now], ['exp', 1320 * pitch, now + dur * .4]],
    [['set', 0.0006, now], ['lin', 0.075 * vol, now + 0.012], ['exp', 0.0006, now + dur * .72]],
    now, now + dur + 0.02, { filter: { type: 'bandpass', frequency: 1180, q: 2.2 } });
  // The tape — a quiet low sine riding up under the stamp, the credit
  // settling in the time sheet.
  tone(c, 'sine',
    [['set', 220 * pitch, now], ['exp', 440 * pitch, now + dur * .8]],
    [['set', 0.0006, now], ['lin', 0.05 * vol, now + dur * .4], ['exp', 0.0006, now + dur]],
    now, now + dur + 0.02,
  );
}

function droneCue(c) {
  const { now, vol } = c;
  const phrases = [[720, 960, 1180], [880, 660, 1040], [580, 820, 980, 1320]];
  const seq = phrases[Math.floor(Math.random() * phrases.length)];
  seq.forEach((hz, i) => {
    const st = now + i * 0.075;
    tone(c, 'sine',
      [['set', hz, st], ['exp', hz * 1.18, st + 0.06]],
      [['set', 0.001, st], ['lin', 0.18 * vol, st + 0.01], ['exp', 0.0008, st + 0.075]],
      st, st + 0.085);
  });
}

function radarCue(c) {
  const { now, vol } = c;
  tone(c, 'sine',
    [['set', 520, now], ['exp', 140, now + 0.6]],
    [['set', 0.001, now], ['lin', 0.28 * vol, now + 0.02], ['exp', 0.0008, now + 0.72]],
    now, now + 0.76,
  );
}

function coffeeCue(c) {
  const { now, vol, name, noise } = c;
  const dur = name === 'dockDoor' ? 1.1 : 0.85;
  const from = name === 'dockDoor' ? 150 : name === 'coffee' ? 2400 : 420;
  const to = name === 'dockDoor' ? 420 : name === 'coffee' ? 1600 : 1480;
  noiseBurst(c, noise.pink,
    { type: 'bandpass', q: name === 'coffee' ? 1.8 : 4.2, frequency: [['set', from, now], ['exp', to, now + dur * 0.6]] },
    [['set', 0.001, now], ['lin', 0.28 * vol, now + 0.08], ['exp', 0.0008, now + dur]],
    now, { offset: Math.random() * 2, duration: dur + 0.05 });
}

function knockCue(c) {
  const { now, vol } = c;
  tone(c, 'triangle',
    [['set', 160, now], ['exp', 62, now + 0.14]],
    [['set', 0.001, now], ['lin', 0.42 * vol, now + 0.008], ['exp', 0.0008, now + 0.16]],
    now, now + 0.18,
  );
}

function relayCue(c) {
  const { now, vol } = c;
  const seq = [440, 523.25, 659.25, 523.25, 783.99];
  seq.forEach((hz, i) => {
    const st = now + i * 0.14;
    tone(c, 'sine',
      [['set', hz, st]],
      [['set', 0.001, st], ['lin', 0.2 * vol, st + 0.02], ['exp', 0.0008, st + 0.36]],
      st, st + 0.4);
  });
}

// Signal Ridge beacon re-arm: a low warm "clunk" as the spire locks in,
// then a rising servo sweep and a glass ping — a deliberate landmark cue,
// distinct from the generic survey chime and from the relay chirp.
function signalCue(c) {
  const { now, vol, pitch, noise } = c;
  tone(c, 'triangle',
    [['set', 150 * pitch, now], ['exp', 64 * pitch, now + 0.16]],
    [['set', 0.001, now], ['lin', 0.34 * vol, now + 0.008], ['exp', 0.0008, now + 0.2]],
    now, now + 0.22,
  );

  noiseBurst(c, noise.pink,
    {
      type: 'bandpass',
      q: 2.4,
      frequency: [['set', 420 * pitch, now], ['exp', 2400 * pitch, now + 0.3]],
    },
    [['set', 0.0008, now], ['lin', 0.1 * vol, now + 0.1], ['exp', 0.0006, now + 0.36]],
    now, { offset: Math.random() * 2, duration: 0.38 });

  const st = now + 0.3;
  tone(c, 'sine',
    [['set', 1174.66 * pitch, st]],
    [['set', 0.0005, st], ['lin', 0.14 * vol, st + 0.02], ['exp', 0.0006, st + 0.75]],
    st, st + 0.78,
  );
}

// Resonant Choir Spire: the full 5-species harmonic chord struck as one
// toll — a slow-attack pad in the species frequencies (412 / 528 / 349.23 /
// 659.25 / 784 Hz) with a faint glass tail, distinct from the beacon's
// clunk/sweep/ping and the relay's chirp.
function choirCue(c) {
  const { now, vol, pitch } = c;
  const species = [412.0, 528.0, 349.23, 659.25, 784.0];
  species.forEach((hz, i) => {
    const st = now + i * 0.055;
    tone(c, 'sine',
      [['set', hz * pitch, st]],
      [['set', 0.0006, st], ['lin', 0.34 * vol / Math.sqrt(species.length), st + 0.24], ['exp', 0.0007, st + 2.0 + i * 0.08]],
      st, st + 2.3, { detune: [['set', (i - 2) * 5, st]] });
  });
}

// Piezo Cavity listen: a low deep anchor (slow attack, deep mantle), a
// rising piezo sweep, and a glass ping an octave over the spire's top —
// a deliberate "the landmark answers" cue, distinct from the beacon's
// clunk/sweep/ping and the spire's five-species toll.
function cavityCue(c) {
  const { now, vol, pitch, noise } = c;
  tone(c, 'triangle',
    [['set', 98 * pitch, now]],
    [['set', 0.0006, now], ['lin', 0.34 * vol, now + 0.1], ['exp', 0.0007, now + 1.5]],
    now, now + 1.55,
  );

  noiseBurst(c, noise.pink,
    {
      type: 'bandpass',
      q: 3.1,
      frequency: [['set', 300 * pitch, now + 0.05], ['exp', 1450 * pitch, now + 0.62]],
    },
    [['set', 0.0006, now + 0.05], ['lin', 0.13 * vol, now + 0.28], ['exp', 0.0006, now + 0.68]],
    now + 0.05, { offset: Math.random() * 2, duration: 0.66 });

  const st = now + 0.42;
  tone(c, 'sine',
    [['set', 1318.5 * pitch, st]],
    [['set', 0.0005, st], ['lin', 0.12 * vol, st + 0.02], ['exp', 0.0006, st + 0.85]],
    st, st + 0.88,
  );
}

// Meridian Lens survey: a low warm "thunk" as the instrument settles,
// then a thin bright glass chime, then a slow low anchor — a deliberate
// "the survey is live" cue, distinct from the beacon's clunk/sweep/ping
// and the spire's five-species toll. Kept bright and thin so the ridge
// reads as an instrument rather than a waymark.
function surveyCue(c) {
  const { now, vol, pitch } = c;
  tone(c, 'triangle',
    [['set', 132 * pitch, now], ['exp', 74 * pitch, now + 0.12]],
    [['set', 0.001, now], ['lin', 0.26 * vol, now + 0.01], ['exp', 0.0007, now + 0.22]],
    now, now + 0.24,
  );

  const st = now + 0.12;
  tone(c, 'sine',
    [['set', 1567.98 * pitch, st], ['set', 2093.0 * pitch, st + 0.05]],
    [['set', 0.0004, st], ['lin', 0.16 * vol, st + 0.02], ['exp', 0.0006, st + 0.5]],
    st, st + 0.54,
  );

  tone(c, 'sine',
    [['set', 392 * pitch, now + 0.18]],
    [['set', 0.0005, now + 0.18], ['lin', 0.14 * vol, now + 0.3], ['exp', 0.0006, now + 0.95]],
    now + 0.18, now + 1.0,
  );
}

// Windvane wind reading: a soft low notch as the vane settles, then a
// thin silver whistle climbing the pitch with a faint catch at the top —
// a deliberate "the wind is logged" cue, distinct from the lens's survey
// (heavier settle + glass chime) and the cavity's piezo sweep. Thin and
// high so the ridge reads as a wind instrument, not a waymark.
function vaneCue(c) {
  const { now, vol, pitch } = c;
  tone(c, 'triangle',
    [['set', 185 * pitch, now], ['exp', 124 * pitch, now + 0.1]],
    [['set', 0.001, now], ['lin', 0.2 * vol, now + 0.012], ['exp', 0.0007, now + 0.2]],
    now, now + 0.22,
  );

  const st = now + 0.1;
  tone(c, 'sine',
    [['set', 1318.5 * pitch, st], ['exp', 1760 * pitch, st + 0.1]],
    [['set', 0.0004, st], ['lin', 0.14 * vol, st + 0.03], ['exp', 0.0006, st + 0.46]],
    st, st + 0.5,
  );

  // A faint catch under the whistle — the anemometer's feather settling.
  tone(c, 'sine',
    [['set', 2217 * pitch, st + 0.03]],
    [['set', 0.0003, st + 0.03], ['lin', 0.055 * vol, st + 0.07], ['exp', 0.0005, st + 0.34]],
    st + 0.03, st + 0.38,
  );
}

// Driftstones ring: a soft warm notch as the stones catch the air, then a
// three-note chime ladder (a fifth and octave) with a slow settle and a
// faint breath shimmer at the top — a deliberate "the circle answers"
// cue, distinct from the vane's thin whistle, the hollow's thud-ratchet
// and the lens's survey chime. Wider and gentler than every instrument cue.
function driftstoneCue(c) {
  const { now, vol, pitch } = c;
  tone(c, 'triangle', [['set', 156 * pitch, now], ['exp', 104 * pitch, now + 0.1]],
    expEnv(now, 0.22 * vol, 0.012, 0.2, 0.001, 0.0007), now, now + 0.22);
  playArpeggio(c, [523.25, 659.25, 784.0], {
    at: 0.06, step: 0.09, type: 'triangle', gain: 0.24, sqrt: true,
    attack: 0.05, decay: 1.0, decayStep: 0.14, stop: 1.35, detune: 7, scheduleDetune: true,
  });
  playNoiseSweep(c, {
    at: 0.12, q: 2.1, freq: [[1180, 0], [880, 0.30]], gain: 0.05,
    attack: 0.12, decay: 0.34, envStart: 0.0005, duration: 0.34, offsetScale: 2,
  });
}

// Dusk Gate opening: a low warm notch as the lintel settles into the
// dusk, a two-note ladder (a fifth, then the octave) with a slow settle
// and a faint low breath shimmer — a deliberate "the way is open" cue,
// distinct from the driftstones' three-note ladder (warmer and lower)
// and the hollow's thud-and-ratchet (no ratchet — the gate opens softly).
function duskgateCue(c) {
  const { now, vol, pitch } = c;
  tone(c, 'triangle', [['set', 98 * pitch, now], ['exp', 65 * pitch, now + 0.13]],
    expEnv(now, 0.26 * vol, 0.012, 0.24, 0.001, 0.0007), now, now + 0.26);
  playArpeggio(c, [261.63, 392.0], {
    at: 0.07, step: 0.12, type: 'triangle', gain: 0.24, sqrt: true,
    attack: 0.05, decay: 1.05, decayStep: 0.18, stop: 1.45, detune: 9, scheduleDetune: true,
  });
  playNoiseSweep(c, {
    at: 0.12, q: 2.3, freq: [[760, 0], [540, 0.34]], gain: 0.05,
    attack: 0.14, decay: 0.38, envStart: 0.0005, duration: 0.36, offsetScale: 2,
  });
}

// Wayside Shelter rest: a soft wood settle as the lamp catches, a faint
// ceramic tick as the basin settles, a low two-note ladder (a fifth, then
// the octave) and a faint breath shimmer — a deliberate "the road rests a
// moment" cue, distinct from the vane's thin whistle, the hollow's
// thud-ratchet and the lens's survey chime. Warmer and quieter than every
// ridge instrument.
function shelterCue(c) {
  const { now, vol, pitch } = c;
  tone(c, 'triangle', [['set', 138 * pitch, now], ['exp', 92 * pitch, now + 0.1]],
    expEnv(now, 0.22 * vol, 0.012, 0.2, 0.001, 0.0007), now, now + 0.22);
  tone(c, 'triangle', [['set', 668 * pitch, now + 0.12]],
    expEnv(now + 0.12, 0.12 * vol, 0.015, 0.12, 0.0006, 0.0005), now + 0.12, now + 0.26);
  playArpeggio(c, [174.61, 261.63], {
    at: 0.16, step: 0.14, gain: 0.26, sqrt: true,
    attack: 0.06, decay: 1.0, decayStep: 0.16, stop: 1.3, detune: 6, scheduleDetune: true,
  });
  playNoiseSweep(c, {
    at: 0.2, q: 2.2, freq: [[640, 0], [460, 0.30]], gain: 0.05,
    attack: 0.12, decay: 0.35, envStart: 0.0005, duration: 0.36, offsetScale: 2,
  });
}

// Dry Well look: a deep dry thud as the rope settles over the mouth, a
// soft rope-creak, a low two-note ladder and a faint glass echo up through
// the shaft — a deliberate "the well answers" cue, distinct from the
// shelter's warm lamp rest, the hollow's ratchet and the gate's notch.
function wellCue(c) {
  const { now, vol, pitch } = c;
  tone(c, 'triangle', [['set', 74 * pitch, now], ['exp', 41 * pitch, now + 0.18]],
    expEnv(now, 0.30 * vol, 0.012, 0.26, 0.001, 0.0007), now, now + 0.28);
  tone(c, 'triangle', [['set', 118 * pitch, now + 0.10], ['exp', 72 * pitch, now + 0.24]],
    expEnv(now + 0.10, 0.16 * vol, 0.03, 0.18, 0.0008, 0.0006), now + 0.10, now + 0.30);
  playArpeggio(c, [164.81, 246.94], {
    at: 0.16, step: 0.14, gain: 0.24, sqrt: true,
    attack: 0.06, decay: 0.95, decayStep: 0.14, stop: 1.24, detune: 5, scheduleDetune: true,
  });
  tone(c, 'sine', [['set', 880 * pitch, now + 0.30]],
    expEnv(now + 0.30, 0.05 * vol, 0.02, 0.32, 0.0005), now + 0.30, now + 0.64);
}

// Hollow Spire awakening: a low warm thud as the broken mechanism locks
// in, a two-click ratchet as the dead rotor spools, a slow low sweep and
// a cold glass ping — a deliberate "the ruin wakes" cue, distinct from
// the beacon's clunk/sweep/ping, the lens's settle/chime and the vane's
// whistle. Duller and colder than every engineered landmark.
function hollowCue(c) {
  const { now, vol, pitch, noise } = c;
  tone(c, 'triangle',
    [['set', 96 * pitch, now], ['exp', 54 * pitch, now + 0.2]],
    [['set', 0.001, now], ['lin', 0.3 * vol, now + 0.01], ['exp', 0.0007, now + 0.26]],
    now, now + 0.28,
  );

  // A two-click ratchet — the broken mechanism catching, not a smooth sweep.
  for (let i = 0; i < 2; i++) {
    const st = now + 0.06 + i * 0.11;
    noiseBurst(c, noise.pink,
      { type: 'bandpass', q: 3.4, frequency: 520 * pitch },
      [['set', 0.0006, st], ['lin', 0.16 * vol, st + 0.01], ['exp', 0.0006, st + 0.07]],
      st, { offset: Math.random() * 2, duration: 0.09 });
  }

  noiseBurst(c, noise.pink,
    {
      type: 'bandpass',
      q: 2.8,
      frequency: [['set', 240 * pitch, now + 0.1], ['exp', 760 * pitch, now + 0.42]],
    },
    [['set', 0.0006, now + 0.1], ['lin', 0.07 * vol, now + 0.26], ['exp', 0.0006, now + 0.46]],
    now + 0.1, { offset: Math.random() * 2, duration: 0.44 });

  const st = now + 0.36;
  tone(c, 'sine',
    [['set', 1760 * pitch, st], ['exp', 1567.98 * pitch, st + 0.3]],
    [['set', 0.0005, st], ['lin', 0.13 * vol, st + 0.02], ['exp', 0.0006, st + 0.72]],
    st, st + 0.76,
  );
}

// Pale Crag read: a soft glassy chime as the quartz seam catches the
// light — a bright body and a soft fifth anchor through a slow breath, a
// deliberate "the stone answers" cue, distinct from the well's dry thud,
// the shelter's warm lamp, the lens's settle chime and the hollow's ratchet.
function cragCue(c) {
  const { now, vol, pitch } = c;
  tone(c, 'sine',
    [['set', 784 * pitch, now], ['exp', 880 * pitch, now + 0.30]],
    [['set', 0.0006, now], ['lin', 0.20 * vol, now + 0.025], ['exp', 0.0006, now + 0.85]],
    now, now + 0.88,
  );

  // A soft fifth anchor beneath — the stone settling, not a singer.
  tone(c, 'triangle',
    [['set', 587.33 * pitch, now + 0.10]],
    [['set', 0.0006, now + 0.10], ['lin', 0.13 * vol, now + 0.17], ['exp', 0.0006, now + 1.05]],
    now + 0.10, now + 1.1,
  );

  // A faint dusk breath up through the seam — a soft, slow swell.
  tone(c, 'sine',
    [['set', 1174.66 * pitch, now + 0.16], ['exp', 1318.51 * pitch, now + 0.42]],
    [['set', 0.0005, now + 0.16], ['lin', 0.05 * vol, now + 0.22], ['exp', 0.0005, now + 0.55]],
    now + 0.16, now + 0.58,
  );
}

// Gale Horn ring: a low warm brass breath rising through a bandpass, a
// soft mid-glass bell at the lip and a low rolling rumble — a deliberate
// "the horn sounds" cue, distinct from the beacon's clunk/sweep/ping,
// the spire's chorus, the lens's settle chime, the well's dry thud and
// the hollow's cold ratchet.
function hornCue(c) {
  const { now, vol, pitch, noise } = c;
  tone(c, 'triangle',
    [['set', 130.81 * pitch, now], ['exp', 196.0 * pitch, now + 0.34]],
    [['set', 0.001, now], ['lin', 0.20 * vol, now + 0.05], ['exp', 0.0007, now + 1.05]],
    now, now + 1.08,
  );

  noiseBurst(c, noise.pink,
    {
      type: 'bandpass',
      q: 1.9,
      frequency: [['set', 300 * pitch, now], ['exp', 840 * pitch, now + 0.38]],
    },
    [['set', 0.0006, now], ['lin', 0.10 * vol, now + 0.09], ['exp', 0.0006, now + 0.62]],
    now, { offset: Math.random() * 2, duration: 0.66 });

  tone(c, 'sine',
    [['set', 659.25 * pitch, now + 0.12]],
    [['set', 0.0005, now + 0.12], ['lin', 0.14 * vol, now + 0.16], ['exp', 0.0006, now + 1.24]],
    now + 0.12, now + 1.26);

  tone(c, 'sine',
    [['set', 65.41 * pitch, now]],
    [['set', 0.001, now], ['lin', 0.10 * vol, now + 0.06], ['exp', 0.0005, now + 0.78]],
    now, now + 0.82);
}

// Windharp play: a glassy cascade of six rising reed tones — the
// six-note scale of the harp — with a low woody strike anchoring the
// bottom and a faint slow swell beneath, distinct from the cairn's
// three-note cascade, the dial's wood tick and the horn's brass breath.
function harpCue(c) {
  const { now, vol, pitch } = c;
  playArpeggio(c, [329.63, 392.0, 493.88, 659.25, 783.99, 987.77], {
    step: 0.07, gain: 0.20, sqrt: true, attack: 0.03, decay: 1.25, decayStep: 0.12,
    stop: 1.5, detune: 3.5, scheduleDetune: true,
  });
  tone(c, 'triangle', [['set', 196.0 * pitch, now], ['exp', 98.0 * pitch, now + 0.16]],
    expEnv(now, 0.22 * vol, 0.015, 0.42), now, now + 0.45);
  tone(c, 'sine', [['set', 329.63 * pitch, now + 0.30]],
    expEnv(now + 0.30, 0.08 * vol, 0.08, 0.75, 0.0005), now + 0.30, now + 1.10);
}

// Survey Kite hoist: a papery lift-off whoosh as the canopy rises, a
// bright three-note whistle cascade travelling up the streamer tail,
// and a faint slow breath beneath — a distinct "the kite rises" cue,
// separate from the horn's brass breath, the harp's six-note cascade
// and the sunstalk's papery mint chime.
function kiteCue(c) {
  const { now, vol, pitch } = c;
  playNoiseSweep(c, {
    q: 1.15, freq: [[420, 0], [2400, 0.34], [640, 0.80]], gain: 0.16,
    attack: 0.16, decay: 0.85, envStart: 0.0005, stop: 0.90,
  });
  playArpeggio(c, [1318.5, 1760.0, 2637.0], {
    at: 0.10, step: 0.09, gain: 0.20, sqrt: true, sweep: [1.5, 0.22],
    attack: 0.05, decay: 0.55, decayStep: 0.10, stop: 0.75,
  });
  tone(c, 'sine', [['set', 659.25 * pitch, now + 0.34]],
    expEnv(now + 0.34, 0.07 * vol, 0.10, 0.61, 0.0005), now + 0.34, now + 1.0);
}

// Starwell look: a faint airy sweep as the pool shivers, a three-note
// shimmer cascade rising past the rim, and a slow quiet swell beneath —
// a deliberate "the well answers" cue, distinct from the kite's papery
// whistle, the well's dry rope-creak and the lagoon's glug.
function starwellCue(c) {
  const { now, vol, pitch } = c;
  playNoiseSweep(c, {
    q: 1.35, freq: [[900, 0], [2100, 0.30], [820, 0.72]], gain: 0.11,
    attack: 0.14, decay: 0.78, envStart: 0.0005, duration: 0.85,
  });
  playArpeggio(c, [1318.5, 1568.0, 1975.5], {
    at: 0.10, step: 0.10, gain: 0.17, sqrt: true, sweep: [1.5, 0.24],
    attack: 0.05, decay: 0.62, decayStep: 0.10, stop: 0.82,
  });
  tone(c, 'sine', [['set', 659.25 * pitch, now + 0.34]],
    expEnv(now + 0.34, 0.055 * vol, 0.10, 0.64, 0.0005), now + 0.34, now + 1.0);
}

// Hourglass read: a warm woody chime as the sand jumps, a fine glassy
// cascade rising through the glass and a low slow breath beneath — a
// deliberate "the instrument answers" cue, distinct from the kite's
// papery whistle, the starwell's starlight shimmer and the well's dry
// rope-creak.
function hourglassCue(c) {
  const { now, vol, pitch } = c;
  tone(c, 'triangle', [['set', 392 * pitch, now], ['exp', 196 * pitch, now + 0.20]],
    expEnv(now, 0.22 * vol, 0.04, 0.55, 0.001, 0.0006), now, now + 0.60);
  playArpeggio(c, [1318.5, 1568.0, 1975.5], {
    at: 0.10, step: 0.09, gain: 0.13, sqrt: true, sweep: [1.4, 0.20],
    attack: 0.05, decay: 0.48, decayStep: 0.06, stop: 0.60,
  });
  tone(c, 'sine', [['set', 261.63 * pitch, now + 0.30]],
    expEnv(now + 0.30, 0.055 * vol, 0.12, 0.64, 0.0005), now + 0.30, now + 0.98);
}

// Sage Tree stir: a soft woody thunk through the bark, a papery leaf
// sweep as the crown shivers, a warm three-note wood cascade rising off
// the crown and a faint slow breath beneath — the sound of a living tree,
// distinct from the sunstalk's mint chime, the kite's papery whoosh and
// the starwell's starlight shimmer.
function sagetreeCue(c) {
  const { now, vol, pitch } = c;
  tone(c, 'triangle', [['set', 140 * pitch, now], ['exp', 62 * pitch, now + 0.22]],
    expEnv(now, 0.24 * vol, 0.02, 0.38, 0.001, 0.0007), now, now + 0.42);
  playNoiseSweep(c, {
    q: 1.6, freq: [[1350, 0], [420, 0.42]], gain: 0.16,
    attack: 0.05, decay: 0.46, duration: 0.48,
  });
  playArpeggio(c, [392.0, 493.88, 587.33], {
    at: 0.06, step: 0.09, gain: 0.19, gainStep: -0.03, envStart: 0.0005,
    attack: 0.06, decay: 0.86, decayStep: 0.08, stop: 1.02, detune: 5,
  });
  tone(c, 'sine', [['set', 196.0 * pitch, now + 0.10]],
    expEnv(now + 0.10, 0.075 * vol, 0.16, 1.02, 0.0005), now + 0.10, now + 1.16);
}

// Glowcap wake: a low rounded pluck through the stem as the ring wakes,
// a wide ivory breath stirring the night-light and a warm three-note
// cascade rising off the caps — a deliberate "the ring wakes" cue,
// distinct from the sunstalk's mint chime, the kite's papery whoosh and
// the hourglass's sand cascade.
function glowcapCue(c) {
  const { now, vol, pitch } = c;
  tone(c, 'triangle', [['set', 196.0 * pitch, now], ['exp', 82.41 * pitch, now + 0.22]],
    expEnv(now, 0.26 * vol, 0.025, 0.36, 0.001, 0.0007), now, now + 0.38);
  playNoiseSweep(c, {
    at: 0.06, q: 1.35, freq: [[760, 0], [1720, 0.28], [700, 0.74]], gain: 0.12,
    attack: 0.14, decay: 0.80, envStart: 0.0005, duration: 0.92,
  });
  playArpeggio(c, [523.25, 659.25, 783.99], {
    at: 0.10, step: 0.10, gain: 0.17, sqrt: true, envStart: 0.0005,
    attack: 0.06, decay: 0.78, decayStep: 0.08, stop: 0.95, detune: 4,
  });
  tone(c, 'sine', [['set', 261.63 * pitch, now + 0.30]],
    expEnv(now + 0.30, 0.060 * vol, 0.16, 0.75, 0.0005), now + 0.30, now + 1.10);
}

// Moth Roost: a fluttering cluster of fine papery wingbeats over the head
// disc, a low rounded anchor at the post and a soft three-note airy chime
// rising off the moths — the sound of a living roost, distinct from the
// glowcap's ivory breath, the hearth's crackle and the kite's lift-off.
function roostCue(c) {
  const { now, vol, pitch } = c;
  tone(c, 'triangle', [['set', 164.81 * pitch, now], ['exp', 82.41 * pitch, now + 0.20]],
    expEnv(now, 0.24 * vol, 0.022, 0.34, 0.001, 0.0007), now, now + 0.36);
  [0.04, 0.13, 0.24, 0.38].forEach((dt, i) => {
    playNoiseSweep(c, {
      at: dt, q: 5.5, freq: [[2350, 0], [1450, 0.05]], gain: 0.20 - i * 0.030,
      attack: 0.010, decay: 0.065, duration: 0.08,
    });
  });
  playArpeggio(c, [784.00, 987.77, 1174.66], {
    at: 0.16, step: 0.12, gain: 0.135, sqrt: true, envStart: 0.0005,
    attack: 0.06, decay: 0.82, decayStep: 0.10, stop: 0.95, detune: 5,
  });
  tone(c, 'sine', [['set', 392.00 * pitch, now + 0.34]],
    expEnv(now + 0.34, 0.062 * vol, 0.16, 0.76, 0.0005), now + 0.34, now + 1.16);
}

// Compass: a soft brass tick as the needle catches, a low brass anchor beneath
// it, and a slow two-note brass cascade rising onto the bearing — a deliberate
// "the needle reads home" cue, distinct from the dial's pale-gold chime and the
// cairn's amber cascade.
function compassCue(c) {
  const { now, vol, pitch } = c;
  tone(c, 'triangle', [['set', 320 * pitch, now], ['exp', 185 * pitch, now + 0.085]],
    expEnv(now, 0.30 * vol, 0.009, 0.10, 0.001, 0.0006), now, now + 0.12);
  tone(c, 'triangle', [['set', 146.83 * pitch, now], ['exp', 73.41 * pitch, now + 0.24]],
    expEnv(now, 0.19 * vol, 0.026, 0.40, 0.001, 0.0007), now, now + 0.42);
  playArpeggio(c, [293.66, 440.0], {
    at: 0.15, step: 0.16, gain: 0.15, sqrt: true, envStart: 0.0005,
    attack: 0.06, decay: 0.88, stop: 0.95, detune: 6,
  });
  tone(c, 'sine', [['set', 220.00 * pitch, now + 0.36]],
    expEnv(now + 0.36, 0.055 * vol, 0.16, 0.78, 0.0005), now + 0.36, now + 1.18);
}

// Orrery: a soft clockwork tick as the sun catches, a low warm anchor beneath
// it and a slow three-note amber cascade rising through the arms — a deliberate
// "the planets pass" cue, distinct from the compass's two-note brass cascade,
// the hourglass's sand cascade and the starwell's three-note shimmer.
function orreryCue(c) {
  const { now, vol, pitch } = c;
  tone(c, 'triangle', [['set', 340 * pitch, now], ['exp', 195 * pitch, now + 0.085]],
    expEnv(now, 0.28 * vol, 0.009, 0.10, 0.001, 0.0006), now, now + 0.12);
  tone(c, 'triangle', [['set', 246.94 * pitch, now], ['exp', 123.47 * pitch, now + 0.24]],
    expEnv(now, 0.19 * vol, 0.026, 0.42, 0.001, 0.0007), now, now + 0.44);
  playArpeggio(c, [493.88, 587.33, 739.99], {
    at: 0.15, step: 0.17, gain: 0.13, sqrt: true, envStart: 0.0005,
    attack: 0.06, decay: 0.88, stop: 0.95, detune: 6,
  });
  tone(c, 'sine', [['set', 293.66 * pitch, now + 0.40]],
    expEnv(now + 0.40, 0.055 * vol, 0.18, 0.80, 0.0005), now + 0.40, now + 1.24);
}

// Lantern Post: a warm lamp-catch — a soft brass knock as the lamp catches,
// a low warm anchor beneath it and a slow three-note ember cascade rising
// off the cage — a deliberate "the lamp holds the night" cue, distinct from
// the shelter's soft lamp breath, the hearth's low thud and the orrery's
// clockwork tick.
function lanternpostCue(c) {
  const { now, vol, pitch } = c;
  tone(c, 'triangle', [['set', 262.5 * pitch, now], ['exp', 130.0 * pitch, now + 0.085]],
    expEnv(now, 0.26 * vol, 0.009, 0.11), now, now + 0.13);
  tone(c, 'triangle', [['set', 174.61 * pitch, now], ['exp', 87.31 * pitch, now + 0.24]],
    expEnv(now, 0.20 * vol, 0.026, 0.40), now, now + 0.42);
  playArpeggio(c, [220.0, 261.63, 329.63], {
    at: 0.14, step: 0.16, gain: 0.12, sqrt: true,
    attack: 0.06, decay: 0.78, stop: 0.84, detune: 5, scheduleDetune: true,
  });
  tone(c, 'sine', [['set', 261.63 * pitch, now + 0.40]],
    expEnv(now + 0.40, 0.055 * vol, 0.18, 0.80), now + 0.40, now + 1.24);
}

// Chime Tree read: a soft woody knock at the foot as the tree catches, a
// four-note quartz cascade rising off the crown, a faint breeze sweeping
// through the chimes and a slow low anchor beneath — a deliberate "the tree
// chimes" cue, distinct from the harp's bow-and-bend six-note cascade, the
// orrery's clockwork tick and the lantern post's brass knock.
function chimetreeCue(c) {
  const { now, vol, pitch } = c;
  tone(c, 'triangle', [['set', 220.0 * pitch, now], ['exp', 110.0 * pitch, now + 0.085]],
    expEnv(now, 0.26 * vol, 0.010, 0.12, 0.001, 0.0006), now, now + 0.14);
  playArpeggio(c, [587.33, 880.0, 1174.66, 1568.0], {
    at: 0.12, step: 0.13, gain: 0.13, sqrt: true,
    attack: 0.035, decay: 0.72, decayStep: 0.18, stop: 1.0, detune: 6, scheduleDetune: true,
  });
  playNoiseSweep(c, {
    q: 1.7, freq: [[1250, 0], [430, 0.62]], gain: 0.13,
    attack: 0.07, decay: 0.78, envStart: 0.0008, envEnd: 0.0006, duration: 0.82,
  });
  tone(c, 'triangle', [['set', 146.83 * pitch, now + 0.18]],
    expEnv(now + 0.18, 0.10 * vol, 0.14, 0.80), now + 0.18, now + 1.05);
}

// Fossil Ribcage read: a low hollow knock as the bones settle into the ground,
// a four-note bone cascade rising off the ridge and a slow low anchor beneath
// — a cavernous breath, distinct from the chime tree's bright quartz and the
// reeds' airy sweep.
function ribcageCue(c) {
  const { now, vol, pitch } = c;
  tone(c, 'triangle', [['set', 164.81 * pitch, now], ['exp', 82.41 * pitch, now + 0.09]],
    expEnv(now, 0.24 * vol, 0.012, 0.13, 0.001, 0.0006), now, now + 0.15);
  playArpeggio(c, [130.81, 164.81, 220.0, 293.66], {
    at: 0.11, step: 0.12, gain: 0.12, sqrt: true,
    attack: 0.04, decay: 0.66, decayStep: 0.16, stop: 0.95, detune: 5, scheduleDetune: true,
  });
  playNoiseSweep(c, {
    q: 1.9, freq: [[700, 0], [260, 0.55]], gain: 0.11,
    attack: 0.08, decay: 0.70, envStart: 0.0008, envEnd: 0.0006, duration: 0.74,
  });
  tone(c, 'triangle', [['set', 73.42 * pitch, now + 0.16]],
    expEnv(now + 0.16, 0.10 * vol, 0.16, 0.76), now + 0.16, now + 0.98);
}

// Dust Bell tap: a low woody thud as the stone rings, a wide dry dust
// whoosh rolling out off the basin and a faint dry low resonance — a
// deliberate "the basin exhales" cue, distinct from the horn's brass
// breath, the harp's six-note cascade and the well's rope-creak.
function dustbellCue(c) {
  const { now, vol, pitch, noise } = c;
  tone(c, 'triangle',
    [['set', 128 * pitch, now], ['exp', 58 * pitch, now + 0.20]],
    [['set', 0.001, now], ['lin', 0.30 * vol, now + 0.014], ['exp', 0.0007, now + 0.30]],
    now, now + 0.32,
  );

  // A wide descending dust whoosh — the fine dust rolling outward off the
  // basin, the one cue in the world that exhales.
  noiseBurst(c, noise.pink,
    {
      type: 'bandpass',
      q: 1.1,
      frequency: [['set', 880 * pitch, now], ['exp', 240 * pitch, now + 0.75]],
    },
    [['set', 0.001, now], ['lin', 0.26 * vol, now + 0.12], ['exp', 0.0007, now + 1.05]],
    now, { offset: Math.random(), duration: 1.1 });

  // A faint dry low resonance — the basin itself ringing once, dull and
  // dusty, beneath the whoosh.
  tone(c, 'sine',
    [['set', 98.0 * pitch, now]],
    [['set', 0.0006, now], ['lin', 0.16 * vol, now + 0.05], ['exp', 0.0006, now + 0.95]],
    now, now + 1.0,
  );
}

// Hearth stoke: a low warm thud as the log takes the strike, a
// stuttering crackle rolling off the fire and a faint warm swell
// beneath — the sound of a campfire held, distinct from the dustbell's
// wide dust whoosh, the shelter's lamp breath and the lagoon's glug.
function hearthCue(c) {
  const { now, vol, pitch, noise } = c;
  tone(c, 'triangle',
    [['set', 96 * pitch, now], ['exp', 44 * pitch, now + 0.24]],
    [['set', 0.001, now], ['lin', 0.28 * vol, now + 0.018], ['exp', 0.0007, now + 0.34]],
    now, now + 0.36,
  );

  // A stuttering crackle — four short noise ticks at irregular intervals,
  // each one softer than the last, the fire answering in pieces.
  const tickTimes = [0.02, 0.11, 0.23, 0.37];
  tickTimes.forEach((dt, i) => {
    noiseBurst(c, noise.pink,
      {
        type: 'bandpass',
        q: 3.2,
        frequency: [['set', 1150 * pitch, now + dt], ['exp', 520 * pitch, now + dt + 0.09]],
      },
      [['set', 0.0006, now + dt], ['lin', (0.22 - i * 0.04) * vol, now + dt + 0.012], ['exp', 0.0006, now + dt + 0.11]],
      now + dt, { offset: Math.random(), duration: 0.12 });
  });

  // A faint warm swell beneath the last tick — the fire breathing in.
  tone(c, 'sine',
    [['set', 261.63 * pitch, now + 0.12]],
    [['set', 0.0005, now + 0.12], ['lin', 0.085 * vol, now + 0.22], ['exp', 0.0005, now + 1.05]],
    now + 0.12, now + 1.10,
  );
}

// Sunstalk pinch: a soft papery sweep as the petals wake, a soft
// clustered chime as the bloom opens — three mint tones riding close
// together rather than rising, a held warm breath beneath — the sound
// of a living flower, distinct from the cairn's amber cascade, the
// hearth's crackle and the crag's glass.
function sunstalkCue(c) {
  const { now, vol, pitch } = c;
  playNoiseSweep(c, {
    q: 1.9, freq: [[1500, 0], [560, 0.26]], gain: 0.20,
    attack: 0.03, decay: 0.30, duration: 0.32,
  });
  playArpeggio(c, [659.25, 783.99, 987.77], {
    at: 0.03, step: 0.05, gain: 0.17, gainStep: -0.03, envStart: 0.0005,
    attack: 0.05, decayAt: 0.92, stopAt: 0.98, detune: 4,
  });
  tone(c, 'sine', [['set', 261.63 * pitch, now + 0.08]],
    expEnv(now + 0.08, 0.075 * vol, 0.12, 0.97, 0.0005), now + 0.08, now + 1.10);
}

// Amber Cairn read: a small amber cascade as the seam catches the light —
// three rising struck glass tones like a reed comb, with a faint slow swell
// beneath — a deliberate "the cairn answers" cue, distinct from the crag's
// single chime, the well's dry thud and the shelter's warm lamp.
function cairnCue(c) {
  const { now, vol, pitch } = c;
  playArpeggio(c, [523.25, 659.25, 783.99], {
    step: 0.09, gain: 0.22, sqrt: true,
    attack: 0.02, decay: 0.85, decayStep: 0.10, stop: 1.05, detune: 4, scheduleDetune: true,
  });
  tone(c, 'sine', [['set', 392.0 * pitch, now + 0.18]],
    expEnv(now + 0.18, 0.09 * vol, 0.06, 0.54, 0.0005), now + 0.18, now + 0.75);
}

// Sundial log: a wood tick (the gnomon settling onto the bearing) with a
// small glass chime and a faint swell beneath — the sound of the dial
// reading the sun, distinct from the well's dry thud, the vane's whistle
// and the cairn's amber cascade.
function dialCue(c) {
  const { now, vol, pitch } = c;
  tone(c, 'triangle', [['set', 392.0 * pitch, now], ['exp', 196.0 * pitch, now + 0.09]],
    expEnv(now, 0.22 * vol, 0.008, 0.12), now, now + 0.14);
  playArpeggio(c, [659.25, 987.77], {
    at: 0.10, step: 0.12, gain: 0.16,
    attack: 0.02, decay: 0.72, stop: 0.76, detune: (i) => i * 4, scheduleDetune: true,
  });
  tone(c, 'sine', [['set', 293.66 * pitch, now + 0.20]],
    expEnv(now + 0.20, 0.08 * vol, 0.06, 0.48, 0.0005), now + 0.20, now + 0.70);
}

// Sip the Stillwater Lagoon: a soft stone-rim settle as the cup dips, a
// low glassy glug, a slow rising lap shimmer and a faint high drip — a
// deliberate "the mirror answers" cue, distinct from the well's dry thud,
// the dial's knock and the cairn's amber cascade.
function lagoonCue(c) {
  const { now, vol, pitch } = c;
  // The rim settle: a low soft thud as the cup meets the still water.
  tone(c, 'triangle',
    [['set', 112 * pitch, now], ['exp', 62 * pitch, now + 0.14]],
    [['set', 0.001, now], ['lin', 0.20 * vol, now + 0.010], ['exp', 0.0007, now + 0.22]],
    now, now + 0.24,
  );

  // The glug: a soft low sine sliding half a step, like the cup tipping.
  tone(c, 'sine',
    [['set', 352 * pitch, now + 0.12], ['exp', 268 * pitch, now + 0.34]],
    [['set', 0.0006, now + 0.12], ['lin', 0.22 * vol, now + 0.17], ['exp', 0.0006, now + 0.44]],
    now + 0.12, now + 0.46,
  );

  // The rising lap: a slow glass-ish harmonic climbing over the cup — the
  // water answering.
  tone(c, 'sine',
    [['set', 660 * pitch, now + 0.22], ['exp', 990 * pitch, now + 0.78]],
    [['set', 0.0005, now + 0.22], ['lin', 0.11 * vol, now + 0.42], ['exp', 0.0005, now + 0.98]],
    now + 0.22, now + 1.02,
  );

  // A faint high drip: one bright droplet echoing off the trough.
  tone(c, 'sine',
    [['set', 1560 * pitch, now + 0.46], ['exp', 1182 * pitch, now + 0.58]],
    [['set', 0.0005, now + 0.46], ['lin', 0.05 * vol, now + 0.48], ['exp', 0.0005, now + 0.68]],
    now + 0.46, now + 0.70,
  );
}

function orbBounceCue(c) {
  const { now, vol, pitch } = c;
  tone(c, 'sine',
    [['set', 240 * pitch, now], ['exp', 110 * pitch, now + 0.14]],
    [['set', 0.001, now], ['lin', 0.28 * vol, now + 0.006], ['exp', 0.0008, now + 0.15]],
    now, now + 0.16,
  );
}

function goalScoreCue(c) {
  const isChapter = c.name === 'chapterComplete';
  playArpeggio(c, isChapter ? [349.23, 440, 523.25, 659.25, 783.99] : [523.25, 659.25, 783.99, 1046.5], {
    step: isChapter ? 0.095 : 0.055, type: ALT_TRI_SINE, gain: 0.2,
    attack: 0.02, decay: 0.65, envStart: 0.0008, envEnd: 0.0006, stop: 0.68,
  });
}

// Survey milestone fanfare: a low warm anchor, a gently rising arpeggio,
// and a shimmering top octave — a deliberate "reward earned" motif, kept
// distinct from the faster chapter-complete run and the quick goalScore
// arpeggio.
function milestoneCue(c) {
  playFanfare(c, {
    anchor: { type: 'sine', hz: 196, gain: 0.13, attack: 0.05, decay: 1.45, stop: 1.5 },
    arp: { notes: [[392, 0.05], [523.25, 0.13], [659.25, 0.21]], type: 'triangle', gain: 0.22, attack: 0.025, decay: 0.55, stop: 0.58 },
    shimmers: [{ at: 0.30, hz: 783.99, gain: 0.11, attack: 0.18, decay: 1.1, stop: 1.15 }],
  });
}

// Personal-best fanfare: a sparkling four-note ascent built on a tight low
// anchor, distinct from the slower milestone fanfare (a lower anchor, a
// gentler arpeggio) and the quick goalScore run (a bright four-note arpeggio
// with no anchor).
function newRecordCue(c) {
  playFanfare(c, {
    anchor: { type: 'triangle', hz: 164.81, gain: 0.12, attack: 0.04, decay: 1.15, stop: 1.2 },
    arp: { notes: [[392, 0.05], [523.25, 0.16], [659.25, 0.27], [987.77, 0.38]], type: ALT_TRI_SINE, gain: 0.20, attack: 0.02, decay: 0.75, stop: 0.8 },
    shimmers: [{ at: 0.42, hz: 1174.66, gain: 0.08, attack: 0.14, decay: 0.95, stop: 1.0 }],
  });
}

// Grav-Orb personal-best fanfare: a quick crystal-chime run over a soft
// sine anchor — the orb's own record moment, distinct from the circuit's
// newRecord (a tighter triangle ascent) and the plain goalScore run.
function orbBestCue(c) {
  playFanfare(c, {
    anchor: { type: 'sine', hz: 130.81, gain: 0.12, attack: 0.05, decay: 1.3, stop: 1.35 },
    arp: { notes: [[523.25, 0.05], [659.25, 0.13], [783.99, 0.21], [1046.5, 0.29], [1318.51, 0.37]], type: (i) => (i % 2 === 0 ? 'sine' : 'triangle'), gain: 0.18, attack: 0.02, decay: 0.95, stop: 1.0 },
    shimmers: [{ at: 0.44, hz: 2093.0, toHz: 1567.98, glide: 0.5, gain: 0.075, attack: 0.12, decay: 0.85, stop: 0.9 }],
  });
}

// Circuit medal stamp: a low warm anchor under a triple-ting ascent (three
// quick, bell-like notes instead of a rising arpeggio) with a wide sparkle —
// a ceremony motif distinct from the four-note newRecord ascent (tighter
// anchor, no triple-ting), the five-note solar golden flourish (warm brassy
// anchor, longer decay) and the milestone anchor + gentle arpeggio.
function medalCue(c) {
  playFanfare(c, {
    anchor: { type: 'sine', hz: 146.83, gain: 0.11, attack: 0.05, decay: 1.25, stop: 1.3 },
    arp: { notes: [[1046.5, 0.05], [1318.51, 0.13], [1567.98, 0.21]], type: (i) => (i === 2 ? 'sine' : 'triangle'), gain: 0.21, attack: 0.012, decay: 0.55, stop: 0.6 },
    shimmers: [{ at: 0.32, hz: 2093, gain: 0.09, attack: 0.05, decay: 0.85, stop: 0.9 }],
  });
}

// Grav-Orb streak cascade: a rising pentatonic run that snaps in like a
// chain of goals clicked into place — quick 5-note ascent on a low warm
// anchor, with a sparkling top octave held above it. Pitch escalates with
// the streak length so a long chain lands brighter than a short one.
// Distinct from the bright goalScore run (no anchor, 4 notes), the
// milestone anchor + gentle arpeggio and the newRecord sparkling ascent.
function streakCue(c) {
  playFanfare(c, {
    anchor: { type: 'sine', hz: 130.81, gain: 0.11, attack: 0.04, decay: 1.05, stop: 1.1 },
    arp: { notes: [[523.25, 0.05], [587.33, 0.10], [698.46, 0.15], [783.99, 0.20], [1046.5, 0.25]], type: ALT_TRI_SINE, gain: 0.19, attack: 0.02, decay: 0.5, stop: 0.54 },
    shimmers: [{ at: 0.32, hz: 1567.98, gain: 0.085, attack: 0.12, decay: 0.88, stop: 0.92 }],
  });
}

// Grav-Orb dynasty escalation (6+ streak): a grander seven-note cascade than
// the 3-5-streak build — a deeper warm anchor, a wider pentatonic ascent,
// and two shimmers (octave apart) held above it. Pitch escalates with the
// streak length so a longer chain lands brighter. Distinct from the streak
// cascade (5 notes, one shimmer) and the overdrive chord-lock (5 crystal
// frets in scramble order) — this is the capstone flourish for a long chain.
function dynastyCue(c) {
  playFanfare(c, {
    anchor: { type: 'sine', hz: 110, gain: 0.13, attack: 0.05, decay: 1.4, stop: 1.45 },
    arp: { notes: [[523.25, 0.05], [587.33, 0.10], [659.25, 0.15], [783.99, 0.20], [880.0, 0.25], [1046.5, 0.30], [1174.66, 0.35]], type: ALT_TRI_SINE, gain: 0.20, attack: 0.02, decay: 0.55, stop: 0.60 },
    shimmers: [
      { at: 0.38, hz: 1567.98, gain: 0.10, attack: 0.14, decay: 1.05, stop: 1.10 },
      { at: 0.44, hz: 3135.96, gain: 0.055, attack: 0.12, decay: 0.85, stop: 0.90, envStart: 0.0005 },
    ],
  });
}

// Golden Grav-Orb fanfare: a warm, brassy anchor under a bright five-note
// octave-climbing ascent (C5 E5 G5 C6 E6 — a genuine rise through the
// major heptatonic, not the pentatonic streak cascade) with one wide
// shimmer above and a small sparkle at the top. Distinct from dynasty
// (deeper anchor, 7-note pentatonic) and newRecord (tighter anchor, 4
// notes) — the golden goal is a triumphant triple-point reward, not a
// longer streak.
function solarCue(c) {
  playFanfare(c, {
    anchor: { type: 'triangle', hz: 176, gain: 0.13, attack: 0.05, decay: 1.3, stop: 1.35 },
    arp: { notes: [[523.25, 0.05], [659.25, 0.11], [783.99, 0.17], [1046.5, 0.23], [1318.51, 0.30]], type: ALT_TRI_SINE, gain: 0.21, attack: 0.02, decay: 0.62, stop: 0.67 },
    shimmers: [
      { at: 0.38, hz: 2093.0, gain: 0.10, attack: 0.16, decay: 1.05, stop: 1.10 },
      { at: 0.46, hz: 2637.0, gain: 0.06, attack: 0.10, decay: 0.72, stop: 0.77, envStart: 0.0005 },
    ],
  });
}

// Overdrive chord-lock fanfare: a low power anchor, a five-note ascent
// (the 5 crystal channels in the Overdrive scramble order) and a
// shimmering top octave. Distinct from milestone (slower anchor + gentle
// arpeggio) and newRecord (sparkling ascent, tighter anchor) — this one
// lands harder and longer, like the synth's final Overdrive round
// seizing the array.
function overdriveCue(c) {
  playFanfare(c, {
    anchor: { type: 'triangle', hz: 98, gain: 0.16, attack: 0.05, decay: 1.6, stop: 1.65 },
    arp: { notes: [3, 1, 4, 2, 0].map((ch) => SYNTH_OVERDRIVE_HZ[ch]), at: 0.04, step: 0.085, type: ALT_TRI_SINE, gain: 0.2, attack: 0.025, decay: 0.46, stop: 0.5 },
    shimmers: [{ at: 0.46, hz: 1567.98, gain: 0.09, attack: 0.12, decay: 1.1, stop: 1.15 }],
  });
}

// Crystal lattice answer to the radar pulse: the marked cluster's species
// frequency as a struck-lattice shimmer — fundamental, a high harmonic, and
// a slightly detuned overtone, with a gentle wobble on the fundamental so
// it reads as a living vibrator rather than a pure tone. Panned to the
// cluster, never to a centre speaker, so the pulse genuinely locates it.
function crystalPingCue(c) {
  const { ctx, now, vol, pitch, freq, delay } = c;
  const t0 = now + (Number.isFinite(delay) ? Math.max(0, delay) : 0);
  const species = clamp(Number.isFinite(freq) && freq > 0 ? freq : 412, 40, 2000) * pitch;
  const { nodes } = c;
  const voices = [
    { mult: 1.0, type: 'sine', gain: 0.20, decay: 0.9 },
    { mult: 2.76, type: 'sine', gain: 0.05, decay: 0.42 },
    { mult: 1.006, type: 'triangle', gain: 0.05, decay: 1.15 },
  ];
  let fundamental;
  for (const v of voices) {
    const osc = tone(c, v.type,
      [['set', species * v.mult, t0]],
      [['set', 0.0005, t0], ['lin', v.gain * vol, t0 + 0.03], ['exp', 0.0006, t0 + v.decay]],
      t0, t0 + v.decay + 0.05);
    fundamental ??= osc;
  }
  // Gentle wobble on the fundamental so the ping never sounds like a tone.
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 4.6;
  const lfoGain = ctx.createGain();
  lfoGain.gain.value = species * 0.006;
  lfo.connect(lfoGain);
  lfoGain.connect(fundamental.frequency);
  lfo.start(t0);
  stopSource(c, lfo, t0 + 1.2);
  nodes.push(lfo, lfoGain);
}

// Echo Shard recovery: a single bright glass-bell strike on the shard's own
// species frequency — a struck octave over the fundamental and a short
// upward shimmer — so a stack of shards reads as a cascade of distinct
// pitches rather than one arpeggio. Distinct from crystalPing (a low hum
// with wobble), crystal-chime record cues and the chime/alert pair.
function shardCue(c) {
  const { now, vol, pitch, freq } = c;
  const species = clamp(Number.isFinite(freq) && freq > 0 ? freq : 659.25, 40, 2000) * pitch;
  tone(c, 'sine',
    [['set', species, now]],
    [['set', 0.0006, now], ['lin', 0.24 * vol, now + 0.025], ['exp', 0.0006, now + 1.15]],
    now, now + 1.2,
  );

  const bellAt = now + 0.02;
  tone(c, 'sine',
    [['set', species * 2.0, bellAt]],
    [['set', 0.0006, bellAt], ['lin', 0.15 * vol, bellAt + 0.012], ['exp', 0.0006, bellAt + 0.72]],
    bellAt, bellAt + 0.76);

  const shimmerAt = now + 0.12;
  tone(c, 'sine',
    [['set', species * 3.01, shimmerAt]],
    [['set', 0.0005, shimmerAt], ['lin', 0.075 * vol, shimmerAt + 0.1], ['exp', 0.0006, shimmerAt + 0.85]],
    shimmerAt, shimmerAt + 0.9);
}

// Signal Bell strike: a deep glass gong, not a bright ping — a slowly
// attacking fundamental with a long decay, a low 2.76x "gong" partial and
// a soft struck-rim noise transient, so the bell reads as a real bell and
// stays distinct from the echo shard's bright octave glass-bell and from
// the short chime/alert pair.
function bellCue(c) {
  const { now, vol, pitch, freq, noise } = c;
  const species = clamp(Number.isFinite(freq) && freq > 0 ? freq : 528.0, 40, 2000) * pitch;
  tone(c, 'sine',
    [['set', species, now]],
    [['set', 0.0005, now], ['lin', 0.20 * vol, now + 0.03], ['exp', 0.0005, now + 1.9]],
    now, now + 1.95,
  );
  const partialAt = now + 0.02;
  tone(c, 'sine',
    [['set', species * 2.76, partialAt]],
    [['set', 0.0005, partialAt], ['lin', 0.085 * vol, partialAt + 0.014], ['exp', 0.0005, partialAt + 0.62]],
    partialAt, partialAt + 0.68);

  const rimAt = now + 0.01;
  tone(c, 'triangle',
    [['set', species * 4.05, rimAt]],
    [['set', 0.0006, rimAt], ['lin', 0.06 * vol, rimAt + 0.008], ['exp', 0.0006, rimAt + 0.34]],
    rimAt, rimAt + 0.36);

  noiseBurst(c, noise.pink,
    { type: 'bandpass', q: 4.0, frequency: [['set', species * 3.2, now]] },
    [['set', 0.0006, now], ['lin', 0.11 * vol, now + 0.006], ['exp', 0.0006, now + 0.12]],
    now, { offset: Math.random() * 2, duration: 0.14 });
}

// Orbital relay ping: a low, distant survey-station chirp — one soft
// glass bell with a gentle downward drift and a faint high partial, so
// it reads as a far station answering in the dark, never a local bell.
// Distinct from the bell (a deep gong, no drift), the shard (a bright
// octave strike) and the comet (a falling shimmer).
function orbitPingCue(c) {
  const { ctx, now, vol, pitch, freq, connectOut } = c;
  // Warm, deeply low-passed distant deep-space telemetry resonance (subtle, never a loud bleep)
  const base = clamp(Number.isFinite(freq) && freq > 0 ? freq * 0.5 : 330, 80, 720) * pitch;
  const t0 = now;
  // The filter follows the envelope for this cue.
  const filt = ctx.createBiquadFilter();
  filt.type = 'lowpass';
  filt.frequency.setValueAtTime(760, t0);
  filt.Q.value = 1.2;
  connectOut(filt);
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(base, t0);
  osc.frequency.exponentialRampToValueAtTime(base * 0.98, t0 + 1.4);
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0004, t0);
  env.gain.linearRampToValueAtTime(0.042 * vol, t0 + 0.12);
  env.gain.exponentialRampToValueAtTime(0.0003, t0 + 1.8);
  osc.connect(env).connect(filt);
  osc.start(t0);
  stopSource(c, osc, t0 + 1.85);
  c.nodes.push(osc, env, filt);
}

// Shooting star: a soft, high-altitude atmospheric whisper-rush with a very gentle
// warm harmonic sheen (eliminates piercing high-pitched falling whistles in flight).
function cometCue(c) {
  const { now, vol, pitch, noise } = c;
  noiseBurst(c, noise.pink,
    {
      type: 'bandpass',
      q: 2.4,
      frequency: [['set', 1450 * pitch, now], ['exp', 420 * pitch, now + 0.85]],
    },
    [['set', 0.0005, now], ['lin', 0.14 * vol, now + 0.14], ['exp', 0.0005, now + 0.95]],
    now, { offset: Math.random() * 2, duration: 1.0 });

  tone(c, 'sine',
    [['set', 784 * pitch, now], ['exp', 587.33 * pitch, now + 0.72]],
    [['set', 0.0004, now], ['lin', 0.032 * vol, now + 0.12], ['exp', 0.0004, now + 0.85]],
    now, now + 0.88,
  );
}

// Starcatch: a falling star caught at the reticle — a bright glass arpeggio
// climbing from C6, then a glassy downward glide that dwindles like the
// comet settling into its etched constellation. Distinct from the quick
// goalScore run (a bare 4-note arpeggio) and from the comet wake (a falling
// glass shimmer) — this one rises, then breathes out.
function starCatchCue(c) {
  const { now, vol, pitch } = c;
  const ascent = [1046.5, 1318.5, 1567.98, 2093.0]; // C6 E6 G6 C7
  ascent.forEach((hz, i) => {
    const st = now + i * 0.07;
    tone(c, i % 2 === 0 ? 'sine' : 'triangle',
      [['set', hz * pitch, st]],
      [['set', 0.0006, st], ['lin', 0.19 * vol, st + 0.02], ['exp', 0.0006, st + 0.7]],
      st, st + 0.72);
  });
  const tailAt = now + 0.26;
  tone(c, 'sine',
    [['set', 2637.0 * pitch, tailAt], ['exp', 1046.5 * pitch, tailAt + 0.9]],
    [['set', 0.0005, tailAt], ['lin', 0.09 * vol, tailAt + 0.12], ['exp', 0.0006, tailAt + 1.0]],
    tailAt, tailAt + 1.05);
}

// Shimmering 5-crystal Serath harmonic chord swell
function finaleFanfareCue(c) {
  const { now, vol } = c;
  const chord = [174.61, 261.63, 349.23, 412, 528, 659.25, 784];
  chord.forEach((hz, i) => {
    const st = now + i * 0.12;
    tone(c, i < 2 ? 'triangle' : 'sine',
      [['set', hz, st]],
      [['set', 0.0005, st], ['lin', 0.14 * vol, st + 0.35], ['exp', 0.0006, st + 3.2]],
      st, st + 3.3);
  });
}

// The valley sings back: the five crystals come in one by one as the aurora
// climbs, each a slow swell of two voices just out of tune, over a low F.
function dawnChorusCue(c) {
  const { now, vol, delay } = c;
  const from = now + delay, end = from + 12.5;
  [174.61, 349.23, 412, 528, 659.25, 784].forEach((hz, i) => {
    const t = from + i * 0.8;
    for (const [k, gain] of [[0.9985, 0.04], [1.0015, 0.04], [2, 0.01]]) {
      tone(c, 'sine', [['set', hz * k, t]],
        [['set', 0.0005, t], ['lin', gain * vol, t + 1.8], ['lin', gain * vol * 0.8, end - 5], ['exp', 0.0006, end]],
        t, end + 0.05);
    }
  });
}

// Transit pad jump: a short rising airy whoosh with a two-note warm
// chime — a soft "beam" cue distinct from the door swoosh, liftoff and
// the docking chime. Quiet enough to sit under the world fade it accompanies.
function transitCue(c) {
  const { now, vol, pitch, noise } = c;
  noiseBurst(c, noise.pink,
    {
      type: 'bandpass',
      q: 1.7,
      frequency: [['set', 340, now], ['exp', 1900, now + 0.3], ['exp', 520, now + 0.6]],
    },
    [['set', 0.0008, now], ['lin', 0.24 * vol, now + 0.09], ['exp', 0.0006, now + 0.64]],
    now, { offset: Math.random() * 2, duration: 0.66 });

  [[523.25, 0.07], [783.99, 0.19]].forEach(([hz, d]) => {
    const st = now + d;
    tone(c, 'sine',
      [['set', hz * pitch, st]],
      [['set', 0.0005, st], ['lin', 0.12 * vol, st + 0.02], ['exp', 0.0006, st + 0.4]],
      st, st + 0.42);
  });
}

// Fast travel: a short falling "cut" — the same airy pink-noise family as
// the transit whoosh but sweeping DOWN into the far side (a portal
// pass-through), over a low warm anchor and one faint high shimmer. Distinct
// from the rising transit cue and quiet enough to sit under the fade it
// accompanies.
function fastTravelCue(c) {
  const { now, vol, pitch, noise } = c;
  noiseBurst(c, noise.pink,
    { type: 'bandpass', q: 1.9, frequency: [['set', 1650, now], ['exp', 380, now + 0.38]] },
    [['set', 0.0008, now], ['lin', 0.17 * vol, now + 0.05], ['exp', 0.0006, now + 0.44]],
    now, { offset: Math.random() * 2, duration: 0.46 });

  tone(c, 'sine',
    [['set', 293.66 * pitch, now]],
    [['set', 0.0006, now], ['lin', 0.11 * vol, now + 0.02], ['exp', 0.0006, now + 0.32]],
    now, now + 0.34);

  const shimmerAt = now + 0.14;
  tone(c, 'sine',
    [['set', 587.33 * pitch, shimmerAt]],
    [['set', 0.0006, shimmerAt], ['lin', 0.06 * vol, shimmerAt + 0.03], ['exp', 0.0006, shimmerAt + 0.32]],
    shimmerAt, shimmerAt + 0.34);
}

// Botanical mist sprayers: a soft, low, airy hiss that swells slowly —
// a hazy humidity cue, distinct from the crisp transit whoosh and the
// coffee pour. Two faint droplet plinks ride above it.
function mistCue(c) {
  const { now, vol, pitch, noise } = c;
  noiseBurst(c, noise.pink,
    { type: 'lowpass', q: 0.9, frequency: [['set', 420, now], ['exp', 1500, now + 0.32]] },
    [['set', 0.0008, now], ['lin', 0.16 * vol, now + 0.14], ['exp', 0.0006, now + 0.72]],
    now, { offset: Math.random() * 2, duration: 0.74 });

  [[1318.52, 0.10, 0.05], [1567.98, 0.30, 0.04]].forEach(([hz, d, g]) => {
    const st = now + d;
    tone(c, 'sine',
      [['set', hz * pitch, st]],
      [['set', 0.0004, st], ['lin', g * vol, st + 0.02], ['exp', 0.0005, st + 0.28]],
      st, st + 0.30);
  });
}

// Ration/meal printer: a short servo tick, a paper feed nudge, then a
// soft completion beep — the mechanical rhythm of a unit warming up,
// distinct from the coffee pour and the generic chime.
function printCue(c) {
  const { now, vol, pitch } = c;
  const ticks = [
    { f: 440, at: 0.0, gain: 0.10 },
    { f: 660, at: 0.13, gain: 0.12 },
    { f: 554, at: 0.27, gain: 0.09 },
  ];
  for (const tk of ticks) {
    const st = now + tk.at;
    tone(c, 'square',
      [['set', tk.f * pitch, st]],
      [['set', 0.0004, st], ['lin', tk.gain * vol, st + 0.012], ['exp', 0.0005, st + 0.10]],
      st, st + 0.12, { filter: { type: 'lowpass', frequency: 2400 * pitch } });
  }
}

// Holographic projector retune: a crisp rising zap over a soft shimmer
// with a slow wobble — a "light refraction" feel, distinct from the
// chime and the crystal ping.
function holoCue(c) {
  const { ctx, now, vol, pitch } = c;
  const { nodes } = c;
  tone(c, 'triangle',
    [['set', 320 * pitch, now], ['exp', 880 * pitch, now + 0.16]],
    [['set', 0.0006, now], ['lin', 0.14 * vol, now + 0.03], ['exp', 0.0006, now + 0.26]],
    now, now + 0.28,
  );

  const shimmerAt = now + 0.08;
  const shimmer = tone(c, 'sine',
    [['set', 1760 * pitch, shimmerAt]],
    [['set', 0.0004, shimmerAt], ['lin', 0.07 * vol, shimmerAt + 0.06], ['exp', 0.0005, shimmerAt + 0.55]],
    shimmerAt, shimmerAt + 0.58);

  const wobble = ctx.createOscillator();
  wobble.frequency.value = 7.5;
  const wobbleGain = ctx.createGain();
  wobbleGain.gain.value = 28 * pitch;
  wobble.connect(wobbleGain);
  wobbleGain.connect(shimmer.frequency);
  wobble.start(now);
  stopSource(c, wobble, now + 0.6);
  nodes.push(wobble, wobbleGain);
}

// Several gliding voices under one release: the scaffold of every animal call.
// Each voice is { type, path: [[seconds, hz], ...], peak, at, dur }.
function glideVoices(c, voices) {
  for (const v of voices) {
    const t0 = c.now + (v.at ?? 0), t1 = t0 + v.dur;
    const freqs = v.path.map(([s, hz], i) => [i ? 'exp' : 'set', hz * c.pitch, t0 + s]);
    tone(c, v.type ?? 'sine', freqs, [
      ['set', 0.0005, t0], ['lin', v.peak * c.vol, t0 + v.dur * (v.swell ?? 0.3)], ['exp', 0.0005, t1],
    ], t0, t1 + 0.03);
  }
}

// Strider: a long chest note that sags, rises and settles, with a reedy fifth.
function striderCallCue(c) {
  const path = [[0, 74], [0.7, 98], [1.7, 87], [2.8, 58]];
  const at = (k) => path.map(([s, hz]) => [s, hz * k]);
  glideVoices(c, [
    { path, peak: 0.42, dur: 2.9 }, { path: at(2.01), type: 'triangle', peak: 0.2, dur: 2.7 },
    { path: at(3.0), type: 'triangle', peak: 0.09, dur: 2.2, at: 0.12 }, { path: at(4.98), peak: 0.03, dur: 1.5, at: 0.3 },
  ]);
}

// Startled Strider chorus: an urgent rising brassy-reedy bellow with a second
// herd voice answering a beat later as the pod bolts.
function striderStartleCue(c) {
  const lead = [[0, 92], [0.22, 164], [0.68, 146], [1.35, 108]];
  const answer = [[0, 110], [0.18, 188], [0.58, 152], [1.15, 118]];
  const scale = (p, k) => p.map(([s, hz]) => [s, hz * k]);
  glideVoices(c, [
    { path: lead, type: 'sawtooth', peak: 0.26, dur: 1.45, swell: 0.08 },
    { path: scale(lead, 2.02), type: 'triangle', peak: 0.16, dur: 1.35, swell: 0.1 },
    { path: answer, type: 'triangle', peak: 0.22, dur: 1.25, at: 0.18, swell: 0.08 },
    { path: scale(answer, 1.5), type: 'sine', peak: 0.12, dur: 1.15, at: 0.22, swell: 0.12 },
  ]);
}

// Skyray: two overlapping whistles that swoop past each other.
function skyrayCallCue(c) {
  glideVoices(c, [
    { path: [[0, 784], [0.35, 1318], [0.9, 1047]], peak: 0.13, dur: 1.0, swell: 0.2 },
    { path: [[0, 1568], [0.35, 2637], [0.9, 2093]], peak: 0.025, dur: 0.8, swell: 0.2 },
    { path: [[0, 1175], [0.4, 880], [1.1, 1397]], peak: 0.11, dur: 1.25, at: 0.55, swell: 0.25 },
  ]);
}

// Glimmer: a run of quick chirps with a skip in it.
function glimmerCallCue(c) {
  const notes = [[0, 1319], [0.11, 1568], [0.22, 1319], [0.42, 1976], [0.53, 2349]];
  glideVoices(c, notes.map(([at, hz]) => ({ at, path: [[0, hz * 0.8], [0.05, hz * 1.08], [0.09, hz]], type: 'triangle', peak: 0.12, dur: 0.12, swell: 0.15 })));
}

// The Leviathan's song: a slow figure whose lowest voice is felt more than
// heard, with a glassy overtone that lifts away at the end.
function leviathanSongCue(c) {
  const path = [[0, 55], [1.6, 82.4], [3.2, 73.4], [5.0, 110], [7.4, 65.4]];
  const at = (k) => path.map(([s, hz]) => [s, hz * k]);
  glideVoices(c, [
    { path, peak: 0.5, dur: 7.6 }, { path: at(1.5), peak: 0.22, dur: 7.0, at: 0.25 },
    { path: at(2.005), type: 'triangle', peak: 0.2, dur: 6.8, at: 0.1 }, { path: at(4.01), peak: 0.07, dur: 5.6, at: 0.8 },
    { path: [[0, 523], [1.4, 784], [3.0, 1175]], peak: 0.035, dur: 3.2, at: 3.6, swell: 0.6 },
  ]);
}

// A giant's foot: a deep soft thud with a little grit.
function stompCue(c) {
  const { now, vol, pitch, noise } = c;
  tone(c, 'sine',
    [['set', 74 * pitch, now], ['exp', 28 * pitch, now + 0.3]],
    [['set', 0.001, now], ['lin', 0.75 * vol, now + 0.012], ['exp', 0.0008, now + 0.5]], now, now + 0.52);
  noiseBurst(c, noise.pink,
    { type: 'lowpass', frequency: 420 },
    [['set', 0.001, now], ['lin', 0.3 * vol, now + 0.02], ['exp', 0.0008, now + 0.36]],
    now, { offset: Math.random(), duration: 0.4 });
}

// The ride score (src/skySong.js): one harp pluck, one slow pad note.
function songNoteCue(c) {
  const hz = c.freq ?? 440;
  glideVoices(c, [
    { path: [[0, hz], [1.6, hz]], peak: 0.2, dur: 1.7, swell: 0.012 },
    { path: [[0, hz * 2.003], [0.9, hz * 2]], peak: 0.06, dur: 0.9, swell: 0.012 },
    { path: [[0, hz * 3.01], [0.4, hz * 3]], peak: 0.03, dur: 0.4, swell: 0.02 },
  ]);
}
function songPadCue(c) {
  const hz = c.freq ?? 220;
  glideVoices(c, [
    { path: [[0, hz * 0.998], [8, hz]], peak: 0.13, dur: 8.4, swell: 0.32 },
    { path: [[0, hz * 1.004], [8, hz * 1.002]], type: 'triangle', peak: 0.07, dur: 8.2, swell: 0.4 },
  ]);
}

// --- Field kit. Each cue is a few layers, tones and filtered noise, all given
// as [seconds in, seconds long, peak gain, from Hz, to Hz]. A tone adds its
// waveform; noise adds its filter type and Q.
function layered(c, { tones = [], hiss = [] }) {
  const { now, vol, pitch, noise } = c;
  for (const [at, len, gain, f0, f1, type = 'sine'] of tones) {
    const t = now + at;
    tone(c, type,
      [['set', f0 * pitch, t], ['exp', f1 * pitch, t + len]],
      [['set', 0.0008, t], ['lin', gain * vol, t + Math.min(0.012, len * 0.2)], ['exp', 0.0006, t + len]],
      t, t + len + 0.02);
  }
  for (const [at, len, gain, f0, f1, type = 'bandpass', q = 1.2] of hiss) {
    const t = now + at;
    noiseBurst(c, noise.pink,
      { type, q, frequency: [['set', f0 * pitch, t], ['exp', f1 * pitch, t + len]] },
      [['set', 0.0008, t], ['lin', gain * vol, t + Math.min(0.01, len * 0.2)], ['exp', 0.0006, t + len]],
      t, { offset: Math.random() * 1.5, duration: len + 0.02 });
  }
}

// --- AAA Procedural Combat & Spacecraft DSP Primitives -----------------------
// Soft-clipping waveshaper saturation (graceful GainNode fallback in headless mock),
// FM plasma transients, chest-thumping sub-kicks, and multi-stage detonations.
const _driveCurves = new Map();
function getDriveCurve(amount = 12) {
  if (_driveCurves.has(amount)) return _driveCurves.get(amount);
  const n = 256;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = Math.tanh(x * amount) / Math.tanh(amount);
  }
  _driveCurves.set(amount, curve);
  return curve;
}

function makeDrive(ctx, amount) {
  if (!amount || typeof ctx.createWaveShaper !== 'function') return null;
  const ws = ctx.createWaveShaper();
  ws.curve = getDriveCurve(amount);
  ws.oversample = '2x';
  return ws;
}

function addSubKick(c, { at = 0, len = 0.24, gain = 0.42, f0 = 120, f1 = 34, type = 'sine', drive = 0 }) {
  const { ctx, nodes, now, vol, pitch, connectOut } = c;
  const t = now + at;
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(20, f0 * pitch), t);
  osc.frequency.exponentialRampToValueAtTime(Math.max(18, f1 * pitch), t + len);
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(Math.max(90, f0 * 2.8), t);
  lp.frequency.exponentialRampToValueAtTime(85, t + len);
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0008, t);
  env.gain.linearRampToValueAtTime(gain * vol, t + 0.007);
  env.gain.exponentialRampToValueAtTime(0.0006, t + len);
  const ws = makeDrive(ctx, drive);
  if (ws) {
    osc.connect(ws).connect(lp).connect(env);
    nodes.push(ws);
  } else {
    osc.connect(lp).connect(env);
  }
  connectOut(env);
  osc.start(t);
  stopSource(c, osc, t + len + 0.02);
  nodes.push(osc, lp, env);
}

function addFmPlasma(c, {
  at = 0, len = 0.18, gain = 0.3,
  carF0 = 480, carF1 = 92, carType = 'sawtooth',
  modF0 = 210, modF1 = 55, modDepth = 260,
  filtType = 'lowpass', filtF0 = 2400, filtF1 = 280, filtQ = 2.0,
  drive = 5,
}) {
  const { ctx, nodes, now, vol, pitch, connectOut } = c;
  const t = now + at;
  const car = ctx.createOscillator();
  car.type = carType;
  car.frequency.setValueAtTime(Math.max(25, carF0 * pitch), t);
  car.frequency.exponentialRampToValueAtTime(Math.max(22, carF1 * pitch), t + len);

  const mod = ctx.createOscillator();
  mod.type = 'sine';
  mod.frequency.setValueAtTime(Math.max(18, modF0 * pitch), t);
  mod.frequency.exponentialRampToValueAtTime(Math.max(14, modF1 * pitch), t + len);
  const modGain = ctx.createGain();
  modGain.gain.setValueAtTime(modDepth * pitch, t);
  modGain.gain.exponentialRampToValueAtTime(Math.max(4, modDepth * 0.12), t + len);
  mod.connect(modGain).connect(car.frequency);

  const filt = ctx.createBiquadFilter();
  filt.type = filtType;
  filt.Q.value = filtQ;
  filt.frequency.setValueAtTime(Math.max(60, filtF0 * pitch), t);
  filt.frequency.exponentialRampToValueAtTime(Math.max(55, filtF1 * pitch), t + len);

  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0008, t);
  env.gain.linearRampToValueAtTime(gain * vol, t + Math.min(0.008, len * 0.15));
  env.gain.exponentialRampToValueAtTime(0.0006, t + len);

  const ws = makeDrive(ctx, drive);
  if (ws) {
    car.connect(ws).connect(filt).connect(env);
    nodes.push(ws);
  } else {
    car.connect(filt).connect(env);
  }
  connectOut(env);
  car.start(t);
  mod.start(t);
  stopSource(c, car, t + len + 0.02);
  stopSource(c, mod, t + len + 0.02);
  nodes.push(car, mod, modGain, filt, env);
}

function addNoiseSnap(c, {
  at = 0, len = 0.16, gain = 0.35, color = 'pink',
  f0 = 2200, f1 = 420, type = 'bandpass', q = 1.4, drive = 0, attack = 0.006,
}) {
  const { ctx, nodes, now, vol, pitch, noise, connectOut } = c;
  const t = now + at;
  const src = ctx.createBufferSource();
  src.buffer = color === 'white' ? noise.white : noise.pink;
  const filt = ctx.createBiquadFilter();
  filt.type = type;
  filt.Q.value = q;
  filt.frequency.setValueAtTime(Math.max(50, f0 * pitch), t);
  filt.frequency.exponentialRampToValueAtTime(Math.max(45, f1 * pitch), t + len);
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0008, t);
  env.gain.linearRampToValueAtTime(gain * vol, t + Math.min(attack, len * 0.25));
  env.gain.exponentialRampToValueAtTime(0.0006, t + len);
  const ws = makeDrive(ctx, drive);
  if (ws) {
    src.connect(ws).connect(filt).connect(env);
    nodes.push(ws);
  } else {
    src.connect(filt).connect(env);
  }
  connectOut(env);
  startNoise(c, src, t, Math.random() * 1.8, len + 0.025);
  nodes.push(src, filt, env);
}

// Route a local emitter through the same effects bus as the main impulse.
// Older devices without a stereo panner keep the full mono voice.
function panEmitter(c, side) {
  const pan = c.ctx.createStereoPanner?.();
  if (!pan) return c;
  pan.pan.value = side;
  c.connectOut(pan);
  c.nodes.push(pan);
  return { ...c, connectOut: (node) => node.connect(pan) };
}

// Both emitters fire in one volley. The chassis takes one low impulse while
// the two pitch sweeps and their exhaust spread out across the wings.
function shuttleCannonCue(c) {
  const { now, vol, pitch } = c;
  addSubKick(c, { len: 0.28, gain: 0.35, f0: 107, f1: 25, drive: 3 });
  addFmPlasma(c, { len: 0.32, gain: 0.16, carF0: 335, carF1: 50, modF0: 191, modF1: 60, modDepth: 425, filtF0: 2490, filtF1: 140, filtQ: 1, drive: 4 });
  const side = Math.random() < 0.5 ? -1 : 1;
  const stagger = 0.008 + Math.random() * 0.008;
  for (const [offset, direction, rate] of [[0, side, 1], [stagger, -side, 0.7]]) {
    const emitter = panEmitter(c, direction * 0.62);
    const t = now + offset, p = pitch * rate;
    tone(emitter, 'triangle',
      [['set', 3340 * p, t], ['exp', 810 * p, t + 0.029], ['exp', 171 * p, t + 0.142], ['exp', 84 * p, t + 0.25]],
      [['set', 0, t], ['lin', 0.2 * vol, t + 0.006], ['lin', 0.121 * vol, t + 0.058], ['exp', 0.0001, t + 0.25]],
      t, t + 0.26,
    );
    addNoiseSnap(emitter, { at: offset, len: 0.17, gain: 0.42, color: 'white', f0: 3800, f1: 330, q: 0.85, attack: 0.002 });
    addNoiseSnap(emitter, { at: offset + 0.005, len: 0.58, gain: 1.32, f0: 2520, f1: 130, q: 0.68, attack: 0.019 });
  }
}

// Hostile Sentinel Interceptor fire: sharper, menacing alien plasma whip (distinct from player)
function raiderFireCue(c) {
  addFmPlasma(c, { len: 0.14, gain: 0.26, carF0: 660, carF1: 125, carType: 'sawtooth', modF0: 420, modF1: 88, modDepth: 460, filtType: 'bandpass', filtF0: 2500, filtF1: 420, filtQ: 3.1, drive: 7 });
  addNoiseSnap(c, { len: 0.065, gain: 0.28, color: 'white', f0: 3900, f1: 1100, type: 'bandpass', q: 2.0, attack: 0.003 });
  addSubKick(c, { len: 0.09, gain: 0.22, f0: 160, f1: 52 });
}

// Multi-stage starfighter / hull detonation (shockwave crack -> sub boom -> fireball -> debris pops)
function raiderDownCue(c) {
  addNoiseSnap(c, { len: 0.075, gain: 0.56, color: 'white', f0: 4200, f1: 560, type: 'bandpass', q: 0.9, drive: 5, attack: 0.002 });
  addSubKick(c, { at: 0.01, len: 0.65, gain: 0.62, f0: 112, f1: 22, drive: 4 });
  addNoiseSnap(c, { at: 0.02, len: 0.86, gain: 0.64, color: 'pink', f0: 1750, f1: 105, type: 'lowpass', q: 0.85, drive: 4, attack: 0.012 });
  addFmPlasma(c, { at: 0.015, len: 0.42, gain: 0.22, carF0: 220, carF1: 36, modF0: 140, modF1: 28, modDepth: 190, filtF0: 950, filtF1: 120, filtQ: 1.4, drive: 7 });
  addNoiseSnap(c, { at: 0.14, len: 0.18, gain: 0.34, color: 'white', f0: 1900, f1: 340, type: 'bandpass', q: 1.8, drive: 4 });
  addNoiseSnap(c, { at: 0.28, len: 0.24, gain: 0.26, color: 'pink', f0: 1100, f1: 190, type: 'lowpass', q: 1.0 });
}

// Afterburner / Pulse Ignition: deep turbine boom + broadband jet rush (ZERO rising pitch whistle)
function shuttleBoostCue(c) {
  addSubKick(c, { len: 0.42, gain: 0.52, f0: 84, f1: 32, drive: 3 });
  addNoiseSnap(c, { len: 0.54, gain: 0.52, color: 'pink', f0: 280, f1: 1350, type: 'bandpass', q: 0.95, drive: 2.5, attack: 0.025 });
  addNoiseSnap(c, { at: 0.06, len: 0.46, gain: 0.28, color: 'white', f0: 1900, f1: 680, type: 'bandpass', q: 1.3, attack: 0.03 });
  addFmPlasma(c, { len: 0.44, gain: 0.16, carF0: 76, carF1: 132, carType: 'sawtooth', modF0: 38, modF1: 66, modDepth: 48, filtF0: 380, filtF1: 520, filtQ: 1.0, drive: 3 });
}

// Evasive Barrel Roll: crisp pneumatic RCS thruster whoosh + airframe pressure thump
function shuttleRollCue(c) {
  addSubKick(c, { len: 0.16, gain: 0.28, f0: 96, f1: 44 });
  addNoiseSnap(c, { len: 0.24, gain: 0.44, color: 'white', f0: 2100, f1: 520, type: 'bandpass', q: 1.4, attack: 0.015 });
  addNoiseSnap(c, { at: 0.14, len: 0.28, gain: 0.38, color: 'pink', f0: 480, f1: 1850, type: 'bandpass', q: 1.2, attack: 0.025 });
}

// Kinetic rock / hull strike (crunchy, zero cartoon rising bleep)
function asteroidHitCue(c) {
  addSubKick(c, { len: 0.13, gain: 0.36, f0: 148, f1: 48 });
  addNoiseSnap(c, { len: 0.15, gain: 0.42, color: 'pink', f0: 1350, f1: 310, type: 'bandpass', q: 1.1, drive: 2.5, attack: 0.004 });
  addNoiseSnap(c, { len: 0.055, gain: 0.28, color: 'white', f0: 3100, f1: 1200, type: 'bandpass', q: 2.2, attack: 0.003 });
}

// Deep tectonic crystalline asteroid split & shatter (ZERO coin arpeggio!)
function asteroidCrackCue(c) {
  addSubKick(c, { len: 0.44, gain: 0.56, f0: 96, f1: 26, drive: 3 });
  addNoiseSnap(c, { len: 0.58, gain: 0.58, color: 'pink', f0: 1450, f1: 130, type: 'lowpass', q: 0.9, drive: 3, attack: 0.006 });
  addNoiseSnap(c, { at: 0.03, len: 0.18, gain: 0.32, color: 'white', f0: 2900, f1: 1400, type: 'bandpass', q: 3.4, attack: 0.004 });
  addNoiseSnap(c, { at: 0.11, len: 0.20, gain: 0.26, color: 'white', f0: 3600, f1: 1800, type: 'bandpass', q: 4.0, attack: 0.004 });
  addNoiseSnap(c, { at: 0.19, len: 0.22, gain: 0.20, color: 'white', f0: 2300, f1: 980, type: 'bandpass', q: 3.2, attack: 0.005 });
}

// Deflector Shield Impact: bass impact + electromagnetic FM plasma ripple + static snap
function shieldHitCue(c) {
  addSubKick(c, { len: 0.26, gain: 0.48, f0: 145, f1: 36, drive: 3 });
  addFmPlasma(c, { len: 0.28, gain: 0.24, carF0: 310, carF1: 98, carType: 'triangle', modF0: 76, modF1: 26, modDepth: 210, filtF0: 1500, filtF1: 240, filtQ: 2.4, drive: 5 });
  addNoiseSnap(c, { len: 0.18, gain: 0.38, color: 'white', f0: 3200, f1: 720, type: 'bandpass', q: 1.5, attack: 0.003 });
}

// Barrel-Roll Deflector Ricochet: crisp plasma graze whip + pressurized cut
function shieldDeflectCue(c) {
  addFmPlasma(c, { len: 0.18, gain: 0.22, carF0: 540, carF1: 185, carType: 'triangle', modF0: 290, modF1: 95, modDepth: 240, filtType: 'bandpass', filtF0: 2400, filtF1: 780, filtQ: 2.6, drive: 3 });
  addNoiseSnap(c, { len: 0.20, gain: 0.34, color: 'white', f0: 3200, f1: 880, type: 'bandpass', q: 1.8, attack: 0.005 });
}

// The bend is the point at which the initial discharge settles into a tail.
// Keep the amplitude high through it, so even a tiny speaker gets the shape.
function addBend(c, { at = 0, len, bend, gain, from, via, to, type = 'triangle' }) {
  const t = c.now + at, p = c.pitch;
  tone(c, type,
    [['set', from * p, t], ['exp', via * p, t + bend], ['exp', to * p, t + len]],
    [['set', 0, t], ['lin', gain * c.vol, t + .003], ['lin', gain * c.vol * .56, t + bend], ['exp', .0001, t + len]],
    t, t + len + .01,
  );
}

// One voice per trigger pull, regardless of pellet count. The attack and
// mechanical response follow each frame's firing interval in armory.js.
function blasterCue(c) {
  switch (c.frame) {
    case 'finch': {
      // Scattergun. A broad, uneven pressure front, then the action cycles.
      addSubKick(c, { len: .43, gain: .48, f0: 168, f1: 38, drive: 4 });
      addNoiseSnap(c, { len: .77, gain: .74, f0: 2200, f1: 165, type: 'lowpass', q: .8, drive: 3, attack: .008 });
      for (const side of [-1, 1]) {
        const port = panEmitter(c, side * .64);
        addNoiseSnap(port, { at: side < 0 ? 0 : .008, len: .36, gain: .67, color: 'white', f0: 5850 + side * 880, f1: 670, q: .72, drive: 2, attack: .002 });
      }
      const slide = .165 + Math.random() * .028;
      addNoiseSnap(c, { at: slide, len: .21, gain: .42, color: 'white', f0: 860, f1: 5200, q: 2.6, drive: 3 });
      addBend(c, { at: slide + .087, len: .10, bend: .014, gain: .23, from: 870, via: 355, to: 112 });
      addNoiseSnap(c, { at: slide + .086, len: .125, gain: .48, color: 'white', f0: 5100, f1: 700, q: .85, attack: .002 });
      break;
    }
    case 'ibis':
      // A hypersonic crack, then the coil rings up behind the slug.
      addSubKick(c, { len: .49, gain: .47, f0: 122, f1: 25, drive: 4 });
      addNoiseSnap(c, { len: .28, gain: .73, drive: 2, color: 'white', f0: 5350, f1: 510, q: .7, attack: .002 });
      addBend(c, { len: .26, bend: .026, gain: .236, from: 4390, via: 500, to: 83 });
      addBend(c, { at: .035, len: .51, bend: .137, gain: .059, from: 1380, via: 1820, to: 930, type: 'sine' });
      addNoiseSnap(c, { at: .034, len: .82, gain: 1.21, f0: 1150, f1: 140, q: .9, drive: 2, attack: .026 });
      break;
    case 'shrike':
      // Each barrel gets its own chirp, but they share a single kick.
      addSubKick(c, { len: .22, gain: .44, f0: 104, f1: 31, drive: 2 });
      for (const side of [-1, 1]) {
        const port = panEmitter(c, side * .5);
        const at = side < 0 ? 0 : .029 + Math.random() * .007;
        addBend(port, { at, len: .131, bend: .024, gain: .32, from: 1880 + 340 * side, via: 431 + 78 * side, to: 92 });
        addNoiseSnap(port, { at, len: .215, gain: .57, color: 'white', f0: 2580, f1: 560, q: .75, attack: .002 });
      }
      break;
    case 'afterglow':
      // A plucked bowstring with two inharmonic overtones and an airy wake.
      addSubKick(c, { len: .34, gain: .37, f0: 158, f1: 40 });
      addBend(c, { len: .32, bend: .057, gain: .307, from: 622, via: 285, to: 225 });
      for (const side of [-1, 1]) {
        const limb = panEmitter(c, side * .52);
        addBend(limb, { at: .012, len: .77, bend: .12, gain: .119, from: 1640 + 386 * side, via: 1286 + 256 * side, to: 1213 + 202 * side, type: 'sine' });
      }
      addNoiseSnap(c, { len: .29, gain: .51, drive: 2, color: 'white', f0: 4600, f1: 820, q: 1.8, attack: .002 });
      addNoiseSnap(c, { at: .015, len: .68, gain: 1.38, f0: 820, f1: 6400, q: 2.25, drive: 3, attack: .07 });
      break;
    case 'solaris':
      // Helios melt lance: crisp golden crystalline beam chirp + radiant harmonic tail.
      addSubKick(c, { len: .18, gain: .32, f0: 150, f1: 42, drive: 2 });
      addFmPlasma(c, { len: .19, gain: .25, carF0: 1180, carF1: 620, modDepth: 340, filtF0: 4200, filtF1: 1100, filtQ: 1.8, drive: 3 });
      addBend(c, { at: .006, len: .28, bend: .045, gain: .18, from: 2150, via: 1620, to: 1180, type: 'sine' });
      addNoiseSnap(c, { len: .16, gain: .42, color: 'white', f0: 5100, f1: 1800, q: 1.4, attack: .002 });
      break;
    case 'tempest':
      // Tesla arc coil: stereo high-voltage crackle + resonant induction buzz.
      addSubKick(c, { len: .28, gain: .42, f0: 118, f1: 29, drive: 3 });
      for (const side of [-1, 1]) {
        const arcPort = panEmitter(c, side * .45);
        addBend(arcPort, { at: side < 0 ? 0 : .018, len: .21, bend: .03, gain: .24, from: 3200 + 480 * side, via: 960, to: 210, type: 'sawtooth' });
      }
      addNoiseSnap(c, { len: .25, gain: .64, drive: 3, color: 'white', f0: 6200, f1: 920, q: 1.6, attack: .001 });
      break;
    case 'kestrel':
      // 3-round kinetic burst rifle: snappy crisp metallic bolt crack + short recoil thump.
      addSubKick(c, { len: .17, gain: .36, f0: 156, f1: 44, drive: 3 });
      addBend(c, { len: .14, bend: .019, gain: .26, from: 3120, via: 820, to: 185 });
      addNoiseSnap(c, { len: .15, gain: .58, color: 'white', f0: 5400, f1: 1100, q: 1.15, drive: 2, attack: .001 });
      addBend(c, { at: .048, len: .11, bend: .018, gain: .18, from: 2680, via: 740, to: 190 });
      break;
    case 'helion':
      // Heavy solar plasma cannon: booming low thermal thud + sizzling radiant corona hiss.
      addSubKick(c, { len: .44, gain: .54, f0: 128, f1: 28, drive: 4 });
      addFmPlasma(c, { len: .34, gain: .28, carF0: 940, carF1: 165, modF0: 360, modF1: 68, modDepth: 420, filtF0: 3800, filtF1: 420, filtQ: 1.7, drive: 4 });
      addNoiseSnap(c, { at: .012, len: .48, gain: .66, color: 'pink', f0: 2900, f1: 310, q: 1.2, drive: 3, attack: .01 });
      break;
    case 'vortex':
      // Graviton singularity launcher: inverted suction pitch-bend + deep harmonic implosion.
      addSubKick(c, { len: .46, gain: .48, f0: 92, f1: 26, drive: 3 });
      addBend(c, { len: .32, bend: .09, gain: .26, from: 220, via: 640, to: 128, type: 'triangle' });
      for (const side of [-1, 1]) {
        const grav = panEmitter(c, side * .58);
        addBend(grav, { at: .015, len: .36, bend: .075, gain: .14, from: 980 + side * 140, via: 410, to: 165, type: 'sine' });
      }
      addNoiseSnap(c, { len: .34, gain: .46, color: 'pink', f0: 780, f1: 2400, q: 2.1, attack: .022 });
      break;
    case 'glacier':
      // Cryo crystalline shatter-lance: icy high bell overtones + pressurized frost-vent snap.
      addSubKick(c, { len: .24, gain: .34, f0: 148, f1: 42, drive: 2 });
      addBend(c, { len: .28, bend: .035, gain: .22, from: 3680, via: 2420, to: 1840, type: 'sine' });
      addBend(c, { at: .01, len: .32, bend: .042, gain: .16, from: 4920, via: 3340, to: 2260, type: 'triangle' });
      addNoiseSnap(c, { len: .26, gain: .56, color: 'white', f0: 6800, f1: 1900, type: 'highpass', q: 1.1, attack: .002 });
      break;
    case 'eclipse':
      // Mythic Void-Solar rail-repeater: dark sub-void phase tear + twin golden harmonic chimes.
      addSubKick(c, { len: .36, gain: .5, f0: 112, f1: 24, drive: 4 });
      addFmPlasma(c, { len: .29, gain: .26, carF0: 1320, carF1: 190, modF0: 540, modF1: 88, modDepth: 480, filtF0: 4400, filtF1: 480, filtQ: 2.1, drive: 4 });
      for (const side of [-1, 1]) {
        const limb = panEmitter(c, side * .55);
        addBend(limb, { at: .01, len: .38, bend: .06, gain: .14, from: 2180 + side * 320, via: 1420, to: 880, type: 'sine' });
      }
      addNoiseSnap(c, { len: .24, gain: .54, color: 'white', f0: 5900, f1: 720, q: 1.5, drive: 3, attack: .002 });
      break;
    default:
      // Rook pulse carbine and legacy rover emitter.
      addSubKick(c, { len: .26, gain: .395, f0: 136, f1: 34, drive: 3 });
      addFmPlasma(c, { len: .234, gain: .22, carF0: 710, carF1: 88, modDepth: 278, filtF0: 3060, filtF1: 330, filtQ: 1.2, drive: 3 });
      addBend(c, { len: .25, bend: .063, gain: .281, from: 2540, via: 407, to: 82 });
      addNoiseSnap(c, { len: .2, gain: .49, color: 'white', f0: 4080, f1: 740, q: .82, attack: .002 });
      addNoiseSnap(c, { at: .024, len: .58, gain: 1.18, f0: 1760, f1: 120, q: .71, drive: 2, attack: .029 });
  }
}

// The common secondary vents in two stages as the lance burns out.
function plasmaLanceCue(c) {
  addSubKick(c, { len: .48, gain: .36, f0: 109, f1: 24, drive: 4 });
  addFmPlasma(c, { len: .45, gain: .22, carF0: 830, carF1: 78, modF0: 488, modF1: 74, modDepth: 624, filtF0: 3910, filtF1: 290, filtQ: 1.6, drive: 5 });
  addBend(c, { len: .38, bend: .112, gain: .175, from: 1680, via: 331, to: 87 });
  addNoiseSnap(c, { len: .38, gain: .48, color: 'white', f0: 4750, f1: 360, q: .85, attack: .003 });
  addNoiseSnap(c, { at: .074, len: .71, gain: .68, f0: 2800, f1: 180, q: .62, drive: 2, attack: .04 });
}

// Keep impacts shorter and higher than the weapon, so hits remain audible
// through a burst. The split in the armor rings at two inharmonic frequencies.
function boltHitCue(c) {
  addSubKick(c, { len: .138, gain: .25, f0: 174, f1: 65 });
  addBend(c, { len: .115, bend: .017, gain: .178, from: 1850, via: 872, to: 261 });
  addNoiseSnap(c, { len: .179, gain: .48, color: 'white', f0: 3240, f1: 715, q: .85, drive: 2, attack: .002 });
  addNoiseSnap(c, { at: .037, len: .26, gain: .25, color: 'white', f0: 5340, f1: 1130, q: .61, attack: .006 });
}

function boltCritCue(c) {
  addSubKick(c, { len: .145, gain: .25, f0: 175, f1: 48, drive: 3 });
  addBend(c, { len: .21, bend: .045, gain: .113, from: 1750, via: 1830, to: 1850, type: 'sine' });
  addBend(c, { at: .012, len: .273, bend: .04, gain: .077, from: 2840, via: 2810, to: 2720, type: 'sine' });
  addNoiseSnap(c, { len: .25, gain: .49, color: 'white', f0: 4740, f1: 1180, q: 1.15, drive: 2, attack: .002 });
}

// Hostile Warden Plasma Mortar & Ominous Sentinel Warhorn
function wardenShotCue(c) {
  addSubKick(c, { len: 0.18, gain: 0.44, f0: 140, f1: 42, drive: 4 });
  addFmPlasma(c, { len: 0.22, gain: 0.30, carF0: 370, carF1: 72, modF0: 215, modF1: 44, modDepth: 280, filtF0: 1850, filtF1: 230, filtQ: 2.5, drive: 7 });
  addNoiseSnap(c, { len: 0.18, gain: 0.32, color: 'pink', f0: 1900, f1: 360, type: 'bandpass', q: 1.4, attack: 0.004 });
}

function wardenAlertCue(c) {
  addFmPlasma(c, { len: 0.68, gain: 0.26, carF0: 96, carF1: 134, carType: 'sawtooth', modF0: 48, modF1: 67, modDepth: 55, filtF0: 460, filtF1: 860, filtQ: 2.0, drive: 5 });
  addFmPlasma(c, { at: 0.02, len: 0.66, gain: 0.20, carF0: 99, carF1: 138, carType: 'sawtooth', modF0: 50, modF1: 69, modDepth: 48, filtF0: 420, filtF1: 780, filtQ: 1.8, drive: 4 });
  addNoiseSnap(c, { len: 0.05, gain: 0.24, color: 'white', f0: 2800, f1: 1200, type: 'bandpass', q: 2.4, attack: 0.003 });
}

function wardenDownCue(c) {
  addNoiseSnap(c, { len: 0.08, gain: 0.50, color: 'white', f0: 3600, f1: 480, q: 1.0, drive: 4, attack: 0.002 });
  addSubKick(c, { at: 0.01, len: 0.62, gain: 0.56, f0: 118, f1: 24, drive: 4 });
  addFmPlasma(c, { at: 0.02, len: 0.58, gain: 0.24, carF0: 340, carF1: 42, modF0: 165, modF1: 22, modDepth: 220, filtF0: 1100, filtF1: 130, filtQ: 1.6, drive: 6 });
  addNoiseSnap(c, { at: 0.03, len: 0.82, gain: 0.60, color: 'pink', f0: 2000, f1: 120, type: 'lowpass', q: 0.85, drive: 3.5 });
}

function bossDownCue(c) {
  addNoiseSnap(c, { len: 0.10, gain: 0.62, color: 'white', f0: 4400, f1: 420, q: 0.9, drive: 6, attack: 0.002 });
  addSubKick(c, { at: 0.01, len: 0.95, gain: 0.68, f0: 98, f1: 18, drive: 5 });
  addNoiseSnap(c, { at: 0.02, len: 1.15, gain: 0.72, color: 'pink', f0: 2200, f1: 95, type: 'lowpass', q: 0.8, drive: 5 });
  addFmPlasma(c, { at: 0.04, len: 0.78, gain: 0.28, carF0: 240, carF1: 28, modF0: 120, modF1: 18, modDepth: 260, filtF0: 1200, filtF1: 100, filtQ: 1.5, drive: 7 });
  addNoiseSnap(c, { at: 0.22, len: 0.26, gain: 0.42, color: 'white', f0: 1800, f1: 260, type: 'bandpass', q: 1.4, drive: 4 });
  addSubKick(c, { at: 0.38, len: 0.55, gain: 0.44, f0: 78, f1: 22, drive: 3 });
}

// Pressurized thermal vent hiss + mechanical vent latch (ZERO square-wave buzzers)
function overheatCue(c) {
  addSubKick(c, { len: 0.12, gain: 0.26, f0: 145, f1: 58 });
  addNoiseSnap(c, { len: 0.68, gain: 0.46, color: 'white', f0: 4600, f1: 980, type: 'highpass', q: 0.8, attack: 0.015 });
  addNoiseSnap(c, { at: 0.04, len: 0.52, gain: 0.28, color: 'pink', f0: 1800, f1: 420, type: 'bandpass', q: 1.6, attack: 0.02 });
}

// Deep industrial Phase Mining Laser hum + thermal rock sizzle (smooth overlapping pulse)
function mineBeamCue(c) {
  addFmPlasma(c, { len: 0.22, gain: 0.14, carF0: 112, carF1: 118, carType: 'sawtooth', modF0: 56, modF1: 59, modDepth: 34, filtF0: 520, filtF1: 620, filtQ: 1.8, drive: 3 });
  addNoiseSnap(c, { len: 0.20, gain: 0.16, color: 'pink', f0: 1950, f1: 2450, type: 'bandpass', q: 2.6, attack: 0.02 });
}

// Ultra-clean subtle tactical HUD confirmation tick (never a loud arcade bleep)
function styleComboCue(c) {
  addNoiseSnap(c, { len: 0.035, gain: 0.16, color: 'white', f0: 2600, f1: 1400, type: 'bandpass', q: 3.0, attack: 0.002 });
  addSubKick(c, { len: 0.075, gain: 0.12, f0: 220, f1: 140 });
}

const COMBAT_FLIGHT_CUES = {
  shuttleCannon: shuttleCannonCue,
  shuttleBoost: shuttleBoostCue,
  shuttleRoll: shuttleRollCue,
  asteroidHit: asteroidHitCue,
  asteroidCrack: asteroidCrackCue,
  raiderFire: raiderFireCue,
  raiderDown: raiderDownCue,
  shieldHit: shieldHitCue,
  shieldDeflect: shieldDeflectCue,
  styleCombo: styleComboCue,
  blaster: blasterCue,
  plasmaLance: plasmaLanceCue,
  boltHit: boltHitCue,
  boltCrit: boltCritCue,
  wardenShot: wardenShotCue,
  wardenAlert: wardenAlertCue,
  wardenDown: wardenDownCue,
  bossDown: bossDownCue,
  overheat: overheatCue,
  mineBeam: mineBeamCue,
};

const KIT_CUES = {
  toolReady: { tones: [[0, 0.07, 0.14, 340, 480, 'triangle']], hiss: [[0, 0.045, 0.28, 2400, 1200, 'bandpass', 2.6]] },
  mineChip: { tones: [[0, 0.09, 0.12, 420, 260, 'triangle']], hiss: [[0, 0.07, 0.34, 2900, 1200, 'bandpass', 2.2]] },
  mineBreak: { tones: [[0, 0.32, 0.38, 130, 38, 'triangle']], hiss: [[0, 0.42, 0.58, 1800, 220, 'lowpass', 0.85], [0.04, 0.2, 0.28, 3000, 1300, 'bandpass', 3.0]] },
  arcChain: { tones: [[0, 0.14, 0.18, 1480, 620, 'sawtooth'], [0.04, 0.16, 0.16, 1120, 2100, 'triangle']], hiss: [[0, 0.18, 0.42, 4600, 1800, 'bandpass', 2.4]] },
  vaultCleared: { tones: [[0, 0.36, 0.16, 523.25, 525], [0.1, 0.44, 0.16, 659.25, 661], [0.2, 0.65, 0.18, 783.99, 786], [0.34, 0.8, 0.14, 1046.5, 1049]], hiss: [[0, 0.35, 0.2, 1600, 3200, 'bandpass', 2]] },
  hookFire: { tones: [[0, 0.12, 0.3, 240, 90, 'triangle']], hiss: [[0, 0.05, 0.5, 2200, 1200, 'bandpass', 2], [0.03, 0.35, 0.22, 900, 3400, 'bandpass', 5]] },
  hookLatch: { tones: [[0, 0.09, 0.3, 720, 540, 'square'], [0.02, 0.3, 0.16, 1430, 1390]], hiss: [[0, 0.05, 0.6, 3000, 1600, 'bandpass', 2]] },
  cacheOpen: { tones: [[0.12, 0.3, 0.14, 392, 394], [0.22, 0.34, 0.14, 523, 525], [0.32, 0.55, 0.16, 784, 786]], hiss: [[0, 0.4, 0.45, 500, 2600, 'bandpass', 1.6]] },
  craft: { tones: [[0, 0.08, 0.24, 900, 700, 'square'], [0.14, 0.08, 0.24, 1100, 860, 'square'], [0.3, 0.5, 0.18, 659, 660], [0.38, 0.6, 0.16, 988, 990]], hiss: [[0, 0.06, 0.5, 2800, 1500], [0.14, 0.06, 0.5, 3200, 1700]] },
  visorZoom: { tones: [[0, 0.06, 0.1, 880, 1320, 'sine'], [0.04, 0.08, 0.08, 1320, 1760, 'triangle']] },
};

// The cryo vault and its lift.
const VAULT_CUES = {
  heartbeat: { tones: [[0, 0.16, 0.5, 62, 40], [0.24, 0.2, 0.36, 54, 36]] },
  cryoWarn: { tones: [[0, 0.16, 0.12, 740, 738, 'triangle'], [0.2, 0.22, 0.12, 587, 585, 'triangle']] },
  wipe: { tones: [[0, 0.12, 0.02, 1500, 1900, 'triangle']], hiss: [[0, 0.16, 0.3, 2100, 3300, 'bandpass', 2.2]] },
  podOpen: { tones: [[0, 0.09, 0.4, 150, 70, 'square'], [0.5, 1.5, 0.1, 86, 122, 'sawtooth'], [2.05, 0.12, 0.3, 120, 62, 'triangle']], hiss: [[0.04, 1.5, 0.75, 5200, 700, 'bandpass', 0.8], [0.1, 0.7, 0.4, 900, 2600, 'highpass', 0.7]] },
  breaker: { tones: [[0, 0.1, 0.5, 210, 60, 'square'], [0.02, 0.5, 0.42, 74, 38, 'triangle'], [0.5, 1.6, 0.13, 50, 100, 'sawtooth'], [0.9, 1.4, 0.07, 200, 201]], hiss: [[0, 0.09, 0.8, 3400, 900, 'bandpass', 1.4]] },
  lampOn: { tones: [[0, 0.05, 0.22, 1900, 900, 'square'], [0.03, 0.4, 0.07, 120, 120, 'sawtooth']], hiss: [[0, 0.06, 0.4, 4200, 2200, 'bandpass', 2]] },
  liftStart: { tones: [[0, 0.14, 0.34, 130, 60, 'square'], [0.1, 3.4, 0.13, 44, 74, 'sawtooth'], [0.1, 3.4, 0.1, 88, 149, 'triangle'], [3.3, 3.6, 0.13, 74, 46, 'sawtooth'], [3.3, 3.6, 0.09, 149, 92, 'triangle']], hiss: [[0.1, 6.6, 0.2, 420, 640, 'bandpass', 0.8]] },
  liftStop: { tones: [[0, 0.2, 0.36, 110, 52, 'triangle'], [0.1, 0.5, 0.12, 784, 786], [0.26, 0.7, 0.12, 1047, 1049]], hiss: [[0, 0.3, 0.4, 1800, 500, 'bandpass', 1]] },
  hatchOpen: { tones: [[0, 0.1, 0.34, 170, 80, 'square'], [0.06, 1.3, 0.12, 70, 96, 'sawtooth']], hiss: [[0.04, 1.2, 0.5, 1100, 2700, 'bandpass', 0.8]] },
  pipTalk: { tones: [[0, 0.07, 0.16, 1175, 1400], [0.09, 0.06, 0.14, 1568, 1480], [0.17, 0.1, 0.15, 1245, 1760]] },
  crewTalk: { tones: [[0, 0.11, 0.2, 196, 222, 'triangle'], [0.13, 0.09, 0.17, 236, 208, 'triangle'], [0.25, 0.17, 0.18, 208, 172, 'triangle']], hiss: [[0, 0.36, 0.06, 900, 1500, 'bandpass', 3]] },
};

// Rover exocraft dynamics: jump thrusters, landing suspension, turbo ignition, drift release.
const ROVER_CUES = {
  roverJump: { tones: [[0, 0.24, 0.28, 92, 260, 'triangle'], [0.02, 0.28, 0.16, 220, 520, 'sawtooth']], hiss: [[0, 0.34, 0.55, 650, 2600, 'bandpass', 1.1]] },
  roverLand: { tones: [[0, 0.18, 0.36, 115, 42, 'triangle'], [0, 0.12, 0.2, 68, 34, 'sine']], hiss: [[0, 0.22, 0.45, 920, 260, 'lowpass', 0.9]] },
  roverBoost: { tones: [[0, 0.3, 0.24, 140, 420, 'sawtooth'], [0.03, 0.32, 0.16, 280, 680, 'triangle']], hiss: [[0, 0.36, 0.48, 800, 3200, 'bandpass', 1.4]] },
  roverDriftBoost: { tones: [[0, 0.26, 0.24, 260, 660, 'sawtooth'], [0.04, 0.34, 0.2, 523.25, 783.99, 'triangle'], [0.09, 0.36, 0.14, 783.99, 1046.5]], hiss: [[0, 0.34, 0.5, 1100, 3800, 'bandpass', 1.6]] },
};

// Starship combat & flight cues live in COMBAT_FLIGHT_CUES above.
// Exo-suit tactical mobility: thruster dash, low-G power slide, slide-jump & kinetic ground slam.
const EXO_CUES = {
  exoDash: { tones: [[0, 0.18, 0.24, 190, 560, 'triangle'], [0.02, 0.2, 0.14, 420, 880]], hiss: [[0, 0.24, 0.52, 950, 3400, 'bandpass', 1.4]] },
  exoSlide: { tones: [[0, 0.24, 0.16, 160, 95, 'triangle']], hiss: [[0, 0.32, 0.45, 1400, 620, 'bandpass', 1.1]] },
  exoSlideJump: { tones: [[0, 0.22, 0.22, 220, 640, 'triangle'], [0.04, 0.24, 0.14, 523.25, 783.99]], hiss: [[0, 0.26, 0.42, 1100, 3200, 'bandpass', 1.3]] },
  exoSlamStart: { tones: [[0, 0.26, 0.2, 540, 140, 'sawtooth'], [0.02, 0.24, 0.14, 340, 110, 'triangle']], hiss: [[0, 0.28, 0.44, 2400, 520, 'bandpass', 1.2]] },
  exoSlam: { tones: [[0, 0.36, 0.38, 130, 34, 'triangle'], [0, 0.24, 0.26, 76, 28, 'sine'], [0.04, 0.34, 0.16, 392, 587.33]], hiss: [[0, 0.42, 0.6, 1500, 260, 'lowpass', 0.85]] },
  exoSlamHit: { tones: [[0, 0.16, 0.22, 660, 987.77, 'triangle'], [0.05, 0.24, 0.18, 987.77, 1318.5]], hiss: [[0, 0.18, 0.32, 2200, 900, 'bandpass', 1.5]] },
  parkourVault: { tones: [[0, 0.12, 0.22, 210, 440, 'triangle'], [0.05, 0.1, 0.14, 440, 620]], hiss: [[0, 0.14, 0.35, 1600, 2800, 'bandpass', 1.6]] },
  parkourMantle: { tones: [[0, 0.14, 0.24, 150, 280, 'triangle'], [0.09, 0.12, 0.18, 280, 420]], hiss: [[0, 0.18, 0.32, 900, 1800, 'bandpass', 1.2]] },
  wallRunStep: { tones: [[0, 0.08, 0.18, 165, 92, 'triangle']], hiss: [[0, 0.09, 0.34, 1400, 760, 'bandpass', 1.8]] },
  wallKick: { tones: [[0, 0.16, 0.26, 220, 680, 'triangle'], [0.03, 0.2, 0.18, 493.88, 783.99]], hiss: [[0, 0.22, 0.48, 1200, 3600, 'bandpass', 1.4]] },
};

// Zephyr-9 hover speeder bike: turbine afterburner, repulsor hop, digistruct summon, pulse cannons.
const SPEEDER_CUES = {
  speederBoost: { tones: [[0, 0.28, 0.22, 220, 680, 'sawtooth'], [0.03, 0.34, 0.18, 440, 1080, 'triangle']], hiss: [[0, 0.38, 0.52, 1100, 4200, 'bandpass', 1.5]] },
  speederHop: { tones: [[0, 0.22, 0.26, 130, 460, 'triangle'], [0.02, 0.24, 0.16, 360, 820, 'sine']], hiss: [[0, 0.3, 0.48, 820, 3000, 'bandpass', 1.2]] },
  speederSummon: { tones: [[0, 0.16, 0.2, 261.63, 523.25, 'triangle'], [0.12, 0.2, 0.2, 523.25, 783.99, 'sine'], [0.24, 0.35, 0.18, 783.99, 1046.5, 'sine']], hiss: [[0, 0.45, 0.36, 900, 3800, 'bandpass', 2.0]] },
  speederCannon: { tones: [[0, 0.09, 0.22, 920, 260, 'sawtooth'], [0.01, 0.07, 0.14, 1480, 440, 'triangle']], hiss: [[0, 0.08, 0.24, 2400, 900, 'bandpass', 2.2]] },
};

// Live 3D Base Building & Elemental Combat cues.
const BUILD_COMBAT_CUES = {
  buildPlace: { tones: [[0, 0.09, 0.26, 240, 380, 'triangle'], [0.06, 0.14, 0.18, 480, 720, 'sine']], hiss: [[0, 0.12, 0.28, 1200, 2600, 'bandpass', 1.8]] },
  buildScrap: { tones: [[0, 0.12, 0.24, 380, 160, 'triangle'], [0.05, 0.12, 0.16, 210, 95, 'sawtooth']], hiss: [[0, 0.14, 0.36, 2400, 700, 'bandpass', 1.4]] },
  buildRotate: { tones: [[0, 0.05, 0.14, 620, 860, 'sine']] },
  turretFire: { tones: [[0, 0.08, 0.22, 680, 210, 'sawtooth']], hiss: [[0, 0.09, 0.25, 2200, 850, 'bandpass', 2.0]] },
  grenadeThrow: { tones: [[0, 0.14, 0.22, 260, 580, 'triangle']], hiss: [[0, 0.18, 0.42, 1100, 3200, 'bandpass', 1.5]] },
  grenadeBlast: { tones: [[0, 0.42, 0.4, 140, 32, 'triangle'], [0, 0.28, 0.28, 82, 26, 'sine'], [0.03, 0.32, 0.18, 420, 160, 'sawtooth']], hiss: [[0, 0.48, 0.65, 1800, 240, 'lowpass', 0.8]] },
  dropPodImpact: { tones: [[0, 0.55, 0.42, 110, 28, 'sawtooth'], [0, 0.35, 0.3, 62, 22, 'sine']], hiss: [[0, 0.62, 0.72, 1600, 180, 'lowpass', 0.75]] },
  barrelBlast: { tones: [[0, 0.48, 0.44, 160, 30, 'triangle'], [0.02, 0.32, 0.24, 340, 90, 'sawtooth']], hiss: [[0, 0.58, 0.78, 2200, 220, 'lowpass', 0.8]] },
  lootPickup: { tones: [[0, 0.08, 0.18, 660, 987.77, 'sine'], [0.06, 0.12, 0.16, 987.77, 1318.5, 'triangle']] },
  stalkerHowl: { tones: [[0, 0.42, 0.22, 240, 520, 'sawtooth'], [0.18, 0.46, 0.18, 520, 310, 'triangle']], hiss: [[0, 0.52, 0.32, 900, 2100, 'bandpass', 2.4]] },
  raidFlank: { tones: [[0, 0.08, 0.18, 540, 880, 'triangle'], [0.09, 0.1, 0.2, 760, 1180, 'sine']], hiss: [[0, 0.12, 0.16, 1800, 3200, 'bandpass', 2.6]] },
  raidSuppress: { tones: [[0, 0.18, 0.24, 190, 130, 'sawtooth'], [0.18, 0.22, 0.24, 155, 110, 'triangle']], hiss: [[0, 0.16, 0.22, 720, 420, 'lowpass', 1.2]] },
  raidSmoke: { tones: [[0, 0.14, 0.26, 260, 92, 'triangle'], [0.06, 0.36, 0.16, 1480, 420, 'sine']], hiss: [[0.02, 0.48, 0.42, 3200, 760, 'bandpass', 1.6]] },
  coverBreak: { tones: [[0, 0.24, 0.3, 210, 56, 'sawtooth'], [0.03, 0.18, 0.22, 620, 160, 'triangle']], hiss: [[0, 0.38, 0.52, 2600, 420, 'bandpass', 1.2]] },
};

// In-station Sky Run arcade cabinet power-up, exit, and medal fanfare.
const ARCADE_CUES = {
  arcadeStart: { tones: [[0, 0.08, 0.18, 392, 392, 'square'], [0.08, 0.08, 0.18, 523.25, 523.25, 'square'], [0.16, 0.08, 0.18, 659.25, 659.25, 'square'], [0.24, 0.28, 0.22, 783.99, 1046.5, 'triangle']] },
  arcadeExit: { tones: [[0, 0.09, 0.16, 659.25, 523.25, 'triangle'], [0.09, 0.16, 0.14, 523.25, 392, 'sine']] },
  arcadeMedal: { tones: [[0, 0.12, 0.2, 523.25, 523.25, 'triangle'], [0.1, 0.12, 0.2, 659.25, 659.25, 'triangle'], [0.2, 0.14, 0.22, 783.99, 783.99, 'triangle'], [0.3, 0.45, 0.24, 1046.5, 1048, 'sine']] },
};

// Frontier wonders & orbital moonlet: prism geyser launch, obsidian monolith wake, Vespera sync.
const FRONTIER_CUES = {
  geyserLaunch: { tones: [[0, 0.42, 0.24, 150, 620, 'triangle'], [0.05, 0.46, 0.16, 392, 987.77, 'sine']], hiss: [[0, 0.56, 0.62, 520, 3400, 'bandpass', 1.1]] },
  monolithWake: { tones: [[0, 0.9, 0.3, 65.41, 130.81, 'triangle'], [0.06, 0.85, 0.2, 196, 293.66, 'sine'], [0.16, 0.95, 0.18, 392, 587.33, 'sine'], [0.28, 1.0, 0.14, 783.99, 786]], hiss: [[0, 0.7, 0.32, 320, 1600, 'bandpass', 1.5]] },
  vesperaSync: { tones: [[0, 0.75, 0.24, 220, 329.63, 'sine'], [0.1, 0.8, 0.2, 440, 659.25, 'triangle'], [0.22, 0.9, 0.18, 880, 1318.5, 'sine']], hiss: [[0, 0.6, 0.26, 900, 2800, 'bandpass', 1.8]] },
  stormWarn: { tones: [[0, 0.24, 0.2, 440, 330, 'triangle'], [0.28, 0.28, 0.2, 440, 293.66, 'triangle']], hiss: [[0, 0.5, 0.28, 600, 1800, 'bandpass', 1.3]] },
  stormThunder: { tones: [[0, 0.75, 0.36, 78, 28, 'triangle'], [0.04, 0.6, 0.22, 140, 42, 'sine']], hiss: [[0, 0.9, 0.7, 1800, 140, 'lowpass', 0.8]] },
  halcyonScan: { tones: [[0, 0.65, 0.22, 523.25, 783.99, 'sine'], [0.1, 0.75, 0.18, 659.25, 1046.5, 'triangle'], [0.2, 0.85, 0.16, 1046.5, 1568, 'sine']], hiss: [[0, 0.5, 0.24, 1400, 3800, 'bandpass', 2.0]] },
  observatorySync: { tones: [[0, 0.55, 0.2, 293.66, 440, 'triangle'], [0.12, 0.65, 0.18, 440, 587.33, 'sine'], [0.24, 0.8, 0.16, 587.33, 880, 'sine']], hiss: [[0, 0.42, 0.18, 900, 2400, 'bandpass', 1.6]] },
  slipstream: { tones: [[0, 0.24, 0.18, 440, 880, 'sine'], [0.05, 0.28, 0.14, 659.25, 1318.5, 'triangle']], hiss: [[0, 0.34, 0.42, 1200, 4200, 'bandpass', 1.8]] },
  elementalReaction: {
    tones: [
      [0, 0.32, 0.34, 155, 52, 'triangle'],
      [0.02, 0.36, 0.22, 523.25, 783.99, 'sine'],
      [0.06, 0.44, 0.18, 1046.5, 1567.98, 'triangle'],
    ],
    hiss: [[0, 0.38, 0.52, 2400, 420, 'bandpass', 1.4]],
  },
  ricochet: {
    tones: [
      [0, 0.14, 0.22, 1240, 2180, 'triangle'],
      [0.03, 0.18, 0.15, 1760, 1320, 'sine'],
    ],
    hiss: [[0, 0.11, 0.26, 3200, 1600, 'bandpass', 2.6]],
  },
  modFit: {
    tones: [
      [0, 0.12, 0.18, 392, 587.33, 'triangle'],
      [0.07, 0.22, 0.2, 587.33, 880, 'sine'],
    ],
    hiss: [[0, 0.09, 0.18, 1800, 2900, 'bandpass', 2.2]],
  },
  shipModCraft: {
    tones: [
      [0, 0.1, 0.22, 330, 494, 'triangle'],
      [0.09, 0.12, 0.2, 494, 659.25, 'sine'],
      [0.19, 0.34, 0.22, 659.25, 987.77, 'sine'],
    ],
    hiss: [[0, 0.22, 0.32, 1600, 3400, 'bandpass', 2.0]],
  },
  shipModFit: {
    tones: [
      [0, 0.09, 0.18, 440, 659.25, 'triangle'],
      [0.06, 0.2, 0.18, 659.25, 987.77, 'sine'],
    ],
    hiss: [[0, 0.11, 0.22, 2200, 3200, 'bandpass', 2.4]],
  },
  shipVent: {
    tones: [
      [0, 0.18, 0.22, 640, 240, 'triangle'],
      [0.08, 0.32, 0.2, 523.25, 1046.5, 'sine'],
    ],
    hiss: [[0, 0.42, 0.62, 3800, 900, 'bandpass', 1.4]],
  },
  shipScatter: {
    tones: [
      [0, 0.11, 0.26, 480, 140, 'sawtooth'],
      [0.015, 0.1, 0.18, 760, 260, 'triangle'],
    ],
    hiss: [[0, 0.12, 0.34, 2400, 720, 'bandpass', 1.7]],
  },
  shipTachyon: {
    tones: [
      [0, 0.14, 0.24, 1520, 420, 'sawtooth'],
      [0.01, 0.18, 0.18, 2240, 1180, 'sine'],
    ],
    hiss: [[0, 0.14, 0.3, 4200, 1400, 'bandpass', 2.6]],
  },
  shipCryoShatter: {
    tones: [
      [0, 0.18, 0.28, 1760, 880, 'triangle'],
      [0.04, 0.32, 0.22, 1318.5, 2093, 'sine'],
      [0.09, 0.38, 0.2, 1046.5, 1568, 'sine'],
    ],
    hiss: [[0, 0.28, 0.46, 4800, 1900, 'bandpass', 2.2]],
  },
  shipAegisNova: {
    tones: [
      [0, 0.34, 0.32, 180, 62, 'triangle'],
      [0.03, 0.38, 0.22, 392, 783.99, 'sine'],
      [0.08, 0.45, 0.18, 783.99, 1174.66, 'sine'],
    ],
    hiss: [[0, 0.36, 0.48, 1400, 3600, 'bandpass', 1.5]],
  },
  frigateShieldBreak: {
    tones: [
      [0, 0.4, 0.36, 420, 78, 'sawtooth'],
      [0.05, 0.38, 0.24, 1174.66, 587.33, 'triangle'],
      [0.12, 0.46, 0.2, 880, 440, 'sine'],
    ],
    hiss: [[0, 0.48, 0.64, 3400, 480, 'bandpass', 1.3]],
  },
  sniperLock: {
    tones: [
      [0, 0.12, 0.2, 980, 1480, 'triangle'],
      [0.14, 0.14, 0.22, 1480, 1960, 'sine'],
    ],
  },
  volatileBoom: {
    tones: [
      [0, 0.56, 0.44, 128, 28, 'triangle'],
      [0, 0.4, 0.32, 74, 22, 'sine'],
      [0.06, 0.44, 0.2, 360, 120, 'sawtooth'],
    ],
    hiss: [[0, 0.66, 0.78, 2400, 190, 'lowpass', 0.78]],
  },
  boostRing: {
    tones: [
      [0, 0.22, 0.2, 392, 587.33, 'sine'],
      [0.06, 0.28, 0.18, 587.33, 880, 'triangle'],
      [0.12, 0.38, 0.18, 880, 1318.5, 'sine'],
    ],
    hiss: [[0, 0.32, 0.42, 1200, 4400, 'bandpass', 1.6]],
  },
  aegisDeflect: {
    tones: [
      [0, 0.16, 0.28, 1180, 1940, 'triangle'],
      [0.02, 0.22, 0.2, 2360, 1480, 'sine'],
    ],
    hiss: [[0, 0.14, 0.34, 3400, 1600, 'bandpass', 2.8]],
  },
  aegisBreak: {
    tones: [
      [0, 0.34, 0.36, 1560, 260, 'sawtooth'],
      [0.03, 0.42, 0.26, 987.77, 196, 'triangle'],
      [0.07, 0.48, 0.22, 1975.5, 523.25, 'sine'],
    ],
    hiss: [[0, 0.44, 0.62, 3200, 460, 'bandpass', 1.6]],
  },
  reflexSurge: {
    tones: [
      [0, 0.42, 0.34, 240, 58, 'sine'],
      [0.02, 0.48, 0.22, 440, 880, 'triangle'],
      [0.08, 0.56, 0.18, 880, 1318.5, 'sine'],
    ],
    hiss: [[0, 0.46, 0.44, 2400, 420, 'lowpass', 1.2]],
  },
  visorTag: {
    tones: [
      [0, 0.08, 0.2, 1174.66, 1174.66, 'sine'],
      [0.065, 0.14, 0.22, 1760, 1760, 'triangle'],
    ],
    hiss: [[0, 0.09, 0.18, 2800, 3800, 'bandpass', 2.6]],
  },
  speederVent: {
    tones: [
      [0, 0.16, 0.22, 720, 280, 'triangle'],
      [0.06, 0.3, 0.2, 587.33, 1174.66, 'sine'],
    ],
    hiss: [[0, 0.38, 0.58, 3600, 920, 'bandpass', 1.5]],
  },
  driftShockwave: {
    tones: [
      [0, 0.36, 0.36, 165, 42, 'triangle'],
      [0.03, 0.32, 0.22, 420, 920, 'sawtooth'],
    ],
    hiss: [[0, 0.4, 0.56, 2200, 420, 'bandpass', 1.2]],
  },
  slideRam: {
    tones: [
      [0, 0.24, 0.36, 148, 44, 'triangle'],
      [0.02, 0.18, 0.24, 520, 190, 'sawtooth'],
    ],
    hiss: [[0, 0.26, 0.46, 2100, 540, 'bandpass', 1.5]],
  },
  stormStrike: {
    tones: [
      [0, 0.46, 0.38, 128, 34, 'sawtooth'],
      [0.015, 0.34, 0.24, 1480, 340, 'triangle'],
    ],
    hiss: [[0, 0.52, 0.72, 3400, 240, 'lowpass', 0.9]],
  },
  breachShock: {
    tones: [
      [0, 0.14, 0.24, 1520, 420, 'sawtooth'],
      [0.04, 0.22, 0.22, 190, 62, 'triangle'],
      [0.08, 0.18, 0.16, 2240, 880, 'sine'],
    ],
    hiss: [[0, 0.18, 0.34, 3200, 900, 'bandpass', 1.8]],
  },
  breachReboot: {
    tones: [
      [0, 0.22, 0.2, 980, 310, 'sine'],
      [0.05, 0.26, 0.16, 1480, 740, 'triangle'],
      [0.12, 0.24, 0.12, 520, 1040, 'sine'],
    ],
    hiss: [[0, 0.14, 0.16, 1800, 420, 'bandpass', 2.4]],
  },
  breachMeltdown: {
    tones: [
      [0, 0.3, 0.26, 220, 68, 'sawtooth'],
      [0.04, 0.34, 0.22, 440, 165, 'triangle'],
      [0.1, 0.26, 0.16, 880, 520, 'sine'],
    ],
    hiss: [[0, 0.34, 0.42, 2400, 360, 'lowpass', 1.1]],
  },
  patrolSonar: {
    tones: [
      [0, 0.16, 0.18, 660, 880, 'sine'],
      [0.05, 0.18, 0.1, 1320, 1180, 'triangle'],
    ],
    hiss: [[0, 0.08, 0.08, 2200, 1400, 'bandpass', 2.8]],
  },
  patrolAlert: {
    tones: [
      [0, 0.18, 0.28, 740, 1110, 'sawtooth'],
      [0.14, 0.24, 0.26, 880, 1320, 'sawtooth'],
      [0.02, 0.34, 0.2, 220, 165, 'triangle'],
    ],
    hiss: [[0, 0.22, 0.24, 2800, 900, 'bandpass', 1.8]],
  },
  patrolDestroy: {
    tones: [
      [0, 0.26, 0.34, 180, 48, 'sawtooth'],
      [0.02, 0.22, 0.24, 1240, 260, 'triangle'],
      [0.07, 0.28, 0.16, 620, 190, 'sine'],
    ],
    hiss: [[0, 0.36, 0.56, 3200, 420, 'lowpass', 1.0]],
  },
  wingmanZap: {
    tones: [
      [0, 0.12, 0.18, 1760, 620, 'triangle'],
      [0.03, 0.15, 0.12, 2480, 1240, 'sine'],
    ],
    hiss: [[0, 0.1, 0.22, 3600, 1400, 'bandpass', 2.0]],
  },
  wingmanHeal: {
    tones: [
      [0, 0.34, 0.16, 523.25, 659.25, 'sine'],
      [0.07, 0.36, 0.15, 659.25, 783.99, 'sine'],
      [0.14, 0.4, 0.14, 783.99, 1046.5, 'triangle'],
    ],
  },
  choirGate: {
    tones: [
      [0, 0.48, 0.22, 293.66, 440.0, 'triangle'],
      [0.06, 0.52, 0.2, 440.0, 659.25, 'sine'],
      [0.13, 0.55, 0.18, 659.25, 880.0, 'sine'],
    ],
    hiss: [[0, 0.42, 0.32, 950, 2900, 'bandpass', 1.3]],
  },
  flowOverdrive: {
    tones: [
      [0, 0.32, 0.18, 440, 880, 'triangle'],
      [0.05, 0.36, 0.16, 659.25, 1318.5, 'sine'],
      [0.1, 0.38, 0.14, 880, 1760, 'sine'],
    ],
  },
  kiteRoll: {
    tones: [
      [0, 0.24, 0.16, 320, 640, 'triangle'],
      [0.06, 0.22, 0.12, 640, 280, 'sine'],
    ],
    hiss: [[0, 0.26, 0.36, 780, 2600, 'bandpass', 1.5]],
  },
  shieldReady: {
    tones: [
      [0, 0.16, 0.13, 659.25, 659.25, 'sine'],
      [0.08, 0.22, 0.15, 987.77, 987.77, 'sine'],
    ],
  },
  ventLatch: {
    tones: [
      [0, 0.055, 0.24, 1420, 620, 'triangle'],
      [0.032, 0.075, 0.2, 880, 460, 'square'],
    ],
    hiss: [[0, 0.06, 0.28, 3400, 1600, 'bandpass', 2.6]],
  },
  ventHiss: {
    tones: [
      [0, 0.3, 0.11, 520, 260, 'sine'],
      [0.04, 0.26, 0.09, 1240, 720, 'triangle'],
    ],
    hiss: [[0, 0.34, 0.56, 3800, 1150, 'bandpass', 1.5]],
  },
  ventSnap: {
    tones: [
      [0, 0.08, 0.3, 210, 82, 'triangle'],
      [0.018, 0.12, 0.22, 740, 1180, 'sine'],
      [0.06, 0.24, 0.16, 880, 1318.5, 'sine'],
    ],
    hiss: [[0, 0.09, 0.34, 2600, 900, 'bandpass', 2.1]],
  },
  meleeSwing: {
    tones: [
      [0, 0.16, 0.22, 240, 110, 'triangle'],
      [0.03, 0.14, 0.14, 480, 220, 'sine'],
    ],
    hiss: [[0, 0.19, 0.42, 1600, 480, 'bandpass', 1.4]],
  },
  meleeHit: {
    tones: [
      [0, 0.22, 0.38, 158, 46, 'triangle'],
      [0.015, 0.16, 0.24, 580, 185, 'sawtooth'],
    ],
    hiss: [[0, 0.2, 0.48, 2200, 520, 'bandpass', 1.5]],
  },
  counterParry: {
    tones: [
      [0, 0.28, 0.36, 196, 62, 'triangle'],
      [0.01, 0.24, 0.3, 1318.5, 987.77, 'sawtooth'],
      [0.04, 0.42, 0.24, 659.25, 1318.5, 'sine'],
      [0.09, 0.46, 0.2, 987.77, 1975.53, 'triangle'],
    ],
    hiss: [[0, 0.34, 0.56, 3600, 820, 'bandpass', 1.7]],
  },
  skillSupernova: {
    tones: [
      [0, 0.62, 0.42, 160, 38, 'triangle'],
      [0.02, 0.56, 0.28, 392, 783.99, 'sawtooth'],
      [0.08, 0.68, 0.22, 783.99, 1174.66, 'sine'],
    ],
    hiss: [[0, 0.66, 0.72, 2600, 260, 'lowpass', 0.9]],
  },
  skillChrono: {
    tones: [
      [0, 0.54, 0.34, 880, 140, 'sine'],
      [0.04, 0.62, 0.22, 1318.5, 440, 'triangle'],
      [0.14, 0.58, 0.16, 523.25, 1046.5, 'sine'],
    ],
    hiss: [[0, 0.52, 0.46, 3600, 380, 'bandpass', 1.6]],
  },
  skillSingularity: {
    tones: [
      [0, 0.64, 0.36, 92, 196, 'sawtooth'],
      [0.05, 0.58, 0.24, 349.23, 174.61, 'triangle'],
      [0.12, 0.66, 0.2, 698.46, 1046.5, 'sine'],
    ],
    hiss: [[0, 0.6, 0.54, 1800, 480, 'bandpass', 1.9]],
  },
  riftStart: {
    tones: [
      [0, 0.36, 0.22, 349.23, 523.25, 'triangle'],
      [0.08, 0.42, 0.2, 523.25, 783.99, 'sine'],
      [0.16, 0.52, 0.18, 783.99, 1174.66, 'sine'],
    ],
    hiss: [[0, 0.46, 0.38, 1200, 3800, 'bandpass', 1.7]],
  },
  riftShard: {
    tones: [
      [0, 0.16, 0.2, 659.25, 987.77, 'sine'],
      [0.05, 0.22, 0.18, 987.77, 1318.5, 'triangle'],
    ],
    hiss: [[0, 0.14, 0.24, 2400, 4400, 'bandpass', 2.4]],
  },
  riftComplete: {
    tones: [
      [0, 0.48, 0.26, 261.63, 392, 'triangle'],
      [0.08, 0.56, 0.22, 523.25, 783.99, 'sine'],
      [0.18, 0.68, 0.22, 783.99, 1046.5, 'sine'],
      [0.28, 0.82, 0.2, 1046.5, 1567.98, 'triangle'],
    ],
    hiss: [[0, 0.6, 0.44, 1400, 4200, 'bandpass', 1.6]],
  },
  bountyComplete: {
    tones: [
      [0, 0.12, 0.2, 523.25, 523.25, 'triangle'],
      [0.09, 0.14, 0.2, 659.25, 659.25, 'triangle'],
      [0.18, 0.16, 0.22, 783.99, 783.99, 'sine'],
      [0.28, 0.42, 0.24, 1046.5, 1048, 'sine'],
    ],
  },
  shipEmp: {
    tones: [
      [0, 0.52, 0.4, 220, 48, 'sawtooth'],
      [0.02, 0.46, 0.28, 1240, 290, 'triangle'],
      [0.09, 0.58, 0.2, 659.25, 1318.5, 'sine'],
    ],
    hiss: [[0, 0.56, 0.68, 3400, 320, 'bandpass', 1.3]],
  },
  polarity: {
    tones: [
      [0, 0.18, 0.2, 587.33, 880, 'triangle'],
      [0.04, 0.24, 0.16, 880, 1174.66, 'sine'],
    ],
    hiss: [[0, 0.22, 0.3, 1600, 3600, 'bandpass', 2.0]],
  },
  tempestArc: {
    tones: [
      [0, 0.14, 0.26, 2240, 680, 'sawtooth'],
      [0.03, 0.19, 0.22, 1680, 920, 'triangle'],
    ],
    hiss: [[0, 0.2, 0.42, 4800, 1200, 'bandpass', 2.2]],
  },
  cyberEquip: {
    tones: [
      [0, 0.12, 0.28, 160, 88, 'triangle'],
      [0.06, 0.24, 0.22, 523.25, 783.99, 'sine'],
      [0.14, 0.3, 0.2, 783.99, 1046.5, 'sine'],
    ],
    hiss: [[0, 0.15, 0.28, 2800, 900, 'bandpass', 1.9]],
  },
  kerenzikov: {
    tones: [
      [0, 0.48, 0.32, 320, 74, 'sine'],
      [0.04, 0.42, 0.18, 1480, 620, 'triangle'],
    ],
    hiss: [[0, 0.38, 0.36, 3600, 420, 'bandpass', 1.4]],
  },
  phaseCloak: {
    tones: [
      [0, 0.32, 0.2, 740, 1480, 'sine'],
      [0.05, 0.36, 0.16, 1110, 555, 'triangle'],
    ],
    hiss: [[0, 0.3, 0.34, 1800, 4600, 'bandpass', 2.3]],
  },
  doubleJump: {
    tones: [
      [0, 0.16, 0.28, 210, 490, 'triangle'],
      [0.02, 0.2, 0.18, 490, 840, 'sine'],
    ],
    hiss: [[0, 0.18, 0.4, 1400, 3400, 'bandpass', 1.6]],
  },
  freighterPodCrack: {
    tones: [
      [0, 0.24, 0.34, 190, 54, 'sawtooth'],
      [0.08, 0.32, 0.22, 659.25, 987.77, 'sine'],
    ],
    hiss: [[0, 0.3, 0.5, 2600, 540, 'bandpass', 1.3]],
  },
  astralJelly: {
    tones: [
      [0, 0.65, 0.24, 329.63, 493.88, 'sine'],
      [0.09, 0.72, 0.22, 493.88, 739.99, 'sine'],
      [0.18, 0.85, 0.18, 659.25, 987.77, 'triangle'],
    ],
  },
  wormholeJump: {
    tones: [
      [0, 0.62, 0.38, 128, 46, 'sawtooth'],
      [0.05, 0.56, 0.24, 380, 1240, 'triangle'],
      [0.16, 0.72, 0.2, 880, 1760, 'sine'],
    ],
    hiss: [[0, 0.64, 0.62, 640, 4200, 'bandpass', 1.5]],
  },
  evaSurge: {
    tones: [[0, 0.24, 0.22, 260, 520, 'triangle']],
    hiss: [[0, 0.32, 0.48, 2200, 4800, 'bandpass', 1.7]],
  },
  evaReel: {
    tones: [
      [0, 0.1, 0.18, 620, 880, 'triangle'],
      [0.08, 0.12, 0.16, 740, 1020, 'triangle'],
    ],
    hiss: [[0, 0.16, 0.22, 1800, 2600, 'bandpass', 2.4]],
  },
  gravityWell: {
    tones: [
      [0, 0.34, 0.28, 142, 84, 'sine'],
      [0.04, 0.36, 0.18, 420, 640, 'triangle'],
    ],
    hiss: [[0, 0.28, 0.3, 900, 2400, 'bandpass', 1.8]],
  },
  mirvSplit: {
    tones: [
      [0, 0.18, 0.34, 240, 74, 'sawtooth'],
      [0.05, 0.2, 0.22, 480, 920, 'triangle'],
      [0.11, 0.24, 0.2, 660, 1180, 'sine'],
    ],
    hiss: [[0, 0.26, 0.56, 2800, 680, 'bandpass', 1.4]],
  },
  stasisDeploy: {
    tones: [
      [0, 0.48, 0.28, 185, 92, 'sine'],
      [0.04, 0.52, 0.22, 880, 1320, 'triangle'],
      [0.12, 0.62, 0.18, 1320, 1760, 'sine'],
    ],
    hiss: [[0, 0.44, 0.42, 3400, 1400, 'bandpass', 2.4]],
  },
  seekerLaunch: {
    tones: [
      [0, 0.16, 0.22, 520, 980, 'triangle'],
      [0.06, 0.16, 0.22, 640, 1180, 'triangle'],
      [0.12, 0.18, 0.22, 780, 1420, 'sine'],
    ],
    hiss: [[0, 0.24, 0.32, 1900, 4200, 'bandpass', 2.0]],
  },
  seekerImpact: {
    tones: [
      [0, 0.28, 0.34, 168, 56, 'sawtooth'],
      [0.04, 0.32, 0.24, 587.33, 880, 'sine'],
    ],
    hiss: [[0, 0.24, 0.46, 2100, 480, 'bandpass', 1.5]],
  },
  railLatch: {
    tones: [
      [0, 0.16, 0.28, 280, 620, 'triangle'],
      [0.03, 0.26, 0.22, 528, 792, 'sine'],
    ],
    hiss: [[0, 0.22, 0.36, 1600, 3800, 'bandpass', 2.2]],
  },
  railLaunch: {
    tones: [
      [0, 0.22, 0.3, 330, 740, 'triangle'],
      [0.05, 0.34, 0.24, 659.25, 1174.66, 'sine'],
    ],
    hiss: [[0, 0.3, 0.44, 1200, 4400, 'bandpass', 1.6]],
  },
  railFinish: {
    tones: [
      [0, 0.36, 0.24, 523.25, 659.25, 'sine'],
      [0.09, 0.42, 0.22, 659.25, 783.99, 'triangle'],
      [0.18, 0.56, 0.2, 783.99, 1046.5, 'sine'],
    ],
  },
  slipstreamRing: {
    tones: [
      [0, 0.26, 0.26, 440, 880, 'sine'],
      [0.06, 0.34, 0.22, 659.25, 1318.5, 'triangle'],
    ],
    hiss: [[0, 0.32, 0.44, 1400, 4800, 'bandpass', 1.8]],
  },
  prismLock: {
    tones: [
      [0, 0.24, 0.24, 528, 792, 'sine'],
      [0.05, 0.3, 0.2, 792, 1056, 'triangle'],
    ],
    hiss: [[0, 0.22, 0.28, 2200, 4200, 'bandpass', 2.2]],
  },
  mantisSlash: {
    tones: [
      [0, 0.14, 0.32, 680, 1420, 'sawtooth'],
      [0.04, 0.2, 0.26, 980, 320, 'triangle'],
    ],
    hiss: [[0, 0.22, 0.5, 3600, 950, 'bandpass', 2.6]],
  },
  monowireWhip: {
    tones: [
      [0, 0.24, 0.28, 220, 880, 'sawtooth'],
      [0.05, 0.3, 0.24, 1180, 440, 'sine'],
    ],
    hiss: [[0, 0.28, 0.44, 2800, 5200, 'bandpass', 3.0]],
  },
  aetherLift: {
    tones: [
      [0, 0.34, 0.24, 293.66, 587.33, 'sine'],
      [0.08, 0.42, 0.2, 440, 880, 'triangle'],
    ],
    hiss: [[0, 0.38, 0.34, 900, 3200, 'bandpass', 1.6]],
  },
  aetherBeacon: {
    tones: [
      [0, 0.44, 0.24, 392, 523.25, 'sine'],
      [0.1, 0.52, 0.22, 523.25, 659.25, 'triangle'],
      [0.2, 0.66, 0.2, 659.25, 1046.5, 'sine'],
    ],
  },
  glacierShatter: {
    tones: [
      [0, 0.2, 0.3, 1480, 620, 'triangle'],
      [0.04, 0.28, 0.26, 2217, 987.77, 'sine'],
    ],
    hiss: [[0, 0.26, 0.48, 4200, 1400, 'highpass', 1.4]],
  },
  eclipsePulse: {
    tones: [
      [0, 0.26, 0.3, 146.83, 68, 'sawtooth'],
      [0.04, 0.34, 0.22, 440, 659.25, 'sine'],
    ],
    hiss: [[0, 0.26, 0.36, 1600, 420, 'bandpass', 2.0]],
  },
  wingmanEcho: {
    tones: [
      [0, 0.22, 0.24, 587.33, 880, 'sine'],
      [0.06, 0.28, 0.2, 880, 1318.5, 'triangle'],
    ],
  },
  exocraftMod: {
    tones: [
      [0, 0.18, 0.26, 330, 523.25, 'triangle'],
      [0.07, 0.28, 0.22, 523.25, 783.99, 'sine'],
    ],
  },
  reactionThermal: {
    tones: [
      [0, 0.34, 0.36, 170, 48, 'triangle'],
      [0.02, 0.32, 0.24, 880, 440, 'sawtooth'],
      [0.07, 0.38, 0.2, 1318.5, 659.25, 'sine'],
    ],
    hiss: [[0, 0.42, 0.58, 2800, 380, 'bandpass', 1.3]],
  },
  reactionSuperconduct: {
    tones: [
      [0, 0.18, 0.3, 1975.5, 783.99, 'sawtooth'],
      [0.03, 0.28, 0.24, 1567.98, 2637.0, 'triangle'],
      [0.08, 0.34, 0.18, 1046.5, 1760.0, 'sine'],
    ],
    hiss: [[0, 0.28, 0.48, 4600, 1400, 'bandpass', 2.4]],
  },
  reactionSingularity: {
    tones: [
      [0, 0.44, 0.36, 98, 42, 'sine'],
      [0.03, 0.46, 0.26, 329.63, 146.83, 'sawtooth'],
      [0.09, 0.52, 0.2, 587.33, 293.66, 'triangle'],
    ],
    hiss: [[0, 0.46, 0.42, 1800, 260, 'lowpass', 1.0]],
  },
  reactionOverload: {
    tones: [
      [0, 0.28, 0.34, 220, 65, 'triangle'],
      [0.02, 0.3, 0.26, 659.25, 1318.5, 'sawtooth'],
      [0.07, 0.4, 0.22, 1046.5, 2093.0, 'sine'],
    ],
    hiss: [[0, 0.36, 0.52, 3200, 620, 'bandpass', 1.8]],
  },
  reactionFracture: {
    tones: [
      [0, 0.32, 0.34, 138.59, 55.0, 'triangle'],
      [0.03, 0.28, 0.26, 2093.0, 880.0, 'triangle'],
      [0.08, 0.42, 0.22, 1480.0, 587.33, 'sine'],
    ],
    hiss: [[0, 0.38, 0.5, 4400, 960, 'highpass', 1.6]],
  },
  reactionPlasmaArc: {
    tones: [
      [0, 0.24, 0.34, 260, 110, 'sawtooth'],
      [0.02, 0.3, 0.26, 783.99, 1567.98, 'sawtooth'],
      [0.06, 0.38, 0.22, 1174.66, 2349.32, 'sine'],
    ],
    hiss: [[0, 0.32, 0.48, 3600, 1100, 'bandpass', 2.2]],
  },
  breachHijack: {
    tones: [
      [0, 0.16, 0.26, 880, 310, 'sawtooth'],
      [0.07, 0.22, 0.24, 370, 987.77, 'square'],
      [0.14, 0.34, 0.22, 1174.66, 587.33, 'triangle'],
    ],
    hiss: [[0, 0.26, 0.38, 3000, 800, 'bandpass', 2.4]],
  },
  breachPing: {
    tones: [
      [0, 0.22, 0.22, 659.25, 987.77, 'sine'],
      [0.08, 0.32, 0.2, 987.77, 1480.0, 'triangle'],
      [0.16, 0.4, 0.16, 1480.0, 1975.5, 'sine'],
    ],
    hiss: [[0, 0.24, 0.24, 2400, 4800, 'bandpass', 2.6]],
  },
  loadoutSwap: {
    tones: [
      [0, 0.08, 0.2, 440, 659.25, 'triangle'],
      [0.06, 0.14, 0.22, 659.25, 880, 'sine'],
      [0.13, 0.22, 0.18, 880, 1174.66, 'sine'],
    ],
    hiss: [[0, 0.1, 0.18, 2200, 3400, 'bandpass', 2.4]],
  },
  vaultPylon: {
    tones: [
      [0, 0.24, 0.26, 392.0, 587.33, 'triangle'],
      [0.06, 0.34, 0.22, 587.33, 880.0, 'sine'],
    ],
    hiss: [[0, 0.28, 0.36, 1800, 3800, 'bandpass', 2.0]],
  },
  vaultUnseal: {
    tones: [
      [0, 0.55, 0.32, 130.81, 196.0, 'triangle'],
      [0.08, 0.6, 0.24, 392.0, 587.33, 'sine'],
      [0.18, 0.72, 0.22, 587.33, 880.0, 'sine'],
      [0.3, 0.85, 0.2, 880.0, 1318.5, 'triangle'],
    ],
    hiss: [[0, 0.62, 0.44, 1200, 3600, 'bandpass', 1.4]],
  },
  vaultOvercharge: {
    tones: [
      [0, 0.28, 0.22, 523.25, 783.99, 'sine'],
      [0.08, 0.36, 0.2, 783.99, 1046.5, 'triangle'],
    ],
  },
  anomalyBeacon: {
    tones: [
      [0, 0.36, 0.24, 440.0, 659.25, 'sine'],
      [0.1, 0.44, 0.22, 659.25, 987.77, 'triangle'],
      [0.2, 0.54, 0.18, 987.77, 1318.5, 'sine'],
    ],
    hiss: [[0, 0.3, 0.28, 1600, 3800, 'bandpass', 2.0]],
  },
  resonanceChord: {
    tones: [
      [0, 0.24, 0.22, 523.25, 659.25, 'sine'],
      [0.05, 0.3, 0.2, 659.25, 783.99, 'triangle'],
      [0.1, 0.38, 0.18, 783.99, 1046.5, 'sine'],
    ],
  },
  resonanceBreak: {
    tones: [
      [0, 0.18, 0.24, 392.0, 220.0, 'sawtooth'],
      [0.04, 0.22, 0.18, 293.66, 146.83, 'triangle'],
    ],
  },
  freighterCore: {
    tones: [
      [0, 0.72, 0.44, 118.0, 24.0, 'sawtooth'],
      [0.04, 0.62, 0.3, 392.0, 82.0, 'triangle'],
      [0.14, 0.78, 0.22, 783.99, 1567.98, 'sine'],
    ],
    hiss: [[0, 0.84, 0.72, 2600, 140, 'lowpass', 0.85]],
  },
  dispatchJammer: {
    tones: [
      [0, 0.22, 0.3, 980.0, 240.0, 'sawtooth'],
      [0.05, 0.28, 0.22, 659.25, 1318.5, 'triangle'],
    ],
    hiss: [[0, 0.26, 0.44, 3200, 620, 'bandpass', 1.8]],
  },
  dispatchStabilize: {
    tones: [
      [0, 0.34, 0.2, 392.0, 587.33, 'sine'],
      [0.09, 0.42, 0.2, 587.33, 880.0, 'triangle'],
      [0.2, 0.54, 0.2, 880.0, 1318.5, 'sine'],
    ],
    hiss: [[0, 0.38, 0.3, 1400, 3600, 'bandpass', 1.8]],
  },
  doorSlide: {
    tones: [
      [0, 0.14, 0.16, 220.0, 310.0, 'triangle'],
    ],
    hiss: [[0, 0.24, 0.32, 1800, 720, 'bandpass', 2.2]],
  },
  teleporterWarp: {
    tones: [
      [0, 0.48, 0.3, 196.0, 587.33, 'triangle'],
      [0.06, 0.54, 0.22, 587.33, 1174.66, 'sine'],
      [0.14, 0.64, 0.2, 880.0, 1760.0, 'sine'],
    ],
    hiss: [[0, 0.52, 0.44, 900, 4200, 'bandpass', 1.6]],
  },
  siloCollect: {
    tones: [
      [0, 0.14, 0.2, 440.0, 659.25, 'triangle'],
      [0.08, 0.22, 0.2, 659.25, 880.0, 'sine'],
    ],
    hiss: [[0, 0.18, 0.24, 2200, 960, 'bandpass', 2.0]],
  },
  glimmerBond: {
    tones: [
      [0, 0.22, 0.2, 523.25, 659.25, 'sine'],
      [0.09, 0.28, 0.2, 659.25, 783.99, 'triangle'],
      [0.19, 0.34, 0.2, 783.99, 1046.5, 'sine'],
      [0.3, 0.5, 0.22, 1046.5, 1318.5, 'sine'],
    ],
  },
  glimmerChirp: {
    tones: [
      [0, 0.1, 0.18, 1174.66, 1567.98, 'sine'],
      [0.07, 0.14, 0.16, 1567.98, 1318.5, 'triangle'],
    ],
  },
  glimmerPet: {
    tones: [
      [0, 0.18, 0.18, 659.25, 987.77, 'sine'],
      [0.08, 0.24, 0.18, 987.77, 1318.5, 'sine'],
      [0.17, 0.32, 0.18, 1318.5, 1567.98, 'triangle'],
    ],
  },
  relicDrop: {
    tones: [
      [0, 0.32, 0.24, 293.66, 440.0, 'triangle'],
      [0.08, 0.42, 0.22, 587.33, 880.0, 'sine'],
      [0.18, 0.58, 0.22, 880.0, 1760.0, 'sine'],
    ],
    hiss: [[0, 0.44, 0.34, 1600, 4400, 'bandpass', 1.8]],
  },
  relicEquip: {
    tones: [
      [0, 0.12, 0.22, 330.0, 493.88, 'triangle'],
      [0.07, 0.22, 0.22, 659.25, 987.77, 'sine'],
    ],
    hiss: [[0, 0.12, 0.2, 2400, 1200, 'bandpass', 2.4]],
  },
  mutatorToggle: {
    tones: [
      [0, 0.08, 0.18, 520.0, 780.0, 'triangle'],
    ],
    hiss: [[0, 0.06, 0.18, 2800, 1600, 'bandpass', 2.6]],
  },
  skyApertureStart: {
    tones: [
      [0, 0.28, 0.24, 349.23, 523.25, 'triangle'],
      [0.08, 0.36, 0.2, 523.25, 783.99, 'sine'],
    ],
    hiss: [[0, 0.26, 0.28, 1600, 3200, 'bandpass', 2.0]],
  },
  skyApertureLock: {
    tones: [
      [0, 0.14, 0.22, 783.99, 1046.5, 'triangle'],
      [0.05, 0.24, 0.2, 1046.5, 1567.98, 'sine'],
    ],
  },
  skyCarveStart: {
    tones: [
      [0, 0.26, 0.22, 392.0, 587.33, 'sine'],
      [0.08, 0.34, 0.2, 587.33, 880.0, 'triangle'],
    ],
    hiss: [[0, 0.24, 0.22, 1200, 2800, 'bandpass', 2.2]],
  },
  skyCarveFlow: {
    tones: [
      [0, 0.16, 0.22, 659.25, 987.77, 'sine'],
      [0.05, 0.24, 0.18, 987.77, 1318.5, 'triangle'],
    ],
  },
  skyOverburnStart: {
    tones: [
      [0, 0.3, 0.26, 130.81, 261.63, 'sawtooth'],
      [0.07, 0.32, 0.2, 329.63, 493.88, 'triangle'],
    ],
    hiss: [[0, 0.32, 0.34, 600, 2400, 'bandpass', 1.6]],
  },
  skyOverburnVent: {
    tones: [
      [0, 0.16, 0.24, 880.0, 1318.5, 'triangle'],
      [0.05, 0.22, 0.2, 440.0, 659.25, 'sine'],
    ],
    hiss: [[0, 0.2, 0.32, 3200, 900, 'bandpass', 1.8]],
  },
  skyCountdownTick: {
    tones: [
      [0, 0.11, 0.24, 660.0, 660.0, 'triangle'],
    ],
  },
  skyCountdownGo: {
    tones: [
      [0, 0.18, 0.28, 880.0, 1318.5, 'triangle'],
      [0.04, 0.3, 0.24, 1318.5, 1760.0, 'sine'],
    ],
    hiss: [[0, 0.28, 0.26, 1100, 3400, 'bandpass', 1.8]],
  },
  executionSlash: {
    tones: [
      [0, 0.14, 0.34, 120.0, 48.0, 'sawtooth'],
      [0.03, 0.22, 0.28, 520.0, 1280.0, 'triangle'],
      [0.1, 0.36, 0.24, 880.0, 1760.0, 'sine'],
    ],
    hiss: [[0, 0.24, 0.38, 3600, 900, 'bandpass', 1.4]],
  },
  killConfirm: {
    tones: [
      [0, 0.08, 0.22, 1174.66, 1567.98, 'sine'],
      [0.04, 0.14, 0.18, 1760.0, 2093.0, 'triangle'],
    ],
  },
  shieldBreak: {
    tones: [
      [0, 0.24, 0.32, 920.0, 180.0, 'sawtooth'],
      [0.04, 0.3, 0.26, 1680.0, 420.0, 'triangle'],
    ],
    hiss: [[0, 0.32, 0.42, 4200, 680, 'bandpass', 1.3]],
  },
  wantedEscalate: {
    tones: [
      [0, 0.16, 0.26, 440.0, 622.25, 'sawtooth'],
      [0.16, 0.24, 0.26, 622.25, 880.0, 'sawtooth'],
    ],
    hiss: [[0, 0.22, 0.22, 1800, 3200, 'bandpass', 2.4]],
  },
  wantedPurge: {
    tones: [
      [0, 0.28, 0.24, 392.0, 587.33, 'triangle'],
      [0.1, 0.38, 0.24, 587.33, 880.0, 'sine'],
      [0.22, 0.54, 0.22, 880.0, 1318.5, 'sine'],
    ],
  },
  colossusRoar: {
    tones: [
      [0, 0.72, 0.36, 98.0, 44.0, 'sawtooth'],
      [0.08, 0.68, 0.28, 146.83, 73.42, 'triangle'],
    ],
    hiss: [[0, 0.62, 0.36, 420, 180, 'lowpass', 1.4]],
  },
  colossusVent: {
    tones: [
      [0, 0.28, 0.3, 320.0, 96.0, 'sawtooth'],
      [0.06, 0.34, 0.24, 680.0, 1180.0, 'triangle'],
    ],
    hiss: [[0, 0.44, 0.42, 3400, 600, 'bandpass', 1.5]],
  },
  dreadnoughtHorn: {
    tones: [
      [0, 0.92, 0.38, 73.42, 55.0, 'sawtooth'],
      [0.04, 0.88, 0.3, 110.0, 82.41, 'triangle'],
      [0.14, 0.76, 0.22, 220.0, 164.81, 'sine'],
    ],
  },
  contrabandForge: {
    tones: [
      [0, 0.14, 0.24, 349.23, 523.25, 'triangle'],
      [0.08, 0.24, 0.24, 523.25, 783.99, 'sine'],
      [0.18, 0.38, 0.22, 783.99, 1174.66, 'sine'],
    ],
    hiss: [[0, 0.22, 0.24, 2400, 1200, 'bandpass', 2.2]],
  },
  styleRankUp: {
    tones: [
      [0, 0.12, 0.22, 523.25, 659.25, 'triangle'],
      [0.06, 0.22, 0.24, 659.25, 783.99, 'sine'],
      [0.12, 0.28, 0.18, 1046.5, 1318.5, 'sine'],
    ],
  },
  styleMax: {
    tones: [
      [0, 0.16, 0.26, 261.63, 523.25, 'triangle'],
      [0.05, 0.24, 0.24, 659.25, 783.99, 'sine'],
      [0.11, 0.34, 0.26, 1046.5, 1567.98, 'sine'],
      [0.18, 0.44, 0.22, 1318.5, 2093.0, 'sine'],
    ],
    hiss: [[0.04, 0.28, 0.18, 2200, 5200, 'bandpass', 2.6]],
  },
  lastStandEnter: {
    tones: [
      [0, 0.56, 0.42, 130.81, 49.0, 'sawtooth'],
      [0.04, 0.48, 0.32, 220.0, 98.0, 'triangle'],
    ],
    hiss: [[0, 0.45, 0.3, 1800, 260, 'lowpass', 1.4]],
  },
  lastStandBeat: {
    tones: [
      [0, 0.14, 0.36, 78.0, 44.0, 'sine'],
      [0.13, 0.16, 0.26, 68.0, 38.0, 'sine'],
    ],
  },
  secondWind: {
    tones: [
      [0, 0.22, 0.36, 146.83, 293.66, 'sawtooth'],
      [0.05, 0.3, 0.3, 440.0, 587.33, 'triangle'],
      [0.12, 0.42, 0.28, 587.33, 880.0, 'sine'],
      [0.2, 0.52, 0.26, 880.0, 1174.66, 'sine'],
    ],
    hiss: [[0, 0.34, 0.26, 900, 4200, 'bandpass', 1.8]],
  },
  crucibleHorn: {
    tones: [
      [0, 0.85, 0.38, 82.41, 73.42, 'sawtooth'],
      [0.06, 0.78, 0.3, 164.81, 146.83, 'triangle'],
      [0.14, 0.68, 0.22, 246.94, 220.0, 'sine'],
    ],
    hiss: [[0.04, 0.52, 0.2, 620, 1900, 'bandpass', 2.0]],
  },
  crucibleWaveClear: {
    tones: [
      [0, 0.16, 0.24, 392.0, 523.25, 'triangle'],
      [0.09, 0.22, 0.24, 523.25, 659.25, 'sine'],
      [0.18, 0.36, 0.22, 659.25, 783.99, 'sine'],
    ],
  },
  crucibleAugment: {
    tones: [
      [0, 0.14, 0.22, 440.0, 659.25, 'triangle'],
      [0.07, 0.26, 0.22, 659.25, 987.77, 'sine'],
    ],
    hiss: [[0, 0.18, 0.16, 1800, 4400, 'bandpass', 2.4]],
  },
  crucibleVictory: {
    tones: [
      [0, 0.24, 0.28, 261.63, 392.0, 'triangle'],
      [0.1, 0.32, 0.28, 392.0, 523.25, 'sine'],
      [0.2, 0.42, 0.26, 523.25, 783.99, 'sine'],
      [0.32, 0.58, 0.24, 783.99, 1046.5, 'sine'],
    ],
  },
  fleetDispatch: {
    tones: [
      [0, 0.28, 0.26, 196.0, 392.0, 'triangle'],
      [0.1, 0.36, 0.22, 392.0, 587.33, 'sine'],
    ],
    hiss: [[0.04, 0.32, 0.24, 700, 3200, 'bandpass', 1.6]],
  },
  fleetComplete: {
    tones: [
      [0, 0.16, 0.22, 523.25, 659.25, 'sine'],
      [0.09, 0.2, 0.22, 659.25, 783.99, 'sine'],
      [0.18, 0.34, 0.24, 783.99, 1046.5, 'triangle'],
    ],
  },
  masteryLevelUp: {
    tones: [
      [0, 0.2, 0.28, 293.66, 440.0, 'triangle'],
      [0.08, 0.28, 0.26, 440.0, 659.25, 'sine'],
      [0.16, 0.44, 0.26, 659.25, 880.0, 'sine'],
      [0.26, 0.54, 0.22, 880.0, 1318.5, 'sine'],
    ],
  },
  wheelOpen: {
    tones: [
      [0, 0.12, 0.18, 320.0, 540.0, 'sine'],
    ],
    hiss: [[0, 0.1, 0.12, 1600, 3200, 'bandpass', 2.4]],
  },
  wheelSelect: {
    tones: [
      [0, 0.08, 0.2, 580.0, 880.0, 'triangle'],
      [0.04, 0.12, 0.16, 880.0, 1174.66, 'sine'],
    ],
  },
  phaseShiftSolar: {
    tones: [
      [0, 0.18, 0.28, 293.66, 587.33, 'triangle'],
      [0.05, 0.26, 0.22, 440.0, 880.0, 'sine'],
    ],
    hiss: [[0, 0.18, 0.18, 900, 3400, 'bandpass', 2.2]],
  },
  phaseShiftVoid: {
    tones: [
      [0, 0.2, 0.28, 554.37, 277.18, 'triangle'],
      [0.05, 0.28, 0.22, 830.61, 415.3, 'sine'],
    ],
    hiss: [[0, 0.2, 0.18, 2600, 720, 'bandpass', 2.2]],
  },
  phaseParry: {
    tones: [
      [0, 0.14, 0.34, 440.0, 1318.5, 'sawtooth'],
      [0.05, 0.28, 0.26, 880.0, 1760.0, 'sine'],
    ],
    hiss: [[0, 0.22, 0.24, 1400, 5200, 'bandpass', 1.8]],
  },
  sanctumClaim: {
    tones: [
      [0, 0.26, 0.28, 293.66, 440.0, 'triangle'],
      [0.09, 0.34, 0.26, 440.0, 659.25, 'sine'],
      [0.18, 0.44, 0.24, 659.25, 880.0, 'sine'],
      [0.28, 0.56, 0.22, 880.0, 1318.5, 'sine'],
    ],
    hiss: [[0.04, 0.4, 0.18, 1200, 4200, 'bandpass', 2.0]],
  },
  lootDrop: {
    tones: [
      [0, 0.12, 0.2, 523.25, 783.99, 'triangle'],
      [0.06, 0.18, 0.18, 783.99, 1046.5, 'sine'],
    ],
  },
  lootMythic: {
    tones: [
      [0, 0.18, 0.3, 392.0, 587.33, 'triangle'],
      [0.06, 0.26, 0.28, 587.33, 880.0, 'sine'],
      [0.14, 0.38, 0.28, 880.0, 1174.66, 'sine'],
      [0.22, 0.52, 0.26, 1174.66, 1567.98, 'sine'],
    ],
    hiss: [[0.04, 0.36, 0.2, 1800, 5600, 'bandpass', 2.5]],
  },
  lootCollect: {
    tones: [
      [0, 0.09, 0.22, 659.25, 987.77, 'sine'],
      [0.04, 0.14, 0.18, 987.77, 1318.5, 'triangle'],
    ],
  },
  convoyAlert: {
    tones: [
      [0, 0.28, 0.3, 130.81, 196.0, 'sawtooth'],
      [0.16, 0.32, 0.28, 196.0, 146.83, 'triangle'],
    ],
    hiss: [[0, 0.25, 0.18, 500, 1400, 'bandpass', 1.8]],
  },
  convoyLock: {
    tones: [
      [0, 0.16, 0.34, 240.0, 96.0, 'sawtooth'],
      [0.05, 0.24, 0.24, 659.25, 987.77, 'triangle'],
    ],
    hiss: [[0, 0.24, 0.28, 1600, 420, 'bandpass', 1.5]],
  },
  convoyBreach: {
    tones: [
      [0, 0.36, 0.38, 110.0, 55.0, 'sawtooth'],
      [0.08, 0.32, 0.3, 392.0, 587.33, 'triangle'],
      [0.18, 0.44, 0.28, 587.33, 880.0, 'sine'],
      [0.28, 0.56, 0.26, 880.0, 1174.66, 'sine'],
    ],
    hiss: [[0, 0.46, 0.32, 1800, 320, 'lowpass', 1.4]],
  },
  fleetWarpIn: {
    tones: [
      [0, 0.42, 0.38, 72.0, 216.0, 'sawtooth'],
      [0.12, 0.46, 0.28, 220.0, 440.0, 'triangle'],
      [0.24, 0.5, 0.24, 440.0, 659.25, 'sine'],
    ],
    hiss: [[0, 0.5, 0.32, 420, 3800, 'bandpass', 1.4]],
  },
  fleetBroadside: {
    tones: [
      [0, 0.22, 0.38, 185.0, 58.0, 'sawtooth'],
      [0.04, 0.26, 0.28, 520.0, 140.0, 'triangle'],
    ],
    hiss: [[0, 0.3, 0.3, 2400, 480, 'bandpass', 1.5]],
  },
};

const HANDLERS = {
  striderCall: striderCallCue,
  striderStartle: striderStartleCue,
  skyrayCall: skyrayCallCue,
  glimmerCall: glimmerCallCue,
  leviathanSong: leviathanSongCue,
  stomp: stompCue,
  songNote: songNoteCue,
  songPad: songPadCue,
  door: doorCue,
  liftoff: liftoffCue,
  landing: landingCue,
  dock: dockCue,
  shutter: shutterCue,
  scan: scanCue,
  gate: scanCue,
  chime: chimeCue,
  alert: chimeCue,
  coreShift: chimeCue,
  flip: flipCue,
  sink: sinkCue,
  echo: echoCue,
  glide: glideCue,
  static: staticCue,
  fray: frayCue,
  tether: tetherCue,
  thermal: thermalCue,
  drain: drainCue,
  heat: heatCue,
  crescendo: crescendoCue,
  swell: swellCue,
  gyre: gyreCue,
  stall: stallCue,
  snag: snagCue,
  knot: knotCue,
  spark: sparkCue,
  dive: diveCue,
  weight: weightCue,
  latch: latchCue,
  beat: beatCue,
  spring: springCue,
  siphon: siphonCue,
  bloom: bloomCue,
  ledger: ledgerCue,
  drone: droneCue,
  radar: radarCue,
  coffee: coffeeCue,
  bioscan: coffeeCue,
  assay: coffeeCue,
  dockDoor: coffeeCue,
  knock: knockCue,
  relay: relayCue,
  signal: signalCue,
  choir: choirCue,
  cavity: cavityCue,
  survey: surveyCue,
  vane: vaneCue,
  driftstone: driftstoneCue,
  duskgate: duskgateCue,
  shelter: shelterCue,
  well: wellCue,
  hollow: hollowCue,
  crag: cragCue,
  horn: hornCue,
  harp: harpCue,
  kite: kiteCue,
  starwell: starwellCue,
  hourglass: hourglassCue,
  sagetree: sagetreeCue,
  glowcap: glowcapCue,
  roost: roostCue,
  compass: compassCue,
  orrery: orreryCue,
  lanternpost: lanternpostCue,
  chimetree: chimetreeCue,
  ribcage: ribcageCue,
  dustbell: dustbellCue,
  hearth: hearthCue,
  sunstalk: sunstalkCue,
  cairn: cairnCue,
  dial: dialCue,
  lagoon: lagoonCue,
  orbBounce: orbBounceCue,
  goalScore: goalScoreCue,
  chapterComplete: goalScoreCue,
  milestone: milestoneCue,
  newRecord: newRecordCue,
  orbBest: orbBestCue,
  medal: medalCue,
  streak: streakCue,
  dynasty: dynastyCue,
  solar: solarCue,
  overdrive: overdriveCue,
  crystalPing: crystalPingCue,
  shard: shardCue,
  bell: bellCue,
  orbitPing: orbitPingCue,
  comet: cometCue,
  starCatch: starCatchCue,
  finaleFanfare: finaleFanfareCue,
  dawnChorus: dawnChorusCue,
  transit: transitCue,
  fastTravel: fastTravelCue,
  mist: mistCue,
  print: printCue,
  holo: holoCue,
  ...COMBAT_FLIGHT_CUES,
  ...Object.fromEntries(Object.entries({ ...KIT_CUES, ...VAULT_CUES, ...ROVER_CUES, ...EXO_CUES, ...SPEEDER_CUES, ...BUILD_COMBAT_CUES, ...ARCADE_CUES, ...FRONTIER_CUES }).map(([name, layers]) => [name, (c) => layered(c, layers)])),
};

export const CUES = Object.fromEntries(Object.entries(HANDLERS).map(([name, build]) => [name, (c) => {
  const nodes = [];
  const lifetime = { source: null, end: -Infinity };
  build({ ...c, nodes, lifetime });
  if (lifetime.source) lifetime.source.onended = () => c.cleanup(nodes);
}]));
