// No Man's Sky style Analysis Visor Biometric Discovery Scanner: hold RMB / L2
// on foot outdoors to lock onto Serath fauna, Wardens, and ancient biome wonders,
// fill a 1.15s biometric scan ring, reveal scientific taxonomy & stats, and
// earn Discovery Resource rewards persisted in Codex.
import * as THREE from 'three';

export const BIO_SPECIES = {
  strider: {
    id: 'strider',
    title: 'STRIDER GIGANTUS',
    kind: 'FAUNA · MEGAFAUNA',
    stats: 'Mass 14.2 t · Diet: Piezo-Lichen · Herd-Guardian',
    note: 'Bioluminescent ribs resonate at 110 Hz to anchor the low voice of Serath’s mantle chord.',
    reward: { quartz: 20 },
  },
  skyray: {
    id: 'skyray',
    title: 'VELAIA CAERULEA',
    kind: 'FAUNA · AERIAL MANTA',
    stats: 'Span 7.4 m · Diet: Ionized Spores · Migratory',
    note: 'Rides ionized high-altitude thermals; wingbeats modulate harmonic melodies across the basin.',
    reward: { beryl: 20 },
  },
  glimmer: {
    id: 'glimmer',
    title: 'VULPES LUMINA',
    kind: 'FAUNA · MEADOW SPRITE',
    stats: 'Mass 18 kg · Diet: Sungold Nectar · Curious',
    note: 'Ear-lantern chromatophores shift blue when startled and honey-gold when bonding with travelers.',
    reward: { quartz: 20 },
  },
  leviathan: {
    id: 'leviathan',
    title: 'CETUS HARMONIA',
    kind: 'FAUNA · APEX LEVIATHAN',
    stats: 'Length 132 m · Diet: Atmospheric Plasma · Ancient',
    note: 'Carries a living crystal garden along her dorsal spine; her song dims the twilight across Serath.',
    reward: { sungold: 35 },
  },
  warden: {
    id: 'warden',
    title: 'CUSTOS CHOIR-IV',
    kind: 'CONSTRUCT · SENTINEL',
    stats: 'Alloy: Piezo-Titanium · Optic Crit ×1.75 · Hostile',
    note: 'Autonomous First Choir quarantine drone triggered by Sol 125 deep-core drilling.',
    reward: { ferrite: 20 },
  },
  overlord: {
    id: 'overlord',
    title: 'ARCHON SOVEREIGN',
    kind: 'CONSTRUCT · APEX BOSS',
    stats: '3× Aegis Barriers · Dual Armillary · Solar Nova',
    note: 'Command node of Serath’s planetary defense grid guarding the northern Sungold vault.',
    reward: { sungold: 30 },
  },
  fungal: {
    id: 'fungal',
    title: 'MYCELIA NOCTIS',
    kind: 'FLORA · GIANT FUNGAL GROVE',
    stats: 'Height 11 m · Emission 488 nm · Symbiotic',
    note: 'Colossal luminescent umbrella caps whose spores fertilize the surrounding lavender meadows.',
    reward: { beryl: 20 },
  },
  freighter: {
    id: 'freighter',
    title: 'KSS ALBATROSS WRECK',
    kind: 'WRECKAGE · SOL-122 FREIGHTER',
    stats: 'Hull 38 m · Impact 24° · Ruptured Drive Core',
    note: 'Pre-blackout supply freighter clipped by orbital debris; salvageable reserve pods remain inside.',
    reward: { ferrite: 25, sungold: 10 },
  },
  arch: {
    id: 'arch',
    title: 'FIRST CHOIR RESONANCE ARCH',
    kind: 'MONOLITH · PRE-HUMAN',
    stats: 'Resonance 432 Hz · Basalt-Quartz · >40,000 yr',
    note: 'Tuned stone gateway framing a floating harmonic ring aligned directly with Vespera Shard.',
    reward: { sungold: 20 },
  },
  monolith: {
    id: 'monolith',
    title: 'OBSIDIAN MONOLITH ANOMALY',
    kind: 'WONDER · BASALT ANCHOR',
    stats: 'Six-Pillar Ring · Piezo-Ground · Ion Capacitor',
    note: 'Pre-human obsidian polyhedron grounding atmospheric lightning into clean harmonic shield power.',
    reward: { sungold: 25 },
  },
  observatory: {
    id: 'observatory',
    title: 'SUNKEN OBSERVATORY DOME',
    kind: 'WONDER · CELESTIAL ASTROLABE',
    stats: 'Geodesic Brass · Tri-Body Orrery · Active',
    note: 'Ancient dome tracking Serath, Vespera Shard, and Cryo-Comet Halcyon in lockstep resonance.',
    reward: { beryl: 25 },
  },
  jackal: {
    id: 'jackal',
    title: 'RAIDER JACKAL SKIRMISHER',
    kind: 'HOSTILE · QUAD-LEG DROP UNIT',
    stats: 'Hull 75 · High Mobility · Weakpoint: Optic Core',
    note: 'Fast orbital drop-pod interceptor designed to flank surveyors and flush them out of cover.',
    reward: { ferrite: 20 },
  },
  stalker: {
    id: 'stalker',
    title: 'RAIDER STALKER INTERCEPTOR',
    kind: 'HOSTILE · HOVER ASSAULT DRONE',
    stats: 'Hull 115 · Tether Lunge · Weakpoint: Optic Core',
    note: 'Hover-chassis raider capable of leaping across mesas; interrupt its charging optic for a heavy stagger.',
    reward: { beryl: 20 },
  },
  goliath: {
    id: 'goliath',
    title: 'RAIDER GOLIATH ENFORCER',
    kind: 'HOSTILE · HEAVY MORTAR UNIT',
    stats: 'Hull 260 · Plasma Mortar · Elemental Champions',
    note: 'Armored orbital siege frame. Detonate nearby volatile barrels or stack elemental reactions to shatter its guard.',
    reward: { sungold: 25 },
  },
};
export const BIO_TOTAL = Object.keys(BIO_SPECIES).length;

