// One-shot sound cues for Sound.play(): one handler per cue name in CUES.
// Each handler builds its short-lived Web Audio nodes from the shared play
// context — ctx, now, vol (clamped gain), pitch, freq, delay, the cue name,
// optional weapon frame ID, the looping noise buffers, connectOut (routes to
// the panner or master plus the reverb send) and cleanup (disconnects nodes).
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
  for (const [op, ...args] of steps) param[AUTOMATION[op]](...args);
}

// One oscillator through its own envelope gain into the cue output, started
// and stopped at the given times — the scaffold most tonal cues repeat.
// Returns [osc, env] for cleanup bookkeeping.
function tone({ ctx, connectOut }, type, freqSteps, gainSteps, start, stop) {
  const osc = ctx.createOscillator();
  osc.type = type;
  automate(osc.frequency, freqSteps);
  const env = ctx.createGain();
  automate(env.gain, gainSteps);
  osc.connect(env);
  connectOut(env);
  osc.start(start);
  osc.stop(stop);
  return [osc, env];
}

function doorCue({ ctx, now, vol, noise, connectOut, cleanup }) {
  const src = ctx.createBufferSource();
  src.buffer = noise.pink;
  const filt = ctx.createBiquadFilter();
  filt.type = 'bandpass';
  filt.Q.value = 2.2;
  filt.frequency.setValueAtTime(260, now);
  filt.frequency.exponentialRampToValueAtTime(920, now + 0.16);
  filt.frequency.exponentialRampToValueAtTime(320, now + 0.48);

  const env = ctx.createGain();
  env.gain.setValueAtTime(0.001, now);
  env.gain.linearRampToValueAtTime(0.42 * vol, now + 0.04);
  env.gain.exponentialRampToValueAtTime(0.0008, now + 0.5);

  src.connect(filt).connect(env);
  connectOut(env);
  src.onended = () => cleanup([src, filt, env]);
  src.start(now, Math.random() * 2, 0.52);
}

function liftoffCue(c) {
  const { ctx, now, vol, noise, connectOut, cleanup } = c;
  const [osc, oEnv] = tone(c, 'sine',
    [['set', 112, now], ['exp', 32, now + 0.48]],
    [['set', 0.001, now], ['lin', 0.55 * vol, now + 0.025], ['exp', 0.0008, now + 0.52]],
    now, now + 0.54,
  );

  const src = ctx.createBufferSource();
  src.buffer = noise.pink;
  const filt = ctx.createBiquadFilter();
  filt.type = 'lowpass';
  filt.frequency.setValueAtTime(240, now);
  filt.frequency.exponentialRampToValueAtTime(75, now + 0.46);
  const nEnv = ctx.createGain();
  nEnv.gain.setValueAtTime(0.001, now);
  nEnv.gain.linearRampToValueAtTime(0.32 * vol, now + 0.03);
  nEnv.gain.exponentialRampToValueAtTime(0.0008, now + 0.48);
  src.connect(filt).connect(nEnv);
  connectOut(nEnv);
  src.start(now, 0.4, 0.5);

  osc.onended = () => cleanup([osc, oEnv, src, filt, nEnv]);
}

function landingCue(c) {
  const { ctx, now, vol, noise, connectOut, cleanup } = c;
  const [osc, oEnv] = tone(c, 'triangle',
    [['set', 86, now], ['exp', 26, now + 0.24]],
    [['set', 0.001, now], ['lin', 0.52 * vol, now + 0.012], ['exp', 0.0008, now + 0.28]],
    now, now + 0.3,
  );

  const src = ctx.createBufferSource();
  src.buffer = noise.pink;
  const filt = ctx.createBiquadFilter();
  filt.type = 'bandpass';
  filt.frequency.value = 130;
  filt.Q.value = 1.4;
  const nEnv = ctx.createGain();
  nEnv.gain.setValueAtTime(0.001, now);
  nEnv.gain.linearRampToValueAtTime(0.36 * vol, now + 0.01);
  nEnv.gain.exponentialRampToValueAtTime(0.0008, now + 0.22);
  src.connect(filt).connect(nEnv);
  connectOut(nEnv);
  src.start(now, 1.1, 0.24);

  osc.onended = () => cleanup([osc, oEnv, src, filt, nEnv]);
}

// Autopilot engage: a soft ascending two-tone chime over a low rumble,
// clearly distinct from the generic dock-door swoosh and from liftoff.
function dockCue(c) {
  const { ctx, now, vol, pitch, connectOut, cleanup } = c;
  const seq = [[440, 0], [554.37, 0.09], [659.25, 0.18]];
  const nodes = [];
  seq.forEach(([hz, delay], idx) => {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const st = now + delay;
    osc.frequency.setValueAtTime(hz * pitch, st);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0005, st);
    env.gain.linearRampToValueAtTime(0.17 * vol, st + 0.02);
    env.gain.exponentialRampToValueAtTime(0.0006, st + 0.5);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 0.52);
    nodes.push(osc, env);
    if (idx === seq.length - 1) osc.onended = () => cleanup(nodes);
  });
  const [rum, rEnv] = tone(c, 'triangle',
    [['set', 82, now], ['exp', 56, now + 0.5]],
    [['set', 0.0008, now], ['lin', 0.13 * vol, now + 0.05], ['exp', 0.0006, now + 0.62]],
    now, now + 0.64,
  );
  rum.onended = () => cleanup([rum, rEnv]);
}

// Photo-mode capture: a tight mechanical click (band-limited noise) with
// a small reflective ping behind it — the soft "clack" of a shutter.
function shutterCue(c) {
  const { ctx, now, vol, pitch, noise, connectOut, cleanup } = c;
  const src = ctx.createBufferSource();
  src.buffer = noise.pink;
  const filt = ctx.createBiquadFilter();
  filt.type = 'bandpass';
  filt.frequency.setValueAtTime(2350, now);
  filt.Q.value = 4.5;
  const nEnv = ctx.createGain();
  nEnv.gain.setValueAtTime(0.0008, now);
  nEnv.gain.linearRampToValueAtTime(0.36 * vol, now + 0.007);
  nEnv.gain.exponentialRampToValueAtTime(0.0006, now + 0.085);
  src.connect(filt).connect(nEnv);
  connectOut(nEnv);
  src.start(now, Math.random() * 2, 0.1);

  const [osc, oEnv] = tone(c, 'sine',
    [['set', 1480 * pitch, now + 0.05], ['exp', 920 * pitch, now + 0.15]],
    [['set', 0.0006, now + 0.05], ['lin', 0.1 * vol, now + 0.062], ['exp', 0.0006, now + 0.21]],
    now + 0.05, now + 0.23,
  );
  osc.onended = () => cleanup([src, filt, nEnv, osc, oEnv]);
}

function scanCue({ ctx, now, vol, pitch, name, connectOut, cleanup }) {
  const notes = name === 'gate' ? [392, 587.33, 784, 1174.66] : [330, 440, 554.37, 659.25];
  const nodes = [];
  notes.forEach((hz, i) => {
    const osc = ctx.createOscillator();
    osc.type = i % 2 === 0 ? 'sine' : 'triangle';
    const st = now + i * 0.065;
    osc.frequency.setValueAtTime(hz * pitch, st);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0005, st);
    env.gain.linearRampToValueAtTime(0.16 * vol, st + 0.02);
    env.gain.exponentialRampToValueAtTime(0.0005, st + 0.52);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 0.55);
    nodes.push(osc, env);
    if (i === notes.length - 1) osc.onended = () => cleanup(nodes);
  });
}

function chimeCue({ ctx, now, vol, pitch, name, connectOut, cleanup }) {
  const osc = ctx.createOscillator();
  osc.type = name === 'coreShift' ? 'sawtooth' : 'triangle';
  const f0 = name === 'coreShift' ? 110 * pitch : name === 'alert' ? 440 : 620 * pitch;
  const f1 = name === 'coreShift' ? 220 * pitch : name === 'alert' ? 554.37 : 880 * pitch;
  const dur = name === 'coreShift' ? 0.55 : 0.24;
  osc.frequency.setValueAtTime(f0, now);
  osc.frequency.exponentialRampToValueAtTime(f1, now + dur * 0.7);
  const filt = ctx.createBiquadFilter();
  filt.type = 'lowpass';
  filt.frequency.value = name === 'coreShift' ? 520 : 2400;
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.001, now);
  env.gain.linearRampToValueAtTime(0.22 * vol, now + 0.015);
  env.gain.exponentialRampToValueAtTime(0.0008, now + dur);
  osc.connect(filt).connect(env);
  connectOut(env);
  osc.start(now);
  osc.stop(now + dur + 0.02);
  osc.onended = () => cleanup([osc, filt, env]);
}

// Reversal field flip: two glassy partials sliding against each other
// to make the half-cycle reversal legible as a sound, then settling.
function flipCue(c) {
  const { now, vol, pitch, cleanup } = c;
  const gates = [[620, 880], [880, 620]];
  const [f0, f1] = gates[Math.floor(Math.random() * gates.length)];
  const dur = 0.3;
  for (const [f, hzMul] of [[f0, .5], [f1, 2]]) {
    const [osc, env] = tone(c, 'sine',
      [['set', f * pitch, now], ['exp', f * hzMul * pitch, now + dur * .8]],
      [['set', 0.0008, now], ['lin', 0.12 * vol, now + 0.02], ['exp', 0.0006, now + dur]],
      now, now + dur + 0.02,
    );
    osc.onended = () => cleanup([osc, env]);
  }
}

// Downdraft: a deep air-mass rumble — a heavy sine sagging downward
// through a low-pass filter, like the air giving way under the kite.
function sinkCue({ ctx, now, vol, pitch, connectOut, cleanup }) {
  const dur = 0.9;
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(96 * pitch, now);
  osc.frequency.exponentialRampToValueAtTime(56 * pitch, now + dur * 0.8);
  const filt = ctx.createBiquadFilter();
  filt.type = 'lowpass';
  filt.frequency.value = 380;
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0008, now);
  env.gain.linearRampToValueAtTime(0.15 * vol, now + 0.12);
  env.gain.exponentialRampToValueAtTime(0.0006, now + dur);
  osc.connect(filt).connect(env);
  connectOut(env);
  osc.start(now);
  osc.stop(now + dur + 0.02);
  osc.onended = () => cleanup([osc, filt, env]);
}

// Echo: a taut glass pluck with the same line replayed a beat later,
// quieter and slightly detuned — the stored command coming back out of
// the field, like a tape's second pass over the same line.
function echoCue(c) {
  const { now, vol, pitch, cleanup } = c;
  const dur = 0.24;
  for (const [delay, vel, detune] of [[0, .2, 1], [0.19, .1, .985]]) {
    const st = now + delay;
    const [osc, env] = tone(c, 'sine',
      [['set', 1046 * detune * pitch, st], ['exp', 1568 * detune * pitch, st + dur * 0.7]],
      [['set', 0.0008, st], ['lin', vel * vol, st + 0.012], ['exp', 0.0006, st + dur]],
      st, st + dur + 0.02,
    );
    osc.onended = () => cleanup([osc, env]);
  }
}

// Glide: a soft, weightless swell — a glass tone that rises slowly and
// hangs rather than striking, like the kite settling into a long, easy
// slide instead of driving it hard.
function glideCue({ ctx, now, vol, pitch, connectOut, cleanup }) {
  const dur = 0.7;
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(660 * pitch, now);
  osc.frequency.exponentialRampToValueAtTime(990 * pitch, now + dur * .55);
  const filt = ctx.createBiquadFilter();
  filt.type = 'bandpass';
  filt.frequency.value = 1400;
  filt.Q.value = 1.4;
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0008, now);
  env.gain.linearRampToValueAtTime(0.11 * vol, now + 0.18);
  env.gain.exponentialRampToValueAtTime(0.0006, now + dur);
  osc.connect(filt).connect(env);
  connectOut(env);
  osc.start(now);
  osc.stop(now + dur + 0.02);
  osc.onended = () => cleanup([osc, filt, env]);
}

// Static: a crackling field-buzz — several short bursts of high-passed
// noise over a thin sawtooth tone sagging downward, like static caught
// on a band. Distinct from 'sink' (a deep air-mass rumble), 'flip'
// (two glass partials) and 'echo' (a pluck replayed): this one is a
// swarm of short crackles riding one thin, low-energy tone.
function staticCue(c) {
  const { ctx, now, vol, pitch, noise, connectOut, cleanup } = c;
  const nodes = [];
  const dur = 0.6;
  for (let i = 0; i < 6; i++) {
    const st = now + i * 0.085;
    const src = ctx.createBufferSource();
    src.buffer = noise.white;
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.Q.value = 5;
    filt.frequency.setValueAtTime(2400 + (i % 3) * 900, st);
    const nEnv = ctx.createGain();
    nEnv.gain.setValueAtTime(0.0008, st);
    nEnv.gain.linearRampToValueAtTime(0.1 * vol, st + 0.012);
    nEnv.gain.exponentialRampToValueAtTime(0.0006, st + 0.075);
    src.connect(filt).connect(nEnv);
    connectOut(nEnv);
    src.start(st, Math.random() * 3, 0.08);
    src.stop(st + 0.09);
    nodes.push(src, filt, nEnv);
  }
  const [osc, toneEnv] = tone(c, 'sawtooth',
    [['set', 1900 * pitch, now], ['exp', 1420 * pitch, now + dur]],
    [['set', 0.0006, now], ['lin', 0.045 * vol, now + 0.05], ['exp', 0.0006, now + dur]],
    now, now + dur + 0.02,
  );
  osc.onended = () => cleanup([...nodes, osc, toneEnv]);
}

// Fray: a thin taut string fraying — a sine line sagging a fifth while
// a faint bandpass shimmer ticks underneath, like a thread under
// tension finally giving. Distinct from 'glide' (a soft weightless
// swell) and 'static' (a swarm of crackles): this one is a single tight
// tone with a faint fiber-like shimmer, the sound of a window pinching.
function frayCue({ ctx, now, vol, pitch, connectOut, cleanup }) {
  const dur = 0.55;
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(620 * pitch, now);
  osc.frequency.exponentialRampToValueAtTime(392 * pitch, now + dur * 0.85);
  const vib = ctx.createOscillator();
  vib.type = 'sine';
  vib.frequency.value = 11;
  const vibGain = ctx.createGain();
  vibGain.gain.value = 55 * pitch;
  vib.connect(vibGain);
  vibGain.connect(osc.frequency);
  const filt = ctx.createBiquadFilter();
  filt.type = 'bandpass';
  filt.frequency.value = 1400;
  filt.Q.value = 2.2;
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0008, now);
  env.gain.linearRampToValueAtTime(0.12 * vol, now + 0.06);
  env.gain.exponentialRampToValueAtTime(0.0006, now + dur);
  osc.connect(filt).connect(env);
  connectOut(env);
  osc.start(now);
  vib.start(now);
  osc.stop(now + dur + 0.02);
  vib.stop(now + dur + 0.02);
  osc.onended = () => cleanup([osc, vib, vibGain, filt, env]);
}

// Tether: a slack harness snapping taut — a low heavy sine sagging
// gently while a slow spring wobble kicks underneath, like a mooring
// line taking the load. Distinct from 'fray' (a thin line sagging a
// fifth) and 'glide' (a soft weightless swell): this one is a deep,
// elastic twang with a small plucked attack, the sound of a line drawn
// tight around the kite.
function tetherCue(c) {
  const { ctx, now, vol, pitch, connectOut, cleanup } = c;
  const dur = 0.62;
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(168 * pitch, now);
  osc.frequency.exponentialRampToValueAtTime(118 * pitch, now + dur * 0.8);
  const vib = ctx.createOscillator();
  vib.type = 'sine';
  vib.frequency.value = 5.4;
  const vibGain = ctx.createGain();
  vibGain.gain.value = 14 * pitch;
  vib.connect(vibGain);
  vibGain.connect(osc.frequency);
  const filt = ctx.createBiquadFilter();
  filt.type = 'lowpass';
  filt.frequency.value = 520;
  filt.Q.value = 0.9;
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0008, now);
  env.gain.linearRampToValueAtTime(0.15 * vol, now + 0.045);
  env.gain.exponentialRampToValueAtTime(0.0006, now + dur);
  osc.connect(filt).connect(env);
  connectOut(env);
  osc.start(now);
  vib.start(now);
  osc.stop(now + dur + 0.02);
  vib.stop(now + dur + 0.02);
  const [tick, tickEnv] = tone(c, 'triangle',
    [['set', 392 * pitch, now], ['exp', 262 * pitch, now + 0.09]],
    [['set', 0.0006, now], ['lin', 0.06 * vol, now + 0.008], ['exp', 0.0006, now + 0.16]],
    now, now + 0.18,
  );
  osc.onended = () => cleanup([osc, vib, vibGain, filt, env, tick, tickEnv]);
}

// Thermal: a rising warm current — a stack of three low-energy tones
// climbing in a warm arc while a faint bandpass shimmer trails beneath,
// like warm air lifting the kite and carrying it up the lane. Distinct
// from 'sink' (a deep sag), 'glide' (a single soft weightless swell)
// and 'tether' (a deep elastic twang): this one rises and swells, it
// never sinks.
function thermalCue(c) {
  const { ctx, now, vol, pitch, connectOut, cleanup } = c;
  const dur = 0.9;
  const freqs = [392, 523.25, 659.25];
  const nodes = [];
  freqs.forEach((f, i) => {
    const st = now + i * 0.055;
    const [osc, env] = tone(c, 'sine',
      [['set', f * pitch, st], ['exp', f * 1.35 * pitch, st + dur * 0.72]],
      [['set', 0.0006, st], ['lin', (0.085 - i * 0.011) * vol, st + 0.11], ['exp', 0.0006, st + dur]],
      st, st + dur + 0.02,
    );
    nodes.push(osc, env);
  });
  const shimmer = ctx.createOscillator();
  shimmer.type = 'triangle';
  shimmer.frequency.setValueAtTime(1046 * pitch, now);
  shimmer.frequency.exponentialRampToValueAtTime(1568 * pitch, now + dur * 0.7);
  const filt = ctx.createBiquadFilter();
  filt.type = 'bandpass';
  filt.frequency.value = 2400;
  filt.Q.value = 1.8;
  const sEnv = ctx.createGain();
  sEnv.gain.setValueAtTime(0.0006, now);
  sEnv.gain.linearRampToValueAtTime(0.032 * vol, now + 0.22);
  sEnv.gain.exponentialRampToValueAtTime(0.0006, now + dur);
  shimmer.connect(filt).connect(sEnv);
  connectOut(sEnv);
  shimmer.start(now);
  shimmer.stop(now + dur + 0.02);
  shimmer.onended = () => cleanup([...nodes, shimmer, filt, sEnv]);
}

// Drain: a tank running down — a low sine line stepping down in three
// detuning stages while a thin shimmer thins beneath, distinct from
// 'fray' (one taut sag) and 'sink' (a single deep plunge): this one
// descends in steps, the sound of a charge band emptying toward the finish.
function drainCue({ ctx, now, vol, pitch, connectOut, cleanup }) {
  const dur = 0.9;
  const nodes = [];
  const steps = [[330, 0.32], [262, 0.27], [196, 0.24]];
  steps.forEach(([f, span], i) => {
    const st = now + i * 0.09;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(f * pitch, st);
    osc.frequency.exponentialRampToValueAtTime(f * .78 * pitch, st + span);
    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.value = 900;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0006, st);
    env.gain.linearRampToValueAtTime((0.11 - i * 0.014) * vol, st + 0.05);
    env.gain.exponentialRampToValueAtTime(0.0006, st + span + 0.18);
    osc.connect(filt).connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + span + 0.2);
    nodes.push(osc, filt, env);
  });
  // A thinning shimmer beneath the steps, fading with the tank.
  const shimmer = ctx.createOscillator();
  shimmer.type = 'triangle';
  shimmer.frequency.setValueAtTime(523 * pitch, now);
  shimmer.frequency.exponentialRampToValueAtTime(392 * pitch, now + dur * 0.75);
  const filt2 = ctx.createBiquadFilter();
  filt2.type = 'bandpass';
  filt2.frequency.value = 1700;
  filt2.Q.value = 2.0;
  const sEnv = ctx.createGain();
  sEnv.gain.setValueAtTime(0.0006, now);
  sEnv.gain.linearRampToValueAtTime(0.028 * vol, now + 0.16);
  sEnv.gain.exponentialRampToValueAtTime(0.0006, now + dur);
  shimmer.connect(filt2).connect(sEnv);
  connectOut(sEnv);
  shimmer.start(now);
  shimmer.stop(now + dur + 0.02);
  shimmer.onended = () => cleanup([...nodes, shimmer, filt2, sEnv]);
}

// Heat: the chain clicking into place — a warm sawtooth line climbing
// in four bright steps while a soft bandpass shimmer swells beneath,
// like a ladder of light cells lighting up one rung at a time. Distinct
// from 'thermal' (a smooth warm arc of sines) and 'drain' (a descending
// step-tone): this one climbs in steps and never crests, the sound of a
// streak building.
function heatCue({ ctx, now, vol, pitch, connectOut, cleanup }) {
  const dur = 0.9;
  const nodes = [];
  const steps = [[330, 0.30], [415.5, 0.28], [494, 0.27], [622, 0.24]];
  steps.forEach(([f, span], i) => {
    const st = now + i * 0.075;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(f * pitch, st);
    osc.frequency.exponentialRampToValueAtTime(f * 1.32 * pitch, st + span);
    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.value = 1450;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0006, st);
    env.gain.linearRampToValueAtTime((0.075 + i * 0.011) * vol, st + 0.045);
    env.gain.exponentialRampToValueAtTime(0.0006, st + span + 0.18);
    osc.connect(filt).connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + span + 0.2);
    nodes.push(osc, filt, env);
  });
  // A soft shimmer swelling beneath the steps, brighter as the chain climbs.
  const shimmer = ctx.createOscillator();
  shimmer.type = 'triangle';
  shimmer.frequency.setValueAtTime(1046 * pitch, now);
  shimmer.frequency.exponentialRampToValueAtTime(1318 * pitch, now + dur * 0.75);
  const filt2 = ctx.createBiquadFilter();
  filt2.type = 'bandpass';
  filt2.frequency.value = 2200;
  filt2.Q.value = 2.2;
  const sEnv = ctx.createGain();
  sEnv.gain.setValueAtTime(0.0006, now);
  sEnv.gain.linearRampToValueAtTime(0.034 * vol, now + 0.2);
  sEnv.gain.exponentialRampToValueAtTime(0.0006, now + dur);
  shimmer.connect(filt2).connect(sEnv);
  connectOut(sEnv);
  shimmer.start(now);
  shimmer.stop(now + dur + 0.02);
  shimmer.onended = () => cleanup([...nodes, shimmer, filt2, sEnv]);
}

// Crescendo: an accelerando of bright ticks — short sawtooth blips
// climbing in pitch as they shorten, the tempo itself building toward
// the finish, with a soft triangle riser swelling beneath. Distinct
// from 'heat' (a warm sawtooth line climbing in four steady steps) and
// 'thermal' (a smooth warm arc of sines): this one races — the pace
// builds the whole time, the sound of the course accelerating.
function crescendoCue(c) {
  const { ctx, now, vol, pitch, connectOut, cleanup } = c;
  const dur = 0.62;
  const nodes = [];
  const steps = [[523.25, 0.10, 0.13], [587.33, 0.085, 0.145], [659.25, 0.072, 0.16], [783.99, 0.062, 0.175], [987.77, 0.054, 0.19], [1174.66, 0.047, 0.205], [1396.91, 0.041, 0.22]];
  let tickAt = now;
  steps.forEach(([f, span, gain], i) => {
    const st = tickAt;
    tickAt += span;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(f * pitch, st);
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.value = 1700 + i * 240;
    filt.Q.value = 2.2;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0006, st);
    env.gain.linearRampToValueAtTime(gain * vol, st + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0006, st + span + 0.04);
    osc.connect(filt).connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + span + 0.05);
    nodes.push(osc, filt, env);
  });
  const [riser, riserEnv] = tone(c, 'triangle',
    [['set', 392 * pitch, now], ['exp', 784 * pitch, now + dur]],
    [['set', 0.0006, now], ['lin', 0.026 * vol, now + 0.28], ['exp', 0.0006, now + dur]],
    now, now + dur + 0.02,
  );
  riser.onended = () => cleanup([...nodes, riser, riserEnv]);
}

// Swell: a slow rolling crest — a deep sine whose pitch rides a
// quarter arc up and down, like a wave cresting and falling, with a
// soft octave shimmer falling in behind it. Distinct from 'sink' (a
// single sag), 'thermal' (a rising arc) and 'glide' (a weightless
// swell that hangs): this one rises and falls — the crest passes
// through, then the swell eases back.
function swellCue({ ctx, now, vol, pitch, connectOut, cleanup }) {
  const dur = 1.05;
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(104 * pitch, now);
  osc.frequency.linearRampToValueAtTime(156 * pitch, now + dur * .42);
  osc.frequency.linearRampToValueAtTime(104 * pitch, now + dur * .92);
  const filt = ctx.createBiquadFilter();
  filt.type = 'lowpass';
  filt.frequency.value = 420;
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0008, now);
  env.gain.linearRampToValueAtTime(0.12 * vol, now + dur * .38);
  env.gain.linearRampToValueAtTime(0.0006, now + dur);
  osc.connect(filt).connect(env);
  connectOut(env);
  osc.start(now);
  osc.stop(now + dur + 0.02);
  // A soft shimmer of high partials swelling with the crest and falling
  // behind it, like light breaking over the crest of the wave.
  const shimmer = ctx.createOscillator();
  shimmer.type = 'triangle';
  shimmer.frequency.setValueAtTime(1046 * pitch, now + dur * .18);
  shimmer.frequency.linearRampToValueAtTime(1568 * pitch, now + dur * .55);
  shimmer.frequency.linearRampToValueAtTime(1046 * pitch, now + dur);
  const filt2 = ctx.createBiquadFilter();
  filt2.type = 'bandpass';
  filt2.frequency.value = 1500;
  filt2.Q.value = 1.6;
  const sEnv = ctx.createGain();
  sEnv.gain.setValueAtTime(0.0006, now + dur * .15);
  sEnv.gain.linearRampToValueAtTime(0.035 * vol, now + dur * .5);
  sEnv.gain.exponentialRampToValueAtTime(0.0006, now + dur);
  shimmer.connect(filt2).connect(sEnv);
  connectOut(sEnv);
  shimmer.start(now + dur * .15);
  shimmer.stop(now + dur + 0.02);
  shimmer.onended = () => cleanup([osc, filt, env, shimmer, filt2, sEnv]);
}

