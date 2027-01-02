// Borderlands 4 / DMC-inspired Combat Style Rank Engine & Second Wind / Last Stand.
// Pure DOM-free state machine so runtime (gear.js, main.js, kitHud.js, post.js, audio.js)
// and Node unit tests share one authoritative combat flow specification.
import { clamp } from './util.js';

export const STYLE_RANKS = Object.freeze([
  {
    id: 'D', title: 'DISSONANT', minScore: 0, decayPerSec: 10, color: '#a8b0c8',
    xpMul: 1.0, dmgMul: 1.0, shieldRegenMul: 1.0, coolMul: 1.0, skillChargeMul: 1.0, dropMul: 1.0,
  },
  {
    id: 'C', title: 'CADENCE', minScore: 100, decayPerSec: 14, color: '#7ef6ff',
    xpMul: 1.05, dmgMul: 1.04, shieldRegenMul: 1.05, coolMul: 1.06, skillChargeMul: 1.06, dropMul: 1.05,
  },
  {
    id: 'B', title: 'BRILLIANT', minScore: 240, decayPerSec: 18, color: '#6ff0b4',
    xpMul: 1.15, dmgMul: 1.08, shieldRegenMul: 1.1, coolMul: 1.1, skillChargeMul: 1.12, dropMul: 1.12,
  },
  {
    id: 'A', title: 'APEX', minScore: 420, decayPerSec: 23, color: '#ffd166',
    xpMul: 1.3, dmgMul: 1.14, shieldRegenMul: 1.16, coolMul: 1.15, skillChargeMul: 1.2, dropMul: 1.22,
  },
  {
    id: 'S', title: 'SOVEREIGN', minScore: 650, decayPerSec: 28, color: '#ff8c5a',
    xpMul: 1.5, dmgMul: 1.2, shieldRegenMul: 1.22, coolMul: 1.22, skillChargeMul: 1.3, dropMul: 1.35,
  },
  {
    id: 'SS', title: 'SUPERNOVA', minScore: 920, decayPerSec: 34, color: '#ff5c93',
    xpMul: 1.75, dmgMul: 1.26, shieldRegenMul: 1.3, coolMul: 1.28, skillChargeMul: 1.4, dropMul: 1.48,
  },
  {
    id: 'SSS', title: 'HARMONIC APEX', minScore: 1220, decayPerSec: 40, color: '#ffe87a',
    xpMul: 2.0, dmgMul: 1.35, shieldRegenMul: 1.4, coolMul: 1.35, skillChargeMul: 1.5, dropMul: 1.65,
  },
]);

export const STYLE_RANK_IDS = Object.freeze(STYLE_RANKS.map((r) => r.id));
const STYLE_MAX_SCORE = 1500;

export const STYLE_ACTIONS = Object.freeze({
  hit: { label: 'PRECISION HIT', points: 16 },
  crit: { label: 'WEAKPOINT CRIT', points: 42 },
  kill: { label: 'TAKEDOWN', points: 75 },
  airKill: { label: 'AIRBORNE KILL', points: 115 },
  railKill: { label: 'SKY-RAIL KILL', points: 125 },
  parry: { label: 'PERFECT PARRY', points: 110 },
  execution: { label: 'KINETIC EXECUTION', points: 160 },
  reaction: { label: 'ELEMENTAL ALCHEMY', points: 95 },
  breach: { label: 'VISOR BREACH', points: 85 },
  ordnance: { label: 'ORDNANCE BLAST', points: 80 },
  actionSkill: { label: 'ACTION SURGE', points: 120 },
  ventPerfect: { label: 'PERFECT VENT', points: 70 },
  secondWind: { label: 'SECOND WIND', points: 180 },
  bossBreak: { label: 'WEAKPOINT SHATTER', points: 170 },
  crucibleWave: { label: 'WAVE CLEARED', points: 140 },
  phaseParry: { label: 'PHASE PARRY', points: 135 },
  convoyLock: { label: 'CARGO LOCK SHATTERED', points: 130 },
  convoyBreach: { label: 'CONVOY BREACHED', points: 200 },
});

export const LAST_STAND_DURATIONS = Object.freeze([8.0, 6.0, 4.5]);
const LAST_STAND_RECOVERY_RESET_SEC = 45.0;
const LAST_STAND_BLEED_SHAVE = 0.75;
const SECOND_WIND_SHIELD_FRAC = 0.75;
const SECOND_WIND_OVERCLOCK_SEC = 3.5;
const SECOND_WIND_SHOCKWAVE_RADIUS = 13.0;

export function rankForStyleScore(score) {
  const s = Math.max(0, Number(score) || 0);
  let best = STYLE_RANKS[0];
  for (const r of STYLE_RANKS) {
    if (s >= r.minScore) best = r;
  }
  return best;
}

