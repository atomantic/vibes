// No Man's Sky-inspired Live 3D Capital Fleet Formation & Orbital Frigate
// Broadside Warp-In Support.
// Renders all 4 recruitable Shearwater Escort Frigates (KSV Meridian, Halberd,
// Solitude, Aegis) as bespoke 32–42 m 3D toon capital ships flanking Shearwater
// in Solis-IV orbit, evolving class-rank halo chevrons (C -> B -> A -> S), and
// warping straight into Solis-IV or Deep-Space battles to fire twin orbital
// railgun broadsides or project Aegis Shield Repair Auras!
// 0 dynamic lights (Builder asyncInk hulls + layer-1 emissive plumes & beams).
import * as THREE from 'three';
import { Builder } from './builder.js';
import { clamp } from './util.js';
import { FRIGATE_ROSTER, frigateClassForMissions } from './fleetCommand.js';

export const FLEET_SUPPORT_DURATION = 45;
export const FLEET_SUPPORT_COOLDOWN = 20;
const BROADSIDE_INTERVAL = 4.2;
const BROADSIDE_RANGE = 420;
const AEGIS_REPAIR_RANGE = 160;

// Orbital formation berths relative to KSO-1 Shearwater (ORBIT)
const BERTH_OFFSETS = Object.freeze({
  meridian: [-84, 32, -62],
  halberd: [86, 26, -54],
  solitude: [-76, -24, 68],
  aegis: [82, -18, 64],
});

const CLASS_HEX = Object.freeze({
  C: 0x8ea4bd,
  B: 0x7ef6ff,
  A: 0xd49bff,
  S: 0xffd452,
});

export class CapitalFleetFormation {
  constructor(scene, { anchor = null } = {}) {
    this.scene = scene;
    this.anchor = anchor ? new THREE.Vector3(anchor.x, anchor.y, anchor.z) : new THREE.Vector3(0, 3000, 0);
    this.group = new THREE.Group();
    this.supportGroup = new THREE.Group();
    this.supportGroup.visible = false;
    this._disposables = [];

    this.ships = new Map();
    this.berths = new Map();
    this.support = {
      active: false,
      shipId: null,
      timer: 0,
      cooldown: 0,
      broadsideCool: 1.6,
      beamFlash: 0,
      warpFlash: 0,
      pos: new THREE.Vector3(),
      targetPos: new THREE.Vector3(),
    };

    this._v = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 1, 0);
    this._quat = new THREE.Quaternion();