// Gyre: a slow turning — a low glass hum whose pitch sweeps a full
// ratchet-arc with a soft thin spin-shimmer riding in behind it, so the
// turning field reads as a spool of thread rather than anything else.
// Distinct from 'flip' (two glassy partials sliding) and 'glide'
// (a soft weightless rise that hangs): this one winds — the field
// itself turns, like an arbor on a thread.
function gyreCue({ ctx, now, vol, pitch, connectOut, cleanup }) {
  const dur = 0.95;
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(196 * pitch, now);
  osc.frequency.linearRampToValueAtTime(294 * pitch, now + dur * .45);
  osc.frequency.linearRampToValueAtTime(196 * pitch, now + dur * .92);
  const filt = ctx.createBiquadFilter();
  filt.type = 'lowpass';
  filt.frequency.value = 520;
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0008, now);
  env.gain.linearRampToValueAtTime(0.11 * vol, now + dur * .4);
  env.gain.linearRampToValueAtTime(0.0006, now + dur);
  osc.connect(filt).connect(env);
  connectOut(env);
  osc.start(now);
  osc.stop(now + dur + 0.02);
  // A thin spin arc — a bandpassed triangle sweeping upward over the
  // same arc, like a hairline of light being wound onto the spool.
  const spin = ctx.createOscillator();
  spin.type = 'triangle';
  spin.frequency.setValueAtTime(1175 * pitch, now + dur * .12);
  spin.frequency.linearRampToValueAtTime(1760 * pitch, now + dur * .62);
  const spinFilt = ctx.createBiquadFilter();
  spinFilt.type = 'bandpass';
  spinFilt.frequency.value = 2600;
  spinFilt.Q.value = 2.2;
  const spinEnv = ctx.createGain();
  spinEnv.gain.setValueAtTime(0.0006, now + dur * .12);
  spinEnv.gain.linearRampToValueAtTime(0.032 * vol, now + dur * .5);
  spinEnv.gain.exponentialRampToValueAtTime(0.0006, now + dur);
  spin.connect(spinFilt).connect(spinEnv);
  connectOut(spinEnv);
  spin.start(now + dur * .12);
  spin.stop(now + dur + 0.02);
  spin.onended = () => cleanup([osc, filt, env, spin, spinFilt, spinEnv]);
}

// Stall: a wing losing lift — a low warm tone sagging down through a
// low-pass filter, hanging dead at the bottom and then airing itself
// back out into a thin release-breath, so the drop and the recovery
// read as one gesture. Distinct from 'sink' (a single sag that never
// hangs and never recovers) and 'thermal' (a smooth warm rise, never
// a drop): this one sags, hangs, and remembers.
function stallCue({ ctx, now, vol, pitch, connectOut, cleanup }) {
  const dur = 1.05;
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(196 * pitch, now);
  osc.frequency.exponentialRampToValueAtTime(82 * pitch, now + dur * .42);
  osc.frequency.setValueAtTime(82 * pitch, now + dur * .6);
  osc.frequency.linearRampToValueAtTime(246 * pitch, now + dur * .97);
  const filt = ctx.createBiquadFilter();
  filt.type = 'lowpass';
  filt.frequency.value = 520;
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0008, now);
  env.gain.linearRampToValueAtTime(0.12 * vol, now + dur * .38);
  env.gain.setValueAtTime(0.12 * vol, now + dur * .58);
  env.gain.exponentialRampToValueAtTime(0.0006, now + dur);
  osc.connect(filt).connect(env);
  connectOut(env);
  osc.start(now);
  osc.stop(now + dur + 0.02);
  // A thin release-breath off the sag — a bandpassed triangle rising
  // out of the stall like a sigh getting air back.
  const breath = ctx.createOscillator();
  breath.type = 'triangle';
  breath.frequency.setValueAtTime(660 * pitch, now + dur * .6);
  breath.frequency.linearRampToValueAtTime(1100 * pitch, now + dur * .95);
  const breathFilt = ctx.createBiquadFilter();
  breathFilt.type = 'bandpass';
  breathFilt.frequency.value = 2100;
  breathFilt.Q.value = 2.2;
  const breathEnv = ctx.createGain();
  breathEnv.gain.setValueAtTime(0.0006, now + dur * .58);
  breathEnv.gain.linearRampToValueAtTime(0.03 * vol, now + dur * .8);
  breathEnv.gain.exponentialRampToValueAtTime(0.0006, now + dur);
  breath.connect(breathFilt).connect(breathEnv);
  connectOut(breathEnv);
  breath.start(now + dur * .58);
  breath.stop(now + dur + 0.02);
  breath.onended = () => cleanup([osc, filt, env, breath, breathFilt, breathEnv]);
}

// Snag: the line catching and ripping free — a bright, hard snap at
// the first yank, a taut low vibration dying off fast underneath,
// then a thin airy rip of the line tearing away. Distinct from 'fray'
// (a thin string sagging a fifth, no snap) and 'tether' (a deep
// elastic twang that tightens): this one starts with the catch and
// then lets go, so the whole gesture reads as the line giving.
function snagCue({ ctx, now, vol, pitch, connectOut, cleanup }) {
  const dur = 0.72;
  // The snap — a fast, brief, high attack.
  const snap = ctx.createOscillator();
  snap.type = 'sawtooth';
  snap.frequency.setValueAtTime(2200 * pitch, now);
  snap.frequency.exponentialRampToValueAtTime(1100 * pitch, now + dur * .28);
  const snapFilt = ctx.createBiquadFilter();
  snapFilt.type = 'bandpass';
  snapFilt.frequency.value = 1800;
  snapFilt.Q.value = 2.4;
  const snapEnv = ctx.createGain();
  snapEnv.gain.setValueAtTime(0.0007, now);
  snapEnv.gain.linearRampToValueAtTime(0.13 * vol, now + 0.012);
  snapEnv.gain.exponentialRampToValueAtTime(0.0005, now + dur * .34);
  snap.connect(snapFilt).connect(snapEnv);
  connectOut(snapEnv);
  snap.start(now);
  snap.stop(now + dur * .36);
  // The taut line — a low triangle vibrating and dying away, like a
  // string going tight and then quiet.
  const taut = ctx.createOscillator();
  taut.type = 'triangle';
  taut.frequency.setValueAtTime(108 * pitch, now + 0.02);
  taut.frequency.exponentialRampToValueAtTime(72 * pitch, now + dur * .7);
  const tautFilt = ctx.createBiquadFilter();
  tautFilt.type = 'lowpass';
  tautFilt.frequency.value = 520;
  const tautEnv = ctx.createGain();
  tautEnv.gain.setValueAtTime(0.0006, now);
  tautEnv.gain.linearRampToValueAtTime(0.10 * vol, now + 0.05);
  tautEnv.gain.exponentialRampToValueAtTime(0.0006, now + dur);
  taut.connect(tautFilt).connect(tautEnv);
  connectOut(tautEnv);
  taut.start(now + 0.02);
  taut.stop(now + dur + 0.02);
  // The rip — a thin bandpass flutter trailing off the line as it tears
  // away, the snag letting go.
  const rip = ctx.createOscillator();
  rip.type = 'triangle';
  rip.frequency.setValueAtTime(1568 * pitch, now + dur * .55);
  rip.frequency.exponentialRampToValueAtTime(660 * pitch, now + dur * .95);
  const ripFilt = ctx.createBiquadFilter();
  ripFilt.type = 'bandpass';
  ripFilt.frequency.value = 2400;
  ripFilt.Q.value = 2.0;
  const ripEnv = ctx.createGain();
  ripEnv.gain.setValueAtTime(0.0006, now + dur * .52);
  ripEnv.gain.linearRampToValueAtTime(0.024 * vol, now + dur * .72);
  ripEnv.gain.exponentialRampToValueAtTime(0.0006, now + dur);
  rip.connect(ripFilt).connect(ripEnv);
  connectOut(ripEnv);
  rip.start(now + dur * .52);
  rip.stop(now + dur + 0.02);
  rip.onended = () => cleanup([snap, snapFilt, snapEnv, taut, tautFilt, tautEnv, rip, ripFilt, ripEnv]);
}

// Knot: the line tangles and slips free — a low, straining creak
// that the line holds for a beat, then a thin pluck of the knot
// letting go. Distinct from 'stall' (a warm tone sagging to a
// hang and back), 'snag' (a bright snap) and 'fray' (a thin string
// sagging a fifth): this one is a deep strain-and-release, the kite
// dragging like a dead weight and then snapping back.
function knotCue({ ctx, now, vol, pitch, connectOut, cleanup }) {
  const dur = 1.0;
  // The catch — a deep sawtooth straining under the knot, wobbled
  // slowly, low-passed, like a line under lashing tension.
  const catch_ = ctx.createOscillator();
  catch_.type = 'sawtooth';
  catch_.frequency.setValueAtTime(72 * pitch, now);
  catch_.frequency.linearRampToValueAtTime(96 * pitch, now + dur * .3);
  catch_.frequency.linearRampToValueAtTime(52 * pitch, now + dur * .72);
  const catchFilt = ctx.createBiquadFilter();
  catchFilt.type = 'lowpass';
  catchFilt.frequency.value = 420;
  const catchEnv = ctx.createGain();
  catchEnv.gain.setValueAtTime(0.0007, now);
  catchEnv.gain.linearRampToValueAtTime(0.11 * vol, now + 0.05);
  catchEnv.gain.exponentialRampToValueAtTime(0.0005, now + dur * .78);
  catch_.connect(catchFilt).connect(catchEnv);
  connectOut(catchEnv);
  catch_.start(now);
  catch_.stop(now + dur * .8);
  // The slip — a thin high pluck of the knot letting go, a feathery
  // rise-and-let-go, like a line springing back off a snag.
  const slip = ctx.createOscillator();
  slip.type = 'triangle';
  slip.frequency.setValueAtTime(1180 * pitch, now + dur * .56);
  slip.frequency.exponentialRampToValueAtTime(520 * pitch, now + dur * .88);
  const slipFilt = ctx.createBiquadFilter();
  slipFilt.type = 'bandpass';
  slipFilt.frequency.value = 2200;
  slipFilt.Q.value = 2.4;
  const slipEnv = ctx.createGain();
  slipEnv.gain.setValueAtTime(0.0006, now + dur * .52);
  slipEnv.gain.linearRampToValueAtTime(0.09 * vol, now + dur * .66);
  slipEnv.gain.exponentialRampToValueAtTime(0.0006, now + dur);
  slip.connect(slipFilt).connect(slipEnv);
  connectOut(slipEnv);
  slip.start(now + dur * .52);
  slip.stop(now + dur + 0.02);
  slip.onended = () => cleanup([catch_, catchFilt, catchEnv, slip, slipFilt, slipEnv]);
}

// Spark: the flare igniting — a fast, bright zap of sawtooth sweeping
// up like a spark thrown outward, scattering a few thin high-passed
// crackles over a soft triangle shimmer that blooms and fades, like
// a flare bursting and going out. Distinct from 'heat' (a warm
// sawtooth line climbing in four steady steps), 'crescendo' (an
// accelerando of ticks) and 'static' (a swarm of crackles sagging
// under a thin sawtooth): this one snaps up fast and dies in a
// flare, never a steady ladder or an accelerando.
function sparkCue({ ctx, now, vol, pitch, noise, connectOut, cleanup }) {
  const dur = 0.62;
  const nodes = [];
  // The zap — a sawtooth sweeping up fast, low-passed, like a spark
  // bursting outward.
  const zap = ctx.createOscillator();
  zap.type = 'sawtooth';
  zap.frequency.setValueAtTime(340 * pitch, now);
  zap.frequency.exponentialRampToValueAtTime(1250 * pitch, now + dur * .22);
  zap.frequency.exponentialRampToValueAtTime(390 * pitch, now + dur * .62);
  const zapFilt = ctx.createBiquadFilter();
  zapFilt.type = 'lowpass';
  zapFilt.frequency.value = 2100;
  const zapEnv = ctx.createGain();
  zapEnv.gain.setValueAtTime(0.0006, now);
  zapEnv.gain.linearRampToValueAtTime(0.12 * vol, now + 0.035);
  zapEnv.gain.exponentialRampToValueAtTime(0.0006, now + dur * .58);
  zap.connect(zapFilt).connect(zapEnv);
  connectOut(zapEnv);
  zap.start(now);
  zap.stop(now + dur * .6);
  nodes.push(zap, zapFilt, zapEnv);
  // The crackle — three short high-passed noise flicks scattering
  // over the zap, like sparks flinging off the flare.
  for (let i = 0; i < 3; i++) {
    const st = now + i * 0.052;
    const src = ctx.createBufferSource();
    src.buffer = noise.white;
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(3200 + (i % 2) * 1100, st);
    filt.Q.value = 4.2;
    const nEnv = ctx.createGain();
    nEnv.gain.setValueAtTime(0.0006, st);
    nEnv.gain.linearRampToValueAtTime(0.065 * vol, st + 0.01);
    nEnv.gain.exponentialRampToValueAtTime(0.0006, st + 0.055);
    src.connect(filt).connect(nEnv);
    connectOut(nEnv);
    src.start(st, Math.random() * 3, 0.06);
    src.stop(st + 0.065);
    nodes.push(src, filt, nEnv);
  }
  // The bloom — a soft triangle shimmer that swells beneath the zap
  // and fades, like the heat of a flare dying out.
  const bloom = ctx.createOscillator();
  bloom.type = 'triangle';
  bloom.frequency.setValueAtTime(1180 * pitch, now);
  bloom.frequency.exponentialRampToValueAtTime(680 * pitch, now + dur * .78);
  const bloomFilt = ctx.createBiquadFilter();
  bloomFilt.type = 'bandpass';
  bloomFilt.frequency.value = 2400;
  bloomFilt.Q.value = 1.9;
  const bloomEnv = ctx.createGain();
  bloomEnv.gain.setValueAtTime(0.0006, now);
  bloomEnv.gain.linearRampToValueAtTime(0.05 * vol, now + dur * .18);
  bloomEnv.gain.exponentialRampToValueAtTime(0.0006, now + dur);
  bloom.connect(bloomFilt).connect(bloomEnv);
  connectOut(bloomEnv);
  bloom.start(now);
  bloom.stop(now + dur + 0.02);
  bloom.onended = () => cleanup([...nodes, bloom, bloomFilt, bloomEnv]);
}

// Dive: the kite leaving the cruise — a long, low sweep down through the
// air, like a wing dropping into a fall, with a faint thin line-whistle
// galloping along the trail behind it. Distinct from 'sink' (a single
// sag that never falls far and never whistles) and 'thermal' (a warm
// rise, never a fall): this one falls, and keeps falling — the kite
// dropping out of the cruise and the pace settling into the drop.
function diveCue({ ctx, now, vol, pitch, connectOut, cleanup }) {
  const dur = 0.78;
  // The fall — a sawtooth sweeping down fast, low-passed, like the kite
  // dropping off the cruise line.
  const fall = ctx.createOscillator();
  fall.type = 'sawtooth';
  fall.frequency.setValueAtTime(430 * pitch, now);
  fall.frequency.exponentialRampToValueAtTime(96 * pitch, now + dur * .78);
  const fallFilt = ctx.createBiquadFilter();
  fallFilt.type = 'lowpass';
  fallFilt.frequency.value = 1150;
  const fallEnv = ctx.createGain();
  fallEnv.gain.setValueAtTime(0.0006, now);
  fallEnv.gain.linearRampToValueAtTime(0.09 * vol, now + dur * .3);
  fallEnv.gain.exponentialRampToValueAtTime(0.0006, now + dur);
  fall.connect(fallFilt).connect(fallEnv);
  connectOut(fallEnv);
  fall.start(now);
  fall.stop(now + dur + 0.02);
  // The whistle — a thin bandpassed triangle galloping behind the fall,
  // like the line chirping in the dive.
  const whistle = ctx.createOscillator();
  whistle.type = 'triangle';
  whistle.frequency.setValueAtTime(2380 * pitch, now);
  whistle.frequency.exponentialRampToValueAtTime(1270 * pitch, now + dur * .85);
  const whistleFilt = ctx.createBiquadFilter();
  whistleFilt.type = 'bandpass';
  whistleFilt.frequency.value = 3300;
  whistleFilt.Q.value = 3.0;
  const whistleEnv = ctx.createGain();
  whistleEnv.gain.setValueAtTime(0.0006, now);
  whistleEnv.gain.linearRampToValueAtTime(0.034 * vol, now + dur * .22);
  whistleEnv.gain.exponentialRampToValueAtTime(0.0006, now + dur);
  whistle.connect(whistleFilt).connect(whistleEnv);
  connectOut(whistleEnv);
  whistle.start(now);
  whistle.stop(now + dur + 0.02);
  whistle.onended = () => cleanup([fall, fallFilt, fallEnv, whistle, whistleFilt, whistleEnv]);
}

// Weight: the kite digging into the wind — a heavy thud with a low
// groan behind it, like a laden line settling on the windlass.
// Distinct from 'stall' (a hard drop and a sharp recover), 'dive' (a
// long fall that keeps falling) and 'knot' (a tangled rattle): this one
// is heavy and still — a slow thud the line drags after it, never a
// flutter, never a lift.
function weightCue({ ctx, now, vol, pitch, connectOut, cleanup }) {
  const dur = 0.66;
  const thud = ctx.createOscillator();
  thud.type = 'sine';
  thud.frequency.setValueAtTime(150 * pitch, now);
  thud.frequency.exponentialRampToValueAtTime(68 * pitch, now + dur * .7);
  const thudFilt = ctx.createBiquadFilter();
  thudFilt.type = 'lowpass';
  thudFilt.frequency.value = 520;
  const thudEnv = ctx.createGain();
  thudEnv.gain.setValueAtTime(0.0006, now);
  thudEnv.gain.linearRampToValueAtTime(0.11 * vol, now + dur * .28);
  thudEnv.gain.exponentialRampToValueAtTime(0.0006, now + dur);
  thud.connect(thudFilt).connect(thudEnv);
  connectOut(thudEnv);
  thud.start(now);
  thud.stop(now + dur + 0.02);
  // The groan — a thin triangle creaking down the line, like rope paying
  // out under load, faint enough to never overpower the thud.
  const groan = ctx.createOscillator();
  groan.type = 'triangle';
  groan.frequency.setValueAtTime(420 * pitch, now + .05);
  groan.frequency.exponentialRampToValueAtTime(140 * pitch, now + dur * .85);
  const groanFilt = ctx.createBiquadFilter();
  groanFilt.type = 'bandpass';
  groanFilt.frequency.value = 900;
  groanFilt.Q.value = 1.7;
  const groanEnv = ctx.createGain();
  groanEnv.gain.setValueAtTime(0.0006, now + .05);
  groanEnv.gain.linearRampToValueAtTime(0.045 * vol, now + dur * .34);
  groanEnv.gain.exponentialRampToValueAtTime(0.0006, now + dur);
  groan.connect(groanFilt).connect(groanEnv);
  connectOut(groanEnv);
  groan.start(now + .05);
  groan.stop(now + dur + 0.02);
  groan.onended = () => cleanup([thud, thudFilt, thudEnv, groan, groanFilt, groanEnv]);
}

// Latch: the line catching at the gate — a sharp metallic click of
// the latch jaws clamping, then a faint feathered release of the
// air off the catch, the ratchet working through its catch.
// Distinct from 'knot' (a deep sawtooth straining under the line),
// 'snag' (a bright snap with a spin-out) and 'stall' (a warm tone
// sagging to a hold and back): this one is bright and short — a
// quick click of the jaws and a soft let-go, never a long rattle.
function latchCue(c) {
  const { ctx, now, vol, pitch, noise, connectOut, cleanup } = c;
  const dur = 0.5;
  const nodes = [];
  // The click — a short high-passed noise flick at the tips, like the
  // jaws clamping home.
  const src = ctx.createBufferSource();
  src.buffer = noise.white;
  const clickFilt = ctx.createBiquadFilter();
  clickFilt.type = 'bandpass';
  clickFilt.frequency.setValueAtTime(2700 * pitch, now);
  clickFilt.Q.value = 3.6;
  const clickEnv = ctx.createGain();
  clickEnv.gain.setValueAtTime(0.0006, now);
  clickEnv.gain.linearRampToValueAtTime(0.085 * vol, now + 0.012);
  clickEnv.gain.exponentialRampToValueAtTime(0.0006, now + 0.075);
  src.connect(clickFilt).connect(clickEnv);
  connectOut(clickEnv);
  src.start(now, Math.random() * 3, 0.09);
  src.stop(now + 0.095);
  nodes.push(src, clickFilt, clickEnv);
  // The jaw — a short triangle tick falling home, like the latch
  // dropping the catch.
  const [jaw, jawEnv] = tone(c, 'triangle',
    [['set', 760 * pitch, now], ['exp', 1420 * pitch, now + 0.032]],
    [['set', 0.0006, now], ['lin', 0.05 * vol, now + 0.02], ['exp', 0.0006, now + 0.115]],
    now, now + 0.125,
  );
  nodes.push(jaw, jawEnv);
  // The release — a thin feathery rise of the air slipping off the
  // latch, like the ratchet letting the catch go.
  const rel = ctx.createOscillator();
  rel.type = 'sine';
  rel.frequency.setValueAtTime(1180 * pitch, now + 0.07);
  rel.frequency.exponentialRampToValueAtTime(620 * pitch, now + dur);
  const relFilt = ctx.createBiquadFilter();
  relFilt.type = 'bandpass';
  relFilt.frequency.value = 1900;
  relFilt.Q.value = 2.1;
  const relEnv = ctx.createGain();
  relEnv.gain.setValueAtTime(0.0006, now + 0.07);
  relEnv.gain.linearRampToValueAtTime(0.042 * vol, now + 0.15);
  relEnv.gain.exponentialRampToValueAtTime(0.0006, now + dur);
  rel.connect(relFilt).connect(relEnv);
  connectOut(relEnv);
  rel.start(now + 0.07);
  rel.stop(now + dur + 0.02);
  rel.onended = () => cleanup([...nodes, rel, relFilt, relEnv]);
}

// Beat: the wind shove on a hard beat — a band-passed noise burst
// swelling hard off a low body, like the gust itself arriving and
// then dying. Distinct from 'static' (a blur of short-period
// crackles), 'stall' (a warm tone sagging under itself) and 'latch'
// (a sharp click): this is one hard lateral shove with no click and
// no sag, so the beat lands as a rhythm rather than a buzz.
function beatCue({ ctx, now, vol, pitch, noise, connectOut, cleanup }) {
  const dur = 0.62;
  const nodes = [];
  // The gust — band-passed white noise swelling hard and then dying.
  const src = ctx.createBufferSource();
  src.buffer = noise.white;
  const filt = ctx.createBiquadFilter();
  filt.type = 'bandpass';
  filt.frequency.setValueAtTime(320 * pitch, now);
  filt.frequency.exponentialRampToValueAtTime(190 * pitch, now + dur * .8);
  filt.Q.value = 1.2;
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0006, now);
  env.gain.linearRampToValueAtTime(0.11 * vol, now + dur * .22);
  env.gain.exponentialRampToValueAtTime(0.0006, now + dur);
  src.connect(filt).connect(env);
  connectOut(env);
  src.start(now, Math.random() * 3, 1.4);
  src.stop(now + dur + 0.02);
  nodes.push(src, filt, env);
  // The body — a low triangle riding under the shove, the gust's own
  // weight on the plane, dying as the gust lets go.
  const body = ctx.createOscillator();
  body.type = 'triangle';
  body.frequency.setValueAtTime(74 * pitch, now);
  body.frequency.exponentialRampToValueAtTime(52 * pitch, now + dur);
  const bodyFilt = ctx.createBiquadFilter();
  bodyFilt.type = 'lowpass';
  bodyFilt.frequency.value = 240;
  const bodyEnv = ctx.createGain();
  bodyEnv.gain.setValueAtTime(0.0006, now);
  bodyEnv.gain.linearRampToValueAtTime(0.06 * vol, now + dur * .18);
  bodyEnv.gain.exponentialRampToValueAtTime(0.0006, now + dur);
  body.connect(bodyFilt).connect(bodyEnv);
  connectOut(bodyEnv);
  body.start(now);
  body.stop(now + dur + 0.02);
  body.onended = () => cleanup([...nodes, body, bodyFilt, bodyEnv]);
}

// Spring: the elastic harness — a short pitched pluck with a fast
// downward pitch slip and a bright shimmer — the spring releasing.
// Distinct from 'snag' (a tearing noise burst), 'latch' (a sharp
// click) and 'beat' (a hard lateral shove): this is a soft twang,
// never a tear, never a click, never a shove — a spring note riding
// the line, so the flick reads as the ring rather than as a bang.
function springCue({ ctx, now, vol, pitch, noise, connectOut, cleanup }) {
  const dur = 0.46;
  const nodes = [];
  // The pluck — a sine that drops as the spring lets go, the ring itself.
  const body = ctx.createOscillator();
  body.type = 'sine';
  body.frequency.setValueAtTime(196 * pitch, now);
  body.frequency.exponentialRampToValueAtTime(94 * pitch, now + dur * .72);
  const bodyFilt = ctx.createBiquadFilter();
  bodyFilt.type = 'lowpass';
  bodyFilt.frequency.value = 720;
  const bodyEnv = ctx.createGain();
  bodyEnv.gain.setValueAtTime(0.0006, now);
  bodyEnv.gain.linearRampToValueAtTime(0.13 * vol, now + 0.02);
  bodyEnv.gain.exponentialRampToValueAtTime(0.0006, now + dur);
  body.connect(bodyFilt).connect(bodyEnv);
  connectOut(bodyEnv);
  body.start(now);
  body.stop(now + dur + 0.02);
  nodes.push(body, bodyFilt, bodyEnv);
  // The shimmer — a bright overtone riding the ring down, the spring's
  // own decay heard on the line rather than the pace.
  const pad = ctx.createOscillator();
  pad.type = 'triangle';
  pad.frequency.setValueAtTime(470 * pitch, now);
  const padFilt = ctx.createBiquadFilter();
  padFilt.type = 'bandpass';
  padFilt.frequency.value = 660;
  padFilt.Q.value = 2.4;
  const padEnv = ctx.createGain();
  padEnv.gain.setValueAtTime(0.0006, now);
  padEnv.gain.linearRampToValueAtTime(0.05 * vol, now + 0.03);
  padEnv.gain.exponentialRampToValueAtTime(0.0006, now + dur * .55);
  pad.connect(padFilt).connect(padEnv);
  connectOut(padEnv);
  pad.start(now);
  pad.stop(now + dur * .58 + 0.02);
  body.onended = () => cleanup([...nodes, pad, padFilt, padEnv]);
}