export function styleRankIndex(rankId) {
  const idx = STYLE_RANK_IDS.indexOf(rankId);
  return idx >= 0 ? idx : 0;
}

export class CombatFlow {
  constructor({
    onRankChange = null,
    onLastStandEnter = null,
    onSecondWind = null,
    onBleedout = null,
  } = {}) {
    this.onRankChange = onRankChange;
    this.onLastStandEnter = onLastStandEnter;
    this.onSecondWind = onSecondWind;
    this.onBleedout = onBleedout;
    this.reset();
  }

  reset() {
    this.score = 0;
    this.rankIndex = 0;
    this.peakScore = 0;
    this.peakRankIndex = 0;
    this.holdTimer = 0;
    this.recentActions = []; // ring buffer of up to 4 recent action IDs for variety multiplier
    this.lastTag = '';
    this.lastTagTimer = 0;
    this.killStreak = 0;
    this.killStreakTimer = 0;

    // Second Wind / Last Stand state
    this.lastStand = false;
    this.lastStandTimer = 0;
    this.lastStandMax = LAST_STAND_DURATIONS[0];
    this.recentDowns = 0;
    this.downResetTimer = 0;
    this.heartbeatAcc = 0;
    this.secondWindFlash = 0;
  }

  get rank() {
    return STYLE_RANKS[this.rankIndex] || STYLE_RANKS[0];
  }

  get active() {
    return this.score > 1 || this.lastStand;
  }

  get mods() {
    return this.rank;
  }

  // Record a stylish combat action; repeating the same action immediately
  // yields reduced points while mixing techniques boosts freshness up to 1.35x.
  addAction(actionId, { mult = 1, label = null, isKill = false } = {}) {
    const spec = STYLE_ACTIONS[actionId] || { label: String(actionId || 'COMBAT').toUpperCase(), points: 30 };
    const repeats = this.recentActions.filter((id) => id === actionId).length;
    const distinct = new Set([...this.recentActions, actionId]).size;
    const repeatPenalty = repeats === 0 ? 1.0 : repeats === 1 ? 0.65 : 0.35;
    const varietyBonus = distinct >= 4 ? 1.35 : distinct === 3 ? 1.18 : 1.0;
    const gain = Math.round(spec.points * repeatPenalty * varietyBonus * Math.max(0.25, mult));

    const prevIdx = this.rankIndex;
    this.score = clamp(this.score + gain, 0, STYLE_MAX_SCORE);
    this.holdTimer = Math.max(this.holdTimer, isKill ? 3.2 : 2.1);
    this.lastTag = label || spec.label;
    this.lastTagTimer = 2.4;

    this.recentActions.push(actionId);
    if (this.recentActions.length > 4) this.recentActions.shift();

    if (isKill) {
      this.killStreak = Math.min(12, this.killStreak + 1);
      this.killStreakTimer = 5.5;
    }

    const nextRank = rankForStyleScore(this.score);
    const nextIdx = styleRankIndex(nextRank.id);
    this.rankIndex = nextIdx;
    if (this.score > this.peakScore) this.peakScore = this.score;
    if (nextIdx > this.peakRankIndex) this.peakRankIndex = nextIdx;

    if (nextIdx !== prevIdx) {
      this.onRankChange?.({ from: STYLE_RANKS[prevIdx], to: nextRank, up: nextIdx > prevIdx, score: this.score });
    }
    return { gain, score: this.score, rank: nextRank, promoted: nextIdx > prevIdx, killStreak: this.killStreak };
  }

  // Taking damage knocks down Style Score slightly (never drops below 0).
  onPlayerHurt(damage = 15) {
    const loss = Math.min(this.score, Math.round(clamp(damage * 1.4, 20, 140)));
    const prevIdx = this.rankIndex;
    this.score = Math.max(0, this.score - loss);
    const nextRank = rankForStyleScore(this.score);
    this.rankIndex = styleRankIndex(nextRank.id);
    if (this.rankIndex !== prevIdx) {
      this.onRankChange?.({ from: STYLE_RANKS[prevIdx], to: nextRank, up: false, score: this.score });
    }
    if (this.lastStand) {
      this.lastStandTimer = Math.max(0.25, this.lastStandTimer - LAST_STAND_BLEED_SHAVE);
    }
  }

  enterLastStand() {
    if (this.lastStand) return false;
    const idx = Math.min(this.recentDowns, LAST_STAND_DURATIONS.length - 1);
    this.lastStand = true;
    this.lastStandMax = LAST_STAND_DURATIONS[idx];
    this.lastStandTimer = this.lastStandMax;
    this.recentDowns = Math.min(LAST_STAND_DURATIONS.length, this.recentDowns + 1);
    this.downResetTimer = LAST_STAND_RECOVERY_RESET_SEC;
    this.heartbeatAcc = 0;
    this.onLastStandEnter?.({ duration: this.lastStandMax, downCount: this.recentDowns });
    return true;
  }

