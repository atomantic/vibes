// Dynamic Frontier Bounties & Contract Board (Borderlands 4 / Cyberpunk Gigs /
// No Man's Sky Nexus Missions): 12 rotating cross-realm contracts across Combat,
// Mobility/Rifts, and Frontier/Orbital Ops with live progress tracking,
// escalating streak multipliers (1.0x -> 2.0x), Field Pack payouts & Codex sync.
import { BOUNTY_SPECS, BOUNTY_BY_ID, BOUNTY_SLOTS } from './worldData.js';

export { BOUNTY_SPECS, BOUNTY_BY_ID };

export function bountyStreakMultiplier(streak) {
  const s = Math.max(0, Math.floor(Number(streak) || 0));
  if (s >= 4) return 2.0;
  if (s === 3) return 1.75;
  if (s === 2) return 1.5;
  if (s === 1) return 1.25;
  return 1.0;
}

function pickForSlot(slot, seed, excludeIds) {
  const pool = BOUNTY_SPECS.filter((b) => b.slot === slot && !excludeIds.has(b.id));
  const list = pool.length ? pool : BOUNTY_SPECS.filter((b) => b.slot === slot);
  return list[Math.abs(seed) % list.length];
}

function defaultBounties(seed = 1) {
  const exclude = new Set();
  const active = BOUNTY_SLOTS.map((slot, i) => {
    const spec = pickForSlot(slot, seed + i * 3, exclude);
    exclude.add(spec.id);
    return { id: spec.id, progress: 0 };
  });
  return { completedCount: 0, streak: 0, seed, active };
}

export function readBounties(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return defaultBounties(1);
  const completedCount = Number.isInteger(data.completedCount) && data.completedCount >= 0 ? data.completedCount : 0;
  const streak = Number.isInteger(data.streak) && data.streak >= 0 ? data.streak : 0;
  const seed = Number.isInteger(data.seed) && data.seed >= 0 ? data.seed : 1;

  const bySlot = new Map();
  if (Array.isArray(data.active)) {
    for (const entry of data.active) {
      if (!entry || typeof entry !== 'object') continue;
      const spec = BOUNTY_BY_ID[entry.id];
      if (!spec || bySlot.has(spec.slot)) continue;
      const rawP = Number.isFinite(entry.progress) ? Math.max(0, Math.floor(entry.progress)) : 0;
      bySlot.set(spec.slot, { id: spec.id, progress: Math.min(spec.goal - 1, rawP) });
    }
  }
  const used = new Set([...bySlot.values()].map((e) => e.id));
  const active = BOUNTY_SLOTS.map((slot, i) => {
    if (bySlot.has(slot)) return bySlot.get(slot);
    const spec = pickForSlot(slot, seed + completedCount + i * 3, used);
    used.add(spec.id);
    return { id: spec.id, progress: 0 };
  });
  const dispatchXp = Number.isInteger(data.dispatchXp) && data.dispatchXp > 0 ? data.dispatchXp : 0;
  return dispatchXp > 0
    ? { completedCount, streak, seed, active, dispatchXp }
    : { completedCount, streak, seed, active };
}

export function scaleBountyReward(reward, streak) {
  const mul = bountyStreakMultiplier(streak);
  const scaled = {};
  for (const [item, qty] of Object.entries(reward || {})) {
    if (item === 'core' || item === 'cell' || item === 'patch') {
      scaled[item] = qty + (item === 'core' && mul >= 2 ? 1 : 0);
    } else {
      scaled[item] = Math.round(qty * mul);
    }
  }
  return scaled;
}

export class BountyBoard {
  constructor(codex, pack = null, { onProgress = null, onComplete = null } = {}) {
    this.codex = codex;
    this.pack = pack;
    this.onProgress = onProgress;
    this.onComplete = onComplete;
  }

  get state() {
    if (!this.codex.bounties) this.codex.bounties = defaultBounties(1);
    return this.codex.bounties;
  }

  get multiplier() {
    return bountyStreakMultiplier(this.state.streak);
  }

  get activeContracts() {
    return this.state.active.map((entry) => {
      const spec = BOUNTY_BY_ID[entry.id];
      return {
        ...spec,
        progress: entry.progress,
        pct: spec ? Math.min(1, entry.progress / spec.goal) : 0,
        scaledReward: spec ? scaleBountyReward(spec.reward, this.state.streak) : {},
      };
    }).filter((c) => Boolean(c.id));
  }

