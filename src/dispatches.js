// Live Spatial Field Dispatch Calls for Serath: pure, repeatable 3-archetype
// radio contract state machine (Herd / Drone Escort, Timed Cryo-Core Courier,
// Erratic Relic Triage). Zero Three.js or DOM dependencies; integrates with
// BountyBoard streak multipliers, PIP-1 radio comms, and waypoint pin restore.
import { clamp, lerp } from './util.js';

export const DISPATCH_ARCHETYPES = Object.freeze(['escort', 'courier', 'triage']);

const SERATH_DISPATCH_SITES = Object.freeze([
  { id: 'kestrel', name: 'Kestrel Pad', x: -4, z: -33 },
  { id: 'lagoon', name: 'Stillwater Lagoon', x: -104, z: -40 },
  { id: 'fungal', name: 'Fungal Grove', x: -96, z: -96 },
  { id: 'spire', name: 'Choir Spire', x: 92, z: -130 },
  { id: 'freighter', name: 'KSS Albatross', x: 112, z: -116 },
  { id: 'arches', name: 'Choir Arches', x: -30, z: -194 },
  { id: 'observatory', name: 'Sunken Observatory', x: -154, z: 48 },
  { id: 'monolith', name: 'Obsidian Monolith', x: 112, z: -238 },
  { id: 'camp', name: 'Mining Camp 04', x: 162, z: -290 },
]);

export const DISPATCH_SPECS = Object.freeze({
  escort: {
    archetype: 'escort',
    title: 'Herd & Mule Escort',
    discipline: 'FIELD ESCORT',
    reward: { sungold: 26, ferrite: 24, beryl: 14, core: 1 },
    pilotXp: 110,
  },
  courier: {
    archetype: 'courier',
    title: 'Cryo-Core Courier',
    discipline: 'THERMAL RUN',
    baseReward: { sungold: 22, beryl: 20, ferrite: 16 },
    intactBonusReward: { sungold: 14, beryl: 12, core: 1 },
    basePilotXp: 95,
    intactBonusXp: 45,
    decayRate: 1.8,
  },
  triage: {
    archetype: 'triage',
    title: 'Erratic Relic Triage',
    discipline: 'RELIC TRIAGE',
    stabilizeReward: { core: 2, beryl: 18, ferrite: 12 },
    stabilizePilotXp: 160,
    stabilizeShieldDrain: 25,
    stabilizeDuration: 2.5,
    dismantleReward: { sungold: 34, beryl: 28, ferrite: 14 },
    dismantlePilotXp: 90,
    dismantleDuration: 0.8,
    ttl: 120,
  },
});

const DEFAULT_OFFER_INTERVAL = 95;
const DEFAULT_OFFER_TTL = 40;
const ESCORT_SPEED = 8.5;
const ESCORT_FOLLOW_RANGE = 38;
const ESCORT_HAZARD_DPS = 4.5;
const COURIER_REACH = 14;
const TRIAGE_REACH = 16;

function distXZ(a, b) {
  return Math.hypot((a.x ?? 0) - (b.x ?? 0), (a.z ?? 0) - (b.z ?? 0));
}

// Periodic offers never interrupt story cutscenes, active Operations, active
// raids, cryo intro, Sky Run, modals, orbital flight, or automated speedruns.
export function isDispatchSuppressed(ctx = {}) {
  return Boolean(
    ctx.inCutscene
    || ctx.activeOperation
    || ctx.activeRaid
    || ctx.cryoIntro
    || ctx.skyRun
    || ctx.modalOpen
    || ctx.speedrun
    || ctx.inSpace,
  );
}

// Hard suppressors that even block on-demand terminal requests.
function isHardSuppressed(ctx = {}) {
  return Boolean(
    ctx.inCutscene
    || ctx.activeOperation
    || ctx.activeRaid
    || ctx.cryoIntro
    || ctx.skyRun
    || ctx.speedrun,
  );
}

