// Ambient voices: declarative tables for every sky shimmer and landmark hum,
// plus the factory that builds a voice's Web Audio nodes on demand. Sound
// creates a voice only while its target gain is audible and stops and
// disconnects it after it has been silent for a short grace period, so idle
// landmarks cost no audio-thread DSP.
//
// A voice is a gain bus (optionally behind an HRTF panner and into the reverb
// send) fed by a filter, a few oscillators and an optional filter LFO and
// filtered noise layer. update() drives it with a level x in 0..1 (dusk fade
// for sky bodies, closeness for landmarks) and an optional modulation m = mod():
//   target = x * level * scale(m) * (1 - spaceMix)   (scale defaults to m, or 1 without mod)
//   param  = base + x * span + m * modSpan     (each `sweep: [base, span, modSpan]`)
import { clamp } from './util.js';

const SINE = 'sine';
const TRI = 'triangle';
const SAW = 'sawtooth';

const osc = (type, freq, gain, extra = {}) => ({ type, freq, gain, ...extra });
const lowpass = (freq, q, sweep) => ({ type: 'lowpass', freq, q, sweep });
const bandpass = (freq, q, sweep) => ({ type: 'bandpass', freq, q, sweep });

// Silence before an idle voice is torn down: at least this long, and long
// enough for its gain glide to fall well below hearing (6 time constants).
export const VOICE_GRACE_SEC = 0.5;
// Gain below which a voice counts as silent (the older landmark hums use 0.001).
const AUDIBLE = 0.0005;

// --- Dusk sky-body shimmers: pan-free, derived from the sun (`fade`), and
// never distance-attenuated. Each one rises with the dusk and fades as the
// sun climbs back.
const sky = (id, level, filter, voices, lfo, extra = {}) => ({
  id, hum: `${id}Hum`, kind: 'sky', level, filter, voices, lfo,
  reverb: true, threshold: AUDIBLE, gainTc: 0.22, freqTc: 0.4, ...extra,
});