// Siphon: the line is a siphon — the charge ripped from the kite.
// A low whistle sliding down the line, a fine rattle ticking beneath —
// the harness draining. Distinct from 'drain' (three descending sine
// stages with a thinning shimmer) and 'fray' (one taut sag): this one
// slides in a single whistle with a buzz underneath, a siphon drawing
// through a line, never a ladder of steps, never a taut sag.
function siphonCue({ ctx, now, vol, pitch, connectOut, cleanup }) {
  const dur = 0.46;
  const nodes = [];
  // The draw — a sawtooth whistle sliding down the line.
  const body = ctx.createOscillator();
  body.type = 'sawtooth';
  body.frequency.setValueAtTime(540 * pitch, now);
  body.frequency.exponentialRampToValueAtTime(168 * pitch, now + dur * .8);
  const bodyFilt = ctx.createBiquadFilter();
  bodyFilt.type = 'lowpass';
  bodyFilt.frequency.value = 760;
  const bodyEnv = ctx.createGain();
  bodyEnv.gain.setValueAtTime(0.0006, now);
  bodyEnv.gain.linearRampToValueAtTime(0.11 * vol, now + 0.03);
  bodyEnv.gain.exponentialRampToValueAtTime(0.0006, now + dur);
  body.connect(bodyFilt).connect(bodyEnv);
  connectOut(bodyEnv);
  body.start(now);
  body.stop(now + dur + 0.02);
  nodes.push(body, bodyFilt, bodyEnv);
  // The rattle — a low buzz ticking beneath the whistle, the drain's
  // own engine, steady and thin, never a step, never a shimmer.
  const rattle = ctx.createOscillator();
  rattle.type = 'square';
  rattle.frequency.setValueAtTime(92 * pitch, now);
  rattle.frequency.exponentialRampToValueAtTime(46 * pitch, now + dur * .75);
  const rattleFilt = ctx.createBiquadFilter();
  rattleFilt.type = 'bandpass';
  rattleFilt.frequency.value = 135;
  rattleFilt.Q.value = 3.0;
  const rattleEnv = ctx.createGain();
  rattleEnv.gain.setValueAtTime(0.0006, now);
  rattleEnv.gain.linearRampToValueAtTime(0.045 * vol, now + 0.04);
  rattleEnv.gain.exponentialRampToValueAtTime(0.0006, now + dur * .82);
  rattle.connect(rattleFilt).connect(rattleEnv);
  connectOut(rattleEnv);
  rattle.start(now);
  rattle.stop(now + dur + 0.02);
  rattle.onended = () => cleanup([...nodes, rattle, rattleFilt, rattleEnv]);
}

// Bloom: the ring opening with the streak — a soft warm swell with a
// bright shimmer, petals opening. Distinct from 'spark' (a flare
// bursting) and 'heat' (a warm sawtooth line climbing in steps):
// this is a slow opening breath, never a burst, never a ladder, so the
// perfect pass reads as the window opening rather than a bang.
function bloomCue({ ctx, now, vol, pitch, connectOut, cleanup }) {
  const dur = 0.5;
  const nodes = [];
  // The swell — a warm sine swelling in, the window opening.
  const body = ctx.createOscillator();
  body.type = 'sine';
  body.frequency.setValueAtTime(220 * pitch, now);
  body.frequency.exponentialRampToValueAtTime(330 * pitch, now + dur * .6);
  const bodyFilt = ctx.createBiquadFilter();
  bodyFilt.type = 'lowpass';
  bodyFilt.frequency.value = 720;
  const bodyEnv = ctx.createGain();
  bodyEnv.gain.setValueAtTime(0.0006, now);
  bodyEnv.gain.linearRampToValueAtTime(0.1 * vol, now + dur * .28);
  bodyEnv.gain.exponentialRampToValueAtTime(0.0006, now + dur);
  body.connect(bodyFilt).connect(bodyEnv);
  connectOut(bodyEnv);
  body.start(now);
  body.stop(now + dur + 0.02);
  nodes.push(body, bodyFilt, bodyEnv);
  // The shimmer — a bright triangle riding the opening, the window's
  // own new light.
  const pad = ctx.createOscillator();
  pad.type = 'triangle';
  pad.frequency.setValueAtTime(660 * pitch, now);
  pad.frequency.exponentialRampToValueAtTime(990 * pitch, now + dur * .5);
  const padFilt = ctx.createBiquadFilter();
  padFilt.type = 'bandpass';
  padFilt.frequency.value = 1180;
  padFilt.Q.value = 2.6;
  const padEnv = ctx.createGain();
  padEnv.gain.setValueAtTime(0.0006, now);
  padEnv.gain.linearRampToValueAtTime(0.048 * vol, now + dur * .32);
  padEnv.gain.exponentialRampToValueAtTime(0.0006, now + dur);
  pad.connect(padFilt).connect(padEnv);
  connectOut(padEnv);
  pad.start(now);
  pad.stop(now + dur + 0.02);
  body.onended = () => cleanup([...nodes, pad, padFilt, padEnv]);
}

// Ledger: the clock is the streak — a soft register stamp, the banked
// seconds taking the credit. Distinct from 'spark' (a flare burst),
// 'bloom' (a slow opening breath) and 'heat' (a warm sawtooth line):
// this is a sharp, short tick — the register taking the credit — never
// a burst, never a breath, never a ladder.
function ledgerCue(c) {
  const { ctx, now, vol, pitch, connectOut, cleanup } = c;
  const dur = 0.34;
  const nodes = [];
  // The stamp — a short rising square chirp, the register taking the hit.
  const tick = ctx.createOscillator();
  tick.type = 'square';
  tick.frequency.setValueAtTime(880 * pitch, now);
  tick.frequency.exponentialRampToValueAtTime(1320 * pitch, now + dur * .4);
  const tickFilt = ctx.createBiquadFilter();
  tickFilt.type = 'bandpass';
  tickFilt.frequency.value = 1180;
  tickFilt.Q.value = 2.2;
  const tickEnv = ctx.createGain();
  tickEnv.gain.setValueAtTime(0.0006, now);
  tickEnv.gain.linearRampToValueAtTime(0.075 * vol, now + 0.012);
  tickEnv.gain.exponentialRampToValueAtTime(0.0006, now + dur * .72);
  tick.connect(tickFilt).connect(tickEnv);
  connectOut(tickEnv);
  tick.start(now);
  tick.stop(now + dur + 0.02);
  nodes.push(tick, tickFilt, tickEnv);
  // The tape — a quiet low sine riding up under the stamp, the credit
  // settling in the time sheet.
  const [tape, tapeEnv] = tone(c, 'sine',
    [['set', 220 * pitch, now], ['exp', 440 * pitch, now + dur * .8]],
    [['set', 0.0006, now], ['lin', 0.05 * vol, now + dur * .4], ['exp', 0.0006, now + dur]],
    now, now + dur + 0.02,
  );
  tick.onended = () => cleanup([...nodes, tape, tapeEnv]);
}

function droneCue({ ctx, now, vol, connectOut, cleanup }) {
  const phrases = [[720, 960, 1180], [880, 660, 1040], [580, 820, 980, 1320]];
  const seq = phrases[Math.floor(Math.random() * phrases.length)];
  const nodes = [];
  seq.forEach((hz, i) => {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const st = now + i * 0.075;
    osc.frequency.setValueAtTime(hz, st);
    osc.frequency.exponentialRampToValueAtTime(hz * 1.18, st + 0.06);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, st);
    env.gain.linearRampToValueAtTime(0.18 * vol, st + 0.01);
    env.gain.exponentialRampToValueAtTime(0.0008, st + 0.075);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 0.085);
    nodes.push(osc, env);
    if (i === seq.length - 1) osc.onended = () => cleanup(nodes);
  });
}

function radarCue(c) {
  const { now, vol, cleanup } = c;
  const [osc, env] = tone(c, 'sine',
    [['set', 520, now], ['exp', 140, now + 0.6]],
    [['set', 0.001, now], ['lin', 0.28 * vol, now + 0.02], ['exp', 0.0008, now + 0.72]],
    now, now + 0.76,
  );
  osc.onended = () => cleanup([osc, env]);
}

function coffeeCue({ ctx, now, vol, name, noise, connectOut, cleanup }) {
  const src = ctx.createBufferSource();
  src.buffer = noise.pink;
  const filt = ctx.createBiquadFilter();
  filt.type = 'bandpass';
  const dur = name === 'dockDoor' ? 1.1 : 0.85;
  filt.Q.value = name === 'coffee' ? 1.8 : 4.2;
  filt.frequency.setValueAtTime(name === 'dockDoor' ? 150 : name === 'coffee' ? 2400 : 420, now);
  filt.frequency.exponentialRampToValueAtTime(name === 'dockDoor' ? 420 : name === 'coffee' ? 1600 : 1480, now + dur * 0.6);
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.001, now);
  env.gain.linearRampToValueAtTime(0.28 * vol, now + 0.08);
  env.gain.exponentialRampToValueAtTime(0.0008, now + dur);
  src.connect(filt).connect(env);
  connectOut(env);
  src.onended = () => cleanup([src, filt, env]);
  src.start(now, Math.random() * 2, dur + 0.05);
}

function knockCue(c) {
  const { now, vol, cleanup } = c;
  const [osc, env] = tone(c, 'triangle',
    [['set', 160, now], ['exp', 62, now + 0.14]],
    [['set', 0.001, now], ['lin', 0.42 * vol, now + 0.008], ['exp', 0.0008, now + 0.16]],
    now, now + 0.18,
  );
  osc.onended = () => cleanup([osc, env]);
}

function relayCue({ ctx, now, vol, connectOut, cleanup }) {
  const seq = [440, 523.25, 659.25, 523.25, 783.99];
  const nodes = [];
  seq.forEach((hz, i) => {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const st = now + i * 0.14;
    osc.frequency.setValueAtTime(hz, st);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, st);
    env.gain.linearRampToValueAtTime(0.2 * vol, st + 0.02);
    env.gain.exponentialRampToValueAtTime(0.0008, st + 0.36);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 0.4);
    nodes.push(osc, env);
    if (i === seq.length - 1) osc.onended = () => cleanup(nodes);
  });
}

// Signal Ridge beacon re-arm: a low warm "clunk" as the spire locks in,
// then a rising servo sweep and a glass ping — a deliberate landmark cue,
// distinct from the generic survey chime and from the relay chirp.
function signalCue(c) {
  const { ctx, now, vol, pitch, noise, connectOut, cleanup } = c;
  const nodes = [];
  const [thud, thudEnv] = tone(c, 'triangle',
    [['set', 150 * pitch, now], ['exp', 64 * pitch, now + 0.16]],
    [['set', 0.001, now], ['lin', 0.34 * vol, now + 0.008], ['exp', 0.0008, now + 0.2]],
    now, now + 0.22,
  );
  nodes.push(thud, thudEnv);

  const src = ctx.createBufferSource();
  src.buffer = noise.pink;
  const filt = ctx.createBiquadFilter();
  filt.type = 'bandpass';
  filt.Q.value = 2.4;
  filt.frequency.setValueAtTime(420 * pitch, now);
  filt.frequency.exponentialRampToValueAtTime(2400 * pitch, now + 0.3);
  const sweepEnv = ctx.createGain();
  sweepEnv.gain.setValueAtTime(0.0008, now);
  sweepEnv.gain.linearRampToValueAtTime(0.1 * vol, now + 0.1);
  sweepEnv.gain.exponentialRampToValueAtTime(0.0006, now + 0.36);
  src.connect(filt).connect(sweepEnv);
  connectOut(sweepEnv);
  src.start(now, Math.random() * 2, 0.38);
  nodes.push(src, filt, sweepEnv);

  const st = now + 0.3;
  const [ping, pingEnv] = tone(c, 'sine',
    [['set', 1174.66 * pitch, st]],
    [['set', 0.0005, st], ['lin', 0.14 * vol, st + 0.02], ['exp', 0.0006, st + 0.75]],
    st, st + 0.78,
  );
  nodes.push(ping, pingEnv);
  ping.onended = () => cleanup(nodes);
}

// Resonant Choir Spire: the full 5-species harmonic chord struck as one
// toll — a slow-attack pad in the species frequencies (412 / 528 / 349.23 /
// 659.25 / 784 Hz) with a faint glass tail, distinct from the beacon's
// clunk/sweep/ping and the relay's chirp.
function choirCue({ ctx, now, vol, pitch, connectOut, cleanup }) {
  const nodes = [];
  const species = [412.0, 528.0, 349.23, 659.25, 784.0];
  species.forEach((hz, i) => {
    const st = now + i * 0.055;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(hz * pitch, st);
    osc.detune.setValueAtTime((i - 2) * 5, st);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0006, st);
    env.gain.linearRampToValueAtTime(0.34 * vol / Math.sqrt(species.length), st + 0.24);
    env.gain.exponentialRampToValueAtTime(0.0007, st + 2.0 + i * 0.08);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 2.3);
    nodes.push(osc, env);
    if (i === species.length - 1) osc.onended = () => cleanup(nodes);
  });
}

// Piezo Cavity listen: a low deep anchor (slow attack, deep mantle), a
// rising piezo sweep, and a glass ping an octave over the spire's top —
// a deliberate "the landmark answers" cue, distinct from the beacon's
// clunk/sweep/ping and the spire's five-species toll.
function cavityCue(c) {
  const { ctx, now, vol, pitch, noise, connectOut, cleanup } = c;
  const nodes = [];
  const [anchor, anchorEnv] = tone(c, 'triangle',
    [['set', 98 * pitch, now]],
    [['set', 0.0006, now], ['lin', 0.34 * vol, now + 0.1], ['exp', 0.0007, now + 1.5]],
    now, now + 1.55,
  );
  nodes.push(anchor, anchorEnv);

  const src = ctx.createBufferSource();
  src.buffer = noise.pink;
  const filt = ctx.createBiquadFilter();
  filt.type = 'bandpass';
  filt.Q.value = 3.1;
  filt.frequency.setValueAtTime(300 * pitch, now + 0.05);
  filt.frequency.exponentialRampToValueAtTime(1450 * pitch, now + 0.62);
  const sweepEnv = ctx.createGain();
  sweepEnv.gain.setValueAtTime(0.0006, now + 0.05);
  sweepEnv.gain.linearRampToValueAtTime(0.13 * vol, now + 0.28);
  sweepEnv.gain.exponentialRampToValueAtTime(0.0006, now + 0.68);
  src.connect(filt).connect(sweepEnv);
  connectOut(sweepEnv);
  src.start(now + 0.05, Math.random() * 2, 0.66);
  nodes.push(src, filt, sweepEnv);

  const st = now + 0.42;
  const [ping, pingEnv] = tone(c, 'sine',
    [['set', 1318.5 * pitch, st]],
    [['set', 0.0005, st], ['lin', 0.12 * vol, st + 0.02], ['exp', 0.0006, st + 0.85]],
    st, st + 0.88,
  );
  nodes.push(ping, pingEnv);
  ping.onended = () => cleanup(nodes);
}

// Meridian Lens survey: a low warm "thunk" as the instrument settles,
// then a thin bright glass chime, then a slow low anchor — a deliberate
// "the survey is live" cue, distinct from the beacon's clunk/sweep/ping
// and the spire's five-species toll. Kept bright and thin so the ridge
// reads as an instrument rather than a waymark.
function surveyCue(c) {
  const { now, vol, pitch, cleanup } = c;
  const nodes = [];
  const [settle, settleEnv] = tone(c, 'triangle',
    [['set', 132 * pitch, now], ['exp', 74 * pitch, now + 0.12]],
    [['set', 0.001, now], ['lin', 0.26 * vol, now + 0.01], ['exp', 0.0007, now + 0.22]],
    now, now + 0.24,
  );
  nodes.push(settle, settleEnv);

  const st = now + 0.12;
  const [chime, chimeEnv] = tone(c, 'sine',
    [['set', 1567.98 * pitch, st], ['set', 2093.0 * pitch, st + 0.05]],
    [['set', 0.0004, st], ['lin', 0.16 * vol, st + 0.02], ['exp', 0.0006, st + 0.5]],
    st, st + 0.54,
  );
  nodes.push(chime, chimeEnv);

  const [anchor, anchorEnv] = tone(c, 'sine',
    [['set', 392 * pitch, now + 0.18]],
    [['set', 0.0005, now + 0.18], ['lin', 0.14 * vol, now + 0.3], ['exp', 0.0006, now + 0.95]],
    now + 0.18, now + 1.0,
  );
  nodes.push(anchor, anchorEnv);
  anchor.onended = () => cleanup(nodes);
}

// Windvane wind reading: a soft low notch as the vane settles, then a
// thin silver whistle climbing the pitch with a faint catch at the top —
// a deliberate "the wind is logged" cue, distinct from the lens's survey
// (heavier settle + glass chime) and the cavity's piezo sweep. Thin and
// high so the ridge reads as a wind instrument, not a waymark.
function vaneCue(c) {
  const { now, vol, pitch, cleanup } = c;
  const nodes = [];
  const [settle, settleEnv] = tone(c, 'triangle',
    [['set', 185 * pitch, now], ['exp', 124 * pitch, now + 0.1]],
    [['set', 0.001, now], ['lin', 0.2 * vol, now + 0.012], ['exp', 0.0007, now + 0.2]],
    now, now + 0.22,
  );
  nodes.push(settle, settleEnv);

  const st = now + 0.1;
  const [whistle, whistleEnv] = tone(c, 'sine',
    [['set', 1318.5 * pitch, st], ['exp', 1760 * pitch, st + 0.1]],
    [['set', 0.0004, st], ['lin', 0.14 * vol, st + 0.03], ['exp', 0.0006, st + 0.46]],
    st, st + 0.5,
  );
  nodes.push(whistle, whistleEnv);

  // A faint catch under the whistle — the anemometer's feather settling.
  const [catch_, catchEnv] = tone(c, 'sine',
    [['set', 2217 * pitch, st + 0.03]],
    [['set', 0.0003, st + 0.03], ['lin', 0.055 * vol, st + 0.07], ['exp', 0.0005, st + 0.34]],
    st + 0.03, st + 0.38,
  );
  nodes.push(catch_, catchEnv);

  whistle.onended = () => cleanup(nodes);
}

// Driftstones ring: a soft warm notch as the stones catch the air, then a
// three-note chime ladder (a fifth and octave) with a slow settle and a
// faint breath shimmer at the top — a deliberate "the circle answers"
// cue, distinct from the vane's thin whistle, the hollow's thud-ratchet
// and the lens's survey chime. Wider and gentler than every instrument cue.
function driftstoneCue(c) {
  const { ctx, now, vol, pitch, noise, connectOut, cleanup } = c;
  const nodes = [];
  const [settle, settleEnv] = tone(c, 'triangle',
    [['set', 156 * pitch, now], ['exp', 104 * pitch, now + 0.1]],
    [['set', 0.001, now], ['lin', 0.22 * vol, now + 0.012], ['exp', 0.0007, now + 0.2]],
    now, now + 0.22,
  );
  nodes.push(settle, settleEnv);

  // The chime ladder — three soft triangle partials climbing a fifth and
  // octave, each slow-attacking and slow-decaying, like a hand lifting a
  // hanging chime against the wind.
  const ladder = [523.25, 659.25, 784.0];
  ladder.forEach((hz, i) => {
    const st = now + 0.06 + i * 0.09;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(hz * pitch, st);
    osc.detune.setValueAtTime((i - 1) * 7, st);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0006, st);
    env.gain.linearRampToValueAtTime(0.24 * vol / Math.sqrt(ladder.length), st + 0.05);
    env.gain.exponentialRampToValueAtTime(0.0006, st + 1.0 + i * 0.14);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 1.35);
    nodes.push(osc, env);
    if (i === ladder.length - 1) osc.onended = () => cleanup(nodes);
  });

  // A faint breath shimmer at the ladder's top — the stones settling back
  // into the air rather than ringing a bell.
  const src = ctx.createBufferSource();
  src.buffer = noise.pink;
  const filt = ctx.createBiquadFilter();
  filt.type = 'bandpass';
  filt.Q.value = 2.1;
  filt.frequency.setValueAtTime(1180 * pitch, now + 0.12);
  filt.frequency.exponentialRampToValueAtTime(880 * pitch, now + 0.42);
  const breathEnv = ctx.createGain();
  breathEnv.gain.setValueAtTime(0.0005, now + 0.12);
  breathEnv.gain.linearRampToValueAtTime(0.05 * vol, now + 0.24);
  breathEnv.gain.exponentialRampToValueAtTime(0.0005, now + 0.46);
  src.connect(filt).connect(breathEnv);
  connectOut(breathEnv);
  src.start(now + 0.12, Math.random() * 2, 0.34);
  nodes.push(src, filt, breathEnv);
}

// Dusk Gate opening: a low warm notch as the lintel settles into the
// dusk, a two-note ladder (a fifth, then the octave) with a slow settle
// and a faint low breath shimmer — a deliberate "the way is open" cue,
// distinct from the driftstones' three-note ladder (warmer and lower)
// and the hollow's thud-and-ratchet (no ratchet — the gate opens softly).
function duskgateCue(c) {
  const { ctx, now, vol, pitch, noise, connectOut, cleanup } = c;
  const nodes = [];
  const [notch, notchEnv] = tone(c, 'triangle',
    [['set', 98 * pitch, now], ['exp', 65 * pitch, now + 0.13]],
    [['set', 0.001, now], ['lin', 0.26 * vol, now + 0.012], ['exp', 0.0007, now + 0.24]],
    now, now + 0.26,
  );
  nodes.push(notch, notchEnv);

  // The two-note ladder — two soft triangle partials climbing a fifth and
  // octave, each slow-attacking and slow-decaying, like a hand lifting
  // the dusk through the arch.
  const ladder = [261.63, 392.0];
  ladder.forEach((hz, i) => {
    const st = now + 0.07 + i * 0.12;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(hz * pitch, st);
    osc.detune.setValueAtTime((i - 0.5) * 9, st);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0006, st);
    env.gain.linearRampToValueAtTime(0.24 * vol / Math.sqrt(ladder.length), st + 0.05);
    env.gain.exponentialRampToValueAtTime(0.0006, st + 1.05 + i * 0.18);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 1.45);
    nodes.push(osc, env);
    if (i === ladder.length - 1) osc.onended = () => cleanup(nodes);
  });

  // A faint warm breath shimmer at the ladder's top — the dusk settling
  // through the arch rather than ringing a bell.
  const src = ctx.createBufferSource();
  src.buffer = noise.pink;
  const filt = ctx.createBiquadFilter();
  filt.type = 'bandpass';
  filt.Q.value = 2.3;
  filt.frequency.setValueAtTime(760 * pitch, now + 0.12);
  filt.frequency.exponentialRampToValueAtTime(540 * pitch, now + 0.46);
  const breathEnv = ctx.createGain();
  breathEnv.gain.setValueAtTime(0.0005, now + 0.12);
  breathEnv.gain.linearRampToValueAtTime(0.05 * vol, now + 0.26);
  breathEnv.gain.exponentialRampToValueAtTime(0.0005, now + 0.5);
  src.connect(filt).connect(breathEnv);
  connectOut(breathEnv);
  src.start(now + 0.12, Math.random() * 2, 0.36);
  nodes.push(src, filt, breathEnv);
}

// Wayside Shelter rest: a soft wood settle as the lamp catches, a faint
// ceramic tick as the basin settles, a low two-note ladder (a fifth, then
// the octave) and a faint breath shimmer — a deliberate "the road rests a
// moment" cue, distinct from the vane's thin whistle, the hollow's
// thud-ratchet and the lens's survey chime. Warmer and quieter than every
// ridge instrument.
function shelterCue(c) {
  const { ctx, now, vol, pitch, noise, connectOut, cleanup } = c;
  const nodes = [];
  const [settle, settleEnv] = tone(c, 'triangle',
    [['set', 138 * pitch, now], ['exp', 92 * pitch, now + 0.1]],
    [['set', 0.001, now], ['lin', 0.22 * vol, now + 0.012], ['exp', 0.0007, now + 0.2]],
    now, now + 0.22,
  );
  nodes.push(settle, settleEnv);

  // A soft ceramic tick — the kettle settling back — like a hand resting
  // on the basin rim.
  const [tick, tickEnv] = tone(c, 'triangle',
    [['set', 668 * pitch, now + 0.12]],
    [['set', 0.0006, now + 0.12], ['lin', 0.12 * vol, now + 0.135], ['exp', 0.0005, now + 0.24]],
    now + 0.12, now + 0.26,
  );
  nodes.push(tick, tickEnv);

  // The two-note ladder — soft sines climbing a fifth and octave, like a
  // lamp being lit in a room that is otherwise quiet.
  const ladder = [174.61, 261.63];
  ladder.forEach((hz, i) => {
    const st = now + 0.16 + i * 0.14;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(hz * pitch, st);
    osc.detune.setValueAtTime((i - 0.5) * 6, st);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0006, st);
    env.gain.linearRampToValueAtTime(0.26 * vol / Math.sqrt(ladder.length), st + 0.06);
    env.gain.exponentialRampToValueAtTime(0.0006, st + 1.0 + i * 0.16);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 1.3);
    nodes.push(osc, env);
    if (i === ladder.length - 1) osc.onended = () => cleanup(nodes);
  });

  // A faint warm breath shimmer at the ladder's top — the road settling
  // rather than ringing a bell.
  const src = ctx.createBufferSource();
  src.buffer = noise.pink;
  const filt = ctx.createBiquadFilter();
  filt.type = 'bandpass';
  filt.Q.value = 2.2;
  filt.frequency.setValueAtTime(640 * pitch, now + 0.2);
  filt.frequency.exponentialRampToValueAtTime(460 * pitch, now + 0.5);
  const breathEnv = ctx.createGain();
  breathEnv.gain.setValueAtTime(0.0005, now + 0.2);
  breathEnv.gain.linearRampToValueAtTime(0.05 * vol, now + 0.32);
  breathEnv.gain.exponentialRampToValueAtTime(0.0005, now + 0.55);
  src.connect(filt).connect(breathEnv);
  connectOut(breathEnv);
  src.start(now + 0.2, Math.random() * 2, 0.36);
  nodes.push(src, filt, breathEnv);
}