function pickSites(archetype, seed, anchor) {
  const n = SERATH_DISPATCH_SITES.length;
  const startIdx = Math.abs(seed) % n;
  let origin = SERATH_DISPATCH_SITES[startIdx];
  if (anchor && Number.isFinite(anchor.x) && Number.isFinite(anchor.z)) {
    // Prefer a site reasonably close (30..180m) so the dispatch feels local.
    let best = origin;
    let bestScore = Infinity;
    for (let i = 0; i < n; i++) {
      const s = SERATH_DISPATCH_SITES[(startIdx + i) % n];
      const d = distXZ(s, anchor);
      const penalty = d < 28 ? 220 - d : Math.abs(d - 95);
      if (penalty < bestScore) { bestScore = penalty; best = s; }
    }
    origin = best;
  }
  if (archetype === 'triage') return { origin, destination: origin };

  // Pick a destination 115..260m away from origin.
  let dest = SERATH_DISPATCH_SITES[(startIdx + 3) % n];
  let bestScore = Infinity;
  for (let i = 0; i < n; i++) {
    const s = SERATH_DISPATCH_SITES[(startIdx + i) % n];
    if (s.id === origin.id) continue;
    const d = distXZ(origin, s);
    const score = Math.abs(d - 175) + (d < 95 ? 200 : 0);
    if (score < bestScore) { bestScore = score; dest = s; }
  }
  return { origin, destination: dest };
}

export class FieldDispatchSystem {
  constructor({
    bountyBoard = null,
    onOffer = null,
    onStart = null,
    onProgress = null,
    onComplete = null,
    onFail = null,
    onShieldDrain = null,
    onWaypointSave = null,
    onWaypointRestore = null,
    offerInterval = DEFAULT_OFFER_INTERVAL,
    offerTtl = DEFAULT_OFFER_TTL,
  } = {}) {
    this.bountyBoard = bountyBoard;
    this.onOffer = onOffer;
    this.onStart = onStart;
    this.onProgress = onProgress;
    this.onComplete = onComplete;
    this.onFail = onFail;
    this.onShieldDrain = onShieldDrain;
    this.onWaypointSave = onWaypointSave;
    this.onWaypointRestore = onWaypointRestore;
    this.offerInterval = offerInterval;
    this.offerTtl = offerTtl;
    this.reset();
  }

  reset() {
    this.status = 'idle';
    this.offer = null;
    this.active = null;
    this.savedWaypoint = null;
    this.offerCooldown = Math.min(48, this.offerInterval);
    this.completedCount = 0;
    this._seq = 0;
  }

  createJob(archetype = null, { anchor = null, seed = this._seq++ } = {}) {
    const kind = DISPATCH_ARCHETYPES.includes(archetype)
      ? archetype
      : DISPATCH_ARCHETYPES[Math.abs(seed) % DISPATCH_ARCHETYPES.length];
    const { origin, destination } = pickSites(kind, seed, anchor);
    const id = `dispatch-${kind}-${seed}`;

    if (kind === 'escort') {
      const unitKind = seed % 2 === 0 ? 'striderPod' : 'surveyMule';
      const unitLabel = unitKind === 'striderPod' ? 'Strider Pod' : 'Survey Mule';
      const routeDist = Math.max(40, distXZ(origin, destination));
      const hazards = [0.35, 0.7].map((atProgress, i) => ({
        id: `${id}-hz-${i}`,
        atProgress,
        pos: {
          x: lerp(origin.x, destination.x, atProgress),
          z: lerp(origin.z, destination.z, atProgress),
        },
        active: false,
        cleared: false,
      }));
      return {
        id,
        archetype: 'escort',
        unitKind,
        unitLabel,
        title: `${unitLabel} Escort`,
        discipline: DISPATCH_SPECS.escort.discipline,
        origin,
        destination,
        routeDist,
        escortPos: { x: origin.x, z: origin.z },
        progress: 0,
        integrity: 100,
        hazards,
        ttl: this.offerTtl,
        offerLine: `PIP-1: Field Dispatch on channel 4 — a ${unitLabel} needs escort from ${origin.name} to ${destination.name}.`,
      };
    }

    if (kind === 'courier') {
      return {
        id,
        archetype: 'courier',
        title: DISPATCH_SPECS.courier.title,
        discipline: DISPATCH_SPECS.courier.discipline,
        origin,
        destination,
        phase: 'pickup',
        stability: 100,
        decayRate: DISPATCH_SPECS.courier.decayRate,
        ttl: this.offerTtl,
        offerLine: `PIP-1: Priority Cryo-Core Courier — collect a volatile sample at ${origin.name} and sprint it to ${destination.name} before thermal decay hits zero.`,
      };
    }

    return {
      id,
      archetype: 'triage',
      title: DISPATCH_SPECS.triage.title,
      discipline: DISPATCH_SPECS.triage.discipline,
      target: origin,
      phase: 'approach',
      choice: null,
      channelLeft: 0,
      shieldDrainTotal: 0,
      shieldDrained: 0,
      signalTtl: DISPATCH_SPECS.triage.ttl,
      ttl: this.offerTtl,
      offerLine: `PIP-1: Erratic relic distress beacon near ${origin.name}. Reach the signal to stabilize its harmonic core or dismantle it for fast salvage.`,
    };
  }