export const SKY_SHIMMER_DEFS = [
  // Lantern Dwarf: a faint high ember glimmer.
  sky('lantern', 0.035, lowpass(1650, 1.1, [1500, 320]), [
    osc(SINE, 523.25, 0.22, { sweep: [523.25, 8] }),
    osc(SINE, 783.99, 0.16, { detune: 6 }),
    osc(TRI, 261.63, 0.12),
  ], [0.11, 220]),
  // Ember Comet: a warm, slowly breathing tail.
  sky('comet', 0.030, lowpass(1250, 1.0, [1100, 420]), [
    osc(SINE, 392.0, 0.16, { sweep: [392, 9] }),
    osc(TRI, 587.33, 0.10, { detune: 5, sweep: [587.33, 14] }),
  ], [0.07, 260], { gainTc: 0.3 }),
  // Frostmere: a cold breath of the ice world, low in the east.
  sky('frost', 0.030, lowpass(2400, 0.85, [2400, 380]), [
    osc(SINE, 1046.5, 0.16, { sweep: [1046.5, 12] }),
    osc(SINE, 1568.0, 0.10, { detune: 5, sweep: [1568.0, 18] }),
    osc(TRI, 329.63, 0.10),
  ], [0.085, 320]),
  // Saltmere: a low, wide pale breath of the salt pan.
  sky('salt', 0.026, lowpass(560, 0.85, [560, 130]), [
    osc(SINE, 174.61, 0.20, { sweep: [174.61, 5] }),
    osc(SINE, 261.63, 0.13, { detune: 4, sweep: [261.63, 7] }),
    osc(TRI, 87.31, 0.12),
  ], [0.065, 95]),
  // Dunemere: a warm, dry desert-pan breath.
  sky('dune', 0.024, lowpass(420, 0.9, [420, 110]), [
    osc(SINE, 146.83, 0.20, { sweep: [146.83, 4] }),
    osc(SINE, 220.0, 0.12, { detune: 4, sweep: [220.0, 6] }),
    osc(TRI, 73.41, 0.11),
  ], [0.057, 78]),
  // Riftmere: a slow, deep ember breath of a husk lit from within.
  sky('rift', 0.022, lowpass(340, 0.85, [340, 120]), [
    osc(SINE, 92.5, 0.22, { sweep: [92.5, 3] }),
    osc(SINE, 138.6, 0.13, { detune: 5, sweep: [138.6, 5] }),
    osc(TRI, 46.25, 0.12),
  ], [0.11, 110]),
  // Tidemere: a slow lapping breath of the teal tide world.
  sky('tide', 0.024, lowpass(380, 0.85, [380, 110]), [
    osc(SINE, 65.41, 0.22, { sweep: [65.41, 4] }),
    osc(SINE, 98.0, 0.13, { detune: 5, sweep: [98.0, 6] }),
    osc(TRI, 32.7, 0.12),
  ], [0.07, 95]),
  // Shardmere: a thin, cool glass glint.
  sky('shard', 0.028, lowpass(960, 0.85, [960, 260]), [
    osc(SINE, 392.0, 0.20, { sweep: [392.0, 36] }),
    osc(TRI, 587.33, 0.11, { detune: 5, sweep: [587.33, 52] }),
    osc(SINE, 196.0, 0.09),
  ], [0.11, 80]),
  // Umbral Moon: a thin, warm-lit rim glow of the dark moonlet.
  sky('umbral', 0.020, lowpass(300, 0.9, [300, 100]), [
    osc(SINE, 110.0, 0.20, { sweep: [110.0, 4] }),
    osc(SINE, 164.81, 0.12, { detune: 6, sweep: [164.81, 7] }),
    osc(TRI, 55.0, 0.11),
  ], [0.075, 85]),
  // Ringmere: a high, bright bell of the ringed pearl world.
  sky('ringmere', 0.026, lowpass(1400, 0.95, [1400, 380]), [
    osc(SINE, 493.88, 0.19, { sweep: [493.88, 8] }),
    osc(SINE, 739.99, 0.12, { detune: 4, sweep: [739.99, 12] }),
    osc(TRI, 246.94, 0.10),
  ], [0.09, 120]),
  // Vigil: a slow heartbeat — the beacon breathes on its own rhythm.
  sky('vigil', 0.024, lowpass(320, 0.85, [320, 110, 40]), [
    osc(SINE, 98.0, 0.20, { sweep: [98.0, 5] }),
    osc(SINE, 146.83, 0.11, { detune: 6, sweep: [146.83, 6] }),
    osc(TRI, 49.0, 0.10),
  ], [0.06, 85], { mod: (_, now) => 0.62 + 0.38 * Math.sin(now * 0.62) }),
  // Aurora: a high veil shimmer across the sky.
  sky('aurora', 0.024, lowpass(1750, 0.88, [1750, 320]), [
    osc(SINE, 466.16, 0.16, { sweep: [466.16, 14] }),
    osc(SINE, 698.46, 0.10, { detune: 4, sweep: [698.46, 22] }),
    osc(TRI, 233.08, 0.09),
  ], [0.085, 130]),
  // Stormmere: a low gust drone that swells and ebbs.
  sky('stormmere', 0.026, lowpass(170, 1.05, [160, 90, 36]), [
    osc(SINE, 55.0, 0.22, { sweep: [55.0, 3.5] }),
    osc(SINE, 82.41, 0.12, { detune: 6, sweep: [82.41, 5] }),
    osc(TRI, 27.5, 0.10),
  ], [0.055, 65], {
    mod: (_, now) => 0.62 + 0.28 * Math.sin(now * 0.36) + 0.10 * Math.sin(now * 0.79 + 1.4),
  }),
  // Phasemere: a crisp, cool breath of the phased moon — the terminator
  // sliding across cold silver.
  sky('phase', 0.024, lowpass(1500, 0.9, [1500, 420]), [
    osc(SINE, 587.33, 0.17, { sweep: [587.33, 10] }),
    osc(SINE, 880.0, 0.10, { detune: 5, sweep: [880.0, 16] }),
    osc(TRI, 293.66, 0.09),
  ], [0.08, 130]),
  // Halomere: a bright, cool, glassy shimmer of the ringed world — the sky's
  // own halo light, rising with the dusk.
  sky('halo', 0.026, lowpass(1650, 0.9, [1650, 400]), [
    osc(SINE, 784.0, 0.19, { sweep: [784.0, 18] }),
    osc(SINE, 1174.66, 0.10, { detune: 5, sweep: [1174.66, 30] }),
    osc(TRI, 392.0, 0.085),
  ], [0.093, 150]),
  // Armillary: a wide, slow-building chime of the three rings — gold-tinged
  // and gently modal, rising with the dusk like the Vigil's pulse.
  sky('armillary', 0.024, lowpass(1700, 0.9, [1700, 400]), [
    osc(SINE, 659.25, 0.17, { sweep: [659.25, 12] }),
    osc(SINE, 987.77, 0.10, { detune: 5, sweep: [987.77, 18] }),
    osc(TRI, 329.63, 0.09),
  ], [0.085, 150], { mod: (_, now) => 0.64 + 0.36 * Math.sin(now * 0.44) }),
];

// --- Spatial surface-landmark hums: HRTF-panned at the landmark, engaged
// only while it is active, attenuated by distance (`range`) and faded by
// spaceMix so none intrudes over an orbiting flight.
const landmark = (id, range, level, panner, filter, voices, lfo, extra = {}) => ({
  id, hum: `${id}Hum`, kind: 'landmark', range, level, panner, filter, voices, lfo,
  reverb: true, threshold: AUDIBLE, gainTc: 0.12, freqTc: 0.3, ...extra,
});
const swell = (input) => Math.min(clamp(input?.swell ?? 0, 0, 1.5), 1);

