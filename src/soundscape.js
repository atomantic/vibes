// Sound recordings are optional. Fetch after unlock, on demand. Only the
// frame loop can start a bed, so a slow decode can't restart a previous scene.
import { clamp } from './util.js';

export const MIX_LEVELS = { musicLevel: .8, effectsLevel: .85, ambienceLevel: .8 };

// The looping files have 100 ms of wrapped audio at either end, outside
// these loop lengths. Keep the seam away from encoder padding.
const LOOPS = { hull: 14, meadow: 17, slip: 4.5, kite: 60 };
const THEMES = new Set(['glass', 'plains', 'orbit', 'kite']);

// [start, duration] in the mono foley reel. Each slice includes a little
// silence on either side so playback-rate changes preserve the transient.
const SHOTS = {
  door: [0, 1.16], click: [1.2, .24], lock: [1.5, .32], land: [1.85, .61],
  radar: [2.5, 2.08], rush: [4.65, 1.58], ring: [6.3, 2.31], miss: [8.65, .58],
  boost: [9.3, 1.33], whale: [10.7, 4.38],
};
const BOOTS = Array.from({ length: 8 }, (_, i) => [15.15 + .35 * i, .35]);

export class Soundscape {
  constructor(ctx, mix) {
    this.ctx = ctx;
    this.mix = mix;
    this.files = new Map();
    this.buffers = new Map();
    this.pending = new Map();
    this.retry = new Map();
    this.live = new Map();
    this.restUntil = new Map();
    this.offsets = new Map();
    this.duckUntil = 0;
    this.boostAfter = 0;
  }

  load(name) {
    if (this.buffers.has(name)) return this.buffers.get(name);
    if (!this.ctx.decodeAudioData || this.pending.has(name) || this.retry.get(name) > this.ctx.currentTime) return;
    const url = new URL(`./sound/${name}.mp3`, import.meta.url);
    // Keep compressed themes (under 1 MB each) across room changes.
    // decodeAudioData takes ownership of the bytes, so pass it a copy.
    const bytes = this.files.has(name) ? Promise.resolve(this.files.get(name)) : fetch(url).then(response => {
      if (!response.ok) throw new Error('Audio unavailable');
      return response.arrayBuffer();
    });
    const wanted = () => !THEMES.has(name) || this.theme === name;
    const task = bytes.then(data => {
      if (THEMES.has(name)) this.files.set(name, data);
      if (wanted()) return this.ctx.decodeAudioData(data.slice(0));
    }).then(buffer => {
      if (buffer && wanted()) this.buffers.set(name, buffer);
    }).catch(() => {
      // A missing file, offline first visit or unsupported codec leaves
      // the procedural mix intact. Never retry a failed load every frame.
      this.files.delete(name);
      this.retry.set(name, this.ctx.currentTime + 30);
    }).finally(() => this.pending.delete(name));
    this.pending.set(name, task);
  }

  shot(name, level, rate = 1, dest = this.mix.effects, onEnded = null) {
    const buffer = this.buffers.get('foley');
    if (!buffer || level <= 0) return false;
    const slice = typeof name === 'number' ? BOOTS[name] : SHOTS[name];
    if (!Array.isArray(slice)) return false;
    const [start, duration] = slice;
    const src = this.ctx.createBufferSource();
    const gain = this.ctx.createGain();
    gain.gain.value = level;
    src.buffer = buffer;
    src.playbackRate.value = rate;
    src.connect(gain).connect(dest);
    src.onended = () => {
      src.disconnect();
      gain.disconnect();
      onEnded?.();
    };
    src.start(this.ctx.currentTime, start, duration);
    return true;
  }

  // Each frame marks the sources it still needs. Long expedition pieces
  // finish naturally and leave a stretch of just the world before returning.
  drive(name, level, dest, rate = 1, pan = 0) {
    const now = this.ctx.currentTime;
    if (level <= 0 || this.restUntil.get(name) > now) return;
    const buffer = this.load(name);
    if (!buffer) return;
    let voice = this.live.get(name);
    if (!voice) {
      const src = this.ctx.createBufferSource();
      const gain = this.ctx.createGain();
      gain.gain.value = 0;
      src.buffer = buffer;
      if (LOOPS[name]) {
        src.loop = true;
        src.loopStart = .1;
        src.loopEnd = .1 + LOOPS[name];
      }
      const stereo = name === 'slip' ? this.ctx.createStereoPanner?.() : null;
      src.connect(gain);
      if (stereo) gain.connect(stereo).connect(dest);
      else gain.connect(dest);
      const offset = this.offsets.get(name) ?? src.loopStart ?? 0;
      voice = { src, gain, stereo, started: now - offset };
      this.live.set(name, voice);
      src.onended = () => {
        src.disconnect();
        gain.disconnect();
        stereo?.disconnect();
        if (this.live.get(name) !== voice) return;
        this.live.delete(name);
        this.offsets.delete(name);
        this.restUntil.set(name, this.ctx.currentTime + 24 + Math.random() * 20);
      };
      src.playbackRate.value = rate;
      src.start(now, offset);
    }
    voice.used = true;
    if (voice.level !== level) {
      voice.gain.gain.setTargetAtTime(level, now, !voice.src.loop ? .5 : name === 'kite' ? .045 : .1);
      voice.level = level;
    }
    if (voice.rate !== rate) {
      voice.src.playbackRate.setTargetAtTime(rate, now, .09);
      voice.rate = rate;
    }
    if (voice.stereo) voice.stereo.pan.setTargetAtTime(pan, now, .09);
  }

