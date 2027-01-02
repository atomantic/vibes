// Adaptive Procedural Combat & Polarity Synth Engine.
// Generates layered, real-time Web Audio percussion, bass pulse, and harmonic
// arpeggios that scale smoothly from Intensity 0..3 with Combat Style Rank
// (D -> SSS), Boss fights (Colossus, Dreadnought, Crucible, Convoy), and shift
// harmonic voicing between Solar Lydian & Void Dorian when Phase Shifting!
// Strictly silent whenever audio is muted, disabled, or AudioContext is inactive.

export const POLARITY_SCALES = Object.freeze({
  // Solar Materia: warm radiant D Lydian chords (MIDI notes)
  solar: Object.freeze([
    [38, 57, 62, 66, 69],
    [40, 59, 64, 68, 71],
    [35, 54, 59, 62, 66],
    [33, 52, 57, 61, 64],
  ]),
  // Void Astral: crystalline deep C# Dorian chords (MIDI notes)
  void: Object.freeze([
    [37, 56, 61, 64, 68],
    [39, 58, 63, 66, 70],
    [33, 52, 57, 61, 64],
    [35, 54, 59, 63, 66],
  ]),
});

const hz = (note) => 440 * 2 ** ((note - 69) / 12);

// Pure intensity classifier (0 = silent/ambient, 1 = skirmish, 2 = overdrive, 3 = apex boss/SSS).
export function computeScoreIntensity(state = null) {
  if (!state) return 0;
  const rankIdx = Math.max(0, Number(state.styleRankIndex) || 0); // 0=D .. 6=SSS
  const boss = Boolean(state.bossActive || state.dreadnoughtEngaged || state.crucibleBoss);
  const combat = Boolean(state.inCombat || state.crucibleActive || state.convoyEngaged);
  if (!combat && !boss && rankIdx < 2) return 0;
  if (boss || rankIdx >= 5) return 3;
  if (rankIdx >= 3 || state.crucibleActive || state.convoyEngaged) return 2;
  return 1;
}

export class DynamicScore {
  constructor(sound) {
    this.sound = sound;
    this.bus = null;
    this.filter = null;
    this.next = 0;
    this.step = 0;
    this.intensity = 0;
    this.polarity = 'solar';
  }

  _tone(ctx, time, pitch, dur, gain, type = 'triangle', pan = 0, endPitch = 0) {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(pitch, time);
    if (endPitch > 0) osc.frequency.exponentialRampToValueAtTime(endPitch, time + Math.min(0.08, dur * 0.5));
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(gain, time + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    if (typeof ctx.createStereoPanner === 'function') {
      const sp = ctx.createStereoPanner();
      sp.pan.value = pan;
      osc.connect(env).connect(sp).connect(this.bus);
    } else {
      osc.connect(env).connect(this.bus);
    }
    osc.start(time);
    osc.stop(time + dur + 0.01);
  }

  _scheduleBeat(ctx, time, index, intensity, polarity) {
    const bank = POLARITY_SCALES[polarity] || POLARITY_SCALES.solar;
    const bar = Math.floor(index / 4) % bank.length;
    const chord = bank[bar];
    const beat = index % 4;
    const rootHz = hz(chord[0]);

    // Layer 1+: deep kinetic bass pulse + subtle kick
    this._tone(ctx, time, 140, 0.24, 0.24 + intensity * 0.06, 'sine', 0, 44);
    this._tone(ctx, time + 0.115, rootHz, 0.22, 0.14 + intensity * 0.03, 'triangle', 0);

    // Layer 2+: offbeat pulse bass + harmonic pad stab
    if (intensity >= 2) {
      this._tone(ctx, time + 0.23, rootHz * (beat === 3 ? 1.5 : 2.0), 0.16, 0.1, 'sawtooth', beat % 2 ? 0.25 : -0.25);
      if (beat === 0 || beat === 2) {
        for (let i = 1; i < chord.length; i++) {
          this._tone(ctx, time, hz(chord[i]), 0.44, 0.032, 'triangle', (i % 2 ? 0.4 : -0.4));
        }
      }
    }

    // Layer 3: Apex / SSS / Boss 16th-note crystalline arpeggio shimmer
    if (intensity >= 3) {
      for (let k = 0; k < 4; k++) {
        const note = chord[1 + ((beat + k) % (chord.length - 1))] + (k === 3 ? 12 : 0);
        this._tone(ctx, time + k * 0.115, hz(note), 0.26, 0.045, 'sine', k % 2 ? 0.52 : -0.52);
      }
    }
  }

  update(active, state = null) {
    const level = active ? computeScoreIntensity(state) : 0;
    this.intensity = level;
    this.polarity = state?.polarity === 'void' ? 'void' : 'solar';

    const { ctx, mix, wantsMusic, muted } = this.sound || {};
    if (level <= 0 || !ctx || ctx.state !== 'running' || !wantsMusic || muted || !mix?.music) {
      if (this.bus && ctx) {
        this.bus.gain.setTargetAtTime(0, ctx.currentTime, 0.06);
        this.bus = null;
        this.filter = null;
      }
      return;
    }

    if (!this.bus) {
      this.bus = ctx.createGain();
      this.bus.gain.value = 0.26;
      if (typeof ctx.createBiquadFilter === 'function') {
        this.filter = ctx.createBiquadFilter();
        this.filter.type = 'lowpass';
        this.filter.frequency.value = 1800;
        this.bus.connect(this.filter).connect(mix.music);
      } else {
        this.filter = null;
        this.bus.connect(mix.music);
      }
      this.next = ctx.currentTime + 0.04;
      this.step = 0;
    }

    if (this.filter) {
      const targetHz = 1400 + level * 1250 + (this.polarity === 'void' ? 450 : 0);
      this.filter.frequency.setTargetAtTime(targetHz, ctx.currentTime, 0.1);
    }
    this.bus.gain.setTargetAtTime(0.16 + level * 0.055, ctx.currentTime, 0.12);

    if (this.next < ctx.currentTime + 0.18) {
      this.next = Math.max(this.next, ctx.currentTime);
      this._scheduleBeat(ctx, this.next, this.step++, level, this.polarity);
      this.next += 0.46;
    }
  }
}