export const LANDMARK_HUM_DEFS = [
  // Mining Camp 04 extractor: a low grind and crackle while the rig runs.
  landmark('mining', 46, 0.5, [2.6, 60, 1.1], lowpass(240, 0.9, [225, 85]), [
    osc(SAW, 39, 0.075, { sweep: [37, 7] }),
    osc(SAW, 39, 0.075, { detune: 14 }),
    osc(TRI, 19.5, 0.05),
  ], null, {
    threshold: 0.001,
    reverb: false,
    noise: { color: 'pink', offset: 1.4, filter: bandpass(620, 2.6, [560, 190]), gain: 0.05, lfo: [0.9, 240] },
  }),
  // Signal Ridge beacon: low, warm and held once the spire is re-armed.
  landmark('beacon', 55, 0.30, [2.4, 55, 1.1], lowpass(520, 1.2, [520, 170]), [
    osc(SINE, 174, 0.55, { sweep: [174, 9] }),
    osc(TRI, 87, 0.24),
  ], [0.21, 130], { threshold: 0.001 }),
  // Hollow Spire: a cold, steady drone while the broken tower holds its signal.
  landmark('hollow', 50, 0.20, [2.4, 50, 1.1], lowpass(340, 1.1, [340, 160]), [
    osc(SINE, 96, 0.5, { sweep: [96, 8] }),
    osc(SINE, 144, 0.22, { detune: 6, sweep: [144, 12] }),
    osc(TRI, 48, 0.24),
  ], [0.09, 55], { threshold: 0.001 }),
  // Resonant Choir Spire: a held, slightly richer chord after a resonance.
  landmark('spire', 70, 0.24, [3.2, 70, 1.1], lowpass(640, 1.4, [640, 240]), [
    osc(SINE, 130, 0.42, { sweep: [130, 8] }),
    osc(SINE, 195.4, 0.22, { detune: 7, sweep: [195.4, 11] }),
    osc(TRI, 65, 0.26),
  ], [0.16, 170], { threshold: 0.001 }),
  // Meridian Lens: a thin, bright held lantern while the lens holds its survey.
  landmark('lens', 60, 0.24, [2.8, 60, 1.1], lowpass(780, 1.2, [780, 240]), [
    osc(SINE, 196, 0.42, { sweep: [196, 10] }),
    osc(SINE, 294, 0.2, { detune: 5, sweep: [294, 14] }),
    osc(TRI, 98, 0.2),
  ], [0.19, 110], { threshold: 0.001 }),
  // Piezo Cavity: a deep breathing drone scaled by the low-sun resonance.
  landmark('cavity', 60, 0.26, [3.4, 62, 1.1], lowpass(420, 1.2, [420, 160]), [
    osc(SINE, 82.4, 0.44, { sweep: [82.4, 7] }),
    osc(SINE, 123.5, 0.24, { detune: 9, sweep: [123.5, 9] }),
    osc(TRI, 41.2, 0.22),
  ], [0.14, 95], {
    threshold: 0.001,
    mod: (input) => clamp(Number.isFinite(input?.res) ? input.res : 0, 0, 1),
    report: (_, m) => ({ res: m }),
  }),
  // Windvane: a thin, high whistle on the mast.
  landmark('vane', 70, 0.05, [2.6, 72, 1.1], lowpass(1750, 1.05, [1700, 320]), [
    osc(SINE, 1180, 0.34, { sweep: [1180, 160] }),
    osc(SINE, 1770, 0.15, { detune: 7, sweep: [1770, 240] }),
  ], [0.16, 260]),
  // Stillwater Lagoon: a soft lapping shimmer at the shore cup.
  landmark('lagoon', 70, 0.11, [2.6, 72, 1.1], lowpass(520, 1.0, [500, 160]), [
    osc(SINE, 98, 0.36, { sweep: [96, 6] }),
    osc(SINE, 196, 0.17, { detune: 5, sweep: [196, 10] }),
    osc(SINE, 660, 0.09, { sweep: [640, 90] }),
  ], [0.13, 130]),
  // Driftstones: a bright chime shimmer over the stone circle.
  landmark('drift', 70, 0.075, [2.8, 70, 1.1], lowpass(1250, 1.0, [1250, 380]), [
    osc(SINE, 523.25, 0.30, { sweep: [523.25, 26] }),
    osc(SINE, 784.0, 0.17, { detune: 6, sweep: [784.0, 36] }),
    osc(TRI, 1174.66, 0.10, { detune: -8, sweep: [1174.66, 110] }),
  ], [0.17, 210]),
  // Dusk Gate: a warm low triad (C3 · G3 · C4).
  landmark('gate', 64, 0.085, [2.8, 64, 1.1], lowpass(520, 1.1, [520, 170]), [
    osc(SINE, 130.81, 0.28, { sweep: [130.81, 11] }),
    osc(SINE, 196.0, 0.17, { detune: 5, sweep: [196.0, 14] }),
    osc(TRI, 261.63, 0.09, { detune: -7, sweep: [261.63, 22] }),
  ], [0.11, 90]),
  // Wayside Shelter: a quiet lamp glow (A2 · A3).
  landmark('shelter', 52, 0.075, [2.2, 52, 1.2], lowpass(340, 1.2, [340, 140]), [
    osc(SINE, 110.0, 0.30, { sweep: [110.0, 9] }),
    osc(TRI, 220.0, 0.11, { detune: 6, sweep: [220.0, 18] }),
  ], [0.13, 70]),
  // Dry Well: a hollow drone from the shaft (C2 · G2).
  landmark('well', 48, 0.085, [2.6, 48, 1.15], lowpass(260, 1.3, [260, 80]), [
    osc(SINE, 65.41, 0.42, { sweep: [65.41, 5] }),
    osc(TRI, 98.0, 0.14, { detune: -6, sweep: [98.0, 9] }),
  ], [0.09, 55]),
  // Pale Crag: a rose shimmer off the slab (G4 · D5).
  landmark('crag', 52, 0.055, [2.8, 52, 1.15], lowpass(980, 0.85, [980, 340]), [
    osc(SINE, 392.0, 0.30, { sweep: [392.0, 32] }),
    osc(TRI, 587.33, 0.11, { detune: 5, sweep: [587.33, 48] }),
  ], [0.11, 130]),
  // Amber Cairn: a chime shimmer (E5 · B5).
  landmark('cairn', 52, 0.055, [2.8, 52, 1.15], lowpass(740, 0.9, [740, 320]), [
    osc(SINE, 659.25, 0.26, { sweep: [659.25, 40] }),
    osc(TRI, 987.77, 0.10, { detune: 4, sweep: [987.77, 60] }),
  ], [0.09, 95]),
  // Sundial: an instrument shimmer (G3 · D4).
  landmark('dial', 52, 0.052, [2.7, 52, 1.12], lowpass(560, 0.85, [560, 260]), [
    osc(SINE, 196.0, 0.30, { sweep: [196.0, 24] }),
    osc(TRI, 293.66, 0.11, { detune: 4, sweep: [293.66, 36] }),
  ], [0.13, 90]),
  // Gale Horn: an airy swell (C3 · G3).
  landmark('horn', 52, 0.075, [2.6, 52, 1.1], lowpass(520, 1.05, [520, 220]), [
    osc(SINE, 131.0, 0.30, { sweep: [131.0, 18] }),
    osc(SINE, 196.0, 0.13, { detune: 5, sweep: [196.0, 24] }),
  ], [0.11, 60]),
  // Windharp: a reed drone that brightens and swells with the gale.
  landmark('harp', 52, 0.06, [2.6, 52, 1.1], bandpass(1180, 1.15, [1180, 420, 380]), [
    osc(TRI, 261.63, 0.28, { sweep: [261.63, 26, 38] }),
    osc(SINE, 329.63, 0.13, { detune: 5, sweep: [329.63, 40, 54] }),
  ], [0.09, 140], { mod: swell, scale: (m) => 1 + m * 0.85 }),
  // Dust Bell: a dusty low drone (G2 · E3).
  landmark('bell', 52, 0.052, [2.8, 52, 1.12], lowpass(420, 0.95, [420, 190]), [
    osc(SINE, 98.0, 0.30, { sweep: [98.0, 22] }),
    osc(TRI, 164.81, 0.12, { detune: 4, sweep: [164.81, 46] }),
  ], [0.07, 70]),
  // Hearth: a warm low drone (F2 · C3).
  landmark('hearth', 52, 0.055, [2.7, 52, 1.12], lowpass(460, 1.05, [460, 210]), [
    osc(SINE, 87.31, 0.34, { sweep: [87.31, 20] }),
    osc(TRI, 130.81, 0.14, { detune: 4, sweep: [130.81, 30] }),
  ], [0.21, 62]),
  // Sunstalk: a high bloom shimmer (F4 · C5).
  landmark('sunstalk', 52, 0.055, [2.6, 52, 1.08], lowpass(780, 0.95, [780, 320]), [
    osc(SINE, 349.23, 0.22, { sweep: [349.23, 24] }),
    osc(TRI, 523.25, 0.10, { detune: -3, sweep: [523.25, 40] }),
  ], [0.31, 92]),
  // Survey Kite: a whistle on the line that rises with the gale (D6 · G6).
  landmark('kite', 52, 1, [2.7, 52, 1.12], bandpass(1560, 1.05, [1560, 520, 380]), [
    osc(SINE, 1174.66, 0.20, { sweep: [1174.66, 60, 90] }),
    osc(TRI, 1568.0, 0.085, { detune: -4, sweep: [1568.0, 72] }),
  ], [0.34, 180], {
    mod: swell,
    scale: (m) => 0.042 + m * 0.028,
    report: (input) => ({ swell: clamp(input?.swell ?? 0, 0, 1.5) }),
  }),
  // Starwell: a high, still shimmer from the basin (E6 · A6).
  landmark('starwell', 52, 0.062, [2.7, 52, 1.12], lowpass(1080, 0.85, [1080, 380]), [
    osc(SINE, 1318.51, 0.17, { sweep: [1318.51, 58] }),
    osc(TRI, 1975.5, 0.075, { detune: -4, sweep: [1975.5, 74] }),
  ], [0.11, 150]),
  // Hourglass: an instrument shimmer (E5 · B5).
  landmark('hourglass', 52, 0.058, [2.8, 52, 1.15], lowpass(720, 0.9, [720, 380]), [
    osc(SINE, 659.25, 0.19, { sweep: [659.25, 52] }),
    osc(TRI, 987.77, 0.085, { detune: 3, sweep: [987.77, 62] }),
  ], [0.13, 110]),
  // Sage Tree: a woody shimmer (G3 · G4).
  landmark('sagetree', 52, 0.055, [2.8, 52, 1.15], lowpass(640, 0.9, [640, 300]), [
    osc(SINE, 196.0, 0.20, { sweep: [196.0, 38] }),
    osc(TRI, 392.0, 0.085, { detune: 4, sweep: [392.0, 52] }),
  ], [0.09, 90]),
  // Glowcap Ring: a soft high-gentle shimmer, a night-light held in the air (C4 · C5).
  landmark('glowcap', 52, 0.055, [2.7, 52, 1.12], lowpass(840, 0.85, [840, 320]), [
    osc(SINE, 261.63, 0.22, { sweep: [261.63, 46] }),
    osc(TRI, 523.25, 0.085, { detune: 3, sweep: [523.25, 62] }),
  ], [0.10, 120]),
  // Moth Roost: a light airy flutter, a choir of small wingbeats held over the post (G4 · G5).
  landmark('roost', 52, 0.055, [2.7, 52, 1.12], lowpass(980, 0.85, [980, 340]), [
    osc(SINE, 392.0, 0.20, { sweep: [392.0, 52] }),
    osc(TRI, 784.0, 0.075, { detune: 4, sweep: [784.0, 64] }),
  ], [0.24, 88]),
  // Compass: a soft brass breath held over the post (D3 · A3).
  landmark('compass', 52, 0.058, [2.7, 52, 1.12], lowpass(620, 0.95, [620, 280]), [
    osc(SINE, 146.83, 0.22, { sweep: [146.83, 22] }),
    osc(TRI, 220.0, 0.085, { detune: 4, sweep: [220.0, 40] }),
  ], [0.17, 110]),
  // Orrery: a soft clockwork breath held over the head (B3 · B4).
  landmark('orrery', 52, 0.058, [2.7, 52, 1.12], lowpass(700, 0.95, [700, 300]), [
    osc(SINE, 246.94, 0.22, { sweep: [246.94, 26] }),
    osc(TRI, 493.88, 0.085, { detune: 4, sweep: [493.88, 42] }),
  ], [0.19, 96]),
  // Lantern Post: a warm lamp breath held above the cage (F3 · F4).
  landmark('lanternpost', 52, 0.055, [2.7, 52, 1.12], lowpass(620, 0.95, [620, 270]), [
    osc(SINE, 174.61, 0.24, { sweep: [174.61, 24] }),
    osc(TRI, 349.23, 0.085, { detune: 4, sweep: [349.23, 44] }),
  ], [0.15, 88]),
  // Chime Tree: a soft quartz breath held over the crown (D5 · A5) — the one
  // landmark that holds music instead of a light.
  landmark('chimetree', 52, 0.058, [2.7, 52, 1.12], lowpass(1350, 0.9, [1350, 430]), [
    osc(SINE, 587.33, 0.20, { sweep: [587.33, 34] }),
    osc(TRI, 880.0, 0.085, { detune: 4, sweep: [880.0, 58] }),
  ], [0.21, 150]),
  // Fossil Ribcage: a hollow bone breath over the spine — deep, dry and
  // cavernous (A2 · A3), the frontier's own deep time.
  landmark('ribcage', 52, 0.056, [2.7, 52, 1.12], lowpass(420, 0.95, [420, 175]), [
    osc(SINE, 110.0, 0.24, { sweep: [110.0, 22] }),
    osc(TRI, 220.0, 0.085, { detune: 4, sweep: [220.0, 40] }),
  ], [0.17, 78]),
];

