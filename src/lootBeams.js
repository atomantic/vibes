// Borderlands 4-inspired 3D Lootsplosion Pillars & Exotic Drop Collector.
// Defeated bosses, Armored Convoys, Choir Vaults, Phase Sanctuaries, Crucible
// waves, and frontier events erupt glowing rarity-coded vertical light beams
// with parabolic fountain physics, terrain bounce, spinning relic gems, and
// magnetic Exo-Suit / PIP-1 / Exocraft pickup.
// 0 dynamic lights (pure layer-1 additive/emissive pooled meshes).
import * as THREE from 'three';
import { clamp } from './util.js';

export const LOOT_RARITIES = Object.freeze({
  field: Object.freeze({
    id: 'field',
    label: 'FIELD',
    color: '#6ff0c8',
    hex: 0x6ff0c8,
    beamHeight: 6.5,
    beamRadius: 0.16,
    gemScale: 0.34,
    cue: 'lootCollect',
  }),
  rare: Object.freeze({
    id: 'rare',
    label: 'RARE',
    color: '#7ef6ff',
    hex: 0x7ef6ff,
    beamHeight: 10.5,
    beamRadius: 0.21,
    gemScale: 0.42,
    cue: 'lootCollect',
  }),
  relic: Object.freeze({
    id: 'relic',
    label: 'RELIC',
    color: '#d49bff',
    hex: 0xd49bff,
    beamHeight: 14.5,
    beamRadius: 0.26,
    gemScale: 0.5,
    cue: 'lootCollect',
  }),
  mythic: Object.freeze({
    id: 'mythic',
    label: 'MYTHIC',
    color: '#ffd452',
    hex: 0xffd452,
    beamHeight: 19.5,
    beamRadius: 0.32,
    gemScale: 0.58,
    cue: 'lootMythic',
  }),
});

export const LOOT_RARITY_IDS = Object.freeze(Object.keys(LOOT_RARITIES));

const MAX_DROPS = 24;
const GRAVITY = 22.0;
const BASE_MAGNET_RADIUS = 5.0;
const COLLECT_RADIUS = 2.25;
const DROP_LIFETIME = 90.0;

export class LootBeamSystem {
  constructor(scene, { ground = () => 0 } = {}) {
    this.scene = scene;
    this.ground = ground;
    this.group = new THREE.Group();
    this.group.frustumCulled = false;

    this._beamGeo = new THREE.CylinderGeometry(0.08, 1.0, 1.0, 8, 1, true);
    this._beamGeo.translate(0, 0.5, 0);
    this._coreGeo = new THREE.OctahedronGeometry(1.0, 0);
    this._ringGeo = new THREE.RingGeometry(0.55, 0.92, 20);
    this._ringGeo.rotateX(-Math.PI / 2);

    this._disposables = [this._beamGeo, this._coreGeo, this._ringGeo];
    this._pool = [];
    this.activeDrops = [];

    for (let i = 0; i < MAX_DROPS; i++) {
      const root = new THREE.Group();
      root.visible = false;

      const beamMat = new THREE.MeshBasicMaterial({
        color: 0x7ef6ff,
        transparent: true,
        opacity: 0.52,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        fog: false,
      });
      const gemMat = new THREE.MeshBasicMaterial({
        color: 0x7ef6ff,
        transparent: true,
        opacity: 0.95,
        fog: false,
      });
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0x7ef6ff,
        transparent: true,
        opacity: 0.68,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        fog: false,
      });

      const beam = new THREE.Mesh(this._beamGeo, beamMat);
      beam.layers.set(1);
      const gem = new THREE.Mesh(this._coreGeo, gemMat);
      gem.position.y = 0.62;
      gem.layers.set(1);
      const ring = new THREE.Mesh(this._ringGeo, ringMat);
      ring.position.y = 0.08;
      ring.layers.set(1);

