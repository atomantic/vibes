import { drawFiltered } from './canvasFilter.js';
import * as THREE from 'three';
import { FlightScore } from './flightScore.js';
import { paintSky } from './sky.js';
import { makeKite } from './kite.js';

import { COURSES, COURSE_LOOK, courseDifficulty, courseSlug, parseSkyRoute, parseBest, DIFFICULTY, Flight, flightMedal, formatTime, SAMPLE_RATE, TWISTS, twistOf, GYRE, stallAt, WEIGHT, BLOOM, bloomRadius } from './flight.js';
import { Raceway } from './raceway.js';
import { nearestInDirection } from './focusNav.js';
import { clamp, lerp, rng } from './util.js';
import { trapFocus, releaseFocus } from './focusTrap.js';
import { storage, SKY_FILTER_KEY, SKY_BEST_KEY_PREFIX, clearSkyRunStorage } from './storage.js';

const $ = id => document.getElementById(id);
const setLaunchLabel = (btn, text) => {
  if (!btn) return;
  const label = btn.querySelector?.('.launch-label');
  if (label) label.textContent = text;
  else btn.textContent = text;
};

// Read the stored best for a course now, not when the page loaded: another
// tab may have written a newer record since.
const readBest = i => {
  const res = storage.getItem(SKY_BEST_KEY_PREFIX + i);
  return res.ok ? parseBest(res.value) : null;
};

// Partition twists dynamically by course count: multi-course twists get their
// own Style chip, while single-course twists share one Specialty bucket.
const SPECIALTY_TWIST = 'specialty';
const twistCourseCounts = Object.create(null);
for (const course of COURSES) {
  const key = course.twist ?? 'classic';
  twistCourseCounts[key] = (twistCourseCounts[key] ?? 0) + 1;
}
const MULTI_TWISTS = Object.entries(TWISTS).filter(([k]) => (twistCourseCounts[k] ?? 0) > 1);
const SINGLE_TWIST_SET = new Set(Object.keys(TWISTS).filter(k => (twistCourseCounts[k] ?? 0) === 1));
const STYLE_OPTIONS = [
  ['all', 'All'],
  ...MULTI_TWISTS.map(([k, t]) => [k, t.name]),
  ...(SINGLE_TWIST_SET.size ? [[SPECIALTY_TWIST, 'Specialty']] : []),
];

// The course picker's three filter rows. Each option tests a course's card
// state: its difficulty tier, twist key and best medal.
const FILTERS = [
  { key: 'tier', label: 'Difficulty', options: [['all', 'All'], ...DIFFICULTY.map((name, i) => [String(i), name])],
    test: (v, c) => c.tier === Number(v) },
  { key: 'progress', label: 'Progress', options: [['all', 'All'], ['unflown', 'Unflown'], ['medal', 'Medal earned'],
    ['nogold', 'No gold yet'], ['gold', 'Gold']],
    test: (v, c) => v === 'unflown' ? !c.best : v === 'medal' ? !!c.medal : v === 'gold' ? c.medal === 'Gold' : c.medal !== 'Gold' },
  { key: 'twist', label: 'Style', options: STYLE_OPTIONS,
    test: (v, c) => v === SPECIALTY_TWIST ? SINGLE_TWIST_SET.has(c.twist) : c.twist === v },
];
// Saved filter choices, mapping legacy single-course twists to Specialty and
// resetting anything unknown to 'all'.
function loadFilters({ readSaved = true } = {}) {
  const res = readSaved ? storage.getJSON(SKY_FILTER_KEY) : null;
  const filters = res?.ok && res.value && typeof res.value === 'object' ? { ...res.value } : {};
  if (SINGLE_TWIST_SET.has(filters.twist)) filters.twist = SPECIALTY_TWIST;
  for (const f of FILTERS) {
    if (!f.options.some(([v]) => v === filters[f.key])) filters[f.key] = 'all';
  }
  return filters;
}
const hex = n => '#' + n.toString(16).padStart(6, '0');
const tau = Math.PI * 2;

// Twist HUD helpers: a number with its sign (the sign read from n, the text
// optionally preformatted), a ratio as a percentage off the classic value,
// and the icon sunk or turned by how hard the twist is biting.
const signed = (n, text = n) => (n >= 0 ? '+' : '') + text;
const percent = ratio => Math.round((ratio - 1) * 100);
const setGaugeText = (value, text, cache) => {
  const s = String(text);
  if (cache) {
    if (cache.gaugeValue === s) return;
    cache.gaugeValue = s;
  }
  value.textContent = s;
};
const setGaugeTransform = (icon, transform, cache) => {
  if (cache) {
    if (cache.gaugeTransform === transform) return;
    cache.gaugeTransform = transform;
  }
  icon.style.transform = transform;
};
const sink = (icon, px, cache) => setGaugeTransform(icon, 'translateY(' + px + 'px)', cache);
const turn = (icon, rad, cache) => setGaugeTransform(icon, 'rotate(' + rad + 'rad)', cache);
// A ratio (by default the pace the twist leaves versus cruise) as a
// percentage, the icon optionally sinking further the more the twist bites.
const rideGauge = (shift = true, ratio = r => r.ride) => (r, icon, value, cache) => {
  const p = percent(ratio(r));
  setGaugeText(value, signed(p) + '%', cache);
  if (shift) sink(icon, Math.abs(p) * .07, cache);
};
const SMOOTH = 'transform .1s linear';
const DEFAULT_CUES = { miss: { text: 'MISS', sound: 'alert' }, perfect: { text: 'PERFECT', sound: 'gate' }, clear: { text: 'CLEAR', sound: 'chime' } };
// One gate-cue override: the twist's word and sound replace the default.
const cue = (text, sound = text.toLowerCase()) => ({ text, sound });

// Each twist's in-race HUD: the cue played at the start line, its gauge in
// the shared #twistGauge slot (icon, label, palette, icon transition, an
// optional visibility test and the per-frame update), and the gate-cue
// overrides for a miss, a perfect and a clear pass. A twist missing here
// flies with no gauge and the default cues.
const TWIST_UI = {
  gale: { gauge: { icon: '➤', label: 'WIND', accent: '#bfe6ff',
    update: (r, icon, value, cache) => {
      const { x, y } = r.wind;
      turn(icon, Math.atan2(-y, x), cache);
      setGaugeText(value, Math.round(Math.hypot(x, y)), cache);
    } } },
  // The REVERSED tag shows only while the controls are flipped.
  reversal: { gauge: { icon: '⇄', label: 'REVERSED', accent: '#ff4fd8', labelColor: '#ff8ae4', visible: r => r.inverted } },
  downdraft: { startCue: 'sink', gauge: { icon: '↓', label: 'SINKING', accent: '#aef2e0', labelColor: '#c4f0e4',
    update: (r, icon, value, cache) => { setGaugeText(value, Math.round(Math.abs(r.wind.y)), cache); } } },
  echo: { startCue: 'echo' },
  glide: { startCue: 'glide' },
  static: { startCue: 'static' },
  fray: { startCue: 'fray' },
  tether: { startCue: 'tether' },
  thermal: { startCue: 'thermal', gauge: { icon: '▲', label: 'THERMAL', accent: '#ffc47e', labelColor: '#ffd9b0', update: rideGauge(false) } },
  drain: { startCue: 'drain', gauge: { icon: '▬', label: 'DRAIN', accent: '#ff9a5c', labelColor: '#ffc3a0', update: rideGauge(false) } },
  heat: { startCue: 'heat', gauge: { icon: '✦', label: 'HEAT', accent: '#ffb35c', labelColor: '#ffd9a8', update: rideGauge(false) } },
  crescendo: { startCue: 'crescendo', gauge: { icon: '↗', label: 'CRESCENDO', accent: '#ffc46e', labelColor: '#ffe0b0', update: rideGauge(false) } },
  swell: { startCue: 'swell', gauge: { icon: '≋', label: 'SWELL', accent: '#6fe3d0', labelColor: '#d4f2e8',
    update: (r, icon, value, cache) => {
      const gate = r.gates[r.next];
      const lift = gate ? gate.y - gate.by : 0;
      setGaugeText(value, signed(lift, lift.toFixed(1)) + ' m', cache);
    } } },
  gyre: { startCue: 'gyre', gauge: { icon: '↻', label: 'GYRE', accent: '#8fd0ff', labelColor: '#d6ecfa', transition: 'transform .08s linear',
    update: (r, icon, value, cache) => {
      const ang = r.elapsed * GYRE.rate;
      setGaugeText(value, Math.round((ang * 180 / Math.PI) % 360) + '°', cache);
      turn(icon, ang, cache);
    } } },
  stall: { startCue: 'stall', gauge: { icon: '▼', label: 'STALL', accent: '#ffb35c', labelColor: '#ffd8a8', transition: SMOOTH, update: rideGauge() } },
  snag: { startCue: 'snag', cues: { miss: cue('SNAG') }, gauge: { icon: '↯', label: 'SNAG', accent: '#ff7a9c', labelColor: '#ffc2d4', transition: SMOOTH,
    update: (r, icon, value, cache) => {
      const shove = Math.hypot(r.shoveX, r.shoveY);
      setGaugeText(value, shove.toFixed(1) + ' m/s', cache);
      sink(icon, shove * .07, cache);
    } } },
  knot: { startCue: 'knot', cues: { miss: cue('KNOT') }, gauge: { icon: '➰', label: 'KNOT', accent: '#f2b26a', labelColor: '#ffe0b0', transition: SMOOTH, update: rideGauge() } },
  // Spark: a perfect pass ignites the flare — the ignition replaces the
  // standard gate chime, so the perfect is the flare.
  spark: { startCue: 'spark', cues: { perfect: cue('SPARK') }, gauge: { icon: '✷', label: 'SPARK', accent: '#8cf2d2', labelColor: '#c8fbe8', transition: SMOOTH, update: rideGauge() } },
  dive: { startCue: 'dive', gauge: { icon: '↘', label: 'DIVE', bg: '#14202dcc', accent: '#8fd4ea', labelColor: '#d6ecf6', transition: SMOOTH, update: rideGauge() } },
  weight: { startCue: 'weight', gauge: { icon: '▼', label: 'WEIGHT', bg: '#1e1a14cc', accent: '#d6a25e', labelColor: '#f0ddba', transition: SMOOTH,
    // The handling loss — the response rate under boost versus the crisp
    // classic kite: zero (crisp) when unboosted, a steep drop when the
    // kite is digging into the wind.
    update: rideGauge(true, r => (r.boosting ? WEIGHT.heavy : 10) / 10) } },
  // Latch: every pass catches the line — the gauge is the pace versus
  // cruise, zero between gates and a steep drop while locked in.
  latch: { startCue: 'latch', cues: { perfect: cue('CATCH', 'latch'), clear: cue('CATCH', 'latch') },
    gauge: { icon: '⚙', label: 'LATCH', bg: '#160f0acc', accent: '#ffb34d', labelColor: '#ffe2bd', transition: SMOOTH, update: rideGauge() } },
  beat: { startCue: 'beat', gauge: { icon: '➤', label: 'BEAT', bg: '#0e1428cc', accent: '#7ef0ff', labelColor: '#d8e4f0', transition: SMOOTH,
    // The gust — the current lateral push, its size and side.
    update: (r, icon, value, cache) => {
      const push = r.wind.x;
      setGaugeText(value, Math.abs(push).toFixed(1) + ' m/s', cache);
      turn(icon, push >= 0 ? 0 : Math.PI, cache);
    } } },
  // Spring: the harness snaps on a perfect pass — a RING cue, the ring is
  // the flare. The gauge is the strain on the elastic harness.
  spring: { startCue: 'spring', cues: { perfect: cue('RING', 'spring') },
    gauge: { icon: '〰', label: 'SPRING', bg: '#14100c99', accent: '#ffc978', labelColor: '#ead9c0', transition: SMOOTH,
      update: (r, icon, value, cache) => {
        setGaugeText(value, Math.hypot(r.vx, r.vy).toFixed(1) + ' m/s', cache);
        turn(icon, Math.atan2(r.vy, r.vx), cache);
      } } },
  // Siphon: the gauge is the total charge the line has stolen this flight.
  siphon: { startCue: 'siphon', cues: { miss: cue('SIPHON') },
    gauge: { icon: '▽', label: 'SIPHON', bg: '#08141099', accent: '#45e8c4', labelColor: '#c4e4e2', transition: SMOOTH,
      update: (r, icon, value, cache) => {
        setGaugeText(value, '−' + r.siphoned.toFixed(2), cache);
        sink(icon, Math.min(26, r.siphoned * 34), cache);
      } } },
  // Bloom: the gauge is the current ring versus the charted line.
  bloom: { startCue: 'bloom', cues: { miss: cue('BLOOM'), perfect: cue('BLOOM') },
    gauge: { icon: '✿', label: 'BLOOM', bg: '#241a0c99', accent: '#e8c84a', labelColor: '#f2e2b0', transition: SMOOTH,
      update: (r, icon, value, cache) => {
        setGaugeText(value, signed(percent(bloomRadius(r.course, r.bloom) / r.course.radius)) + '%', cache);
        setGaugeTransform(icon, 'scale(' + (1 + Math.min(r.bloom, BLOOM.cap) * .09) + ')', cache);
      } } },
  // Ledger: the bank lands on the clock with the perfect itself; the gauge
  // is the seconds banked this flight.
  ledger: { startCue: 'ledger', cues: { miss: cue('LEDGER'), perfect: cue('LEDGER') },
    gauge: { icon: '◔', label: 'LEDGER', bg: '#08141899', accent: '#aaf2dc', labelColor: '#d8eae0', transition: SMOOTH,
      update: (r, icon, value, cache) => {
        setGaugeText(value, '+' + r.rebated.toFixed(2) + 's', cache);
        sink(icon, Math.min(26, r.rebated * 8), cache);
      } } },
  slipstream: { startCue: 'slipstream', cues: { perfect: cue('WAKE', 'slipstream') },
    gauge: { icon: '»', label: 'SLIPSTREAM', bg: '#081426cc', accent: '#7ef6ff', labelColor: '#ddf4ff', transition: SMOOTH,
      update: rideGauge() } },
  polarity: { startCue: 'polarity', cues: { clear: cue('FLIP', 'polarity'), perfect: cue('PHASE', 'polarity') },
    gauge: { icon: '◈', label: 'POLARITY', bg: '#1a0c2ecc', accent: '#ffcf66', labelColor: '#f4e0ff', transition: SMOOTH,
      update: (r, icon, value, cache) => {
        const solar = r.next % 2 === 0;
        setGaugeText(value, solar ? 'SOLAR →' : '← VOID', cache);
        setGaugeTransform(icon, `rotate(${solar ? 45 : -45}deg)`, cache);
      } } },
  gravity: { startCue: 'gravityWell', cues: { perfect: cue('SLING', 'gravityWell') },
    gauge: { icon: '◎', label: 'GRAVITY', bg: '#140826cc', accent: '#ffd066', labelColor: '#f4e4ff', transition: SMOOTH,
      update: (r, icon, value, cache) => {
        const boost = Math.round((r.ride - 1) * 100);
        const dir = r.wind.x >= 0 ? (r.wind.y >= 0 ? '↗' : '↘') : (r.wind.y >= 0 ? '↖' : '↙');
        setGaugeText(value, boost > 2 ? `SLING +${boost}%` : `PULL ${dir}`, cache);
        setGaugeTransform(icon, `scale(${(1 + boost * 0.012).toFixed(2)})`, cache);
      } } },
  prism: { startCue: 'prismLock', cues: { perfect: cue('RAIL', 'prismLock') },
    gauge: { icon: '◇', label: 'PRISM', bg: '#0c202acc', accent: '#7fffe0', labelColor: '#e6fff8', transition: SMOOTH,
      update: (r, icon, value, cache) => {
        const pct = Math.round((r.ride - 1) * 100);
        setGaugeText(value, pct >= 0 ? `RAIL +${pct}%` : `DRIFT ${pct}%`, cache);
        setGaugeTransform(icon, `rotate(${Math.round(r.prism * 90)}deg)`, cache);
      } } },
  aether: { startCue: 'aetherLift', cues: { perfect: cue('SOAR', 'aetherLift') },
    gauge: { icon: '✦', label: 'AETHER', bg: '#10203acc', accent: '#ffe29a', labelColor: '#e6f7ff', transition: SMOOTH,
      update: (r, icon, value, cache) => {
        const pct = Math.round((r.ride - 1) * 100);
        setGaugeText(value, pct >= 0 ? `GLIDE +${pct}%` : `LOW ${pct}%`, cache);
        setGaugeTransform(icon, `translateY(${(-r.aether * 5).toFixed(1)}px)`, cache);
      } } },
  resonance: { startCue: 'resonanceChord', cues: { perfect: cue('CHORD', 'resonanceChord'), miss: cue('BREAK', 'resonanceBreak') },
    gauge: { icon: '♪', label: 'RESONANCE', bg: '#1a1230cc', accent: '#7fffe0', labelColor: '#fff0c8', transition: SMOOTH,
      update: (r, icon, value, cache) => {
        const pct = Math.round((r.ride - 1) * 100);
        const tag = r.resonanceBroke > 0 ? `DAMP ${pct}%` : r.resonanceChord ? `CHORD +${pct}%` : `PULSE +${Math.max(0, pct)}%`;
        setGaugeText(value, tag, cache);
        setGaugeTransform(icon, `scale(${(1 + r.resonance * 0.25).toFixed(2)})`, cache);
      } } },
  aperture: { startCue: 'skyApertureStart', cues: { perfect: cue('LOCK', 'skyApertureLock') },
    gauge: { icon: '◈', label: 'APERTURE', bg: '#1d1328cc', accent: '#ffca68', labelColor: '#fff1cc', transition: SMOOTH,
      update: (r, icon, value, cache) => {
        const pct = Math.round((r.apertureOpen || 1) * 100);
        const tag = r.aperturePinched > 0 ? `PINCH ${pct}%` : r.apertureLock > 0.08 ? `LOCK ${pct}%` : `IRIS ${pct}%`;
        setGaugeText(value, tag, cache);
        setGaugeTransform(icon, `rotate(${Math.round((r.apertureLock || 0) * 45)}deg) scale(${(0.84 + (r.apertureOpen || 1) * 0.26).toFixed(2)})`, cache);
      } } },
  carve: { startCue: 'skyCarveStart', cues: { perfect: cue('CARVE', 'skyCarveFlow') },
    gauge: { icon: '↝', label: 'CARVE', bg: '#0c1f30cc', accent: '#6ef3ff', labelColor: '#e6f9ff', transition: SMOOTH,
      update: (r, icon, value, cache) => {
        const pct = Math.round((r.carve || 0) * 100);
        const tag = pct >= 80 ? `FLOW ${pct}%` : `ARC ${pct}%`;
        setGaugeText(value, tag, cache);
        setGaugeTransform(icon, `skewX(${Math.round((r._carveSign || 0) * (r.carve || 0) * 18)}deg)`, cache);
      } } },
  overburn: { startCue: 'skyOverburnStart', cues: { perfect: cue('VENT', 'skyOverburnVent') },
    gauge: { icon: '▲', label: 'OVERBURN', bg: '#260d14cc', accent: '#ff8a42', labelColor: '#ffe9d6', transition: SMOOTH,
      update: (r, icon, value, cache) => {
        const pct = Math.round((r.overburn || 0) * 100);
        const tag = r.flameout > 0 ? 'FLAMEOUT' : pct >= 70 ? `REDLINE ${pct}%` : `CORE ${pct}%`;
        setGaugeText(value, tag, cache);
        setGaugeTransform(icon, `scale(${(0.92 + (r.overburn || 0) * 0.32).toFixed(2)})`, cache);
      } } },
  prismLock: { startCue: 'skyApertureStart', cues: { perfect: cue('KEYLOCK', 'skyApertureLock') },
    gauge: { icon: '◇', label: 'KEYSTONE', bg: '#121736cc', accent: '#ffcf66', labelColor: '#eef7ff', transition: SMOOTH,
      update: (r, icon, value, cache) => {
        const pct = Math.round((r.keystone || 0) * 100);
        const tag = pct >= 70 ? `WIDE ${pct}%` : pct >= 20 ? `LOCK ${pct}%` : `SEAL ${pct}%`;
        setGaugeText(value, tag, cache);
        setGaugeTransform(icon, `rotate(${Math.round((r.keystone || 0) * 45)}deg) scale(${(0.84 + (r.keystone || 0) * 0.34).toFixed(2)})`, cache);
      } } },
  phaseShift: { startCue: 'phaseShiftSolar', cues: { perfect: cue('PHASE SYNC', 'phaseShiftVoid') },
    gauge: { icon: '◈', label: 'PHASE', bg: '#1a1134cc', accent: '#d49bff', labelColor: '#fff5e0', transition: SMOOTH,
      update: (r, icon, value, cache) => {
        const pct = Math.round((r.phaseSync || 0) * 100);
        const side = (r.phasePolarity || 1) > 0 ? 'SOLAR' : 'VOID';
        setGaugeText(value, `${side} ${pct}%`, cache);
        setGaugeTransform(icon, `rotate(${(r.phasePolarity || 1) > 0 ? 0 : 180}deg) scale(${(0.88 + (r.phaseSync || 0) * 0.3).toFixed(2)})`, cache);
      } } },
};