  finishFrame(stopAll = false) {
    const now = this.ctx.currentTime;
    for (const [name, v] of this.live) {
      if (!stopAll && v.used) {
        v.used = false;
        continue;
      }
      this.live.delete(name);
      // Re-entering a room continues its theme, instead of repeating the
      // opening every time a player crosses the airlock.
      if (!v.src.loop) {
        const pos = now - v.started;
        this.offsets.set(name, pos < v.src.buffer.duration - 4 ? pos : 0);
      }
      const fade = stopAll ? .035 : v.src.loop ? (name === 'slip' ? .045 : .08) : .32;
      v.gain.gain.setTargetAtTime(0, now, fade);
      v.src.stop(now + fade * 7);
    }
  }

  score(name, level) {
    if (this.theme !== name) {
      // A minute of decoded stereo can cost 23 MB. Only retain the current
      // piece. A fading source owns its buffer until its scheduled stop.
      this.buffers.delete(this.theme);
      this.theme = name;
    }
    if (!name) return false;
    const duck = this.ctx.currentTime < this.duckUntil ? .55 : 1;
    this.drive(name, level * duck, this.mix.music);
    return this.buffers.has(name) || this.restUntil.get(name) > this.ctx.currentTime;
  }

  world({ zone = 'bay', aboard, spaceMix = 0, camera, shuttle, sun = .3, gust = 0, jetting, riding, listening, paused }, music) {
    this.load('foley');
    const open = zone === 'outdoors' || zone === 'miningCamp';
    const suit = zone === 'eva';
    const orbit = aboard || suit || zone === 'space' || spaceMix > .5;
    const flying = shuttle && !shuttle.landed && (zone === 'cockpit' || zone === 'space');
    const theme = orbit ? 'orbit' : open || flying ? 'plains' : 'glass';
    const alt = camera?.position?.y ?? 0;
    const ambDuck = paused ? .25 : 1;
    if (open && !orbit) {
      const birds = clamp(sun / .28, .14, 1) * clamp(1 - alt / 75, 0, 1);
      this.drive('meadow', .19 * birds * ambDuck, this.mix.ambience, .95 + .1 * gust);
    } else if (!suit && zone !== 'space' && zone !== 'cockpit' && !open) {
      this.drive('hull', (aboard ? .32 : .24) * ambDuck, this.mix.ambience, aboard ? .82 : 1);
    }
    if (!paused && (jetting || riding || (flying && !orbit))) {
      const power = jetting ? 1 : riding ? .35 : clamp(shuttle.thrust, 0, 1);
      this.drive('slip', (.12 + .32 * power) * (1 - spaceMix), this.mix.effects, .68 + power * .45);
    }
    const level = listening ? 0 : paused ? .14 : suit ? .18 : orbit ? .44 : .65;
    const ready = this.score(music ? theme : null, level);
    this.finishFrame();
    return ready;
  }

  arcade(mode, run, countdown, music) {
    this.load('foley');
    const racing = mode === 'race' && countdown <= 0;
    const title = mode === 'title';
    const name = title ? 'glass' : 'kite';
    const level = title ? .48 : racing ? .55 : mode === 'select' ? .18 : 0;
    // Preview the breakdown in the picker. Each course enters at a
    // different place in the same recording and resumes at flight time.
    if (name === 'kite' && !this.live.has('kite')) {
      const position = racing ? (run.seed % 5) * 12 + run.elapsed : 48;
      this.offsets.set('kite', .1 + position % LOOPS.kite);
    }
    const ready = this.score(music ? name : null, level);
    if (music && mode === 'race' && !racing) this.load('kite');
    if (mode === 'race') {
      const speed = racing ? clamp(run.speed / run.course.speed, .55, 1.8) : .32;
      const pan = clamp(run.vx * .018, -.5, .5);
      this.drive('slip', speed * .36, this.mix.effects, .44 + .52 * speed, pan);
      const now = this.ctx.currentTime;
      if (racing && run.boosting && !this.boosting && now >= this.boostAfter) {
        this.shot('boost', .34);
        this.boostAfter = now + .8;
      }
    }
    this.boosting = racing && run.boosting;
    this.finishFrame();
    return ready;
  }
}