const SCAN_SECONDS = 1.15;
const HOSTILE_IDS = new Set(['warden', 'overlord', 'jackal', 'stalker', 'goliath']);
const TAG_TTL = 18;
const AUTO_TAG_HOLD = 0.45;

function tacticalSummary(id, entity) {
  if (!HOSTILE_IDS.has(id)) return null;
  if (id === 'overlord') {
    return (entity?.aegisDown ?? 0) > 0
      ? 'AEGIS DOWN · CHEST CORE ×2.25'
      : 'AEGIS SHIELDS · BREAK W/ LANCE OR IBIS';
  }
  if (id === 'warden') return 'OPTIC ×1.75 · PRIME → LANCE SHATTER';
  const aura = entity?.aura || entity?.elite;
  if (aura === 'cryo') return 'CRYO CHAMP · HIT SOLAR OR ARC';
  if (aura === 'solar') return 'SOLAR CHAMP · HIT CRYO OR VOID';
  if (aura === 'void') return 'VOID CHAMP · HIT SOLAR OR ARC';
  if (id === 'goliath') return 'HEAVY MORTAR · CORE INTERRUPT / BARRELS';
  return 'OPTIC CRIT · CORE BREAK +1 DASH';
}

const BARREL_SPEC = Object.freeze({
  id: 'barrel',
  title: 'VOLATILE PLASMA BARREL',
  kind: 'HAZARD · BREACH TARGET',
  stats: 'Blast Radius 10 m · Chain-Detonates Nearby Barrels',
  note: 'Unstable fuel cell dropped alongside Raider pods; remotely detonable via Visor Breach.',
  reward: {},
});

const PATROL_SPEC = Object.freeze({
  id: 'patrol',
  title: 'SENTINEL RECON PATROL',
  kind: 'HOSTILE · AERIAL DRONE',
  stats: 'Searchlight Uplink 3.5 s · Optic Core ×2.25 · High-Value Salvage',
  note: 'Autonomous aerial recon unit sweeping Serath’s outer basins; Optic Reboot blinds its searchlight for 8 s.',
  reward: {},
});

export class VisorScanner {
  constructor({ codex = null, pack = null, onComplete = null, onFull = null, onTick = null, onTag = null } = {}) {
    this.codex = codex;
    this.pack = pack;
    this.onComplete = onComplete;
    this.onFull = onFull;
    this.onTick = onTick;
    this.onTag = onTag;
    this.target = null; // { id, spec, dist, scanned, progress, worldPos, entity, isHostile, tactical, tagged, hp, maxHp }
    this.taggedTargets = new Map(); // entity -> { id, spec, ttl }
    this._scanId = null;
    this._tagEntity = null;
    this._tagHold = 0;
    this._progress = 0;
    this._tickAcc = 0;
    this._localScanned = new Set();
    this._v = new THREE.Vector3();
  }

  isTagged(entity) {
    if (!entity || entity.dead) return false;
    const rec = this.taggedTargets.get(entity);
    return Boolean(rec && rec.ttl > 0);
  }

  getTaggedEntities() {
    const out = [];
    for (const [entity, rec] of this.taggedTargets.entries()) {
      if (!entity || entity.dead || rec.ttl <= 0) {
        this.taggedTargets.delete(entity);
        continue;
      }
      out.push(entity);
    }
    return out;
  }

