// Cyberpunk 2077 / No Man's Sky-inspired 5-Tier Dynamic Sentinel Threat &
// MaxTac-Style Apex Purger Escalation engine for Serath's frontier.
// Pure state machine (no Three.js or DOM dependencies) shared by main.js,
// encounters.js, colossus.js, ui.js, and unit tests.

export const WANTED_MAX_HEAT = 100;

export const WANTED_HEAT_SOURCES = Object.freeze({
  patrol: 26,
  warden: 18,
  raider: 8,
  vaultLock: 20,
  breach: 6,
  colossusEngage: 35,
  apexPurger: 10,
  contraband: 14,
});

export const WANTED_TIERS = Object.freeze([
  Object.freeze({
    tier: 1,
    minHeat: 15,
    name: 'RECON SWEEP',
    short: 'RECON',
    color: '#ffcf66',
    hex: 0xffcf66,
    raidCount: 2,
    champions: 0,
    apexPurgers: 0,
    rallyColossus: false,
    patrolRangeMul: 1.15,
    evadeBonusXp: 25,
    desc: 'Sentinel drones widen searchlight cones and dispatch orbital scouts.',
  }),
  Object.freeze({
    tier: 2,
    minHeat: 35,
    name: 'INTERCEPTOR DROP',
    short: 'INTERCEPT',
    color: '#ff9642',
    hex: 0xff9642,
    raidCount: 3,
    champions: 1,
    apexPurgers: 0,
    rallyColossus: false,
    patrolRangeMul: 1.25,
    evadeBonusXp: 50,
    desc: 'Rapid-response striker drop-pods triangulate your Exo-Suit signal.',
  }),
  Object.freeze({
    tier: 3,
    minHeat: 55,
    name: 'ELEMENTAL CHAMPIONS',
    short: 'CHAMPIONS',
    color: '#ff5c72',
    hex: 0xff5c72,
    raidCount: 4,
    champions: 2,
    apexPurgers: 0,
    rallyColossus: false,
    patrolRangeMul: 1.35,
    evadeBonusXp: 85,
    desc: 'Armored elemental champions drop with thermal & void overcharge.',
  }),
  Object.freeze({
    tier: 4,
    minHeat: 76,
    name: 'APEX PURGERS',
    short: 'APEX PURGERS',
    color: '#e066ff',
    hex: 0xe066ff,
    raidCount: 4,
    champions: 2,
    apexPurgers: 2,
    rallyColossus: false,
    patrolRangeMul: 1.45,
    evadeBonusXp: 130,
    desc: 'MaxTac-class Apex Purger hunters deploy with blink-blades & RAM jammers.',
  }),
  Object.freeze({
    tier: 5,
    minHeat: 94,
    name: 'SIEGE LOCKDOWN',
    short: 'LOCKDOWN',
    color: '#ff3b5c',
    hex: 0xff3b5c,
    raidCount: 5,
    champions: 2,
    apexPurgers: 2,
    rallyColossus: true,
    patrolRangeMul: 1.55,
    evadeBonusXp: 180,
    desc: 'Planetary quarantine lockdown: the First-Choir Siege Colossus converges on your grid.',
  }),
]);

export function tierForHeat(heat) {
  const h = Number.isFinite(heat) ? heat : 0;
  let tier = 0;
  for (let i = 0; i < WANTED_TIERS.length; i++) {
    if (h >= WANTED_TIERS[i].minHeat) tier = WANTED_TIERS[i].tier;
  }
  return tier;
}

const EVADE_DELAY_SEC = 9.5;
const ESCALATE_COOLDOWN_SEC = 14.0;

export class SentinelWantedSystem {
  constructor({ onEscalate = null, onEvadeClear = null, onPurge = null, onChange = null } = {}) {
    this.onEscalate = onEscalate;
    this.onEvadeClear = onEvadeClear;
    this.onPurge = onPurge;
    this.onChange = onChange;
    this.reset();
  }

  reset() {
    this.heat = 0;
    this.tier = 0;
    this.peakTier = 0;
    this.combatTimer = 0;
    this.evading = false;
    this.evadeProgress = 0;
    this.escalateCool = 0;
    this.purgesCompleted = 0;
    this.evasionsCompleted = 0;
    this.lastSource = '';
    this._emitChange();
  }

  get tierSpec() {
    return this.tier > 0 ? WANTED_TIERS[this.tier - 1] : null;
  }

  get active() {
    return this.tier > 0 || this.heat > 0.5;
  }

  get patrolRangeMul() {
    return this.tierSpec ? this.tierSpec.patrolRangeMul : 1;
  }

  state() {
    const spec = this.tierSpec;
    return {
      heat: Math.round(this.heat * 10) / 10,
      tier: this.tier,
      peakTier: this.peakTier,
      active: this.active,
      evading: this.evading,
      evadeProgress: this.evadeProgress,
      name: spec ? spec.name : '',
      short: spec ? spec.short : '',
      color: spec ? spec.color : '#8ef4ff',
      rallyColossus: Boolean(spec?.rallyColossus),
    };
  }

  _emitChange() {
    this.onChange?.(this.state());
  }