    this._buildFrigates();
    this._buildSupportFX();
    scene?.add(this.group);
    scene?.add(this.supportGroup);
  }

  _enamel(hex, fill = 0.25) {
    const m = new THREE.MeshLambertMaterial({ color: hex, emissive: hex, emissiveIntensity: fill, fog: false });
    this._disposables.push(m);
    return m;
  }

  _glow(hex, opacity = 0.92) {
    const m = new THREE.MeshBasicMaterial({
      color: hex,
      transparent: opacity < 1,
      opacity,
      depthWrite: opacity >= 1,
      fog: false,
    });
    this._disposables.push(m);
    return m;
  }

  _buildFrigateHull(spec) {
    const root = new THREE.Group();
    const hull = this._enamel(0xdcd4ea, 0.22);
    const dark = this._enamel(0x2d2742, 0.24);
    const accentHex = parseInt(spec.color.slice(1), 16);
    const accent = this._enamel(accentHex, 0.3);
    const glow = this._glow(accentHex, 0.95);

    const b = new Builder({ asyncInk: true });
    // Core armored spine (+Z forward, ~36 m long)
    b.box(5.6, 4.2, 30, hull, 0, 0, 0);
    b.box(4.2, 2.8, 34, dark, 0, -1.6, -0.5);
    b.box(3.4, 2.6, 8.5, accent, 0, 3.1, -6.5); // Bridge tower

    if (spec.id === 'meridian') {
      // Survey Frigate: wide sweeping sensor fins & twin dorsal scanner rings
      for (const s of [-1, 1]) {
        b.box(10.5, 0.85, 7.5, hull, s * 7.2, 0.4, 2.5, { rotZ: s * 0.14 });
        b.box(7.8, 0.45, 1.4, accent, s * 7.6, 0.95, 4.8);
      }
      b.cyl(1.4, 2.1, 8.5, 8, dark, 0, 0.3, 18.2, { rotX: Math.PI / 2 });
    } else if (spec.id === 'halberd') {
      // Corsair Destroyer: hammerhead prow + twin forward heavy railgun barrels
      b.box(12.8, 3.4, 6.2, dark, 0, 0.4, 15.5);
      b.box(11.6, 1.2, 4.2, accent, 0, 2.1, 15.5);
      for (const s of [-1, 1]) {
        b.cyl(0.65, 0.85, 22, 8, dark, s * 4.4, 0.6, 12.0, { rotX: Math.PI / 2 });
        b.cyl(0.45, 0.45, 1.8, 8, glow, s * 4.4, 0.6, 23.2, { rotX: Math.PI / 2, ink: false });
        b.box(5.4, 1.2, 13.5, accent, s * 5.2, -0.5, -5.0, { rotZ: s * -0.22 });
      }
    } else if (spec.id === 'solitude') {
      // Trade Clipper: twin armored catamaran cargo sponsons + golden solar sails
      for (const s of [-1, 1]) {
        b.box(4.8, 4.6, 24, dark, s * 6.8, -0.4, 1.0);
        b.box(4.2, 2.4, 18, accent, s * 6.8, 2.2, 1.0);
        b.box(0.5, 11.5, 12, hull, s * 10.2, 3.8, -3.0, { rotZ: s * -0.32 });
      }
    } else {
      // Support Carrier (Aegis): broad cathedral deck + shield emitter arcs
      b.box(14.6, 2.2, 24, hull, 0, 2.0, 2.0);
      b.box(12.2, 0.5, 20, dark, 0, 3.25, 2.0);
      for (const s of [-1, 1]) {
        b.box(2.2, 5.2, 16, accent, s * 8.2, 0.5, -1.5);
      }
    }
    const staticHull = b.finish(root);

    // Layer-1 twin thruster plumes + class rank halo ring + role rotating rig
    const plumeGeo = new THREE.ConeGeometry(1.55, 8.2, 8, 1, true);
    plumeGeo.rotateX(-Math.PI / 2);
    const plumeMat = this._glow(accentHex, 0.72);
    const rankMat = this._glow(CLASS_HEX.C, 0.85);
    const rankGeo = new THREE.TorusGeometry(9.2, 0.28, 6, 32);
    this._disposables.push(plumeGeo, rankGeo);

    for (const s of [-1, 1]) {
      const plume = new THREE.Mesh(plumeGeo, plumeMat);
      plume.position.set(s * 2.2, -0.4, -19.2);
      plume.layers.set(1);
      root.add(plume);
    }
    const rankRing = new THREE.Mesh(rankGeo, rankMat);
    rankRing.position.set(0, 0.6, 4.0);
    rankRing.layers.set(1);
    root.add(rankRing);

    return { root, staticHull, rankRing, rankMat, accentHex };
  }

  _buildFrigates() {
    const berthGeo = new THREE.TorusGeometry(11.5, 0.26, 6, 28);
    berthGeo.rotateX(Math.PI / 2);
    this._disposables.push(berthGeo);

    for (const spec of FRIGATE_ROSTER) {
      const ship = this._buildFrigateHull(spec);
      const off = BERTH_OFFSETS[spec.id] || [80, 0, 0];
      ship.berthOffset = new THREE.Vector3(off[0], off[1], off[2]);
      ship.root.visible = false;
      this.group.add(ship.root);
      this.ships.set(spec.id, ship);

      // Dispatched holographic berth marker
      const bMat = this._glow(ship.accentHex, 0.35);
      const marker = new THREE.Mesh(berthGeo, bMat);
      marker.layers.set(1);
      marker.visible = false;
      this.group.add(marker);
      this.berths.set(spec.id, { mesh: marker, mat: bMat });
    }
  }

  _buildSupportFX() {
    // Dedicated support hull clone container + warp-in flash ring + twin railgun broadside beams + Aegis repair aura
    this._warpGeo = new THREE.RingGeometry(12, 26, 36);
    this._warpMat = new THREE.MeshBasicMaterial({
      color: 0x7ef6ff,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    this._warpRing = new THREE.Mesh(this._warpGeo, this._warpMat);
    this._warpRing.layers.set(1);
    this._warpRing.visible = false;
    this.supportGroup.add(this._warpRing);

    this._beamGeo = new THREE.CylinderGeometry(0.65, 0.95, 1.0, 8, 1, true);
    this._beamMat = new THREE.MeshBasicMaterial({
      color: 0xffd452,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    this._beamMesh = new THREE.Mesh(this._beamGeo, this._beamMat);
    this._beamMesh.layers.set(1);
    this._beamMesh.visible = false;
    this._beamMesh.frustumCulled = false;
    this.supportGroup.add(this._beamMesh);

    this._auraGeo = new THREE.TorusGeometry(28, 0.45, 6, 36);
    this._auraGeo.rotateX(Math.PI / 2);
    this._auraMat = new THREE.MeshBasicMaterial({
      color: 0x6ff0b4,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    this._auraRing = new THREE.Mesh(this._auraGeo, this._auraMat);
    this._auraRing.layers.set(1);
    this._auraRing.visible = false;
    this.supportGroup.add(this._auraRing);

    this._disposables.push(
      this._warpGeo, this._warpMat,
      this._beamGeo, this._beamMat,
      this._auraGeo, this._auraMat,
    );
  }

  availableSupportShip(fleetState, preferred = null) {
    const owned = Array.isArray(fleetState?.owned) ? fleetState.owned : [];
    const busy = new Set((fleetState?.active || []).map((a) => a.frigateId));
    const idle = owned.filter((id) => !busy.has(id));
    if (idle.length === 0) return null;
    if (preferred && idle.includes(preferred)) return preferred;
    if (idle.includes('halberd')) return 'halberd';
    if (idle.includes('aegis')) return 'aegis';
    return idle[0];
  }

  deploySupport(originPos, fleetState, { preferred = null } = {}) {
    if (this.support.active || this.support.cooldown > 0) return null;
    const shipId = this.availableSupportShip(fleetState, preferred);
    if (!shipId) return null;

    this.support.active = true;
    this.support.shipId = shipId;
    this.support.timer = FLEET_SUPPORT_DURATION;
    this.support.broadsideCool = 1.4;
    this.support.beamFlash = 0;
    this.support.warpFlash = 1.0;

    const base = originPos || this.anchor;
    this.support.pos.set(base.x + 88, base.y + 38, base.z - 92);
    this.supportGroup.visible = true;
    this._warpRing.position.copy(this.support.pos);
    this._warpRing.visible = true;
    this._warpRing.scale.setScalar(1);
    this._auraRing.visible = shipId === 'aegis';
    this._auraRing.position.copy(this.support.pos);
    return {
      shipId,
      role: shipId === 'aegis' ? 'repair' : 'broadside',
      pos: this.support.pos.clone(),
      duration: FLEET_SUPPORT_DURATION,
    };
  }

  recallSupport() {
    this.support.active = false;
    this.support.shipId = null;
    this.support.timer = 0;
    this.support.beamFlash = 0;
    this.support.warpFlash = 0;
    this.supportGroup.visible = false;
    this._beamMesh.visible = false;
    this._warpRing.visible = false;
    this._auraRing.visible = false;
  }

  update(dt, t, {
    orbitVisible = false,
    supportVisible = false,
    fleetState = null,
    shuttlePos = null,
    hostiles = null,
    onBroadside = null,
    onRepair = null,
  } = {}) {
    const step = clamp(dt || 0, 0, 0.1);
    if (this.support.cooldown > 0) {
      this.support.cooldown = Math.max(0, this.support.cooldown - step);
    }

    const owned = new Set(Array.isArray(fleetState?.owned) ? fleetState.owned : []);
    const activeSet = new Set((fleetState?.active || []).map((a) => a.frigateId));
    const missions = fleetState?.missions || {};

    // 1. Update orbital Shearwater formation
    this.group.visible = orbitVisible || (supportVisible && this.support.active);
    for (const [id, ship] of this.ships.entries()) {
      const isOwned = owned.has(id);
      const isDispatched = activeSet.has(id);
      const isSupporting = this.support.active && this.support.shipId === id && supportVisible;
      const berth = this.berths.get(id);

      const cls = frigateClassForMissions(missions[id] || 0);
      ship.rankMat.color.setHex(CLASS_HEX[cls] || CLASS_HEX.C);

      if (isSupporting) {
        ship.root.visible = true;
        ship.root.position.set(
          this.support.pos.x,
          this.support.pos.y + Math.sin(t * 1.1) * 2.4,
          this.support.pos.z,
        );
        if (shuttlePos) ship.root.lookAt(shuttlePos);
        ship.rankRing.rotation.z = t * 1.25;
        if (berth) berth.mesh.visible = false;
      } else if (orbitVisible && isOwned && !isDispatched) {
        ship.root.visible = true;
        ship.root.position.set(
          this.anchor.x + ship.berthOffset.x + Math.sin(t * 0.28 + ship.berthOffset.x) * 3.5,
          this.anchor.y + ship.berthOffset.y + Math.sin(t * 0.7 + ship.berthOffset.z) * 1.8,
          this.anchor.z + ship.berthOffset.z + Math.cos(t * 0.28 + ship.berthOffset.z) * 3.5,
        );
        ship.root.rotation.set(0, Math.sin(t * 0.12) * 0.14, 0);
        ship.rankRing.rotation.z = t * 0.75;
        if (berth) berth.mesh.visible = false;
      } else {
        ship.root.visible = false;
        if (berth) {
          berth.mesh.visible = orbitVisible && isOwned && isDispatched;
          if (berth.mesh.visible) {
            berth.mesh.position.copy(this.anchor).add(ship.berthOffset);
            berth.mesh.rotation.z = t * 0.85;
            berth.mat.opacity = 0.22 + 0.14 * Math.sin(t * 3.0);
          }
        }
      }
    }

    // 2. Update active Tactical Broadside / Aegis Repair support frigate
    this.supportGroup.visible = supportVisible && this.support.active;
    if (!this.support.active) return;

    this.support.timer -= step;
    if (this.support.timer <= 0) {
      this.recallSupport();
      this.support.cooldown = FLEET_SUPPORT_COOLDOWN;
      return;
    }

    // Warp-in ring flash decay
    if (this.support.warpFlash > 0) {
      this.support.warpFlash = Math.max(0, this.support.warpFlash - step * 1.4);
      const u = 1 - this.support.warpFlash;
      this._warpRing.visible = this.support.warpFlash > 0;
      this._warpRing.scale.setScalar(1 + u * 2.8);
      this._warpMat.opacity = this.support.warpFlash * 0.85;
      if (shuttlePos) this._warpRing.lookAt(shuttlePos);
    }

    // Aegis Carrier Repair Aura
    if (this.support.shipId === 'aegis' && shuttlePos && supportVisible) {
      this._auraRing.visible = true;
      this._auraRing.position.copy(this.support.pos);
      this._auraRing.rotation.z = t * 0.9;
      if (shuttlePos.distanceTo(this.support.pos) <= AEGIS_REPAIR_RANGE) {
        onRepair?.({ shield: 10 * step, hull: 2 * step });
      }
    }

    // Twin Orbital Railgun Broadsides against nearest active hostile
    if (this.support.beamFlash > 0) {
      this.support.beamFlash = Math.max(0, this.support.beamFlash - step * 2.6);
      this._beamMat.opacity = this.support.beamFlash * 0.88;
      this._beamMesh.visible = this.support.beamFlash > 0;
    }

    this.support.broadsideCool -= step;
    if (this.support.broadsideCool <= 0 && Array.isArray(hostiles) && hostiles.length > 0 && supportVisible) {
      let best = null;
      let bestD = BROADSIDE_RANGE;
      for (let i = 0; i < hostiles.length; i++) {
        const h = hostiles[i];
        if (!h || h.alive === false) continue;
        const p = h.pos || h.worldPos;
        if (!p) continue;
        const d = p.distanceTo(this.support.pos);
        if (d < bestD) {
          bestD = d;
          best = { target: h, pos: p };
        }
      }
      if (best) {
        const cls = frigateClassForMissions(missions[this.support.shipId] || 0);
        const clsMul = cls === 'S' ? 1.55 : cls === 'A' ? 1.3 : cls === 'B' ? 1.12 : 1.0;
        const baseDmg = this.support.shipId === 'halberd' ? 8 : 5;
        const dmg = Math.round(baseDmg * clsMul);
        this.support.broadsideCool = BROADSIDE_INTERVAL;
        this.support.beamFlash = 1.0;
        this.support.targetPos.copy(best.pos);

        // Orient beam cylinder from support frigate to target
        this._v.subVectors(best.pos, this.support.pos);
        const len = Math.max(1, this._v.length());
        this._beamMesh.position.copy(this.support.pos).addScaledVector(this._v, 0.5);
        this._beamMesh.scale.set(1, len, 1);
        this._v.divideScalar(len);
        this._quat.setFromUnitVectors(this._up, this._v);
        this._beamMesh.quaternion.copy(this._quat);
        this._beamMesh.visible = true;

        onBroadside?.({
          shipId: this.support.shipId,
          target: best.target,
          damage: dmg,
          from: this.support.pos.clone(),
          to: best.pos.clone(),
        });
      } else {
        this.support.broadsideCool = 0.8;
      }
    }
  }

  dispose() {
    this.group.parent?.remove(this.group);
    this.supportGroup.parent?.remove(this.supportGroup);
    for (const ship of this.ships.values()) {
      ship.staticHull?.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    }
    for (const d of this._disposables) d?.dispose?.();
    this._disposables.length = 0;
  }
}
