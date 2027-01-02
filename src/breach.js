// Cyberpunk-inspired Kiroshi Analysis Visor Quickhack / Harmonic Breach Cyberdeck:
// While holding the Analysis Visor outdoors, spend regenerating Suit RAM to upload
// tactical breaches directly into locked Wardens, Sovereign Overlord, Frontier Raiders,
// or Volatile Plasma Barrels (remote detonation + elemental Contagion & reactions).
import * as THREE from 'three';
import { clamp } from './util.js';

export const BREACH_RAM_MAX = 100;
export const BREACH_COOLDOWN = 0.65;
export const BREACH_BASE_REGEN = 9; // RAM/s baseline

export const BREACH_PROTOCOLS = Object.freeze([
  {
    id: 'short_circuit',
    name: 'SHORT CIRCUIT',
    cost: 35,
    element: 'arc',
    color: '#7ef6ff',
    short: 'Arc burst · drops Aegis · interrupts charge · Arc reactions',
  },
  {
    id: 'optic_reboot',
    name: 'OPTIC REBOOT',
    cost: 30,
    element: 'void',
    color: '#d4a6ff',
    short: 'Stuns 4s · tags & primes · +35% crit vulnerability',
  },
  {
    id: 'meltdown',
    name: 'THERMAL MELTDOWN',
    cost: 45,
    element: 'solar',
    color: '#ff9852',
    short: 'Ignites target & spreads active elements (9.5m Contagion)',
  },
  {
    id: 'neural_hijack',
    name: 'NEURAL HIJACK',
    cost: 55,
    element: 'void',
    color: '#f29eff',
    short: 'Turns Raider rogue for 9s · jams/strips Warden Aegis',
  },
  {
    id: 'choir_ping',
    name: 'CHOIR PING',
    cost: 20,
    element: 'arc',
    color: '#7fffe0',
    short: 'Tags & exposes all foes in 65m · refunds up to +20 RAM',
  },
]);

export const BARREL_BREACH = Object.freeze({
  id: 'detonate',
  name: 'REMOTE DETONATE',
  cost: 25,
  element: 'solar',
  color: '#ffc864',
  short: 'Remotely detonates Volatile Plasma Barrel',
});

export const BREACH_BY_ID = Object.freeze(
  Object.fromEntries([...BREACH_PROTOCOLS, BARREL_BREACH].map((p) => [p.id, p])),
);

function isTargetAlive(target) {
  if (!target?.entity) return false;
  if (target.isBarrel) return Boolean(target.entity.active);
  if (!target.isHostile) return false;
  if (target.entity.alive !== undefined) return Boolean(target.entity.alive);
  return !target.entity.dead;
}

export class BreachDeck {
  constructor() {
    this.maxRam = BREACH_RAM_MAX;
    this.ram = BREACH_RAM_MAX;
    this.ramRegenMul = 1;
    this.selectedIndex = 0;
    this.cooldown = 0;
    this.uploadFlash = 0;
    this.totalBreaches = 0;
    this._v = new THREE.Vector3();
  }

  setCyberware(mods) {
    const nextMax = BREACH_RAM_MAX + (mods?.bonusRam || 0);
    const delta = nextMax - this.maxRam;
    this.maxRam = nextMax;
    this.ramRegenMul = mods?.ramRegenMul || 1;
    this.breachDmgMul = mods?.breachDmgMul || 1;
    if (delta > 0) this.ram = Math.min(this.maxRam, this.ram + delta);
    else this.ram = Math.min(this.maxRam, this.ram);
  }

  get selected() {
    return BREACH_PROTOCOLS[this.selectedIndex] ?? BREACH_PROTOCOLS[0];
  }

  cycle(dir = 1) {
    const n = BREACH_PROTOCOLS.length;
    this.selectedIndex = ((this.selectedIndex + (dir < 0 ? -1 : 1)) % n + n) % n;
    return this.selected;
  }

  select(id) {
    const idx = BREACH_PROTOCOLS.findIndex((p) => p.id === id);
    if (idx < 0) return null;
    this.selectedIndex = idx;
    return this.selected;
  }

  protocolFor(target) {
    if (!target) return this.selected;
    if (target.isBarrel) return BARREL_BREACH;
    return this.selected;
  }

  canExecute(target) {
    if (!isTargetAlive(target) || this.cooldown > 0) return false;
    const proto = this.protocolFor(target);
    return this.ram >= proto.cost;
  }

  addRam(amount) {
    if (!Number.isFinite(amount) || amount <= 0) return this.ram;
    this.ram = clamp(this.ram + amount, 0, this.maxRam);
    return this.ram;
  }