  // Record a live gameplay event (e.g. 'reaction', 'breach', 'actionSkill',
  // 'hostileKill', 'flow', 'archBoost', 'riftShard', 'worldEvent', 'mine',
  // 'baseDeploy', 'spaceKill', 'asteroidCrack'). Returns list of completed contracts.
  record(event, amount = 1) {
    if (!event || !Number.isFinite(amount) || amount <= 0) return [];
    const inc = Math.max(1, Math.floor(amount));
    const completions = [];
    const updates = [];

    this.codex.edit(() => {
      if (!this.codex.bounties) this.codex.bounties = defaultBounties(1);
      const st = this.codex.bounties;
      let changed = false;

      for (let i = 0; i < st.active.length; i++) {
        const entry = st.active[i];
        const spec = BOUNTY_BY_ID[entry.id];
        if (!spec || spec.event !== event) continue;

        entry.progress = Math.min(spec.goal, entry.progress + inc);
        changed = true;

        if (entry.progress >= spec.goal) {
          const streakBefore = st.streak;
          const reward = scaleBountyReward(spec.reward, streakBefore);
          st.completedCount += 1;
          st.streak += 1;
          st.seed += 1;
          // Rotate in a fresh contract for this slot
          const used = new Set(st.active.map((a) => a.id));
          const next = pickForSlot(spec.slot, st.seed + st.completedCount * 5 + i, used);
          st.active[i] = { id: next.id, progress: 0 };
          completions.push({ spec, reward, streak: st.streak, multiplier: bountyStreakMultiplier(streakBefore), next });
        } else {
          updates.push({ spec, progress: entry.progress, goal: spec.goal });
        }
      }
      return changed;
    }, { defer: completions.length === 0 });

    if (completions.length > 0) {
      for (const done of completions) {
        const paid = {};
        if (this.pack) {
          for (const [item, qty] of Object.entries(done.reward)) {
            const took = this.pack.add(item, qty);
            if (took > 0) paid[item] = took;
          }
        }
        done.paid = paid;
        this.onComplete?.(done);
      }
      this.codex.onChange?.();
    } else if (updates.length > 0) {
      for (const upd of updates) this.onProgress?.(upd);
    }
    return completions;
  }

  // Complete a live spatial Field Dispatch: feeds streak multipliers and
  // cargo/Pilot XP payouts without duplicating or modifying passive bounty slots.
  completeDispatch({
    title = 'Field Dispatch',
    archetype = 'dispatch',
    discipline = 'FIELD DISPATCH',
    reward = {},
    pilotXp = 85,
    meta = null,
  } = {}) {
    let result = null;
    this.codex.edit(() => {
      if (!this.codex.bounties) this.codex.bounties = defaultBounties(1);
      const st = this.codex.bounties;
      const streakBefore = st.streak;
      const multiplier = bountyStreakMultiplier(streakBefore);
      const scaledReward = scaleBountyReward(reward, streakBefore);
      const scaledXp = Math.max(85, Math.round((Number(pilotXp) || 85) * multiplier));
      const extraXp = Math.max(0, scaledXp - 85);
      st.completedCount += 1;
      st.streak += 1;
      if (extraXp > 0) st.dispatchXp = (Number(st.dispatchXp) || 0) + extraXp;
      result = {
        spec: { id: `dispatch:${archetype}`, title, discipline, reward },
        reward: scaledReward,
        pilotXp: scaledXp,
        streak: st.streak,
        multiplier,
        meta,
        isDispatch: true,
      };
      return true;
    });

    if (result) {
      const paid = {};
      if (this.pack) {
        for (const [item, qty] of Object.entries(result.reward)) {
          const took = this.pack.add(item, qty);
          if (took > 0) paid[item] = took;
        }
      }
      result.paid = paid;
      this.onComplete?.(result);
      this.codex.onChange?.();
    }
    return result;
  }

  // Rotate all 3 active contracts to a fresh set without resetting completedCount.
  reroll() {
    let nextActive = [];
    this.codex.edit(() => {
      if (!this.codex.bounties) this.codex.bounties = defaultBounties(1);
      const st = this.codex.bounties;
      st.seed += 7;
      const oldIds = new Set(st.active.map((a) => a.id));
      const used = new Set();
      st.active = BOUNTY_SLOTS.map((slot, i) => {
        const pool = BOUNTY_SPECS.filter((b) => b.slot === slot && !oldIds.has(b.id) && !used.has(b.id));
        const spec = pool.length
          ? pool[Math.abs(st.seed + i * 3) % pool.length]
          : pickForSlot(slot, st.seed + i * 3, used);
        used.add(spec.id);
        return { id: spec.id, progress: 0 };
      });
      nextActive = st.active.map((a) => a.id);
      return true;
    });
    this.codex.onChange?.();
    return nextActive;
  }
}
