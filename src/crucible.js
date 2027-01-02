// First-Choir Crucible: Borderlands Slaughter Shaft / Split-Fiction endless
// roguelike wave gauntlet on Serath's Southern Basin with 12 stackable mid-run
// Crucible Augments drafted between waves, Boss Surges every 3rd wave, and
// Risk/Reward Loot Extraction. Pure DOM-free state machine.
import { clamp, rng } from './util.js';

export const CRUCIBLE_AUGMENTS = Object.freeze([
  {
    id: 'chain_rounds', name: 'Chain Lightning Rounds', tag: 'ARC',
    short: '+22% Weapon Dmg · Arc splash',
    desc: 'Infuses every blaster bolt with +22% damage and crackling arc energy.',
    color: '#7ef6ff',
    mods: { dmgMul: 1.22, arcBonus: 0.2 },
  },
  {
    id: 'vampiric_siphon', name: 'Vampiric Siphon', tag: 'SURVIVE',
    short: '+16 Shield on every kill',
    desc: 'Siphons +16 Suit Shield directly from every Crucible takedown.',
    color: '#ff6f8a',
    mods: { shieldOnKill: 16 },
  },
  {
    id: 'hyper_vent', name: 'Hyper-Vent Nova', tag: 'THERMAL',
    short: '-24% Heat · +25% Fire Rate',
    desc: 'Supercools weapon coils by 24% and accelerates cyclic fire rate by 25%.',
    color: '#ff9a42',
    mods: { heatMul: 0.76, fireRateMul: 1.25 },
  },
  {
    id: 'chrono_reset', name: 'Chrono Kill-Reset', tag: 'SKILL',
    short: '+35% Action Skill charge rate',
    desc: 'Kills funnel 35% extra harmonic charge directly into Action Skills.',
    color: '#c08dff',
    mods: { skillChargeMul: 1.35 },
  },
  {
    id: 'cryo_shatter', name: 'Cryo Shatter Surge', tag: 'CRYO',
    short: '+28% Crit & Weakpoint Dmg',
    desc: 'Brittle cryo stress amplifies all weakpoint and critical strikes by +28%.',
    color: '#7ce8ff',
    mods: { critMul: 1.28 },
  },
  {
    id: 'kinetic_burst', name: 'Kinetic Shield Burst', tag: 'SHIELD',
    short: '+45 Max Shield · +25% Regen',
    desc: 'Expands Exo-Suit capacitor banks by +45 Shield with +25% faster recovery.',
    color: '#6ff0b4',
    mods: { shieldBonus: 45, shieldRegenMul: 1.25 },
  },
  {
    id: 'ordnance_recycler', name: 'Ordnance Recycler', tag: 'ORDNANCE',
    short: '-30% Ordnance Cooldown · +20% Blast',
    desc: 'Reclaims shrapnel plasma to cut Ordnance recharge by 30% and boost damage.',
    color: '#ffd166',
    mods: { ordnanceCdMul: 0.7, ordnanceDmgMul: 1.2 },
  },
  {
    id: 'solar_overcharge', name: 'Solar Overcharge', tag: 'SOLAR',
    short: '+18% Dmg · +20% Style Score',
    desc: 'Radiant solar coils add +18% base damage and +20% Combat Style gain.',
    color: '#ffb84d',
    mods: { dmgMul: 1.18, styleMul: 1.2 },
  },
  {
    id: 'execution_frenzy', name: 'Execution Frenzy', tag: 'MELEE',
    short: '+35% Melee/Slam · +15% Move Speed',
    desc: 'Overdrives Exo-Suit actuators for +35% Melee/Ground-Slam and +15% speed.',
    color: '#ff6bd6',
    mods: { meleeMul: 1.35, speedMul: 1.15 },
  },
  {
    id: 'aegis_deflector', name: 'Aegis Deflector', tag: 'DEFENSE',
    short: '-18% Incoming Dmg · +12% Regen',
    desc: 'Projects an angled refractive lattice that shaves 18% off hostile fire.',
    color: '#83ffcd',
    mods: { incomingMul: 0.82, shieldRegenMul: 1.12 },
  },
  {
    id: 'void_conduit', name: 'Void Conduit', tag: 'BREACH',
    short: '+35% RAM Regen · +25% Breach Dmg',
    desc: 'Taps First-Choir void harmonics for rapid Suit RAM recovery and lethal hacks.',
    color: '#b48cff',
    mods: { ramRegenMul: 1.35, breachDmgMul: 1.25 },
  },
  {
    id: 'precision_cascade', name: 'Precision Cascade', tag: 'LOOT',
    short: '+20% Loot Yield · +15% Crit',
    desc: 'Tunes harmonic resonance extractors for +20% Crucible Sungold & +15% crits.',
    color: '#ffe87a',
    mods: { lootMul: 1.2, critMul: 1.15 },
  },
]);

export const CRUCIBLE_AUGMENT_BY_ID = Object.freeze(
  Object.fromEntries(CRUCIBLE_AUGMENTS.map((a) => [a.id, a])),
);