  // Called whenever the player scores a kill, execution, or boss weakpoint break.
  // If in Last Stand, immediately grants SECOND WIND!
  trySecondWind(reason = 'Elimination') {
    if (!this.lastStand) return null;
    this.lastStand = false;
    this.lastStandTimer = 0;
    this.secondWindFlash = 1.0;
    const flowRes = this.addAction('secondWind', { label: 'SECOND WIND', isKill: true });
    const payload = {
      reason,
      shieldFrac: SECOND_WIND_SHIELD_FRAC,
      overclockSec: SECOND_WIND_OVERCLOCK_SEC,
      shockwaveRadius: SECOND_WIND_SHOCKWAVE_RADIUS,
      rank: flowRes.rank,
    };
    this.onSecondWind?.(payload);
    return payload;
  }

  surrenderLastStand() {
    if (!this.lastStand) return false;
    this.lastStand = false;
    this.lastStandTimer = 0;
    this.recentDowns = 0;
    this.downResetTimer = 0;
    this.score = 0;
    this.rankIndex = 0;
    this.onBleedout?.({ surrendered: true });
    return true;
  }

  // Advance combat flow and Last Stand timers; returns heartbeat trigger flag & state snapshot.
  update(dt, { paused = false } = {}) {
    if (paused || !(dt > 0)) return this.snapshot(false);
    const step = Math.min(dt, 0.25);

    if (this.lastTagTimer > 0) {
      this.lastTagTimer = Math.max(0, this.lastTagTimer - step);
      if (this.lastTagTimer <= 0) this.lastTag = '';
    }
    if (this.killStreakTimer > 0) {
      this.killStreakTimer = Math.max(0, this.killStreakTimer - step);
      if (this.killStreakTimer <= 0) this.killStreak = 0;
    }
    if (this.secondWindFlash > 0) {
      this.secondWindFlash = Math.max(0, this.secondWindFlash - step * 1.6);
    }

    if (!this.lastStand && this.downResetTimer > 0) {
      this.downResetTimer = Math.max(0, this.downResetTimer - step);
      if (this.downResetTimer <= 0) this.recentDowns = 0;
    }

    // Style meter decay after grace hold expires
    if (this.score > 0) {
      if (this.holdTimer > 0) {
        this.holdTimer = Math.max(0, this.holdTimer - step);
      } else {
        const prevIdx = this.rankIndex;
        const rate = this.rank.decayPerSec;
        this.score = Math.max(0, this.score - rate * step);
        const nextRank = rankForStyleScore(this.score);
        this.rankIndex = styleRankIndex(nextRank.id);
        if (this.rankIndex !== prevIdx) {
          this.onRankChange?.({ from: STYLE_RANKS[prevIdx], to: nextRank, up: false, score: this.score });
        }
      }
    }

    let heartbeat = false;
    if (this.lastStand) {
      this.lastStandTimer = Math.max(0, this.lastStandTimer - step);
      const frac = this.lastStandMax > 0 ? this.lastStandTimer / this.lastStandMax : 0;
      const beatInterval = 0.42 + frac * 0.46; // heart beats faster as timer runs low
      this.heartbeatAcc += step;
      if (this.heartbeatAcc >= beatInterval) {
        this.heartbeatAcc = 0;
        heartbeat = true;
      }
      if (this.lastStandTimer <= 0) {
        this.lastStand = false;
        this.recentDowns = 0;
        this.downResetTimer = 0;
        this.score = 0;
        this.rankIndex = 0;
        this.onBleedout?.({ surrendered: false });
      }
    }

    return this.snapshot(heartbeat);
  }

  snapshot(heartbeat = false) {
    const r = this.rank;
    const next = STYLE_RANKS[this.rankIndex + 1] || null;
    const span = next ? Math.max(1, next.minScore - r.minScore) : Math.max(1, STYLE_MAX_SCORE - r.minScore);
    const fill = clamp((this.score - r.minScore) / span, 0, 1);
    const lastStandFrac = this.lastStand && this.lastStandMax > 0
      ? clamp(this.lastStandTimer / this.lastStandMax, 0, 1)
      : 0;
    return {
      score: Math.round(this.score),
      rank: r.id,
      rankIndex: this.rankIndex,
      title: r.title,
      color: r.color,
      fill,
      active: this.active,
      lastTag: this.lastTag,
      killStreak: this.killStreak,
      lastStand: this.lastStand,
      lastStandTimer: this.lastStandTimer,
      lastStandMax: this.lastStandMax,
      lastStandFrac,
      heartbeat,
      secondWindFlash: this.secondWindFlash,
    };
  }
}