export class SkyRun {
  constructor(renderer, sound, toggleSound, onRumble = null) {
    this.renderer = renderer;
    this.sound = sound;
    this.onRumble = onRumble;
    this.score = new FlightScore(sound);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(46, 1, .2, 900);
    this.camera.layers.enable(1);
    this._camFov = this.camera.fov;
    this._camAspect = this.camera.aspect;
    this.sky = this.scene.background = paintSky();
    this.scene.add(new THREE.HemisphereLight(0xffeeee, 0x9982ff, 1.64));
    const sun = new THREE.DirectionalLight(0xffedc8, 2.45);
    sun.position.set(-4, 7, 1);
    const rim = new THREE.DirectionalLight(0xff8b66, 3.2);
    rim.position.set(3, 2, -5);
    this.scene.add(sun, rim);
    const { craft, jets, trails } = makeKite();
    this.craft = craft;
    this.jets = jets;
    this.trails = trails;
    this._camPunch = 0;
    this.scene.add(craft, trails.group);
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.time = 0;
    this.target = new THREE.Vector3();
    this.ghost = craft.clone();
    const hologram = new THREE.MeshBasicMaterial({ color: 0x73ffff, transparent: true, opacity: .28, depthWrite: false });
    this.ghost.traverse(child => {
      if (child.isLine) child.visible = false;
      else if (child.isMesh) child.material = hologram;
    });
    this.ghost.scale.setScalar(.65);
    this.ghost.visible = false;
    this.scene.add(this.ghost);
    this.mode = 'title';
    this.inStation = false;
    this.onStationExit = null;
    this.onStationFinish = null;
    this.bind(toggleSound);
  }

  medalStats() {
    let gold = 0, medals = 0, flown = 0;
    for (let i = 0; i < COURSES.length; i++) {
      const b = this.best?.[i] ?? readBest(i);
      if (!b) continue;
      flown++;
      const m = flightMedal(COURSES[i], b.time)?.name;
      if (m) medals++;
      if (m === 'Gold') gold++;
    }
    return { gold, medals, flown, total: COURSES.length };
  }

  openFromStation({ locationName = 'Station Arcade', onExit = null, onFinish = null } = {}) {
    this.inStation = true;
    this.onStationExit = onExit;
    this.onStationFinish = onFinish;
    document.body.classList.add('arcade-station');
    $('flight')?.classList.add('station-console');
    const bar = $('arcadeConsoleBar');
    if (bar) bar.hidden = false;
    const titleEl = $('arcadeConsoleTitle');
    if (titleEl) titleEl.textContent = `${locationName.toUpperCase()} · SKY RUN MK-IV`;
    const exitBtn = $('exitRun');
    if (exitBtn) exitBtn.textContent = '← \u00A0 Step away from cabinet';
    this.mode = 'title';
    this.show('select');
  }

  closeFromStation() {
    if (!this.inStation && this.mode === 'title') return;
    this.show('title');
  }