// Dry Well look: a deep dry thud as the rope settles over the mouth, a
// soft rope-creak, a low two-note ladder and a faint glass echo up through
// the shaft — a deliberate "the well answers" cue, distinct from the
// shelter's warm lamp rest, the hollow's ratchet and the gate's notch.
function wellCue(c) {
  const { ctx, now, vol, pitch, connectOut, cleanup } = c;
  const nodes = [];
  const [thud, thudEnv] = tone(c, 'triangle',
    [['set', 74 * pitch, now], ['exp', 41 * pitch, now + 0.18]],
    [['set', 0.001, now], ['lin', 0.30 * vol, now + 0.012], ['exp', 0.0007, now + 0.26]],
    now, now + 0.28,
  );
  nodes.push(thud, thudEnv);

  // A soft rope-creak — a dry wooden settle over the mouth.
  const [creak, creakEnv] = tone(c, 'triangle',
    [['set', 118 * pitch, now + 0.10], ['exp', 72 * pitch, now + 0.24]],
    [['set', 0.0008, now + 0.10], ['lin', 0.16 * vol, now + 0.13], ['exp', 0.0006, now + 0.28]],
    now + 0.10, now + 0.30,
  );
  nodes.push(creak, creakEnv);

  // A low two-note ladder — E3 then B3, a fifth — like a rope being drawn up.
  const ladder = [164.81, 246.94];
  ladder.forEach((hz, i) => {
    const st = now + 0.16 + i * 0.14;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(hz * pitch, st);
    osc.detune.setValueAtTime((i - 0.5) * 5, st);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0006, st);
    env.gain.linearRampToValueAtTime(0.24 * vol / Math.sqrt(ladder.length), st + 0.06);
    env.gain.exponentialRampToValueAtTime(0.0006, st + 0.95 + i * 0.14);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 1.24);
    nodes.push(osc, env);
    if (i === ladder.length - 1) osc.onended = () => cleanup(nodes);
  });

  // A faint glass echo up through the shaft — the well answering.
  const [ping, pingEnv] = tone(c, 'sine',
    [['set', 880 * pitch, now + 0.30]],
    [['set', 0.0005, now + 0.30], ['lin', 0.05 * vol, now + 0.32], ['exp', 0.0005, now + 0.62]],
    now + 0.30, now + 0.64,
  );
  nodes.push(ping, pingEnv);
}

// Hollow Spire awakening: a low warm thud as the broken mechanism locks
// in, a two-click ratchet as the dead rotor spools, a slow low sweep and
// a cold glass ping — a deliberate "the ruin wakes" cue, distinct from
// the beacon's clunk/sweep/ping, the lens's settle/chime and the vane's
// whistle. Duller and colder than every engineered landmark.
function hollowCue(c) {
  const { ctx, now, vol, pitch, noise, connectOut, cleanup } = c;
  const nodes = [];
  const [thud, thudEnv] = tone(c, 'triangle',
    [['set', 96 * pitch, now], ['exp', 54 * pitch, now + 0.2]],
    [['set', 0.001, now], ['lin', 0.3 * vol, now + 0.01], ['exp', 0.0007, now + 0.26]],
    now, now + 0.28,
  );
  nodes.push(thud, thudEnv);

  // A two-click ratchet — the broken mechanism catching, not a smooth sweep.
  for (let i = 0; i < 2; i++) {
    const st = now + 0.06 + i * 0.11;
    const src = ctx.createBufferSource();
    src.buffer = noise.pink;
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.Q.value = 3.4;
    filt.frequency.value = 520 * pitch;
    const clickEnv = ctx.createGain();
    clickEnv.gain.setValueAtTime(0.0006, st);
    clickEnv.gain.linearRampToValueAtTime(0.16 * vol, st + 0.01);
    clickEnv.gain.exponentialRampToValueAtTime(0.0006, st + 0.07);
    src.connect(filt).connect(clickEnv);
    connectOut(clickEnv);
    src.start(st, Math.random() * 2, 0.09);
    nodes.push(src, filt, clickEnv);
  }

  const src = ctx.createBufferSource();
  src.buffer = noise.pink;
  const filt = ctx.createBiquadFilter();
  filt.type = 'bandpass';
  filt.Q.value = 2.8;
  filt.frequency.setValueAtTime(240 * pitch, now + 0.1);
  filt.frequency.exponentialRampToValueAtTime(760 * pitch, now + 0.42);
  const sweepEnv = ctx.createGain();
  sweepEnv.gain.setValueAtTime(0.0006, now + 0.1);
  sweepEnv.gain.linearRampToValueAtTime(0.07 * vol, now + 0.26);
  sweepEnv.gain.exponentialRampToValueAtTime(0.0006, now + 0.46);
  src.connect(filt).connect(sweepEnv);
  connectOut(sweepEnv);
  src.start(now + 0.1, Math.random() * 2, 0.44);
  nodes.push(src, filt, sweepEnv);

  const st = now + 0.36;
  const [ping, pingEnv] = tone(c, 'sine',
    [['set', 1760 * pitch, st], ['exp', 1567.98 * pitch, st + 0.3]],
    [['set', 0.0005, st], ['lin', 0.13 * vol, st + 0.02], ['exp', 0.0006, st + 0.72]],
    st, st + 0.76,
  );
  nodes.push(ping, pingEnv);
  ping.onended = () => cleanup(nodes);
}

// Pale Crag read: a soft glassy chime as the quartz seam catches the
// light — a bright body and a soft fifth anchor through a slow breath, a
// deliberate "the stone answers" cue, distinct from the well's dry thud,
// the shelter's warm lamp, the lens's settle chime and the hollow's ratchet.
function cragCue(c) {
  const { now, vol, pitch, cleanup } = c;
  const nodes = [];
  const [chime, chimeEnv] = tone(c, 'sine',
    [['set', 784 * pitch, now], ['exp', 880 * pitch, now + 0.30]],
    [['set', 0.0006, now], ['lin', 0.20 * vol, now + 0.025], ['exp', 0.0006, now + 0.85]],
    now, now + 0.88,
  );
  nodes.push(chime, chimeEnv);

  // A soft fifth anchor beneath — the stone settling, not a singer.
  const [anchor, anchorEnv] = tone(c, 'triangle',
    [['set', 587.33 * pitch, now + 0.10]],
    [['set', 0.0006, now + 0.10], ['lin', 0.13 * vol, now + 0.17], ['exp', 0.0006, now + 1.05]],
    now + 0.10, now + 1.1,
  );
  nodes.push(anchor, anchorEnv);
  anchor.onended = () => cleanup(nodes);

  // A faint dusk breath up through the seam — a soft, slow swell.
  const [breath, breathEnv] = tone(c, 'sine',
    [['set', 1174.66 * pitch, now + 0.16], ['exp', 1318.51 * pitch, now + 0.42]],
    [['set', 0.0005, now + 0.16], ['lin', 0.05 * vol, now + 0.22], ['exp', 0.0005, now + 0.55]],
    now + 0.16, now + 0.58,
  );
  nodes.push(breath, breathEnv);
}

// Gale Horn ring: a low warm brass breath rising through a bandpass, a
// soft mid-glass bell at the lip and a low rolling rumble — a deliberate
// "the horn sounds" cue, distinct from the beacon's clunk/sweep/ping,
// the spire's chorus, the lens's settle chime, the well's dry thud and
// the hollow's cold ratchet.
function hornCue(c) {
  const { ctx, now, vol, pitch, noise, connectOut, cleanup } = c;
  const nodes = [];
  const [breath, breathEnv] = tone(c, 'triangle',
    [['set', 130.81 * pitch, now], ['exp', 196.0 * pitch, now + 0.34]],
    [['set', 0.001, now], ['lin', 0.20 * vol, now + 0.05], ['exp', 0.0007, now + 1.05]],
    now, now + 1.08,
  );
  nodes.push(breath, breathEnv);

  const src = ctx.createBufferSource();
  src.buffer = noise.pink;
  const filt = ctx.createBiquadFilter();
  filt.type = 'bandpass';
  filt.Q.value = 1.9;
  filt.frequency.setValueAtTime(300 * pitch, now);
  filt.frequency.exponentialRampToValueAtTime(840 * pitch, now + 0.38);
  const nEnv = ctx.createGain();
  nEnv.gain.setValueAtTime(0.0006, now);
  nEnv.gain.linearRampToValueAtTime(0.10 * vol, now + 0.09);
  nEnv.gain.exponentialRampToValueAtTime(0.0006, now + 0.62);
  src.connect(filt).connect(nEnv);
  connectOut(nEnv);
  src.start(now, Math.random() * 2, 0.66);
  nodes.push(src, filt, nEnv);

  const bell = ctx.createOscillator();
  bell.type = 'sine';
  bell.frequency.setValueAtTime(659.25 * pitch, now + 0.12); // E5
  const bellEnv = ctx.createGain();
  bellEnv.gain.setValueAtTime(0.0005, now + 0.12);
  bellEnv.gain.linearRampToValueAtTime(0.14 * vol, now + 0.16);
  bellEnv.gain.exponentialRampToValueAtTime(0.0006, now + 1.24);
  bell.connect(bellEnv);
  connectOut(bellEnv);
  bell.start(now + 0.12);
  bell.stop(now + 1.26);
  nodes.push(bell, bellEnv);

  const rumble = ctx.createOscillator();
  rumble.type = 'sine';
  rumble.frequency.setValueAtTime(65.41 * pitch, now); // C2
  const rumbleEnv = ctx.createGain();
  rumbleEnv.gain.setValueAtTime(0.001, now);
  rumbleEnv.gain.linearRampToValueAtTime(0.10 * vol, now + 0.06);
  rumbleEnv.gain.exponentialRampToValueAtTime(0.0005, now + 0.78);
  rumble.connect(rumbleEnv);
  connectOut(rumbleEnv);
  rumble.start(now);
  rumble.stop(now + 0.82);
  nodes.push(rumble, rumbleEnv);
  bell.onended = () => cleanup(nodes);
}

// Windharp play: a glassy cascade of six rising reed tones — the
// six-note scale of the harp — with a low woody strike anchoring the
// bottom and a faint slow swell beneath, distinct from the cairn's
// three-note cascade, the dial's wood tick and the horn's brass breath.
function harpCue(c) {
  const { ctx, now, vol, pitch, connectOut, cleanup } = c;
  const nodes = [];
  const notes = [329.63, 392.0, 493.88, 659.25, 783.99, 987.77]; // E4 G4 B4 E5 G5 B5
  notes.forEach((hz, i) => {
    const st = now + i * 0.07;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(hz * pitch, st);
    osc.detune.setValueAtTime((i - 2.5) * 3.5, st);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0006, st);
    env.gain.linearRampToValueAtTime(0.20 * vol / Math.sqrt(notes.length), st + 0.03);
    env.gain.exponentialRampToValueAtTime(0.0006, st + 1.25 + i * 0.12);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 1.5);
    nodes.push(osc, env);
    if (i === notes.length - 1) osc.onended = () => cleanup(nodes);
  });

  // A low woody strike anchoring the bottom of the scale — the harp being
  // struck, not a bell tolling.
  const anchor = ctx.createOscillator();
  anchor.type = 'triangle';
  anchor.frequency.setValueAtTime(196.0 * pitch, now); // G3
  anchor.frequency.exponentialRampToValueAtTime(98.0 * pitch, now + 0.16);
  const anchorEnv = ctx.createGain();
  anchorEnv.gain.setValueAtTime(0.0006, now);
  anchorEnv.gain.linearRampToValueAtTime(0.22 * vol, now + 0.015);
  anchorEnv.gain.exponentialRampToValueAtTime(0.0006, now + 0.42);
  anchor.connect(anchorEnv);
  connectOut(anchorEnv);
  anchor.start(now);
  anchor.stop(now + 0.45);
  nodes.push(anchor, anchorEnv);

  // A faint slow swell beneath the last note — the reeds breathing in.
  const [swell, swellEnv] = tone(c, 'sine',
    [['set', 329.63 * pitch, now + 0.30]],
    [['set', 0.0005, now + 0.30], ['lin', 0.08 * vol, now + 0.38], ['exp', 0.0005, now + 1.05]],
    now + 0.30, now + 1.10,
  );
  nodes.push(swell, swellEnv);
}

// Survey Kite hoist: a papery lift-off whoosh as the canopy rises, a
// bright three-note whistle cascade travelling up the streamer tail,
// and a faint slow breath beneath — a distinct "the kite rises" cue,
// separate from the horn's brass breath, the harp's six-note cascade
// and the sunstalk's papery mint chime.
function kiteCue(c) {
  const { ctx, now, vol, pitch, noise, connectOut, cleanup } = c;
  const nodes = [];
  // A wide rising papery sweep — the kite lifting off the mast.
  const whooshSrc = ctx.createBufferSource();
  whooshSrc.buffer = noise.pink;
  const whooshFilter = ctx.createBiquadFilter();
  whooshFilter.type = 'bandpass';
  whooshFilter.Q.value = 1.15;
  whooshFilter.frequency.setValueAtTime(420 * pitch, now);
  whooshFilter.frequency.exponentialRampToValueAtTime(2400 * pitch, now + 0.34);
  whooshFilter.frequency.exponentialRampToValueAtTime(640 * pitch, now + 0.80);
  const whooshEnv = ctx.createGain();
  whooshEnv.gain.setValueAtTime(0.0005, now);
  whooshEnv.gain.linearRampToValueAtTime(0.16 * vol, now + 0.16);
  whooshEnv.gain.exponentialRampToValueAtTime(0.0005, now + 0.85);
  whooshSrc.connect(whooshFilter).connect(whooshEnv);
  connectOut(whooshEnv);
  whooshSrc.start(now);
  whooshSrc.stop(now + 0.90);
  nodes.push(whooshSrc, whooshFilter, whooshEnv);

  // A bright three-note whistle cascade travelling up the tail — E6,
  // A6 and E7 — glassy fins riding the last third of the sweep.
  const notes = [1318.5, 1760.0, 2637.0]; // E6 A6 E7
  notes.forEach((hz, i) => {
    const st = now + 0.10 + i * 0.09;
    const [osc, env] = tone(c, 'sine',
      [['set', hz * pitch, st], ['exp', hz * 1.5 * pitch, st + 0.22]],
      [['set', 0.0006, st], ['lin', 0.20 * vol / Math.sqrt(notes.length), st + 0.05], ['exp', 0.0006, st + 0.55 + i * 0.10]],
      st, st + 0.75,
    );
    nodes.push(osc, env);
    if (i === notes.length - 1) osc.onended = () => cleanup(nodes);
  });

  // A faint slow swell beneath the last note — the tail settling in.
  const settle = ctx.createOscillator();
  settle.type = 'sine';
  settle.frequency.setValueAtTime(659.25 * pitch, now + 0.34); // E5
  const settleEnv = ctx.createGain();
  settleEnv.gain.setValueAtTime(0.0005, now + 0.34);
  settleEnv.gain.linearRampToValueAtTime(0.07 * vol, now + 0.44);
  settleEnv.gain.exponentialRampToValueAtTime(0.0005, now + 0.95);
  settle.connect(settleEnv);
  connectOut(settleEnv);
  settle.start(now + 0.34);
  settle.stop(now + 1.0);
  nodes.push(settle, settleEnv);
}

// Starwell look: a faint airy sweep as the pool shivers, a three-note
// shimmer cascade rising past the rim, and a slow quiet swell beneath —
// a deliberate "the well answers" cue, distinct from the kite's papery
// whistle, the well's dry rope-creak and the lagoon's glug.
function starwellCue(c) {
  const { ctx, now, vol, pitch, noise, connectOut, cleanup } = c;
  const nodes = [];
  // A faint airy sweep — a breath of cold night air rolling out of the mouth.
  const sweepSrc = ctx.createBufferSource();
  sweepSrc.buffer = noise.pink;
  const sweepFilter = ctx.createBiquadFilter();
  sweepFilter.type = 'bandpass';
  sweepFilter.Q.value = 1.35;
  sweepFilter.frequency.setValueAtTime(900 * pitch, now);
  sweepFilter.frequency.exponentialRampToValueAtTime(2100 * pitch, now + 0.30);
  sweepFilter.frequency.exponentialRampToValueAtTime(820 * pitch, now + 0.72);
  const sweepEnv = ctx.createGain();
  sweepEnv.gain.setValueAtTime(0.0005, now);
  sweepEnv.gain.linearRampToValueAtTime(0.11 * vol, now + 0.14);
  sweepEnv.gain.exponentialRampToValueAtTime(0.0005, now + 0.78);
  sweepSrc.connect(sweepFilter).connect(sweepEnv);
  connectOut(sweepEnv);
  sweepSrc.start(now, Math.random(), 0.85);
  nodes.push(sweepSrc, sweepFilter, sweepEnv);

  // A three-note shimmer cascade past the rim — E6, G6, B6, glassy fins
  // riding the last third of the sweep.
  const notes = [1318.5, 1568.0, 1975.5]; // E6 G6 B6
  notes.forEach((hz, i) => {
    const st = now + 0.10 + i * 0.10;
    const [osc, env] = tone(c, 'sine',
      [['set', hz * pitch, st], ['exp', hz * 1.5 * pitch, st + 0.24]],
      [['set', 0.0006, st], ['lin', 0.17 * vol / Math.sqrt(notes.length), st + 0.05], ['exp', 0.0006, st + 0.62 + i * 0.10]],
      st, st + 0.82,
    );
    nodes.push(osc, env);
    if (i === notes.length - 1) osc.onended = () => cleanup(nodes);
  });

  // A faint slow swell beneath the last note — the sky holding still.
  const swell = ctx.createOscillator();
  swell.type = 'sine';
  swell.frequency.setValueAtTime(659.25 * pitch, now + 0.34); // E5
  const swellEnv = ctx.createGain();
  swellEnv.gain.setValueAtTime(0.0005, now + 0.34);
  swellEnv.gain.linearRampToValueAtTime(0.055 * vol, now + 0.44);
  swellEnv.gain.exponentialRampToValueAtTime(0.0005, now + 0.98);
  swell.connect(swellEnv);
  connectOut(swellEnv);
  swell.start(now + 0.34);
  swell.stop(now + 1.0);
  nodes.push(swell, swellEnv);
}

// Hourglass read: a warm woody chime as the sand jumps, a fine glassy
// cascade rising through the glass and a low slow breath beneath — a
// deliberate "the instrument answers" cue, distinct from the kite's
// papery whistle, the starwell's starlight shimmer and the well's dry
// rope-creak.
function hourglassCue(c) {
  const { ctx, now, vol, pitch, connectOut, cleanup } = c;
  const nodes = [];
  const now2 = now;
  // A warm woody chime — a slim bronze mallet tapping the waist.
  const bronze = ctx.createOscillator();
  bronze.type = 'triangle';
  bronze.frequency.setValueAtTime(392 * pitch, now2); // G4
  bronze.frequency.exponentialRampToValueAtTime(196 * pitch, now2 + 0.20);
  const bronzeEnv = ctx.createGain();
  bronzeEnv.gain.setValueAtTime(0.001, now2);
  bronzeEnv.gain.linearRampToValueAtTime(0.22 * vol, now2 + 0.04);
  bronzeEnv.gain.exponentialRampToValueAtTime(0.0006, now2 + 0.55);
  bronze.connect(bronzeEnv);
  connectOut(bronzeEnv);
  bronze.start(now2);
  bronze.stop(now2 + 0.60);
  nodes.push(bronze, bronzeEnv);

  // A fine glassy tick cascade — the sand jumping chamber to chamber.
  const ticks = [1318.5, 1568.0, 1975.5]; // E6 G6 B6
  ticks.forEach((hz, i) => {
    const st = now2 + 0.10 + i * 0.09;
    const [tick, tickEnv] = tone(c, 'sine',
      [['set', hz * pitch, st], ['exp', hz * 1.4 * pitch, st + 0.20]],
      [['set', 0.0006, st], ['lin', 0.13 * vol / Math.sqrt(ticks.length), st + 0.05], ['exp', 0.0006, st + 0.48 + i * 0.06]],
      st, st + 0.60,
    );
    nodes.push(tick, tickEnv);
    if (i === ticks.length - 1) tick.onended = () => cleanup(nodes);
  });

  // A low slow breath beneath the last tick — the hour rolling on.
  const breath = ctx.createOscillator();
  breath.type = 'sine';
  breath.frequency.setValueAtTime(261.63 * pitch, now2 + 0.30); // C4
  const breathEnv = ctx.createGain();
  breathEnv.gain.setValueAtTime(0.0005, now2 + 0.30);
  breathEnv.gain.linearRampToValueAtTime(0.055 * vol, now2 + 0.42);
  breathEnv.gain.exponentialRampToValueAtTime(0.0005, now2 + 0.94);
  breath.connect(breathEnv);
  connectOut(breathEnv);
  breath.start(now2 + 0.30);
  breath.stop(now2 + 0.98);
  nodes.push(breath, breathEnv);
}

// Sage Tree stir: a soft woody thunk through the bark, a papery leaf
// sweep as the crown shivers, a warm three-note wood cascade rising off
// the crown and a faint slow breath beneath — the sound of a living tree,
// distinct from the sunstalk's mint chime, the kite's papery whoosh and
// the starwell's starlight shimmer.
function sagetreeCue({ ctx, now, vol, pitch, freq, noise, connectOut, cleanup }) {
  const nodes = [];
  // A soft woody thunk at the base — the bark answering the touch.
  const thunk = ctx.createOscillator();
  thunk.type = 'triangle';
  thunk.frequency.setValueAtTime(140 * pitch, now); // low F
  thunk.frequency.exponentialRampToValueAtTime(62 * pitch, now + 0.22);
  const thunkEnv = ctx.createGain();
  thunkEnv.gain.setValueAtTime(0.001, now);
  thunkEnv.gain.linearRampToValueAtTime(0.24 * vol, now + 0.02);
  thunkEnv.gain.exponentialRampToValueAtTime(0.0007, now + 0.38);
  thunk.connect(thunkEnv);
  connectOut(thunkEnv);
  thunk.start(now);
  thunk.stop(now + 0.42);
  nodes.push(thunk, thunkEnv);

  // A papery leaf sweep as the crown shivers — a broad band passing
  // over the crown like leaves flexing in the wind.
  const src = ctx.createBufferSource();
  src.buffer = noise.pink;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.Q.value = 1.6;
  bp.frequency.setValueAtTime(1350 * pitch, now);
  bp.frequency.exponentialRampToValueAtTime(420 * pitch, now + 0.42);
  const sweepEnv = ctx.createGain();
  sweepEnv.gain.setValueAtTime(0.0006, now);
  sweepEnv.gain.linearRampToValueAtTime(0.16 * vol, now + 0.05);
  sweepEnv.gain.exponentialRampToValueAtTime(0.0006, now + 0.46);
  src.connect(bp).connect(sweepEnv);
  connectOut(sweepEnv);
  src.start(now, Math.random(), 0.48);
  nodes.push(src, bp, sweepEnv);

  // A warm wood cascade — three rising tones, like branches answering
  // the stir, detuned a breath off each other.
  const notes = [392.0, 493.88, 587.33]; // G4 B4 D5
  notes.forEach((freq, i) => {
    const st = now + 0.06 + i * 0.09;
    const tone = ctx.createOscillator();
    tone.type = 'sine';
    tone.frequency.setValueAtTime(freq * pitch, st);
    tone.detune.value = (i - 1) * 5;
    const toneEnv = ctx.createGain();
    toneEnv.gain.setValueAtTime(0.0005, st);
    toneEnv.gain.linearRampToValueAtTime((0.19 - i * 0.03) * vol, st + 0.06);
    toneEnv.gain.exponentialRampToValueAtTime(0.0005, st + 0.86 + i * 0.08);
    tone.connect(toneEnv);
    connectOut(toneEnv);
    tone.start(st);
    tone.stop(st + 1.02);
    nodes.push(tone, toneEnv);
    if (i === notes.length - 1) tone.onended = () => cleanup(nodes);
  });

  // A faint slow breath beneath the last note — the crown breathing in.
  const swell = ctx.createOscillator();
  swell.type = 'sine';
  swell.frequency.setValueAtTime(196.0 * pitch, now + 0.10); // G3
  const swellEnv = ctx.createGain();
  swellEnv.gain.setValueAtTime(0.0005, now + 0.10);
  swellEnv.gain.linearRampToValueAtTime(0.075 * vol, now + 0.26);
  swellEnv.gain.exponentialRampToValueAtTime(0.0005, now + 1.12);
  swell.connect(swellEnv);
  connectOut(swellEnv);
  swell.start(now + 0.10);
  swell.stop(now + 1.16);
  nodes.push(swell, swellEnv);
}