  // On-demand trigger from Kestrel/Hab terminals or Codex Contracts board.
  requestDispatch({ archetype = null, anchor = null, currentWaypoint = null, autoAccept = true, ctx = null } = {}) {
    if (ctx && isHardSuppressed(ctx)) {
      return { ok: false, reason: 'suppressed' };
    }
    if (this.status === 'active') {
      return { ok: false, reason: 'already-active', active: this.active };
    }
    const job = this.createJob(archetype, { anchor });
    if (!autoAccept) {
      this.status = 'offered';
      this.offer = job;
      this.onOffer?.(job);
      return { ok: true, status: 'offered', job };
    }
    this.offer = job;
    this.status = 'offered';
    return this.acceptOffer({ currentWaypoint });
  }

  acceptOffer({ currentWaypoint = null } = {}) {
    if (this.status !== 'offered' || !this.offer) {
      return { ok: false, reason: 'no-offer' };
    }
    const job = this.offer;
    this.offer = null;
    this.active = job;
    this.status = 'active';
    this.savedWaypoint = currentWaypoint ?? null;
    this.onWaypointSave?.(this.savedWaypoint);
    this.onStart?.(job);
    return { ok: true, status: 'active', job };
  }

  declineOffer() {
    if (this.status !== 'offered') return false;
    this.offer = null;
    this.status = 'idle';
    this.offerCooldown = this.offerInterval * 0.65;
    return true;
  }

  abandon() {
    if (this.status !== 'active' || !this.active) return false;
    const job = this.active;
    const restore = this.savedWaypoint;
    this.active = null;
    this.savedWaypoint = null;
    this.status = 'idle';
    this.offerCooldown = this.offerInterval * 0.65;
    this.onWaypointRestore?.(restore);
    this.onFail?.({
      job,
      reason: 'abandoned',
      radioLine: `PIP-1: Standing down ${job.title}. Waypoint pin restored.`,
    });
    return true;
  }

  // Clear an active escort hazard when hit by blaster/grenade/lance or cleared at close range.
  clearHazardNear(pos, radius = 16) {
    if (this.status !== 'active' || this.active?.archetype !== 'escort' || !pos) {
      return { cleared: false };
    }
    const r = Math.max(1, radius);
    for (const h of this.active.hazards) {
      if (!h.active || h.cleared) continue;
      if (distXZ(pos, h.pos) <= r) {
        h.active = false;
        h.cleared = true;
        this.onProgress?.({ job: this.active, event: 'hazardCleared', hazard: h });
        return { cleared: true, hazard: h };
      }
    }
    return { cleared: false };
  }