  bind(toggleSound) {
    this.keys = new Set();
    this.panel = $('flight').querySelector('.race-menu');
    this.hud = $('flight').querySelector('.telemetry');
    this.hudEls = {
      cue: $('cue'),
      twistTip: $('twistTip'),
      medalPace: $('medalPace'),
      bearing: $('bearing'),
      clock: $('clock'),
      gates: $('gates'),
      nextGate: $('nextGate'),
      velocity: $('velocity'),
      fuel: $('fuel'),
    };
    this._hudCache = Object.create(null);
    const gauge = $('twistGauge');
    this.gauge = { el: gauge, icon: gauge.querySelector('i'), label: gauge.querySelector('small'), value: gauge.querySelector('b') };
    this.best = COURSES.map((_, i) => readBest(i));
    this.buildPicker();
    // Another tab may write bests or filters while this one is open.
    window.addEventListener('storage', e => {
      if (e.key === null) {
        this.best = COURSES.map((_, i) => readBest(i));
        this.filters = loadFilters();
      } else if (e.key?.startsWith(SKY_BEST_KEY_PREFIX)) {
        const i = Number(e.key.slice(SKY_BEST_KEY_PREFIX.length));
        if (!Number.isInteger(i) || i < 0 || i >= COURSES.length) return;
        this.best[i] = readBest(i);
      } else if (e.key === SKY_FILTER_KEY) {
        this.filters = loadFilters();
      } else return;
      if (this.mode === 'select') this.refreshPicker();
      else this.applyFilters();
    });
    $('exitRun').onclick = () => this.show('title');
    if ($('arcadeStepAway')) $('arcadeStepAway').onclick = () => this.show('title');
    $('routes').onclick = () => this.show('select');
    const onToggleSound = () => {
      toggleSound();
      this.syncSound();
    };
    $('titleSound').onclick = $('raceSound').onclick = onToggleSound;
    $('hold').onclick = () => this.pause();
    $('resumeRun').onclick = () => this.show('race');
    if ($('nextCourse')) {
      $('nextCourse').onclick = () => {
        const next = this.nextCourseIndex();
        if (next != null) this.start(next);
      };
    }
    $('retry').onclick = () => this.start(this.index);

    const RACE_KEYS = new Set([
      'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
      'KeyW', 'KeyA', 'KeyS', 'KeyD',
      'KeyQ', 'KeyE',
      'Space', 'ShiftLeft', 'ShiftRight', 'KeyR',
    ]);
    window.addEventListener('keydown', e => {
      const fault = $('fault');
      if (fault && !fault.hidden) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (this.mode === 'title') {
        if (!$('titleScreen').hidden && e.code === 'KeyM' && !e.repeat) onToggleSound();
        return;
      }
      if (e.code === 'KeyM' && !e.repeat) {
        onToggleSound();
      } else if (e.code === 'Escape' && !e.repeat) {
        this.back();
      } else if (this.mode === 'race') {
        if (!RACE_KEYS.has(e.code)) return;
        e.preventDefault();
        this.keys.add(e.code);
        if (e.code === 'KeyR' && !e.repeat) this.start(this.index);
        else if ((e.code === 'KeyQ' || e.code === 'KeyE') && !e.repeat && this.countdown <= 0) {
          this.triggerRoll(e.code === 'KeyQ' ? -1 : 1);
        }
      } else if ((this.mode === 'paused' || this.mode === 'finish') && e.code === 'KeyR' && !e.repeat) {
        e.preventDefault();
        this.start(this.index);
      } else if (this.mode === 'finish' && e.code === 'KeyN' && !e.repeat) {
        const next = this.nextCourseIndex();
        if (next != null) {
          e.preventDefault();
          this.start(next);
        }
      } else if (e.code.startsWith('Arrow')) {
        e.preventDefault();
        this.navigate(e.code.slice(5).toLowerCase());
      }
    });
    window.addEventListener('keyup', e => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.pause());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.pause(); });
    const flight = $('flight');
    flight.addEventListener('click', e => {
      if (this.inStation && this.mode !== 'race' && e.target === flight) this.show('title');
    });
    flight.addEventListener('pointerdown', e => {
      if (this.mode !== 'race' || e.target === $('hold')) return;
      flight.setPointerCapture(e.pointerId);
      if (e.target === $('burn')) this.burn = e.pointerId;
      else this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0 };
    });
    flight.addEventListener('pointermove', e => {
      if (e.pointerId !== this.drag?.id) return;
      this.drag.dx = clamp((e.clientX - this.drag.x) / 46, -1, 1);
      this.drag.dy = clamp((this.drag.y - e.clientY) / 46, -1, 1);
    });
    flight.addEventListener('lostpointercapture', e => {
      if (e.pointerId === this.drag?.id) this.drag = null;
      if (e.pointerId === this.burn) this.burn = null;
    });
  }

  syncSound() {
    const titleBtn = $('titleSound');
    const raceBtn = $('raceSound');
    const unavailable = Boolean(this.sound?.disabled);
    const reason = this.sound?.unavailableReason || '';
    const unavailableTitle = reason ? `Audio unavailable (${reason})` : 'Audio unavailable';
    const tablesError = !unavailable && Boolean(this.sound?.tablesError);
    const tablesErrorTitle = 'Audio cues could not load — click again to retry or reload the page';
    if (titleBtn) {
      titleBtn.disabled = unavailable;
      if (titleBtn.dataset) {
        if (tablesError) titleBtn.dataset.tablesError = 'true';
        else delete titleBtn.dataset.tablesError;
      }
      if (unavailable) {
        titleBtn.removeAttribute('aria-pressed');
        titleBtn.setAttribute('aria-label', 'Audio unavailable');
        titleBtn.title = unavailableTitle;
      } else if (tablesError) {
        titleBtn.setAttribute('aria-pressed', String(!this.sound.muted));
        titleBtn.setAttribute('aria-label', 'Sound (cues failed to load — click or reload to retry)');
        titleBtn.title = tablesErrorTitle;
      } else {
        titleBtn.setAttribute('aria-pressed', String(!this.sound.muted));
        titleBtn.setAttribute('aria-label', 'Sound');
        titleBtn.title = 'Toggle sound (M)';
      }
    }
    if (raceBtn) {
      raceBtn.disabled = unavailable;
      if (raceBtn.dataset) {
        if (tablesError) raceBtn.dataset.tablesError = 'true';
        else delete raceBtn.dataset.tablesError;
      }
      if (unavailable) {
        raceBtn.textContent = 'Audio unavailable';
        raceBtn.removeAttribute('aria-pressed');
        raceBtn.title = unavailableTitle;
      } else if (tablesError) {
        raceBtn.textContent = this.sound.muted ? 'Sound off' : 'Sound on';
        raceBtn.setAttribute('aria-pressed', String(!this.sound.muted));
        raceBtn.title = tablesErrorTitle;
      } else {
        raceBtn.textContent = this.sound.muted ? 'Sound off' : 'Sound on';
        raceBtn.setAttribute('aria-pressed', String(!this.sound.muted));
        raceBtn.title = 'Toggle sound (M)';
      }
    }
  }

  focusStep(dir) {
    const buttons = this.focusable();
    const index = buttons.indexOf(document.activeElement);
    buttons[(index + buttons.length + dir) % buttons.length]?.focus();
  }

  focusable() {
    return [...this.panel.querySelectorAll('button')].filter(b => b.offsetParent && !b.disabled);
  }

  // Arrow keys and the d-pad move to the nearest button on screen in that
  // direction, so the card grid, filter chips and actions share one map.
  // With nothing that way, step through the list instead.
  navigate(dir) {
    const from = document.activeElement;
    const buttons = this.focusable();
    if (!buttons.includes(from)) return this.focusStep(1);
    const best = nearestInDirection(buttons, from, { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[dir]);
    if (best) best.focus();
    else this.focusStep(dir === 'up' || dir === 'left' ? -1 : 1);
  }

  triggerRoll(dir) {
    if (this.mode !== 'race' || !this.run || this.countdown > 0) return false;
    if (!this.run.triggerRoll(dir)) return false;
    this._camPunch = Math.max(this._camPunch, 0.7);
    this.sound.play('kiteRoll', { gain: 0.72, pitch: dir < 0 ? 0.96 : 1.06 });
    this.onRumble?.(0.2, 0.45, 85);
    return true;
  }

  gamepad(x, y, boost, pressed, step) {
    this.pad = { x, y, boost };
    if (this.mode === 'race') {
      if (pressed(9)) this.pause();
      else if (pressed(2)) this.start(this.index);
      else if (pressed(4)) this.triggerRoll(-1);
      else if (pressed(5)) this.triggerRoll(1);
      return;
    }
    const now = performance.now();
    let side = pressed(14) ? -1 : pressed(15) ? 1 : 0;
    if (!side && Math.abs(x) > .6 && Math.abs(x) > Math.abs(y) && now > (this.padNav ?? 0)) side = Math.sign(x);
    if (side) this.padNav = now + 220;
    if (pressed(1) || (pressed(9) && this.mode === 'paused')) this.back();
    else if (pressed(2) && (this.mode === 'paused' || this.mode === 'finish')) this.start(this.index);
    else if (side) this.navigate(side < 0 ? 'left' : 'right');
    else if (step && (pressed(12) || pressed(13) || Math.abs(y) >= Math.abs(x))) this.navigate(step < 0 ? 'up' : 'down');
    else if (pressed(0) && this.panel.contains(document.activeElement)) document.activeElement.click();
  }

  // One card per course, built once. Filters only hide and show them.
  buildPicker() {
    this.filters = loadFilters();
    this._previewBase = null;
    this._previewBaseCtx = null;
    this._previewBaseData = null;
    this._previewObserver = null;
    this._observedCards = new Set();
    this._previewBatchHandle = null;
    this._cardByEl = new Map();
    this._ruleTwist = null;
    this._pickerRuleKey = null;
    this._pointerFocusing = false;
    this._pickerRuleObserver = null;
    const coursesEl = $('courses');
    if (typeof coursesEl?.addEventListener === 'function') {
      coursesEl.addEventListener('pointerdown', () => { this._pointerFocusing = true; }, true);
      const clearPointerFocus = () => { this._pointerFocusing = false; };
      window.addEventListener('pointerup', clearPointerFocus, true);
      window.addEventListener('pointercancel', clearPointerFocus, true);
    }
    const pickerRuleEl = $('pickerRule');
    if (pickerRuleEl && typeof ResizeObserver === 'function') {
      this._pickerRuleObserver = new ResizeObserver(() => this.syncPickerRuleClearance());
      this._pickerRuleObserver.observe(pickerRuleEl);
    }
    this.cards = COURSES.map((course, i) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'course-card';
      const twistKey = course.twist ?? 'classic';
      card.onclick = () => this.start(i);
      card.onfocus = () => {
        this._ruleTwist = twistKey;
        this.updatePickerRule(twistKey);
        this.syncPickerRuleClearance(card);
      };
      card.onpointerenter = () => {
        this._ruleTwist = twistKey;
        this.updatePickerRule(twistKey);
      };
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 150;
      const medalEl = document.createElement('span');
      medalEl.className = 'cc-medal';
      const body = document.createElement('span');
      body.className = 'cc-body';
      const twist = twistOf(course), level = courseDifficulty(course);
      const name = document.createElement('b');
      name.textContent = course.name;
      const meta = document.createElement('span');
      meta.className = 'cc-meta';
      const style = document.createElement('i');
      style.className = 'cc-twist';
      style.dataset.twist = course.twist ?? 'classic';
      if (twist.group) style.dataset.twistGroup = twist.group;
      style.textContent = twist.name;
      const tier = document.createElement('span');
      tier.className = 'cc-tier';
      tier.dataset.tier = level.tier;
      tier.textContent = level.name;
      tier.setAttribute('aria-label', 'Difficulty ' + level.name);
      meta.append(style, tier);
      const bestEl = document.createElement('span');
      bestEl.className = 'cc-best';
      body.append(name, meta, bestEl);
      card.append(canvas, medalEl, body);
      card.title = twist.name + ': ' + twist.blurb;
      const item = document.createElement('li');
      item.append(card);
      $('courses').append(item);
      const entry = { card, item, canvas, medalEl, bestEl, medal: null, best: null, painted: false, course, index: i, tier: level.tier, twist: course.twist ?? 'classic' };
      this._cardByEl.set(card, entry);
      return entry;
    });
    this._filterRows = FILTERS.map(f => ({ ...f }));
    this._filterCounts = {};
    for (const f of this._filterRows) {
      const rowCounts = Object.create(null);
      for (const [value] of f.options) rowCounts[value] = 0;
      this._filterCounts[f.key] = rowCounts;
      const row = document.createElement('div');
      row.className = 'filter-row';
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', f.label);
      const label = document.createElement('small');
      label.textContent = f.label;
      row.append(label);
      f.chips = f.options.map(([value, text]) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'chip';
        chip.dataset.value = value;
        const countEl = document.createElement('em');
        chip.append(text, ' ', countEl);
        chip.onclick = () => {
          if (chip.disabled) return;
          this.filters[f.key] = value;
          if (f.key === 'twist') this._ruleTwist = (value === 'all' || value === SPECIALTY_TWIST) ? null : value;
          if (this._filterRows.every(({ key }) => this.filters[key] === 'all')) storage.removeItem(SKY_FILTER_KEY);
          else storage.setJSON(SKY_FILTER_KEY, this.filters);
          this.applyFilters();
        };
        if (f.key === 'twist' && value !== 'all' && value !== SPECIALTY_TWIST) {
          chip.onfocus = () => this.updatePickerRule(value);
        }
        row.append(chip);
        return { chip, countEl, value };
      });
      if (f.key === 'twist') {
        this._styleFilter = f;
        f.reset = document.createElement('button');
        f.reset.type = 'button';
        f.reset.className = 'chip';
        f.reset.textContent = 'Clear filters';
        f.reset.onclick = () => $('clearFilters').click();
        row.append(f.reset);
      }
      $('filters').append(row);
    }
    $('clearFilters').onclick = () => {
      this._filterRows.forEach(f => { this.filters[f.key] = 'all'; });
      this._ruleTwist = null;
      storage.removeItem(SKY_FILTER_KEY);
      this.applyFilters();
      this.cards[0].card.focus();
    };
  }

  updatePickerRule(twistKey) {
    const el = $('pickerRule');
    if (!el) return;
    const twist = twistKey ? TWISTS[twistKey] : null;
    if (!twist) {
      if (this._pickerRuleKey !== null) {
        this._pickerRuleKey = null;
        el.hidden = true;
        el.replaceChildren();
        this.syncPickerRuleClearance();
      }
      return;
    }
    if (this._pickerRuleKey === twistKey) return;
    this._pickerRuleKey = twistKey;
    const badge = document.createElement('i');
    badge.className = 'cc-twist';
    badge.dataset.twist = twistKey;
    if (twist.group) badge.dataset.twistGroup = twist.group;
    badge.textContent = twist.name;
    const text = document.createElement('span');
    text.textContent = twist.blurb;
    el.replaceChildren(badge, text);
    el.hidden = false;
    this.syncPickerRuleClearance();
  }

  // Keep .race-menu's scroll-padding-top synced to the sticky #pickerRule height
  // and scroll focused cards clear if the rule strip overlaps or grows on focus.
  syncPickerRuleClearance(focusTarget = null) {
    const panel = this.panel;
    const el = $('pickerRule');
    if (!panel?.style || typeof panel.style.setProperty !== 'function') return;
    if (!el || el.hidden || this.mode !== 'select') {
      panel.style.removeProperty('--picker-rule-clearance');
      return;
    }
    if (typeof el.getBoundingClientRect !== 'function') return;
    const ruleRect = el.getBoundingClientRect();
    const clearance = ruleRect.height > 0 ? Math.ceil(ruleRect.height + 12) : 0;
    if (clearance > 0) panel.style.setProperty('--picker-rule-clearance', `${clearance}px`);
    else panel.style.removeProperty('--picker-rule-clearance');
    if (!focusTarget || this._pointerFocusing || typeof focusTarget.getBoundingClientRect !== 'function') return;
    const cardRect = focusTarget.getBoundingClientRect();
    if (cardRect.height <= 0 || ruleRect.height <= 0) return;
    const minTop = ruleRect.bottom + 8;
    if (cardRect.top < minTop) {
      panel.scrollTop = Math.max(0, panel.scrollTop - Math.ceil(minTop - cardRect.top));
    }
  }
  clearSavedProgress() {
    clearSkyRunStorage();
    this.best.fill(null);
    this.filters = loadFilters({ readSaved: false });
    // Refresh on next open if previews have not yet been built.
    if (this.previewed) this.refreshPicker();
    else this.applyFilters();
  }

  // Refresh each card's best time and medal, then the filters and progress.
  refreshPicker() {
    let gold = 0, medals = 0, flown = 0;
    for (const c of this.cards) {
      c.best = this.best[c.index];
      c.medal = flightMedal(c.course, c.best?.time)?.name ?? null;
      c.card.dataset.medal = c.medal ?? '';
      c.medalEl.textContent = c.medal ?? (c.best ? 'Flown' : 'New');
      c.medalEl.dataset.state = c.medal ? 'medal' : c.best ? 'flown' : 'new';
      c.bestEl.textContent = (c.best ? 'Best ' + formatTime(c.best.time) : 'Gold ≤ ' + c.course.medals[0].limit + 's')
        + ' · ' + c.course.points.length + ' gates';
      if (c.medal === 'Gold') gold++;
      if (c.medal) medals++;
      if (c.best) flown++;
    }
    $('progress').replaceChildren(...[[gold, 'gold'], [medals, 'medals'], [flown, 'flown']].map(([n, label]) => {
      const cell = document.createElement('span');
      const b = document.createElement('b');
      b.textContent = n;
      cell.append(b, ' / ' + COURSES.length + ' ' + label);
      return cell;
    }));
    this.previewed = true;
    this.applyFilters();
  }

  applyFilters() {
    const tierFilter = this.filters.tier;
    const progressFilter = this.filters.progress;
    const twistFilter = this.filters.twist;
    const tierNum = tierFilter === 'all' ? -1 : Number(tierFilter);
    const tierCounts = this._filterCounts.tier;
    const progressCounts = this._filterCounts.progress;
    const twistCounts = this._filterCounts.twist;
    for (const k in tierCounts) tierCounts[k] = 0;
    for (const k in progressCounts) progressCounts[k] = 0;
    for (const k in twistCounts) twistCounts[k] = 0;

    let shown = 0;
    let firstVisibleTwist = null;
    for (const c of this.cards) {
      const tierOk = tierNum < 0 || c.tier === tierNum;
      const progressOk = progressFilter === 'all'
        || (progressFilter === 'unflown' ? !c.best
          : progressFilter === 'medal' ? !!c.medal
            : progressFilter === 'gold' ? c.medal === 'Gold' : c.medal !== 'Gold');
      const twistOk = twistFilter === 'all'
        || (twistFilter === SPECIALTY_TWIST ? SINGLE_TWIST_SET.has(c.twist) : c.twist === twistFilter);

      const visible = tierOk && progressOk && twistOk;
      c.item.hidden = c.card.hidden = !visible;
      if (visible) {
        shown++;
        if (firstVisibleTwist === null) firstVisibleTwist = c.twist;
      }

      if (progressOk && twistOk) {
        tierCounts.all++;
        tierCounts[String(c.tier)]++;
      }
      if (tierOk && twistOk) {
        progressCounts.all++;
        if (!c.best) progressCounts.unflown++;
        if (c.medal) progressCounts.medal++;
        if (c.medal === 'Gold') progressCounts.gold++;
        else progressCounts.nogold++;
      }
      if (tierOk && progressOk) {
        twistCounts.all++;
        if (SINGLE_TWIST_SET.has(c.twist)) twistCounts[SPECIALTY_TWIST]++;
        else if (c.twist in twistCounts) twistCounts[c.twist]++;
      }
    }

    // Each chip counts the courses it would show alongside the other rows.
    for (const f of this._filterRows) {
      const counts = this._filterCounts[f.key];
      const selected = this.filters[f.key];
      for (const { chip, countEl, value } of f.chips) {
        const isSelected = selected === value;
        const count = counts[value];
        const isDisabled = !isSelected && count === 0;
        chip.setAttribute('aria-pressed', String(isSelected));
        chip.disabled = isDisabled;
        if (isDisabled) chip.setAttribute('aria-disabled', 'true');
        else chip.removeAttribute('aria-disabled');
        countEl.textContent = count;
      }
    }

    this._styleFilter.reset.hidden = tierFilter === 'all' && progressFilter === 'all' && twistFilter === 'all';
    $('noMatch').hidden = shown > 0;
    const status = shown ? `Showing ${shown} of ${this.cards.length} courses` : 'No courses match these filters';
    if ($('filterStatus').textContent !== status) $('filterStatus').textContent = status;
    const ruleTwist = (twistFilter !== 'all' && twistFilter !== SPECIALTY_TWIST)
      ? twistFilter
      : (this._ruleTwist && (twistFilter === 'all' || SINGLE_TWIST_SET.has(this._ruleTwist))
        ? this._ruleTwist
        : firstVisibleTwist);
    this.updatePickerRule(ruleTwist);
    if (this.mode === 'select') this.syncPreviewObservation();
  }

  // Prepare the shared 320x150 cropped sky base once for card previews.
  ensurePreviewBase() {
    if (this._previewBase) return this._previewBase;
    const sky = this.sky.image;
    const base = document.createElement('canvas');
    base.width = 320;
    base.height = 150;
    const crop = sky.height * base.width / base.height;
    const baseCtx = base.getContext('2d');
    baseCtx.drawImage(sky, (sky.width - crop) * .6, 0, crop, sky.height, 0, 0, base.width, base.height);
    this._previewBase = base;
    this._previewBaseCtx = baseCtx;
    this._previewBaseData = null;
    return base;
  }

  // Paint one course card preview at most once.
  paintCardPreview(c) {
    if (!c || c.painted) return false;
    const base = this.ensurePreviewBase();
    const ctx = c.canvas.getContext('2d');
    const look = COURSE_LOOK[c.index] ?? COURSE_LOOK[0];
    const pal = look.canyon;
    const { width: w, height: h } = c.canvas;
    const native = 'filter' in ctx;
    let sourceData = null;
    if (look.tint && !native) {
      this._previewBaseData ??= this._previewBaseCtx.getImageData(0, 0, base.width, base.height);
      sourceData = this._previewBaseData;
    }
    drawFiltered(ctx, base, look.tint, { native, sourceData });
    if (c.twist === 'blackout') {
      ctx.fillStyle = '#05040fa0';
      ctx.fillRect(0, 0, w, h);
    }
    const fog = ctx.createLinearGradient(0, h * .45, 0, h);
    fog.addColorStop(0, hex(look.fog ?? 0xffab99) + '00');
    fog.addColorStop(1, hex(look.fog ?? 0xffab99) + 'aa');
    ctx.fillStyle = fog;
    ctx.fillRect(0, 0, w, h);
    silhouette(ctx, twistOf(c.course).kit, c.index, pal, w, h);
    trace(ctx, c.course, pal, w, h, c.twist);
    c.painted = true;
    if (this._previewObserver && this._observedCards.has(c)) {
      this._previewObserver.unobserve(c.card);
      this._observedCards.delete(c);
    }
    return true;
  }

  // Each card shows the course's own tinted sky, its twist's scenery in
  // silhouette, and the gate path as the pilot will see it from behind.
  paintPreviews() {
    this.previewed = true;
    if (this.mode === 'select') this.syncPreviewObservation();
  }

  syncPreviewObservation() {
    if (this.mode !== 'select') return;
    let hasUnpainted = false;
    for (const c of this.cards) {
      if (!c.painted) {
        hasUnpainted = true;
        break;
      }
    }
    if (!hasUnpainted) {
      this.stopPreviewObserver();
      return;
    }
    if (typeof IntersectionObserver === 'function') {
      if (!this._previewObserver) {
        this._previewObserver = new IntersectionObserver(entries => {
          if (this.mode !== 'select') return;
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const c = this._cardByEl.get(entry.target);
            if (c && !c.card.hidden && !c.painted) this.paintCardPreview(c);
          }
          if (this.cards.every(c => c.painted)) this.stopPreviewObserver();
        }, { root: this.panel, rootMargin: '200px 0px' });
      }
      for (const c of this.cards) {
        if (c.painted || c.card.hidden) {
          if (this._observedCards.has(c)) {
            this._previewObserver.unobserve(c.card);
            this._observedCards.delete(c);
          }
        } else if (!this._observedCards.has(c)) {
          this._previewObserver.observe(c.card);
          this._observedCards.add(c);
        }
      }
    } else {
      this.schedulePreviewBatch();
    }
  }

  schedulePreviewBatch() {
    if (this.mode !== 'select' || this._previewBatchHandle != null) return;
    const schedule = typeof requestAnimationFrame === 'function'
      ? cb => ({ raf: true, id: requestAnimationFrame(cb) })
      : cb => ({ raf: false, id: setTimeout(cb, 0) });
    this._previewBatchHandle = schedule(() => {
      this._previewBatchHandle = null;
      if (this.mode !== 'select') return;
      let painted = 0;
      const BATCH_SIZE = 4;
      for (const c of this.cards) {
        if (c.painted || c.card.hidden) continue;
        this.paintCardPreview(c);
        if (++painted >= BATCH_SIZE) break;
      }
      if (this.cards.some(c => !c.painted && !c.card.hidden)) {
        this.schedulePreviewBatch();
      }
    });
  }

  stopPreviewObserver() {
    if (this._previewObserver) {
      this._previewObserver.disconnect();
      this._previewObserver = null;
    }
    this._observedCards?.clear();
    if (this._previewBatchHandle != null) {
      if (this._previewBatchHandle.raf && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(this._previewBatchHandle.id);
      } else {
        clearTimeout(this._previewBatchHandle.id);
      }
      this._previewBatchHandle = null;
    }
  }

  pause() {
    if (this.mode === 'race') this.show('paused');
  }

  back() {
    if (this.mode === 'race') {
      this.pause();
      return;
    }
    if (this.mode === 'paused') {
      this.show('race');
      return;
    }
    if (this.mode === 'finish') {
      this.show('select');
      return;
    }
    if (this.mode === 'select') {
      this.show('title');
    }
  }

  // Bring the arcade in line with a hash route (see parseSkyRoute). Calling it
  // again for the screen already showing does nothing, so popstate and
  // hashchange can both call it.
  route(hash = location.hash) {
    const index = parseSkyRoute(hash);
    if (index === null) {
      if (this.mode !== 'title') this.show('title');
    } else if (index < 0) {
      // An unknown course falls back to the picker and its own address.
      if (this.mode !== 'select') this.show('select');
      else if (location.hash !== '#/sky') history.replaceState(history.state, '', '#/sky');
    } else if (!(this.run && this.index === index)) this.start(index);
  }

  // Keep the address bar on the screen showing. Going deeper pushes a history
  // entry, so Back walks out of a race to the picker and then to the title.
  // Going back up returns through those entries when this session pushed
  // them, and otherwise replaces the current one.
  syncUrl() {
    if (this.inStation) return;
    const depth = this.mode === 'title' ? 0 : this.mode === 'select' ? 1 : 2;
    const course = COURSES[this.index];
    const hash = ['', '#/sky', '#/sky/' + courseSlug(course ?? COURSES[0])][depth];
    this.baseTitle ??= document.title;
    document.title = depth === 2 ? course.name + ' · Sky Run · ' + this.baseTitle
      : depth === 1 ? 'Sky Run · ' + this.baseTitle : this.baseTitle;
    if (location.hash === hash) return;
    const state = history.state?.sky, root = history.state?.root;
    const url = hash || location.pathname + location.search;
    if (depth === (state ?? -1) + 1 || (state == null && depth > 0 && !location.hash)) {
      history.pushState({ sky: depth, root: root ?? state ?? depth - 1 }, '', url);
    } else if (state != null && depth < state && depth >= root) {
      history.go(depth - state);
    } else history.replaceState({ sky: depth }, '', url);
  }

  nextCourseIndex(from = this.index) {
    if (!Number.isInteger(from) || from < 0 || from >= COURSES.length - 1) return null;
    for (let i = from + 1; i < this.cards.length; i++) {
      if (!this.cards[i]?.card?.hidden) return i;
    }
    return from + 1;
  }

  show(mode) {
    const prevMode = this.mode;
    this.mode = mode;
    if (mode !== 'select') this.stopPreviewObserver();
    this.syncUrl();
    if (mode !== 'race') this.score.update(false);
    this.keys.clear();
    this.drag = this.burn = this.pad = null;
    const title = mode === 'title', select = mode === 'select', paused = mode === 'paused';
    document.body.classList.toggle('racing', !title);
    $('flight').hidden = title;
    $('flight').classList.toggle('in-race', this.inStation && mode === 'race');
    this.hud.hidden = mode !== 'race';
    this.panel.hidden = !this.hud.hidden;
    if (title || select) {
      this.run = null;
      if (this.track) this.track.root.visible = false;
      this.trails?.reset();
      this.ghost.visible = false;
      this.scene.fog = null;
      this.tintSky(0);
      this.camera.rotation.set(0, 0, 0);
      this.camera.fov = 46;
    }
    if (title) {
      this.syncSound();
      releaseFocus($('flight'), { restore: false });
      if (this.inStation) {
        this.inStation = false;
        document.body.classList.remove('arcade-station');
        $('flight')?.classList.remove('station-console', 'in-race');
        const bar = $('arcadeConsoleBar');
        if (bar) bar.hidden = true;
        const exitBtn = $('exitRun');
        if (exitBtn) exitBtn.textContent = '← \u00A0 Back to title';
        const onExit = this.onStationExit;
        this.onStationExit = null;
        this.onStationFinish = null;
        onExit?.();
        return;
      }
      $('titleRun').focus();
      return;
    }
    // The overlay covers the title screen, so Tab stays inside it; while
    // racing the keydown handler below swallows keys, so a focused HUD
    // button cannot be triggered by Space or Enter.
    trapFocus($('flight'), { initial: false, returnTo: $('titleRun') });
    if (!this.panel.hidden) {
      this.syncSound();
      $('picker').hidden = !select;
      this.panel.classList.toggle('picking', select);
      $('medalReport').hidden = select;
      const finish = mode === 'finish';
      const nextIndex = finish ? this.nextCourseIndex() : null;
      const medal = finish && this.run ? flightMedal(this.run.course, this.run.time) : null;
      const promoteNext = Boolean(finish && medal && nextIndex != null);
      const nextBtn = $('nextCourse');
      if (nextBtn) {
        nextBtn.hidden = !finish || nextIndex == null;
        if (nextIndex != null) setLaunchLabel(nextBtn, 'Next course: ' + COURSES[nextIndex].name);
        nextBtn.classList.toggle('accent', promoteNext);
      }
      $('resumeRun').hidden = !paused;
      $('retry').hidden = $('routes').hidden = select;
      setLaunchLabel($('retry'), paused ? 'Restart' : 'Fly again');
      $('retry').classList.toggle('accent', finish && !promoteNext);
      $('raceTitle').textContent = select ? 'Sky Run' : paused ? 'Paused' : 'Course Complete';
      if (select) {
        const input = matchMedia('(pointer: coarse)').matches ? 'Drag to steer. Hold BOOST to accelerate.'
          : 'Steer with WASD or arrows and boost with Space or Shift, and press R to restart. On gamepad, use the left stick and A.';
        $('summary').textContent = input + ' Hit inner rings to refuel faster. Each miss adds 3 seconds to the clock.';
        this.refreshPicker();
      } else this.showReport();
      document.activeElement?.blur?.();
      let target = null;
      if (select) {
        const nextCard = prevMode === 'finish' ? this.cards[this.nextCourseIndex()]?.card : null;
        const last = this.cards[this.index ?? 0]?.card;
        const first = this.cards.find(c => !c.card.hidden)?.card ?? null;
        target = nextCard && !nextCard.hidden ? nextCard : last && !last.hidden ? last : first;
      } else if (paused) {
        target = $('resumeRun');
      } else if (finish) {
        target = promoteNext && nextBtn && !nextBtn.hidden ? nextBtn : $('retry');
      }
      if (target && !target.hidden) target.focus();
      else this.focusStep(1);
    } else document.activeElement.blur();
  }

  showReport() {
    const r = this.run;
    const best = this.best[this.index];
    const headline = document.createElement('b');
    headline.textContent = r.course.name + ' · ' + formatTime(r.time);
    if (r.finished) headline.textContent += this.record ? ' · Personal best' : ' · Best ' + formatTime(best.time);
    const avgSpd = r.elapsed > 0.05 ? Math.round(r.d / r.elapsed) : Math.round(r.course.speed);
    const statsLine = r.hits + '/' + r.gates.length + ' gates cleared · ' + r.perfect + ' perfect · max ×' + (r.maxChain || 0) + ' · avg ' + avgSpd + ' m/s · +' + r.penalty + 's' + (r.rebated > 0 ? ' · −' + r.rebated.toFixed(2) + 's banked' : '');
    $('summary').replaceChildren(headline, statsLine);
    if (r.missed.length) {
      const misses = document.createElement('div');
      misses.textContent = (r.missed.length === 1 ? 'Missed gate ' : 'Missed gates ') + r.missed.join(', ');
      $('summary').append(misses);
    }

    const time = r.projectedTime;
    const medal = flightMedal(r.course, time);
    const { medals } = r.course;
    $('targets').replaceChildren(...medals.map(target => {
      const cell = document.createElement('div');
      cell.dataset.medal = target.name;
      cell.classList.toggle('active', target === medal);
      const limit = document.createElement('b');
      limit.textContent = target.limit + 's';
      cell.append(target.name, limit);
      return cell;
    }));
    const note = $('medalNote');
    const reportTwist = $('reportTwist');
    if (reportTwist) {
      if (r.twist === 'classic') {
        reportTwist.hidden = true;
        reportTwist.replaceChildren();
      } else {
        const twist = twistOf(r.course);
        const badge = document.createElement('i');
        badge.className = 'cc-twist';
        badge.dataset.twist = r.twist;
        if (twist.group) badge.dataset.twistGroup = twist.group;
        badge.textContent = twist.name;
        const rule = document.createElement('span');
        rule.textContent = twist.blurb;
        reportTwist.replaceChildren(badge, rule);
        reportTwist.hidden = false;
      }
    }
    if (!r.finished) {
      note.textContent = time == null ? 'Cross the first gate to see your pace.'
        : 'Projected finish ' + formatTime(time) + (medal ? ' · ' + medal.name + ' pace' : ' · Outside medals');
      return;
    }
    $('raceTitle').textContent = this.record ? 'New Personal Best' : medal ? medal.name + ' Earned' : 'Course Complete';
    note.textContent = medal ? medal.name + ' earned' : 'No medal';
    const next = medal ? medals[medals.indexOf(medal) - 1] : medals.at(-1);
    if (next) {
      const gap = Math.round(time * 1000) - next.limit * 1000;
      note.textContent += ' · ' + (gap / 1000).toFixed(3) + 's to ' + next.name;
    }
  }

  tintSky(index) {
    if (this.tint === index) return;
    this.tint = index;
    if (this.scene.background !== this.sky) this.scene.background.dispose();
    // A blackout run dims its sky further so the lit gates carry the lane.
    const night = COURSES[index]?.twist === 'blackout';
    const filter = [COURSE_LOOK[index]?.tint, night && 'brightness(.62) saturate(.8)'].filter(Boolean).join(' ');
    if (!index || !filter) {
      this.scene.background = this.sky;
      return;
    }
    const image = this.sky.image;
    const copy = document.createElement('canvas');
    copy.width = image.width;
    copy.height = image.height;
    drawFiltered(copy.getContext('2d'), image, filter);
    this.scene.background = new THREE.CanvasTexture(copy);
    this.scene.background.colorSpace = THREE.SRGBColorSpace;
  }

  start(index) {
    this.track ??= new Raceway(this.scene);
    const look = COURSE_LOOK[index] ?? COURSE_LOOK[0];
    const twist = twistOf(COURSES[index]);
    this.track.setCourse(index, look.canyon, twist.kit);
    this.track.root.visible = true;
    this.tintSky(index);
    const night = COURSES[index].twist === 'blackout';
    this.scene.fog = new THREE.Fog(look.fog ?? 0xffab99, night ? 16 : 52, night ? 165 : 362);
    this.run = new Flight(index);
    this.index = index;
    this.countdown = 2.4;
    this.feedback = 0;
    this.remainder = 0;
    this._camPunch = 0;
    this.trails?.reset();
    this.show('race');
    this._hudCache = Object.create(null);
    $('route').textContent = (this.run.course.name + (this.run.twist === 'classic' ? '' : ' · ' + twist.name)).toUpperCase();
    this._setHudText('twistTip', this.run.twist === 'classic' ? '' : (twist.tip ?? twist.blurb));
    this.twistUI = TWIST_UI[this.run.twist] ?? {};
    const { el, icon, label, value } = this.gauge, gauge = this.twistUI.gauge;
    if (gauge) {
      // Unset theme keys fall back to the .twist-gauge defaults in styles.css.
      for (const [prop, v] of [['--tg-bg', gauge.bg], ['--tg-accent', gauge.accent], ['--tg-label', gauge.labelColor], ['--tg-transition', gauge.transition]]) {
        if (v) el.style.setProperty(prop, v);
        else el.style.removeProperty(prop);
      }
      icon.textContent = gauge.icon;
      label.textContent = gauge.label;
    }
    icon.style.transform = '';
    value.textContent = '';
    this._hudCache.gaugeTransform = '';
    this._hudCache.gaugeValue = '';
    // A gauge with a visibility test (reversal) stays hidden until it passes,
    // so it never flickers on through the countdown.
    const gaugeHidden = !gauge || (gauge.visible ? !gauge.visible(this.run) : false);
    el.hidden = gaugeHidden;
    this._hudCache.gaugeHidden = gaugeHidden;
    this.hudEls.fuel.parentElement.classList.toggle('fumes', this.run.twist === 'fumes');
    this.updatePace();
    this.sound.play('chime');
    if (this.twistUI.startCue) this.sound.play(this.twistUI.startCue);
  }

  _setHudText(key, text) {
    const s = String(text);
    if (this._hudCache[key] === s) return;
    this._hudCache[key] = s;
    this.hudEls[key].textContent = s;
  }

  syncCameraProjection() {
    const { camera } = this;
    if (camera.fov === this._camFov && camera.aspect === this._camAspect) return;
    this._camFov = camera.fov;
    this._camAspect = camera.aspect;
    camera.updateProjectionMatrix();
  }

  updatePace() {
    const r = this.run;
    const medal = flightMedal(r.course, r.projectedTime);
    const label = !r.next ? 'Gold ≤ ' + r.course.medals[0].limit + 's' : medal ? medal.name + ' pace' : 'Off pace';
    const medalName = medal?.name ?? '';
    const cache = this._hudCache;
    if (cache.medalPace === label && cache.medalPaceMedal === medalName) return;
    const pace = this.hudEls.medalPace;
    if (cache.medalPace !== label) {
      pace.textContent = label;
      cache.medalPace = label;
    }
    if (cache.medalPaceMedal !== medalName) {
      pace.dataset.medal = medalName;
      cache.medalPaceMedal = medalName;
    }
  }

  advance(dt) {
    const r = this.run;
    this.feedback -= dt;
    if (this.countdown > 0) {
      const previous = Math.ceil(this.countdown / .8);
      this.countdown -= dt;
      if (this.countdown <= 0) {
        if (!this.sound.playEffect('rush', .5)) this.sound.play('skyCountdownGo', { gain: .78 });
      } else if (previous !== Math.ceil(this.countdown / .8)) {
        if (!this.sound.playEffect('click', .52)) this.sound.play('skyCountdownTick', { gain: .64, pitch: 0.9 + (4 - Math.ceil(this.countdown / .8)) * 0.1 });
      }
      this._setHudText('cue', this.countdown > 0 ? Math.ceil(this.countdown / .8) : 'GO');
      this.feedback = .52;
      return;
    }
    const key = (...codes) => codes.some(code => this.keys.has(code)) ? 1 : 0;
    const x = this.drag?.dx || this.pad?.x || key('ArrowRight','KeyD') - key('ArrowLeft','KeyA');
    const y = this.drag?.dy || this.pad?.y || key('ArrowUp','KeyW') - key('ArrowDown','KeyS');
    const boost = Boolean(this.burn != null || this.pad?.boost || key('Space','ShiftLeft','ShiftRight'));
    this.remainder += dt;
    let lastInverted = r.inverted;
    // Stall: the wing drops out of the wind on a beat, then airs back out —
    // a STALL cue on the drop and a RELEASE cue on the recovery, so the
    // cadence reads on the gauge even with the pace hidden behind the clock.
    const stall = r.twist === 'stall';
    let lastStall = stall ? stallAt(r.elapsed) < 1 : false;
    // Knot: the line tangles on a miss — a KNOT cue lands with the miss
    // itself and a SLIP cue lands when the knot lets go, so the drag reads
    // on the gauge even with the pace hidden behind the clock.
    const knot = r.twist === 'knot';
    let lastKnot = knot ? r.knot > 0 : false;
    // Beat: the wind swings hard on a steady clock — a GUST cue lands with
    // the flip to a new side, so the rhythm reads on the gauge even with
    // the pace hidden behind the clock.
    const beat = r.twist === 'beat';
    let lastBeat = beat ? Math.sign(r.wind.x) : 0;
    while (this.remainder >= 1 / 120 && !r.finished) {
      this.remainder -= 1 / 120;
      const result = r.step(1 / 120, x, y, boost);
      if (r.twist === 'reversal' && lastInverted !== r.inverted) {
        this._setHudText('cue', r.inverted ? 'INVERTED' : 'RECOVERED');
        this.feedback = .52;
        this.sound.play('flip');
        lastInverted = r.inverted;
      }
      if (stall) {
        const stalled = stallAt(r.elapsed) < 1;
        if (stalled !== lastStall) {
          this._setHudText('cue', stalled ? 'STALL' : 'RELEASE');
          this.feedback = .52;
          this.sound.play('stall');
          lastStall = stalled;
        }
      }
      if (knot) {
        const knotted = r.knot > 0;
        if (knotted !== lastKnot) {
          lastKnot = knotted;
          if (result !== 'miss') {
            this._setHudText('cue', knotted ? 'KNOT' : 'SLIP');
            this.feedback = .52;
            this.sound.play('knot');
          }
        }
      }
      if (beat) {
        const push = Math.sign(r.wind.x);
        if (push !== 0 && push !== lastBeat) {
          this._setHudText('cue', 'GUST');
          this.feedback = .52;
          this.sound.play('beat');
          lastBeat = push;
        }
      }
      if (!result) continue;
      const crossed = r.gates[r.next - 1];
      if (crossed) this.track?.triggerPass?.(crossed.x, crossed.y, r.liveRadius(crossed, r.elapsed), result);
      const gateCue = this.twistUI.cues?.[result] ?? DEFAULT_CUES[result];
      let cueText = gateCue.text + (result === 'miss' ? '  +3s' : '');
      if (r.chain > 1) cueText += '  ×' + r.chain;
      const splitDelta = this._splitDeltaAt(crossed?.d ?? r.d);
      let splitTone = '';
      if (splitDelta !== null) {
        const sign = splitDelta <= 0 ? '−' : '+';
        cueText += '  ' + sign + Math.abs(splitDelta).toFixed(2) + 's';
        splitTone = splitDelta <= 0 ? 'ahead' : 'behind';
      }
      this._setHudText('cue', cueText);
      if (this._hudCache.cueSplit !== splitTone) {
        this._hudCache.cueSplit = splitTone;
        if (splitTone) this.hudEls.cue.dataset.split = splitTone;
        else delete this.hudEls.cue.dataset.split;
      }
      this.feedback = .75;
      // Keep each twist's confirmation audible over the rush through a gate,
      // escalating pitch musically as a Perfect streak builds!
      const take = result === 'miss' ? 'miss' : result === 'perfect' ? 'ring' : 'rush';
      const layer = this.sound.playEffect(take, result === 'miss' ? .38 : .22, result === 'perfect' ? 2.4 : 1.65);
      const streakPitch = result === 'perfect' ? 1 + Math.min(Math.max(0, r.chain - 1), 7) * 0.055 : 1;
      this.sound.play(gateCue.sound, { gain: layer ? .74 : 1, pitch: streakPitch });
      if (result === 'perfect' && r.chain > 0 && r.chain % 5 === 0) {
        this.sound.play('streak', { gain: .72, pitch: 1 + Math.min(2, r.chain / 5 - 1) * 0.14 });
      }
      if (result === 'perfect') this._camPunch = Math.max(this._camPunch, 0.9);
      else if (result === 'miss') this._camPunch = -0.65;
      if (result === 'miss') this.onRumble?.(0.55, 0.3, 140);
      else if (result === 'perfect') this.onRumble?.(0.25, 0.65, 95);
      else this.onRumble?.(0.15, 0.35, 65);
    }
    if (this.feedback <= 0) this._setHudText('cue', '');
    if (r.elapsed > .5) this._setHudText('twistTip', '');
    this.updatePace();
    if (r.finished) {
      // Compare against what is stored now, so a slower finish never
      // overwrites a faster record written by another tab.
      const stored = readBest(this.index);
      if (stored && (!this.best[this.index] || stored.time < this.best[this.index].time)) this.best[this.index] = stored;
      this.record = !this.best[this.index] || r.time < this.best[this.index].time;
      if (this.record) {
        const data = { time: r.time, samples: r.samples };
        this.best[this.index] = data;
        storage.setJSON(SKY_BEST_KEY_PREFIX + this.index, data);
      }
      this.show('finish');
      const finMedal = flightMedal(r.course, r.time);
      this.sound.play(this.record || finMedal?.name === 'Gold' ? 'newRecord' : finMedal ? 'medal' : 'chapterComplete');
      if (this.inStation) {
        this.onStationFinish?.({
          course: r.course,
          medal: finMedal,
          record: this.record,
          time: r.time,
        });
      }
    }
  }

  // Live split delta against Personal Best at distance `dist`, or linear Gold
  // target pace on a first run — zero allocations.
  _splitDeltaAt(dist) {
    const r = this.run;
    if (!r || !dist || !r.gates.length) return null;
    const samples = this.best[this.index]?.samples;
    if (samples?.length > 1) {
      for (let i = 1; i < samples.length; i++) {
        const d1 = samples[i][2];
        if (d1 >= dist) {
          const d0 = samples[i - 1][2];
          const span = d1 - d0;
          const frac = span > 1e-5 ? (dist - d0) / span : 0;
          const pbT = (i - 1 + frac) / SAMPLE_RATE;
          return r.time - pbT;
        }
      }
    }
    const totalD = r.gates[r.gates.length - 1].d;
    const goldLimit = r.course.medals[0]?.limit;
    if (!totalD || !goldLimit) return null;
    return r.time - (dist / totalD) * goldLimit;
  }

  fly(dt) {
    if (this.mode === 'race') this.advance(dt);
    const { run: r, craft, jets, camera, ghost } = this;
    this.track.update(r);
    craft.scale.setScalar(.65);
    craft.position.set(r.x, r.y, 0);
    const rollVisual = this.reduced.matches ? 0 : (r.rollAngle || 0);
    craft.rotation.set(r.vy * .012, -r.vx * .008, -r.vx * .021 + rollVisual, 'YXZ');
    const overdrive = r.chain >= 3;
    jets.scale.z = (r.boosting ? 2.2 : overdrive ? 1.48 : .95) + .065 * Math.sin(r.elapsed * 34);
    if (this.mode === 'race' && this.countdown <= 0) {
      this.trails?.update(dt, r.speed, r.boosting, overdrive);
    }
    const samples = this.best[this.index]?.samples;
    const frame = r.elapsed * SAMPLE_RATE, i = Math.floor(frame);
    ghost.visible = false;
    if (samples?.[i + 1] && !r.finished) {
      const a = samples[i], b = samples[i + 1], t = frame - i;
      ghost.position.set(lerp(a[0], b[0], t), lerp(a[1], b[1], t), r.d - lerp(a[2], b[2], t));
      const gvx = (b[0] - a[0]) * SAMPLE_RATE;
      const gvy = (b[1] - a[1]) * SAMPLE_RATE;
      ghost.rotation.set(gvy * .012, -gvx * .008, -gvx * .021, 'YXZ');
      ghost.visible = ghost.position.distanceTo(craft.position) > 3;
    }
    if (this._camPunch !== 0 && this.mode === 'race') {
      const decay = Math.exp(-8 * Math.max(0, dt));
      this._camPunch *= decay;
      if (Math.abs(this._camPunch) < 0.01) this._camPunch = 0;
    }
    const zoom = Math.min(1, camera.aspect / 1.25);
    const punchZ = this.reduced.matches ? 0 : this._camPunch * -0.95;
    camera.position.set(r.x * .9, r.y * .9 + 4.9 / zoom, 16 / zoom + punchZ);
    camera.rotation.set(-.074, 0, this.reduced.matches ? 0 : -r.vx * .002);
    camera.fov = 59 + (this.reduced.matches ? 0 : 12 * (r.speed / r.course.speed - 1));
    this.syncCameraProjection();
    camera.updateMatrixWorld();
    const cache = this._hudCache;
    const gate = r.gates[r.next];
    if (gate) {
      const v = this.target.set(gate.x, gate.y, r.d - gate.d).project(camera);
      const arrow = this.hudEls.bearing;
      const hidden = Math.abs(v.x) < .88 && Math.abs(v.y) < .8;
      if (cache.bearingHidden !== hidden) {
        arrow.hidden = hidden;
        cache.bearingHidden = hidden;
      }
      if (!hidden) {
        const left = clamp(50 + v.x * 50, 7, 93) + '%';
        const top = clamp(50 - v.y * 50, 14, 86) + '%';
        const transform = 'translate(-50%, -50%) rotate(' + Math.atan2(-v.y, v.x * camera.aspect) + 'rad)';
        if (cache.bearingLeft !== left) {
          arrow.style.left = left;
          cache.bearingLeft = left;
        }
        if (cache.bearingTop !== top) {
          arrow.style.top = top;
          cache.bearingTop = top;
        }
        if (cache.bearingTransform !== transform) {
          arrow.style.transform = transform;
          cache.bearingTransform = transform;
        }
      }
    }
    this._setHudText('clock', formatTime(r.time));
    this._setHudText('gates', r.hits + ' / ' + r.gates.length);
    this._setHudText('nextGate', r.finished ? '' : 'NEXT ' + (r.next + 1));
    this._setHudText('velocity', Math.round(r.speed));
    const fuelTransform = 'scaleX(' + r.charge + ')';
    if (cache.fuelTransform !== fuelTransform) {
      this.hudEls.fuel.style.transform = fuelTransform;
      cache.fuelTransform = fuelTransform;
    }
    const gauge = this.twistUI.gauge;
    if (gauge?.visible) {
      const hidden = !gauge.visible(r);
      if (cache.gaugeHidden !== hidden) {
        this.gauge.el.hidden = hidden;
        cache.gaugeHidden = hidden;
      }
    }
    gauge?.update?.(r, this.gauge.icon, this.gauge.value, cache);
  }

  render(dt) {
    // Collapsed viewports (0 wide or tall) would feed NaN/Infinity into the
    // camera and background UVs; skip the frame until the size is restored.
    if (innerWidth < 1 || innerHeight < 1) return;
    const { scene, camera, renderer } = this;
    const aspect = innerWidth / innerHeight;
    camera.aspect = aspect;
    const sky = scene.background;
    const u = Math.min(1, aspect * sky.image.height / sky.image.width);
    const v = Math.min(1, sky.image.width / sky.image.height / aspect);
    sky.repeat.set(u, v);
    sky.offset.set((1 - u) * (aspect < 1 ? .74 : .5), (1 - v) * .5);
    if (this.run) {
      sky.offset.x -= this.run.x * Math.min(.0006, (1 - u) / 60);
      this.fly(dt);
    }
    else this.preview(dt, aspect);
    const scored = this.sound.updateArcade(this.mode, this.run, this.countdown);
    this.score.update(
      !scored && this.mode === 'race' && this.countdown <= 0,
      this.run ? {
        boosting: this.run.boosting,
        chain: this.run.chain,
        speedRatio: this.run.speed / this.run.course.speed,
        damped: (this.run.flameout || 0) > 0 || (this.run.knot || 0) > 0 || (this.run.resonanceBroke || 0) > 0,
      } : null,
    );
    renderer.setRenderTarget(null);
    renderer.render(scene, camera);
  }

  preview(dt, aspect) {
    const { camera, craft } = this;
    this.time += this.reduced.matches ? 0 : dt;
    const t = this.time;
    const portrait = aspect < 1;
    camera.position.set(0, 0, 26);
    const height = 2 * 26 * Math.tan(camera.fov * Math.PI / 360);
    craft.scale.setScalar(height * Math.min(aspect * (portrait ? .067 : .037), .087));
    craft.position.set(portrait ? 0 : height * aspect * .195, height * (portrait ? .16 : -.046) + .24 * Math.sin(t * 1.3), 0);
    craft.rotation.set(-.24 + .05 * Math.sin(t), 2.24 + .10 * Math.cos(.47 * t), .5 + .12 * Math.sin(t * .72), 'YXZ');
    this.jets.scale.z = 1.35 + .045 * Math.sin(t * 21);
    this.syncCameraProjection();
  }
}