// --- Voices with bespoke drive logic in Sound.update().
// Serath crystal resonance: pitch follows the nearest cluster.
export const CRYSTAL_VOICE = {
  id: 'crystal', panner: [2.2, 45, 1.2], reverb: true, threshold: 0, gainTc: 0.1,
  filter: lowpass(1050, 1.4),
  voices: [osc(SINE, 412, 0.7), osc(TRI, 206, 0.26)],
  lfo: [0.33, 240],
};
// Orbital ambience: a sub-heavy hum that fades in with spaceMix.
export const ORBIT_VOICE = {
  id: 'orbit', reverb: false, threshold: AUDIBLE, gainTc: 0.22,
  filter: lowpass(96, 0.9),
  voices: [osc(SINE, 46, 0.42), osc(TRI, 23, 0.16), osc(SINE, 92, 0.12, { detune: 12 })],
  lfo: [0.07, 34],
};
// Shearwater Harmonic Drive Core: a resonant drone aboard the ship.
export const CORE_VOICE = {
  id: 'core', reverb: false, threshold: AUDIBLE, gainTc: 0.25,
  filter: { type: 'lowpass', freq: 260 },
  voices: [osc(SINE, 65.4, 1), osc(TRI, 130.8, 0.35)],
};
// Adaptive Tactical Combat & Boss Pulse: lazy procedural synth tension bed
// that fades in during Warden, Raid, Orbital, and Boss engagements and retires
// cleanly once combat clears (zero idle oscillators).
export const COMBAT_VOICE = {
  id: 'combat', reverb: false, threshold: AUDIBLE, gainTc: 0.18,
  filter: lowpass(280, 1.6),
  voices: [
    osc(SAW, 55.0, 0.36),
    osc(TRI, 82.41, 0.24, { detune: 5 }),
    osc(SINE, 164.81, 0.16),
  ],
  lfo: [2.2, 165],
};
// Crystal Storm Rain-Sheet & Ion-Crackle Bed: scales with weather intensity
// and muffles warmly inside shelters/cabins.
export const STORM_VOICE = {
  id: 'storm', reverb: true, threshold: AUDIBLE, gainTc: 0.22,
  filter: lowpass(320, 0.8),
  voices: [osc(SINE, 42.0, 0.22), osc(TRI, 84.0, 0.08, { detune: 7 })],
  noise: { color: 'pink', offset: 2.7, filter: bandpass(1350, 0.75), gain: 0.52, lfo: [0.65, 380] },
};
// Zephyr-9 Hover Speeder continuous magnetic repulsor turbine.
export const SPEEDER_VOICE = {
  id: 'speeder', reverb: false, threshold: AUDIBLE, gainTc: 0.06,
  filter: lowpass(520, 1.25),
  voices: [
    osc(TRI, 96, 0.38),
    osc(SINE, 192, 0.2, { detune: 6 }),
    osc(SAW, 144, 0.1),
  ],
  noise: { color: 'pink', offset: 0.9, filter: bandpass(980, 1.4), gain: 0.22 },
};