// Glowcap wake: a low rounded pluck through the stem as the ring wakes,
// a wide ivory breath stirring the night-light and a warm three-note
// cascade rising off the caps — a deliberate "the ring wakes" cue,
// distinct from the sunstalk's mint chime, the kite's papery whoosh and
// the hourglass's sand cascade.
function glowcapCue({ ctx, now, vol, pitch, noise, connectOut, cleanup }) {
  const nodes = [];
  // A low rounded pluck at the stem — the ring answering the touch.
  const pluck = ctx.createOscillator();
  pluck.type = 'triangle';
  pluck.frequency.setValueAtTime(196.0 * pitch, now); // G3
  pluck.frequency.exponentialRampToValueAtTime(82.41 * pitch, now + 0.22);
  const pluckEnv = ctx.createGain();
  pluckEnv.gain.setValueAtTime(0.001, now);
  pluckEnv.gain.linearRampToValueAtTime(0.26 * vol, now + 0.025);
  pluckEnv.gain.exponentialRampToValueAtTime(0.0007, now + 0.36);
  pluck.connect(pluckEnv);
  connectOut(pluckEnv);
  pluck.start(now);
  pluck.stop(now + 0.38);
  nodes.push(pluck, pluckEnv);

  // A wide ivory breath stirring the night-light — a slow high shimmer
  // rising through a bandpass, like the air over the open plains waking.
  const sweepSrc = ctx.createBufferSource();
  sweepSrc.buffer = noise.pink;
  const sweepFilter = ctx.createBiquadFilter();
  sweepFilter.type = 'bandpass';
  sweepFilter.Q.value = 1.35;
  sweepFilter.frequency.setValueAtTime(760 * pitch, now + 0.06);
  sweepFilter.frequency.exponentialRampToValueAtTime(1720 * pitch, now + 0.34);
  sweepFilter.frequency.exponentialRampToValueAtTime(700 * pitch, now + 0.80);
  const sweepEnv = ctx.createGain();
  sweepEnv.gain.setValueAtTime(0.0005, now + 0.06);
  sweepEnv.gain.linearRampToValueAtTime(0.12 * vol, now + 0.20);
  sweepEnv.gain.exponentialRampToValueAtTime(0.0005, now + 0.86);
  sweepSrc.connect(sweepFilter).connect(sweepEnv);
  connectOut(sweepEnv);
  sweepSrc.start(now + 0.06, Math.random(), 0.92);
  nodes.push(sweepSrc, sweepFilter, sweepEnv);

  // A warm three-note cascade rising off the caps — C5, E5, G5, the
  // frontier's own night-light, glassy fins riding the sweep.
  const notes = [523.25, 659.25, 783.99]; // C5 E5 G5
  notes.forEach((hz, i) => {
    const st = now + 0.10 + i * 0.10;
    const tone = ctx.createOscillator();
    tone.type = 'sine';
    tone.frequency.setValueAtTime(hz * pitch, st);
    tone.detune.value = (i - 1) * 4;
    const toneEnv = ctx.createGain();
    toneEnv.gain.setValueAtTime(0.0005, st);
    toneEnv.gain.linearRampToValueAtTime(0.17 * vol / Math.sqrt(notes.length), st + 0.06);
    toneEnv.gain.exponentialRampToValueAtTime(0.0005, st + 0.78 + i * 0.08);
    tone.connect(toneEnv);
    connectOut(toneEnv);
    tone.start(st);
    tone.stop(st + 0.95);
    nodes.push(tone, toneEnv);
    if (i === notes.length - 1) tone.onended = () => cleanup(nodes);
  });

  // A faint slow breath beneath the last note — the ring holding its light.
  const swell = ctx.createOscillator();
  swell.type = 'sine';
  swell.frequency.setValueAtTime(261.63 * pitch, now + 0.30); // C4
  const swellEnv = ctx.createGain();
  swellEnv.gain.setValueAtTime(0.0005, now + 0.30);
  swellEnv.gain.linearRampToValueAtTime(0.060 * vol, now + 0.46);
  swellEnv.gain.exponentialRampToValueAtTime(0.0005, now + 1.05);
  swell.connect(swellEnv);
  connectOut(swellEnv);
  swell.start(now + 0.30);
  swell.stop(now + 1.10);
  nodes.push(swell, swellEnv);
}

// Moth Roost: a fluttering cluster of fine papery wingbeats over the head
// disc, a low rounded anchor at the post and a soft three-note airy chime
// rising off the moths — the sound of a living roost, distinct from the
// glowcap's ivory breath, the hearth's crackle and the kite's lift-off.
function roostCue(c) {
  const { ctx, now, vol, pitch, noise, connectOut, cleanup } = c;
  const nodes = [];
  // A low rounded anchor at the post base — the roost settling under the touch.
  const [pluck, pluckEnv] = tone(c, 'triangle',
    [['set', 164.81 * pitch, now], ['exp', 82.41 * pitch, now + 0.20]],
    [['set', 0.001, now], ['lin', 0.24 * vol, now + 0.022], ['exp', 0.0007, now + 0.34]],
    now, now + 0.36,
  );
  nodes.push(pluck, pluckEnv);

  // The flutter — a tight band of fine noise through a bandpass, sweeping
  // upward fast like a wingbeat trill, softer after the first two beats.
  const beatTimes = [0.04, 0.13, 0.24, 0.38];
  beatTimes.forEach((dt, i) => {
    const src = ctx.createBufferSource();
    src.buffer = noise.pink;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 5.5;
    bp.frequency.setValueAtTime(2350 * pitch, now + dt);
    bp.frequency.exponentialRampToValueAtTime(1450 * pitch, now + dt + 0.05);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0006, now + dt);
    env.gain.linearRampToValueAtTime((0.20 - i * 0.030) * vol, now + dt + 0.010);
    env.gain.exponentialRampToValueAtTime(0.0006, now + dt + 0.065);
    src.connect(bp).connect(env);
    connectOut(env);
    src.start(now + dt, Math.random(), 0.08);
    nodes.push(src, bp, env);
  });

  // A soft three-note airy cascade rising off the moths — G5, B5, D6, the
  // frontier's own evening song, with a detuned glassy finish.
  const notes = [784.00, 987.77, 1174.66]; // G5 B5 D6
  notes.forEach((hz, i) => {
    const st = now + 0.16 + i * 0.12;
    const tone = ctx.createOscillator();
    tone.type = 'sine';
    tone.frequency.setValueAtTime(hz * pitch, st);
    tone.detune.value = (i - 1) * 5;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0005, st);
    env.gain.linearRampToValueAtTime(0.135 * vol / Math.sqrt(notes.length), st + 0.06);
    env.gain.exponentialRampToValueAtTime(0.0005, st + 0.82 + i * 0.10);
    tone.connect(env);
    connectOut(env);
    tone.start(st);
    tone.stop(st + 0.95);
    nodes.push(tone, env);
    if (i === notes.length - 1) tone.onended = () => cleanup(nodes);
  });

  // A faint slow breath beneath the last note — the roost holding its light.
  const [breath, breathEnv] = tone(c, 'sine',
    [['set', 392.00 * pitch, now + 0.34]],
    [['set', 0.0005, now + 0.34], ['lin', 0.062 * vol, now + 0.50], ['exp', 0.0005, now + 1.10]],
    now + 0.34, now + 1.16,
  );
  nodes.push(breath, breathEnv);
}

// Compass: a soft brass tick as the needle catches, a low brass anchor beneath
// it, and a slow two-note brass cascade rising onto the bearing — a deliberate
// "the needle reads home" cue, distinct from the dial's pale-gold chime and the
// cairn's amber cascade.
function compassCue(c) {
  const { ctx, now, vol, pitch, connectOut, cleanup } = c;
  const nodes = [];
  // A soft brass tick at the foot — the needle catching its bearing.
  const [tick, tickEnv] = tone(c, 'triangle',
    [['set', 320 * pitch, now], ['exp', 185 * pitch, now + 0.085]],
    [['set', 0.001, now], ['lin', 0.30 * vol, now + 0.009], ['exp', 0.0006, now + 0.10]],
    now, now + 0.12,
  );
  nodes.push(tick, tickEnv);

  // A low brass anchor beneath the tick — the post's warm undertow.
  const [anchor, anchorEnv] = tone(c, 'triangle',
    [['set', 146.83 * pitch, now], ['exp', 73.41 * pitch, now + 0.24]],
    [['set', 0.001, now], ['lin', 0.19 * vol, now + 0.026], ['exp', 0.0007, now + 0.40]],
    now, now + 0.42,
  );
  nodes.push(anchor, anchorEnv);

  // A two-note brass cascade rising onto the bearing — D4 into A4.
  const notes = [293.66, 440.0];
  notes.forEach((hz, i) => {
    const st = now + 0.15 + i * 0.16;
    const tone = ctx.createOscillator();
    tone.type = 'sine';
    tone.frequency.setValueAtTime(hz * pitch, st);
    tone.detune.value = (i - 0.5) * 6;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0005, st);
    env.gain.linearRampToValueAtTime(0.15 * vol / Math.sqrt(notes.length), st + 0.06);
    env.gain.exponentialRampToValueAtTime(0.0005, st + 0.88);
    tone.connect(env);
    connectOut(env);
    tone.start(st);
    tone.stop(st + 0.95);
    nodes.push(tone, env);
    if (i === notes.length - 1) tone.onended = () => cleanup(nodes);
  });

  // A faint slow breath beneath the last note — the needle holding its bearing.
  const [breath, breathEnv] = tone(c, 'sine',
    [['set', 220.00 * pitch, now + 0.36]],
    [['set', 0.0005, now + 0.36], ['lin', 0.055 * vol, now + 0.52], ['exp', 0.0005, now + 1.14]],
    now + 0.36, now + 1.18,
  );
  nodes.push(breath, breathEnv);
}

// Orrery: a soft clockwork tick as the sun catches, a low warm anchor beneath
// it and a slow three-note amber cascade rising through the arms — a deliberate
// "the planets pass" cue, distinct from the compass's two-note brass cascade,
// the hourglass's sand cascade and the starwell's three-note shimmer.
function orreryCue(c) {
  const { ctx, now, vol, pitch, connectOut, cleanup } = c;
  const nodes = [];
  // A soft clockwork tick at the foot — the sun catching its orbit.
  const [tick, tickEnv] = tone(c, 'triangle',
    [['set', 340 * pitch, now], ['exp', 195 * pitch, now + 0.085]],
    [['set', 0.001, now], ['lin', 0.28 * vol, now + 0.009], ['exp', 0.0006, now + 0.10]],
    now, now + 0.12,
  );
  nodes.push(tick, tickEnv);

  // A low warm anchor beneath the tick — the pillar's warm undertow.
  const [anchor, anchorEnv] = tone(c, 'triangle',
    [['set', 246.94 * pitch, now], ['exp', 123.47 * pitch, now + 0.24]],
    [['set', 0.001, now], ['lin', 0.19 * vol, now + 0.026], ['exp', 0.0007, now + 0.42]],
    now, now + 0.44,
  );
  nodes.push(anchor, anchorEnv);

  // A three-note amber cascade rising through the arms — B4 into D5 into F5.
  const notes = [493.88, 587.33, 739.99];
  notes.forEach((hz, i) => {
    const st = now + 0.15 + i * 0.17;
    const tone = ctx.createOscillator();
    tone.type = 'sine';
    tone.frequency.setValueAtTime(hz * pitch, st);
    tone.detune.value = (i - 1) * 6;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0005, st);
    env.gain.linearRampToValueAtTime(0.13 * vol / Math.sqrt(notes.length), st + 0.06);
    env.gain.exponentialRampToValueAtTime(0.0005, st + 0.88);
    tone.connect(env);
    connectOut(env);
    tone.start(st);
    tone.stop(st + 0.95);
    nodes.push(tone, env);
    if (i === notes.length - 1) tone.onended = () => cleanup(nodes);
  });

  // A faint slow breath beneath the last note — the small sky holding still.
  const [breath, breathEnv] = tone(c, 'sine',
    [['set', 293.66 * pitch, now + 0.40]],
    [['set', 0.0005, now + 0.40], ['lin', 0.055 * vol, now + 0.58], ['exp', 0.0005, now + 1.20]],
    now + 0.40, now + 1.24,
  );
  nodes.push(breath, breathEnv);
}

// Lantern Post: a warm lamp-catch — a soft brass knock as the lamp catches,
// a low warm anchor beneath it and a slow three-note ember cascade rising
// off the cage — a deliberate "the lamp holds the night" cue, distinct from
// the shelter's soft lamp breath, the hearth's low thud and the orrery's
// clockwork tick.
function lanternpostCue(c) {
  const { ctx, now, vol, pitch, connectOut, cleanup } = c;
  const nodes = [];
  // A soft brass knock at the foot — the lamp catching its first flame.
  const [knock, knockEnv] = tone(c, 'triangle',
    [['set', 262.5 * pitch, now], ['exp', 130.0 * pitch, now + 0.085]],
    [['set', 0.0006, now], ['lin', 0.26 * vol, now + 0.009], ['exp', 0.0006, now + 0.11]],
    now, now + 0.13,
  );
  nodes.push(knock, knockEnv);
  // A low warm anchor beneath the knock — the lamp's own warm undertow.
  const [anchor, anchorEnv] = tone(c, 'triangle',
    [['set', 174.61 * pitch, now], ['exp', 87.31 * pitch, now + 0.24]],
    [['set', 0.0006, now], ['lin', 0.20 * vol, now + 0.026], ['exp', 0.0006, now + 0.40]],
    now, now + 0.42,
  );
  nodes.push(anchor, anchorEnv);
  // A three-note ember cascade rising off the cage — A3 into C4 into E4.
  const notes = [220.0, 261.63, 329.63];
  notes.forEach((hz, i) => {
    const st = now + 0.14 + i * 0.16;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(hz * pitch, st);
    osc.detune.setValueAtTime((i - 1) * 5, st);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0006, st);
    env.gain.linearRampToValueAtTime(0.12 * vol / Math.sqrt(notes.length), st + 0.06);
    env.gain.exponentialRampToValueAtTime(0.0006, st + 0.78);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 0.84);
    nodes.push(osc, env);
    if (i === notes.length - 1) osc.onended = () => cleanup(nodes);
  });
  // A faint slow breath beneath the last note — the lamp holding the night.
  const [breath, breathEnv] = tone(c, 'sine',
    [['set', 261.63 * pitch, now + 0.40]],
    [['set', 0.0006, now + 0.40], ['lin', 0.055 * vol, now + 0.58], ['exp', 0.0006, now + 1.20]],
    now + 0.40, now + 1.24,
  );
  nodes.push(breath, breathEnv);
}

// Chime Tree read: a soft woody knock at the foot as the tree catches, a
// four-note quartz cascade rising off the crown, a faint breeze sweeping
// through the chimes and a slow low anchor beneath — a deliberate "the tree
// chimes" cue, distinct from the harp's bow-and-bend six-note cascade, the
// orrery's clockwork tick and the lantern post's brass knock.
function chimetreeCue(c) {
  const { ctx, now, vol, pitch, noise, connectOut, cleanup } = c;
  const nodes = [];
  // A soft woody knock at the foot — the tree catching the wind.
  const [knock, knockEnv] = tone(c, 'triangle',
    [['set', 220.0 * pitch, now], ['exp', 110.0 * pitch, now + 0.085]],
    [['set', 0.001, now], ['lin', 0.26 * vol, now + 0.010], ['exp', 0.0006, now + 0.12]],
    now, now + 0.14,
  );
  nodes.push(knock, knockEnv);

  // A four-note quartz cascade rising off the crown — D5 into A5 into D6
  // into G6, the wind lifting in steps.
  const notes = [587.33, 880.0, 1174.66, 1568.0];
  notes.forEach((hz, i) => {
    const st = now + 0.12 + i * 0.13;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(hz * pitch, st);
    osc.detune.setValueAtTime((i - 1.5) * 6, st);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0006, st);
    env.gain.linearRampToValueAtTime(0.13 * vol / Math.sqrt(notes.length), st + 0.035);
    env.gain.exponentialRampToValueAtTime(0.0006, st + 0.72 + i * 0.18);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 1.0);
    nodes.push(osc, env);
    if (i === notes.length - 1) osc.onended = () => cleanup(nodes);
  });

  // A faint breeze sweeping through the chimes — the wind lifting and settling.
  const whooshSrc = ctx.createBufferSource();
  whooshSrc.buffer = noise.pink;
  const breeze = ctx.createBiquadFilter();
  breeze.type = 'bandpass';
  breeze.Q.value = 1.7;
  breeze.frequency.setValueAtTime(1250 * pitch, now);
  breeze.frequency.exponentialRampToValueAtTime(430 * pitch, now + 0.62);
  const whooshEnv = ctx.createGain();
  whooshEnv.gain.setValueAtTime(0.0008, now);
  whooshEnv.gain.linearRampToValueAtTime(0.13 * vol, now + 0.07);
  whooshEnv.gain.exponentialRampToValueAtTime(0.0006, now + 0.78);
  whooshSrc.connect(breeze).connect(whooshEnv);
  connectOut(whooshEnv);
  whooshSrc.start(now, Math.random(), 0.82);
  nodes.push(whooshSrc, breeze, whooshEnv);

  // A slow low anchor beneath the last note — the tree holding its breath.
  const [anchor, anchorEnv] = tone(c, 'triangle',
    [['set', 146.83 * pitch, now + 0.18]],
    [['set', 0.0006, now + 0.18], ['lin', 0.10 * vol, now + 0.32], ['exp', 0.0006, now + 0.98]],
    now + 0.18, now + 1.05,
  );
  nodes.push(anchor, anchorEnv);
}

// Fossil Ribcage read: a low hollow knock as the bones settle into the ground,
// a four-note bone cascade rising off the ridge and a slow low anchor beneath
// — a cavernous breath, distinct from the chime tree's bright quartz and the
// reeds' airy sweep.
function ribcageCue(c) {
  const { ctx, now, vol, pitch, noise, connectOut, cleanup } = c;
  const nodes = [];
  // A low hollow knock at the foot — the ribcage settling into the ground.
  const [knock, knockEnv] = tone(c, 'triangle',
    [['set', 164.81 * pitch, now], ['exp', 82.41 * pitch, now + 0.09]],
    [['set', 0.001, now], ['lin', 0.24 * vol, now + 0.012], ['exp', 0.0006, now + 0.13]],
    now, now + 0.15,
  );
  nodes.push(knock, knockEnv);

  // A four-note bone cascade rising off the ridge — C3 into E3 into A3 into D4,
  // the old bones waking in sequence.
  const notes = [130.81, 164.81, 220.0, 293.66];
  notes.forEach((hz, i) => {
    const st = now + 0.11 + i * 0.12;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(hz * pitch, st);
    osc.detune.setValueAtTime((i - 1.5) * 5, st);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0006, st);
    env.gain.linearRampToValueAtTime(0.12 * vol / Math.sqrt(notes.length), st + 0.04);
    env.gain.exponentialRampToValueAtTime(0.0006, st + 0.66 + i * 0.16);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 0.95);
    nodes.push(osc, env);
    if (i === notes.length - 1) osc.onended = () => cleanup(nodes);
  });

  // A faint wind sweeping off the ridge — the deep time drifting through the old
  // bones, a low hollow swell rather than a bright breeze.
  const whooshSrc = ctx.createBufferSource();
  whooshSrc.buffer = noise.pink;
  const breeze = ctx.createBiquadFilter();
  breeze.type = 'bandpass';
  breeze.Q.value = 1.9;
  breeze.frequency.setValueAtTime(700 * pitch, now);
  breeze.frequency.exponentialRampToValueAtTime(260 * pitch, now + 0.55);
  const whooshEnv = ctx.createGain();
  whooshEnv.gain.setValueAtTime(0.0008, now);
  whooshEnv.gain.linearRampToValueAtTime(0.11 * vol, now + 0.08);
  whooshEnv.gain.exponentialRampToValueAtTime(0.0006, now + 0.70);
  whooshSrc.connect(breeze).connect(whooshEnv);
  connectOut(whooshEnv);
  whooshSrc.start(now, Math.random(), 0.74);
  nodes.push(whooshSrc, breeze, whooshEnv);

  // A slow low anchor beneath the last note — the bones holding their breath.
  const [anchor, anchorEnv] = tone(c, 'triangle',
    [['set', 73.42 * pitch, now + 0.16]],
    [['set', 0.0006, now + 0.16], ['lin', 0.10 * vol, now + 0.32], ['exp', 0.0006, now + 0.92]],
    now + 0.16, now + 0.98,
  );
  nodes.push(anchor, anchorEnv);
}

// Dust Bell tap: a low woody thud as the stone rings, a wide dry dust
// whoosh rolling out off the basin and a faint dry low resonance — a
// deliberate "the basin exhales" cue, distinct from the horn's brass
// breath, the harp's six-note cascade and the well's rope-creak.
function dustbellCue(c) {
  const { ctx, now, vol, pitch, noise, connectOut, cleanup } = c;
  const nodes = [];
  const [thud, thudEnv] = tone(c, 'triangle',
    [['set', 128 * pitch, now], ['exp', 58 * pitch, now + 0.20]],
    [['set', 0.001, now], ['lin', 0.30 * vol, now + 0.014], ['exp', 0.0007, now + 0.30]],
    now, now + 0.32,
  );
  nodes.push(thud, thudEnv);

  // A wide descending dust whoosh — the fine dust rolling outward off the
  // basin, the one cue in the world that exhales.
  const whooshSrc = ctx.createBufferSource();
  whooshSrc.buffer = noise.pink;
  const whooshFilter = ctx.createBiquadFilter();
  whooshFilter.type = 'bandpass';
  whooshFilter.Q.value = 1.1;
  whooshFilter.frequency.setValueAtTime(880 * pitch, now);
  whooshFilter.frequency.exponentialRampToValueAtTime(240 * pitch, now + 0.75);
  const whooshEnv = ctx.createGain();
  whooshEnv.gain.setValueAtTime(0.001, now);
  whooshEnv.gain.linearRampToValueAtTime(0.26 * vol, now + 0.12);
  whooshEnv.gain.exponentialRampToValueAtTime(0.0007, now + 1.05);
  whooshSrc.connect(whooshFilter).connect(whooshEnv);
  connectOut(whooshEnv);
  whooshSrc.start(now, Math.random(), 1.1);
  nodes.push(whooshSrc, whooshFilter, whooshEnv);

  // A faint dry low resonance — the basin itself ringing once, dull and
  // dusty, beneath the whoosh.
  const [ring, ringEnv] = tone(c, 'sine',
    [['set', 98.0 * pitch, now]],
    [['set', 0.0006, now], ['lin', 0.16 * vol, now + 0.05], ['exp', 0.0006, now + 0.95]],
    now, now + 1.0,
  );
  nodes.push(ring, ringEnv);

  whooshSrc.onended = () => cleanup(nodes);
}

// Hearth stoke: a low warm thud as the log takes the strike, a
// stuttering crackle rolling off the fire and a faint warm swell
// beneath — the sound of a campfire held, distinct from the dustbell's
// wide dust whoosh, the shelter's lamp breath and the lagoon's glug.
function hearthCue(c) {
  const { ctx, now, vol, pitch, noise, connectOut, cleanup } = c;
  const nodes = [];
  const [thud, thudEnv] = tone(c, 'triangle',
    [['set', 96 * pitch, now], ['exp', 44 * pitch, now + 0.24]],
    [['set', 0.001, now], ['lin', 0.28 * vol, now + 0.018], ['exp', 0.0007, now + 0.34]],
    now, now + 0.36,
  );
  nodes.push(thud, thudEnv);

  // A stuttering crackle — four short noise ticks at irregular intervals,
  // each one softer than the last, the fire answering in pieces.
  const tickTimes = [0.02, 0.11, 0.23, 0.37];
  tickTimes.forEach((dt, i) => {
    const src = ctx.createBufferSource();
    src.buffer = noise.pink;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 3.2;
    bp.frequency.setValueAtTime(1150 * pitch, now + dt);
    bp.frequency.exponentialRampToValueAtTime(520 * pitch, now + dt + 0.09);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0006, now + dt);
    env.gain.linearRampToValueAtTime((0.22 - i * 0.04) * vol, now + dt + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0006, now + dt + 0.11);
    src.connect(bp).connect(env);
    connectOut(env);
    src.start(now + dt, Math.random(), 0.12);
    nodes.push(src, bp, env);
    if (i === tickTimes.length - 1) src.onended = () => cleanup(nodes);
  });

  // A faint warm swell beneath the last tick — the fire breathing in.
  const [swell, swellEnv] = tone(c, 'sine',
    [['set', 261.63 * pitch, now + 0.12]],
    [['set', 0.0005, now + 0.12], ['lin', 0.085 * vol, now + 0.22], ['exp', 0.0005, now + 1.05]],
    now + 0.12, now + 1.10,
  );
  nodes.push(swell, swellEnv);
}

// Sunstalk pinch: a soft papery sweep as the petals wake, a soft
// clustered chime as the bloom opens — three mint tones riding close
// together rather than rising, a held warm breath beneath — the sound
// of a living flower, distinct from the cairn's amber cascade, the
// hearth's crackle and the crag's glass.
function sunstalkCue(c) {
  const { ctx, now, vol, pitch, noise, connectOut, cleanup } = c;
  const nodes = [];
  // The papery sweep — a broad noise band passing over the bloom as the
  // petals wake, like a leaf flexing in the wind.
  const src = ctx.createBufferSource();
  src.buffer = noise.pink;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.Q.value = 1.9;
  bp.frequency.setValueAtTime(1500 * pitch, now);
  bp.frequency.exponentialRampToValueAtTime(560 * pitch, now + 0.26);
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0006, now);
  env.gain.linearRampToValueAtTime(0.20 * vol, now + 0.03);
  env.gain.exponentialRampToValueAtTime(0.0006, now + 0.30);
  src.connect(bp).connect(env);
  connectOut(env);
  src.start(now, Math.random(), 0.32);
  nodes.push(src, bp, env);

  // The bloom cascade — three mint tones riding close together, like a
  // chord rather than a ladder, detuned a breath off each other.
  const notes = [659.25 * pitch, 783.99 * pitch, 987.77 * pitch]; // E5, G5, B5
  notes.forEach((freq, i) => {
    const tone = ctx.createOscillator();
    tone.type = 'sine';
    tone.frequency.setValueAtTime(freq, now + 0.03 + i * 0.05);
    tone.detune.value = (i - 1) * 4;
    const toneEnv = ctx.createGain();
    toneEnv.gain.setValueAtTime(0.0005, now + 0.03 + i * 0.05);
    toneEnv.gain.linearRampToValueAtTime((0.17 - i * 0.03) * vol, now + 0.08 + i * 0.05);
    toneEnv.gain.exponentialRampToValueAtTime(0.0005, now + 0.92);
    tone.connect(toneEnv);
    connectOut(toneEnv);
    tone.start(now + 0.03 + i * 0.05);
    tone.stop(now + 0.98);
    nodes.push(tone, toneEnv);
  });

  // A faint warm breath beneath the chime — the bloom breathing in.
  const [swell, swellEnv] = tone(c, 'sine',
    [['set', 261.63 * pitch, now + 0.08]],
    [['set', 0.0005, now + 0.08], ['lin', 0.075 * vol, now + 0.20], ['exp', 0.0005, now + 1.05]],
    now + 0.08, now + 1.10,
  );
  swell.onended = () => cleanup(nodes);
  nodes.push(swell, swellEnv);
}

