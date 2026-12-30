// No Man's Sky style Deployable Frontier Base Tech & Modular Architecture:
//   Tech: beacon, pylon, miner, jumppad, reactor, pad
//   Structures: foundation, wall, ramp, roof, hab
//   Defense: turret (autonomous tracking pulse cannon)
// Pure Three.js + optional localStorage persistence with zero runtime deps.
import * as THREE from 'three';
import { storage } from './storage.js';
import { TECH_RECIPES } from './worldData.js';

export { TECH_RECIPES };

const STORAGE_KEY = 'solistation-base-v1';
const MAX_ITEMS = 48;
const POWER_RANGE = 28;
const TURRET_RANGE = 40;
const POWERED_KINDS = new Set(['turret', 'miner', 'pylon', 'hab']);

export function buildTechMesh(kind, mats) {
  const g = new THREE.Group();
  const dark = mats?.hullDark || new THREE.MeshBasicMaterial({ color: 0x262038 });
  const hull = mats?.hull || new THREE.MeshBasicMaterial({ color: 0xded6ec });
  const rust = mats?.rust || new THREE.MeshBasicMaterial({ color: 0xc25d52 });
  const canopy = mats?.canopy || new THREE.MeshBasicMaterial({ color: 0x56c8dc, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide });
  const col = TECH_RECIPES[kind]?.color || 0x8ef4ff;
  const glowMat = new THREE.MeshBasicMaterial({ color: col, fog: false });
  const auraMat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide });

  if (kind === 'beacon') {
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
  } else if (kind === 'foundation') {
    const deck = new THREE.Mesh(new THREE.BoxGeometry(4.0, 0.36, 4.0), hull);
    deck.position.y = 1.42;
    const trim = new THREE.Mesh(new THREE.BoxGeometry(4.08, 0.08, 4.08), glowMat);
    trim.position.y = 1.56;
    trim.layers.set(1);
    const legGeo = new THREE.BoxGeometry(0.36, 2.8, 0.36);
    for (const sx of [-1.7, 1.7]) for (const sz of [-1.7, 1.7]) {
      const leg = new THREE.Mesh(legGeo, dark);
      leg.position.set(sx, 0.0, sz);
      g.add(leg);
    }
    g.add(deck, trim);
  } else if (kind === 'wall') {
    const frame = new THREE.Mesh(new THREE.BoxGeometry(4.0, 3.2, 0.32), dark);
    frame.position.y = 1.6;
    const lower = new THREE.Mesh(new THREE.BoxGeometry(3.84, 1.05, 0.38), hull);
    lower.position.y = 0.56;
    const cap = new THREE.Mesh(new THREE.BoxGeometry(4.08, 0.28, 0.42), rust);
    cap.position.y = 3.12;
    const pane = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.45, 0.08), canopy);
    pane.position.y = 1.92;
    pane.layers.set(1);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.07, 0.4), glowMat);
    strip.position.y = 1.12;
    strip.layers.set(1);
    g.add(frame, lower, cap, pane, strip);
  } else if (kind === 'ramp') {
    const shape = new THREE.Shape();
    shape.moveTo(-2, 0);
    shape.lineTo(2, 0);
    shape.lineTo(2, 1.6);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 4.0, bevelEnabled: false });
    geo.rotateY(Math.PI / 2);
    geo.translate(-2.0, 0, 2.0);
    const wedge = new THREE.Mesh(geo, hull);
    g.add(wedge);
    for (let i = 0; i < 4; i++) {
      const u = (i + 0.5) / 4;
      const tread = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.06, 0.14), glowMat);
      tread.position.set(0, u * 1.6 + 0.04, 2.0 - u * 4.0);
      tread.layers.set(1);
      g.add(tread);
    }
  } else if (kind === 'roof') {
    const slab = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.24, 4.2), dark);
    slab.position.y = 3.12;
    const louverGeo = new THREE.BoxGeometry(3.6, 0.08, 0.42);
    for (const z of [-1.2, -0.4, 0.4, 1.2]) {
      const lv = new THREE.Mesh(louverGeo, hull);
      lv.position.set(0, 3.28, z);
      lv.rotation.x = 0.22;
      g.add(lv);
    }
    const glass = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.06, 3.4), glowMat);
    glass.position.y = 3.02;
    glass.layers.set(1);
    g.add(slab, glass);
  } else if (kind === 'hab') {
    const floor = new THREE.Mesh(new THREE.CylinderGeometry(4.8, 5.2, 0.34, 12), dark);
    floor.position.y = 0.17;
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(4.7, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.52),
      new THREE.MeshBasicMaterial({ color: 0xe6e0f5, transparent: true, opacity: 0.26, depthWrite: false, side: THREE.DoubleSide }),
    );
    dome.position.y = 0.25;
    dome.layers.set(1);
    const wire = new THREE.Mesh(
      new THREE.SphereGeometry(4.75, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.52),
      new THREE.MeshBasicMaterial({ color: col, wireframe: true, transparent: true, opacity: 0.35, depthWrite: false }),
    );
    wire.position.y = 0.25;
    wire.layers.set(1);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(4.5, 0.08, 6, 28), glowMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.36;
    ring.layers.set(1);
    const lantern = new THREE.Mesh(new THREE.OctahedronGeometry(0.45, 0), new THREE.MeshBasicMaterial({ color: 0xffd28a, fog: false }));
    lantern.position.y = 3.85;
    lantern.layers.set(1);
    g.add(floor, dome, wire, ring, lantern);
    g.userData.spin = lantern;
  } else if (kind === 'turret') {
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.35, 0.22), dark);
      leg.position.set(Math.cos(a) * 0.58, 0.58, Math.sin(a) * 0.58);
      leg.rotation.set(Math.sin(a) * 0.34, -a, -Math.cos(a) * 0.34);
      g.add(leg);
    }
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.56, 0.34, 8), hull);
    base.position.y = 1.24;
    const yawHead = new THREE.Group();
    yawHead.position.y = 1.56;
    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.42, 0.88), rust);
    const optic = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), glowMat);
    optic.position.set(0, 0.12, 0.46);
    optic.layers.set(1);
    const pitchGun = new THREE.Group();
    const brlGeo = new THREE.CylinderGeometry(0.06, 0.08, 1.05, 8);
    brlGeo.rotateX(Math.PI / 2);
    for (const sx of [-0.22, 0.22]) {
      const brl = new THREE.Mesh(brlGeo, dark);
      brl.position.set(sx, 0, 0.65);
      pitchGun.add(brl);
    }
    yawHead.add(housing, optic, pitchGun);
    g.add(base, yawHead);
    g.userData.turretYaw = yawHead;
    g.userData.turretPitch = pitchGun;
  } else if (kind === 'reactor') {
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 1.15, 0.48, 6), dark);
    plinth.position.y = 0.24;
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.22, 3.6, 0.65), hull);
      fin.position.set(Math.cos(a) * 0.72, 2.0, Math.sin(a) * 0.72);
      fin.rotation.set(0, -a + Math.PI / 2, 0.14);
      g.add(fin);
    }
    const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.72, 0), glowMat);
    crystal.position.y = 2.65;
    crystal.scale.set(0.85, 1.45, 0.85);
    crystal.layers.set(1);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.15, 0.06, 6, 24), glowMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 2.65;
    ring.layers.set(1);
    g.add(plinth, crystal, ring);
    g.userData.spin = crystal;
  } else if (kind === 'pad') {
    const deck = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.9, 0.34, 8), dark);
    deck.position.y = 0.17;
    const inner = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.2, 0.08, 8), hull);
    inner.position.y = 0.36;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(2.35, 0.085, 6, 24), glowMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.44;
    ring.layers.set(1);
    g.add(deck, inner, ring);
    g.userData.spin = ring;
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