export const AMBIENT_VOICE_DEFS = [...SKY_SHIMMER_DEFS, ...LANDMARK_HUM_DEFS];

export function loopNoise(ctx, buffer, offset = 0) {
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.loop = true;
  src.start(0, offset % buffer.duration);
  return src;
}

function makeLfo(ctx, [rate, depth], param, nodes, sources) {
  const lfo = ctx.createOscillator();
  lfo.type = SINE;
  lfo.frequency.value = rate;
  const depthGain = ctx.createGain();
  depthGain.gain.value = depth;
  lfo.connect(depthGain).connect(param);
  lfo.start();
  nodes.push(lfo, depthGain);
  sources.push(lfo);
  return lfo;
}

function makeFilter(ctx, spec) {
  const filter = ctx.createBiquadFilter();
  filter.type = spec.type;
  filter.frequency.value = spec.freq;
  if (spec.q != null) filter.Q.value = spec.q;
  return filter;
}

// Builds and starts one voice's nodes, connected to `out` (and `reverb` when
// the def asks for it). Returns the handle Sound drives and later retires.
export function createAmbientVoice(ctx, def, { out, reverb = null, noise = null } = {}) {
  const nodes = [];
  const sources = [];
  const bus = ctx.createGain();
  bus.gain.value = 0;
  nodes.push(bus);

  let panner = null;
  if (def.panner) {
    const [refDistance, maxDistance, rolloffFactor] = def.panner;
    panner = ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = refDistance;
    panner.maxDistance = maxDistance;
    panner.rolloffFactor = rolloffFactor;
    bus.connect(panner);
    panner.connect(out);
    nodes.push(panner);
  } else {
    bus.connect(out);
  }
  if (def.reverb && reverb) bus.connect(reverb);

  const filter = makeFilter(ctx, def.filter);
  filter.connect(bus);
  nodes.push(filter);

  const oscs = def.voices.map((v) => {
    const o = ctx.createOscillator();
    o.type = v.type;
    o.frequency.value = v.freq;
    if (v.detune) o.detune.value = v.detune;
    const g = ctx.createGain();
    g.gain.value = v.gain;
    o.connect(g).connect(filter);
    o.start();
    nodes.push(o, g);
    sources.push(o);
    return o;
  });
  const lfo = def.lfo ? makeLfo(ctx, def.lfo, filter.frequency, nodes, sources) : null;

  let noiseFilter = null;
  if (def.noise && noise?.[def.noise.color]) {
    const src = loopNoise(ctx, noise[def.noise.color], def.noise.offset);
    noiseFilter = makeFilter(ctx, def.noise.filter);
    const g = ctx.createGain();
    g.gain.value = def.noise.gain;
    src.connect(noiseFilter).connect(g).connect(bus);
    nodes.push(src, noiseFilter, g);
    sources.push(src);
    if (def.noise.lfo) makeLfo(ctx, def.noise.lfo, noiseFilter.frequency, nodes, sources);
  }

  return {
    def,
    bus,
    panner,
    filter,
    lfo,
    oscs,
    noiseFilter,
    nodes,
    sources,
    oscillators: sources.filter((s) => s.frequency).length,
    fresh: true, // until its first audible update has set its params
    silentSince: null,
    gainTarget: undefined,
    gainTc: undefined,
    paramTargets: new Map(),
  };
}