// Card art: the twist's scenery kit as flat silhouettes at the card's edges,
// leaving the middle clear for the gate path. Only these kits sit over water;
// every other kit (and any new one) gets the dark floor.
const WATER_FLOOR_KITS = new Set(['canyon', 'islands', 'towers', 'beacons', 'rafts']);

// The scatter of thin streaks across the card's floor band. `dims` runs after
// each streak's position is drawn so the seeded rng sequence stays unchanged.
function drawFloorStreaks({ r, w, h, ground, fill, ctx }, count, every, color, alt, lo, dims) {
  for (let i = 0; i < count; i++) {
    fill(i % every ? color : alt, () => {
      const x = r.range(0, w), y = ground + r.range(lo, h - ground - 2);
      const [sw, sh] = dims();
      ctx.rect(x, y, sw, sh);
    });
  }
}

// One mast per row slot at the card's edges: the rock spine, then the kit's
// own ornament on top. The rng draws (side, top, size) keep their order.
function drawMastRow(c, count, [topLo, topHi], [sLo, sHi], ornament) {
  const { ctx, r, h, side, ground, fill, pal } = c;
  for (let i = 0; i < count; i++) {
    const x = side(), top = r.range(h * topLo, h * topHi), s = r.range(sLo, sHi);
    fill(pal.rock, () => ctx.rect(x - 1.7, top, 3.4, ground - top));
    ornament(x, top, s, i);
  }
}

