// No Man's Sky style Deployable Frontier Base Tech: craft and place functional
// field tech anywhere on Serath's plains directly from the Field Pack (B):
//   - beacon:   Custom Waypoint Beacon (sky light pillar + compass blip)
//   - pylon:    Solar Shield Pylon (16m field boosting shield/jetpack/dash recharge)
//   - miner:    Auto-Harvester Extractor (passively mines Quartz & Sungold)
//   - jumppad:  Portable Thermal Jump-Pad (launches on-foot Exo-Suit or Rover!)
// Pure Three.js + optional localStorage persistence with zero runtime deps.
import * as THREE from 'three';
import { storage } from './storage.js';
import { TECH_RECIPES } from './worldData.js';

export { TECH_RECIPES };

const STORAGE_KEY = 'solistation-base-v1';
const MAX_ITEMS = 12;

function buildTechMesh(kind, mats) {
  const g = new THREE.Group();
  const dark = mats?.hullDark || new THREE.MeshBasicMaterial({ color: 0x262038 });
  const hull = mats?.hull || new THREE.MeshBasicMaterial({ color: 0xded6ec });
  const col = TECH_RECIPES[kind]?.color || 0x8ef4ff;
  const glowMat = new THREE.MeshBasicMaterial({ color: col, fog: false });
  const auraMat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide });

  if (kind === 'beacon') {
    // Folding 3-legged tripod Waypoint Beacon with rotating survey dish & glowing crystal beacon!
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.35, 0.16), dark);
      leg.position.set(Math.cos(a) * 0.42, 0.56, Math.sin(a) * 0.42);
      leg.rotation.set(Math.sin(a) * 0.34, -a, -Math.cos(a) * 0.34);
      g.add(leg);
    }
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.36, 8), hull);
    hub.position.y = 1.15;
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.14, 1.45, 8), dark);
    mast.position.y = 1.9;
    const dish = new THREE.Mesh(new THREE.ConeGeometry(0.45, 0.22, 10, 1, true), hull);
    dish.position.set(0, 2.2, 0);
    dish.rotation.z = 0.52;
    const orb = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), glowMat);
    orb.position.y = 2.75;
    orb.layers.set(1);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.55, 65, 8, 1, true), auraMat);
    beam.position.y = 33;
    beam.layers.set(1);
    g.add(hub, mast, dish, orb, beam);
    g.userData.spin = dish;
  } else if (kind === 'pylon') {
    // 3-winged Solar Shield Pylon with translucent pulsing geodesic field dome!
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.98, 0.38, 8), dark);
    base.position.y = 0.19;
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.34, 2.1, 8), hull);
    core.position.y = 1.3;
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const wing = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.45, 0.72), dark);
      wing.position.set(Math.cos(a) * 0.65, 1.35, Math.sin(a) * 0.65);
      wing.rotation.set(0, -a + Math.PI / 2, -0.32);
      const panel = new THREE.Mesh(new THREE.BoxGeometry(0.04, 1.2, 0.56), glowMat);
      panel.position.set(0.06, 0, 0);
      panel.layers.set(1);
      wing.add(panel);
      g.add(wing);
    }
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.075, 6, 20), glowMat);
    ring.position.y = 2.45;
    ring.layers.set(1);
    const dome = new THREE.Mesh(new THREE.IcosahedronGeometry(2.6, 1), new THREE.MeshBasicMaterial({
      color: col, wireframe: true, transparent: true, opacity: 0.22, depthWrite: false,
    }));
    dome.position.y = 1.25;
    dome.layers.set(1);
    g.add(base, core, ring, dome);
    g.userData.spin = ring;
  } else if (kind === 'miner') {
    // Elevated 3-legged Tripod Auto-Harvester Rig with 100% EXPOSED spinning golden plasma drill bit!
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.25, 0.22), dark);
      leg.position.set(Math.cos(a) * 0.85, 0.96, Math.sin(a) * 0.85);
      leg.rotation.set(Math.sin(a) * 0.36, -a, -Math.cos(a) * 0.36);
      g.add(leg);
    }
    const head = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.56, 0.72, 8), hull);
    head.position.y = 2.05;
    const hopper = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), glowMat);
    hopper.position.y = 2.68;
    hopper.layers.set(1);
    const drill = new THREE.Mesh(new THREE.ConeGeometry(0.36, 1.65, 6), glowMat);
    drill.rotation.x = Math.PI;
    drill.position.y = 0.92;
    drill.layers.set(1);
    const groundRing = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.07, 6, 20), glowMat);
    groundRing.rotation.x = Math.PI / 2;
    groundRing.position.y = 0.14;
    groundRing.layers.set(1);
    g.add(head, hopper, drill, groundRing);
    g.userData.spin = drill;
  } else {
    // Portable Jump-Pad
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(1.65, 1.9, 0.26, 12), dark);
    pad.position.y = 0.13;
    const inner = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.35, 0.08, 12), glowMat);
    inner.position.y = 0.28;
    inner.layers.set(1);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.45, 0.08, 6, 22), auraMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.7;
    ring.layers.set(1);
    g.add(pad, inner, ring);
    g.userData.spin = ring;
  }
  return g;
}