  tagEntity(entity, { id = null, spec = null } = {}) {
    if (!entity || entity.dead) return false;
    const existing = this.taggedTargets.get(entity);
    const fresh = !existing || existing.ttl <= 0;
    const next = { id: id || existing?.id || null, spec: spec || existing?.spec || null, ttl: TAG_TTL };
    this.taggedTargets.set(entity, next);
    if (this.target && this.target.entity === entity) this.target.tagged = true;
    if (fresh) this.onTag?.({ entity, id: next.id, spec: next.spec, ttl: TAG_TTL });
    return fresh;
  }

  tagCurrent() {
    if (!this.target?.isHostile || !this.target.entity || this.target.entity.dead) return false;
    return this.tagEntity(this.target.entity, { id: this.target.id, spec: this.target.spec });
  }

  hasScanned(id) {
    return Boolean(this.codex?.scannedBio ? this.codex.scannedBio.has(id) : this._localScanned.has(id));
  }

  get count() {
    return this.codex?.scannedBio ? this.codex.scannedBio.size : this._localScanned.size;
  }

  _pickCandidate(origin, dir, { fauna, leviathan, wardens, biomes, encounters, wonders, patrols }) {
    let best = null;
    let bestScore = Infinity;

    const test = (id, pos, maxDist, minDot = 0.94, entity = null) => {
      if (!pos || !BIO_SPECIES[id]) return;
      this._v.subVectors(pos, origin);
      const dist = this._v.length();
      if (dist < 1.5 || dist > maxDist * (this.skillRangeMul || 1)) return;
      const dot = this._v.dot(dir) / dist;
      if (dot < minDot) return;
      const scanned = this.hasScanned(id);
      const score = (1 - dot) * 1200 + dist * 0.25 + (scanned ? 12 : 0);
      if (score < bestScore) {
        bestScore = score;
        const isHostile = HOSTILE_IDS.has(id);
        best = {
          id,
          spec: BIO_SPECIES[id],
          dist,
          scanned,
          worldPos: pos.clone(),
          entity,
          isHostile,
          tactical: tacticalSummary(id, entity),
          tagged: isHostile ? this.isTagged(entity) : false,
          hp: isHostile && Number.isFinite(entity?.hp) ? Math.max(0, Math.ceil(entity.hp)) : null,
          maxHp: isHostile && Number.isFinite(entity?.maxHp) ? Math.ceil(entity.maxHp) : null,
        };
      }
    };

    if (fauna?.herd?.members) {
      for (const m of fauna.herd.members) test('strider', m.pos, 110, 0.93, m);
    }
    if (fauna?.flock?.members) {
      for (const f of fauna.flock.members) test('skyray', f.pos, 130, 0.93, f);
    }
    if (fauna?.warren?.members) {
      for (const g of fauna.warren.members) test('glimmer', g.pos, 45, 0.94, g);
    }
    if (leviathan?.near && leviathan.pos) {
      test('leviathan', leviathan.pos, 260, 0.88, leviathan);
    }
    if (wardens?.members) {
      for (const w of wardens.members) {
        if (!w.dead) test(w.boss ? 'overlord' : 'warden', w.pos, 85, 0.94, w);
      }
    }
    if (encounters?.foes) {
      for (const f of encounters.foes) {
        const living = f.alive !== undefined ? Boolean(f.alive) : !f.dead;
        if (living) test(f.kind || f.type, f.pos, 90, 0.93, f);
      }
    }
    if (encounters?.barrels) {
      for (const b of encounters.barrels) {
        if (!b?.active || !b.pos) continue;
        this._v.subVectors(b.pos, origin);
        const dist = this._v.length();
        if (dist < 1.5 || dist > 75 * (this.skillRangeMul || 1)) continue;
        const dot = this._v.dot(dir) / dist;
        if (dot < 0.95) continue;
        const score = (1 - dot) * 1200 + dist * 0.25 + 18;
        if (score < bestScore) {
          bestScore = score;
          best = {
            id: 'barrel',
            spec: BARREL_SPEC,
            dist,
            scanned: true,
            worldPos: b.pos.clone(),
            entity: b,
            isHostile: false,
            isBarrel: true,
            tactical: 'BREACH TO DETONATE · 10m BLAST',
            tagged: false,
            hp: null,
            maxHp: null,
          };
        }
      }
    }
    if (patrols?.drones) {
      for (const d of patrols.drones) {
        if (!d?.alive || !d.pos) continue;
        this._v.subVectors(d.pos, origin);
        const dist = this._v.length();
        if (dist < 1.5 || dist > 125 * (this.skillRangeMul || 1)) continue;
        const dot = this._v.dot(dir) / dist;
        if (dot < 0.93) continue;
        const score = (1 - dot) * 1200 + dist * 0.25 + 10;
        if (score < bestScore) {
          bestScore = score;
          best = {
            id: 'patrol',
            spec: PATROL_SPEC,
            dist,
            scanned: true,
            worldPos: d.pos.clone(),
            entity: d,
            isHostile: true,
            isPatrol: true,
            tactical: d.state === 'blinded'
              ? 'OPTIC BLINDED · SHOOT CORE FOR SALVAGE'
              : 'OPTIC REBOOT BLINDS 8s · CORE CRIT ×2.25',
            tagged: this.isTagged(d),
            hp: Math.max(0, Math.ceil(d.hp)),
            maxHp: Math.ceil(d.maxHp),
          };
        }
      }
    }
    if (wonders?.monolithPos) test('monolith', wonders.monolithPos, 95, 0.91, wonders);
    if (wonders?.observatoryPos) test('observatory', wonders.observatoryPos, 95, 0.91, wonders);
    if (biomes?.scanTargets) {
      for (const t of biomes.scanTargets) test(t.id, t.pos, t.range || 95, 0.91, t);
    }
    return best;
  }