  // Choose between 'stabilize' (harmonic scan + shield drain -> higher XP/Core)
  // and 'dismantle' (fast salvage -> Sungold/Beryl) on an Erratic Relic Triage.
  chooseTriage(choice) {
    if (this.status !== 'active' || this.active?.archetype !== 'triage') {
      return { ok: false, reason: 'not-triage' };
    }
    if (this.active.phase !== 'choice') {
      return { ok: false, reason: 'not-at-signal' };
    }
    if (choice !== 'stabilize' && choice !== 'dismantle') {
      return { ok: false, reason: 'invalid-choice' };
    }
    const spec = DISPATCH_SPECS.triage;
    this.active.choice = choice;
    this.active.phase = 'channeling';
    if (choice === 'stabilize') {
      this.active.channelLeft = spec.stabilizeDuration;
      this.active.shieldDrainTotal = spec.stabilizeShieldDrain;
      this.active.shieldDrained = 0;
    } else {
      this.active.channelLeft = spec.dismantleDuration;
      this.active.shieldDrainTotal = 0;
      this.active.shieldDrained = 0;
    }
    this.onProgress?.({ job: this.active, event: 'triageChosen', choice });
    return { ok: true, choice };
  }

  activeWaypoint() {
    if (this.status !== 'active' || !this.active) return null;
    const job = this.active;
    if (job.archetype === 'escort') {
      const hz = job.hazards.find((h) => h.active && !h.cleared);
      if (hz) return { id: 'dispatch', label: 'CLEAR ESCORT HAZARD', x: hz.pos.x, z: hz.pos.z, kind: 'crystal' };
      return { id: 'dispatch', label: `${job.unitLabel.toUpperCase()} (${Math.round(job.progress * 100)}%)`, x: job.escortPos.x, z: job.escortPos.z, kind: 'crystal' };
    }
    if (job.archetype === 'courier') {
      if (job.phase === 'pickup') {
        return { id: 'dispatch', label: `CRYO PICKUP · ${job.origin.name.toUpperCase()}`, x: job.origin.x, z: job.origin.z, kind: 'crystal' };
      }
      return { id: 'dispatch', label: `CRYO DROP (${Math.round(job.stability)}%)`, x: job.destination.x, z: job.destination.z, kind: 'crystal' };
    }
    return { id: 'dispatch', label: `RELIC SIGNAL · ${job.target.name.toUpperCase()}`, x: job.target.x, z: job.target.z, kind: 'crystal' };
  }

  hudSummary() {
    if (this.status === 'offered' && this.offer) {
      return {
        status: 'offered',
        archetype: this.offer.archetype,
        title: this.offer.title,
        subtitle: `Incoming Radio Call · ${Math.ceil(this.offer.ttl)}s`,
        progressPct: clamp(this.offer.ttl / this.offerTtl, 0, 1),
        choiceReady: false,
      };
    }
    if (this.status !== 'active' || !this.active) return null;
    const job = this.active;
    if (job.archetype === 'escort') {
      const hz = job.hazards.find((h) => h.active && !h.cleared);
      return {
        status: 'active',
        archetype: 'escort',
        title: job.title,
        subtitle: hz
          ? `Hazard blocking route! Clear signal · Integrity ${Math.round(job.integrity)}%`
          : `Escort to ${job.destination.name} · ${Math.round(job.progress * 100)}% · Hull ${Math.round(job.integrity)}%`,
        progressPct: job.progress,
        choiceReady: false,
      };
    }
    if (job.archetype === 'courier') {
      return {
        status: 'active',
        archetype: 'courier',
        title: job.title,
        subtitle: job.phase === 'pickup'
          ? `Collect volatile Cryo-Core at ${job.origin.name}`
          : `Deliver to ${job.destination.name} · Stability ${Math.round(job.stability)}%${job.stability > 50 ? ' (INTACT BONUS)' : ''}`,
        progressPct: job.phase === 'pickup' ? 0 : clamp(job.stability / 100, 0, 1),
        choiceReady: false,
      };
    }
    return {
      status: 'active',
      archetype: 'triage',
      title: job.title,
      subtitle: job.phase === 'approach'
        ? `Reach distress beacon at ${job.target.name} · ${Math.ceil(job.signalTtl)}s`
        : job.phase === 'choice'
          ? 'Choose protocol: Stabilize (Shield Drain · +XP/+Core) or Dismantle (+Sungold/+Beryl)'
          : `${job.choice === 'stabilize' ? 'Stabilizing harmonic core' : 'Dismantling relic'} · ${job.channelLeft.toFixed(1)}s`,
      progressPct: job.phase === 'channeling'
        ? 1 - job.channelLeft / (job.choice === 'stabilize' ? DISPATCH_SPECS.triage.stabilizeDuration : DISPATCH_SPECS.triage.dismantleDuration)
        : job.phase === 'choice' ? 0.5 : 0,
      choiceReady: job.phase === 'choice',
    };
  }