// Amber Cairn read: a small amber cascade as the seam catches the light —
// three rising struck glass tones like a reed comb, with a faint slow swell
// beneath — a deliberate "the cairn answers" cue, distinct from the crag's
// single chime, the well's dry thud and the shelter's warm lamp.
function cairnCue(c) {
  const { ctx, now, vol, pitch, connectOut, cleanup } = c;
  const nodes = [];
  const notes = [523.25, 659.25, 783.99]; // C5 E5 G5 — a simple up-wedge
  notes.forEach((hz, i) => {
    const st = now + i * 0.09;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(hz * pitch, st);
    osc.detune.setValueAtTime((i - 1) * 4, st);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0006, st);
    env.gain.linearRampToValueAtTime(0.22 * vol / Math.sqrt(notes.length), st + 0.02);
    env.gain.exponentialRampToValueAtTime(0.0006, st + 0.85 + i * 0.10);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 1.05);
    nodes.push(osc, env);
    if (i === notes.length - 1) osc.onended = () => cleanup(nodes);
  });

  // A faint slow swell beneath the last note — the seam breathing.
  const [swell, swellEnv] = tone(c, 'sine',
    [['set', 392.0 * pitch, now + 0.18]],
    [['set', 0.0005, now + 0.18], ['lin', 0.09 * vol, now + 0.24], ['exp', 0.0005, now + 0.72]],
    now + 0.18, now + 0.75,
  );
  nodes.push(swell, swellEnv);
}

// Sundial log: a wood tick (the gnomon settling onto the bearing) with a
// small glass chime and a faint swell beneath — the sound of the dial
// reading the sun, distinct from the well's dry thud, the vane's whistle
// and the cairn's amber cascade.
function dialCue(c) {
  const { ctx, now, vol, pitch, connectOut, cleanup } = c;
  const nodes = [];
  // The tick: a short, low knock.
  const [knock, knockEnv] = tone(c, 'triangle',
    [['set', 392.0 * pitch, now], ['exp', 196.0 * pitch, now + 0.09]],
    [['set', 0.0006, now], ['lin', 0.22 * vol, now + 0.008], ['exp', 0.0006, now + 0.12]],
    now, now + 0.14,
  );
  nodes.push(knock, knockEnv);

  // A small glass chime — a two-note rise, like the dial settling in.
  const notes = [659.25, 987.77]; // E5 B5
  notes.forEach((hz, i) => {
    const st = now + 0.10 + i * 0.12;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(hz * pitch, st);
    osc.detune.setValueAtTime(i * 4, st);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0006, st);
    env.gain.linearRampToValueAtTime(0.16 * vol, st + 0.02);
    env.gain.exponentialRampToValueAtTime(0.0006, st + 0.72);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 0.76);
    nodes.push(osc, env);
    if (i === notes.length - 1) osc.onended = () => cleanup(nodes);
  });

  // A faint warm swell beneath — the ridge reading the sky.
  const [swell, swellEnv] = tone(c, 'sine',
    [['set', 293.66 * pitch, now + 0.20]],
    [['set', 0.0005, now + 0.20], ['lin', 0.08 * vol, now + 0.26], ['exp', 0.0005, now + 0.68]],
    now + 0.20, now + 0.70,
  );
  nodes.push(swell, swellEnv);
}

// Sip the Stillwater Lagoon: a soft stone-rim settle as the cup dips, a
// low glassy glug, a slow rising lap shimmer and a faint high drip — a
// deliberate "the mirror answers" cue, distinct from the well's dry thud,
// the dial's knock and the cairn's amber cascade.
function lagoonCue(c) {
  const { now, vol, pitch, cleanup } = c;
  const nodes = [];
  // The rim settle: a low soft thud as the cup meets the still water.
  const [thud, thudEnv] = tone(c, 'triangle',
    [['set', 112 * pitch, now], ['exp', 62 * pitch, now + 0.14]],
    [['set', 0.001, now], ['lin', 0.20 * vol, now + 0.010], ['exp', 0.0007, now + 0.22]],
    now, now + 0.24,
  );
  nodes.push(thud, thudEnv);

  // The glug: a soft low sine sliding half a step, like the cup tipping.
  const [glug, glugEnv] = tone(c, 'sine',
    [['set', 352 * pitch, now + 0.12], ['exp', 268 * pitch, now + 0.34]],
    [['set', 0.0006, now + 0.12], ['lin', 0.22 * vol, now + 0.17], ['exp', 0.0006, now + 0.44]],
    now + 0.12, now + 0.46,
  );
  nodes.push(glug, glugEnv);

  // The rising lap: a slow glass-ish harmonic climbing over the cup — the
  // water answering.
  const [lap, lapEnv] = tone(c, 'sine',
    [['set', 660 * pitch, now + 0.22], ['exp', 990 * pitch, now + 0.78]],
    [['set', 0.0005, now + 0.22], ['lin', 0.11 * vol, now + 0.42], ['exp', 0.0005, now + 0.98]],
    now + 0.22, now + 1.02,
  );
  nodes.push(lap, lapEnv);

  // A faint high drip: one bright droplet echoing off the trough.
  const [drip, dripEnv] = tone(c, 'sine',
    [['set', 1560 * pitch, now + 0.46], ['exp', 1182 * pitch, now + 0.58]],
    [['set', 0.0005, now + 0.46], ['lin', 0.05 * vol, now + 0.48], ['exp', 0.0005, now + 0.68]],
    now + 0.46, now + 0.70,
  );
  nodes.push(drip, dripEnv);

  drip.onended = () => cleanup(nodes);
}

function orbBounceCue(c) {
  const { now, vol, pitch, cleanup } = c;
  const [osc, env] = tone(c, 'sine',
    [['set', 240 * pitch, now], ['exp', 110 * pitch, now + 0.14]],
    [['set', 0.001, now], ['lin', 0.28 * vol, now + 0.006], ['exp', 0.0008, now + 0.15]],
    now, now + 0.16,
  );
  osc.onended = () => cleanup([osc, env]);
}

function goalScoreCue({ ctx, now, vol, pitch, name, connectOut, cleanup }) {
  const seq = name === 'chapterComplete'
    ? [349.23, 440, 523.25, 659.25, 783.99]
    : [523.25, 659.25, 783.99, 1046.5];
  const nodes = [];
  seq.forEach((hz, i) => {
    const osc = ctx.createOscillator();
    osc.type = i % 2 === 0 ? 'triangle' : 'sine';
    const st = now + i * (name === 'chapterComplete' ? 0.095 : 0.055);
    osc.frequency.setValueAtTime(hz * pitch, st);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0008, st);
    env.gain.linearRampToValueAtTime(0.2 * vol, st + 0.02);
    env.gain.exponentialRampToValueAtTime(0.0006, st + 0.65);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 0.68);
    nodes.push(osc, env);
    if (i === seq.length - 1) osc.onended = () => cleanup(nodes);
  });
}

// Survey milestone fanfare: a low warm anchor, a gently rising arpeggio,
// and a shimmering top octave — a deliberate "reward earned" motif, kept
// distinct from the faster chapter-complete run and the quick goalScore
// arpeggio. The anchor is the last node to stop, so cleanup waits for it.
function milestoneCue(c) {
  const { ctx, now, vol, pitch, connectOut, cleanup } = c;
  const nodes = [];
  const [anchor, anchorEnv] = tone(c, 'sine',
    [['set', 196 * pitch, now]],
    [['set', 0.0008, now], ['lin', 0.13 * vol, now + 0.05], ['exp', 0.0006, now + 1.45]],
    now, now + 1.5,
  );
  nodes.push(anchor, anchorEnv);

  const triad = [[392, 0.05], [523.25, 0.13], [659.25, 0.21]];
  triad.forEach(([hz, delay]) => {
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    const st = now + delay;
    osc.frequency.setValueAtTime(hz * pitch, st);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0006, st);
    env.gain.linearRampToValueAtTime(0.22 * vol, st + 0.025);
    env.gain.exponentialRampToValueAtTime(0.0006, st + 0.55);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 0.58);
    nodes.push(osc, env);
  });

  const shimmer = ctx.createOscillator();
  shimmer.type = 'sine';
  const shimmerAt = now + 0.30;
  shimmer.frequency.setValueAtTime(783.99 * pitch, shimmerAt);
  const shimmerEnv = ctx.createGain();
  shimmerEnv.gain.setValueAtTime(0.0006, shimmerAt);
  shimmerEnv.gain.linearRampToValueAtTime(0.11 * vol, shimmerAt + 0.18);
  shimmerEnv.gain.exponentialRampToValueAtTime(0.0006, shimmerAt + 1.1);
  shimmer.connect(shimmerEnv);
  connectOut(shimmerEnv);
  shimmer.start(shimmerAt);
  shimmer.stop(shimmerAt + 1.15);
  nodes.push(shimmer, shimmerEnv);

  anchor.onended = () => cleanup(nodes);
}

// Personal-best fanfare: a sparkling four-note ascent built on a tight low
// anchor, distinct from the slower milestone fanfare (a lower anchor, a
// gentler arpeggio) and the quick goalScore run (a bright four-note arpeggio
// with no anchor). The anchor is the last node to stop, so cleanup waits for it.
function newRecordCue(c) {
  const { ctx, now, vol, pitch, connectOut, cleanup } = c;
  const nodes = [];
  const [anchor, anchorEnv] = tone(c, 'triangle',
    [['set', 164.81 * pitch, now]],
    [['set', 0.0008, now], ['lin', 0.12 * vol, now + 0.04], ['exp', 0.0006, now + 1.15]],
    now, now + 1.2,
  );
  nodes.push(anchor, anchorEnv);

  const seq = [[392, 0.05], [523.25, 0.16], [659.25, 0.27], [987.77, 0.38]];
  seq.forEach(([hz, delay], i) => {
    const osc = ctx.createOscillator();
    osc.type = i % 2 === 0 ? 'triangle' : 'sine';
    const st = now + delay;
    osc.frequency.setValueAtTime(hz * pitch, st);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0006, st);
    env.gain.linearRampToValueAtTime(0.20 * vol, st + 0.02);
    env.gain.exponentialRampToValueAtTime(0.0006, st + 0.75);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 0.8);
    nodes.push(osc, env);
  });

  const shimmer = ctx.createOscillator();
  shimmer.type = 'sine';
  const shimmerAt = now + 0.42;
  shimmer.frequency.setValueAtTime(1174.66 * pitch, shimmerAt);
  const shimmerEnv = ctx.createGain();
  shimmerEnv.gain.setValueAtTime(0.0006, shimmerAt);
  shimmerEnv.gain.linearRampToValueAtTime(0.08 * vol, shimmerAt + 0.14);
  shimmerEnv.gain.exponentialRampToValueAtTime(0.0006, shimmerAt + 0.95);
  shimmer.connect(shimmerEnv);
  connectOut(shimmerEnv);
  shimmer.start(shimmerAt);
  shimmer.stop(shimmerAt + 1.0);
  nodes.push(shimmer, shimmerEnv);

  anchor.onended = () => cleanup(nodes);
}

// Grav-Orb personal-best fanfare: a quick crystal-chime run over a soft
// sine anchor — the orb's own record moment, distinct from the circuit's
// newRecord (a tighter triangle ascent) and the plain goalScore run.
// The anchor is the last node to stop, so cleanup waits for it.
function orbBestCue(c) {
  const { ctx, now, vol, pitch, connectOut, cleanup } = c;
  const nodes = [];
  const [anchor, anchorEnv] = tone(c, 'sine',
    [['set', 130.81 * pitch, now]],
    [['set', 0.0008, now], ['lin', 0.12 * vol, now + 0.05], ['exp', 0.0006, now + 1.3]],
    now, now + 1.35,
  );
  nodes.push(anchor, anchorEnv);

  // Pentatonic run with a rising shimmer, brighter the further up it climbs.
  const seq = [[523.25, 0.05], [659.25, 0.13], [783.99, 0.21], [1046.5, 0.29], [1318.51, 0.37]];
  seq.forEach(([hz, delay], i) => {
    const osc = ctx.createOscillator();
    osc.type = i % 2 === 0 ? 'sine' : 'triangle';
    const st = now + delay;
    osc.frequency.setValueAtTime(hz * pitch, st);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0006, st);
    env.gain.linearRampToValueAtTime(0.18 * vol, st + 0.02);
    env.gain.exponentialRampToValueAtTime(0.0006, st + 0.95);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 1.0);
    nodes.push(osc, env);
  });

  const shimmer = ctx.createOscillator();
  shimmer.type = 'sine';
  const shimmerAt = now + 0.44;
  shimmer.frequency.setValueAtTime(2093.0 * pitch, shimmerAt);
  shimmer.frequency.exponentialRampToValueAtTime(1567.98 * pitch, shimmerAt + 0.5);
  const shimmerEnv = ctx.createGain();
  shimmerEnv.gain.setValueAtTime(0.0006, shimmerAt);
  shimmerEnv.gain.linearRampToValueAtTime(0.075 * vol, shimmerAt + 0.12);
  shimmerEnv.gain.exponentialRampToValueAtTime(0.0006, shimmerAt + 0.85);
  shimmer.connect(shimmerEnv);
  connectOut(shimmerEnv);
  shimmer.start(shimmerAt);
  shimmer.stop(shimmerAt + 0.9);
  nodes.push(shimmer, shimmerEnv);

  anchor.onended = () => cleanup(nodes);
}

// Circuit medal stamp: a low warm anchor under a triple-ting ascent (three
// quick, bell-like notes instead of a rising arpeggio) with a wide sparkle —
// a ceremony motif distinct from the four-note newRecord ascent (tighter
// anchor, no triple-ting), the five-note solar golden flourish (warm brassy
// anchor, longer decay) and the milestone anchor + gentle arpeggio.
// The anchor is the last node to stop, so cleanup waits for it.
function medalCue(c) {
  const { ctx, now, vol, pitch, connectOut, cleanup } = c;
  const nodes = [];
  const [anchor, anchorEnv] = tone(c, 'sine',
    [['set', 146.83 * pitch, now]],
    [['set', 0.0008, now], ['lin', 0.11 * vol, now + 0.05], ['exp', 0.0006, now + 1.25]],
    now, now + 1.3,
  );
  nodes.push(anchor, anchorEnv);

  const seq = [[1046.5, 0.05], [1318.51, 0.13], [1567.98, 0.21]];
  seq.forEach(([hz, delay], i) => {
    const osc = ctx.createOscillator();
    osc.type = i === 2 ? 'sine' : 'triangle';
    const st = now + delay;
    osc.frequency.setValueAtTime(hz * pitch, st);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0006, st);
    env.gain.linearRampToValueAtTime(0.21 * vol, st + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0006, st + 0.55);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 0.6);
    nodes.push(osc, env);
  });

  const sparkle = ctx.createOscillator();
  sparkle.type = 'sine';
  const sparkleAt = now + 0.32;
  sparkle.frequency.setValueAtTime(2093 * pitch, sparkleAt);
  const sparkleEnv = ctx.createGain();
  sparkleEnv.gain.setValueAtTime(0.0006, sparkleAt);
  sparkleEnv.gain.linearRampToValueAtTime(0.09 * vol, sparkleAt + 0.05);
  sparkleEnv.gain.exponentialRampToValueAtTime(0.0006, sparkleAt + 0.85);
  sparkle.connect(sparkleEnv);
  connectOut(sparkleEnv);
  sparkle.start(sparkleAt);
  sparkle.stop(sparkleAt + 0.9);
  nodes.push(sparkle, sparkleEnv);

  anchor.onended = () => cleanup(nodes);
}

// Grav-Orb streak cascade: a rising pentatonic run that snaps in like a
// chain of goals clicked into place — quick 5-note ascent on a low warm
// anchor, with a sparkling top octave held above it. Pitch escalates with
// the streak length so a long chain lands brighter than a short one.
// Distinct from the bright goalScore run (no anchor, 4 notes), the
// milestone anchor + gentle arpeggio and the newRecord sparkling ascent.
// The anchor is the last node to stop, so cleanup waits for it.
function streakCue(c) {
  const { ctx, now, vol, pitch, connectOut, cleanup } = c;
  const nodes = [];
  const [anchor, anchorEnv] = tone(c, 'sine',
    [['set', 130.81 * pitch, now]],
    [['set', 0.0008, now], ['lin', 0.11 * vol, now + 0.04], ['exp', 0.0006, now + 1.05]],
    now, now + 1.1,
  );
  nodes.push(anchor, anchorEnv);

  const seq = [[523.25, 0.05], [587.33, 0.10], [698.46, 0.15], [783.99, 0.20], [1046.5, 0.25]];
  seq.forEach(([hz, delay], i) => {
    const osc = ctx.createOscillator();
    osc.type = i % 2 === 0 ? 'triangle' : 'sine';
    const st = now + delay;
    osc.frequency.setValueAtTime(hz * pitch, st);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0006, st);
    env.gain.linearRampToValueAtTime(0.19 * vol, st + 0.02);
    env.gain.exponentialRampToValueAtTime(0.0006, st + 0.5);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 0.54);
    nodes.push(osc, env);
  });

  const shimmer = ctx.createOscillator();
  shimmer.type = 'sine';
  const shimmerAt = now + 0.32;
  shimmer.frequency.setValueAtTime(1567.98 * pitch, shimmerAt);
  const shimmerEnv = ctx.createGain();
  shimmerEnv.gain.setValueAtTime(0.0006, shimmerAt);
  shimmerEnv.gain.linearRampToValueAtTime(0.085 * vol, shimmerAt + 0.12);
  shimmerEnv.gain.exponentialRampToValueAtTime(0.0006, shimmerAt + 0.88);
  shimmer.connect(shimmerEnv);
  connectOut(shimmerEnv);
  shimmer.start(shimmerAt);
  shimmer.stop(shimmerAt + 0.92);
  nodes.push(shimmer, shimmerEnv);

  anchor.onended = () => cleanup(nodes);
}

// Grav-Orb dynasty escalation (6+ streak): a grander seven-note cascade than
// the 3-5-streak build — a deeper warm anchor, a wider pentatonic ascent,
// and two shimmers (octave apart) held above it. Pitch escalates with the
// streak length so a longer chain lands brighter. Distinct from the streak
// cascade (5 notes, one shimmer) and the overdrive chord-lock (5 crystal
// frets in scramble order) — this is the capstone flourish for a long chain.
// The anchor is the last node to stop, so cleanup waits for it.
function dynastyCue(c) {
  const { ctx, now, vol, pitch, connectOut, cleanup } = c;
  const nodes = [];
  const [anchor, anchorEnv] = tone(c, 'sine',
    [['set', 110 * pitch, now]],
    [['set', 0.0008, now], ['lin', 0.13 * vol, now + 0.05], ['exp', 0.0006, now + 1.4]],
    now, now + 1.45,
  );
  nodes.push(anchor, anchorEnv);

  const seq = [[523.25, 0.05], [587.33, 0.10], [659.25, 0.15], [783.99, 0.20], [880.0, 0.25], [1046.5, 0.30], [1174.66, 0.35]];
  seq.forEach(([hz, delay], i) => {
    const osc = ctx.createOscillator();
    osc.type = i % 2 === 0 ? 'triangle' : 'sine';
    const st = now + delay;
    osc.frequency.setValueAtTime(hz * pitch, st);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0006, st);
    env.gain.linearRampToValueAtTime(0.20 * vol, st + 0.02);
    env.gain.exponentialRampToValueAtTime(0.0006, st + 0.55);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 0.60);
    nodes.push(osc, env);
  });

  const shimmerLow = ctx.createOscillator();
  shimmerLow.type = 'sine';
  const shimmerLowAt = now + 0.38;
  shimmerLow.frequency.setValueAtTime(1567.98 * pitch, shimmerLowAt);
  const shimmerLowEnv = ctx.createGain();
  shimmerLowEnv.gain.setValueAtTime(0.0006, shimmerLowAt);
  shimmerLowEnv.gain.linearRampToValueAtTime(0.10 * vol, shimmerLowAt + 0.14);
  shimmerLowEnv.gain.exponentialRampToValueAtTime(0.0006, shimmerLowAt + 1.05);
  shimmerLow.connect(shimmerLowEnv);
  connectOut(shimmerLowEnv);
  shimmerLow.start(shimmerLowAt);
  shimmerLow.stop(shimmerLowAt + 1.10);
  nodes.push(shimmerLow, shimmerLowEnv);

  const shimmerHigh = ctx.createOscillator();
  shimmerHigh.type = 'sine';
  const shimmerHighAt = now + 0.44;
  shimmerHigh.frequency.setValueAtTime(3135.96 * pitch, shimmerHighAt); // E7 — a true octave above the first shimmer
  const shimmerHighEnv = ctx.createGain();
  shimmerHighEnv.gain.setValueAtTime(0.0005, shimmerHighAt);
  shimmerHighEnv.gain.linearRampToValueAtTime(0.055 * vol, shimmerHighAt + 0.12);
  shimmerHighEnv.gain.exponentialRampToValueAtTime(0.0006, shimmerHighAt + 0.85);
  shimmerHigh.connect(shimmerHighEnv);
  connectOut(shimmerHighEnv);
  shimmerHigh.start(shimmerHighAt);
  shimmerHigh.stop(shimmerHighAt + 0.90);
  nodes.push(shimmerHigh, shimmerHighEnv);

  anchor.onended = () => cleanup(nodes);
}

// Golden Grav-Orb fanfare: a warm, brassy anchor under a bright five-note
// octave-climbing ascent (C5 E5 G5 C6 E6 — a genuine rise through the
// major heptatonic, not the pentatonic streak cascade) with one wide
// shimmer above and a small sparkle at the top. Distinct from dynasty
// (deeper anchor, 7-note pentatonic) and newRecord (tighter anchor, 4
// notes) — the golden goal is a triumphant triple-point reward, not a
// longer streak. The anchor is the last node to stop, so cleanup waits.
function solarCue(c) {
  const { ctx, now, vol, pitch, connectOut, cleanup } = c;
  const nodes = [];
  const [anchor, anchorEnv] = tone(c, 'triangle',
    [['set', 176 * pitch, now]],
    [['set', 0.0008, now], ['lin', 0.13 * vol, now + 0.05], ['exp', 0.0006, now + 1.3]],
    now, now + 1.35,
  );
  nodes.push(anchor, anchorEnv);

  const seq = [[523.25, 0.05], [659.25, 0.11], [783.99, 0.17], [1046.5, 0.23], [1318.51, 0.30]];
  seq.forEach(([hz, delay], i) => {
    const osc = ctx.createOscillator();
    osc.type = i % 2 === 0 ? 'triangle' : 'sine';
    const st = now + delay;
    osc.frequency.setValueAtTime(hz * pitch, st);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0006, st);
    env.gain.linearRampToValueAtTime(0.21 * vol, st + 0.02);
    env.gain.exponentialRampToValueAtTime(0.0006, st + 0.62);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 0.67);
    nodes.push(osc, env);
  });

  const shimmer = ctx.createOscillator();
  shimmer.type = 'sine';
  const shimmerAt = now + 0.38;
  shimmer.frequency.setValueAtTime(2093.0 * pitch, shimmerAt);
  const shimmerEnv = ctx.createGain();
  shimmerEnv.gain.setValueAtTime(0.0006, shimmerAt);
  shimmerEnv.gain.linearRampToValueAtTime(0.10 * vol, shimmerAt + 0.16);
  shimmerEnv.gain.exponentialRampToValueAtTime(0.0006, shimmerAt + 1.05);
  shimmer.connect(shimmerEnv);
  connectOut(shimmerEnv);
  shimmer.start(shimmerAt);
  shimmer.stop(shimmerAt + 1.10);
  nodes.push(shimmer, shimmerEnv);

  const sparkle = ctx.createOscillator();
  sparkle.type = 'sine';
  const sparkleAt = now + 0.46;
  sparkle.frequency.setValueAtTime(2637.0 * pitch, sparkleAt);
  const sparkleEnv = ctx.createGain();
  sparkleEnv.gain.setValueAtTime(0.0005, sparkleAt);
  sparkleEnv.gain.linearRampToValueAtTime(0.06 * vol, sparkleAt + 0.10);
  sparkleEnv.gain.exponentialRampToValueAtTime(0.0006, sparkleAt + 0.72);
  sparkle.connect(sparkleEnv);
  connectOut(sparkleEnv);
  sparkle.start(sparkleAt);
  sparkle.stop(sparkleAt + 0.77);
  nodes.push(sparkle, sparkleEnv);

  anchor.onended = () => cleanup(nodes);
}

// Overdrive chord-lock fanfare: a low power anchor, a five-note ascent
// (the 5 crystal channels in the Overdrive scramble order) and a
// shimmering top octave. Distinct from milestone (slower anchor + gentle
// arpeggio) and newRecord (sparkling ascent, tighter anchor) — this one
// lands harder and longer, like the synth's final Overdrive round
// seizing the array. The anchor is the last node to stop, so cleanup
// waits for it.
function overdriveCue(c) {
  const { ctx, now, vol, pitch, connectOut, cleanup } = c;
  const nodes = [];
  const [anchor, anchorEnv] = tone(c, 'triangle',
    [['set', 98 * pitch, now]],
    [['set', 0.0008, now], ['lin', 0.16 * vol, now + 0.05], ['exp', 0.0006, now + 1.6]],
    now, now + 1.65,
  );
  nodes.push(anchor, anchorEnv);

  // The Overdrive scramble order (3, 1, 4, 2, 0) — the same order the final
  // calibration round demands — mapped onto the 5 crystal frequencies.
  const scramble = [3, 1, 4, 2, 0];
  scramble.forEach((chIdx, i) => {
    const osc = ctx.createOscillator();
    osc.type = i % 2 === 0 ? 'triangle' : 'sine';
    const st = now + 0.04 + i * 0.085;
    osc.frequency.setValueAtTime(SYNTH_OVERDRIVE_HZ[chIdx] * pitch, st);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0006, st);
    env.gain.linearRampToValueAtTime(0.2 * vol, st + 0.025);
    env.gain.exponentialRampToValueAtTime(0.0006, st + 0.46);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 0.5);
    nodes.push(osc, env);
  });

  const shimmer = ctx.createOscillator();
  shimmer.type = 'sine';
  const shimmerAt = now + 0.46;
  shimmer.frequency.setValueAtTime(1567.98 * pitch, shimmerAt);
  const shimmerEnv = ctx.createGain();
  shimmerEnv.gain.setValueAtTime(0.0006, shimmerAt);
  shimmerEnv.gain.linearRampToValueAtTime(0.09 * vol, shimmerAt + 0.12);
  shimmerEnv.gain.exponentialRampToValueAtTime(0.0006, shimmerAt + 1.1);
  shimmer.connect(shimmerEnv);
  connectOut(shimmerEnv);
  shimmer.start(shimmerAt);
  shimmer.stop(shimmerAt + 1.15);
  nodes.push(shimmer, shimmerEnv);

  anchor.onended = () => cleanup(nodes);
}

