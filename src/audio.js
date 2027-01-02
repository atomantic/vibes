import { clamp, lerp, rng } from './util.js';
import { MIX_LEVELS, Soundscape } from './soundscape.js';

// Post-gesture audio tables (src/cues.js and src/ambientVoices.js) are loaded
// lazily on Sound.prototype.unlock() so cold Title Screen and Sky Run loads
// never download or parse them before Web Audio unlocks.
let _cues = null;
let _ambientVoices = null;
let _audioTablesPromise = null;

function loadAudioTables() {
  if (_cues && _ambientVoices) {
    return Promise.resolve({ CUES: _cues, ambientVoices: _ambientVoices });
  }
  if (!_audioTablesPromise) {
    _audioTablesPromise = Promise.all([
      import('./cues.js'),
      import('./ambientVoices.js'),
    ]).then(([cuesMod, ambientMod]) => {
      _cues = cuesMod.CUES;
      _ambientVoices = ambientMod;
      return { CUES: _cues, ambientVoices: _ambientVoices };
    }).catch((err) => {
      _audioTablesPromise = null;
      throw err;
    });
  }
  return _audioTablesPromise;
}

function loopNoise(ctx, buffer, offset = 0) {
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.loop = true;
  src.start(0, offset % buffer.duration);
  return src;
}

// Telemetry fields matching AMBIENT_VOICE_DEFS in src/ambientVoices.js so every
// new Sound() instance declares them synchronously before unlock().
const AMBIENT_HUM_FIELDS = [
  // Sky shimmers
  'lanternHum', 'cometHum', 'frostHum', 'saltHum', 'duneHum', 'riftHum',
  'tideHum', 'shardHum', 'umbralHum', 'ringmereHum', 'vigilHum', 'auroraHum',
  'stormmereHum', 'phaseHum', 'haloHum', 'armillaryHum',
  // Landmark hums
  'miningHum', 'beaconHum', 'hollowHum', 'spireHum', 'lensHum', 'cavityHum',
  'vaneHum', 'lagoonHum', 'driftHum', 'gateHum', 'shelterHum', 'wellHum',
  'cragHum', 'cairnHum', 'dialHum', 'hornHum', 'harpHum', 'bellHum',
  'hearthHum', 'sunstalkHum', 'kiteHum', 'starwellHum', 'hourglassHum',
  'sagetreeHum', 'glowcapHum', 'roostHum', 'compassHum', 'orreryHum',
  'lanternpostHum', 'chimetreeHum', 'ribcageHum',
];

// Recorded cues keep the original position and room response. The synthesis
// below remains available on the very first frame and on a cache miss offline.
const RECORDINGS = {
  door: ['door', .35, 1], dockDoor: ['door', .48, .74],
  landing: ['land', .68, .82], liftoff: ['boost', .59, .78],
  radar: ['radar', .47, .95], knock: ['lock', .44, .78],
  leviathanSong: ['whale', .54, .77],
};
const DUCK = {
  radar: 1.5, scan: .9, chapterComplete: 2, milestone: 1.1, finaleFanfare: 4,
  leviathanSong: 4, striderCall: 2, skyrayCall: 1.5, glimmerCall: .5, bell: 1.4,
};

const STATION_ZONES = {
  bay: { freq: 340, buzz: 0.011, level: 0.55 },
  cryo: { freq: 170, buzz: 0.004, level: 0.4 },
  hallway: { freq: 620, buzz: 0.018, level: 0.62 },
  pod: { freq: 210, buzz: 0.005, level: 0.42 },
  airlock: { freq: 260, buzz: 0.008, level: 0.48 },
  concourse: { freq: 290, buzz: 0.009, level: 0.48 },
};

// Per-zone room acoustics: { dims: [w, h, d] in metres, absorption: 0..1 }.
// Zones omitted here (outdoors, space) stay dry.
export const ZONE_ACOUSTICS = {
  bay: { dims: [18, 5.2, 16], absorption: 0.12 },
  cryo: { dims: [12.8, 4.2, 12.8], absorption: 0.07 },
  hallway: { dims: [16.6, 3.0, 2.4], absorption: 0.1 },
  pod: { dims: [11.5, 5.0, 11.5], absorption: 0.18 },
  airlock: { dims: [2.8, 5.4, 2.9], absorption: 0.2 },
  cabin: { dims: [11.8, 3.0, 5.2], absorption: 0.25 },
  cockpit: { dims: [5.4, 3.8, 5.2], absorption: 0.25 },
  concourse: { dims: [14, 4.6, 8], absorption: 0.14 },
};

const ZONE_SEEDS = new Map();
let nextZoneSeedIdx = 1;
function assignZoneSeed(zone) {
  let seed = ZONE_SEEDS.get(zone);
  if (seed === undefined) {
    seed = 1000 + nextZoneSeedIdx * 37;
    nextZoneSeedIdx++;
    ZONE_SEEDS.set(zone, seed);
  }
  return seed;
}
for (const zone of Object.keys(ZONE_ACOUSTICS)) assignZoneSeed(zone);

export const FOOTSTEP_SURFACES = ['deck', 'grate', 'hull', 'dust', 'pad'];
const FOOTSTEP_VARIANTS = 7;
const DEFAULT_SAMPLE_RATE = 48000;
const FADE_SEC = 0.5;
const REVERB_FADE_SEC = 0.3;
const REVERB_WET_GAIN = 0.36;
const PCM_WARMUP_BUDGET_MS = 4.5;
const PCM_WARMUP_IDLE_TIMEOUT_MS = 50;
const ZONE_IR_CHUNK_SAMPLES = 16384;

// The Serath harmonic chord set used by the generative pad while Operation
// Harmonic Dawn is burning: the same crystal tones as the finale fanfare,
// re-armed as a slow 4-voice bed so the aurora feels audibly awake.
const FINALE_PAD_CHORDS = [
  [174.61, 261.63, 349.23, 412.0],
  [174.61, 261.63, 349.23, 528.0],
  [174.61, 261.63, 412.0, 528.0],
  [174.61, 261.63, 659.25, 784.0],
];

export function sabineRT60(dims, absorption) {
  const [w, h, d] = dims;
  const volume = w * h * d;
  const surface = 2 * (w * h + w * d + h * d);
  const alpha = clamp(absorption, 0.01, 1);
  return clamp((0.161 * volume) / (surface * alpha), 0.15, 2.2);
}

function createZoneIRGenerator(acoustics, sampleRate = DEFAULT_SAMPLE_RATE, seed = 1001) {
  const rt60 = sabineRT60(acoustics.dims, acoustics.absorption);
  const preDelay = Math.min(acoustics.dims[0], acoustics.dims[1], acoustics.dims[2]) / 343;
  const preSamples = Math.max(0, Math.round(preDelay * sampleRate));
  const tailSamples = Math.max(1, Math.round(rt60 * sampleRate));
  const totalLen = preSamples + tailSamples;

  const left = new Float32Array(totalLen);
  const right = new Float32Array(totalLen);
  const rL = rng(seed * 7 + 13);
  const rR = rng(seed * 13 + 97);

  const decayStep = Math.exp(-6.91 / tailSamples);
  const fadeInLen = Math.min(tailSamples, Math.max(1, Math.round(0.002 * sampleRate)));
  const fadeOutLen = Math.min(tailSamples, Math.max(1, Math.round(0.01 * sampleRate)));
  const fadeOutStart = tailSamples - fadeOutLen;

  let i = 0;
  let env = 1;
  let lpL = 0;
  let lpR = 0;
  let a = 0;
  let b = 1;
  let sumSq = 0;
  let normIdx = preSamples;
  let scale = 1;
  let phase = 'tail';
  let result = null;

  return {
    get done() { return phase === 'done'; },
    get result() { return result; },
    step(maxSamples = ZONE_IR_CHUNK_SAMPLES) {
      if (phase === 'done') return result;
      const limit = Number.isFinite(maxSamples) ? Math.max(1, Math.floor(maxSamples)) : Infinity;
      if (phase === 'tail') {
        const end = limit === Infinity ? tailSamples : Math.min(tailSamples, i + limit);
        for (; i < end; i++) {
          // Control-rate HF tilt update: cutoff drops over the tail so highs decay faster than lows.
          if ((i & 63) === 0) {
            const u = i / tailSamples;
            const fc = 9500 * Math.exp(-2.1 * u) + 850;
            a = Math.exp((-2 * Math.PI * fc) / sampleRate);
            b = 1 - a;
          }

          const wL = rL.next() * 2 - 1;
          const wR = rR.next() * 2 - 1;
          lpL = b * wL + a * lpL;
          lpR = b * wR + a * lpR;

          let fade = 1;
          if (i < fadeInLen) fade = i / fadeInLen;
          else if (i > fadeOutStart) fade = (tailSamples - i) / fadeOutLen;

          const sL = lpL * env * fade;
          const sR = lpR * env * fade;
          const idx = preSamples + i;
          left[idx] = sL;
          right[idx] = sR;
          sumSq += sL * sL + sR * sR;
          env *= decayStep;
        }
        if (i >= tailSamples) {
          const avgChEnergy = 0.5 * sumSq;
          if (avgChEnergy > 1e-12) {
            scale = 1 / Math.sqrt(avgChEnergy);
            phase = 'norm';
          } else {
            phase = 'done';
            result = { left, right, sampleRate, rt60, preDelay };
            return result;
          }
        }
        if (limit !== Infinity) return null;
      }
      if (phase === 'norm') {
        const normEnd = limit === Infinity ? totalLen : Math.min(totalLen, normIdx + limit * 4);
        for (; normIdx < normEnd; normIdx++) {
          left[normIdx] *= scale;
          right[normIdx] *= scale;
        }
        if (normIdx >= totalLen) {
          phase = 'done';
          result = { left, right, sampleRate, rt60, preDelay };
          return result;
        }
      }
      return null;
    },
  };
}

// Synthesize a decorrelated stereo room impulse response normalized to unit
// average-channel energy so loudness never jumps across doorways.
export function generateZoneIR(acoustics, sampleRate = DEFAULT_SAMPLE_RATE, seed = 1001) {
  return createZoneIRGenerator(acoustics, sampleRate, seed).step(Infinity);
}