function storedTech({ kind, pos }) {
  return { kind, x: +pos.x.toFixed(2), z: +pos.z.toFixed(2) };
}

export class BaseBuilder {
  constructor(scene, { mats = null, ground = () => 0, persist = true, onEvent = null } = {}) {
    this.mats = mats;
    this.ground = ground;
    this.persist = persist;
    this.onEvent = onEvent;
    this.group = new THREE.Group();
    scene?.add(this.group);
    this.items = []; // { id, kind, pos, mesh, timer, cool }
    this._padCool = 0;
    this._nextId = 0;
    this.syncFromStorage();
    if (this.persist && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('storage', (event) => {
        if (event.key === STORAGE_KEY || event.key === null) this.syncFromStorage();
      });
    }
  }

  get maxItems() { return MAX_ITEMS; }

  canAfford(kind, pack) {
    const r = TECH_RECIPES[kind];
    if (!r || !pack) return false;
    return Object.entries(r.cost).every(([it, qty]) => (pack.count?.(it) ?? 0) >= qty);
  }

  deploy(kind, pos, pack = null, { replaceOldest = false, expectedOldestId = null } = {}) {
    const r = TECH_RECIPES[kind];
    if (!r) return null;
    this.syncFromStorage();
    if (this.items.length >= MAX_ITEMS) {
      if (!replaceOldest) return null;
      if (expectedOldestId != null && this.items[0]?.id !== expectedOldestId) return null;
    }
    if (pack) {
      pack.codex?.syncFromStorage?.();
      if (!this.canAfford(kind, pack)) return null;
      for (const [it, qty] of Object.entries(r.cost)) {
        if (typeof pack.drop === 'function') pack.drop(it, qty);
        else pack.take?.(it, qty);
      }
    }
    if (this.items.length >= MAX_ITEMS) {
      const old = this.items.shift();
      this.group.remove(old.mesh);
    }
    const rec = this._buildItem(kind, pos.x, pos.z);
    this.group.add(rec.mesh);
    this.items.push(rec);
    this._save();
    this.onEvent?.('deploy', rec);
    return rec;
  }

  remove(id) {
    this.syncFromStorage();
    const idx = this.items.findIndex((item) => item.id === id);
    if (idx === -1) return null;
    const [removed] = this.items.splice(idx, 1);
    this.group.remove(removed.mesh);
    this._save();
    this.onEvent?.('remove', removed);
    return removed;
  }

  _buildItem(kind, x, z) {
    const pos = new THREE.Vector3(x, this.ground(x, z), z);
    const mesh = buildTechMesh(kind, this.mats);
    mesh.position.copy(pos);
    return { id: `${kind}-${this._nextId++}`, kind, pos, mesh, timer: 0, fullCool: 0 };
  }

  _save() {
    if (!this.persist) return;
    const data = this.items.map(storedTech);
    const res = storage.setJSON(STORAGE_KEY, data);
    if (res.ok) this._stored = res.raw;
  }