function makeObstacleFor(kind, mesh) {
  if (kind === 'foundation') {
    return { x0: -2, x1: 2, z0: -2, z1: 2, y0: -2, y1: 1.6, zone: 'outdoors', surface: 'deck', frame: mesh };
  }
  if (kind === 'wall') {
    return { x0: -2, x1: 2, z0: -0.22, z1: 0.22, y0: 0, y1: 3.25, zone: 'outdoors', surface: 'hull', frame: mesh };
  }
  if (kind === 'ramp') {
    return {
      x0: -2, x1: 2, z0: -2, z1: 2, y0: -1, y1: 1.65,
      zone: 'outdoors', surface: 'deck', frame: mesh,
      span(_lx, lz) {
        const u = Math.max(0, Math.min(1, (2 - lz) / 4));
        return { y0: -1, y1: 0.05 + u * 1.55 };
      },
    };
  }
  if (kind === 'roof') {
    return { x0: -2.1, x1: 2.1, z0: -2.1, z1: 2.1, y0: 2.95, y1: 3.3, zone: 'outdoors', surface: 'deck', frame: mesh };
  }
  if (kind === 'hab') {
    return { x: 0, z: 0, r: 4.8, y0: -1, y1: 0.35, zone: 'outdoors', surface: 'deck', frame: mesh };
  }
  return null;
}