// Synthesize one mono footstep ('step' or 'land') PCM buffer for a given floor surface.
export function generateFootstepSample(surface, kind, variant, sampleRate = DEFAULT_SAMPLE_RATE) {
  const isLand = kind === 'land';
  const dur = isLand ? 0.22 : 0.145;
  const len = Math.max(1, Math.round(dur * sampleRate));
  const out = new Float32Array(len);

  const sIdx = Math.max(0, FOOTSTEP_SURFACES.indexOf(surface));
  const seed = 3100 + sIdx * 131 + (isLand ? 53 : 7) + variant * 17;
  const r = rng(seed);

  // Two sub-impacts: heel + ball-of-foot (step), or staggered dual boot (land).
  const secondAt = Math.round((isLand ? r.range(0.011, 0.023) : r.range(0.032, 0.052)) * sampleRate);
  const secondGain = isLand ? r.range(0.65, 0.85) : r.range(0.45, 0.65);

  const pitchJit = r.range(0.92, 1.09);

  // Surface-specific modal & filter profile
  const profiles = {
    deck: {
      thudHz: 138 * pitchJit, thudDecay: isLand ? 0.052 : 0.036, thudGain: isLand ? 0.85 : 0.62,
      bpHz: 1650 * pitchJit, bpQ: 2.2, noiseDecay: isLand ? 0.04 : 0.026, noiseGain: 0.45,
      modes: [[510 * pitchJit, 0.038, 0.18], [860 * pitchJit, 0.028, 0.12]],
      grit: 0,
    },
    grate: {
      thudHz: 182 * pitchJit, thudDecay: isLand ? 0.038 : 0.024, thudGain: isLand ? 0.55 : 0.36,
      bpHz: 2650 * pitchJit, bpQ: 3.1, noiseDecay: isLand ? 0.055 : 0.036, noiseGain: 0.52,
      modes: [
        [430 * pitchJit, isLand ? 0.105 : 0.08, 0.28],
        [980 * pitchJit, isLand ? 0.085 : 0.065, 0.24],
        [1840 * pitchJit, isLand ? 0.065 : 0.05, 0.18],
        [3150 * pitchJit, 0.038, 0.11],
      ],
      grit: 0,
    },
    hull: {
      thudHz: 164 * pitchJit, thudDecay: isLand ? 0.072 : 0.054, thudGain: isLand ? 0.92 : 0.68,
      bpHz: 1250 * pitchJit, bpQ: 2.5, noiseDecay: isLand ? 0.042 : 0.028, noiseGain: 0.34,
      modes: [
        [580 * pitchJit, isLand ? 0.068 : 0.05, 0.22],
        [1340 * pitchJit, isLand ? 0.048 : 0.036, 0.14],
        [2350 * pitchJit, 0.028, 0.08],
      ],
      grit: 0,
    },
    dust: {
      thudHz: 92 * pitchJit, thudDecay: isLand ? 0.072 : 0.052, thudGain: isLand ? 0.92 : 0.68,
      bpHz: 340 * pitchJit, bpQ: 0.8, noiseDecay: isLand ? 0.075 : 0.052, noiseGain: 0.64,
      modes: [],
      grit: isLand ? 0.16 : 0.12,
    },
    pad: {
      thudHz: 196 * pitchJit, thudDecay: isLand ? 0.034 : 0.024, thudGain: isLand ? 0.82 : 0.58,
      bpHz: 1180 * pitchJit, bpQ: 1.4, noiseDecay: isLand ? 0.034 : 0.022, noiseGain: 0.56,
      modes: [[340 * pitchJit, 0.022, 0.1]],
      grit: 0.1,
    },
  };
  const cfg = profiles[surface] || profiles.deck;

  // 2-pole bandpass (constant-skirt-gain SVF) coefficients for main surface noise burst
  const fNorm = clamp(2 * Math.sin((Math.PI * Math.min(cfg.bpHz, sampleRate * 0.42)) / sampleRate), 0.001, 0.99);
  const dampQ = 1 / Math.max(0.5, cfg.bpQ);

  // Secondary mid-high SVF for soft granular dust/gravel crunch
  const gritF = clamp(2 * Math.sin((Math.PI * (1250 * pitchJit)) / sampleRate), 0.001, 0.99);

  const strike = (startIdx, gainScale, brightShift) => {
    let low = 0, band = 0;
    let gLow = 0, gBand = 0;
    const attackSamples = Math.max(1, Math.round((surface === 'dust' ? 0.0045 : 0.0014) * sampleRate));
    const thudStep = Math.exp(-1 / (cfg.thudDecay * sampleRate));
    const noiseStep = Math.exp(-1 / (cfg.noiseDecay * sampleRate));
    const gritStep = Math.exp(-1 / ((isLand ? 0.095 : 0.065) * sampleRate));
    let thudEnv = 1, noiseEnv = 1, gritEnv = 1;
    let thudPhase = 0;

    const modeState = cfg.modes.map(([freq, dec, amp]) => ({
      w: (2 * Math.PI * freq * brightShift) / sampleRate,
      phase: r.range(0, Math.PI * 2),
      step: Math.exp(-1 / (dec * sampleRate)),
      env: amp,
    }));

    const avail = len - startIdx;
    for (let i = 0; i < avail; i++) {
      const atk = i < attackSamples ? i / attackSamples : 1;
      const w = r.next() * 2 - 1;

      // SVF bandpass for shaped noise burst
      low += fNorm * band;
      const high = w - low - dampQ * band;
      band += fNorm * high;

      // Pitch-dropping body thud
      const thudFreq = cfg.thudHz * brightShift * (0.62 + 0.38 * thudEnv);
      thudPhase += (2 * Math.PI * thudFreq) / sampleRate;
      let s = Math.sin(thudPhase) * cfg.thudGain * thudEnv + band * cfg.noiseGain * noiseEnv;

      // Metallic ring modes
      for (let m = 0; m < modeState.length; m++) {
        const ms = modeState[m];
        ms.phase += ms.w;
        s += Math.sin(ms.phase) * ms.env;
        ms.env *= ms.step;
      }

      // Granular dust / gravel crunch
      if (cfg.grit > 0) {
        gLow += gritF * gBand;
        const gHigh = w - gLow - 0.55 * gBand;
        gBand += gritF * gHigh;
        const grain = r.next() > 0.72 ? 1.5 : 0.35;
        s += gBand * cfg.grit * gritEnv * grain;
        gritEnv *= gritStep;
      }

      out[startIdx + i] += s * atk * gainScale;
      thudEnv *= thudStep;
      noiseEnv *= noiseStep;
    }
  };

  strike(0, 1.0, 1.0);
  if (secondAt < len) strike(secondAt, secondGain, isLand ? 0.96 : 1.14);

  // Short tail fade-out and peak normalization
  const fadeOut = Math.min(len, Math.max(1, Math.round(0.005 * sampleRate)));
  for (let i = 0; i < fadeOut; i++) {
    out[len - 1 - i] *= i / fadeOut;
  }
  let peak = 0;
  for (let i = 0; i < len; i++) {
    const a = Math.abs(out[i]);
    if (a > peak) peak = a;
  }
  const targetPeak = isLand ? 0.9 : 0.78;
  if (peak > 1e-6) {
    const norm = targetPeak / peak;
    for (let i = 0; i < len; i++) out[i] *= norm;
  }

  return out;
}

function makeNoiseBuffer(ctx, seconds, color, seed) {
  const rate = ctx.sampleRate;
  const len = Math.max(1, Math.floor(rate * seconds));
  const buf = ctx.createBuffer(1, len, rate);
  const data = buf.getChannelData(0);
  const r = rng(seed);

  if (color === 'pink') {
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const w = r.next() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    }
  } else {
    for (let i = 0; i < len; i++) data[i] = r.next() * 2 - 1;
  }

  // Equal-power crossfade at the seam so the buffer loops without a click.
  const seam = Math.min(Math.floor(rate * 0.05), Math.floor(len / 4));
  for (let i = 0; i < seam; i++) {
    const t = i / seam;
    const a = Math.sin(t * Math.PI * 0.5);
    const b = Math.cos(t * Math.PI * 0.5);
    const tail = len - seam + i;
    data[i] = data[i] * a + data[tail] * b;
  }
  return buf;
}

// Runs `build` while tallying the oscillators and panners it creates on `ctx`.
function countCreated(ctx, counts, build) {
  const { createOscillator, createPanner } = ctx;
  ctx.createOscillator = (...a) => { counts.oscillators++; return createOscillator.apply(ctx, a); };
  ctx.createPanner = (...a) => { counts.panners++; return createPanner.apply(ctx, a); };
  try {
    return build();
  } finally {
    delete ctx.createOscillator;
    delete ctx.createPanner;
  }
}

const PARAM_TARGET_EPS = 1e-4;
const LISTENER_POS_EPS = 1e-4;
const LISTENER_ORI_EPS = 1e-4;
const _nodePosCache = new WeakMap();

function setNodePos(node, x, y, z, t) {
  const prev = _nodePosCache.get(node);
  if (
    prev
    && Math.abs(x - prev[0]) <= LISTENER_POS_EPS
    && Math.abs(y - prev[1]) <= LISTENER_POS_EPS
    && Math.abs(z - prev[2]) <= LISTENER_POS_EPS
  ) {
    return;
  }
  if (prev) {
    prev[0] = x; prev[1] = y; prev[2] = z;
  } else {
    _nodePosCache.set(node, [x, y, z]);
  }
  if (node.positionX) {
    node.positionX.setValueAtTime(x, t);
    node.positionY.setValueAtTime(y, t);
    node.positionZ.setValueAtTime(z, t);
  } else if (typeof node.setPosition === 'function') {
    // Firefox AudioListener still lacks positionX/Y/Z AudioParams (bug 1283029)
    node.setPosition(x, y, z);
  }
}

function setListenerOrientation(listener, fx, fy, fz, ux, uy, uz, t) {
  if (listener.forwardX) {
    listener.forwardX.setValueAtTime(fx, t);
    listener.forwardY.setValueAtTime(fy, t);
    listener.forwardZ.setValueAtTime(fz, t);
    listener.upX.setValueAtTime(ux, t);
    listener.upY.setValueAtTime(uy, t);
    listener.upZ.setValueAtTime(uz, t);
  } else if (typeof listener.setOrientation === 'function') {
    // Firefox AudioListener still lacks forwardX/Y/Z and upX/Y/Z AudioParams (bug 1283029)
    listener.setOrientation(fx, fy, fz, ux, uy, uz);
  }
}

export class Sound {
  constructor({ loadTables } = {}) {
    this.ctx = null;
    this.master = null;
    this.volume = 0.6;
    this.muted = false;
    this.musicEnabled = true;
    this.levels = { ...MIX_LEVELS };
    this.mix = null;
    this.soundscape = null;
    this.unlocked = false;
    this.disabled = false;
    this.unavailableReason = null;
    this._onUnavailable = null;
    this.tablesError = null;
    this._onTablesError = null;
    this._tablesFailureNotified = false;
    this._customLoadTables = typeof loadTables === 'function' ? loadTables : null;
    this._instanceCues = null;
    this._instanceAmbientVoices = null;
    this._instanceTablesPromise = null;
    this._activeTablesAttempt = null;
    this._warned = false;
    this._lastTime = 0;
    this._lastLanded = null;
    this._bedMix = { station: 0, wind: 0, cabin: 0, suit: 0 };
    this._musicStep = 0;
    this._musicNextAt = 0;
    this._noise = null;
    this._nodes = null;
    this._paramTargets = new WeakMap(); // AudioParam -> last scheduled target
    this._listenerPosCache = null; // [x, y, z] last sent to ctx.listener
    this._listenerOriCache = null; // [m4, m5, m6, m8, m9, m10] last sent to ctx.listener
    this._voices = new Map(); // id -> live lazy ambient voice (see ambientVoices.js)
    this._bedCounts = { oscillators: 0, panners: 0 }; // static beds built at unlock
    this._ambientSend = null;
    this._reverbPool = null;
    this._activeReverbZone = null;
    this._irBuffers = new Map();
    this._footsteps = null;
    this._warmupGen = 0;
    this._warmupHandle = null;
    this._warmupQueue = [];
    this._lastFootVariant = {};
    this.crystalHum = null; // { freq, gain, scanned, dist } from the last update()
    // { gain, fade, active } (sky) or { gain, dist, active, ... } (landmark)
    // per table voice, from the last update(); null while silent.
    for (const hum of AMBIENT_HUM_FIELDS) this[hum] = null;
    this.orbitHum = null; // { gain, spaceMix } from the last update()
    this.combatHum = null; // { gain, intensity, boss } from the last update()
    this.stormHum = null; // { gain, intensity, sheltered } from the last update()
    this.speederHum = null; // { gain, speed, boosting, drifting } from the last update()
    this._dilationFilter = null;
    this.dilationHz = 22000;
    this._combatStep = 0;
    this._combatNextAt = 0;
    this._orbitPingTimer = 24; // seconds until the next sparse distant relay echo
    this._finaleUntil = 0;
    this.finaleActive = false; // Operation Harmonic Dawn is burning
    this.finalePad = null; // [hz, ...] of the last finale pad chord, or null

    if (typeof document !== 'undefined') {
      this._onVisibility = () => this._syncContextState();
      document.addEventListener('visibilitychange', this._onVisibility);
    }
  }