const DEFAULT_CRUCIBLE_MODS = Object.freeze({
  dmgMul: 1,
  critMul: 1,
  heatMul: 1,
  fireRateMul: 1,
  shieldBonus: 0,
  shieldRegenMul: 1,
  shieldOnKill: 0,
  skillChargeMul: 1,
  ordnanceCdMul: 1,
  ordnanceDmgMul: 1,
  styleMul: 1,
  meleeMul: 1,
  speedMul: 1,
  incomingMul: 1,
  ramRegenMul: 1,
  breachDmgMul: 1,
  lootMul: 1,
  arcBonus: 0,
});

export function computeCrucibleMods(pickedIds = []) {
  const out = { ...DEFAULT_CRUCIBLE_MODS };
  if (!Array.isArray(pickedIds)) return out;
  for (const id of pickedIds) {
    const aug = CRUCIBLE_AUGMENT_BY_ID[id];
    if (!aug?.mods) continue;
    const m = aug.mods;
    if (m.dmgMul) out.dmgMul *= m.dmgMul;
    if (m.critMul) out.critMul *= m.critMul;
    if (m.heatMul) out.heatMul *= m.heatMul;
    if (m.fireRateMul) out.fireRateMul *= m.fireRateMul;
    if (m.shieldBonus) out.shieldBonus += m.shieldBonus;
    if (m.shieldRegenMul) out.shieldRegenMul *= m.shieldRegenMul;
    if (m.shieldOnKill) out.shieldOnKill += m.shieldOnKill;
    if (m.skillChargeMul) out.skillChargeMul *= m.skillChargeMul;
    if (m.ordnanceCdMul) out.ordnanceCdMul *= m.ordnanceCdMul;
    if (m.ordnanceDmgMul) out.ordnanceDmgMul *= m.ordnanceDmgMul;
    if (m.styleMul) out.styleMul *= m.styleMul;
    if (m.meleeMul) out.meleeMul *= m.meleeMul;
    if (m.speedMul) out.speedMul *= m.speedMul;
    if (m.incomingMul) out.incomingMul *= m.incomingMul;
    if (m.ramRegenMul) out.ramRegenMul *= m.ramRegenMul;
    if (m.breachDmgMul) out.breachDmgMul *= m.breachDmgMul;
    if (m.lootMul) out.lootMul *= m.lootMul;
    if (m.arcBonus) out.arcBonus += m.arcBonus;
  }
  out.incomingMul = clamp(out.incomingMul, 0.45, 1.0);
  out.heatMul = clamp(out.heatMul, 0.35, 1.0);
  out.ordnanceCdMul = clamp(out.ordnanceCdMul, 0.35, 1.0);
  return out;
}

export function waveSpec(waveNum) {
  const w = Math.max(1, Math.floor(Number(waveNum) || 1));
  const bossWave = w % 3 === 0;
  const raiders = Math.min(8, 2 + Math.floor((w + 1) * 0.75));
  const hpMul = +(1 + (w - 1) * 0.18 + (bossWave ? 0.25 : 0)).toFixed(2);
  const dmgMul = +(1 + (w - 1) * 0.1 + (bossWave ? 0.12 : 0)).toFixed(2);
  const title = bossWave
    ? (w >= 9 ? 'APEX SOVEREIGN SURGE' : w >= 6 ? 'CHOIR CHAMPION SURGE' : 'WARDEN VANGUARD SURGE')
    : `HARMONIC WAVE ${w}`;
  return {
    wave: w,
    bossWave,
    title,
    raiders,
    hpMul,
    dmgMul,
    streakMul: +(1 + (w - 1) * 0.25).toFixed(2),
  };
}

export function draftCrucibleAugments(seed = 1, alreadyPicked = []) {
  const r = rng(Math.max(1, Math.floor(seed * 97 + 13)));
  const pool = CRUCIBLE_AUGMENTS.slice();
  const pickedSet = new Set(alreadyPicked);
  // Prefer unpicked augments first, while allowing stacking once most are owned
  pool.sort((a, b) => {
    const aOwned = pickedSet.has(a.id) ? 1 : 0;
    const bOwned = pickedSet.has(b.id) ? 1 : 0;
    if (aOwned !== bOwned) return aOwned - bOwned;
    return r.next() - 0.5;
  });
  return pool.slice(0, 3);
}

export function computeExtractionReward(wavesCleared, pickedIds = []) {
  const w = Math.max(0, Math.floor(Number(wavesCleared) || 0));
  if (w <= 0) return { sungold: 0, beryl: 0, quartz: 0, core: 0, masteryXp: 0, anointmentRarity: null };
  const mods = computeCrucibleMods(pickedIds);
  const mul = (1 + (w - 1) * 0.25) * mods.lootMul;
  return {
    sungold: Math.round(w * 12 * mul),
    beryl: Math.round(w * 10 * mul),
    quartz: Math.round(w * 8 * mul),
    core: Math.floor(w / 2) + (w >= 3 ? 1 : 0),
    masteryXp: Math.round(w * 95 * (1 + (w - 1) * 0.15)),
    anointmentRarity: w >= 6 ? 'apex' : w >= 3 ? 'overclocked' : null,
  };
}