// A short crank arm reaching from the mast toward the lane; returns where its tip sits.
function drawCrankArm({ ctx, w, pal, fill }, x, top, drop = 1.1, reach = 5.6, thick = 1.7) {
  const dir = x < w * .5 ? 1 : -1;
  const armY = top + drop, tipX = x + dir * reach;
  fill(pal.cap, () => ctx.rect(Math.min(x, tipX), armY, Math.abs(tipX - x), thick));
  return { armY, tipX };
}

// Unit normal to the segment (px, py) → (qx, qy), for ticks and offsets along the path.
function segmentNormal(px, py, qx, qy) {
  const dx = qx - px, dy = qy - py, len = Math.hypot(dx, dy) || 1;
  return [-dy / len, dx / len];
}

const SILHOUETTES = {
  islands(c) {
    const { ctx, r, pal, w, h, side, ground, fill } = c;
    for (let i = 0; i < 12; i++) {
      const x = i % 3 ? side() : r.range(0, w), y = i % 3 ? r.range(h * .35, h * .75) : r.range(h * .08, h * .28);
      const s = r.range(7, 20);
      fill(pal.rock, () => { ctx.moveTo(x - s, y); ctx.lineTo(x + s, y); ctx.lineTo(x + s * .15, y + s * 1.3); ctx.lineTo(x - s * .2, y + s * 1.1); });
      fill(pal.cap, () => ctx.rect(x - s, y - 2, s * 2, 3));
    }
    for (let i = 0; i < 14; i++) fill(i % 2 ? pal.streak : pal.light, () => ctx.ellipse(r.range(0, w), ground + r.range(-4, 4), r.range(14, 34), r.range(3, 7), 0, 0, tau));
  },
  shards(c) {
    const { ctx, r, pal, w, h, side, ground, fill } = c;
    for (let i = 0; i < 12; i++) {
      const x = side(), s = r.range(14, 58), lean = r.range(-.35, .35), y = ground + 2;
      fill(i % 3 ? pal.crystal : pal.light, () => {
        ctx.moveTo(x - s * .12, y); ctx.lineTo(x + lean * s, y - s); ctx.lineTo(x + s * .12, y); ctx.lineTo(x + lean * s * .2, y + 4);
      });
    }
    for (let i = 0; i < 3; i++) {
      const x = r.range(.1, .9) * w, y = r.range(.08, .25) * h, s = r.range(6, 11);
      fill(pal.crystal, () => { ctx.moveTo(x, y - s); ctx.lineTo(x + s * .3, y); ctx.lineTo(x, y + s); ctx.lineTo(x - s * .3, y); });
    }
  },
  towers(c) {
    const { ctx, r, pal, h, side, ground, fill } = c;
    for (let i = 0; i < 14; i++) {
      const x = side(), tw = r.range(6, 15), top = r.range(h * .15, h * .6);
      fill(pal.rock, () => ctx.rect(x - tw / 2, top, tw, ground - top));
      for (let k = 0; k < 4; k++) if (r.chance(.6)) fill(pal.light, () => ctx.rect(x - tw / 2, top + 5 + k * r.range(6, 11), tw, 1.5));
      fill(pal.crystal, () => ctx.arc(x, top - 4, 1.8, 0, tau));
    }
  },
  columns(c) {
    const { ctx, r, pal, h, side, ground, fill } = c;
    for (let i = 0; i < 9; i++) {
      const cx = side(), top = r.range(h * .3, h * .7);
      for (let j = 0; j < 5; j++) {
        const x = cx + j * 6 - 12, y = top + r.range(0, 14);
        fill(pal.rock, () => ctx.rect(x, y, 5.4, ground - y));
        fill(pal.cap, () => ctx.rect(x, y, 5.4, 2));
      }
    }
    drawFloorStreaks(c, 24, 3, pal.crystal, pal.light, 2, () => [r.range(4, 16), 1.2]);
  },
  beacons(c) {
    const { ctx, r, pal, h, side, ground, fill } = c;
    for (let i = 0; i < 11; i++) {
      const x = side(), tw = r.range(6, 12), top = r.range(h * .1, h * .5);
      fill(pal.rock, () => ctx.rect(x - tw / 2, top, tw, ground - top));
      fill(pal.cap, () => ctx.rect(x - tw * .58, top, tw * 1.16, 2.5));
      for (let k = 0; k < 3; k++) if (r.chance(.55)) fill(pal.light, () => ctx.rect(x - tw / 2, top + 6 + k * r.range(7, 12), tw, 1.4));
      fill(pal.crystal, () => ctx.rect(x - 2.2, top - 6, 4.4, 4.4));
    }
    drawFloorStreaks(c, 16, 3, pal.streak, pal.light, 2, () => [r.range(4, 13), 1.2]);
  },
  mirror(c) {
    const { ctx, r, pal, h, side, fill } = c;
    for (let i = 0; i < 10; i++) {
      const x = side(), sw = r.range(9, 22), top = r.range(h * .12, h * .55);
      fill(pal.rock, () => ctx.rect(x - sw / 2, top, sw, 2.6));
      fill(pal.cap, () => ctx.rect(x - sw * .38, top - 2.4, sw * .76, 2.4));
      fill(pal.crystal, () => ctx.rect(x - 1.6, top - 4.6, 3.2, 3.2));
    }
    drawFloorStreaks(c, 16, 4, pal.streak, pal.cap, 2, () => [r.range(4, 13), 1.2]);
  },
  funnels(c) {
    const { ctx, r, pal, h, side, fill } = c;
    for (let i = 0; i < 10; i++) {
      const x = side(), top = r.range(h * .08, h * .4), s = r.range(8, 17);
      fill(pal.rock, () => { ctx.moveTo(x - s * 1.9, top + s * 2.4); ctx.lineTo(x + s * 1.9, top + s * 2.4); ctx.lineTo(x, top); });
      fill(pal.cap, () => ctx.rect(x - s * .14, top - 2.5, s * .28, 2.5));
      fill(pal.crystal, () => ctx.rect(x - s * .5, top + s * 2.4, s, 2));
    }
    drawFloorStreaks(c, 22, 3, pal.streak, pal.light, 3, () => [1.7, r.range(5, 13)]);
  },
  echoes(c) {
    const { ctx, r, pal, h, side, ground, fill } = c;
    for (let i = 0; i < 10; i++) {
      const x = side(), top = r.range(h * .1, h * .45), s = r.range(5, 11);
      fill(pal.rock, () => ctx.rect(x - s * .3, top, s * .6, ground - top));
      for (let k = 0; k < 4; k++) {
        const w = s * (.62 + k * .52);
        fill(k % 2 ? pal.crystal : pal.light, () => ctx.rect(x - w / 2, top - 3 - k * 2.6, w, 1.7));
      }
    }
    drawFloorStreaks(c, 20, 3, pal.streak, pal.light, 2, () => [r.range(4, 13), 1.2]);
  },
  static(c) {
    const { ctx, r, pal, h, side, ground, fill } = c;
    for (let i = 0; i < 10; i++) {
      const x = side(), top = r.range(h * .12, h * .5), s = r.range(7, 15);
      fill(pal.rock, () => ctx.rect(x - 1.3, top, 2.6, ground - top));
      // A crackle zigzag at the tip — the spark caught on the antenna.
      ctx.strokeStyle = hex(pal.crystal);
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      let zx = x, zy = top - 2;
      ctx.moveTo(zx, zy);
      for (let k = 0; k < 3; k++) {
        zx += (k % 2 ? -1 : 1) * s * .16;
        zy -= s * .3;
        ctx.lineTo(zx, zy);
      }
      ctx.stroke();
      fill(pal.light, () => ctx.arc(x, top - 2, 1.4, 0, tau));
    }
    drawFloorStreaks(c, 22, 3, pal.streak, pal.light, 2, () => [1.6, r.range(4, 12)]);
  },
  frays(c) {
    const { ctx, r, pal, h, side, ground, fill } = c;
    for (let i = 0; i < 11; i++) {
      const x = side(), top = r.range(h * .12, h * .48), s = r.range(10, 22);
      fill(pal.rock, () => ctx.rect(x - 1.8, top, 3.6, ground - top));
      // A hanging thread with a frayed tip, swaying slack under the knot.
      ctx.strokeStyle = hex(pal.crystal);
      ctx.lineWidth = 1.7;
      ctx.beginPath();
      ctx.moveTo(x, top + 2);
      ctx.lineTo(x + r.range(-2.5, 2.5), top + s * .55);
      ctx.lineTo(x + r.range(-2.5, 2.5), top + s);
      ctx.stroke();
      fill(pal.light, () => ctx.arc(x, top - 1.6, 1.8, 0, tau));
    }
    drawFloorStreaks(c, 24, 3, pal.streak, pal.light, 2, () => [1.5, r.range(3, 11)]);
  },
  tethers(c) {
    const { ctx, r, pal, fill } = c;
    drawMastRow(c, 11, [.12, .48], [8, 18], (x, top, s, i) => {
      // A transverse taut bar across the top, with a hanging buoy pod.
      ctx.strokeStyle = hex(pal.cap);
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(x - s * .7, top);
      ctx.lineTo(x + s * .7, top + r.range(-1, 1));
      ctx.stroke();
      fill(pal.light, () => ctx.rect(x - 1.3, top + 4.5, 2.6, 2.6));
      fill(pal.crystal, () => ctx.arc(x, top - 2.4, 1.7, 0, tau));
    });
    drawFloorStreaks(c, 24, 3, pal.streak, pal.light, 2, () => [r.range(4, 15), 1.2]);
  },
  thermals(c) {
    const { ctx, r, pal, h, side, ground, fill } = c;
    for (let i = 0; i < 11; i++) {
      const x = side(), top = r.range(h * .12, h * .42), s = r.range(8, 20);
      fill(pal.rock, () => ctx.rect(x - 1.6, top, 3.2, ground - top));
      // A rising shaft of light up the spine, with an arrowhead at the tip.
      fill(i % 2 ? pal.light : pal.crystal, () => ctx.rect(x - 1.7, top - s * .85, 3.4, s * .9));
      fill(pal.cap, () => { ctx.moveTo(x - 4.2, top - s * .85); ctx.lineTo(x, top - s * 1.45); ctx.lineTo(x + 4.2, top - s * .85); });
    }
    drawFloorStreaks(c, 22, 3, pal.streak, pal.crystal, 2, () => [1.5, r.range(4, 13)]);
  },
  drains(c) {
    const { ctx, r, pal, h, side, ground, fill } = c;
    for (let i = 0; i < 11; i++) {
      const x = side(), top = r.range(h * .12, h * .42), s = r.range(8, 20);
      fill(pal.rock, () => ctx.rect(x - 1.6, top, 3.2, ground - top));
      // A bright core running down the spine, narrowing toward the tip.
      fill(i % 2 ? pal.light : pal.crystal, () => { ctx.moveTo(x - 2.2, top); ctx.lineTo(x + 2.2, top); ctx.lineTo(x + .8, top - s * .8); ctx.lineTo(x - .8, top - s * .8); });
      // A small downward nozzle at the tip — the tank running dry.
      fill(pal.cap, () => { ctx.moveTo(x - 3.2, top - s * .8); ctx.lineTo(x + 3.2, top - s * .8); ctx.lineTo(x, top - s * 1.3); });
    }
    drawFloorStreaks(c, 22, 3, pal.streak, pal.crystal, 2, () => [1.5, r.range(4, 13)]);
  },
  heats(c) {
    const { ctx, r, pal, fill } = c;
    drawMastRow(c, 11, [.12, .45], [8, 20], (x, top, s, i) => {
      // A bright segmented ladder of chain cells running down the spine.
      const cells = 3 + Math.floor(r.next() * 2);
      for (let k = 0; k < cells; k++) {
        fill(k % 2 ? pal.crystal : pal.light, () => ctx.rect(x - 2.4, top + r.range(6, s * .9), 4.8, 2.2));
      }
      // A small fanning flare at the tip.
      fill(pal.cap, () => { ctx.moveTo(x - 3.6, top - 2); ctx.lineTo(x, top - s * .5); ctx.lineTo(x + 3.6, top - 2); });
    });
    drawFloorStreaks(c, 22, 3, pal.streak, pal.crystal, 2, () => [1.5, r.range(4, 13)]);
  },
  stairs(c) {
    const { ctx, r, pal, fill } = c;
    // A rising staircase of light steps up the spine — wider and brighter
    // toward the tip, like the course accelerating toward the finish.
    drawMastRow(c, 11, [.12, .45], [8, 20], (x, top, s, i) => {
      const steps = 4 + Math.floor(r.next() * 3);
      for (let k = 0; k < steps; k++) {
        const sw = 3.4 + k * 1.1;
        fill(k % 2 ? pal.crystal : pal.light, () => ctx.rect(x - sw / 2, top + r.range(4, s * .85), sw, 2.1));
      }
      // A small forward-leaning crest at the tip.
      fill(pal.cap, () => { ctx.moveTo(x - 3.6, top - 2); ctx.lineTo(x, top - s * .5); ctx.lineTo(x + 3.6, top - 2); });
    });
    drawFloorStreaks(c, 22, 3, pal.streak, pal.crystal, 2, () => [1.6, r.range(4, 13)]);
  },
  swells(c) {
    const { ctx, r, pal, fill } = c;
    // A rolling swell — bright crest slabs stepped up and down the spine,
    // like a wave cresting toward the tip.
    drawMastRow(c, 11, [.12, .45], [8, 20], (x, top, s, i) => {
      const crests = 4 + Math.floor(r.next() * 3);
      for (let k = 0; k < crests; k++) {
        const lift = Math.sin(k * 1.35 + r.next() * .8) * 2.6;
        const sw = 3.4 + k * .85;
        fill(k % 2 ? pal.crystal : pal.light, () => ctx.rect(x - sw / 2, top + r.range(4, s * .85) + lift, sw, 2.1));
      }
      // A small crest at the tip.
      fill(pal.cap, () => { ctx.moveTo(x - 3.6, top - 2); ctx.lineTo(x, top - s * .5); ctx.lineTo(x + 3.6, top - 2); });
    });
    drawFloorStreaks(c, 22, 3, pal.streak, pal.crystal, 2, () => [1.6, r.range(4, 13)]);
  },
  gyres(c) {
    const { ctx, r, pal } = c;
    // A spiralling staircase — bright rungs climbing the spine, each
    // rotated a little further about the mast than the last.
    drawMastRow(c, 11, [.12, .42], [8, 19], (x, top, s, i) => {
      const rungs = 4 + Math.floor(r.next() * 3);
      for (let k = 0; k < rungs; k++) {
        const ry = top + r.range(4, s * .85) + Math.sin(k * 1.15) * 1.6;
        const spin = k * 1.15 + r.next() * .5;
        const sw = 3.4 + k * 1.05;
        ctx.save();
        ctx.translate(x, ry);
        ctx.rotate(Math.sin(spin) * .34);
        ctx.beginPath();
        ctx.rect(-sw / 2, -1.1, sw, 2.2);
        ctx.fillStyle = hex(k % 2 ? pal.crystal : pal.light);
        ctx.fill();
        ctx.restore();
      }
      // A small wheel cap at the tip — the field turning.
      ctx.beginPath();
      ctx.arc(x, top - 3.6, 2.6, 0, tau);
      ctx.fillStyle = hex(pal.cap);
      ctx.fill();
    });
    drawFloorStreaks(c, 22, 3, pal.streak, pal.crystal, 2, () => [1.6, r.range(4, 13)]);
  },
  stalls(c) {
    const { ctx, r, pal, fill } = c;
    // A drooping windsock — a short crank arm carrying a tapered sock
    // hanging dead down, like a flag with no wind left to stream it.
    drawMastRow(c, 11, [.12, .45], [8, 19], (x, top, s, i) => {
      // A short arm toward the lane, then the drooping sock off its tip.
      const { armY, tipX } = drawCrankArm(c, x, top);
      fill(i % 2 ? pal.crystal : pal.light, () => {
        ctx.moveTo(tipX - 2.6, armY + 1.7);
        ctx.lineTo(tipX + 2.6, armY + 1.7);
        ctx.lineTo(tipX + 0.85, armY + 1.7 + s * .62);
        ctx.lineTo(tipX - 0.85, armY + 1.7 + s * .62);
      });
      // A small mooring cap at the spine, the sock's own anchor.
      fill(pal.cap, () => ctx.rect(x - 1.6, top - 1.7, 3.2, 1.7));
    });
    drawFloorStreaks(c, 22, 3, pal.streak, pal.crystal, 2, () => [1.6, r.range(4, 13)]);
  },
  snags(c) {
    const { ctx, r, pal, fill } = c;
    // A taut line caught — a short crank arm carrying a line dropping
    // off the tip, with a small ring dangling at the end like the snag
    // itself. Distinct from the drooping sock of the stalls and the
    // slack threads of the frays: the line here is straight and held.
    drawMastRow(c, 11, [.12, .45], [8, 19], (x, top, s, i) => {
      const { armY, tipX } = drawCrankArm(c, x, top);
      // The taut line.
      fill(pal.light, () => ctx.rect(tipX - 0.7, armY + 1.7, 1.4, s * .72));
      // The ring at the line's end — the snag itself.
      ctx.beginPath();
      ctx.arc(tipX, armY + 1.7 + s * .72 + 2.6, 3.1, 0, tau);
      ctx.strokeStyle = hex(i % 2 ? pal.crystal : pal.light);
      ctx.lineWidth = 1.8;
      ctx.stroke();
      // A small mooring cap on the spine — the line's own anchor.
      fill(pal.cap, () => ctx.rect(x - 1.6, top - 1.7, 3.2, 1.7));
    });
    drawFloorStreaks(c, 22, 3, pal.streak, pal.crystal, 2, () => [1.6, r.range(4, 13)]);
  },
  knots(c) {
    const { ctx, r, pal, fill } = c;
    // A taut line carrying a fat braided knot at the tip — the kite's own
    // line tangled on the nearest spur. Distinct from the stalls' droopy
    // sock and the snags' single thin ring: the line is held straight and
    // the knot at the tip is fat and braided, not a ring.
    drawMastRow(c, 11, [.12, .45], [8, 19], (x, top, s, i) => {
      const { armY, tipX } = drawCrankArm(c, x, top);
      // The taut line.
      fill(pal.light, () => ctx.rect(tipX - 0.7, armY + 1.7, 1.4, s * .68));
      // The fat knot at the line's end — a braided bundle of crossed
      // rings, like a rope twisted tight.
      const knotY = armY + 1.7 + s * .68 + 3.4;
      ctx.beginPath();
      ctx.arc(tipX, knotY, 4.6, 0, tau);
      ctx.strokeStyle = hex(i % 2 ? pal.crystal : pal.light);
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(tipX, knotY, 2.3, 0, tau);
      ctx.strokeStyle = hex(i % 2 ? pal.light : pal.cap);
      ctx.lineWidth = 1.8;
      ctx.stroke();
      // A small mooring cap on the spine — the line's own anchor.
      fill(pal.cap, () => ctx.rect(x - 1.6, top - 1.7, 3.2, 1.7));
    });
    drawFloorStreaks(c, 22, 3, pal.streak, pal.crystal, 2, () => [1.6, r.range(4, 13)]);
  },
  sparks(c) {
    const { ctx, r, pal, fill } = c;
    // A flare orb with radiating spark shards at the tip — a bright core
    // with a fan of short spiky rays, like the flare burst itself. Distinct
    // from the heats' stacked chain of climbing cells and the beacons'
    // calm single orb: one bright core and a burst of rays, never a ladder.
    drawMastRow(c, 11, [.12, .45], [7, 15], (x, top, s, i) => {
      // The flare core — a bright orb at the tip, just above the mast.
      const ox = x, oy = top - 2.6;
      fill(pal.crystal, () => { ctx.arc(ox, oy, 3.0, 0, tau); });
      // Six radiating spark shards — the one-shot burst.
      for (let k = 0; k < 6; k++) {
        const a = k / 6 * Math.PI * 2 + .26 * Math.sin(k * 1.7);
        const cx = Math.cos(a), cy = Math.sin(a);
        const r0 = 3.6, r1 = r0 + s * .55;
        const nx = Math.cos(a + Math.PI / 2), ny = Math.sin(a + Math.PI / 2);
        fill(k % 2 ? pal.light : pal.streak, () => {
          ctx.moveTo(ox + cx * r0, oy + cy * r0);
          ctx.lineTo(ox + cx * r1 + nx * 1.2, oy + cy * r1 + ny * 1.2);
          ctx.lineTo(ox + cx * r1 - nx * 1.2, oy + cy * r1 - ny * 1.2);
          ctx.closePath();
        });
      }
      // A small mooring cap on the spine — the flare's own anchor.
      fill(pal.cap, () => ctx.rect(x - 1.6, top - 1.7, 3.2, 1.7));
    });
    drawFloorStreaks(c, 22, 3, pal.streak, pal.crystal, 2, () => [1.6, r.range(4, 13)]);
  },
  dives(c) {
    const { ctx, r, pal, w, h, ground, fill } = c;
    // A mast carrying a wide wing sloping steeply down off the spine — a
    // ski jump — over a dark floor of fine streaks slanting the same way,
    // the fall made visible: distinct from the thermals' rising core and
    // the funnels' cones — this one leans and keeps falling.
    drawMastRow(c, 11, [.12, .45], [7, 15], (x, top, s, i) => {
      // The dive wing — a thick shelf dropping off the spine toward the
      // lane, the left edge high, the right edge low, reading the kite's
      // own dive line.
      const dir = x < w * .5 ? 1 : -1;
      ctx.save();
      ctx.translate(x, top + 1.4);
      ctx.rotate(.34 * dir);
      ctx.beginPath();
      ctx.rect(-s * 1.05, -2.6, s * 2.1, 5.2);
      ctx.fillStyle = hex(i % 2 ? pal.cap : pal.light);
      ctx.fill();
      ctx.restore();
      // A small nadir fin at the tip — the kite's own dive line.
      fill(pal.crystal, () => { ctx.moveTo(x - 1.8, top - s * .58); ctx.lineTo(x + 1.8, top - s * .58); ctx.lineTo(x, top - s * 1.05); ctx.closePath(); });
    });
    for (let i = 0; i < 22; i++) {
      const x = r.range(0, w), y = ground + r.range(2, h - ground - 2), len = r.range(4, 13);
      fill(i % 3 ? pal.streak : pal.crystal, () => { ctx.moveTo(x, y); ctx.lineTo(x + 2.6, y + len); ctx.lineTo(x + .4, y + len); ctx.lineTo(x - 2.6, y); });
    }
  },
  weights(c) {
    const { ctx, r, pal, w, h, ground, fill } = c;
    // A mast carrying a heavy ballast slab — one wide, low load block
    // balanced on the spine with a small hanging counterweight beneath, over
    // a dark floor of long flat streaks: one heavy mass, never a ladder, never
    // a line, the ballast run made visible.
    drawMastRow(c, 11, [.12, .45], [9, 19], (x, top, s, i) => {
      // The ballast slab — a wide, low block balanced on the spine.
      const slabW = s * 2.0, slabH = 3.4 + s * .18;
      fill(i % 2 ? pal.cap : pal.light, () => { ctx.rect(x - slabW / 2, top - 1.2, slabW, slabH); });
      // A small bright collar riding the top of the slab.
      fill(pal.light, () => ctx.rect(x - 2.4, top - 3.1, 4.8, 1.9));
      // A small hanging mooring block beneath the mast — the counterweight.
      fill(pal.crystal, () => { ctx.rect(x - 1.5, top + slabH + 4.0, 3.0, 3.4); });
    });
    for (let i = 0; i < 22; i++) {
      const x = r.range(0, w), y = ground + r.range(2, h - ground - 2), len = r.range(6, 18);
      fill(i % 3 ? pal.streak : pal.crystal, () => { ctx.rect(x - len / 2, y, len, 1.5); });
    }
  },
  latches(c) {
    const { ctx, r, pal, w, h, ground, fill } = c;
    // A crank arm carrying a latch jaw — a short sweeping bar with two
    // latch jaws clamped at the tip, the line locked in the catch. Distinct
    // from the tethers' transverse taut bar (a harness line, never a jaw)
    // and the stalls' drooping sock (a flag, never a clamp): here the arm
    // carries a latch, not a line or a sock.
    drawMastRow(c, 11, [.12, .45], [9, 19], (x, top, s, i) => {
      // A short crank arm sweeping off the spine toward the lane.
      const { armY, tipX } = drawCrankArm(c, x, top, 1.0, 5.8, 1.9);
      // The latch jaw — two short jaws clamped at the tip, the catch
      // itself. Distinct from the thin ring of the snags and the fat
      // braid of the knots: a small jaw-and-hook, never a circle.
      fill(i % 2 ? pal.light : pal.crystal, () => {
        ctx.moveTo(tipX - 2.3, armY + 1.9);
        ctx.lineTo(tipX + 2.3, armY + 1.9);
        ctx.lineTo(tipX + 1.6, armY + 6.4);
        ctx.lineTo(tipX + .55, armY + 6.4);
        ctx.lineTo(tipX + .5, armY + 3.3);
        ctx.lineTo(tipX - .5, armY + 3.3);
        ctx.lineTo(tipX - .55, armY + 6.4);
        ctx.lineTo(tipX - 1.6, armY + 6.4);
        ctx.closePath();
      });
      // A small mooring cap on the spine — the catch's own anchor.
      fill(pal.cap, () => ctx.rect(x - 1.6, top - 1.7, 3.2, 1.7));
    });
    for (let i = 0; i < 22; i++) {
      const x = r.range(0, w), y = ground + r.range(2, h - ground - 2);
      fill(i % 3 ? pal.streak : pal.crystal, () => { ctx.rect(x, y, 1.4, r.range(3, 11)); });
    }
  },
  beats(c) {
    const { ctx, r, pal, w, h, ground, fill } = c;
    // A metronome pendulum — a short arm off the spine carrying a plumb bob
    // swinging beneath it, the wind rhythm made visible. Distinct from the
    // latches' crank arm with a clamped jaw and the stalls' drooping sock:
    // here the arm carries a plumb, never a jaw and never a flag.
    drawMastRow(c, 11, [.12, .45], [8, 18], (x, top, s, i) => {
      // A short crank arm sweeping off the spine toward the lane.
      const { armY, tipX } = drawCrankArm(c, x, top);
      // The plumb line dropping from the arm's tip.
      fill(pal.light, () => ctx.rect(tipX - 0.8, armY + 1.7, 1.6, s * .52));
      // The pendulum bob — a heavy teardrop at the end of the line, the
      // rhythm hanging in the wind. Distinct from the latches' clamped jaws
      // and the snags' thin ring: a plumb, never a jaw.
      const bobY = armY + 1.7 + s * .52;
      fill(i % 2 ? pal.crystal : pal.light, () => {
        ctx.moveTo(tipX - 2.6, bobY);
        ctx.lineTo(tipX + 2.6, bobY);
        ctx.lineTo(tipX + 1.2, bobY + 4.4);
        ctx.lineTo(tipX - 1.2, bobY + 4.4);
        ctx.closePath();
      });
      ctx.beginPath();
      ctx.arc(tipX, bobY + 5.2, 1.9, 0, tau);
      ctx.fillStyle = hex(pal.cap);
      ctx.fill();
      // A small mooring cap on the spine — the plumb's own anchor.
      fill(pal.cap, () => ctx.rect(x - 1.6, top - 1.7, 3.2, 1.7));
    });
    for (let i = 0; i < 24; i++) {
      const x = r.range(0, w), y = ground + r.range(2, h - ground - 2);
      // Hard, level ticks — the rhythm itself, never a notch, a dash or a flag.
      fill(i % 3 ? pal.streak : pal.crystal, () => { ctx.rect(x, y, r.range(5, 14), 1.5); });
    }
  },
  siphons(c) {
    const { ctx, r, pal, w, h, ground, fill } = c;
    // The reservoir — a flat-brimmed dish hugging the spine with a fine
    // wick dripping from its lip: the harness's charge, the reservoir the
    // line draws from. Distinct from the springs' tight coil (a helix of
    // bands, never a dish), the drains' tapered core (a tube, never an open
    // reservoir) and the thermals' rising shaft (a current, never a dish):
    // the dish is an open ring, never a band and never a tube.
    drawMastRow(c, 11, [.12, .45], [8, 20], (x, top, s, i) => {
      // The reservoir — a flat disc hugging the spine.
      fill(i % 2 ? pal.light : pal.crystal, () => { ctx.ellipse(x, top - 1.6, s * .42, s * .17, 0, 0, tau); });
      // A bright brim at the tip — the dish's lip.
      fill(pal.cap, () => ctx.rect(x - s * .45, top - 2.2, s * .9, 1.6));
      // A fine wick dripping from the lip — the charge leaving the dish.
      fill(pal.crystal, () => ctx.rect(x - .75, top - 1.1, 1.5, 3.6));
    });
    for (let i = 0; i < 22; i++) {
      const x = r.range(0, w), y = ground + r.range(2, h - ground - 2);
      const len = r.range(3, 9);
      // A fine drip — a thin vertical streak with a small drop at the tip.
      fill(i % 3 ? pal.streak : pal.crystal, () => ctx.rect(x, y, 1.5, len));
      fill(pal.streak, () => { ctx.arc(x + .75, y + len + 2.4, 1.1, 0, tau); });
    }
  },
  blooms(c) {
    const { ctx, r, pal, w, h, ground, fill } = c;
    // The open ring — a shallow disc hugging the spine with a fan of petals
    // opening off the rim, the window itself made visible. Distinct from the
    // siphons' wide reservoir dish (a dish, never a ring) and the springs'
    // tight coil (a helix of bands): the ring carries petals, never a dish
    // and never a band, and the opening face is the point.
    drawMastRow(c, 11, [.12, .45], [9, 19], (x, top, s, i) => {
      // The open ring — a shallow disc hugging the spine.
      fill(i % 2 ? pal.cap : pal.light, () => ctx.ellipse(x, top - 1.5, s * .5, s * .17, 0, 0, tau));
      // The petals — short blades opening off the rim.
      for (let k = 0; k < 6; k++) {
        const ang = (k / 6) * Math.PI * 2 + r.next() * .3;
        const px = Math.cos(ang), pz = Math.sin(ang);
        ctx.save();
        ctx.translate(x + px * s * .42, top - 1.5 + pz * s * .15);
        ctx.rotate(ang);
        fill(k % 2 ? pal.crystal : pal.cap, () => ctx.ellipse(0, -2.9, 1.5, 3.4, 0, 0, tau));
        ctx.restore();
      }
      // A bright heart at the centre — the window's own core.
      fill(pal.crystal, () => ctx.arc(x, top - 1.5, 2.1, 0, tau));
    });
    for (let i = 0; i < 22; i++) {
      const x = r.range(0, w), y = ground + r.range(2, h - ground - 2);
      const len = r.range(3, 8);
      // A fine petal tick — a thin blade with a small petal dot at the tip.
      fill(i % 3 ? pal.streak : pal.crystal, () => ctx.rect(x, y, 1.6, len));
      fill(pal.streak, () => { ctx.arc(x + .8, y + len + 2.2, 1.15, 0, tau); });
    }
  },
  ledgers(c) {
    const { ctx, r, pal, w, h, ground, fill } = c;
    // A time ledger — a rimmed gauge dial hugging the spine with a fine hand
    // sweeping inside the rim, the bank itself made visible. Distinct from the
    // siphons' wide reservoir dish (a dish, never a dial), the blooms' open
    // petal ring (a ring, never a dial) and the beats' crank arm with a plumb
    // bob (a bob, never a dial): the dial carries a hand and a tick, never a
    // dish, a ring or a bob, and the reading face is the point.
    drawMastRow(c, 11, [.12, .45], [9, 19], (x, top, s, i) => {
      // The rimmed dial — a shallow ring hugging the spine, the face the
      // pilot reads the credit against.
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, top - 2.2, s * .42, 0, tau);
      ctx.lineWidth = 2.0;
      ctx.strokeStyle = hex(i % 2 ? pal.crystal : pal.cap);
      ctx.stroke();
      ctx.restore();
      // A fine sweep hand inside the rim — the streak reading on the dial.
      ctx.save();
      ctx.beginPath();
      const ang = r.range(-2.4, 2.4);
      ctx.moveTo(x, top - 2.2);
      ctx.lineTo(x + Math.cos(ang) * s * .36, top - 2.2 + Math.sin(ang) * s * .36);
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = hex(pal.light);
      ctx.stroke();
      ctx.restore();
      // A bright heart at the centre — the dial's own core.
      fill(pal.crystal, () => ctx.arc(x, top - 2.2, 1.7, 0, tau));
      // A tick at the top of the dial — the credit itself.
      fill(pal.cap, () => ctx.rect(x - 1.0, top - 2.2 - s * .42 - 1.4, 2.0, 1.4));
    });
    for (let i = 0; i < 22; i++) {
      const x = r.range(0, w), y = ground + r.range(2, h - ground - 2);
      const len = r.range(3, 8);
      // A fine tick mark — a short radial dash with a small bright dot at the tip.
      fill(i % 3 ? pal.streak : pal.crystal, () => ctx.rect(x, y, 1.6, len));
      fill(pal.streak, () => { ctx.arc(x + .8, y + len + 2.2, 1.15, 0, tau); });
    }
  },
  slipstreams(c) {
    const { ctx, r, pal, w, h, ground, fill } = c;
    drawMastRow(c, 11, [.12, .45], [9, 19], (x, top, s, i) => {
      ctx.save();
      ctx.strokeStyle = hex(i % 2 ? pal.crystal : pal.cap);
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo(x - s * .38, top + 1.2);
      ctx.lineTo(x, top - 4.2);
      ctx.lineTo(x + s * .38, top + 1.2);
      ctx.stroke();
      ctx.restore();
      fill(pal.streak, () => ctx.arc(x, top - 4.2, 1.5, 0, tau));
    });
    for (let i = 0; i < 20; i++) {
      const x = r.range(0, w), y = ground + r.range(2, h - ground - 2);
      fill(i % 2 ? pal.streak : pal.crystal, () => ctx.rect(x, y, 6, 1.4));
    }
  },
  rifts(c) {
    const { ctx, r, pal, w, h, ground, fill } = c;
    drawMastRow(c, 10, [.12, .46], [10, 20], (x, top, s, i) => {
      const col = i % 2 === 0 ? pal.cap : pal.crystal;
      fill(col, () => {
        ctx.moveTo(x, top - 5.2);
        ctx.lineTo(x + s * .26, top);
        ctx.lineTo(x, top + 4.4);
        ctx.lineTo(x - s * .26, top);
        ctx.closePath();
      });
    });
    for (let i = 0; i < 18; i++) {
      const x = r.range(0, w), y = ground + r.range(2, h - ground - 2);
      fill(i % 2 ? pal.cap : pal.crystal, () => ctx.arc(x, y, 1.4, 0, tau));
    }
  },
  wells(c) {
    const { ctx, r, pal, w, h, ground, fill } = c;
    drawMastRow(c, 9, [.14, .44], [10, 20], (x, top, s) => {
      ctx.save();
      ctx.strokeStyle = hex(pal.cap);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.ellipse(x, top - 2.2, s * .34, s * .14, -.35, 0, tau);
      ctx.stroke();
      ctx.restore();
      fill(pal.crystal, () => ctx.arc(x, top - 2.2, 2.2, 0, tau));
    });
    for (let i = 0; i < 18; i++) {
      const x = r.range(0, w), y = ground + r.range(2, h - ground - 2);
      fill(i % 2 ? pal.cap : pal.crystal, () => ctx.arc(x, y, 1.5, 0, tau));
    }
  },
  resonators(c) {
    const { ctx, r, pal, w, h, ground, fill } = c;
    drawMastRow(c, 10, [.14, .46], [10, 20], (x, top, s, i) => {
      // Paired tuning-fork prongs + glowing harmonic bar across the gap
      fill(i % 2 ? pal.cap : pal.rock, () => {
        ctx.rect(x - 3.6, top - 7.5, 1.9, 8.5);
        ctx.rect(x + 1.7, top - 7.5, 1.9, 8.5);
      });
      fill(pal.crystal, () => ctx.rect(x - 2.8, top - 4.5, 5.6, 1.7));
      fill(pal.light, () => ctx.arc(x, top - 8.8, 1.8, 0, tau));
    });
    for (let i = 0; i < 18; i++) {
      const x = r.range(0, w), y = ground + r.range(2, h - ground - 2);
      fill(i % 2 ? pal.crystal : pal.cap, () => ctx.rect(x, y, 4.5, 1.5));
    }
  },
  springs(c) {
    const { ctx, r, pal, w, h, ground, fill } = c;
    // A tight coil wrapped around each mast — a helix of thick bands —
    // the harness's stretch made visible. Distinct from the latches' crank
    // arm with a clamped jaw and the beats' crank arm with a plumb bob:
    // here the coil is the whole spine, never an arm and never a flag.
    drawMastRow(c, 11, [.12, .45], [8, 18], (x, top, s, i) => {
      const coils = 6;
      for (let k = 0; k < coils; k++) {
        const y = top + 3 + k * (s * .42);
        fill(k % 2 ? pal.cap : pal.light, () => ctx.rect(x - 3.4, y, 6.8, 1.9));
      }
      // A bright hook at the tip — the harness' own anchor.
      fill(pal.crystal, () => ctx.arc(x, top - 1.7, 1.9, 0, tau));
    });
    for (let i = 0; i < 20; i++) {
      const x = r.range(0, w), y = ground + r.range(2, h - ground - 2);
      // A zigzag tick — the ring itself, never a notch, a dash or a flag.
      ctx.strokeStyle = hex(i % 3 ? pal.streak : pal.crystal);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + 4.5, y - 1.8);
      ctx.lineTo(x + 9, y + 1.8);
      ctx.lineTo(x + 13.5, y - 1.8);
      ctx.stroke();
    }
  },
  rafts(c) {
    const { ctx, r, pal, h, side, fill } = c;
    for (let i = 0; i < 10; i++) {
      const x = side(), rw = r.range(16, 34), top = r.range(h * .16, h * .55);
      fill(pal.rock, () => ctx.rect(x - rw / 2, top, rw, rw * .32));
      fill(pal.cap, () => ctx.rect(x - rw / 2, top - 1.8, rw, 2.4));
      fill(pal.crystal, () => ctx.rect(x - 2.2, top - 7.4, 4.4, 4.4));
      // A hanging lantern pod beneath the raft.
      fill(pal.light, () => ctx.rect(x - 1.2, top + rw * .32 + 1.4, 2.4, 3.8));
    }
    drawFloorStreaks(c, 18, 3, pal.streak, pal.light, 2, () => [r.range(5, 15), 1.2]);
  },
  surges(c) {
    const { ctx, r, pal, h, side, ground, fill } = c;
    for (let i = 0; i < 11; i++) {
      const x = side(), tw = r.range(6, 10), top = r.range(h * .1, h * .42);
      fill(pal.rock, () => ctx.rect(x - tw / 2, top, tw, ground - top));
      for (let k = 0; k < 4; k++) {
        if (r.chance(.35)) continue;
        const y = top + 6 + k * r.range(8, 13);
        if (y >= ground - 6) continue;
        fill(k % 2 ? pal.light : pal.cap, () => ctx.rect(x - tw * 1.3, y, tw * 2.6, 2.2));
      }
      fill(pal.crystal, () => ctx.rect(x - 1.9, top - 5, 3.8, 3.8));
    }
    drawFloorStreaks(c, 18, 3, pal.streak, pal.crystal, 2, () => [r.range(4, 14), 1.2]);
  },
  prisms(c) {
    const { ctx, r, pal, h, side, ground, fill } = c;
    for (let i = 0; i < 10; i++) {
      const x = side(), top = r.range(h * .14, h * .52), s = r.range(7, 15);
      fill(pal.rock, () => ctx.rect(x - 2.2, top, 4.4, ground - top));
      fill(pal.crystal, () => { ctx.moveTo(x - s, top + 4); ctx.lineTo(x + s, top - 3); ctx.lineTo(x + s, top - 1); ctx.lineTo(x - s, top + 6); });
      fill(pal.cap, () => { ctx.moveTo(x, top - 7); ctx.lineTo(x + 3.2, top - 3.8); ctx.lineTo(x, top - .6); ctx.lineTo(x - 3.2, top - 3.8); });
    }
    drawFloorStreaks(c, 18, 3, pal.streak, pal.crystal, 2, () => [r.range(5, 14), 1.3]);
  },
  aethers(c) {
    const { ctx, r, pal, h, side, fill } = c;
    for (let i = 0; i < 11; i++) {
      const x = side(), y = r.range(h * .12, h * .58), s = r.range(8, 17);
      fill(pal.rock, () => { ctx.moveTo(x - s, y); ctx.lineTo(x + s, y); ctx.lineTo(x, y + s * 1.15); });
      fill(pal.cap, () => ctx.rect(x - s, y - 2, s * 2, 2.6));
      fill(pal.crystal, () => ctx.rect(x - 1.1, y + s * 1.15, 2.2, r.range(8, 18)));
    }
    drawFloorStreaks(c, 18, 3, pal.crystal, pal.light, 2, () => [1.5, r.range(5, 12)]);
  },
  apertures(c) {
    const { ctx, r, pal, h, side, ground, fill } = c;
    for (let i = 0; i < 10; i++) {
      const x = side(), top = r.range(h * .14, h * .52), rad = r.range(5.5, 10.5);
      fill(pal.rock, () => ctx.rect(x - 2.0, top + rad, 4.0, ground - (top + rad)));
      ctx.strokeStyle = hex(i % 2 ? pal.cap : pal.crystal);
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(x, top, rad, 0, tau);
      ctx.stroke();
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * tau + i * .35;
        ctx.beginPath();
        ctx.moveTo(x + Math.cos(a) * rad * .42, top + Math.sin(a) * rad * .42);
        ctx.lineTo(x + Math.cos(a + .5) * rad, top + Math.sin(a + .5) * rad);
        ctx.stroke();
      }
      fill(pal.light, () => ctx.arc(x, top, 2.1, 0, tau));
    }
    drawFloorStreaks(c, 18, 3, pal.streak, pal.cap, 2, () => [r.range(4, 13), 1.3]);
  },
  ribbons(c) {
    const { ctx, r, pal, h, side, ground, fill } = c;
    for (let i = 0; i < 10; i++) {
      const x = side(), top = r.range(h * .16, h * .56), span = r.range(10, 18);
      fill(pal.rock, () => ctx.rect(x - 1.8, top, 3.6, ground - top));
      ctx.strokeStyle = hex(i % 2 ? pal.cap : pal.crystal);
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo(x - span * .6, top + 6);
      ctx.quadraticCurveTo(x, top - 6, x + span * .6, top + 4);
      ctx.stroke();
      fill(pal.light, () => ctx.arc(x, top + 1, 1.8, 0, tau));
    }
    drawFloorStreaks(c, 18, 3, pal.crystal, pal.streak, 2, () => [r.range(5, 14), 1.3]);
  },
  furnaces(c) {
    const { ctx, r, pal, h, side, ground, fill } = c;
    for (let i = 0; i < 10; i++) {
      const x = side(), top = r.range(h * .16, h * .54), w = r.range(6, 11);
      fill(pal.dark, () => ctx.rect(x - w * .5, top, w, ground - top));
      for (let k = 0; k < 3; k++) {
        fill(k % 2 ? pal.cap : pal.crystal, () => ctx.rect(x - w * .6, top + 3 + k * 5, w * 1.2, 2.0));
      }
      fill(pal.light, () => { ctx.moveTo(x - 3, top); ctx.lineTo(x, top - 7); ctx.lineTo(x + 3, top); });
    }
    drawFloorStreaks(c, 18, 3, pal.cap, pal.light, 2, () => [r.range(4, 12), 1.5]);
  },
  keystones(c) {
    const { ctx, r, pal, h, side, ground, fill } = c;
    for (let i = 0; i < 10; i++) {
      const x = side(), top = r.range(h * .16, h * .52), w = r.range(5, 9);
      fill(pal.rock, () => ctx.rect(x - w * .35, top + 4, w * .7, ground - top - 4));
      fill(pal.cap, () => ctx.rect(x - w * .65, top + 2, w * 1.3, 2.4));
      fill(i % 2 ? pal.crystal : pal.light, () => {
        ctx.moveTo(x, top - 6);
        ctx.lineTo(x + 4, top);
        ctx.lineTo(x, top + 6);
        ctx.lineTo(x - 4, top);
      });
    }
    drawFloorStreaks(c, 18, 3, pal.crystal, pal.streak, 2, () => [r.range(4, 12), 1.3]);
  },
  splitMonoliths(c) {
    const { ctx, r, pal, w: cw, h, side, ground, fill } = c;
    for (let i = 0; i < 10; i++) {
      const x = side(), top = r.range(h * .14, h * .48), bw = r.range(5, 9);
      const solar = x > cw * .5;
      fill(pal.rock, () => ctx.rect(x - bw * .38, top + 3, bw * .76, ground - top - 3));
      fill(solar ? pal.cap : pal.crystal, () => ctx.rect(x - bw * .62, top, bw * 1.24, 2.8));
      fill(solar ? pal.light : pal.crystal, () => {
        ctx.moveTo(x, top - 7);
        ctx.lineTo(x + 3.5, top);
        ctx.lineTo(x - 3.5, top);
      });
    }
    drawFloorStreaks(c, 18, 3, pal.cap, pal.crystal, 2, () => [r.range(4, 12), 1.3]);
  },
  canyon(c) {
    const { ctx, r, pal, h, side, ground, fill } = c;
    for (let i = 0; i < 10; i++) {
      const x = side(), s = r.range(10, 26), top = r.range(h * .3, h * .7);
      fill(pal.rock, () => { ctx.moveTo(x - s, ground); ctx.lineTo(x - s * .7, top); ctx.lineTo(x + s * .7, top); ctx.lineTo(x + s, ground); });
      fill(pal.cap, () => ctx.rect(x - s * .7, top - 1, s * 1.4, 3));
      fill(pal.crystal, () => { ctx.moveTo(x - 2, top); ctx.lineTo(x, top - 8); ctx.lineTo(x + 2, top); });
    }
  },
};