  // Register additional room zones (e.g. Shearwater compartments from ZONES)
  // so their ambient hum and deterministic Sabine reverb seeds are ready on demand.
  registerZones(zones = []) {
    let addedAcoustics = false;
    for (const z of zones) {
      if (!z?.id) continue;
      if (!(z.id in STATION_ZONES)) {
        STATION_ZONES[z.id] = { freq: 290, buzz: 0.009, level: 0.48 };
      }
      if (z.acoustics && !Object.hasOwn(ZONE_ACOUSTICS, z.id)) {
        ZONE_ACOUSTICS[z.id] = z.acoustics;
      }
      if (Object.hasOwn(ZONE_ACOUSTICS, z.id)) {
        assignZoneSeed(z.id);
        if (this.ctx && !this.disabled && !this._irBuffers.has(z.id)) {
          this._enqueueZoneIR(z.id);
          addedAcoustics = true;
        }
      }
    }
    if (addedAcoustics) this._schedulePcmWarmup();
  }

  setUnavailableHandler(fn) {
    this._onUnavailable = typeof fn === 'function' ? fn : null;
    if (this.disabled && this._onUnavailable) this._onUnavailable(this.unavailableReason);
  }

  setTablesErrorHandler(fn) {
    this._onTablesError = typeof fn === 'function' ? fn : null;
    if (this.tablesError && this._onTablesError) this._onTablesError(this.tablesError);
  }

  _getCues() {
    return this._customLoadTables ? this._instanceCues : _cues;
  }

  _getAmbientVoices() {
    return this._customLoadTables ? this._instanceAmbientVoices : _ambientVoices;
  }

  get tablesLoaded() {
    return Boolean(this._getCues() && this._getAmbientVoices());
  }

  _loadTablesRaw() {
    if (!this._customLoadTables) return loadAudioTables();
    if (this._instanceCues && this._instanceAmbientVoices) {
      return Promise.resolve({ CUES: this._instanceCues, ambientVoices: this._instanceAmbientVoices });
    }
    if (!this._instanceTablesPromise) {
      this._instanceTablesPromise = Promise.resolve().then(() => this._customLoadTables()).then((res) => {
        const cues = res?.CUES || res?.[0]?.CUES || null;
        const ambientVoices = res?.ambientVoices || res?.[1] || null;
        if (!cues || !ambientVoices) throw new Error('Audio tables unavailable');
        this._instanceCues = cues;
        this._instanceAmbientVoices = ambientVoices;
        return { CUES: cues, ambientVoices };
      }).catch((err) => {
        this._instanceTablesPromise = null;
        throw err;
      });
    }
    return this._instanceTablesPromise;
  }

  _fail(err) {
    const wasDisabled = this.disabled;
    this.disabled = true;
    this.unavailableReason = err?.message || 'Web Audio unavailable';
    this._cancelPcmWarmup();
    if (!this._warned) {
      this._warned = true;
      console.warn('Sound disabled (Web Audio unavailable):', err);
    }
    if (!wasDisabled) this._onUnavailable?.(this.unavailableReason, err);
  }

  _init() {
    if (this.ctx || this.disabled) return Boolean(this.ctx);
    const Ctx = typeof window !== 'undefined' && window.AudioContext;
    if (!Ctx) {
      this._fail(new Error('AudioContext not supported'));
      return false;
    }
    try {
      const ctx = new Ctx({ latencyHint: 'interactive' });
      const master = ctx.createGain();
      const dilationFilter = ctx.createBiquadFilter();
      dilationFilter.type = 'lowpass';
      dilationFilter.frequency.value = 22000;
      dilationFilter.Q.value = 0.85;
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.005;
      compressor.release.value = 0.15;
      master.gain.value = this.muted ? 0 : this.volume;
      master.connect(dilationFilter);
      dilationFilter.connect(compressor);
      compressor.connect(ctx.destination);

      this.ctx = ctx;
      this.master = master;
      this._dilationFilter = dilationFilter;
      this.dilationHz = 22000;
      this.mix = { music: ctx.createGain(), effects: ctx.createGain(), ambience: ctx.createGain() };
      for (const bus of Object.values(this.mix)) bus.connect(master);
      this.soundscape = new Soundscape(ctx, this.mix);
      this._noise = {
        white: makeNoiseBuffer(ctx, 4, 'white', 505),
        pink: makeNoiseBuffer(ctx, 4, 'pink', 909),
      };
      this._cancelPcmWarmup();
      this._irBuffers.clear();
      this._footsteps = Object.create(null);
      this._nodes = countCreated(ctx, this._bedCounts, () => this._buildGraph(ctx, master, this._noise));
      for (const [channel, bus] of Object.entries(this.mix)) {
        bus.gain.value = channel === 'music' && !this.musicEnabled ? 0 : this.levels[channel + 'Level'];
      }
      this._ambientSend.gain.value = this.levels.ambienceLevel;
      this._initPcmWarmup();
      return true;
    } catch (err) {
      this._fail(err);
      return false;
    }
  }

  _getZoneIRBuffer(zone) {
    if (!this.ctx || !Object.hasOwn(ZONE_ACOUSTICS, zone)) return null;
    let buf = this._irBuffers.get(zone);
    if (buf) return buf;
    const sr = this.ctx.sampleRate;
    const ir = generateZoneIR(ZONE_ACOUSTICS[zone], sr, assignZoneSeed(zone));
    buf = this.ctx.createBuffer(2, ir.left.length, sr);
    buf.getChannelData(0).set(ir.left);
    buf.getChannelData(1).set(ir.right);
    this._irBuffers.set(zone, buf);
    return buf;
  }

  _attachReverbZone(zone, buf, now) {
    if (!this._reverbPool || !buf) return;
    const pool = this._reverbPool;
    if (pool[0].zone === zone || pool[1].zone === zone) return;
    const slot = pool[0].mix <= pool[1].mix ? pool[0] : pool[1];
    if (slot.mix > 0) {
      slot.mix = 0;
      slot.send.gain.setValueAtTime(0, now);
    }
    slot.zone = zone;
    slot.conv.buffer = buf;
  }

  _synthesizeFootstepVariant(surface, kind, variant) {
    if (!this.ctx || !this._footsteps) return null;
    const key = FOOTSTEP_SURFACES.includes(surface) ? surface : 'deck';
    const footKind = kind === 'land' ? 'land' : 'step';
    let bank = this._footsteps[key];
    if (!bank) {
      bank = { step: [], land: [] };
      this._footsteps[key] = bank;
    }
    if (bank[footKind][variant]) return bank[footKind][variant];
    const ctx = this.ctx;
    const sr = ctx.sampleRate;
    const pcm = generateFootstepSample(key, footKind, variant, sr);
    const buf = ctx.createBuffer(1, pcm.length, sr);
    buf.getChannelData(0).set(pcm);
    bank[footKind][variant] = buf;
    return buf;
  }

  _getFootstepBank(surface, kind = 'step') {
    if (!this.ctx || !this._footsteps) return null;
    const key = FOOTSTEP_SURFACES.includes(surface) ? surface : 'deck';
    const footKind = kind === 'land' ? 'land' : 'step';
    let bank = this._footsteps[key];
    if (!bank) {
      bank = { step: [], land: [] };
      this._footsteps[key] = bank;
    }
    if (bank[footKind].length === 0) {
      this._synthesizeFootstepVariant(key, footKind, 0);
    }
    return bank;
  }

  _cancelPcmWarmup() {
    this._warmupGen++;
    if (this._warmupHandle) {
      const { type, id } = this._warmupHandle;
      this._warmupHandle = null;
      if (type === 'ric') {
        if (typeof cancelIdleCallback === 'function') cancelIdleCallback(id);
      } else {
        clearTimeout(id);
      }
    }
    this._warmupQueue = [];
  }

  _enqueueZoneIR(zone, front = false) {
    if (!this.ctx || this.disabled || !Object.hasOwn(ZONE_ACOUSTICS, zone) || this._irBuffers.has(zone)) return;
    const idx = this._warmupQueue.findIndex((t) => t.type === 'zoneIR' && t.zone === zone);
    if (idx !== -1) {
      if (front && idx > 0) {
        const [task] = this._warmupQueue.splice(idx, 1);
        this._warmupQueue.unshift(task);
      }
      return;
    }
    const task = { type: 'zoneIR', zone, gen: null };
    if (front) this._warmupQueue.unshift(task);
    else this._warmupQueue.push(task);
  }

  _prioritizeZoneIR(zone) {
    if (!this.ctx || this.disabled || !Object.hasOwn(ZONE_ACOUSTICS, zone) || this._irBuffers.has(zone)) return;
    this._enqueueZoneIR(zone, true);
    this._schedulePcmWarmup();
  }

  _initPcmWarmup() {
    if (!this.ctx || this.disabled) return;
    this._warmupQueue = [];
    for (const surface of FOOTSTEP_SURFACES) {
      for (let v = 0; v < FOOTSTEP_VARIANTS; v++) {
        this._warmupQueue.push({ type: 'footstep', surface, kind: 'step', variant: v });
        this._warmupQueue.push({ type: 'footstep', surface, kind: 'land', variant: v });
      }
    }
    for (const zone of Object.keys(ZONE_ACOUSTICS)) {
      this._warmupQueue.push({ type: 'zoneIR', zone, gen: null });
    }
    this._schedulePcmWarmup();
  }

  _stepPcmWarmupUnit() {
    const ctx = this.ctx;
    if (!ctx || this.disabled || ctx.state === 'closed') return false;
    while (this._warmupQueue.length > 0) {
      const task = this._warmupQueue[0];
      if (task.type === 'footstep') {
        this._warmupQueue.shift();
        if (this._footsteps?.[task.surface]?.[task.kind]?.[task.variant]) continue;
        this._synthesizeFootstepVariant(task.surface, task.kind, task.variant);
        return true;
      }
      if (task.type === 'zoneIR') {
        if (!Object.hasOwn(ZONE_ACOUSTICS, task.zone) || this._irBuffers.has(task.zone)) {
          this._warmupQueue.shift();
          continue;
        }
        if (!task.gen) {
          task.gen = createZoneIRGenerator(ZONE_ACOUSTICS[task.zone], ctx.sampleRate, assignZoneSeed(task.zone));
        }
        const ir = task.gen.step(ZONE_IR_CHUNK_SAMPLES);
        if (ir) {
          this._warmupQueue.shift();
          const buf = ctx.createBuffer(2, ir.left.length, ctx.sampleRate);
          buf.getChannelData(0).set(ir.left);
          buf.getChannelData(1).set(ir.right);
          this._irBuffers.set(task.zone, buf);
          if (this._activeReverbZone === task.zone) {
            this._attachReverbZone(task.zone, buf, ctx.currentTime);
          }
        }
        return true;
      }
      this._warmupQueue.shift();
    }
    return false;
  }