// Stops every source and disconnects every node of a voice so the audio
// thread drops it entirely.
export function retireAmbientVoice(voice) {
  for (const src of voice.sources) {
    try { src.stop(); } catch { /* already stopped */ }
  }
  for (const node of voice.nodes) node.disconnect();
  voice.paramTargets?.clear();
  voice.gainTarget = undefined;
  voice.gainTc = undefined;
}

// Maximum concurrent active dusk sky-body shimmers (excluding the separate Ember Comet slot).
export const MAX_DUSK_SKY_VOICES = 3;
// Maximum retiring (fading-out) dusk sky-body shimmers allowed to linger in their
// VOICE_GRACE_SEC / 6*gainTc crossfade tail concurrently (excluding Ember Comet).
// Steady-state outdoor dusk holds <= MAX_DUSK_SKY_VOICES (+ 1 comet); during rapid
// 360° camera pans, total live non-comet sky voices stay bounded to
// <= MAX_DUSK_SKY_VOICES + MAX_RETIRING_DUSK_SKY_VOICES.
export const MAX_RETIRING_DUSK_SKY_VOICES = MAX_DUSK_SKY_VOICES;
// Score bonus for previously active sky bodies to prevent frame-to-frame voice thrash.
export const DUSK_SKY_HYSTERESIS = 0.08;
const DUSK_SKY_LOOK_WEIGHT = 0.65;

const SKY_SHIMMER_LEVEL = new Map(SKY_SHIMMER_DEFS.map((d) => [d.id, d.level]));
const SKY_SHIMMER_MAX_LEVEL = SKY_SHIMMER_DEFS.reduce((m, d) => Math.max(m, d.level), 0.035);

// Reusable scratch buffers for zero-allocation top-K ranking in buildDuskSkyPayloads.
const _topHumKey = new Array(MAX_DUSK_SKY_VOICES);
const _topFade = new Array(MAX_DUSK_SKY_VOICES);
const _topScore = new Array(MAX_DUSK_SKY_VOICES);
const _bodyDir = { x: 0, y: 0, z: 0 };
const _origin = { x: 0, y: 0, z: 0 };
const _activeSkyKeys = new WeakMap();