// Crystal lattice answer to the radar pulse: the marked cluster's species
// frequency as a struck-lattice shimmer — fundamental, a high harmonic, and
// a slightly detuned overtone, with a gentle wobble on the fundamental so
// it reads as a living vibrator rather than a pure tone. Panned to the
// cluster, never to a centre speaker, so the pulse genuinely locates it.
function crystalPingCue({ ctx, now, vol, pitch, freq, delay, connectOut, cleanup }) {
  const t0 = now + (Number.isFinite(delay) ? Math.max(0, delay) : 0);
  const species = clamp(Number.isFinite(freq) && freq > 0 ? freq : 412, 40, 2000) * pitch;
  const nodes = [];
  const voices = [
    { mult: 1.0, type: 'sine', gain: 0.20, decay: 0.9 },
    { mult: 2.76, type: 'sine', gain: 0.05, decay: 0.42 },
    { mult: 1.006, type: 'triangle', gain: 0.05, decay: 1.15 },
  ];
  let foundOsc = null;
  let lastOsc = null;
  for (const v of voices) {
    const osc = ctx.createOscillator();
    osc.type = v.type;
    osc.frequency.setValueAtTime(species * v.mult, t0);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0005, t0);
    env.gain.linearRampToValueAtTime(v.gain * vol, t0 + 0.03);
    env.gain.exponentialRampToValueAtTime(0.0006, t0 + v.decay);
    osc.connect(env);
    connectOut(env);
    osc.start(t0);
    osc.stop(t0 + v.decay + 0.05);
    nodes.push(osc, env);
    if (!foundOsc) foundOsc = osc;
    lastOsc = osc;
  }
  // Gentle wobble on the fundamental so the ping never sounds like a tone.
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 4.6;
  const lfoGain = ctx.createGain();
  lfoGain.gain.value = species * 0.006;
  lfo.connect(lfoGain);
  lfoGain.connect(foundOsc.frequency);
  lfo.start(t0);
  lfo.stop(t0 + 1.2);
  nodes.push(lfo, lfoGain);

  // The detuned triangle is the longest voice, so it anchors cleanup.
  lastOsc.onended = () => cleanup(nodes);
}

// Echo Shard recovery: a single bright glass-bell strike on the shard's own
// species frequency — a struck octave over the fundamental and a short
// upward shimmer — so a stack of shards reads as a cascade of distinct
// pitches rather than one arpeggio. Distinct from crystalPing (a low hum
// with wobble), crystal-chime record cues and the chime/alert pair.
function shardCue(c) {
  const { ctx, now, vol, pitch, freq, connectOut, cleanup } = c;
  const species = clamp(Number.isFinite(freq) && freq > 0 ? freq : 659.25, 40, 2000) * pitch;
  const nodes = [];
  const [anchor, anchorEnv] = tone(c, 'sine',
    [['set', species, now]],
    [['set', 0.0006, now], ['lin', 0.24 * vol, now + 0.025], ['exp', 0.0006, now + 1.15]],
    now, now + 1.2,
  );
  nodes.push(anchor, anchorEnv);

  const bell = ctx.createOscillator();
  bell.type = 'sine';
  const bellAt = now + 0.02;
  bell.frequency.setValueAtTime(species * 2.0, bellAt);
  const bellEnv = ctx.createGain();
  bellEnv.gain.setValueAtTime(0.0006, bellAt);
  bellEnv.gain.linearRampToValueAtTime(0.15 * vol, bellAt + 0.012);
  bellEnv.gain.exponentialRampToValueAtTime(0.0006, bellAt + 0.72);
  bell.connect(bellEnv);
  connectOut(bellEnv);
  bell.start(bellAt);
  bell.stop(bellAt + 0.76);
  nodes.push(bell, bellEnv);

  const shimmer = ctx.createOscillator();
  shimmer.type = 'sine';
  const shimmerAt = now + 0.12;
  shimmer.frequency.setValueAtTime(species * 3.01, shimmerAt);
  const shimmerEnv = ctx.createGain();
  shimmerEnv.gain.setValueAtTime(0.0005, shimmerAt);
  shimmerEnv.gain.linearRampToValueAtTime(0.075 * vol, shimmerAt + 0.1);
  shimmerEnv.gain.exponentialRampToValueAtTime(0.0006, shimmerAt + 0.85);
  shimmer.connect(shimmerEnv);
  connectOut(shimmerEnv);
  shimmer.start(shimmerAt);
  shimmer.stop(shimmerAt + 0.9);
  nodes.push(shimmer, shimmerEnv);

  anchor.onended = () => cleanup(nodes);
}

// Signal Bell strike: a deep glass gong, not a bright ping — a slowly
// attacking fundamental with a long decay, a low 2.76x "gong" partial and
// a soft struck-rim noise transient, so the bell reads as a real bell and
// stays distinct from the echo shard's bright octave glass-bell and from
// the short chime/alert pair.
function bellCue(c) {
  const { ctx, now, vol, pitch, freq, noise, connectOut, cleanup } = c;
  const species = clamp(Number.isFinite(freq) && freq > 0 ? freq : 528.0, 40, 2000) * pitch;
  const nodes = [];
  const [anchor, anchorEnv] = tone(c, 'sine',
    [['set', species, now]],
    [['set', 0.0005, now], ['lin', 0.20 * vol, now + 0.03], ['exp', 0.0005, now + 1.9]],
    now, now + 1.95,
  );
  const partial = ctx.createOscillator();
  partial.type = 'sine';
  const partialAt = now + 0.02;
  partial.frequency.setValueAtTime(species * 2.76, partialAt);
  const partialEnv = ctx.createGain();
  partialEnv.gain.setValueAtTime(0.0005, partialAt);
  partialEnv.gain.linearRampToValueAtTime(0.085 * vol, partialAt + 0.014);
  partialEnv.gain.exponentialRampToValueAtTime(0.0005, partialAt + 0.62);
  partial.connect(partialEnv);
  connectOut(partialEnv);
  partial.start(partialAt);
  partial.stop(partialAt + 0.68);

  const rim = ctx.createOscillator();
  rim.type = 'triangle';
  const rimAt = now + 0.01;
  rim.frequency.setValueAtTime(species * 4.05, rimAt);
  const rimEnv = ctx.createGain();
  rimEnv.gain.setValueAtTime(0.0006, rimAt);
  rimEnv.gain.linearRampToValueAtTime(0.06 * vol, rimAt + 0.008);
  rimEnv.gain.exponentialRampToValueAtTime(0.0006, rimAt + 0.34);
  rim.connect(rimEnv);
  connectOut(rimEnv);
  rim.start(rimAt);
  rim.stop(rimAt + 0.36);

  const transientSrc = ctx.createBufferSource();
  transientSrc.buffer = noise.pink;
  const transientFilt = ctx.createBiquadFilter();
  transientFilt.type = 'bandpass';
  transientFilt.Q.value = 4.0;
  transientFilt.frequency.setValueAtTime(species * 3.2, now);
  const transientEnv = ctx.createGain();
  transientEnv.gain.setValueAtTime(0.0006, now);
  transientEnv.gain.linearRampToValueAtTime(0.11 * vol, now + 0.006);
  transientEnv.gain.exponentialRampToValueAtTime(0.0006, now + 0.12);
  transientSrc.connect(transientFilt).connect(transientEnv);
  connectOut(transientEnv);
  transientSrc.onended = () => cleanup([transientSrc, transientFilt, transientEnv]);
  transientSrc.start(now, Math.random() * 2, 0.14);
  nodes.push(anchor, anchorEnv, partial, partialEnv, rim, rimEnv);

  anchor.onended = () => cleanup(nodes);
}

// Orbital relay ping: a low, distant survey-station chirp — one soft
// glass bell with a gentle downward drift and a faint high partial, so
// it reads as a far station answering in the dark, never a local bell.
// Distinct from the bell (a deep gong, no drift), the shard (a bright
// octave strike) and the comet (a falling shimmer).
function orbitPingCue(c) {
  const { ctx, now, vol, pitch, freq, connectOut, cleanup } = c;
  // Warm, deeply low-passed distant deep-space telemetry resonance (subtle, never a loud bleep)
  const base = clamp(Number.isFinite(freq) && freq > 0 ? freq * 0.5 : 330, 80, 720) * pitch;
  const t0 = now;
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
  osc.stop(t0 + 1.85);
  osc.onended = () => cleanup([osc, env, filt]);
}

// Shooting star: a soft, high-altitude atmospheric whisper-rush with a very gentle
// warm harmonic sheen (eliminates piercing high-pitched falling whistles in flight).
function cometCue(c) {
  const { ctx, now, vol, pitch, noise, connectOut, cleanup } = c;
  const nodes = [];
  const src = ctx.createBufferSource();
  src.buffer = noise.pink;
  const filt = ctx.createBiquadFilter();
  filt.type = 'bandpass';
  filt.Q.value = 2.4;
  filt.frequency.setValueAtTime(1450 * pitch, now);
  filt.frequency.exponentialRampToValueAtTime(420 * pitch, now + 0.85);
  const nEnv = ctx.createGain();
  nEnv.gain.setValueAtTime(0.0005, now);
  nEnv.gain.linearRampToValueAtTime(0.14 * vol, now + 0.14);
  nEnv.gain.exponentialRampToValueAtTime(0.0005, now + 0.95);
  src.connect(filt).connect(nEnv);
  connectOut(nEnv);
  src.start(now, Math.random() * 2, 1.0);
  nodes.push(src, filt, nEnv);

  const [osc, oEnv] = tone(c, 'sine',
    [['set', 784 * pitch, now], ['exp', 587.33 * pitch, now + 0.72]],
    [['set', 0.0004, now], ['lin', 0.032 * vol, now + 0.12], ['exp', 0.0004, now + 0.85]],
    now, now + 0.88,
  );
  nodes.push(osc, oEnv);
  src.onended = () => cleanup(nodes);
}

// Starcatch: a falling star caught at the reticle — a bright glass arpeggio
// climbing from C6, then a glassy downward glide that dwindles like the
// comet settling into its etched constellation. Distinct from the quick
// goalScore run (a bare 4-note arpeggio) and from the comet wake (a falling
// glass shimmer) — this one rises, then breathes out.
function starCatchCue({ ctx, now, vol, pitch, connectOut, cleanup }) {
  const nodes = [];
  const ascent = [1046.5, 1318.5, 1567.98, 2093.0]; // C6 E6 G6 C7
  ascent.forEach((hz, i) => {
    const osc = ctx.createOscillator();
    osc.type = i % 2 === 0 ? 'sine' : 'triangle';
    const st = now + i * 0.07;
    osc.frequency.setValueAtTime(hz * pitch, st);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0006, st);
    env.gain.linearRampToValueAtTime(0.19 * vol, st + 0.02);
    env.gain.exponentialRampToValueAtTime(0.0006, st + 0.7);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 0.72);
    nodes.push(osc, env);
  });
  const tail = ctx.createOscillator();
  tail.type = 'sine';
  const tailAt = now + 0.26;
  tail.frequency.setValueAtTime(2637.0 * pitch, tailAt);
  tail.frequency.exponentialRampToValueAtTime(1046.5 * pitch, tailAt + 0.9);
  const tailEnv = ctx.createGain();
  tailEnv.gain.setValueAtTime(0.0005, tailAt);
  tailEnv.gain.linearRampToValueAtTime(0.09 * vol, tailAt + 0.12);
  tailEnv.gain.exponentialRampToValueAtTime(0.0006, tailAt + 1.0);
  tail.connect(tailEnv);
  connectOut(tailEnv);
  tail.start(tailAt);
  tail.stop(tailAt + 1.05);
  nodes.push(tail, tailEnv);

  tail.onended = () => cleanup(nodes);
}

// Shimmering 5-crystal Serath harmonic chord swell
function finaleFanfareCue({ ctx, now, vol, connectOut, cleanup }) {
  const chord = [174.61, 261.63, 349.23, 412, 528, 659.25, 784];
  const nodes = [];
  chord.forEach((hz, i) => {
    const osc = ctx.createOscillator();
    osc.type = i < 2 ? 'triangle' : 'sine';
    const st = now + i * 0.12;
    osc.frequency.setValueAtTime(hz, st);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0005, st);
    env.gain.linearRampToValueAtTime(0.14 * vol, st + 0.35);
    env.gain.exponentialRampToValueAtTime(0.0006, st + 3.2);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 3.3);
    nodes.push(osc, env);
    if (i === chord.length - 1) osc.onended = () => cleanup(nodes);
  });
}

// The valley sings back: the five crystals come in one by one as the aurora
// climbs, each a slow swell of two voices just out of tune, over a low F.
function dawnChorusCue(c) {
  const { now, vol, delay, cleanup } = c;
  const from = now + delay, end = from + 12.5, nodes = [];
  [174.61, 349.23, 412, 528, 659.25, 784].forEach((hz, i) => {
    const t = from + i * 0.8;
    for (const [k, gain] of [[0.9985, 0.04], [1.0015, 0.04], [2, 0.01]]) {
      nodes.push(...tone(c, 'sine', [['set', hz * k, t]],
        [['set', 0.0005, t], ['lin', gain * vol, t + 1.8], ['lin', gain * vol * 0.8, end - 5], ['exp', 0.0006, end]],
        t, end + 0.05));
    }
  });
  nodes[0].onended = () => cleanup(nodes);
}

// Transit pad jump: a short rising airy whoosh with a two-note warm
// chime — a soft "beam" cue distinct from the door swoosh, liftoff and
// the docking chime. Quiet enough to sit under the world fade it accompanies.
function transitCue({ ctx, now, vol, pitch, noise, connectOut, cleanup }) {
  const src = ctx.createBufferSource();
  src.buffer = noise.pink;
  const filt = ctx.createBiquadFilter();
  filt.type = 'bandpass';
  filt.Q.value = 1.7;
  filt.frequency.setValueAtTime(340, now);
  filt.frequency.exponentialRampToValueAtTime(1900, now + 0.3);
  filt.frequency.exponentialRampToValueAtTime(520, now + 0.6);
  const nEnv = ctx.createGain();
  nEnv.gain.setValueAtTime(0.0008, now);
  nEnv.gain.linearRampToValueAtTime(0.24 * vol, now + 0.09);
  nEnv.gain.exponentialRampToValueAtTime(0.0006, now + 0.64);
  src.connect(filt).connect(nEnv);
  connectOut(nEnv);
  src.start(now, Math.random() * 2, 0.66);

  const nodes = [src, filt, nEnv];
  [[523.25, 0.07], [783.99, 0.19]].forEach(([hz, d]) => {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const st = now + d;
    osc.frequency.setValueAtTime(hz * pitch, st);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0005, st);
    env.gain.linearRampToValueAtTime(0.12 * vol, st + 0.02);
    env.gain.exponentialRampToValueAtTime(0.0006, st + 0.4);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 0.42);
    nodes.push(osc, env);
  });
  src.onended = () => cleanup(nodes);
}

// Fast travel: a short falling "cut" — the same airy pink-noise family as
// the transit whoosh but sweeping DOWN into the far side (a portal
// pass-through), over a low warm anchor and one faint high shimmer. Distinct
// from the rising transit cue and quiet enough to sit under the fade it
// accompanies.
function fastTravelCue({ ctx, now, vol, pitch, noise, connectOut, cleanup }) {
  const src = ctx.createBufferSource();
  src.buffer = noise.pink;
  const filt = ctx.createBiquadFilter();
  filt.type = 'bandpass';
  filt.Q.value = 1.9;
  filt.frequency.setValueAtTime(1650, now);
  filt.frequency.exponentialRampToValueAtTime(380, now + 0.38);
  const nEnv = ctx.createGain();
  nEnv.gain.setValueAtTime(0.0008, now);
  nEnv.gain.linearRampToValueAtTime(0.17 * vol, now + 0.05);
  nEnv.gain.exponentialRampToValueAtTime(0.0006, now + 0.44);
  src.connect(filt).connect(nEnv);
  connectOut(nEnv);
  src.start(now, Math.random() * 2, 0.46);

  const nodes = [src, filt, nEnv];
  const anchor = ctx.createOscillator();
  anchor.type = 'sine';
  anchor.frequency.setValueAtTime(293.66 * pitch, now); // D4
  const anchorEnv = ctx.createGain();
  anchorEnv.gain.setValueAtTime(0.0006, now);
  anchorEnv.gain.linearRampToValueAtTime(0.11 * vol, now + 0.02);
  anchorEnv.gain.exponentialRampToValueAtTime(0.0006, now + 0.32);
  anchor.connect(anchorEnv);
  connectOut(anchorEnv);
  anchor.start(now);
  anchor.stop(now + 0.34);
  nodes.push(anchor, anchorEnv);

  const shimmer = ctx.createOscillator();
  shimmer.type = 'sine';
  const shimmerAt = now + 0.14;
  shimmer.frequency.setValueAtTime(587.33 * pitch, shimmerAt); // D5
  const shimmerEnv = ctx.createGain();
  shimmerEnv.gain.setValueAtTime(0.0006, shimmerAt);
  shimmerEnv.gain.linearRampToValueAtTime(0.06 * vol, shimmerAt + 0.03);
  shimmerEnv.gain.exponentialRampToValueAtTime(0.0006, shimmerAt + 0.32);
  shimmer.connect(shimmerEnv);
  connectOut(shimmerEnv);
  shimmer.start(shimmerAt);
  shimmer.stop(shimmerAt + 0.34);
  nodes.push(shimmer, shimmerEnv);

  src.onended = () => cleanup(nodes);
}

// Botanical mist sprayers: a soft, low, airy hiss that swells slowly —
// a hazy humidity cue, distinct from the crisp transit whoosh and the
// coffee pour. Two faint droplet plinks ride above it.
function mistCue({ ctx, now, vol, pitch, noise, connectOut, cleanup }) {
  const src = ctx.createBufferSource();
  src.buffer = noise.pink;
  const filt = ctx.createBiquadFilter();
  filt.type = 'lowpass';
  filt.Q.value = 0.9;
  filt.frequency.setValueAtTime(420, now);
  filt.frequency.exponentialRampToValueAtTime(1500, now + 0.32);
  const nEnv = ctx.createGain();
  nEnv.gain.setValueAtTime(0.0008, now);
  nEnv.gain.linearRampToValueAtTime(0.16 * vol, now + 0.14);
  nEnv.gain.exponentialRampToValueAtTime(0.0006, now + 0.72);
  src.connect(filt).connect(nEnv);
  connectOut(nEnv);
  src.start(now, Math.random() * 2, 0.74);

  const nodes = [src, filt, nEnv];
  [[1318.52, 0.10, 0.05], [1567.98, 0.30, 0.04]].forEach(([hz, d, g]) => {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const st = now + d;
    osc.frequency.setValueAtTime(hz * pitch, st);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0004, st);
    env.gain.linearRampToValueAtTime(g * vol, st + 0.02);
    env.gain.exponentialRampToValueAtTime(0.0005, st + 0.28);
    osc.connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 0.30);
    nodes.push(osc, env);
  });
  src.onended = () => cleanup(nodes);
}

// Ration/meal printer: a short servo tick, a paper feed nudge, then a
// soft completion beep — the mechanical rhythm of a unit warming up,
// distinct from the coffee pour and the generic chime.
function printCue({ ctx, now, vol, pitch, connectOut, cleanup }) {
  const nodes = [];
  let lastOsc = null;
  const ticks = [
    { f: 440, at: 0.0, gain: 0.10 },
    { f: 660, at: 0.13, gain: 0.12 },
    { f: 554, at: 0.27, gain: 0.09 },
  ];
  for (const tk of ticks) {
    const osc = ctx.createOscillator();
    osc.type = 'square';
    const st = now + tk.at;
    osc.frequency.setValueAtTime(tk.f * pitch, st);
    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.value = 2400 * pitch;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0004, st);
    env.gain.linearRampToValueAtTime(tk.gain * vol, st + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0005, st + 0.10);
    osc.connect(filt).connect(env);
    connectOut(env);
    osc.start(st);
    osc.stop(st + 0.12);
    nodes.push(osc, filt, env);
    lastOsc = osc;
  }
  lastOsc.onended = () => cleanup(nodes);
}

// Holographic projector retune: a crisp rising zap over a soft shimmer
// with a slow wobble — a "light refraction" feel, distinct from the
// chime and the crystal ping.
function holoCue(c) {
  const { ctx, now, vol, pitch, connectOut, cleanup } = c;
  const nodes = [];
  const [zap, zapEnv] = tone(c, 'triangle',
    [['set', 320 * pitch, now], ['exp', 880 * pitch, now + 0.16]],
    [['set', 0.0006, now], ['lin', 0.14 * vol, now + 0.03], ['exp', 0.0006, now + 0.26]],
    now, now + 0.28,
  );
  nodes.push(zap, zapEnv);

  const shimmer = ctx.createOscillator();
  shimmer.type = 'sine';
  const shimmerAt = now + 0.08;
  shimmer.frequency.setValueAtTime(1760 * pitch, shimmerAt);
  const shimmerEnv = ctx.createGain();
  shimmerEnv.gain.setValueAtTime(0.0004, shimmerAt);
  shimmerEnv.gain.linearRampToValueAtTime(0.07 * vol, shimmerAt + 0.06);
  shimmerEnv.gain.exponentialRampToValueAtTime(0.0005, shimmerAt + 0.55);
  shimmer.connect(shimmerEnv);
  connectOut(shimmerEnv);
  shimmer.start(shimmerAt);
  shimmer.stop(shimmerAt + 0.58);
  nodes.push(shimmer, shimmerEnv);

  const wobble = ctx.createOscillator();
  wobble.frequency.value = 7.5;
  const wobbleGain = ctx.createGain();
  wobbleGain.gain.value = 28 * pitch;
  wobble.connect(wobbleGain);
  wobbleGain.connect(shimmer.frequency);
  wobble.start(now);
  wobble.stop(now + 0.6);
  nodes.push(wobble, wobbleGain);

  shimmer.onended = () => cleanup(nodes);
}