function storedTech({ kind, pos, yaw = 0 }) {
  const out = { kind, x: +pos.x.toFixed(2), z: +pos.z.toFixed(2) };
  if (Number.isFinite(yaw) && Math.abs(yaw) > 0.001) out.yaw = +yaw.toFixed(3);
  if (Number.isFinite(pos.y)) out.y = +pos.y.toFixed(2);
  return out;
}

export class BaseBuilder {
  constructor(scene, { mats = null, ground = () => 0, persist = true, obstacles = null, onObstaclesChange = null, onEvent = null } = {}) {
    this.mats = mats;
    this.ground = ground;
    this.persist = persist;
    this.obstacles = obstacles;
    this.onObstaclesChange = onObstaclesChange;
    this.onEvent = onEvent;
    this.group = new THREE.Group();
    scene?.add(this.group);

    // Single pooled LineSegments for Crystal Power Conduit links (layer 1, un-inked)
    const maxLinks = MAX_ITEMS * 2;
    const linkGeo = new THREE.BufferGeometry();
    linkGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(maxLinks * 6), 3));
    linkGeo.setDrawRange(0, 0);
    this.powerLines = new THREE.LineSegments(
      linkGeo,
      new THREE.LineBasicMaterial({ color: 0x7ef6ff, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    this.powerLines.layers.set(1);
    this.powerLines.frustumCulled = false;
    this.group.add(this.powerLines);

    this.items = []; // { id, kind, pos, yaw, mesh, obstacle, powered, timer, fireCool, fullCool }
    this._padCool = 0;
    this._nextId = 0;
    this._powerDirty = true;
    this._muzzle = new THREE.Vector3();
    this._target = new THREE.Vector3();
    this.syncFromStorage();
    if (this.persist && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('storage', (event) => {
        if (event.key === STORAGE_KEY || event.key === null) this.syncFromStorage();
      });
    }
  }

  get maxItems() { return MAX_ITEMS; }

  setObstacles(obstacles, onObstaclesChange = null) {
    if (this.obstacles === obstacles) return;
    this.obstacles = obstacles;
    if (onObstaclesChange) this.onObstaclesChange = onObstaclesChange;
    if (this.obstacles) {
      for (const item of this.items) {
        if (item.obstacle && !this.obstacles.includes(item.obstacle)) {
          this.obstacles.push(item.obstacle);
        }
      }
      this.onObstaclesChange?.();
    }
  }

  _attachObstacle(item) {
    if (!item.obstacle || !this.obstacles) return;
    if (!this.obstacles.includes(item.obstacle)) {
      this.obstacles.push(item.obstacle);
      this.onObstaclesChange?.();
    }
  }

  _detachObstacle(item) {
    if (!item.obstacle || !this.obstacles) return;
    const idx = this.obstacles.indexOf(item.obstacle);
    if (idx !== -1) {
      this.obstacles.splice(idx, 1);
      this.onObstaclesChange?.();
    }
  }

  canAfford(kind, pack) {
    const r = TECH_RECIPES[kind];
    if (!r || !pack) return false;
    return Object.entries(r.cost).every(([it, qty]) => (pack.count?.(it) ?? 0) >= qty);
  }

  deploy(kind, pos, pack = null, { replaceOldest = false, expectedOldestId = null, yaw = 0, y = null } = {}) {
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
      this._detachObstacle(old);
      this.group.remove(old.mesh);
    }
    const rec = this._buildItem(kind, pos.x, pos.z, y, yaw);
    this.group.add(rec.mesh);
    this._attachObstacle(rec);
    this.items.push(rec);
    this._powerDirty = true;
    this._save();
    this.onEvent?.('deploy', rec);
    return rec;
  }

  remove(id) {
    this.syncFromStorage();
    const idx = this.items.findIndex((item) => item.id === id);
    if (idx === -1) return null;
    const [removed] = this.items.splice(idx, 1);
    this._detachObstacle(removed);
    this.group.remove(removed.mesh);
    this._powerDirty = true;
    this._save();
    this.onEvent?.('remove', removed);
    return removed;
  }

  dismantle(id, pack = null) {
    const removed = this.remove(id);
    if (!removed) return null;
    const refunded = {};
    const cost = TECH_RECIPES[removed.kind]?.cost || {};
    if (pack) {
      for (const [it, qty] of Object.entries(cost)) {
        const back = Math.max(1, Math.floor(qty * 0.75));
        const took = typeof pack.add === 'function' ? pack.add(it, back) : 0;
        if (took > 0) refunded[it] = took;
      }
    }
    return { removed, refunded };
  }

  _buildItem(kind, x, z, y = null, yaw = 0) {
    const explicitY = Number.isFinite(y);
    const groundY = explicitY ? y : this.ground(x, z);
    const pos = new THREE.Vector3(x, groundY, z);
    const mesh = buildTechMesh(kind, this.mats);
    mesh.position.copy(pos);
    mesh.rotation.y = yaw || 0;
    mesh.updateMatrixWorld(true);
    const obstacle = makeObstacleFor(kind, mesh);
    return {
      id: `${kind}-${this._nextId++}`,
      kind,
      pos,
      yaw: yaw || 0,
      explicitY,
      mesh,
      obstacle,
      powered: false,
      timer: 0,
      fireCool: 0,
      fullCool: 0,
    };
  }

  rebaseGround() {
    let changed = false;
    for (const item of this.items) {
      if (item.explicitY) continue;
      const nextY = this.ground(item.pos.x, item.pos.z);
      if (!Number.isFinite(nextY) || item.pos.y === nextY) continue;
      item.pos.y = nextY;
      item.mesh.position.y = nextY;
      item.mesh.updateMatrixWorld(true);
      changed = true;
    }
    if (changed) {
      this._powerDirty = true;
      if (this.obstacles) this.onObstaclesChange?.();
    }
    return changed;
  }

  _rebuildPowerGrid() {
    this._powerDirty = false;
    const reactors = this.items.filter((i) => i.kind === 'reactor');
    for (const i of this.items) i.powered = false;
    const attr = this.powerLines.geometry.attributes.position;
    let segs = 0;
    const maxSegs = Math.floor(attr.count / 2);
    for (const r of reactors) {
      for (const node of this.items) {
        if (!POWERED_KINDS.has(node.kind)) continue;
        const d = r.pos.distanceTo(node.pos);
        if (d > POWER_RANGE) continue;
        node.powered = true;
        if (segs < maxSegs) {
          const o = segs * 2;
          attr.setXYZ(o, r.pos.x, r.pos.y + 2.65, r.pos.z);
          attr.setXYZ(o + 1, node.pos.x, node.pos.y + 1.6, node.pos.z);
          segs++;
        }
      }
    }
    this.powerLines.geometry.setDrawRange(0, segs * 2);
    attr.needsUpdate = true;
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

    const remaining = this.items.map((item) => ({ item, ...storedTech(item) }));
    const next = [];
    for (const data of saved.slice(0, MAX_ITEMS)) {
      if (!TECH_RECIPES[data?.kind] || !Number.isFinite(data.x) || !Number.isFinite(data.z)) continue;
      const yaw = Number.isFinite(data.yaw) ? data.yaw : 0;
      const y = Number.isFinite(data.y) ? data.y : null;
      const match = remaining.findIndex(({ kind, x, z }) => kind === data.kind && x === data.x && z === data.z);
      if (match !== -1) {
        next.push(remaining.splice(match, 1)[0].item);
        continue;
      }
      next.push(this._buildItem(data.kind, data.x, data.z, y, yaw));
    }
    for (const { item } of remaining) {
      this._detachObstacle(item);
      this.group.remove(item.mesh);
    }
    for (const item of next) {
      if (item.mesh.parent !== this.group) this.group.add(item.mesh);
      this._attachObstacle(item);
    }
    this.items.splice(0, this.items.length, ...next);
    this._powerDirty = true;
    this._stored = raw;
  }

  clearAll() {
    for (const o of this.items) {
      this._detachObstacle(o);
      this.group.remove(o.mesh);
    }
    this.items.length = 0;
    this._powerDirty = true;
    this.powerLines.geometry.setDrawRange(0, 0);
    if (this.persist) {
      const res = storage.removeItem(STORAGE_KEY);
      if (res.ok) this._stored = null;
    }
  }

  update(dt, t, { visible = true, controls = null, gear = null, rover = null, speeder = null, pack = null, wardens = null, encounters = null, onLaunch = null, onHarvest = null, onPackFull = null, onTurretFire = null } = {}) {
    this.group.visible = visible;
    if (!visible || dt <= 0) return;
    if (this._powerDirty) this._rebuildPowerGrid();
    if (this._padCool > 0) this._padCool = Math.max(0, this._padCool - dt);

    const activeVeh = controls?.mode === 'drive' ? (speeder && controls.vehicle === speeder ? speeder : rover) : null;
    const refPos = activeVeh ? activeVeh.group.position : controls?.pos;

    for (const o of this.items) {
      const pMul = o.powered ? 1.5 : 1;
      const spin = o.mesh.userData.spin;
      if (spin) {
        if (o.kind === 'jumppad') spin.position.y = 0.55 + ((t * 1.1) % 1) * 1.3;
        else if (o.kind === 'reactor') spin.rotation.y = t * 1.8;
        else if (o.kind === 'pad') spin.scale.setScalar(0.95 + Math.sin(t * 2.5) * 0.05);
        else spin.rotation.y = t * (o.kind === 'miner' ? 4.5 * pMul : 1.4);
      }

      if (o.kind === 'turret') {
        if (o.fireCool > 0) o.fireCool = Math.max(0, o.fireCool - dt);
        let best = null, bestD = TURRET_RANGE, isWarden = false;
        if (wardens?.members) {
          for (const w of wardens.members) {
            if (w.dead || (!w.site?.hostile && !w.site?.warned)) continue;
            const d = o.pos.distanceTo(w.pos);
            if (d < bestD) { bestD = d; best = w; isWarden = true; }
          }
        }
        const extra = encounters?.getTargets?.();
        if (extra) {
          for (const foe of extra) {
            if (foe.dead) continue;
            const d = o.pos.distanceTo(foe.pos);
            if (d < bestD) { bestD = d; best = foe; isWarden = false; }
          }
        }
        if (best) {
          const yawHead = o.mesh.userData.turretYaw;
          if (yawHead) {
            const worldYaw = Math.atan2(best.pos.x - o.pos.x, best.pos.z - o.pos.z);
            yawHead.rotation.y = worldYaw - (o.yaw || 0);
          }
          if (o.fireCool <= 0) {
            o.fireCool = o.powered ? 0.36 : 0.55;
            if (isWarden) wardens.damage(best, 18);
            else best.damage?.(18);
            this._muzzle.set(o.pos.x, o.pos.y + 1.65, o.pos.z);
            this._target.copy(best.pos);
            onTurretFire?.(this._muzzle.clone(), this._target.clone(), o);
          }
        }
        continue;
      }

      if (o.kind === 'miner' && o.fullCool > 0) o.fullCool = Math.max(0, o.fullCool - dt);
      if (!refPos) continue;
      const d = Math.hypot(refPos.x - o.pos.x, refPos.z - o.pos.z);
      const pylonR = 16 * (gear?.skillMods?.pylonRangeMul || 1);
      if (o.kind === 'pylon' && d < pylonR) {
        if (gear) gear.shield = Math.min(gear.shieldMax, gear.shield + dt * 26 * pMul);
        if (controls) {
          controls.jetFuel = Math.min(1, (controls.jetFuel ?? 1) + dt * 0.45 * pMul);
          controls.dashCharges = Math.min(controls.dashMax ?? 2, (controls.dashCharges ?? 0) + dt * 0.7 * pMul);
        }
      } else if (o.kind === 'hab' && d < 4.5) {
        if (gear) {
          gear.shield = Math.min(gear.shieldMax, gear.shield + dt * 35 * pMul);
          gear.heat = Math.max(0, (gear.heat ?? 0) - dt * 0.9 * pMul);
        }
      } else if (o.kind === 'pad' && d < 5.0) {
        if (activeVeh) activeVeh.boostFuel = Math.min(1, (activeVeh.boostFuel ?? 1) + dt * 0.85);
        if (controls) controls.jetFuel = Math.min(1, (controls.jetFuel ?? 1) + dt * 0.65);
      } else if (o.kind === 'miner') {
        o.timer = Math.min(18, o.timer + dt * pMul);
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
        } else if (controls?.mode === 'drive' && activeVeh && d < 3.2 && activeVeh.airY <= 1.8) {
          this._padCool = 1.0;
          activeVeh.airborne = true;
          if ('jumpFlare' in activeVeh) activeVeh.jumpFlare = 0.5;
          activeVeh.vy = activeVeh.isSpeeder ? 17.5 : 14.5;
          activeVeh.airY = Math.max(activeVeh.airY, 0.35);
          activeVeh.surge?.(0.7, activeVeh.isSpeeder ? 12 : 8, 1);
          onLaunch?.(o, true);
        }
      }
    }
  }
}