function isFiniteVec3(v) {
  return Boolean(v) && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

// Writes a Three.js Object3D's world translation into `out` without allocating.
function readWorldPos(node, out) {
  if (!node || typeof node.updateWorldMatrix !== 'function') return false;
  node.updateWorldMatrix(true, false);
  const te = node.matrixWorld?.elements;
  if (!te || !Number.isFinite(te[12]) || !Number.isFinite(te[13]) || !Number.isFinite(te[14])) return false;
  out.x = te[12];
  out.y = te[13];
  out.z = te[14];
  return true;
}

// Reads a sky body's world-space direction relative to `origin` (skyRig / camera)
// into `out` without allocating. Uses Three.js world matrices when available so
// rotated/scaled nested parents (e.g. giantGroup -> moonlet) compose accurately,
// and falls back to parent transform composition for plain mock objects.
function readSkyBodyDir(body, out, origin = null) {
  if (!body || typeof body !== 'object') return false;
  const group = body.group;
  const mesh = body.mesh;
  const groupPos = group?.position;
  const meshPos = mesh?.position;
  const groupAtOrigin = !isFiniteVec3(groupPos)
    || (groupPos.x * groupPos.x + groupPos.y * groupPos.y + groupPos.z * groupPos.z) <= 1e-6;
  const meshNonZero = isFiniteVec3(meshPos)
    && (meshPos.x * meshPos.x + meshPos.y * meshPos.y + meshPos.z * meshPos.z) > 1e-6;
  const target = (mesh && groupAtOrigin && meshNonZero) ? mesh : group;

  let x = 0;
  let y = 0;
  let z = 0;
  if (target && typeof target.updateWorldMatrix === 'function' && target.matrixWorld?.elements) {
    target.updateWorldMatrix(true, false);
    const te = target.matrixWorld.elements;
    if (!Number.isFinite(te[12]) || !Number.isFinite(te[13]) || !Number.isFinite(te[14])) return false;
    x = te[12];
    y = te[13];
    z = te[14];
    if (origin) {
      x -= origin.x;
      y -= origin.y;
      z -= origin.z;
    } else {
      // Walk to the root; in scene -> skyRig -> ... -> target, topChild is skyRig.
      let root = target;
      let topChild = null;
      while (root.parent) {
        topChild = root;
        root = root.parent;
      }
      if (topChild && topChild !== target && (root.isScene || !isFiniteVec3(root.position))) {
        const oe = topChild.matrixWorld?.elements;
        if (oe && Number.isFinite(oe[12]) && Number.isFinite(oe[13]) && Number.isFinite(oe[14])) {
          x -= oe[12];
          y -= oe[13];
          z -= oe[14];
        }
      }
    }
  } else if (group && isFiniteVec3(groupPos)) {
    if (groupAtOrigin && meshNonZero) {
      x = meshPos.x;
      y = meshPos.y;
      z = meshPos.z;
    } else {
      x = groupPos.x;
      y = groupPos.y;
      z = groupPos.z;
    }
    // Compose intermediate parents (e.g. moonlet -> giantGroup), stopping before
    // skyRig (whose parent is scene, with scene.parent === null).
    for (let p = group.parent; p && p.parent && p.parent.parent; p = p.parent) {
      const ps = p.scale;
      if (isFiniteVec3(ps)) {
        x *= ps.x;
        y *= ps.y;
        z *= ps.z;
      }
      const pq = p.quaternion;
      if (pq && Number.isFinite(pq.x) && Number.isFinite(pq.y) && Number.isFinite(pq.z) && Number.isFinite(pq.w)) {
        const qx = pq.x;
        const qy = pq.y;
        const qz = pq.z;
        const qw = pq.w;
        const tx = 2 * (qy * z - qz * y);
        const ty = 2 * (qz * x - qx * z);
        const tz = 2 * (qx * y - qy * x);
        x += qw * tx + (qy * tz - qz * ty);
        y += qw * ty + (qz * tx - qx * tz);
        z += qw * tz + (qx * ty - qy * tx);
      }
      const pp = p.position;
      if (isFiniteVec3(pp)) {
        x += pp.x;
        y += pp.y;
        z += pp.z;
      }
    }
  } else {
    const pos = body.position ?? meshPos ?? body;
    if (!isFiniteVec3(pos)) return false;
    x = pos.x;
    y = pos.y;
    z = pos.z;
  }
  const lenSq = x * x + y * y + z * z;
  if (lenSq <= 1e-6) return false;
  const invLen = 1 / Math.sqrt(lenSq);
  out.x = x * invLen;
  out.y = y * invLen;
  out.z = z * invLen;
  return true;
}

export const isOutdoorAudioZone = (zone) => zone === 'outdoors' || zone === 'miningCamp';

// Builds the per-frame dusk sky shimmer and comet hum payloads for Sound.update().
// Both are derived from sun height and heard only outdoors while not aboard.
// At most `maxVoices` skyHums bodies are selected per frame (ranked by dusk fade,
// SKY_SHIMMER_DEFS level, optional camera look alignment, and hysteresis); cometHum
// occupies its own separate slot so the episodic Ember Comet always stays audible.
export function buildDuskSkyPayloads({
  aboard = false,
  zone = 'bay',
  cosmicSky = null,
  sun = 1,
  cameraDir = null,
  cameraPos = null,
  maxVoices = MAX_DUSK_SKY_VOICES,
  activeKeys = null,
} = {}) {
  const skyHumPayloads = {};
  let cometHum = null;
  let activeSet = activeKeys instanceof Set ? activeKeys : null;
  if (!activeSet && cosmicSky && typeof cosmicSky === 'object') {
    activeSet = _activeSkyKeys.get(cosmicSky);
    if (!activeSet) {
      activeSet = new Set();
      _activeSkyKeys.set(cosmicSky, activeSet);
    }
  }
  if (aboard || !isOutdoorAudioZone(zone) || !cosmicSky) {
    activeSet?.clear();
    return { cometHum, skyHumPayloads };
  }
  if (cosmicSky.comet && sun < 0.62) {
    const cs = cosmicSky.cometState?.();
    if (cs?.active && cs.fade > 0.05) {
      cometHum = { active: true, fade: cs.fade };
    }
  }
  const cap = Number.isFinite(maxVoices) ? Math.max(0, Math.floor(maxVoices)) : MAX_DUSK_SKY_VOICES;
  if (cap === 0 || !Array.isArray(cosmicSky.skyHums) || cosmicSky.skyHums.length === 0) {
    activeSet?.clear();
    return { cometHum, skyHumPayloads };
  }

  let hasCam = false;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  if (cameraDir && Number.isFinite(cameraDir.x) && Number.isFinite(cameraDir.y) && Number.isFinite(cameraDir.z)) {
    const lenSq = cameraDir.x * cameraDir.x + cameraDir.y * cameraDir.y + cameraDir.z * cameraDir.z;
    if (lenSq > 1e-12) {
      const invLen = 1 / Math.sqrt(lenSq);
      cx = cameraDir.x * invLen;
      cy = cameraDir.y * invLen;
      cz = cameraDir.z * invLen;
      hasCam = true;
    }
  }

  let origin = null;
  if (hasCam) {
    if (isFiniteVec3(cameraPos)) {
      _origin.x = cameraPos.x;
      _origin.y = cameraPos.y;
      _origin.z = cameraPos.z;
      origin = _origin;
    } else if (cosmicSky.skyRig && readWorldPos(cosmicSky.skyRig, _origin)) {
      origin = _origin;
    }
  }

  let count = 0;
  for (let i = 0; i < cosmicSky.skyHums.length; i++) {
    const { key, humKey, duskStart, duskSpan } = cosmicSky.skyHums[i];
    const body = cosmicSky[key];
    if (!body || !(sun < duskStart)) continue;
    const fade = duskSpan > 0 ? clamp((duskStart - sun) / duskSpan, 0, 1) : 1;
    if (fade <= 0) continue;

    const level = SKY_SHIMMER_LEVEL.get(humKey) ?? 0.024;
    let score = fade * (level / SKY_SHIMMER_MAX_LEVEL);
    if (hasCam && readSkyBodyDir(body, _bodyDir, origin)) {
      const dot = _bodyDir.x * cx + _bodyDir.y * cy + _bodyDir.z * cz;
      if (dot > 0) score += DUSK_SKY_LOOK_WEIGHT * fade * dot * dot;
    }
    if (activeSet?.has(humKey)) score += DUSK_SKY_HYSTERESIS;

    if (count < cap || score > _topScore[cap - 1]) {
      let pos = count < cap ? count : cap - 1;
      while (pos > 0 && score > _topScore[pos - 1]) {
        _topHumKey[pos] = _topHumKey[pos - 1];
        _topFade[pos] = _topFade[pos - 1];
        _topScore[pos] = _topScore[pos - 1];
        pos--;
      }
      _topHumKey[pos] = humKey;
      _topFade[pos] = fade;
      _topScore[pos] = score;
      if (count < cap) count++;
    }
  }

  activeSet?.clear();
  for (let i = 0; i < count; i++) {
    const humKey = _topHumKey[i];
    skyHumPayloads[humKey] = { active: true, fade: _topFade[i] };
    activeSet?.add(humKey);
  }
  return { cometHum, skyHumPayloads };
}

const VOICE_PARAM_EPS = 0.05;

// Sets an AudioParam: jumps straight to the value on a voice's first audible
// frame (so a fresh voice never glides up from its build pitch), glides after,
// skipping redundant schedules while the target stays within `eps`.
export function setVoiceParam(voice, param, value, now, tc, eps = VOICE_PARAM_EPS) {
  let cache = voice.paramTargets;
  if (!cache) {
    cache = new Map();
    voice.paramTargets = cache;
  }
  if (voice.fresh) {
    cache.set(param, value);
    param.setValueAtTime(value, now);
    return;
  }
  const prev = cache.get(param);
  if (prev !== undefined && Math.abs(value - prev) <= eps) return;
  cache.set(param, value);
  param.setTargetAtTime(value, now, tc);
}

const sweepValue = (sweep, x, m) => sweep[0] + x * sweep[1] + (sweep[2] ? m * sweep[2] : 0);

// Applies a table voice's frequency sweeps for level x and modulation m.
export function tuneAmbientVoice(voice, x, m, now) {
  const { def } = voice;
  const tc = def.freqTc;
  for (let i = 0; i < def.voices.length; i++) {
    const { sweep } = def.voices[i];
    if (sweep) setVoiceParam(voice, voice.oscs[i].frequency, sweepValue(sweep, x, m), now, tc);
  }
  if (def.filter.sweep) setVoiceParam(voice, voice.filter.frequency, sweepValue(def.filter.sweep, x, m), now, tc);
  const ns = def.noise?.filter.sweep;
  if (ns && voice.noiseFilter) setVoiceParam(voice, voice.noiseFilter.frequency, sweepValue(ns, x, m), now, tc);
}