  _runPcmWarmupSlice(deadline) {
    const hasDeadline = typeof deadline?.timeRemaining === 'function';
    const didTimeout = Boolean(deadline?.didTimeout);
    const initialRemaining = hasDeadline ? deadline.timeRemaining() : PCM_WARMUP_BUDGET_MS;
    if (hasDeadline && !didTimeout && initialRemaining < 1) {
      this._schedulePcmWarmup();
      return;
    }
    const effectiveBudget = hasDeadline && !didTimeout
      ? Math.min(PCM_WARMUP_BUDGET_MS, Math.max(1, initialRemaining - 1))
      : PCM_WARMUP_BUDGET_MS;

    const sliceStart = performance.now();
    let units = 0;
    while (this._warmupQueue.length > 0) {
      if (units > 0) {
        const elapsed = performance.now() - sliceStart;
        if (elapsed >= effectiveBudget) break;
        if (hasDeadline && !didTimeout && deadline.timeRemaining() <= 1) break;
      }
      const unitStart = performance.now();
      const ran = this._stepPcmWarmupUnit();
      if (!ran) break;
      units++;
      const unitMs = performance.now() - unitStart;
      const elapsed = performance.now() - sliceStart;
      if (elapsed + Math.max(unitMs, 1.5) > effectiveBudget) break;
    }

    if (this._warmupQueue.length > 0) {
      this._schedulePcmWarmup();
    }
  }

