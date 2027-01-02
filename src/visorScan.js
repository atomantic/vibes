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

export class VisorScanner {
  constructor({ codex = null, pack = null, onComplete = null, onFull = null, onTick = null } = {}) {
    this.codex = codex;
    this.pack = pack;
    this.onComplete = onComplete;
    this.onFull = onFull;
    this.onTick = onTick;
    this.target = null; // { id, spec, dist, scanned, progress }
    this._scanId = null;
    this._progress = 0;
    this._tickAcc = 0;
    this._localScanned = new Set();
    this._v = new THREE.Vector3();
  }

  hasScanned(id) {
    return Boolean(this.codex?.scannedBio ? this.codex.scannedBio.has(id) : this._localScanned.has(id));
  }

  get count() {
    return this.codex?.scannedBio ? this.codex.scannedBio.size : this._localScanned.size;
  }

  _pickCandidate(origin, dir, { fauna, leviathan, wardens, biomes, encounters, wonders }) {
    let best = null;
    let bestScore = Infinity;

    const test = (id, pos, maxDist, minDot = 0.94) => {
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
        best = { id, spec: BIO_SPECIES[id], dist, scanned };
      }
    };

    if (fauna?.herd?.members) {
      for (const m of fauna.herd.members) test('strider', m.pos, 110, 0.93);
    }
    if (fauna?.flock?.members) {
      for (const f of fauna.flock.members) test('skyray', f.pos, 130, 0.93);
    }
    if (fauna?.warren?.members) {
      for (const g of fauna.warren.members) test('glimmer', g.pos, 45, 0.94);
    }
    if (leviathan?.near && leviathan.pos) {
      test('leviathan', leviathan.pos, 260, 0.88);
    }
    if (wardens?.members) {
      for (const w of wardens.members) {
        if (!w.dead) test(w.boss ? 'overlord' : 'warden', w.pos, 85, 0.94);
      }
    }
    if (encounters?.foes) {
      for (const f of encounters.foes) {
        if (f.alive) test(f.kind, f.pos, 90, 0.93);
      }
    }
    if (wonders?.monolithPos) test('monolith', wonders.monolithPos, 95, 0.91);
    if (wonders?.observatoryPos) test('observatory', wonders.observatoryPos, 95, 0.91);
    if (biomes?.scanTargets) {
      for (const t of biomes.scanTargets) test(t.id, t.pos, t.range || 95, 0.91);
    }
    return best;
  }

  update(dt, { active = false, origin = null, dir = null, fauna = null, leviathan = null, wardens = null, biomes = null, encounters = null, wonders = null } = {}) {
    if (!active || !origin || !dir) {
      this.target = null;
      this._scanId = null;
      this._progress = 0;
      return null;
    }

    const found = this._pickCandidate(origin, dir, { fauna, leviathan, wardens, biomes, encounters, wonders });
    if (!found) {
      this.target = null;
      this._scanId = null;
      this._progress = 0;
      return null;
    }

    if (found.scanned) {
      this._scanId = found.id;
      this._progress = 1;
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
      if (result === 'full') this.onFull?.();
      if (result === 'paid') this.onComplete?.({ id, spec: found.spec, deposited, count: this.count, total: BIO_TOTAL });
    }

    this.target = { ...found, progress: this._progress };
    return this.target;
  }

  reset() {
    this.target = null;
    this._scanId = null;
    this._progress = 0;
    this._localScanned.clear();
  }
}