      root.add(beam, gem, ring);
      this.group.add(root);
      this._disposables.push(beamMat, gemMat, ringMat);

      this._pool.push({
        slot: i,
        active: false,
        root,
        beam,
        gem,
        ring,
        beamMat,
        gemMat,
        ringMat,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        settled: false,
        bounced: false,
        age: 0,
        rarity: LOOT_RARITIES.rare,
        label: '',
        rewards: null,
        masteryXp: 0,
        anointment: false,
      });
    }

    scene?.add(this.group);
  }

  get activeCount() {
    return this.activeDrops.length;
  }

  _acquireSlot() {
    for (let i = 0; i < this._pool.length; i++) {
      if (!this._pool[i].active) return this._pool[i];
    }
    // Recycle oldest active drop if full
    const oldest = this.activeDrops.shift();
    if (oldest) {
      oldest.active = false;
      oldest.root.visible = false;
    }
    return oldest || this._pool[0];
  }

  // Erupt one or more Borderlands-style 3D Loot Pillars in a fountain arc.
  spawnBurst(origin, drops = [], { spread = 5.2, lift = 9.2 } = {}) {
    if (!origin || !Array.isArray(drops) || drops.length === 0) return [];
    const ox = origin.x || 0;
    const oz = origin.z || 0;
    const baseY = Number.isFinite(origin.y) ? origin.y : this.ground(ox, oz) + 0.8;
    const spawned = [];
    const n = drops.length;

    for (let i = 0; i < n; i++) {
      const spec = drops[i] || {};
      const rarity = LOOT_RARITIES[spec.rarity] || LOOT_RARITIES.rare;
      const entry = this._acquireSlot();
      const angle = (i / Math.max(1, n)) * Math.PI * 2 + (entry.slot * 0.67);
      const speed = spread * (0.65 + ((i * 37) % 10) * 0.055);

      entry.active = true;
      entry.settled = false;
      entry.bounced = false;
      entry.age = 0;
      entry.rarity = rarity;
      entry.label = spec.label || `${rarity.label} CACHE`;
      entry.rewards = spec.rewards ? { ...spec.rewards } : {};
      entry.masteryXp = Math.max(0, Number(spec.masteryXp) || 0);
      entry.anointment = Boolean(spec.anointment);

      entry.pos.set(ox, Math.max(baseY, this.ground(ox, oz) + 0.5), oz);
      entry.vel.set(
        Math.cos(angle) * speed,
        lift * (0.85 + (rarity.id === 'mythic' ? 0.25 : (i % 3) * 0.08)),
        Math.sin(angle) * speed,
      );

      entry.beamMat.color.setHex(rarity.hex);
      entry.gemMat.color.setHex(rarity.hex);
      entry.ringMat.color.setHex(rarity.hex);
      entry.beam.scale.set(rarity.beamRadius, rarity.beamHeight * 0.15, rarity.beamRadius);
      entry.gem.scale.set(rarity.gemScale * 0.85, rarity.gemScale * 1.4, rarity.gemScale * 0.85);
      entry.ring.scale.setScalar(0.5);
      entry.root.position.copy(entry.pos);
      entry.root.visible = true;

      this.activeDrops.push(entry);
      spawned.push(entry);
    }
    return spawned;
  }

  _release(entry) {
    entry.active = false;
    entry.root.visible = false;
    const idx = this.activeDrops.indexOf(entry);
    if (idx >= 0) this.activeDrops.splice(idx, 1);
  }

  clear() {
    for (let i = 0; i < this._pool.length; i++) {
      this._pool[i].active = false;
      this._pool[i].root.visible = false;
    }
    this.activeDrops.length = 0;
  }

  update(dt, t, {
    visible = true,
    playerPos = null,
    magnetBonus = 0,
    onCollect = null,
  } = {}) {
    this.group.visible = visible;
    if (!visible || this.activeDrops.length === 0) return;

    const step = clamp(dt || 0, 0, 0.1);
    const magnetRange = BASE_MAGNET_RADIUS + Math.max(0, Number(magnetBonus) || 0);

    for (let i = this.activeDrops.length - 1; i >= 0; i--) {
      const d = this.activeDrops[i];
      d.age += step;
      if (d.age >= DROP_LIFETIME) {
        this._release(d);
        continue;
      }

      const gy = this.ground(d.pos.x, d.pos.z);

      if (!d.settled) {
        d.vel.y -= GRAVITY * step;
        d.pos.x += d.vel.x * step;
        d.pos.y += d.vel.y * step;
        d.pos.z += d.vel.z * step;
        d.vel.x *= Math.max(0, 1 - step * 1.4);
        d.vel.z *= Math.max(0, 1 - step * 1.4);

        const nextGy = this.ground(d.pos.x, d.pos.z);
        if (d.pos.y <= nextGy + 0.08) {
          d.pos.y = nextGy + 0.08;
          if (!d.bounced && Math.abs(d.vel.y) > 4.2) {
            d.bounced = true;
            d.vel.y = Math.abs(d.vel.y) * 0.34;
            d.vel.x *= 0.45;
            d.vel.z *= 0.45;
          } else {
            d.settled = true;
            d.vel.set(0, 0, 0);
          }
        }
      } else if (playerPos && d.age >= 0.35) {
        const dx = playerPos.x - d.pos.x;
        const dy = (playerPos.y + 0.8) - d.pos.y;
        const dz = playerPos.z - d.pos.z;
        const dist = Math.hypot(dx, dy, dz);
        if (dist <= COLLECT_RADIUS) {
          const payload = {
            rarity: d.rarity,
            label: d.label,
            rewards: d.rewards,
            masteryXp: d.masteryXp,
            anointment: d.anointment,
            pos: d.pos.clone(),
          };
          this._release(d);
          onCollect?.(payload);
          continue;
        }
        if (dist <= magnetRange && dist > 0.001) {
          const pull = (18 + (1 - dist / magnetRange) * 18) * step;
          const move = Math.min(dist, pull);
          d.pos.x += (dx / dist) * move;
          d.pos.y += (dy / dist) * move;
          d.pos.z += (dz / dist) * move;
        } else {
          d.pos.y = gy + 0.08;
        }
      }

      // Animate tall vertical light pillar deployment, spinning core gem & floor pulse ring
      const deploy = d.settled ? clamp((d.age - 0.15) * 3.2, 0.25, 1.0) : 0.22;
      const pulse = 0.85 + 0.15 * Math.sin(t * 4.2 + d.slot * 1.1);
      d.beam.scale.set(
        d.rarity.beamRadius * (0.9 + 0.14 * Math.sin(t * 5.0 + d.slot)),
        d.rarity.beamHeight * deploy,
        d.rarity.beamRadius * (0.9 + 0.14 * Math.sin(t * 5.0 + d.slot)),
      );
      d.beamMat.opacity = (d.rarity.id === 'mythic' ? 0.62 : 0.46) * pulse * (d.age > DROP_LIFETIME - 6 ? (DROP_LIFETIME - d.age) / 6 : 1);
      d.gem.position.y = 0.62 + Math.sin(t * 3.6 + d.slot) * 0.14;
      d.gem.rotation.y = t * (d.rarity.id === 'mythic' ? 3.2 : 2.1) + d.slot;
      d.ring.scale.setScalar((0.75 + 0.35 * Math.sin(t * 3.2 + d.slot)) * (d.rarity.id === 'mythic' ? 1.45 : 1.0));
      d.ringMat.opacity = 0.55 * pulse;
      d.root.position.copy(d.pos);
    }
  }

  dispose() {
    this.clear();
    this.group.parent?.remove(this.group);
    for (const d of this._disposables) d?.dispose?.();
    this._disposables.length = 0;
  }
}