  _tickTags(dt) {
    if (!this.taggedTargets.size) return;
    for (const [entity, rec] of this.taggedTargets.entries()) {
      if (!entity || entity.dead) {
        this.taggedTargets.delete(entity);
        continue;
      }
      if (dt > 0) rec.ttl -= dt;
      if (rec.ttl <= 0) this.taggedTargets.delete(entity);
    }
  }

  update(dt, { active = false, origin = null, dir = null, fauna = null, leviathan = null, wardens = null, biomes = null, encounters = null, wonders = null, patrols = null } = {}) {
    this._tickTags(dt);
    if (!active || !origin || !dir) {
      this.target = null;
      this._scanId = null;
      this._tagEntity = null;
      this._tagHold = 0;
      this._progress = 0;
      return null;
    }

    const found = this._pickCandidate(origin, dir, { fauna, leviathan, wardens, biomes, encounters, wonders, patrols });
    if (!found) {
      this.target = null;
      this._scanId = null;
      this._tagEntity = null;
      this._tagHold = 0;
      this._progress = 0;
      return null;
    }

    if (found.scanned) {
      this._scanId = found.id;
      this._progress = 1;
      if (found.isHostile && found.entity && !found.tagged) {
        if (this._tagEntity !== found.entity) {
          this._tagEntity = found.entity;
          this._tagHold = 0;
        }
        this._tagHold += dt;
        if (this._tagHold >= AUTO_TAG_HOLD) {
          this.tagEntity(found.entity, { id: found.id, spec: found.spec });
          found.tagged = true;
        }
      } else {
        this._tagEntity = found.entity;
        this._tagHold = 0;
      }
      this.target = { ...found, progress: 1 };
      return this.target;
    }

    if (this._scanId !== found.id) {
      this._scanId = found.id;
      this._progress = 0;
      this._tickAcc = 0;
    }
    const wasComplete = this._progress === 1;
    this._progress = Math.min(1, this._progress + (dt * (this.skillSpeedMul || 1)) / SCAN_SECONDS);
    this._tickAcc += dt;
    if (this._tickAcc >= 0.22 && this._progress < 1) {
      this._tickAcc = 0;
      this.onTick?.(this._progress, found.spec);
    }

    // A full pack ends this attempt until the player releases the visor
    // or aims at another target.
    if (!wasComplete && this._progress === 1) {
      const deposited = Object.fromEntries(Object.entries(found.spec.reward).map(([item, qty]) => [
        item, Math.max(1, Math.round(qty * (this.skillYieldMul || 1))),
      ]));
      const { id } = found;
      let result;
      if (this.pack) {
        const scanned = this.codex?.scannedBio ?? this._localScanned;
        result = this.pack.payOnce(
          () => this.hasScanned(id),
          deposited,
          () => scanned.add(id),
        );
        if (result === 'paid') this.codex?.onChange?.();
      } else if (this.codex) {
        result = this.codex.recordBioScan(id) ? 'paid' : 'known';
      } else {
        this._localScanned.add(id);
        result = 'paid';
      }
      found.scanned = result !== 'full';
      if (found.isHostile && found.entity) {
        this.tagEntity(found.entity, { id: found.id, spec: found.spec });
        found.tagged = true;
      }
      if (result === 'full') this.onFull?.();
      if (result === 'paid') this.onComplete?.({ id, spec: found.spec, deposited, count: this.count, total: BIO_TOTAL });
    }

    this.target = { ...found, progress: this._progress };
    return this.target;
  }

  reset() {
    this.target = null;
    this._scanId = null;
    this._tagEntity = null;
    this._tagHold = 0;
    this._progress = 0;
    this._localScanned.clear();
    this.taggedTargets.clear();
  }
}