export function readCrucible(raw = null) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    bestWave: Math.max(0, Math.floor(Number(src.bestWave) || 0)),
    totalWaves: Math.max(0, Math.floor(Number(src.totalWaves) || 0)),
    clears: Math.max(0, Math.floor(Number(src.clears) || 0)),
  };
}

export class CrucibleRunner {
  constructor({ onWaveStart = null, onWaveClear = null, onAugmentPick = null, onExtract = null, onFail = null } = {}) {
    this.onWaveStart = onWaveStart;
    this.onWaveClear = onWaveClear;
    this.onAugmentPick = onAugmentPick;
    this.onExtract = onExtract;
    this.onFail = onFail;
    this.reset();
  }

  reset() {
    this.phase = 'idle'; // 'idle' | 'wave' | 'augment'
    this.wave = 0;
    this.wavesCleared = 0;
    this.remaining = 0;
    this.totalInWave = 0;
    this.picked = [];
    this.draft = [];
    this.mods = { ...DEFAULT_CRUCIBLE_MODS };
    this.seed = 1;
    this.elapsed = 0;
  }

  get active() {
    return this.phase !== 'idle';
  }

  start({ seed = 1 } = {}) {
    this.reset();
    this.seed = Math.max(1, Math.floor(Number(seed) || 1));
    return this._beginWave(1);
  }

  _beginWave(waveNum) {
    const spec = waveSpec(waveNum);
    this.phase = 'wave';
    this.wave = spec.wave;
    this.remaining = spec.raiders;
    this.totalInWave = spec.raiders;
    this.draft = [];
    this.onWaveStart?.(spec, this.mods);
    return spec;
  }

  recordKill(count = 1) {
    if (this.phase !== 'wave') return { cleared: false, remaining: this.remaining };
    this.remaining = Math.max(0, this.remaining - Math.max(1, count));
    if (this.remaining > 0) return { cleared: false, remaining: this.remaining };
    this.wavesCleared = this.wave;
    this.phase = 'augment';
    this.draft = draftCrucibleAugments(this.seed + this.wave * 31 + this.picked.length * 7, this.picked);
    const rewardPreview = computeExtractionReward(this.wavesCleared, this.picked);
    this.onWaveClear?.({ wave: this.wave, wavesCleared: this.wavesCleared, draft: this.draft, rewardPreview });
    return { cleared: true, remaining: 0, draft: this.draft, rewardPreview };
  }

  chooseAugment(augmentIdOrIndex) {
    if (this.phase !== 'augment') return null;
    let chosen = null;
    if (typeof augmentIdOrIndex === 'number') {
      chosen = this.draft[augmentIdOrIndex] || null;
    } else {
      chosen = this.draft.find((a) => a.id === augmentIdOrIndex) || null;
    }
    if (!chosen) return null;
    this.picked.push(chosen.id);
    this.mods = computeCrucibleMods(this.picked);
    this.onAugmentPick?.(chosen, this.mods);
    const nextSpec = this._beginWave(this.wave + 1);
    return { augment: chosen, nextSpec, mods: this.mods };
  }

  extract() {
    if (!this.active) return null;
    const wavesCleared = this.wavesCleared;
    const picked = this.picked.slice();
    const reward = computeExtractionReward(wavesCleared, picked);
    this.reset();
    const result = { wavesCleared, picked, reward };
    this.onExtract?.(result);
    return result;
  }

  fail() {
    if (!this.active) return null;
    const wavesCleared = this.wavesCleared;
    const picked = this.picked.slice();
    // Consolation 40% loot if player cleared at least 1 wave before falling
    const full = computeExtractionReward(wavesCleared, picked);
    const consolation = {
      sungold: Math.floor(full.sungold * 0.4),
      beryl: Math.floor(full.beryl * 0.4),
      quartz: Math.floor(full.quartz * 0.4),
      core: 0,
      masteryXp: Math.floor(full.masteryXp * 0.5),
      anointmentRarity: null,
    };
    this.reset();
    const result = { wavesCleared, picked, reward: consolation, failed: true };
    this.onFail?.(result);
    return result;
  }

  update(dt, { paused = false } = {}) {
    if (!this.active || paused || !(dt > 0)) return;
    this.elapsed += Math.min(dt, 0.25);
  }

  state() {
    const spec = this.wave > 0 ? waveSpec(this.wave) : null;
    return {
      active: this.active,
      phase: this.phase,
      wave: this.wave,
      wavesCleared: this.wavesCleared,
      remaining: this.remaining,
      totalInWave: this.totalInWave,
      bossWave: Boolean(spec?.bossWave),
      title: spec?.title || 'FIRST-CHOIR CRUCIBLE',
      picked: this.picked.slice(),
      draft: this.draft.slice(),
      mods: { ...this.mods },
      rewardPreview: computeExtractionReward(this.wavesCleared, this.picked),
      elapsed: this.elapsed,
    };
  }
}