  update(dt, ctx = {}) {
    if (!Number.isFinite(dt) || dt <= 0) return;

    if (this.status === 'idle') {
      if (!ctx.outdoors || isDispatchSuppressed(ctx)) return;
      this.offerCooldown -= dt;
      if (this.offerCooldown <= 0) {
        const job = this.createJob(null, { anchor: ctx.playerPos ?? null });
        this.status = 'offered';
        this.offer = job;
        this.offerCooldown = this.offerInterval;
        this.onOffer?.(job);
      }
      return;
    }

    if (this.status === 'offered') {
      if (isDispatchSuppressed(ctx)) {
        this.offer = null;
        this.status = 'idle';
        this.offerCooldown = Math.max(this.offerCooldown, 20);
        return;
      }
      this.offer.ttl -= dt;
      if (this.offer.ttl <= 0) {
        this.offer = null;
        this.status = 'idle';
        this.offerCooldown = this.offerInterval * 0.75;
      }
      return;
    }

    // Active dispatch
    if (!this.active) return;
    if (ctx.cryoIntro || ctx.skyRun || ctx.speedrun || ctx.inSpace) return;
    const playerPos = ctx.playerPos;
    const job = this.active;

    if (job.archetype === 'escort') {
      const activeHazard = job.hazards.find((h) => h.active && !h.cleared);
      if (activeHazard) {
        job.integrity = Math.max(0, job.integrity - ESCORT_HAZARD_DPS * dt);
        if (job.integrity <= 0) {
          this._fail(job, 'Escort integrity lost');
        }
        return;
      }
      if (playerPos && distXZ(playerPos, job.escortPos) <= ESCORT_FOLLOW_RANGE) {
        job.progress = Math.min(1, job.progress + (ESCORT_SPEED * dt) / job.routeDist);
        job.escortPos.x = lerp(job.origin.x, job.destination.x, job.progress);
        job.escortPos.z = lerp(job.origin.z, job.destination.z, job.progress);
        for (const h of job.hazards) {
          if (!h.cleared && !h.active && job.progress >= h.atProgress) {
            h.active = true;
            this.onProgress?.({ job, event: 'hazardSpawned', hazard: h });
            break;
          }
        }
        if (job.progress >= 1 && job.hazards.every((h) => h.cleared)) {
          this._complete(job, {
            reward: { ...DISPATCH_SPECS.escort.reward },
            pilotXp: DISPATCH_SPECS.escort.pilotXp,
            detail: `${job.unitLabel} safely reached ${job.destination.name}`,
            meta: { unitKind: job.unitKind, integrity: Math.round(job.integrity) },
          });
        }
      }
      return;
    }

    if (job.archetype === 'courier') {
      if (job.phase === 'pickup') {
        if (playerPos && distXZ(playerPos, job.origin) <= COURIER_REACH) {
          job.phase = 'deliver';
          this.onProgress?.({ job, event: 'pickedUp' });
        }
        return;
      }
      job.stability = Math.max(0, job.stability - job.decayRate * dt);
      if (job.stability <= 0) {
        this._fail(job, 'Cryo-Core thermally destabilized');
        return;
      }
      if (playerPos && distXZ(playerPos, job.destination) <= COURIER_REACH) {
        const spec = DISPATCH_SPECS.courier;
        const intactBonus = job.stability > 50;
        const reward = { ...spec.baseReward };
        if (intactBonus) {
          for (const [k, v] of Object.entries(spec.intactBonusReward)) {
            reward[k] = (reward[k] || 0) + v;
          }
        }
        const pilotXp = spec.basePilotXp + (intactBonus ? spec.intactBonusXp : 0);
        this._complete(job, {
          reward,
          pilotXp,
          detail: intactBonus
            ? `Delivered ${Math.round(job.stability)}% intact (Intact Bonus!)`
            : `Delivered at ${Math.round(job.stability)}% stability`,
          meta: { stability: Math.round(job.stability), intactBonus },
        });
      }
      return;
    }

    if (job.archetype === 'triage') {
      job.signalTtl = Math.max(0, job.signalTtl - dt);
      if (job.signalTtl <= 0 && job.phase !== 'channeling') {
        this._fail(job, 'Relic distress signal collapsed');
        return;
      }
      if (job.phase === 'approach') {
        if (playerPos && distXZ(playerPos, job.target) <= TRIAGE_REACH) {
          job.phase = 'choice';
          this.onProgress?.({ job, event: 'reachedSignal' });
        }
        return;
      }
      if (job.phase === 'channeling') {
        const spec = DISPATCH_SPECS.triage;
        const stepDt = Math.min(dt, job.channelLeft);
        job.channelLeft = Math.max(0, job.channelLeft - dt);
        if (job.choice === 'stabilize' && job.shieldDrainTotal > 0) {
          const drain = Math.min(
            job.shieldDrainTotal - job.shieldDrained,
            (job.shieldDrainTotal / spec.stabilizeDuration) * stepDt,
          );
          if (drain > 0) {
            job.shieldDrained += drain;
            this.onShieldDrain?.(drain);
          }
        }
        if (job.channelLeft <= 0) {
          const stabilized = job.choice === 'stabilize';
          this._complete(job, {
            reward: stabilized ? { ...spec.stabilizeReward } : { ...spec.dismantleReward },
            pilotXp: stabilized ? spec.stabilizePilotXp : spec.dismantlePilotXp,
            detail: stabilized
              ? 'Relic core harmonized — elevated Pilot XP & Core recovered'
              : 'Relic dismantled — Sungold & Beryl salvaged',
            meta: { choice: job.choice, shieldDrained: Math.round(job.shieldDrained) },
          });
        }
      }
    }
  }