  _schedulePcmWarmup() {
    if (this._warmupHandle || !this._warmupQueue.length) return;
    const ctx = this.ctx;
    if (!ctx || this.disabled || ctx.state === 'closed') return;
    const gen = this._warmupGen;
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback((deadline) => {
        if (this._warmupHandle?.id === id) this._warmupHandle = null;
        if (gen !== this._warmupGen || this.disabled || this.ctx !== ctx || ctx.state === 'closed') return;
        this._runPcmWarmupSlice(deadline);
      }, { timeout: PCM_WARMUP_IDLE_TIMEOUT_MS });
      this._warmupHandle = { type: 'ric', id };
    } else if (typeof setTimeout === 'function') {
      const id = setTimeout(() => {
        if (this._warmupHandle?.id === id) this._warmupHandle = null;
        if (gen !== this._warmupGen || this.disabled || this.ctx !== ctx || ctx.state === 'closed') return;
        this._runPcmWarmupSlice(null);
      }, 0);
      id?.unref?.();
      this._warmupHandle = { type: 'timer', id };
    }
  }

  _buildGraph(ctx, master, noise) {
    // --- Station room tone (bay / hallway / pod / airlock)
    const stationBus = ctx.createGain();
    stationBus.gain.value = 0;
    stationBus.connect(this.mix.ambience);

    const stationFilter = ctx.createBiquadFilter();
    stationFilter.type = 'lowpass';
    stationFilter.frequency.value = STATION_ZONES.bay.freq;
    stationFilter.Q.value = 0.7;
    stationFilter.connect(stationBus);

    const stNoise = loopNoise(ctx, noise.pink, 0.2);
    const stNoiseGain = ctx.createGain();
    stNoiseGain.gain.value = 0.2;
    stNoise.connect(stNoiseGain).connect(stationFilter);

    const stHum1 = ctx.createOscillator();
    stHum1.type = 'sine';
    stHum1.frequency.value = 58;
    const stHum1Gain = ctx.createGain();
    stHum1Gain.gain.value = 0.048;
    stHum1.connect(stHum1Gain).connect(stationFilter);
    stHum1.start();

    const stHum2 = ctx.createOscillator();
    stHum2.type = 'triangle';
    stHum2.frequency.value = 116;
    const stHum2Gain = ctx.createGain();
    stHum2Gain.gain.value = 0.015;
    stHum2.connect(stHum2Gain).connect(stationFilter);
    stHum2.start();

    const stBuzz = ctx.createOscillator();
    stBuzz.type = 'sawtooth';
    stBuzz.frequency.value = 120;
    const stBuzzFilter = ctx.createBiquadFilter();
    stBuzzFilter.type = 'bandpass';
    stBuzzFilter.frequency.value = 360;
    stBuzzFilter.Q.value = 3.0;
    const stBuzzGain = ctx.createGain();
    stBuzzGain.gain.value = STATION_ZONES.bay.buzz;
    stBuzz.connect(stBuzzFilter).connect(stBuzzGain).connect(stationBus);
    stBuzz.start();

    const stLfo = ctx.createOscillator();
    stLfo.type = 'sine';
    stLfo.frequency.value = 0.11;
    const stLfoGain = ctx.createGain();
    stLfoGain.gain.value = 30;
    stLfo.connect(stLfoGain).connect(stationFilter.frequency);
    stLfo.start();

    // --- Serath wind (outdoors)
    const windBus = ctx.createGain();
    windBus.gain.value = 0;
    windBus.connect(this.mix.ambience);

    const windNoise = loopNoise(ctx, noise.pink, 1.3);
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 280;
    windFilter.Q.value = 1.6;
    const windGustGain = ctx.createGain();
    windGustGain.gain.value = 0.42;
    windNoise.connect(windFilter).connect(windGustGain).connect(windBus);

    const windLfoF = ctx.createOscillator();
    windLfoF.type = 'sine';
    windLfoF.frequency.value = 0.13;
    const windLfoFGain = ctx.createGain();
    windLfoFGain.gain.value = 110;
    windLfoF.connect(windLfoFGain).connect(windFilter.frequency);
    windLfoF.start();

    const windLfoG = ctx.createOscillator();
    windLfoG.type = 'sine';
    windLfoG.frequency.value = 0.19;
    const windLfoGGain = ctx.createGain();
    windLfoGGain.gain.value = 0.14;
    windLfoG.connect(windLfoGGain).connect(windGustGain.gain);
    windLfoG.start();

    const windHighNoise = loopNoise(ctx, noise.white, 0.7);
    const windHighFilter = ctx.createBiquadFilter();
    windHighFilter.type = 'bandpass';
    windHighFilter.frequency.value = 820;
    windHighFilter.Q.value = 2.8;
    const windHighGain = ctx.createGain();
    windHighGain.gain.value = 0.055;
    windHighNoise.connect(windHighFilter).connect(windHighGain).connect(windBus);

    const windHighLfo = ctx.createOscillator();
    windHighLfo.type = 'sine';
    windHighLfo.frequency.value = 0.085;
    const windHighLfoGain = ctx.createGain();
    windHighLfoGain.gain.value = 180;
    windHighLfo.connect(windHighLfoGain).connect(windHighFilter.frequency);
    windHighLfo.start();

    // --- Shuttle cabin hum (cabin / cockpit / space)
    const cabinBus = ctx.createGain();
    cabinBus.gain.value = 0;
    cabinBus.connect(this.mix.ambience);

    const cabinFilter = ctx.createBiquadFilter();
    cabinFilter.type = 'lowpass';
    cabinFilter.frequency.value = 260;
    cabinFilter.Q.value = 0.9;
    cabinFilter.connect(cabinBus);

    const cabNoise = loopNoise(ctx, noise.pink, 2.4);
    const cabNoiseGain = ctx.createGain();
    cabNoiseGain.gain.value = 0.15;
    cabNoise.connect(cabNoiseGain).connect(cabinFilter);

    const cabOsc1 = ctx.createOscillator();
    cabOsc1.type = 'sine';
    cabOsc1.frequency.value = 74;
    const cabOsc1Gain = ctx.createGain();
    cabOsc1Gain.gain.value = 0.042;
    cabOsc1.connect(cabOsc1Gain).connect(cabinFilter);
    cabOsc1.start();

    const cabOsc2 = ctx.createOscillator();
    cabOsc2.type = 'triangle';
    cabOsc2.frequency.value = 148;
    const cabOsc2Gain = ctx.createGain();
    cabOsc2Gain.gain.value = 0.014;
    cabOsc2.connect(cabOsc2Gain).connect(cabinFilter);
    cabOsc2.start();

    const cabLfo = ctx.createOscillator();
    cabLfo.type = 'sine';
    cabLfo.frequency.value = 0.23;
    const cabLfoGain = ctx.createGain();
    cabLfoGain.gain.value = 24;
    cabLfo.connect(cabLfoGain).connect(cabinFilter.frequency);
    cabLfo.start();

    // --- Rover motor (two detuned saw oscillators + filtered noise)
    const roverBus = ctx.createGain();
    roverBus.gain.value = 0;
    roverBus.connect(this.mix.effects);

    const roverFilter = ctx.createBiquadFilter();
    roverFilter.type = 'lowpass';
    roverFilter.frequency.value = 240;
    roverFilter.Q.value = 1.4;
    roverFilter.connect(roverBus);

    const roverOscGain = ctx.createGain();
    roverOscGain.gain.value = 0.14;
    roverOscGain.connect(roverFilter);

    const roverOsc1 = ctx.createOscillator();
    roverOsc1.type = 'sawtooth';
    roverOsc1.frequency.value = 44;
    roverOsc1.connect(roverOscGain);
    roverOsc1.start();

    const roverOsc2 = ctx.createOscillator();
    roverOsc2.type = 'sawtooth';
    roverOsc2.frequency.value = 44;
    roverOsc2.detune.value = 14;
    roverOsc2.connect(roverOscGain);
    roverOsc2.start();

    const roverNoise = loopNoise(ctx, noise.pink, 0.9);
    const roverNoiseFilter = ctx.createBiquadFilter();
    roverNoiseFilter.type = 'bandpass';
    roverNoiseFilter.frequency.value = 300;
    roverNoiseFilter.Q.value = 1.2;
    const roverNoiseGain = ctx.createGain();
    roverNoiseGain.gain.value = 0.12;
    roverNoise.connect(roverNoiseFilter).connect(roverNoiseGain).connect(roverBus);

    // --- Shuttle thruster roar (filtered noise + high-pass that thins in space)
    const thrusterBus = ctx.createGain();
    thrusterBus.gain.value = 0;
    thrusterBus.connect(this.mix.effects);

    const thrusterHP = ctx.createBiquadFilter();
    thrusterHP.type = 'highpass';
    thrusterHP.frequency.value = 40;
    thrusterHP.Q.value = 0.8;
    thrusterHP.connect(thrusterBus);

    const thrusterLP = ctx.createBiquadFilter();
    thrusterLP.type = 'lowpass';
    thrusterLP.frequency.value = 360;
    thrusterLP.Q.value = 1.0;
    thrusterLP.connect(thrusterHP);

    const thrustPink = loopNoise(ctx, noise.pink, 1.8);
    const thrustPinkGain = ctx.createGain();
    thrustPinkGain.gain.value = 0.7;
    thrustPink.connect(thrustPinkGain).connect(thrusterLP);

    const thrustWhite = loopNoise(ctx, noise.white, 2.9);
    const thrustWhiteGain = ctx.createGain();
    thrustWhiteGain.gain.value = 0.25;
    thrustWhite.connect(thrustWhiteGain).connect(thrusterLP);

    // --- EVA thruster pack (low rumble + filtered hiss; fades in with thrust)
    const evaBus = ctx.createGain();
    evaBus.gain.value = 0;
    evaBus.connect(this.mix.effects);

    const evaFilter = ctx.createBiquadFilter();
    evaFilter.type = 'bandpass';
    evaFilter.frequency.value = 760;
    evaFilter.Q.value = 0.9;
    evaFilter.connect(evaBus);

    const evaNoise = loopNoise(ctx, noise.pink, 3.1);
    const evaNoiseGain = ctx.createGain();
    evaNoiseGain.gain.value = 0.55;
    evaNoise.connect(evaNoiseGain).connect(evaFilter);

    const evaHiss = loopNoise(ctx, noise.white, 3.6);
    const evaHissFilter = ctx.createBiquadFilter();
    evaHissFilter.type = 'highpass';
    evaHissFilter.frequency.value = 1400;
    const evaHissGain = ctx.createGain();
    evaHissGain.gain.value = 0.12;
    evaHiss.connect(evaHissFilter).connect(evaHissGain).connect(evaBus);

    const evaRumble = ctx.createOscillator();
    evaRumble.type = 'sine';
    evaRumble.frequency.value = 52;
    const evaRumbleGain = ctx.createGain();
    evaRumbleGain.gain.value = 0.028;
    evaRumble.connect(evaRumbleGain).connect(evaBus);
    evaRumble.start();

    // --- EVA suit interior: a quiet, warm "inside the suit" bed (filtered noise
    // + low hum + a slow filter sway). Replaces the space-flight cabin hum in the
    // spacewalk so the suit reads as isolated from the open vacuum.
    const suitBus = ctx.createGain();
    suitBus.gain.value = 0;
    suitBus.connect(this.mix.ambience);
    const suitFilter = ctx.createBiquadFilter();
    suitFilter.type = 'lowpass';
    suitFilter.frequency.value = 170;
    suitFilter.Q.value = 0.8;
    suitFilter.connect(suitBus);
    const suitNoise = loopNoise(ctx, noise.pink, 2.9);
    const suitNoiseGain = ctx.createGain();
    suitNoiseGain.gain.value = 0.16;
    suitNoise.connect(suitNoiseGain).connect(suitFilter);
    const suitHum = ctx.createOscillator();
    suitHum.type = 'sine';
    suitHum.frequency.value = 46;
    const suitHumGain = ctx.createGain();
    suitHumGain.gain.value = 0.045;
    suitHum.connect(suitHumGain).connect(suitFilter);
    suitHum.start();
    const suitLfo = ctx.createOscillator();
    suitLfo.type = 'sine';
    suitLfo.frequency.value = 0.17;
    const suitLfoGain = ctx.createGain();
    suitLfoGain.gain.value = 36;
    suitLfo.connect(suitLfoGain).connect(suitFilter.frequency);
    suitLfo.start();

    // --- 2-slot A/B convolution reverb pool (footsteps, doors, one-shots only; ambient beds stay dry)
    const reverbSend = ctx.createGain();
    // The effects send follows its fader. Only spatial ambient voices
    // use the separate wet input, at the same level as their dry bus.
    this.mix.effects.connect(reverbSend);
    this._ambientSend = ctx.createGain();
    this._ambientSend.connect(reverbSend);
    const reverbPool = [];
    for (let i = 0; i < 2; i++) {
      const send = ctx.createGain();
      send.gain.value = 0;
      const conv = ctx.createConvolver();
      // Equivalent to ConvolverNode({ disableNormalization: true }): preserve our equal-energy IR scaling.
      conv.normalize = false;

      reverbSend.connect(send);
      send.connect(conv);
      conv.connect(master);
      reverbPool.push({ zone: null, send, conv, mix: 0 });
    }
    this._reverbPool = reverbPool;
    this._activeReverbZone = null;

    // Core drone, crystal, orbit, sky shimmers and landmark hums are lazy
    // ambient voices (src/ambientVoices.js): update() builds each one only
    // while it is audible and retires it once silent.

    // --- Generative Space-Ambient Pad Synthesizer (subtle, adaptive, toggleable)
    const musicBus = ctx.createGain();
    musicBus.gain.value = 0;
    musicBus.connect(this.mix.music);
    const musicFilter = ctx.createBiquadFilter();
    musicFilter.type = 'lowpass';
    musicFilter.frequency.value = 620;
    musicFilter.Q.value = 0.7;
    musicFilter.connect(musicBus);

    const padVoices = [220, 277.18, 329.63, 440].map((hz, i) => {
      const o = ctx.createOscillator();
      o.type = i % 2 === 0 ? 'sine' : 'triangle';
      o.frequency.value = hz;
      o.detune.value = (i - 1.5) * 4.5;
      const g = ctx.createGain();
      g.gain.value = i === 0 ? 0.28 : 0.16;
      o.connect(g).connect(musicFilter);
      o.start();
      return o;
    });
    const musicLfo = ctx.createOscillator();
    musicLfo.type = 'sine';
    musicLfo.frequency.value = 0.06;
    const musicLfoGain = ctx.createGain();
    musicLfoGain.gain.value = 210;
    musicLfo.connect(musicLfoGain).connect(musicFilter.frequency);
    musicLfo.start();

    return {
      stationBus, stationFilter, stBuzzGain,
      windBus, windFilter,
      cabinBus,
      suitBus, suitFilter,
      roverBus, roverFilter, roverOsc1, roverOsc2, roverNoiseFilter, roverNoiseGain,
      thrusterBus, thrusterLP, thrusterHP,
      evaBus, evaFilter, evaHissFilter, evaRumble,
      musicBus, musicFilter, padVoices,
    };
  }

  // Glides a lazy ambient voice to `target`, building it while the target is
  // audible. Returns the live voice for the caller to retune (its `fresh` flag
  // holds until the next call), or null while silent. A silent voice is
  // retired (every node stopped and disconnected) once past its grace period.
  _driveVoice(def, target, now) {
    const ambientVoices = this._getAmbientVoices();
    if (!ambientVoices) return null;
    let v = this._voices.get(def.id);
    if (target > def.threshold) {
      if (v) v.fresh = false;
      else {
        v = ambientVoices.createAmbientVoice(this.ctx, def, { out: this.mix.ambience, reverb: this._ambientSend, noise: this._noise });
        this._voices.set(def.id, v);
      }
      v.silentSince = null;
      if (v.gainTarget === undefined || v.gainTc !== def.gainTc || Math.abs(target - v.gainTarget) > PARAM_TARGET_EPS) {
        v.gainTarget = target;
        v.gainTc = def.gainTc;
        v.bus.gain.setTargetAtTime(target, now, def.gainTc); // always glide: a jump would click
      }
      return v;
    }
    if (v) this._silenceVoice(v, now, def.gainTc);
    return null;
  }

  _silenceVoice(v, now, tc) {
    const ambientVoices = this._getAmbientVoices();
    if (v.gainTarget !== 0 || v.gainTc !== tc) {
      v.gainTarget = 0;
      v.gainTc = tc;
      v.bus.gain.setTargetAtTime(0, now, tc);
    }
    if (v.silentSince === null) v.silentSince = now;
    else if (ambientVoices && now - v.silentSince >= Math.max(ambientVoices.VOICE_GRACE_SEC, v.def.gainTc * 6)) {
      ambientVoices.retireAmbientVoice(v);
      this._voices.delete(v.def.id);
    }
  }

  // Bounds concurrent retiring (fading-out) non-comet dusk sky voices during rapid
  // camera pans by evicting the oldest-silenced (furthest-faded) voices first.
  _pruneRetiringSkyVoices(limit) {
    const ambientVoices = this._getAmbientVoices();
    if (!ambientVoices) return;
    let retiring = 0;
    for (const v of this._voices.values()) {
      if (v.def.kind === 'sky' && v.def.id !== 'comet' && v.silentSince !== null) retiring++;
    }
    while (retiring > limit) {
      let oldest = null;
      for (const v of this._voices.values()) {
        if (v.def.kind === 'sky' && v.def.id !== 'comet' && v.silentSince !== null) {
          if (!oldest || v.silentSince < oldest.silentSince) oldest = v;
        }
      }
      if (!oldest) break;
      ambientVoices.retireAmbientVoice(oldest);
      this._voices.delete(oldest.def.id);
      retiring--;
    }
  }

  // Live Web Audio sources: the static beds plus whichever lazy voices are
  // currently built. Used by the playthrough to bound idle DSP.
  ambientStats() {
    let oscillators = this._bedCounts.oscillators;
    let panners = this._bedCounts.panners;
    for (const v of this._voices.values()) {
      oscillators += v.oscillators;
      if (v.panner) panners++;
    }
    return { oscillators, panners, voices: [...this._voices.keys()] };
  }

  _setTarget(param, target, now, tc) {
    if (!param) return;
    const prev = this._paramTargets.get(param);
    if (prev !== undefined && Math.abs(target - prev) <= PARAM_TARGET_EPS && (target !== 0 || prev === 0)) {
      return;
    }
    this._paramTargets.set(param, target);
    param.setTargetAtTime(target, now, tc);
  }

  // The expedition loop stops on the title and during Sky Run. Fade its
  // continuous beds until the next world update restores their levels.
  fadeWorld() {
    if (!this._nodes || !this.ctx) return;
    const now = this.ctx.currentTime;
    for (const [name, node] of Object.entries(this._nodes)) {
      if (name.endsWith('Bus') && node.gain) this._setTarget(node.gain, 0, now, .08);
    }
    this.soundscape.finishFrame(true);
    if (this._rideBus) {
      this._rideBus.gain.setTargetAtTime(0, now, .04);
      this._rideBus = null;
    }
    if (this._reverbPool) {
      for (let i = 0; i < this._reverbPool.length; i++) {
        const slot = this._reverbPool[i];
        slot.mix = 0;
        slot.send.gain.setTargetAtTime(0, now, .04);
      }
      this._activeReverbZone = null;
    }
    // Lazy ambient voices fade too; a later update() retires them once silent.
    for (const v of this._voices.values()) this._silenceVoice(v, now, .08);
  }

  _syncContextState() {
    if (!this.ctx || this.disabled) return;
    const hidden = typeof document !== 'undefined' && document.hidden;
    if (this.muted || hidden || !this.unlocked) {
      if (this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
    } else if (this.ctx.state !== 'running' && this.ctx.state !== 'closed') { // iOS adds 'interrupted' after a call or lock
      this.ctx.resume().catch(() => {});
    }
  }

  ensureTablesLoaded() {
    const p = this._loadTablesRaw();
    if (this._activeTablesAttempt !== p) {
      this._activeTablesAttempt = p;
      p.then(() => {
        if (this._activeTablesAttempt === p) this._activeTablesAttempt = null;
        const hadError = Boolean(this.tablesError || this._tablesFailureNotified);
        this.tablesError = null;
        this._tablesFailureNotified = false;
        if (hadError) this._onTablesError?.(null);
      }, (err) => {
        if (this._activeTablesAttempt === p) this._activeTablesAttempt = null;
        if (this.tablesLoaded) return;
        this.tablesError = err?.message || 'Audio cues could not load';
        if (!this._tablesFailureNotified) {
          this._tablesFailureNotified = true;
          console.warn('Audio cue/ambient tables failed to load:', err);
          this._onTablesError?.(this.tablesError, err);
        }
      });
    }
    return p;
  }

  unlock() {
    if (this.disabled) return;
    // iOS mutes Web Audio with the ring switch unless the page asks to play media.
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* unsupported */ }
    if (!this._init()) return;
    this.unlocked = true;
    this._syncContextState();
    if (!this.tablesLoaded) {
      void this.ensureTablesLoaded().catch(() => {});
    }
  }

  setVolume(v) {
    this.volume = clamp(Number(v) || 0, 0, 1);
    if (this.ctx && this.master && !this.muted) {
      this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, now, 0.02);
    this._syncContextState();
  }

  setLevel(key, value) {
    if (!Object.hasOwn(this.levels, key)) return;
    const level = this.levels[key] = clamp(Number(value) || 0, 0, 1);
    if (!this.mix) return;
    const channel = key.slice(0, -'Level'.length);
    const target = channel === 'music' && !this.musicEnabled ? 0 : level;
    this.mix[channel].gain.setTargetAtTime(target, this.ctx.currentTime, .02);
    if (channel === 'ambience') this._ambientSend.gain.setTargetAtTime(level, this.ctx.currentTime, .02);
  }

  setMusic(on) {
    this.musicEnabled = Boolean(on);
    this.setLevel('musicLevel', this.levels.musicLevel);
  }

  get wantsMusic() { return this.musicEnabled && this.levels.musicLevel > 0; }

  updateArcade(mode, run, countdown) {
    if (this.disabled || this.muted || this.ctx?.state !== 'running') return false;
    return this.soundscape.arcade(mode, run, countdown, this.wantsMusic);
  }

  playEffect(name, level, rate = 1) {
    if (this.disabled || this.muted || this.ctx?.state !== 'running') return false;
    return this.soundscape.shot(name, level, rate);
  }

  // Arm/disarm the Harmonic Dawn pad reshape. The chord snaps on the very next
  // update() (the breathing timer is zeroed), so the aurora is audibly awake
  // the moment it ignites.
  setFinale(active, { restored = false } = {}) {
    this.finaleActive = Boolean(active);
    // The finale flag persists forever. Give the original crystal pad
    // the spotlight for the event, then return to scoring the journey.
    this._finaleUntil = active && !restored ? (this.ctx?.currentTime ?? 0) + 32 : 0;
    this._musicStep = 0;
    if (this.finaleActive) this._musicNextAt = 0;
    else this.finalePad = null;
  }

  _updateListener(camera, now) {
    if (!camera || !this.ctx) return;
    const m = camera.matrixWorld?.elements;
    if (!m) return;
    this._listenerPos = m;
    const listener = this.ctx.listener;
    const px = m[12], py = m[13], pz = m[14];
    const pos = this._listenerPosCache;
    if (
      !pos
      || Math.abs(px - pos[0]) > LISTENER_POS_EPS
      || Math.abs(py - pos[1]) > LISTENER_POS_EPS
      || Math.abs(pz - pos[2]) > LISTENER_POS_EPS
    ) {
      if (pos) {
        pos[0] = px; pos[1] = py; pos[2] = pz;
      } else {
        this._listenerPosCache = [px, py, pz];
      }
      setNodePos(listener, px, py, pz, now);
    }
    const m4 = m[4], m5 = m[5], m6 = m[6];
    const m8 = m[8], m9 = m[9], m10 = m[10];
    const ori = this._listenerOriCache;
    if (
      !ori
      || Math.abs(m4 - ori[0]) > LISTENER_ORI_EPS
      || Math.abs(m5 - ori[1]) > LISTENER_ORI_EPS
      || Math.abs(m6 - ori[2]) > LISTENER_ORI_EPS
      || Math.abs(m8 - ori[3]) > LISTENER_ORI_EPS
      || Math.abs(m9 - ori[4]) > LISTENER_ORI_EPS
      || Math.abs(m10 - ori[5]) > LISTENER_ORI_EPS
    ) {
      if (ori) {
        ori[0] = m4; ori[1] = m5; ori[2] = m6;
        ori[3] = m8; ori[4] = m9; ori[5] = m10;
      } else {
        this._listenerOriCache = [m4, m5, m6, m8, m9, m10];
      }
      let fx = -m8, fy = -m9, fz = -m10;
      const fl = Math.hypot(fx, fy, fz) || 1;
      fx /= fl; fy /= fl; fz /= fl;
      let ux = m4, uy = m5, uz = m6;
      const ul = Math.hypot(ux, uy, uz) || 1;
      ux /= ul; uy /= ul; uz /= ul;
      setListenerOrientation(listener, fx, fy, fz, ux, uy, uz, now);
    }
  }

  update(opts = {}) {
    const {
      zone = 'bay', camera, rover, speeder = null, shuttle, spaceMix = 0, coreMode = 'CRUISE',
      aboard = false, evaThrust = 0, crystal = null, paused = false,
      combat = 0, boss = false, bossPhase = 0, overclock = 0, flow = 0, reflex = 0, stormIntensity = 0, sheltered = false,
      styleRank = 0, lastStand = 0,
      maxRetiringSkyVoices,
    } = opts;
    if (this.disabled || !this.ctx || !this.unlocked || !this._nodes) return;
    if (this.muted || this.ctx.state !== 'running') {
      if (shuttle) this._lastLanded = shuttle.landed;
      return;
    }

    const now = this.ctx.currentTime;
    const dt = this._lastTime ? clamp(now - this._lastTime, 0, 0.1) : 1 / 60;
    this._lastTime = now;
    const n = this._nodes;
    const isPaused = Boolean(paused);
    const ambientDuck = isPaused ? 0.25 : 1;
    const musicDuck = isPaused ? 0.25 : 1;

    this._updateListener(camera, now);

    // --- Ambient bed selection & equal-power crossfade (~0.5 s)
    const inStation = zone in STATION_ZONES;
    const inCabin = zone === 'cabin' || zone === 'cockpit' || zone === 'space';
    const inSuit = zone === 'eva';
    const flying = Boolean(shuttle && !shuttle.landed && (zone === 'cockpit' || zone === 'space'));
    const targets = {
      station: inStation ? 1 : 0,
      wind: zone === 'outdoors' || zone === 'miningCamp' ? 1 : (flying ? (shuttle.cockpit ? 0.35 : 0.85) : 0),
      cabin: inCabin ? 1 : 0,
      suit: inSuit ? 1 : 0,
    };

    const step = dt / FADE_SEC;
    for (const key of ['station', 'wind', 'cabin', 'suit']) {
      const target = targets[key];
      const cur = this._bedMix[key];
      this._bedMix[key] = cur < target ? Math.min(target, cur + step) : Math.max(target, cur - step);
    }

    const stCfg = STATION_ZONES[zone] || STATION_ZONES.bay;
    const stGain = Math.sin(this._bedMix.station * Math.PI * 0.5) * stCfg.level * ambientDuck;
    this._setTarget(n.stationBus.gain, stGain, now, 0.03);
    this._setTarget(n.stationFilter.frequency, stCfg.freq, now, 0.18);
    this._setTarget(n.stBuzzGain.gain, stCfg.buzz, now, 0.18);

    const alt = Math.max(0, camera?.position?.y ?? 0);
    const altBoost = 1 + clamp(alt / 200, 0, 1) * 0.7;
    const atmo = clamp(1 - spaceMix, 0, 1);
    const windGain = Math.sin(this._bedMix.wind * Math.PI * 0.5) * 0.65 * altBoost * atmo * ambientDuck;
    this._setTarget(n.windBus.gain, windGain * (1 + .55 * (opts.gust ?? 0)), now, 0.04);
    this._setTarget(n.windFilter.frequency, 260 + clamp(alt / 250, 0, 1) * 180, now, 0.15);

    const cabinLevel = zone === 'space' ? 0.48 : 0.55;
    const cabinGain = Math.sin(this._bedMix.cabin * Math.PI * 0.5) * cabinLevel * ambientDuck;
    this._setTarget(n.cabinBus.gain, cabinGain, now, 0.03);

    // --- Suit interior bed: quiet and warm, replacing the space-flight cabin hum
    const suitGain = Math.sin(this._bedMix.suit * Math.PI * 0.5) * 0.34 * ambientDuck;
    this._setTarget(n.suitBus?.gain, suitGain, now, 0.04);

    // --- 2-slot reverb pool crossfade (~0.3 s); outdoors & space fade both slots to 0 (dry)
    if (this._reverbPool) {
      const pool = this._reverbPool;
      const targetZone = Object.hasOwn(ZONE_ACOUSTICS, zone) ? zone : null;
      if (targetZone !== this._activeReverbZone) {
        this._activeReverbZone = targetZone;
      }
      if (targetZone !== null && pool[0].zone !== targetZone && pool[1].zone !== targetZone) {
        const buf = this._irBuffers.get(targetZone);
        if (buf) {
          this._attachReverbZone(targetZone, buf, now);
        } else {
          this._prioritizeZoneIR(targetZone);
        }
      }
      const rStep = dt / REVERB_FADE_SEC;
      for (let i = 0; i < 2; i++) {
        const slot = pool[i];
        const target = slot.zone !== null && slot.zone === targetZone ? 1 : 0;
        if (slot.mix !== target) {
          slot.mix = slot.mix < target ? Math.min(target, slot.mix + rStep) : Math.max(target, slot.mix - rStep);
          const wet = Math.sin(slot.mix * Math.PI * 0.5) * REVERB_WET_GAIN;
          slot.send.gain.setTargetAtTime(wet, now, 0.02);
        }
      }
    }

    // --- Rover motor (reacts to turbo boost, powerslide drift & airtime)
    const speed = rover ? Math.abs(rover.speed) : 0;
    const throttle = rover ? Math.abs(rover.throttle || 0) : 0;
    const boosting = Boolean(rover && (rover.boosting || (rover.surgeTimer ?? 0) > 0));
    const drifting = Boolean(rover?.drifting);
    const airborne = Boolean(rover?.airborne);
    const parked = speed < 0.08 && throttle < 0.01 && !boosting && !airborne;
    const rFreq = 44 + speed * 4.2 + (boosting ? 26 : 0) + (airborne ? 10 : 0);
    this._setTarget(n.roverOsc1.frequency, rFreq, now, 0.04);
    this._setTarget(n.roverOsc2.frequency, rFreq * (boosting ? 1.03 : 1), now, 0.04);
    this._setTarget(n.roverFilter.frequency, 220 + speed * 45 + throttle * 140 + (boosting ? 420 : 0), now, 0.05);
    this._setTarget(n.roverNoiseFilter.frequency, 280 + speed * 28 + (drifting ? 620 : 0) + (boosting ? 240 : 0), now, 0.05);
    this._setTarget(n.roverNoiseGain.gain, airborne ? 0.03 : drifting ? 0.34 : boosting ? 0.2 : 0.12, now, 0.05);
    const rGain = (isPaused || parked) ? 0 : clamp(0.12 + speed * 0.016 + throttle * 0.18 + (boosting ? 0.12 : 0) + (drifting ? 0.06 : 0), 0, 0.62);
    this._setTarget(n.roverBus.gain, rGain, now, 0.05);

    // --- Shuttle thruster + lift-off / landing cues
    if (shuttle) {
      const thrust = clamp(shuttle.thrust, 0, 1);
      const sp = clamp(shuttle.space, 0, 1);
      const landed = Boolean(shuttle.landed);
      const hot = Boolean(shuttle.boosting || (shuttle.boostTimer || 0) > 0);
      const rolling = (shuttle.rollTimer || 0) > 0;
      this._setTarget(n.thrusterLP.frequency, 240 + thrust * 1100 + (hot ? 560 : 0), now, 0.05);
      this._setTarget(n.thrusterHP.frequency, lerp(40, 420, sp) + (rolling ? 260 : 0), now, 0.08);
      const tGain = isPaused || (landed && thrust < 0.01)
        ? 0
        : (landed ? thrust * 0.48 : 0.05 + thrust * 0.45 + (hot ? 0.14 : 0)) * lerp(1, 0.65, sp);
      this._setTarget(n.thrusterBus.gain, tGain, now, 0.04);

      if (!isPaused && this._lastLanded !== null && this._lastLanded !== landed) {
        this.play(landed ? 'landing' : 'liftoff');
      }
      this._lastLanded = landed;
    }

    // --- EVA thruster pack: propulsion hiss + rumble fade in with thrust
    if (n.evaBus) {
      const t = isPaused ? 0 : clamp(evaThrust, 0, 1);
      const eGain = t <= 0.02 ? 0 : 0.035 + t * 0.33;
      this._setTarget(n.evaBus.gain, eGain, now, isPaused ? 0.05 : 0.07);
      this._setTarget(n.evaFilter.frequency, 620 + t * 620, now, 0.09);
      this._setTarget(n.evaHissFilter.frequency, 1200 + t * 900, now, 0.09);
      this._setTarget(n.evaRumble.frequency, 46 + t * 22, now, 0.1);
    }

    // --- Lazy ambient voices (loaded dynamically on unlock via src/ambientVoices.js)
    const ambientVoices = this._getAmbientVoices();
    if (ambientVoices) {
      const {
        AMBIENT_VOICE_DEFS, COMBAT_VOICE, CORE_VOICE, CRYSTAL_VOICE, MAX_RETIRING_DUSK_SKY_VOICES, ORBIT_VOICE,
        SPEEDER_VOICE, STORM_VOICE, setVoiceParam, tuneAmbientVoice,
      } = ambientVoices;

      // --- Engineering Harmonic Drive Core resonant drone (aboard only)
      {
        const coreZoneGain = !aboard ? 0 : (zone === 'engineering' ? 0.092 : zone === 'concourse' || zone === 'hangar' ? 0.035 : 0.012);
        const modeFreq = coreMode === 'OVERDRIVE' ? 82.4 : coreMode === 'STANDBY' ? 55.0 : 65.4;
        const modeMult = coreMode === 'OVERDRIVE' ? 1.35 : coreMode === 'STANDBY' ? 0.55 : 1.0;
        const v = this._driveVoice(CORE_VOICE, coreZoneGain * modeMult * ambientDuck, now);
        if (v) {
          setVoiceParam(v, v.oscs[0].frequency, modeFreq, now, 0.35);
          setVoiceParam(v, v.oscs[1].frequency, modeFreq * 2.0, now, 0.35);
          setVoiceParam(v, v.filter.frequency, coreMode === 'OVERDRIVE' ? 520 : 240, now, 0.35);
        }
      }

      // --- Serath crystal resonance hum: quiet spatial hum for the nearest
      // cluster, pitched to it and dimmed once scanned.
      if (crystal) {
        const d = Number.isFinite(crystal.dist) ? crystal.dist : 0;
        const closeness = clamp(1 - d / 40, 0, 1);
        const scanned = Boolean(crystal.scanned);
        const target = closeness * (scanned ? 0.42 : 1) * 0.11 * ambientDuck;
        const freq = Number.isFinite(crystal.freq) ? crystal.freq : 412;
        const v = this._driveVoice(CRYSTAL_VOICE, target, now);
        if (v) {
          setNodePos(v.panner, crystal.x ?? 0, crystal.y ?? 0, crystal.z ?? 0, now);
          setVoiceParam(v, v.oscs[0].frequency, freq, now, 0.12);
          setVoiceParam(v, v.oscs[1].frequency, freq * 0.5, now, 0.12);
        }
        this.crystalHum = { freq: Math.round(freq), gain: target, scanned, dist: d };
      } else {
        this._driveVoice(CRYSTAL_VOICE, 0, now);
        this.crystalHum = null;
      }

      // --- Sky-body shimmers and landmark hums, driven from their tables.
      const air = 1 - clamp(spaceMix, 0, 1);
      let activeNonCometSky = 0;
      for (const def of AMBIENT_VOICE_DEFS) {
        // Named params (`frost`, `horn`, ...) or a `sky` / `landmarks` map.
        const input = opts[def.id] ?? (def.kind === 'sky' ? opts.sky : opts.landmarks)?.[def.id] ?? null;
        const isSky = def.kind === 'sky';
        const dist = Number.isFinite(input?.dist) ? input.dist : Infinity;
        const x = isSky
          ? clamp(Number.isFinite(input?.fade) ? input.fade : 0, 0, 1)
          : clamp(1 - dist / def.range, 0, 1);
        const m = def.mod ? def.mod(input, now) : 0;
        const scale = def.scale ? def.scale(m) : def.mod ? m : 1;
        const target = input?.active === true ? x * def.level * scale * air * ambientDuck : 0;
        const v = this._driveVoice(def, target, now);
        if (!v) {
          this[def.hum] = null;
          continue;
        }
        if (isSky && def.id !== 'comet') activeNonCometSky++;
        if (v.panner) setNodePos(v.panner, input.x ?? 0, input.y ?? 0, input.z ?? 0, now);
        tuneAmbientVoice(v, x, m, now);
        const hum = isSky ? { gain: target, fade: x, active: true } : { gain: target, dist, active: true };
        this[def.hum] = def.report ? Object.assign(hum, def.report(input, m)) : hum;
      }
      const retireLimit = maxRetiringSkyVoices !== undefined
        ? maxRetiringSkyVoices
        : (activeNonCometSky > 0 ? MAX_RETIRING_DUSK_SKY_VOICES : Infinity);
      if (Number.isFinite(retireLimit)) {
        this._pruneRetiringSkyVoices(Math.max(0, Math.floor(retireLimit)));
      }

      // --- Orbital ambience: a low breathing star-drone that fades in with
      // depth into Serath's orbit, plus sparse distant relay pings like a far
      // survey station answering in the dark. Unlike the cabin hum (an interior)
      // and the wind bed (the atmosphere), this is the sound of deep space. It
      // plays at full weight in the open outside view, but thins to a quiet
      // presence in the cockpit — the vacuum read as a thin presence beyond the
      // canopy, never a doubling of the interior hum.
      {
        const orbitalness = clamp((spaceMix - 0.42) / 0.5, 0, 1);
        const ease = orbitalness * orbitalness * (3 - 2 * orbitalness);
        const flyingCockpit = Boolean(shuttle && !shuttle.landed && shuttle.cockpit);
        const target = ease * (aboard || inSuit || flyingCockpit ? .055 : .14) * ambientDuck;
        this._driveVoice(ORBIT_VOICE, target, now); // no retune: a fixed drone
        this.orbitHum = target > 0.004 ? { gain: target, spaceMix: clamp(spaceMix, 0, 1) } : null;

        // Sparse distant relay echo: quiet warm pulse every ~26–44 s while drifting
        // calmly in deep orbit (never interrupts active boost or dogfight flight).
        if (!isPaused) {
          this._orbitPingTimer -= dt;
          if (this._orbitPingTimer <= 0) {
            const calmDrift = !shuttle || shuttle.landed || (!shuttle.boosting && (shuttle.thrust ?? 0) < 0.35);
            if (orbitalness > 0.7 && calmDrift && !this.muted && !this.disabled && this.unlocked && this.ctx.state === 'running') {
              const scale = [329.63, 392.0, 440.0, 523.25];
              const hz = scale[Math.floor(Math.random() * scale.length)];
              this.play('orbitPing', { gain: 0.22, freq: hz });
            }
            this._orbitPingTimer = 26 + Math.random() * 18;
          }
        }
      }

      // --- Adaptive Tactical Combat & Boss Pulse (lazy voice, 0 idle cost)
      if (COMBAT_VOICE) {
        const cLevel = isPaused || !this.wantsMusic ? 0 : clamp(combat, 0, 1);
        const isBoss = Boolean(boss);
        const bPhase = isBoss ? clamp(bossPhase || 1, 1, 3) : 0;
        const ocBoost = clamp(overclock || 0, 0, 1);
        const flowBoost = clamp((flow || 0) / 5, 0, 1);
        const styleBoost = clamp((styleRank || 0) / 6, 0, 1);
        const energy = clamp(cLevel + ocBoost * 0.25 + flowBoost * 0.2 + styleBoost * 0.24 + (bPhase >= 2 ? 0.2 : 0), 0, 1.5);
        const target = cLevel > 0.04 ? Math.min(0.19, cLevel * (isBoss ? 0.135 : 0.088) * (1 + ocBoost * 0.22 + styleBoost * 0.16 + (bPhase >= 3 ? 0.18 : 0))) * musicDuck : 0;
        const v = this._driveVoice(COMBAT_VOICE, target, now);
        if (v) {
          const stepInterval = isBoss
            ? Math.max(0.56, 1.4 - (bPhase - 1) * 0.26 - ocBoost * 0.14 - styleBoost * 0.18)
            : Math.max(0.68, 2.1 - flowBoost * 0.55 - ocBoost * 0.3 - styleBoost * 0.42);
          if (now >= this._combatNextAt) {
            this._combatNextAt = now + stepInterval;
            const roots = isBoss
              ? (bPhase >= 3 ? [65.41, 73.42, 82.41, 61.74] : [61.74, 65.41, 73.42, 55.0])
              : styleRank >= 4
                ? [55.0, 65.41, 73.42, 82.41]
                : [55.0, 65.41, 49.0, 55.0];
            const root = roots[this._combatStep % roots.length];
            const arpMul = styleRank >= 5 ? [2.0, 2.5, 3.0, 4.0][this._combatStep % 4] : (styleRank >= 3 ? [2.0, 2.5, 3.0, 2.5][this._combatStep % 4] : (isBoss ? (bPhase >= 2 ? 3.5 : 3.0) : 2.0 + flowBoost * 0.5));
            this._combatStep = (this._combatStep + 1) % roots.length;
            setVoiceParam(v, v.oscs[0].frequency, root, now, 0.12);
            setVoiceParam(v, v.oscs[1].frequency, root * (ocBoost > 0.2 || styleRank >= 4 ? 2.0 : 1.5), now, 0.12);
            setVoiceParam(v, v.oscs[2].frequency, root * arpMul, now, 0.10);
          }
          const rf = clamp(reflex, 0, 1);
          setVoiceParam(v, v.filter.frequency, ((isBoss ? 480 : 290) + energy * (isBoss ? 290 : 185)) * (1 - rf * 0.55), now, 0.14);
          if (v.lfo) {
            setVoiceParam(v, v.lfo.frequency, ((isBoss ? 3.2 + bPhase * 0.8 : 2.2 + flowBoost * 1.6 + styleBoost * 2.2) + ocBoost * 1.8) * (1 - rf * 0.45), now, 0.14);
          }
          this.combatHum = { gain: target, intensity: cLevel, boss: isBoss, bossPhase: bPhase, overclock: ocBoost, flow: flow || 0, styleRank: styleRank || 0, reflex: rf };
        } else {
          this.combatHum = null;
        }
      }

      // --- Crystal Storm Rain-Sheet & Ion-Crackle Bed (lazy voice, shelter-muffled)
      if (STORM_VOICE) {
        const sLevel = isPaused || aboard ? 0 : clamp(stormIntensity, 0, 1);
        const airNow = 1 - clamp(spaceMix, 0, 1);
        const isSheltered = Boolean(sheltered);
        const target = sLevel > 0.02 && airNow > 0.05
          ? sLevel * (isSheltered ? 0.14 : 0.34) * airNow * ambientDuck
          : 0;
        const v = this._driveVoice(STORM_VOICE, target, now);
        if (v) {
          const rf = clamp(reflex, 0, 1);
          setVoiceParam(v, v.filter.frequency, (isSheltered ? 210 : 420 + sLevel * 220) * (1 - rf * 0.5), now, 0.18);
          if (v.noiseFilter) {
            setVoiceParam(v, v.noiseFilter.frequency, (isSheltered ? 420 : 1150 + sLevel * 850) * (1 - rf * 0.55), now, 0.18);
          }
          this.stormHum = { gain: target, intensity: sLevel, sheltered: isSheltered };
        } else {
          this.stormHum = null;
        }
      }

      // --- Zephyr-9 Hover Speeder Repulsor Turbine (lazy voice, 0 idle cost)
      if (SPEEDER_VOICE) {
        const mounted = Boolean(speeder?.mounted) && !isPaused;
        const spd = mounted ? Math.abs(speeder.speed || 0) : 0;
        const boosting = Boolean(mounted && (speeder.boosting || (speeder.surgeTimer ?? 0) > 0));
        const drifting = Boolean(mounted && speeder.drifting);
        const target = mounted
          ? clamp(0.085 + spd * 0.0075 + (boosting ? 0.095 : 0) + (drifting ? 0.045 : 0), 0, 0.42) * ambientDuck
          : 0;
        const v = this._driveVoice(SPEEDER_VOICE, target, now);
        if (v) {
          const baseHz = 88 + spd * 4.4 + (boosting ? 42 : 0) + (drifting ? 22 : 0);
          setVoiceParam(v, v.oscs[0].frequency, baseHz, now, 0.05);
          setVoiceParam(v, v.oscs[1].frequency, baseHz * 2.0, now, 0.05);
          setVoiceParam(v, v.oscs[2].frequency, baseHz * (boosting ? 1.52 : 1.48), now, 0.05);
          setVoiceParam(v, v.filter.frequency, 360 + spd * 32 + (boosting ? 540 : 0) + (drifting ? 280 : 0), now, 0.06);
          if (v.noiseFilter) {
            setVoiceParam(v, v.noiseFilter.frequency, 680 + spd * 44 + (drifting ? 620 : 0), now, 0.06);
          }
          this.speederHum = { gain: target, speed: spd, boosting, drifting };
        } else {
          this.speederHum = null;
        }
      }
    }

    // Cyberpunk Time-Dilation / Last Stand master low-pass muffle
    if (this._dilationFilter) {
      const rf = isPaused ? 0 : clamp(Math.max(reflex || 0, (lastStand || 0) * 0.92), 0, 1);
      const targetHz = rf > 0.02 ? Math.round(22000 * Math.pow(950 / 22000, rf)) : 22000;
      this.dilationHz = targetHz;
      this._setTarget(this._dilationFilter.frequency, targetHz, now, rf > 0.02 ? 0.08 : 0.14);
      this._setTarget(this._dilationFilter.Q, 0.85 + rf * 1.4, now, 0.1);
    }

    // Let the crystal synth and the Leviathan's own score have the stage.
    // Keep the original harmonic pad for the finale and offline fallback.
    const recorded = this.soundscape.world(opts, this.wantsMusic && now >= this._finaleUntil);
    if (n.musicBus) {
      const pad = this.wantsMusic && !opts.listening && !recorded;
      const wantMusic = pad ? (this.finaleActive ? 0.09 : 0.075) * musicDuck : 0;
      this._setTarget(n.musicBus.gain, wantMusic, now, pad ? (isPaused ? .12 : .8) : .18);
      if (this.musicEnabled && now >= this._musicNextAt) {
        // The finale keeps a tighter breathing rhythm (~6.5 s vs ~9.5 s) so the
        // aurora reads as a live spectacle, not a set piece.
        this._musicNextAt = now + (this.finaleActive ? 6.5 : 9.5);
        const chords = this.finaleActive
          ? FINALE_PAD_CHORDS
          : spaceMix > 0.5
            ? [[146.83, 220.0, 293.66, 440.0], [164.81, 246.94, 329.63, 493.88], [130.81, 196.0, 293.66, 392.0], [146.83, 220.0, 329.63, 493.88]]
            : aboard
              ? [[130.81, 196.0, 246.94, 329.63], [146.83, 220.0, 261.63, 392.0], [110.0, 164.81, 246.94, 329.63], [130.81, 196.0, 293.66, 392.0]]
              : [[174.61, 220.0, 261.63, 392.0], [146.83, 220.0, 293.66, 349.23], [130.81, 196.0, 261.63, 329.63], [164.81, 220.0, 293.66, 392.0]];
        const ch = chords[this._musicStep];
        this._musicStep = (this._musicStep + 1) % 4;
        n.padVoices.forEach((osc, idx) => osc.frequency.setTargetAtTime(ch[idx], now, 2.2));
        this.finalePad = this.finaleActive ? ch.map((hz) => Math.round(hz)) : null;
      } else if (!this.finaleActive) {
        this.finalePad = null;
      }
    }
  }

  // Plays a one-shot cue from CUES (src/cues.js), optionally HRTF-panned `at` a
  // world position. Unknown names are ignored.
  play(name, { at, ref = 2.2, gain = 1, pitch = 1, freq = null, delay = 0, frame } = {}) {
    // `ref` is the distance in metres a positioned cue carries before it fades.
    if (this.disabled || !this.ctx || !this.unlocked || this.muted || this.ctx.state !== 'running') return;
    const cues = this._getCues();
    if (!cues) return;
    const cue = Object.hasOwn(cues, name) ? cues[name] : null;
    if (!cue) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const vol = clamp(gain, 0, 2);

    const song = name === 'songNote' || name === 'songPad';
    if (song && !this.wantsMusic) return;
    const near = !at || !this._listenerPos || Math.hypot(at.x - this._listenerPos[12],
      at.y - this._listenerPos[13], at.z - this._listenerPos[14]) <= ref * 2;
    if (DUCK[name] && near && vol && this.levels.effectsLevel) {
      this.soundscape.duckUntil = Math.max(this.soundscape.duckUntil, now + DUCK[name]);
    }
    if (song && !this._rideBus) {
      this._rideBus = ctx.createGain();
      this._rideBus.connect(this.mix.music);
    }
    let dest = song ? this._rideBus : this.mix.effects;
    let panner = null;
    if (at && typeof at.x === 'number') {
      panner = ctx.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = ref;
      panner.maxDistance = Math.max(45, ref * 20);
      panner.rolloffFactor = 1.2;
      setNodePos(panner, at.x, at.y, at.z, now);
      panner.connect(dest);
      dest = panner;
    }

    const disconnectPanner = panner ? () => {
      try { panner.disconnect(); } catch { /* ignore */ }
    } : null;
    const take = RECORDINGS[name];
    if (take && this.soundscape.shot(take[0], vol * take[1], pitch * take[2], dest, disconnectPanner)) return;
    if (name === 'scan' || name === 'dock') this.playEffect('lock', .26 * vol, pitch);
    if (name === 'transit' || name === 'fastTravel') this.playEffect('rush', .28 * vol);
    const connectOut = (node) => node.connect(dest);

    const cleanup = (nodes) => {
      for (const nd of nodes) {
        try { nd.disconnect(); } catch { /* ignore */ }
      }
      disconnectPanner?.();
    };

    cue({ ctx, now, vol, pitch, freq, delay, name, frame, noise: this._noise, connectOut, cleanup });
  }

  playNote(hz, { gain = 0.55, dur = 0.85, type = 'sine' } = {}) {
    if (this.disabled || !this.ctx || !this.unlocked || this.muted || this.ctx.state !== 'running') return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(hz, now);
    const overtone = ctx.createOscillator();
    overtone.type = 'triangle';
    overtone.frequency.setValueAtTime(hz * 2, now);
    const otGain = ctx.createGain();
    otGain.gain.value = 0.18;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0008, now);
    env.gain.linearRampToValueAtTime(0.24 * gain, now + 0.018);
    env.gain.exponentialRampToValueAtTime(0.0006, now + dur);

    osc.connect(env);
    overtone.connect(otGain).connect(env);
    env.connect(this.mix.effects);
    osc.start(now);
    overtone.start(now);
    osc.stop(now + dur + 0.04);
    overtone.stop(now + dur + 0.04);
    osc.onended = () => {
      for (const nd of [osc, overtone, otGain, env]) {
        try { nd.disconnect(); } catch { /* ignore */ }
      }
    };
  }

  // Subtle low-gain critical-shield visor pulse cue.
  playVisorPulse({ critical = true, gain = 0.08 } = {}) {
    if (this.disabled || !this.ctx || !this.unlocked || this.muted || this.ctx.state !== 'running') return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    if (now - (this._lastVisorPulse ?? -99) < 0.9) return;
    this._lastVisorPulse = now;

    const vol = Math.min(0.12, Math.max(0.01, gain));
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const f0 = critical ? 520 : 440;
    const f1 = critical ? 370 : 330;
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(f1, now + 0.14);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = f0;
    filter.Q.value = 1.6;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0004, now);
    env.gain.linearRampToValueAtTime(vol, now + 0.014);
    env.gain.exponentialRampToValueAtTime(0.0004, now + 0.17);

    osc.connect(filter).connect(env).connect(this.mix.effects);
    osc.start(now);
    osc.stop(now + 0.19);
    osc.onended = () => {
      for (const nd of [osc, filter, env]) {
        try { nd.disconnect(); } catch { /* ignore */ }
      }
    };
  }

  playFootstep(surface = 'deck', kind = 'step', { hurry = false, impact = 4.4 } = {}) {
    if (this.disabled || !this.ctx || !this.unlocked || this.muted || this.ctx.state !== 'running') return;
    const bank = this._getFootstepBank(surface, kind);
    if (!bank) return;
    const list = kind === 'land' ? bank.land : bank.step;
    if (!list || !list.length) return;

    const key = `${surface}:${kind}`;
    let idx = Math.floor(Math.random() * list.length);
    if (list.length > 1 && idx === this._lastFootVariant[key]) {
      idx = (idx + 1 + Math.floor(Math.random() * (list.length - 1))) % list.length;
    }
    this._lastFootVariant[key] = idx;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = list[idx];
    const pitchRand = 0.93 + Math.random() * 0.14;
    src.playbackRate.value = pitchRand * (hurry ? 1.07 : 1.0);

    // Brightness shaping: hurry and hard landings lift upper harmonics.
    const tone = ctx.createBiquadFilter();
    tone.type = 'highshelf';
    tone.frequency.value = 1500;
    const impactScale = kind === 'land' ? clamp(impact / 5.5, 0.35, 1.35) : 1;
    tone.gain.value = kind === 'land'
      ? lerp(-2.5, 4.0, clamp((impactScale - 0.35) / 1.0, 0, 1))
      : (hurry ? 4.5 : -1.5);

    const env = ctx.createGain();
    const baseGain = kind === 'land' ? 0.36 * impactScale : (hurry ? 0.28 : 0.2);
    const level = baseGain * (0.88 + Math.random() * 0.24);
    // A physical heel under the material-specific ring and impact filter.
    const boot = (surface === 'dust' ? 4 : 0) + idx % 4;
    const recorded = this.playEffect(boot, level * 1.24, src.playbackRate.value);
    env.gain.value = level * (recorded ? .46 : 1);

    src.connect(tone).connect(env);
    env.connect(this.mix.effects);
    src.onended = () => {
      try { src.disconnect(); } catch { /* ignore */ }
      try { tone.disconnect(); } catch { /* ignore */ }
      try { env.disconnect(); } catch { /* ignore */ }
    };
    src.start(now);
  }
}

export function ensureAudioAvailable(sound, onUnavailable = null) {
  if (!sound) return true;
  if (!sound.disabled && (!sound.ctx || !sound.tablesLoaded)) sound.unlock();
  if (sound.disabled) {
    onUnavailable?.(sound.unavailableReason);
    return false;
  }
  return true;
}

export function createSoundToggle({
  sound,
  settings,
  applyMuted,
  syncUI,
  syncSkyRun,
  onUnavailable,
  flash,
} = {}) {
  return () => {
    if (!ensureAudioAvailable(sound, onUnavailable)) {
      syncSkyRun?.();
      flash?.('Audio unavailable');
      return false;
    }
    settings.muted = !settings.muted;
    applyMuted?.(settings.muted);
    syncUI?.();
    syncSkyRun?.();
    return true;
  };
}