  update(dt, { overclock = 0, flow = 0, tractorBoost = false, mutatorRamMul = 1 } = {}) {
    if (dt <= 0) return;
    if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - dt);
    if (this.uploadFlash > 0) this.uploadFlash = Math.max(0, this.uploadFlash - dt * 2.4);
    const rate = (BREACH_BASE_REGEN
      + (overclock > 0 ? 7 : 0)
      + (flow >= 3 ? 4 : 0)
      + (tractorBoost ? 4 : 0)) * (this.ramRegenMul || 1) * (mutatorRamMul || 1);
    this.ram = Math.min(this.maxRam, this.ram + rate * dt);
  }

  // Upload the active (or barrel-contextual) quickhack into a Visor-locked target.
  execute(target, {
    gear = null,
    wardens = null,
    encounters = null,
    patrols = null,
    visorScanner = null,
    fx = null,
    sound = null,
    origin = null,
    onEvent = null,
  } = {}) {
    if (!isTargetAlive(target)) return { ok: false, reason: 'no-target' };
    const proto = this.protocolFor(target);
    if (this.cooldown > 0) return { ok: false, reason: 'cooldown', proto };
    if (this.ram < proto.cost) return { ok: false, reason: 'low-ram', proto, need: proto.cost, ram: this.ram };

    this.ram = Math.max(0, this.ram - proto.cost);
    this.cooldown = BREACH_COOLDOWN;
    this.uploadFlash = 1;
    this.totalBreaches += 1;

    const entity = target.entity;
    const worldPos = target.worldPos || entity.pos;

    // 1. Remote Volatile Barrel Detonation
    if (proto.id === 'detonate') {
      const hits = encounters?.detonateBarrel?.(entity, { wardens }) ?? 0;
      if (origin && worldPos) fx?.lance?.(origin, worldPos, 'lance', 1.25);
      sound?.play?.('breachShock', { at: worldPos, ref: 30, gain: 0.92, pitch: 0.92 });
      const res = { ok: true, proto, target, hits, aegisBroken: false, spread: 0, reaction: null };
      onEvent?.(res);
      return res;
    }

    // 2. Aerial Sentinel Patrol Quickhack (OPTIC REBOOT blinds searchlight for 8 s)
    const isPatrol = Boolean(target.isPatrol || patrols?.drones?.includes(entity));
    if (isPatrol) {
      let blinded = false;
      if (proto.id === 'optic_reboot') {
        blinded = Boolean(patrols?.blind?.(entity, 8.0));
        visorScanner?.tagEntity?.(entity, { id: target.id, spec: target.spec });
        if (origin && worldPos) fx?.lance?.(origin, worldPos, 'beam', 1.15);
        sound?.play?.('breachReboot', { at: worldPos, ref: 45, gain: 0.9 });
      } else if (proto.id === 'short_circuit') {
        patrols?.damage?.(entity, 45, { crit: false, element: 'arc' });
        if (entity.alive) patrols?.blind?.(entity, 2.5);
        visorScanner?.tagEntity?.(entity, { id: target.id, spec: target.spec });
        if (origin && worldPos) fx?.lance?.(origin, worldPos, 'lance', 1.3);
        sound?.play?.('breachShock', { at: worldPos, ref: 45, gain: 0.95 });
      } else if (proto.id === 'meltdown') {
        patrols?.damage?.(entity, 36, { crit: false, element: 'solar' });
        visorScanner?.tagEntity?.(entity, { id: target.id, spec: target.spec });
        if (origin && worldPos) fx?.lance?.(origin, worldPos, 'lance', 1.25);
        sound?.play?.('breachMeltdown', { at: worldPos, ref: 45, gain: 0.95 });
      } else if (proto.id === 'neural_hijack') {
        blinded = Boolean(patrols?.blind?.(entity, 10.0));
        visorScanner?.tagEntity?.(entity, { id: target.id, spec: target.spec });
        let zapped = 0;
        if (encounters?.foes && worldPos) {
          for (const f of encounters.foes) {
            if (!f || f.dead || !f.pos || f.pos.distanceTo(worldPos) > 28) continue;
            encounters.damage(f, 35, { element: 'arc' });
            f.stagger = Math.max(f.stagger || 0, 1.5);
            fx?.lance?.(worldPos, f.pos, 'beam', 1.0);
            zapped++;
          }
        }
        if (origin && worldPos) fx?.lance?.(origin, worldPos, 'lance', 1.3);
        sound?.play?.('breachHijack', { at: worldPos, ref: 45, gain: 0.95 });
        const res = { ok: true, proto, target, hits: 1 + zapped, aegisBroken: false, spread: zapped, reaction: null, blinded, hijacked: true };
        onEvent?.(res);
        return res;
      } else if (proto.id === 'choir_ping') {
        visorScanner?.tagEntity?.(entity, { id: target.id, spec: target.spec });
        let linked = 0;
        if (worldPos) {
          for (const d of (patrols?.drones || [])) {
            if (d && d !== entity && d.alive && d.pos && d.pos.distanceTo(worldPos) <= 65) {
              visorScanner?.tagEntity?.(d, { id: 'patrol' });
              linked++;
            }
          }
          for (const w of (wardens?.members || [])) {
            if (w && !w.dead && w.pos && w.pos.distanceTo(worldPos) <= 65) {
              w.breachVulnT = Math.max(w.breachVulnT || 0, 8.0);
              visorScanner?.tagEntity?.(w, { id: w.boss ? 'overlord' : 'warden' });
              linked++;
            }
          }
          for (const f of (encounters?.foes || [])) {
            if (f && !f.dead && f.pos && f.pos.distanceTo(worldPos) <= 65) {
              f.breachVulnT = Math.max(f.breachVulnT || 0, 8.0);
              visorScanner?.tagEntity?.(f, { id: f.type });
              linked++;
            }
          }
        }
        const refund = Math.min(20, linked * 4);
        if (refund > 0) this.addRam(refund);
        if (origin && worldPos) fx?.lance?.(origin, worldPos, 'beam', 1.2);
        sound?.play?.('breachPing', { at: worldPos, ref: 45, gain: 0.9 });
        const res = { ok: true, proto, target, hits: 1 + linked, aegisBroken: false, spread: linked, reaction: null, blinded: false, pinged: 1 + linked, ramRefund: refund };
        onEvent?.(res);
        return res;
      }
      const res = { ok: true, proto, target, hits: 1, aegisBroken: false, spread: 0, reaction: null, blinded };
      onEvent?.(res);
      return res;
    }

    const isWarden = Boolean(wardens?.members?.includes(entity));
    const dmgMul = (this.breachDmgMul || 1) * (gear?.opMutators?.breachDmgMul || 1);
    const applyDmg = (who, amt, isW, opts = {}) => {
      const scaled = Math.round(amt * dmgMul);
      if (isW) wardens?.damage?.(who, scaled, opts);
      else encounters?.damage?.(who, scaled, opts);
    };

    let aegisBroken = false;
    let spread = 0;
    let reaction = null;
    let hijacked = false;
    let pinged = 0;
    let ramRefund = 0;

    if (proto.id === 'short_circuit') {
      const dmg = entity.boss ? 62 : 44;
      if (entity.charge > 0) entity.charge = 0;
      if ('stagger' in entity || !isWarden) entity.stagger = Math.max(entity.stagger || 0, 2.2);
      if (entity.boss && wardens?.destabilizeAegis) {
        aegisBroken = Boolean(wardens.destabilizeAegis(entity, 4.5));
      }
      if (gear?.triggerBreachReaction) {
        reaction = gear.triggerBreachReaction(entity, 'arc', isWarden, dmg);
      }
      applyDmg(entity, dmg, isWarden, { crit: aegisBroken || Boolean(reaction), element: 'arc' });
      visorScanner?.tagEntity?.(entity, { id: target.id, spec: target.spec });
      if (origin && worldPos) fx?.lance?.(origin, worldPos, 'lance', 1.35);
      sound?.play?.('breachShock', { at: worldPos, ref: 30, gain: 0.95 });
    } else if (proto.id === 'optic_reboot') {
      entity.charge = 0;
      entity.stagger = Math.max(entity.stagger || 0, 4.0);
      entity.primed = Math.max(entity.primed || 0, 6.0);
      entity.breachVulnT = Math.max(entity.breachVulnT || 0, 6.0);
      visorScanner?.tagEntity?.(entity, { id: target.id, spec: target.spec });
      if (origin && worldPos) fx?.lance?.(origin, worldPos, 'beam', 1.1);
      sound?.play?.('breachReboot', { at: worldPos, ref: 30, gain: 0.9 });
    } else if (proto.id === 'meltdown') {
      const dmg = 32;
      // Contagion spread: snapshot active statuses BEFORE thermal strike so Void/Cryo carry cleanly
      const carryCryo = entity.cryoT > 0 ? Math.min(4.0, entity.cryoT) : 0;
      const carryVoid = entity.voidT > 0 ? Math.min(4.0, entity.voidT) : 0;
      const carryPrime = entity.primed > 0 ? Math.min(5.0, entity.primed) : 0;
      if (gear?.triggerBreachReaction) {
        reaction = gear.triggerBreachReaction(entity, 'solar', isWarden, dmg);
      }
      applyDmg(entity, dmg, isWarden, { crit: Boolean(reaction), element: 'solar' });
      entity.burnT = Math.max(entity.burnT || 0, 5.0);
      visorScanner?.tagEntity?.(entity, { id: target.id, spec: target.spec });

      // Propagate burn & any active elemental statuses + thermal splash within 9.5 m
      const spreadTo = (other, otherWarden) => {
        if (!other || other === entity || other.dead || !other.pos || !worldPos) return;
        if (other.pos.distanceTo(worldPos) > 9.5) return;
        applyDmg(other, 18, otherWarden, { element: 'solar' });
        other.burnT = Math.max(other.burnT || 0, 4.0);
        if (carryCryo > 0) other.cryoT = Math.max(other.cryoT || 0, carryCryo);
        if (carryVoid > 0) other.voidT = Math.max(other.voidT || 0, carryVoid);
        if (carryPrime > 0) other.primed = Math.max(other.primed || 0, carryPrime);
        fx?.lance?.(worldPos, other.pos, 'beam', 0.85);
        spread += 1;
      };
      if (wardens?.members) {
        for (const w of wardens.members) spreadTo(w, true);
      }
      if (encounters?.foes) {
        for (const f of encounters.foes) spreadTo(f, false);
      }
      if (origin && worldPos) fx?.lance?.(origin, worldPos, 'lance', 1.25);
      sound?.play?.('breachMeltdown', { at: worldPos, ref: 30, gain: 0.95 });
    } else if (proto.id === 'neural_hijack') {
      entity.charge = 0;
      visorScanner?.tagEntity?.(entity, { id: target.id, spec: target.spec });
      if (!isWarden) {
        // Cyberpunk Cyberpsychosis: Raider turns rogue and attacks its own squadmates for 9 s!
        entity.hijackT = 9.0;
        entity.hijackCool = 0.2;
        entity.stagger = Math.max(entity.stagger || 0, 0.65);
        entity.voidT = Math.max(entity.voidT || 0, 6.0);
        entity.primed = Math.max(entity.primed || 0, 6.0);
        hijacked = true;
      } else {
        // Vault Warden / Overlord: heavy neural feedback shock + strips Aegis for 5 s!
        const dmg = entity.boss ? 70 : 54;
        entity.stagger = Math.max(entity.stagger || 0, 4.0);
        entity.voidT = Math.max(entity.voidT || 0, 6.0);
        entity.primed = Math.max(entity.primed || 0, 6.0);
        if (entity.boss && wardens?.destabilizeAegis) {
          aegisBroken = Boolean(wardens.destabilizeAegis(entity, 5.0));
        }
        if (gear?.triggerBreachReaction) {
          reaction = gear.triggerBreachReaction(entity, 'void', true, dmg);
        }
        applyDmg(entity, dmg, true, { crit: aegisBroken || Boolean(reaction), element: 'void' });
        hijacked = true;
      }
      if (origin && worldPos) fx?.lance?.(origin, worldPos, 'lance', 1.35);
      sound?.play?.('breachHijack', { at: worldPos, ref: 34, gain: 0.96 });
    } else if (proto.id === 'choir_ping') {
      entity.breachVulnT = Math.max(entity.breachVulnT || 0, 8.0);
      entity.primed = Math.max(entity.primed || 0, 5.0);
      visorScanner?.tagEntity?.(entity, { id: target.id, spec: target.spec });
      pinged = 1;
      const linkTarget = (other, id) => {
        if (!other || other === entity || other.dead || other.alive === false || !other.pos || !worldPos) return;
        if (other.pos.distanceTo(worldPos) > 65) return;
        other.breachVulnT = Math.max(other.breachVulnT || 0, 8.0);
        visorScanner?.tagEntity?.(other, { id });
        fx?.lance?.(worldPos, other.pos, 'beam', 0.65);
        spread += 1;
        pinged += 1;
      };
      if (wardens?.members) {
        for (const w of wardens.members) linkTarget(w, w.boss ? 'overlord' : 'warden');
      }
      if (encounters?.foes) {
        for (const f of encounters.foes) linkTarget(f, f.type);
      }
      if (patrols?.drones) {
        for (const d of patrols.drones) linkTarget(d, 'patrol');
      }
      ramRefund = Math.min(20, spread * 4);
      if (ramRefund > 0) this.addRam(ramRefund);
      if (origin && worldPos) fx?.lance?.(origin, worldPos, 'beam', 1.25);
      sound?.play?.('breachPing', { at: worldPos, ref: 38, gain: 0.92 });
    }

    const res = { ok: true, proto, target, hits: 1 + spread, aegisBroken, spread, reaction, hijacked, pinged, ramRefund };
    onEvent?.(res);
    return res;
  }

  reset() {
    this.ram = this.maxRam;
    this.selectedIndex = 0;
    this.cooldown = 0;
    this.uploadFlash = 0;
    this.totalBreaches = 0;
  }
}