  _complete(job, { reward, pilotXp, detail, meta }) {
    const restore = this.savedWaypoint;
    this.active = null;
    this.savedWaypoint = null;
    this.status = 'idle';
    this.completedCount += 1;
    this.offerCooldown = this.offerInterval;

    const payout = this.bountyBoard?.completeDispatch?.({
      title: job.title,
      archetype: job.archetype,
      discipline: job.discipline,
      reward,
      pilotXp,
      meta,
    }) ?? null;

    this.onWaypointRestore?.(restore);
    const mult = payout?.multiplier ?? 1;
    const radioLine = `PIP-1: ${job.title} confirmed — ${detail}. ${mult > 1 ? `${mult.toFixed(2).replace(/\.00$/, '.0')}× streak bonus logged.` : 'Cargo and Pilot XP credited.'}`;
    this.onComplete?.({ job, reward: payout?.reward ?? reward, paid: payout?.paid ?? null, pilotXp: payout?.pilotXp ?? pilotXp, streak: payout?.streak ?? 0, multiplier: mult, detail, meta, radioLine });
  }

  _fail(job, reason) {
    const restore = this.savedWaypoint;
    this.active = null;
    this.savedWaypoint = null;
    this.status = 'idle';
    this.offerCooldown = this.offerInterval * 0.75;
    this.onWaypointRestore?.(restore);
    const radioLine = `PIP-1: ${job.title} aborted — ${reason}. Restoring your previous waypoint.`;
    this.onFail?.({ job, reason, radioLine });
  }
}