  syncFromStorage() {
    if (!this.persist) return;
    const rawRes = storage.getItem(STORAGE_KEY);
    if (!rawRes.ok) return;
    const raw = rawRes.value;
    if (raw === this._stored) return;
    let saved = [];
    if (raw) {
      try {
        saved = JSON.parse(raw);
      } catch {
        return;
      }
    }
    if (!Array.isArray(saved)) return;

    // Match each saved entry once so existing rigs keep their progress, even
    // when several structures share the same kind and position.
    const remaining = this.items.map((item) => ({ item, ...storedTech(item) }));
    const next = [];
    for (const data of saved.slice(0, MAX_ITEMS)) {
      if (!TECH_RECIPES[data?.kind] || !Number.isFinite(data.x) || !Number.isFinite(data.z)) continue;
      const match = remaining.findIndex(({ kind, x, z }) => kind === data.kind && x === data.x && z === data.z);
      if (match !== -1) {
        next.push(remaining.splice(match, 1)[0].item);
        continue;
      }
      next.push(this._buildItem(data.kind, data.x, data.z));
    }
    for (const { item } of remaining) this.group.remove(item.mesh);
    for (const item of next) {
      if (item.mesh.parent !== this.group) this.group.add(item.mesh);
    }
    this.items.splice(0, this.items.length, ...next);
    this._stored = raw;
  }

  clearAll() {
    for (const o of this.items) this.group.remove(o.mesh);
    this.items.length = 0;
    if (this.persist) {
      const res = storage.removeItem(STORAGE_KEY);
      if (res.ok) this._stored = null;
    }
  }

  update(dt, t, { visible = true, controls = null, gear = null, rover = null, pack = null, onLaunch = null, onHarvest = null, onPackFull = null } = {}) {
    this.group.visible = visible;
    if (!visible || dt <= 0) return;
    if (this._padCool > 0) this._padCool = Math.max(0, this._padCool - dt);

    const refPos = controls?.mode === 'drive' && rover ? rover.group.position : controls?.pos;
    for (const o of this.items) {
      const spin = o.mesh.userData.spin;
      if (spin) {
        if (o.kind === 'jumppad') spin.position.y = 0.55 + ((t * 1.1) % 1) * 1.3;
        else spin.rotation.y = t * (o.kind === 'miner' ? 4.5 : 1.4);
      }
      if (o.kind === 'miner' && o.fullCool > 0) o.fullCool = Math.max(0, o.fullCool - dt);
      if (!refPos) continue;
      const d = Math.hypot(refPos.x - o.pos.x, refPos.z - o.pos.z);
      const pylonR = 16 * (gear?.skillMods?.pylonRangeMul || 1);
      if (o.kind === 'pylon' && d < pylonR) {
        if (gear) gear.shield = Math.min(gear.shieldMax, gear.shield + dt * 26);
        if (controls) {
          controls.jetFuel = Math.min(1, (controls.jetFuel ?? 1) + dt * 0.45);
          controls.dashCharges = Math.min(controls.dashMax ?? 2, (controls.dashCharges ?? 0) + dt * 0.7);
        }
      } else if (o.kind === 'miner') {
        o.timer = Math.min(18, o.timer + dt);
        if (o.timer >= 18 && d < 12 && pack) {
          const mult = gear?.skillMods?.yieldMul || 1;
          const want = Math.round(5 * mult);
          const qRoom = typeof pack.room === 'function' ? pack.room('quartz') : want;
          const gRoom = typeof pack.room === 'function' ? pack.room('sungold') : want;
          if (qRoom <= 0 && gRoom <= 0) {
            if ((o.fullCool || 0) <= 0) {
              o.fullCool = 12;
              onPackFull?.(o);
            }
          } else {
            const q = pack.add('quartz', want);
            const g = pack.add('sungold', want);
            if (q || g) {
              o.timer = 0;
              o.fullCool = 0;
              onHarvest?.({ quartz: q, sungold: g }, o);
            } else if ((o.fullCool || 0) <= 0) {
              o.fullCool = 12;
              onPackFull?.(o);
            }
          }
        }
      } else if (o.kind === 'jumppad' && this._padCool <= 0) {
        if (controls?.mode === 'walk' && d < 2.1 && Math.abs(refPos.y - o.pos.y) < 1.6) {
          this._padCool = 0.9;
          controls.vy = 20.5;
          controls.grounded = false;
          controls.jetFlight = true;
          controls.jetFuel = 1;
          controls.dashCharges = controls.dashMax;
          onLaunch?.(o, false);
        } else if (controls?.mode === 'drive' && rover && d < 3.0 && rover.airY <= 1.8) {
          this._padCool = 1.0;
          rover.airborne = true;
          rover.jumpFlare = 0.5;
          rover.vy = 14.5;
          rover.airY = Math.max(rover.airY, 0.35);
          rover.surge?.(0.7, 8, 1);
          onLaunch?.(o, true);
        }
      }
    }
  }
}