// One handler per cue name.
// Several gliding voices under one release: the scaffold of every animal call.
// Each voice is { type, path: [[seconds, hz], ...], peak, at, dur }.
function glideVoices(c, voices) {
  const nodes = [];
  let last = null, end = 0;
  for (const v of voices) {
    const t0 = c.now + (v.at ?? 0), t1 = t0 + v.dur;
    const freqs = v.path.map(([s, hz], i) => [i ? 'exp' : 'set', hz * c.pitch, t0 + s]);
    const [osc, env] = tone(c, v.type ?? 'sine', freqs, [
      ['set', 0.0005, t0], ['lin', v.peak * c.vol, t0 + v.dur * (v.swell ?? 0.3)], ['exp', 0.0005, t1],
    ], t0, t1 + 0.03);
    nodes.push(osc, env);
    if (t1 > end) { end = t1; last = osc; }
  }
  last.onended = () => c.cleanup(nodes);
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
  const { ctx, now, vol, pitch, noise, connectOut, cleanup } = c;
  const [osc, env] = tone(c, 'sine',
    [['set', 74 * pitch, now], ['exp', 28 * pitch, now + 0.3]],
    [['set', 0.001, now], ['lin', 0.75 * vol, now + 0.012], ['exp', 0.0008, now + 0.5]], now, now + 0.52);
  const src = ctx.createBufferSource();
  src.buffer = noise.pink;
  const filt = ctx.createBiquadFilter();
  filt.type = 'lowpass';
  filt.frequency.value = 420;
  const nEnv = ctx.createGain();
  automate(nEnv.gain, [['set', 0.001, now], ['lin', 0.3 * vol, now + 0.02], ['exp', 0.0008, now + 0.36]]);
  src.connect(filt).connect(nEnv);
  connectOut(nEnv);
  src.start(now, Math.random(), 0.4);
  osc.onended = () => cleanup([osc, env, src, filt, nEnv]);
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
  const { ctx, now, vol, pitch, noise, connectOut, cleanup } = c;
  const nodes = [];
  let last = null, end = 0;
  const track = (src, at, len) => { if (at + len >= end) { end = at + len; last = src; } };
  for (const [at, len, gain, f0, f1, type = 'sine'] of tones) {
    const t = now + at;
    const [osc, env] = tone(c, type,
      [['set', f0 * pitch, t], ['exp', f1 * pitch, t + len]],
      [['set', 0.0008, t], ['lin', gain * vol, t + Math.min(0.012, len * 0.2)], ['exp', 0.0006, t + len]],
      t, t + len + 0.02);
    nodes.push(osc, env);
    track(osc, at, len);
  }
  for (const [at, len, gain, f0, f1, type = 'bandpass', q = 1.2] of hiss) {
    const t = now + at, src = ctx.createBufferSource(), filt = ctx.createBiquadFilter(), env = ctx.createGain();
    src.buffer = noise.pink;
    filt.type = type;
    filt.Q.value = q;
    automate(filt.frequency, [['set', f0 * pitch, t], ['exp', f1 * pitch, t + len]]);
    automate(env.gain, [['set', 0.0008, t], ['lin', gain * vol, t + Math.min(0.01, len * 0.2)], ['exp', 0.0006, t + len]]);
    src.connect(filt).connect(env);
    connectOut(env);
    src.start(t, Math.random() * 1.5, len + 0.02);
    nodes.push(src, filt, env);
    track(src, at, len);
  }
  last.onended = () => cleanup(nodes);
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

function addSubKick(c, nodes, { at = 0, len = 0.24, gain = 0.42, f0 = 120, f1 = 34, type = 'sine', drive = 0 }) {
  const { ctx, now, vol, pitch, connectOut } = c;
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
  osc.stop(t + len + 0.02);
  nodes.push(osc, lp, env);
  return { src: osc, end: at + len + 0.02 };
}

function addFmPlasma(c, nodes, {
  at = 0, len = 0.18, gain = 0.3,
  carF0 = 480, carF1 = 92, carType = 'sawtooth',
  modF0 = 210, modF1 = 55, modDepth = 260,
  filtType = 'lowpass', filtF0 = 2400, filtF1 = 280, filtQ = 2.0,
  drive = 5,
}) {
  const { ctx, now, vol, pitch, connectOut } = c;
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
  car.stop(t + len + 0.02);
  mod.stop(t + len + 0.02);
  nodes.push(car, mod, modGain, filt, env);
  return { src: car, end: at + len + 0.02 };
}

function addNoiseSnap(c, nodes, {
  at = 0, len = 0.16, gain = 0.35, color = 'pink',
  f0 = 2200, f1 = 420, type = 'bandpass', q = 1.4, drive = 0, attack = 0.006,
}) {
  const { ctx, now, vol, pitch, noise, connectOut } = c;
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
  src.start(t, Math.random() * 1.8, len + 0.025);
  nodes.push(src, filt, env);
  return { src, end: at + len + 0.025 };
}

function finishCue(nodes, trackers, cleanup) {
  let last = trackers[0];
  for (const tr of trackers) if (tr.end >= last.end) last = tr;
  last.src.onended = () => cleanup(nodes);
}

// Route a local emitter through the same effects bus as the main impulse.
// Older devices without a stereo panner keep the full mono voice.
function panEmitter(c, nodes, side) {
  const pan = c.ctx.createStereoPanner?.();
  if (!pan) return c;
  pan.pan.value = side;
  c.connectOut(pan);
  nodes.push(pan);
  return { ...c, connectOut: (node) => node.connect(pan) };
}

// Both emitters fire in one volley. The chassis takes one low impulse while
// the two pitch sweeps and their exhaust spread out across the wings.
function shuttleCannonCue(c) {
  const { now, vol, pitch } = c;
  const nodes = [];
  const tr = [
    addSubKick(c, nodes, { len: 0.28, gain: 0.35, f0: 107, f1: 25, drive: 3 }),
    addFmPlasma(c, nodes, { len: 0.32, gain: 0.16, carF0: 335, carF1: 50, modF0: 191, modF1: 60, modDepth: 425, filtF0: 2490, filtF1: 140, filtQ: 1, drive: 4 }),
  ];
  const side = Math.random() < 0.5 ? -1 : 1;
  const stagger = 0.008 + Math.random() * 0.008;
  for (const [offset, direction, rate] of [[0, side, 1], [stagger, -side, 0.7]]) {
    const emitter = panEmitter(c, nodes, direction * 0.62);
    const t = now + offset, p = pitch * rate;
    nodes.push(...tone(emitter, 'triangle',
      [['set', 3340 * p, t], ['exp', 810 * p, t + 0.029], ['exp', 171 * p, t + 0.142], ['exp', 84 * p, t + 0.25]],
      [['set', 0, t], ['lin', 0.2 * vol, t + 0.006], ['lin', 0.121 * vol, t + 0.058], ['exp', 0.0001, t + 0.25]],
      t, t + 0.26,
    ));
    tr.push(addNoiseSnap(emitter, nodes, { at: offset, len: 0.17, gain: 0.42, color: 'white', f0: 3800, f1: 330, q: 0.85, attack: 0.002 }));
    tr.push(addNoiseSnap(emitter, nodes, { at: offset + 0.005, len: 0.58, gain: 1.32, f0: 2520, f1: 130, q: 0.68, attack: 0.019 }));
  }
  finishCue(nodes, tr, c.cleanup);
}

// Hostile Sentinel Interceptor fire: sharper, menacing alien plasma whip (distinct from player)
function raiderFireCue(c) {
  const nodes = [];
  const tr = [
    addFmPlasma(c, nodes, { len: 0.14, gain: 0.26, carF0: 660, carF1: 125, carType: 'sawtooth', modF0: 420, modF1: 88, modDepth: 460, filtType: 'bandpass', filtF0: 2500, filtF1: 420, filtQ: 3.1, drive: 7 }),
    addNoiseSnap(c, nodes, { len: 0.065, gain: 0.28, color: 'white', f0: 3900, f1: 1100, type: 'bandpass', q: 2.0, attack: 0.003 }),
    addSubKick(c, nodes, { len: 0.09, gain: 0.22, f0: 160, f1: 52 }),
  ];
  finishCue(nodes, tr, c.cleanup);
}

// Multi-stage starfighter / hull detonation (shockwave crack -> sub boom -> fireball -> debris pops)
function raiderDownCue(c) {
  const nodes = [];
  const tr = [
    addNoiseSnap(c, nodes, { len: 0.075, gain: 0.56, color: 'white', f0: 4200, f1: 560, type: 'bandpass', q: 0.9, drive: 5, attack: 0.002 }),
    addSubKick(c, nodes, { at: 0.01, len: 0.65, gain: 0.62, f0: 112, f1: 22, drive: 4 }),
    addNoiseSnap(c, nodes, { at: 0.02, len: 0.86, gain: 0.64, color: 'pink', f0: 1750, f1: 105, type: 'lowpass', q: 0.85, drive: 4, attack: 0.012 }),
    addFmPlasma(c, nodes, { at: 0.015, len: 0.42, gain: 0.22, carF0: 220, carF1: 36, modF0: 140, modF1: 28, modDepth: 190, filtF0: 950, filtF1: 120, filtQ: 1.4, drive: 7 }),
    addNoiseSnap(c, nodes, { at: 0.14, len: 0.18, gain: 0.34, color: 'white', f0: 1900, f1: 340, type: 'bandpass', q: 1.8, drive: 4 }),
    addNoiseSnap(c, nodes, { at: 0.28, len: 0.24, gain: 0.26, color: 'pink', f0: 1100, f1: 190, type: 'lowpass', q: 1.0 }),
  ];
  finishCue(nodes, tr, c.cleanup);
}

// Afterburner / Pulse Ignition: deep turbine boom + broadband jet rush (ZERO rising pitch whistle)
function shuttleBoostCue(c) {
  const nodes = [];
  const tr = [
    addSubKick(c, nodes, { len: 0.42, gain: 0.52, f0: 84, f1: 32, drive: 3 }),
    addNoiseSnap(c, nodes, { len: 0.54, gain: 0.52, color: 'pink', f0: 280, f1: 1350, type: 'bandpass', q: 0.95, drive: 2.5, attack: 0.025 }),
    addNoiseSnap(c, nodes, { at: 0.06, len: 0.46, gain: 0.28, color: 'white', f0: 1900, f1: 680, type: 'bandpass', q: 1.3, attack: 0.03 }),
    addFmPlasma(c, nodes, { len: 0.44, gain: 0.16, carF0: 76, carF1: 132, carType: 'sawtooth', modF0: 38, modF1: 66, modDepth: 48, filtF0: 380, filtF1: 520, filtQ: 1.0, drive: 3 }),
  ];
  finishCue(nodes, tr, c.cleanup);
}

// Evasive Barrel Roll: crisp pneumatic RCS thruster whoosh + airframe pressure thump
function shuttleRollCue(c) {
  const nodes = [];
  const tr = [
    addSubKick(c, nodes, { len: 0.16, gain: 0.28, f0: 96, f1: 44 }),
    addNoiseSnap(c, nodes, { len: 0.24, gain: 0.44, color: 'white', f0: 2100, f1: 520, type: 'bandpass', q: 1.4, attack: 0.015 }),
    addNoiseSnap(c, nodes, { at: 0.14, len: 0.28, gain: 0.38, color: 'pink', f0: 480, f1: 1850, type: 'bandpass', q: 1.2, attack: 0.025 }),
  ];
  finishCue(nodes, tr, c.cleanup);
}

// Kinetic rock / hull strike (crunchy, zero cartoon rising bleep)
function asteroidHitCue(c) {
  const nodes = [];
  const tr = [
    addSubKick(c, nodes, { len: 0.13, gain: 0.36, f0: 148, f1: 48 }),
    addNoiseSnap(c, nodes, { len: 0.15, gain: 0.42, color: 'pink', f0: 1350, f1: 310, type: 'bandpass', q: 1.1, drive: 2.5, attack: 0.004 }),
    addNoiseSnap(c, nodes, { len: 0.055, gain: 0.28, color: 'white', f0: 3100, f1: 1200, type: 'bandpass', q: 2.2, attack: 0.003 }),
  ];
  finishCue(nodes, tr, c.cleanup);
}

// Deep tectonic crystalline asteroid split & shatter (ZERO coin arpeggio!)
function asteroidCrackCue(c) {
  const nodes = [];
  const tr = [
    addSubKick(c, nodes, { len: 0.44, gain: 0.56, f0: 96, f1: 26, drive: 3 }),
    addNoiseSnap(c, nodes, { len: 0.58, gain: 0.58, color: 'pink', f0: 1450, f1: 130, type: 'lowpass', q: 0.9, drive: 3, attack: 0.006 }),
    addNoiseSnap(c, nodes, { at: 0.03, len: 0.18, gain: 0.32, color: 'white', f0: 2900, f1: 1400, type: 'bandpass', q: 3.4, attack: 0.004 }),
    addNoiseSnap(c, nodes, { at: 0.11, len: 0.20, gain: 0.26, color: 'white', f0: 3600, f1: 1800, type: 'bandpass', q: 4.0, attack: 0.004 }),
    addNoiseSnap(c, nodes, { at: 0.19, len: 0.22, gain: 0.20, color: 'white', f0: 2300, f1: 980, type: 'bandpass', q: 3.2, attack: 0.005 }),
  ];
  finishCue(nodes, tr, c.cleanup);
}

// Deflector Shield Impact: bass impact + electromagnetic FM plasma ripple + static snap
function shieldHitCue(c) {
  const nodes = [];
  const tr = [
    addSubKick(c, nodes, { len: 0.26, gain: 0.48, f0: 145, f1: 36, drive: 3 }),
    addFmPlasma(c, nodes, { len: 0.28, gain: 0.24, carF0: 310, carF1: 98, carType: 'triangle', modF0: 76, modF1: 26, modDepth: 210, filtF0: 1500, filtF1: 240, filtQ: 2.4, drive: 5 }),
    addNoiseSnap(c, nodes, { len: 0.18, gain: 0.38, color: 'white', f0: 3200, f1: 720, type: 'bandpass', q: 1.5, attack: 0.003 }),
  ];
  finishCue(nodes, tr, c.cleanup);
}

// Barrel-Roll Deflector Ricochet: crisp plasma graze whip + pressurized cut
function shieldDeflectCue(c) {
  const nodes = [];
  const tr = [
    addFmPlasma(c, nodes, { len: 0.18, gain: 0.22, carF0: 540, carF1: 185, carType: 'triangle', modF0: 290, modF1: 95, modDepth: 240, filtType: 'bandpass', filtF0: 2400, filtF1: 780, filtQ: 2.6, drive: 3 }),
    addNoiseSnap(c, nodes, { len: 0.20, gain: 0.34, color: 'white', f0: 3200, f1: 880, type: 'bandpass', q: 1.8, attack: 0.005 }),
  ];
  finishCue(nodes, tr, c.cleanup);
}

// The bend is the point at which the initial discharge settles into a tail.
// Keep the amplitude high through it, so even a tiny speaker gets the shape.
function addBend(c, nodes, { at = 0, len, bend, gain, from, via, to, type = 'triangle' }) {
  const t = c.now + at, p = c.pitch;
  const [osc, env] = tone(c, type,
    [['set', from * p, t], ['exp', via * p, t + bend], ['exp', to * p, t + len]],
    [['set', 0, t], ['lin', gain * c.vol, t + .003], ['lin', gain * c.vol * .56, t + bend], ['exp', .0001, t + len]],
    t, t + len + .01,
  );
  nodes.push(osc, env);
  return { src: osc, end: at + len + .01 };
}

// One voice per trigger pull, regardless of pellet count. The attack and
// mechanical response follow each frame's firing interval in armory.js.
function blasterCue(c) {
  const nodes = [], tr = [];
  switch (c.frame) {
    case 'finch': {
      // Scattergun. A broad, uneven pressure front, then the action cycles.
      tr.push(addSubKick(c, nodes, { len: .43, gain: .48, f0: 168, f1: 38, drive: 4 }));
      tr.push(addNoiseSnap(c, nodes, { len: .77, gain: .74, f0: 2200, f1: 165, type: 'lowpass', q: .8, drive: 3, attack: .008 }));
      for (const side of [-1, 1]) {
        const port = panEmitter(c, nodes, side * .64);
        tr.push(addNoiseSnap(port, nodes, { at: side < 0 ? 0 : .008, len: .36, gain: .67, color: 'white', f0: 5850 + side * 880, f1: 670, q: .72, drive: 2, attack: .002 }));
      }
      const slide = .165 + Math.random() * .028;
      tr.push(addNoiseSnap(c, nodes, { at: slide, len: .21, gain: .42, color: 'white', f0: 860, f1: 5200, q: 2.6, drive: 3 }));
      tr.push(addBend(c, nodes, { at: slide + .087, len: .10, bend: .014, gain: .23, from: 870, via: 355, to: 112 }));
      tr.push(addNoiseSnap(c, nodes, { at: slide + .086, len: .125, gain: .48, color: 'white', f0: 5100, f1: 700, q: .85, attack: .002 }));
      break;
    }
    case 'ibis':
      // A hypersonic crack, then the coil rings up behind the slug.
      tr.push(addSubKick(c, nodes, { len: .49, gain: .47, f0: 122, f1: 25, drive: 4 }));
      tr.push(addNoiseSnap(c, nodes, { len: .28, gain: .73, drive: 2, color: 'white', f0: 5350, f1: 510, q: .7, attack: .002 }));
      tr.push(addBend(c, nodes, { len: .26, bend: .026, gain: .236, from: 4390, via: 500, to: 83 }));
      tr.push(addBend(c, nodes, { at: .035, len: .51, bend: .137, gain: .059, from: 1380, via: 1820, to: 930, type: 'sine' }));
      tr.push(addNoiseSnap(c, nodes, { at: .034, len: .82, gain: 1.21, f0: 1150, f1: 140, q: .9, drive: 2, attack: .026 }));
      break;
    case 'shrike':
      // Each barrel gets its own chirp, but they share a single kick.
      tr.push(addSubKick(c, nodes, { len: .22, gain: .44, f0: 104, f1: 31, drive: 2 }));
      for (const side of [-1, 1]) {
        const port = panEmitter(c, nodes, side * .5);
        const at = side < 0 ? 0 : .029 + Math.random() * .007;
        tr.push(addBend(port, nodes, { at, len: .131, bend: .024, gain: .32, from: 1880 + 340 * side, via: 431 + 78 * side, to: 92 }));
        tr.push(addNoiseSnap(port, nodes, { at, len: .215, gain: .57, color: 'white', f0: 2580, f1: 560, q: .75, attack: .002 }));
      }
      break;
    case 'afterglow':
      // A plucked bowstring with two inharmonic overtones and an airy wake.
      tr.push(addSubKick(c, nodes, { len: .34, gain: .37, f0: 158, f1: 40 }));
      tr.push(addBend(c, nodes, { len: .32, bend: .057, gain: .307, from: 622, via: 285, to: 225 }));
      for (const side of [-1, 1]) {
        const limb = panEmitter(c, nodes, side * .52);
        tr.push(addBend(limb, nodes, { at: .012, len: .77, bend: .12, gain: .119, from: 1640 + 386 * side, via: 1286 + 256 * side, to: 1213 + 202 * side, type: 'sine' }));
      }
      tr.push(addNoiseSnap(c, nodes, { len: .29, gain: .51, drive: 2, color: 'white', f0: 4600, f1: 820, q: 1.8, attack: .002 }));
      tr.push(addNoiseSnap(c, nodes, { at: .015, len: .68, gain: 1.38, f0: 820, f1: 6400, q: 2.25, drive: 3, attack: .07 }));
      break;
    default:
      // Rook pulse carbine and legacy rover emitter.
      tr.push(addSubKick(c, nodes, { len: .26, gain: .395, f0: 136, f1: 34, drive: 3 }));
      tr.push(addFmPlasma(c, nodes, { len: .234, gain: .22, carF0: 710, carF1: 88, modDepth: 278, filtF0: 3060, filtF1: 330, filtQ: 1.2, drive: 3 }));
      tr.push(addBend(c, nodes, { len: .25, bend: .063, gain: .281, from: 2540, via: 407, to: 82 }));
      tr.push(addNoiseSnap(c, nodes, { len: .2, gain: .49, color: 'white', f0: 4080, f1: 740, q: .82, attack: .002 }));
      tr.push(addNoiseSnap(c, nodes, { at: .024, len: .58, gain: 1.18, f0: 1760, f1: 120, q: .71, drive: 2, attack: .029 }));
  }
  finishCue(nodes, tr, c.cleanup);
}

// The common secondary vents in two stages as the lance burns out.
function plasmaLanceCue(c) {
  const nodes = [];
  const tr = [
    addSubKick(c, nodes, { len: .48, gain: .36, f0: 109, f1: 24, drive: 4 }),
    addFmPlasma(c, nodes, { len: .45, gain: .22, carF0: 830, carF1: 78, modF0: 488, modF1: 74, modDepth: 624, filtF0: 3910, filtF1: 290, filtQ: 1.6, drive: 5 }),
    addBend(c, nodes, { len: .38, bend: .112, gain: .175, from: 1680, via: 331, to: 87 }),
    addNoiseSnap(c, nodes, { len: .38, gain: .48, color: 'white', f0: 4750, f1: 360, q: .85, attack: .003 }),
    addNoiseSnap(c, nodes, { at: .074, len: .71, gain: .68, f0: 2800, f1: 180, q: .62, drive: 2, attack: .04 }),
  ];
  finishCue(nodes, tr, c.cleanup);
}

// Keep impacts shorter and higher than the weapon, so hits remain audible
// through a burst. The split in the armor rings at two inharmonic frequencies.
function boltHitCue(c) {
  const nodes = [];
  const tr = [
    addSubKick(c, nodes, { len: .138, gain: .25, f0: 174, f1: 65 }),
    addBend(c, nodes, { len: .115, bend: .017, gain: .178, from: 1850, via: 872, to: 261 }),
    addNoiseSnap(c, nodes, { len: .179, gain: .48, color: 'white', f0: 3240, f1: 715, q: .85, drive: 2, attack: .002 }),
    addNoiseSnap(c, nodes, { at: .037, len: .26, gain: .25, color: 'white', f0: 5340, f1: 1130, q: .61, attack: .006 }),
  ];
  finishCue(nodes, tr, c.cleanup);
}

function boltCritCue(c) {
  const nodes = [];
  const tr = [
    addSubKick(c, nodes, { len: .145, gain: .25, f0: 175, f1: 48, drive: 3 }),
    addBend(c, nodes, { len: .21, bend: .045, gain: .113, from: 1750, via: 1830, to: 1850, type: 'sine' }),
    addBend(c, nodes, { at: .012, len: .273, bend: .04, gain: .077, from: 2840, via: 2810, to: 2720, type: 'sine' }),
    addNoiseSnap(c, nodes, { len: .25, gain: .49, color: 'white', f0: 4740, f1: 1180, q: 1.15, drive: 2, attack: .002 }),
  ];
  finishCue(nodes, tr, c.cleanup);
}

// Hostile Warden Plasma Mortar & Ominous Sentinel Warhorn
function wardenShotCue(c) {
  const nodes = [];
  const tr = [
    addSubKick(c, nodes, { len: 0.18, gain: 0.44, f0: 140, f1: 42, drive: 4 }),
    addFmPlasma(c, nodes, { len: 0.22, gain: 0.30, carF0: 370, carF1: 72, modF0: 215, modF1: 44, modDepth: 280, filtF0: 1850, filtF1: 230, filtQ: 2.5, drive: 7 }),
    addNoiseSnap(c, nodes, { len: 0.18, gain: 0.32, color: 'pink', f0: 1900, f1: 360, type: 'bandpass', q: 1.4, attack: 0.004 }),
  ];
  finishCue(nodes, tr, c.cleanup);
}

function wardenAlertCue(c) {
  const nodes = [];
  const tr = [
    addFmPlasma(c, nodes, { len: 0.68, gain: 0.26, carF0: 96, carF1: 134, carType: 'sawtooth', modF0: 48, modF1: 67, modDepth: 55, filtF0: 460, filtF1: 860, filtQ: 2.0, drive: 5 }),
    addFmPlasma(c, nodes, { at: 0.02, len: 0.66, gain: 0.20, carF0: 99, carF1: 138, carType: 'sawtooth', modF0: 50, modF1: 69, modDepth: 48, filtF0: 420, filtF1: 780, filtQ: 1.8, drive: 4 }),
    addNoiseSnap(c, nodes, { len: 0.05, gain: 0.24, color: 'white', f0: 2800, f1: 1200, type: 'bandpass', q: 2.4, attack: 0.003 }),
  ];
  finishCue(nodes, tr, c.cleanup);
}

function wardenDownCue(c) {
  const nodes = [];
  const tr = [
    addNoiseSnap(c, nodes, { len: 0.08, gain: 0.50, color: 'white', f0: 3600, f1: 480, q: 1.0, drive: 4, attack: 0.002 }),
    addSubKick(c, nodes, { at: 0.01, len: 0.62, gain: 0.56, f0: 118, f1: 24, drive: 4 }),
    addFmPlasma(c, nodes, { at: 0.02, len: 0.58, gain: 0.24, carF0: 340, carF1: 42, modF0: 165, modF1: 22, modDepth: 220, filtF0: 1100, filtF1: 130, filtQ: 1.6, drive: 6 }),
    addNoiseSnap(c, nodes, { at: 0.03, len: 0.82, gain: 0.60, color: 'pink', f0: 2000, f1: 120, type: 'lowpass', q: 0.85, drive: 3.5 }),
  ];
  finishCue(nodes, tr, c.cleanup);
}

function bossDownCue(c) {
  const nodes = [];
  const tr = [
    addNoiseSnap(c, nodes, { len: 0.10, gain: 0.62, color: 'white', f0: 4400, f1: 420, q: 0.9, drive: 6, attack: 0.002 }),
    addSubKick(c, nodes, { at: 0.01, len: 0.95, gain: 0.68, f0: 98, f1: 18, drive: 5 }),
    addNoiseSnap(c, nodes, { at: 0.02, len: 1.15, gain: 0.72, color: 'pink', f0: 2200, f1: 95, type: 'lowpass', q: 0.8, drive: 5 }),
    addFmPlasma(c, nodes, { at: 0.04, len: 0.78, gain: 0.28, carF0: 240, carF1: 28, modF0: 120, modF1: 18, modDepth: 260, filtF0: 1200, filtF1: 100, filtQ: 1.5, drive: 7 }),
    addNoiseSnap(c, nodes, { at: 0.22, len: 0.26, gain: 0.42, color: 'white', f0: 1800, f1: 260, type: 'bandpass', q: 1.4, drive: 4 }),
    addSubKick(c, nodes, { at: 0.38, len: 0.55, gain: 0.44, f0: 78, f1: 22, drive: 3 }),
  ];
  finishCue(nodes, tr, c.cleanup);
}

// Pressurized thermal vent hiss + mechanical vent latch (ZERO square-wave buzzers)
function overheatCue(c) {
  const nodes = [];
  const tr = [
    addSubKick(c, nodes, { len: 0.12, gain: 0.26, f0: 145, f1: 58 }),
    addNoiseSnap(c, nodes, { len: 0.68, gain: 0.46, color: 'white', f0: 4600, f1: 980, type: 'highpass', q: 0.8, attack: 0.015 }),
    addNoiseSnap(c, nodes, { at: 0.04, len: 0.52, gain: 0.28, color: 'pink', f0: 1800, f1: 420, type: 'bandpass', q: 1.6, attack: 0.02 }),
  ];
  finishCue(nodes, tr, c.cleanup);
}

// Deep industrial Phase Mining Laser hum + thermal rock sizzle (smooth overlapping pulse)
function mineBeamCue(c) {
  const nodes = [];
  const tr = [
    addFmPlasma(c, nodes, { len: 0.22, gain: 0.14, carF0: 112, carF1: 118, carType: 'sawtooth', modF0: 56, modF1: 59, modDepth: 34, filtF0: 520, filtF1: 620, filtQ: 1.8, drive: 3 }),
    addNoiseSnap(c, nodes, { len: 0.20, gain: 0.16, color: 'pink', f0: 1950, f1: 2450, type: 'bandpass', q: 2.6, attack: 0.02 }),
  ];
  finishCue(nodes, tr, c.cleanup);
}

// Ultra-clean subtle tactical HUD confirmation tick (never a loud arcade bleep)
function styleComboCue(c) {
  const nodes = [];
  const tr = [
    addNoiseSnap(c, nodes, { len: 0.035, gain: 0.16, color: 'white', f0: 2600, f1: 1400, type: 'bandpass', q: 3.0, attack: 0.002 }),
    addSubKick(c, nodes, { len: 0.075, gain: 0.12, f0: 220, f1: 140 }),
  ];
  finishCue(nodes, tr, c.cleanup);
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
const SHUTTLE_CUES = {};

// Exo-suit tactical mobility: thruster dash, low-G power slide, slide-jump & kinetic ground slam.
const EXO_CUES = {
  exoDash: { tones: [[0, 0.18, 0.24, 190, 560, 'triangle'], [0.02, 0.2, 0.14, 420, 880]], hiss: [[0, 0.24, 0.52, 950, 3400, 'bandpass', 1.4]] },
  exoSlide: { tones: [[0, 0.24, 0.16, 160, 95, 'triangle']], hiss: [[0, 0.32, 0.45, 1400, 620, 'bandpass', 1.1]] },
  exoSlideJump: { tones: [[0, 0.22, 0.22, 220, 640, 'triangle'], [0.04, 0.24, 0.14, 523.25, 783.99]], hiss: [[0, 0.26, 0.42, 1100, 3200, 'bandpass', 1.3]] },
  exoSlamStart: { tones: [[0, 0.26, 0.2, 540, 140, 'sawtooth'], [0.02, 0.24, 0.14, 340, 110, 'triangle']], hiss: [[0, 0.28, 0.44, 2400, 520, 'bandpass', 1.2]] },
  exoSlam: { tones: [[0, 0.36, 0.38, 130, 34, 'triangle'], [0, 0.24, 0.26, 76, 28, 'sine'], [0.04, 0.34, 0.16, 392, 587.33]], hiss: [[0, 0.42, 0.6, 1500, 260, 'lowpass', 0.85]] },
  exoSlamHit: { tones: [[0, 0.16, 0.22, 660, 987.77, 'triangle'], [0.05, 0.24, 0.18, 987.77, 1318.5]], hiss: [[0, 0.18, 0.32, 2200, 900, 'bandpass', 1.5]] },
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
};

export const CUES = {
  striderCall: striderCallCue,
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
  ...Object.fromEntries(Object.entries({ ...KIT_CUES, ...VAULT_CUES, ...ROVER_CUES, ...SHUTTLE_CUES, ...EXO_CUES, ...ARCADE_CUES, ...FRONTIER_CUES }).map(([name, layers]) => [name, (c) => layered(c, layers)])),
};