function silhouette(ctx, kit, seed, pal, w, h) {
  const r = rng(seed * 31 + 7);
  const side = () => r.next() < .5 ? r.range(-.02, .27) * w : r.range(.73, 1.02) * w;
  const ground = h * .9;
  const art = Object.hasOwn(SILHOUETTES, kit) ? kit : 'canyon';
  ctx.fillStyle = hex(WATER_FLOOR_KITS.has(art) ? pal.water : pal.dark);
  ctx.fillRect(0, ground, w, h - ground);
  const fill = (color, draw) => { ctx.fillStyle = hex(color); ctx.beginPath(); draw(); ctx.fill(); };
  SILHOUETTES[art]({ ctx, r, pal, w, h, side, ground, fill });
}

// The gate path as seen from the cockpit: every gate's offset in the lane,
// joined in flying order, with the first gate marked.
const TRACES = {
  gale({ ctx, pal, w, h, pts, scale, course, at, cx, cy }) {
    ctx.strokeStyle = hex(pal.streak) + '66';
    ctx.lineWidth = 1;
    for (let i = 0; i < 9; i++) {
      const y = h * (.12 + i * .085), x = w * (.08 + (i * .37) % .8);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + 34, y - 6);
      ctx.stroke();
    }
  },
  reversal({ ctx, pal, w, h, pts, scale, course, at, cx, cy }) {
    // A mirrored reflection of the guide path — the field flipping doubles it.
    ctx.strokeStyle = hex(pal.streak) + '44';
    ctx.lineWidth = 1.1;
    ctx.setLineDash([2.5, 2.5]);
    ctx.beginPath();
    pts.forEach(([x, y]) => ctx.lineTo(x, 2 * cy - y));
    ctx.stroke();
    ctx.setLineDash([]);
  },
  downdraft({ ctx, pal, w, h, pts, scale, course, at, cx, cy }) {
    // Descending chevrons along the lane — the air sinking, not the kite rising.
    ctx.strokeStyle = hex(pal.crystal) + '55';
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 4; i++) {
      const x = w * (.22 + .2 * i), y = h * (.08 + i * .1);
      for (let j = 0; j < 2; j++) {
        const yy = y + j * 5;
        ctx.beginPath();
        ctx.moveTo(x - 5, yy); ctx.lineTo(x, yy + 5); ctx.lineTo(x + 5, yy); ctx.stroke();
      }
    }
  },
  echo({ ctx, pal, w, h, pts, scale, course, at, cx, cy }) {
    // The stored path replayed a beat late — an offset, dashed ghost of
    // the guide line, so the stored route reads as a second, lagging arc.
    ctx.strokeStyle = hex(pal.streak) + '44';
    ctx.lineWidth = 1;
    ctx.setLineDash([2.5, 2.5]);
    ctx.beginPath();
    pts.forEach(([x, y]) => ctx.lineTo(x + 3.5, y + 3.5));
    ctx.stroke();
    ctx.setLineDash([]);
  },
  glide({ ctx, pal, w, h, pts, scale, course, at, cx, cy }) {
    // Momentum — a soft wide underglow behind the guide line, the kite
    // carrying its own speed past the target rather than arriving dead stop.
    ctx.strokeStyle = hex(pal.streak) + '2e';
    ctx.lineWidth = 6;
    ctx.beginPath();
    pts.forEach(([x, y]) => ctx.lineTo(x, y));
    ctx.stroke();
  },
  static({ ctx, pal, w, h, pts, scale, course, at, cx, cy }) {
    // A crackle — short zigzag sparks riding the guide line, like static
    // caught on a band. The path stays clean underneath; the buzz rides on
    // top of every third gate.
    ctx.strokeStyle = hex(pal.crystal) + '55';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let i = 1; i < pts.length; i += 3) {
      const [x, y] = pts[i];
      ctx.moveTo(x - 3.6, y + 2.8);
      ctx.lineTo(x - 1.2, y - 2.8);
      ctx.lineTo(x + 1.4, y + 2.8);
      ctx.lineTo(x + 3.4, y - 2.8);
    }
    ctx.stroke();
  },
  fray({ ctx, pal, w, h, pts, scale, course, at, cx, cy }) {
    // The window pinching — short perpendicular tick marks along the guide
    // line, shrinking toward the finish, as if the field were drawing the
    // gates tighter and tighter with every pass.
    ctx.strokeStyle = hex(pal.crystal) + '55';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    for (let i = 1; i < pts.length - 1; i++) {
      const [px, py] = pts[i], [qx, qy] = pts[i + 1];
      const [nx, ny] = segmentNormal(px, py, qx, qy);
      const half = (1 - i / pts.length) * 6.5 + 1.6;
      ctx.moveTo(px - nx * half, py - ny * half);
      ctx.lineTo(px + nx * half, py + ny * half);
    }
    ctx.stroke();
  },
  tether({ ctx, pal, w, h, pts, scale, course, at, cx, cy }) {
    // The harness — a fine elastic strung along the guide line, bowed
    // slightly below the path the way a taut cord sags under its own tension.
    ctx.strokeStyle = hex(pal.crystal) + '55';
    ctx.lineWidth = 1.3;
    ctx.setLineDash([3.5, 3]);
    ctx.beginPath();
    for (let i = 0; i < pts.length - 1; i++) {
      const [px, py] = pts[i], [qx, qy] = pts[i + 1];
      const bow = Math.hypot(qx - px, qy - py) * .16;
      const mx = (px + qx) / 2, my = (py + qy) / 2 + bow;
      ctx.moveTo(px, py);
      ctx.quadraticCurveTo(mx, my, qx, qy);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  },
  thermal({ ctx, pal, w, h, pts, scale, course, at, cx, cy }) {
    // The current — rising chevrons along the lane, each one climbing the
    // guide line the way warm air climbs, mirrored against downdraft's
    // falling ones.
    ctx.strokeStyle = hex(pal.crystal) + '55';
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 4; i++) {
      const x = w * (.22 + .2 * i), y = h * (.08 + i * .1);
      for (let j = 0; j < 2; j++) {
        const yy = y + j * 5;
        ctx.beginPath();
        ctx.moveTo(x - 5, yy + 5); ctx.lineTo(x, yy); ctx.lineTo(x + 5, yy + 5); ctx.stroke();
      }
    }
  },
  drain({ ctx, pal, w, h, pts, scale, course, at, cx, cy }) {
    // The tank draining — the guide line itself fades toward the finish
    // line, the way a charge band empties out of the finish.
    ctx.strokeStyle = hex(pal.crystal);
    ctx.lineWidth = 1.6;
    ctx.setLineDash([3.2, 3.4]);
    for (let i = 0; i < pts.length - 1; i++) {
      const [px, py] = pts[i], [qx, qy] = pts[i + 1];
      ctx.globalAlpha = .7 * (1 - (i / pts.length)) + .12;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(qx, qy);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
  },
  heat({ ctx, pal, w, h, pts, scale, course, at, cx, cy }) {
    // The chain building — the guide line thickens toward the finish as the
    // streak climbs: dashed line growing brighter, with bright beads marching
    // the lane the way a growing chain of light cells lights up.
    ctx.strokeStyle = hex(pal.crystal);
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4.5, 3.2]);
    for (let i = 0; i < pts.length - 1; i++) {
      const [px, py] = pts[i], [qx, qy] = pts[i + 1];
      ctx.globalAlpha = .45 + .4 * (i / pts.length);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(qx, qy);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    for (let i = 0; i < pts.length; i += 2) {
      const [px, py] = pts[i];
      ctx.globalAlpha = .5 + .45 * (i / pts.length);
      ctx.beginPath();
      ctx.arc(px, py, 2.1, 0, tau);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  },
  crescendo({ ctx, pal, w, h, pts, scale, course, at, cx, cy }) {
    // The build-up — bright beads climbing the lane and growing toward the
    // finish, the pace building the whole way downrange.
    ctx.strokeStyle = hex(pal.crystal);
    ctx.lineWidth = 2.2;
    for (let i = 0; i < pts.length; i += 2) {
      const [px, py] = pts[i];
      const t = i / pts.length;
      ctx.globalAlpha = .65 + .35 * t;
      ctx.beginPath();
      ctx.arc(px, py, 2.2 + 2.2 * t, 0, tau);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  },
  swell({ ctx, pal, w, h, pts, scale, course, at, cx, cy }) {
    // The swell — a shallow wave crest riding the guide line, the lane
    // rolling toward the finish rather than sweeping flat.
    ctx.strokeStyle = hex(pal.crystal) + '55';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let i = 1; i < pts.length - 1; i++) {
      const [px, py] = pts[i], [qx, qy] = pts[i + 1];
      const bow = Math.sin(i * .8) * 3.0;
      ctx.moveTo(px, py - bow);
      ctx.lineTo(qx, qy - bow * .4);
    }
    ctx.stroke();
  },
  gyre({ ctx, pal, w, h, pts, scale, course, at, cx, cy }) {
    // The spool — a dashed helical line riding the guide, offset perpendicular
    // to the path like a helix wrapping the course as the field turns.
    ctx.strokeStyle = hex(pal.crystal) + '55';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([2.6, 2.6]);
    ctx.beginPath();
    for (let i = 1; i < pts.length; i++) {
      const [px, py] = pts[i - 1], [qx, qy] = pts[i];
      const [nx, ny] = segmentNormal(px, py, qx, qy);
      const bow = Math.sin(i * 1.35) * 4.2;
      ctx.moveTo(px + nx * bow, py + ny * bow);
      ctx.lineTo(qx + nx * bow * .85, qy + ny * bow * .85);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  },
  stall({ ctx, pal, w, h, pts, scale, course, at, cx, cy }) {
    // The cadence — a rhythm strip riding the guide line: the dash pattern
    // stutters along the path, drawn in four-point bursts with a pause
    // between each, like a kite dropping out of the wind on a steady beat
    // and getting back on it.
    ctx.lineWidth = 1.3;
    for (let i = 0; i < pts.length - 1; i++) {
      const [px, py] = pts[i], [qx, qy] = pts[i + 1];
      const beat = Math.floor(i / 3) % 4;
      if (beat === 3) continue;
      ctx.strokeStyle = hex(pal.crystal) + (beat === 2 ? '33' : '55');
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(qx, qy);
      ctx.stroke();
    }
  },
  snag({ ctx, pal, w, h, pts, scale, course, at, cx, cy }) {
    // The snag — a torn-line strip riding the guide: jagged little
    // zigzag ticks, the short line ripping free of the catch, the
    // not-a-rhythm dash pattern the opposite of the stall cadence.
    ctx.lineWidth = 1.4;
    for (let i = 0; i < pts.length - 1; i++) {
      const [px, py] = pts[i], [qx, qy] = pts[i + 1];
      const mx = (px + qx) / 2, my = (py + qy) / 2;
      ctx.strokeStyle = hex(pal.crystal) + '55';
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(mx + Math.sin(i * 3.1) * 3.1, my + Math.cos(i * 2.3) * 3.1);
      ctx.lineTo(qx, qy);
      ctx.stroke();
    }
  },
  knot({ ctx, pal, w, h, pts, scale, course, at, cx, cy }) {
    // The knot — a tight zigzag strip riding the guide line: sharp,
    // regular hand-over-hand corners like a braid drawn tight, the
    // opposite of the snag's jagged tear and the stall's stuttering beat.
    ctx.lineWidth = 1.4;
    for (let i = 0; i < pts.length - 1; i++) {
      const [px, py] = pts[i], [qx, qy] = pts[i + 1];
      const mx = (px + qx) / 2, my = (py + qy) / 2;
      const [nx, ny] = segmentNormal(px, py, qx, qy);
      const off = (i % 2 ? 1 : -1) * 3.2;
      ctx.strokeStyle = hex(pal.crystal) + '55';
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(mx + nx * off, my + ny * off);
      ctx.lineTo(qx, qy);
      ctx.stroke();
    }
  },
  spark({ ctx, pal, w, h, pts, scale, course, at, cx, cy }) {
    // The flare — a dashed guide line with bright spark ticks bursting
    // off every other gate, the one-shot ignition made visible: the
    // burst at each lit point, never a slowing ladder or a cadence.
    ctx.lineWidth = 1.5;
    ctx.setLineDash([3.2, 3.2]);
    ctx.strokeStyle = hex(pal.crystal) + '55';
    for (let i = 0; i < pts.length - 1; i++) {
      const [px, py] = pts[i], [qx, qy] = pts[i + 1];
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(qx, qy);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    for (let i = 0; i < pts.length; i += 2) {
      const [px, py] = pts[i];
      ctx.globalAlpha = .5 + .4 * (i / pts.length);
      ctx.strokeStyle = hex(pal.crystal);
      ctx.lineWidth = 1.1;
      for (let k = 0; k < 4; k++) {
        const a = k / 4 * Math.PI * 2 + i * 2.1;
        ctx.beginPath();
        ctx.moveTo(px + Math.cos(a) * 2.2, py + Math.sin(a) * 2.2);
        ctx.lineTo(px + Math.cos(a) * 4.4, py + Math.sin(a) * 4.4);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  },
  dive({ ctx, pal, w, h, pts, scale, course, at, cx, cy }) {
    // The dive — a steep ladder of falling chevrons riding the guide line,
    // each one marking the lane falling away toward the finish the way the
    // kite is being thrown: never a rising current or a stuttering cadence.
    ctx.strokeStyle = hex(pal.crystal) + '55';
    ctx.lineWidth = 1.3;
    for (let i = 0; i < pts.length - 1; i += 2) {
      const [px, py] = pts[i], [qx, qy] = pts[i + 1];
      const mx = (px + qx) / 2, my = (py + qy) / 2;
      ctx.beginPath();
      ctx.moveTo(mx - 4, my - 3);
      ctx.lineTo(mx, my + 2.6);
      ctx.lineTo(mx + 4, my - 3);
      ctx.stroke();
    }
  },
  weight({ ctx, pal, w, h, pts, scale, course, at, cx, cy }) {
    // The ballast — heavy plates mounted along the guide line, a thick
    // slab at every other gate the way a counterweight rides the lane,
    // never a ladder or a dash — the carried load made visible.
    ctx.strokeStyle = hex(pal.crystal) + '55';
    ctx.lineWidth = 1.2;
    for (let i = 1; i < pts.length; i += 2) {
      const [px, py] = pts[i - 1], [qx, qy] = pts[i];
      const dx = qx - px, dy = qy - py;
      const ang = Math.atan2(dy, dx);
      const mx = (px + qx) / 2, my = (py + qy) / 2;
      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(ang);
      ctx.beginPath();
      ctx.rect(-3.4, -1.7, 6.8, 3.4);
      ctx.fillStyle = hex(pal.cap);
      ctx.fill();
      ctx.restore();
    }
  },
  latch({ ctx, pal, w, h, pts, scale, course, at, cx, cy }) {
    // The latch — short teeth riding the guide line, a little notch at
    // every gate, like a ratchet cog's teeth marking the catch — never a
    // ladder, never a dash, never a slab.
    ctx.strokeStyle = hex(pal.crystal) + '55';
    ctx.lineWidth = 1.3;
    for (let i = 1; i < pts.length; i++) {
      const [px, py] = pts[i];
      const ang = Math.atan2(
        pts[Math.min(pts.length - 1, i + 1)][1] - py,
        pts[Math.min(pts.length - 1, i + 1)][0] - px
      );
      const nx = Math.cos(ang + Math.PI / 2), ny = Math.sin(ang + Math.PI / 2);
      ctx.beginPath();
      ctx.moveTo(px - nx * 3.4, py - ny * 3.4);
      ctx.lineTo(px + nx * 3.4, py + ny * 3.4);
      ctx.stroke();
    }
  },
  beat({ ctx, pal, w, h, pts, scale, course, at, cx, cy }) {
    // The beat — a hard rhythm strip riding the guide line: a short
    // level tick at every gate, alternating side like a metronome keeping
    // time, never a notch or a tooth. The gust is the rhythm, not a sweep.
    ctx.strokeStyle = hex(pal.crystal) + '55';
    ctx.lineWidth = 1.4;
    for (let i = 1; i < pts.length; i++) {
      const [px, py] = pts[i];
      const side = i % 2 ? 1 : -1;
      ctx.beginPath();
      ctx.moveTo(px - side * 4.6, py - side * 1.9);
      ctx.lineTo(px + side * 4.6, py - side * 1.9);
      ctx.stroke();
    }
  },
  spring({ ctx, pal, w, h, pts, scale, course, at, cx, cy }) {
    // The ring — a small zigzag coil riding the guide line, one at every
    // gate, the ring itself made visible on the lane. Never a notch, a tooth
    // or a dash — a zigzag, never a metronome tick.
    ctx.strokeStyle = hex(pal.crystal) + '55';
    ctx.lineWidth = 1.4;
    for (let i = 1; i < pts.length; i++) {
      const [px, py] = pts[i];
      ctx.beginPath();
      ctx.moveTo(px - 4.2, py);
      ctx.lineTo(px - 2.1, py - 2.5);
      ctx.lineTo(px, py + 2.5);
      ctx.lineTo(px + 2.1, py - 2.5);
      ctx.lineTo(px + 4.2, py);
      ctx.stroke();
    }
  },
  siphon({ ctx, pal, w, h, pts, scale, course, at, cx, cy }) {
    // The drip — a fine fall at every gate: a short vertical tick with a
    // small drop at the tip, the charge leaving the line. Never a zigzag,
    // never a notch, never a dash — a fall, never a metronome tick.
    ctx.strokeStyle = hex(pal.crystal) + '55';
    ctx.lineWidth = 1.4;
    for (let i = 1; i < pts.length; i++) {
      const [px, py] = pts[i];
      ctx.beginPath();
      ctx.moveTo(px, py - 3.6);
      ctx.lineTo(px, py + 1.6);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(px, py + 3.6, 1.5, 0, tau);
      ctx.stroke();
    }
  },
  ledger({ ctx, pal, w, h, pts, scale, course, at, cx, cy }) {
    // The hand — a fine clock hand sweeping off every gate, the bank itself
    // drawn in the lane. Never a zigzag, a notch or a tick — a hand, never a
    // sweeping arc, never a metronome tooth.
    ctx.strokeStyle = hex(pal.crystal) + '55';
    ctx.lineWidth = 1.4;
    for (let i = 1; i < pts.length; i++) {
      const [px, py] = pts[i];
      const ang = i * 1.9;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + Math.cos(ang) * 4.6, py + Math.sin(ang) * 4.6);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(px, py, 1.7, 0, tau);
      ctx.stroke();
    }
  },
  bloom({ ctx, pal, w, h, pts, scale, course, at, cx, cy }) {
    // The ring — an open arc at every gate, the window itself opening
    // with the streak. Never a zigzag, a notch or a tick — an arc, never a
    // metronome.
    ctx.strokeStyle = hex(pal.crystal) + '55';
    ctx.lineWidth = 1.4;
    for (let i = 1; i < pts.length; i++) {
      const [px, py] = pts[i];
      ctx.beginPath();
      ctx.arc(px, py, 3.6, -Math.PI * .72, Math.PI * .72);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(px, py, 1.7, 0, tau);
      ctx.stroke();
    }
  },
  slipstream({ ctx, pal, pts }) {
    ctx.strokeStyle = hex(pal.crystal) + '66';
    ctx.lineWidth = 1.4;
    for (let i = 1; i < pts.length; i++) {
      const [px, py] = pts[i];
      ctx.beginPath();
      ctx.moveTo(px - 3.8, py + 2.2);
      ctx.lineTo(px, py - 2.4);
      ctx.lineTo(px + 3.8, py + 2.2);
      ctx.stroke();
    }
  },
  polarity({ ctx, pal, pts }) {
    ctx.lineWidth = 1.4;
    for (let i = 1; i < pts.length; i++) {
      const [px, py] = pts[i];
      const solar = i % 2 === 1;
      ctx.strokeStyle = hex(solar ? pal.cap : pal.crystal) + '88';
      ctx.beginPath();
      ctx.moveTo(px - 3.5, py);
      ctx.lineTo(px + 3.5, py);
      ctx.moveTo(solar ? px + 1.5 : px - 1.5, py - 2.2);
      ctx.lineTo(solar ? px + 3.8 : px - 3.8, py);
      ctx.lineTo(solar ? px + 1.5 : px - 1.5, py + 2.2);
      ctx.stroke();
    }
  },
  gravity({ ctx, pal, pts }) {
    ctx.lineWidth = 1.35;
    for (let i = 2; i < pts.length; i += 3) {
      const [px, py] = pts[i];
      ctx.strokeStyle = hex(pal.cap) + '99';
      ctx.beginPath();
      ctx.arc(px, py, 4.4, 0, tau);
      ctx.stroke();
      ctx.strokeStyle = hex(pal.crystal) + 'cc';
      ctx.beginPath();
      ctx.arc(px, py, 2.0, 0, tau);
      ctx.stroke();
    }
  },
  prism({ ctx, pal, pts }) {
    // Glowing rail conduit double-lines and diamond lock-nodes along the chords
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = hex(pal.crystal) + '99';
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
      const mx = (x0 + x1) * 0.5, my = (y0 + y1) * 0.5;
      ctx.beginPath();
      ctx.moveTo(mx, my - 3.2);
      ctx.lineTo(mx + 3.2, my);
      ctx.lineTo(mx, my + 3.2);
      ctx.lineTo(mx - 3.2, my);
      ctx.closePath();
      ctx.stroke();
    }
  },
  aether({ ctx, pal, pts }) {
    // Floating sky-island inverted spires and rising updraft chevrons
    ctx.lineWidth = 1.2;
    for (let i = 2; i < pts.length; i += 3) {
      const [px, py] = pts[i];
      ctx.strokeStyle = hex(pal.cap) + 'bb';
      ctx.beginPath();
      ctx.moveTo(px - 4.2, py + 3.5);
      ctx.lineTo(px + 4.2, py + 3.5);
      ctx.lineTo(px, py + 9.2);
      ctx.closePath();
      ctx.stroke();
      ctx.strokeStyle = hex(pal.crystal) + '99';
      ctx.beginPath();
      ctx.moveTo(px - 2.6, py - 3.8);
      ctx.lineTo(px, py - 6.8);
      ctx.lineTo(px + 2.6, py - 3.8);
      ctx.stroke();
    }
  },
  resonance({ ctx, pal, pts }) {
    // Harmonic chord waves expanding off every 3rd gate
    ctx.lineWidth = 1.3;
    for (let i = 1; i < pts.length; i++) {
      const [px, py] = pts[i];
      const chord = i % 3 === 0;
      ctx.strokeStyle = hex(chord ? pal.cap : pal.crystal) + (chord ? 'cc' : '77');
      ctx.beginPath();
      ctx.arc(px, py, chord ? 4.8 : 2.6, 0, tau);
      ctx.stroke();
    }
  },
  aperture({ ctx, pal, pts }) {
    // Concentric astrolabe iris shutters pulsing around each gate along the line
    ctx.lineWidth = 1.25;
    for (let i = 1; i < pts.length; i++) {
      const [px, py] = pts[i];
      const wide = i % 2 === 1;
      const rOuter = wide ? 4.6 : 3.2;
      ctx.strokeStyle = hex(wide ? pal.cap : pal.crystal) + 'aa';
      ctx.beginPath();
      ctx.arc(px, py, rOuter, 0, tau);
      ctx.stroke();
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * tau + .4;
        ctx.beginPath();
        ctx.moveTo(px + Math.cos(a) * (rOuter - 1.5), py + Math.sin(a) * (rOuter - 1.5));
        ctx.lineTo(px + Math.cos(a + .55) * rOuter, py + Math.sin(a + .55) * rOuter);
        ctx.stroke();
      }
    }
  },
  carve({ ctx, pal, pts }) {
    // Sweeping aerodynamic flow ribbons hugging the curved gate path
    ctx.strokeStyle = hex(pal.crystal) + 'aa';
    ctx.lineWidth = 1.4;
    for (const off of [-3.5, 3.5]) {
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const [px, py] = pts[i];
        if (i === 0) ctx.moveTo(px, py + off);
        else ctx.lineTo(px, py + off);
      }
      ctx.stroke();
    }
  },
  overburn({ ctx, pal, pts }) {
    // Molten afterburn chevrons along the high-speed gate spine
    ctx.lineWidth = 1.3;
    for (let i = 1; i < pts.length; i += 2) {
      const [px, py] = pts[i];
      ctx.strokeStyle = hex(i % 4 === 1 ? pal.cap : pal.light) + 'cc';
      ctx.beginPath();
      ctx.moveTo(px - 3.6, py + 2.4);
      ctx.lineTo(px, py - 3.8);
      ctx.lineTo(px + 3.6, py + 2.4);
      ctx.stroke();
    }
  },
  prismLock({ ctx, pal, pts }) {
    // Crystalline diamond keystone reticles aligned along the course spine
    ctx.lineWidth = 1.25;
    for (let i = 1; i < pts.length; i++) {
      const [px, py] = pts[i];
      const rad = i % 2 === 1 ? 4.4 : 3.0;
      ctx.strokeStyle = hex(i % 2 === 1 ? pal.cap : pal.crystal) + 'bb';
      ctx.beginPath();
      ctx.moveTo(px, py - rad);
      ctx.lineTo(px + rad, py);
      ctx.lineTo(px, py + rad);
      ctx.lineTo(px - rad, py);
      ctx.closePath();
      ctx.stroke();
    }
  },
  phaseShift({ ctx, pal, pts, cx, h }) {
    // Split vertical midline dividing Solar Gold and Void Amethyst rings
    ctx.strokeStyle = hex(pal.streak) + '44';
    ctx.lineWidth = 1.1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(cx, 6);
    ctx.lineTo(cx, h - 6);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 1.35;
    for (let i = 1; i < pts.length; i++) {
      const [px, py] = pts[i];
      const solar = px >= cx;
      ctx.strokeStyle = hex(solar ? pal.cap : pal.crystal) + 'cc';
      ctx.beginPath();
      ctx.arc(px, py, 4.1, solar ? -Math.PI / 2 : Math.PI / 2, solar ? Math.PI / 2 : Math.PI * 1.5);
      ctx.stroke();
    }
  },
  surge({ ctx, pal, w, h, pts, scale, course, at, cx, cy }) {
    // Chevrons sweeping the lane — the pace surging ahead of the eye.
    ctx.strokeStyle = hex(pal.crystal) + '55';
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 5; i++) {
      const x = w * (.14 + (i * .19) % .72), y = h * (.16 + i * .16);
      for (let j = 0; j < 2; j++) {
        const xx = x + j * 5;
        ctx.beginPath();
        ctx.moveTo(xx, y - 5);
        ctx.lineTo(xx + 6, y);
        ctx.lineTo(xx, y + 5);
        ctx.stroke();
      }
    }
  },
};