  addHeat(amount, { source = 'combat', minTier = 0, heatMul = 1, pos = null } = {}) {
    const delta = Math.max(0, (Number.isFinite(amount) ? amount : 0) * Math.max(0.2, heatMul));
    const floorHeat = minTier > 0 && minTier <= WANTED_TIERS.length
      ? WANTED_TIERS[minTier - 1].minHeat + 2
      : 0;
    if (delta <= 0 && floorHeat <= this.heat) return this.tier;

    const prevTier = this.tier;
    this.heat = Math.min(WANTED_MAX_HEAT, Math.max(this.heat + delta, floorHeat));
    this.combatTimer = 0;
    this.evading = false;
    this.evadeProgress = 0;
    this.lastSource = source;

    const nextTier = tierForHeat(this.heat);
    this.tier = nextTier;
    if (nextTier > this.peakTier) this.peakTier = nextTier;

    if (nextTier > prevTier && nextTier > 0) {
      const spec = WANTED_TIERS[nextTier - 1];
      this.escalateCool = ESCALATE_COOLDOWN_SEC;
      this.onEscalate?.(spec, {
        prevTier,
        heat: this.heat,
        source,
        pos,
      });
    }
    this._emitChange();
    return this.tier;
  }

  // Called when the player clears a Tier-5 Lockdown or destroys the Siege Colossus
  // under active alert: wipes all Sentinel Heat and triggers a Network Purge reward.
  purgeNetwork({ reason = 'colossus' } = {}) {
    const peak = Math.max(this.peakTier, this.tier);
    if (peak <= 0 && this.heat <= 0) return false;
    this.heat = 0;
    this.tier = 0;
    this.evading = false;
    this.evadeProgress = 0;
    this.combatTimer = 0;
    this.peakTier = 0;
    this.purgesCompleted += 1;
    const reward = {
      sungold: 18 + peak * 10,
      core: peak >= 4 ? 2 : 1,
      xp: 60 + peak * 35,
      peakTier: peak,
      reason,
    };
    this.onPurge?.(reward);
    this._emitChange();
    return reward;
  }

  update(dt, {
    outdoors = true,
    safeZone = false,
    cloaked = false,
    shrineReset = false,
    inCombatLos = false,
  } = {}) {
    if (dt <= 0) return null;
    if (this.escalateCool > 0) this.escalateCool = Math.max(0, this.escalateCool - dt);

    if (shrineReset && this.heat > 0) {
      return this.purgeNetwork({ reason: 'shrine' });
    }

    if (this.heat <= 0) {
      if (this.tier !== 0 || this.evading) {
        this.tier = 0;
        this.evading = false;
        this.evadeProgress = 0;
        this.peakTier = 0;
        this._emitChange();
      }
      return null;
    }

    if (inCombatLos && !cloaked && !safeZone && outdoors) {
      this.combatTimer = 0;
      this.evading = false;
      this.evadeProgress = 0;
      return null;
    }

    const stealthBoost = cloaked ? 2.4 : 1;
    const safeBoost = (!outdoors || safeZone) ? 3.2 : 1;
    this.combatTimer += dt * stealthBoost * safeBoost;

    const nowEvading = (!outdoors || safeZone || cloaked || this.combatTimer >= EVADE_DELAY_SEC);
    this.evading = nowEvading;

    if (nowEvading) {
      const baseDecay = (!outdoors || safeZone) ? 10.5 : cloaked ? 7.5 : 4.6;
      const tierScale = Math.max(0.65, 1.15 - this.tier * 0.08);
      this.heat = Math.max(0, this.heat - baseDecay * tierScale * dt);
      const nextTier = tierForHeat(this.heat);
      const tierMin = nextTier > 0 ? WANTED_TIERS[nextTier - 1].minHeat : 0;
      const ceiling = nextTier > 0
        ? (WANTED_TIERS[nextTier]?.minHeat ?? WANTED_MAX_HEAT)
        : WANTED_TIERS[0].minHeat;
      const span = Math.max(1, ceiling - tierMin);
      this.evadeProgress = Math.max(0, Math.min(1, 1 - (this.heat - tierMin) / span));
      this.tier = nextTier;
    } else {
      // Slow passive heat bleed even before full evasion kicks in
      this.heat = Math.max(0, this.heat - 0.55 * dt);
      this.tier = tierForHeat(this.heat);
      this.evadeProgress = Math.max(0, Math.min(1, this.combatTimer / EVADE_DELAY_SEC));
    }

    if (this.heat <= 0.01) {
      const clearedPeak = this.peakTier;
      this.heat = 0;
      this.tier = 0;
      this.evading = false;
      this.evadeProgress = 0;
      this.peakTier = 0;
      this.combatTimer = 0;
      let evaded = null;
      if (clearedPeak > 0) {
        this.evasionsCompleted += 1;
        const spec = WANTED_TIERS[clearedPeak - 1];
        evaded = { peakTier: clearedPeak, bonusXp: spec.evadeBonusXp, tierName: spec.name };
        this.onEvadeClear?.(evaded);
      }
      this._emitChange();
      return evaded;
    }

    this._emitChange();
    return null;
  }
}