function trace(ctx, course, pal, w, h, twist) {
  const scale = Math.min(w * .3 / 26, h * .34 / 14);
  const cx = w / 2, cy = h * .46;
  const at = ([x, y]) => [cx + x * scale, cy - y * scale];
  const pts = [[0, 0], ...course.points].map(at);
  ctx.lineJoin = ctx.lineCap = 'round';
  TRACES[twist]?.({ ctx, pal, w, h, pts, scale, course, at, cx, cy });
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);
  ctx.strokeStyle = '#0b0820aa';
  ctx.lineWidth = 4.5;
  ctx.beginPath();
  pts.forEach(([x, y]) => ctx.lineTo(x, y));
  ctx.stroke();
  ctx.strokeStyle = hex(pal.streak);
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.lineWidth = 1.4;
  ctx.setLineDash(twist === 'drift' ? [2.5, 2.5] : []);
  ctx.strokeStyle = hex(pal.crystal);
  pts.slice(1).forEach(([x, y]) => {
    ctx.beginPath();
    ctx.arc(x, y, course.radius * scale * .2, 0, tau);
    ctx.stroke();
  });
  ctx.setLineDash([]);
  const [sx, sy] = pts[1];
  ctx.fillStyle = '#fffad9';
  ctx.beginPath();
  ctx.arc(sx, sy, 3, 0, tau);
  ctx.fill();
}
