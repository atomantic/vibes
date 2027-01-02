// Lightweight 3D tactical arena props for active Frontier Combat Operations:
// holographic uplink/beacon perimeter rings and destructible Signal Jammers,
// Vault Pylons, and Mortar Battery emplacements. Zero leaked meshes on reset.
import * as THREE from 'three';

const MAX_TARGETS = 3;

function raySphere(offset, dir, radius, slack = 0) {
  const along = offset.dot(dir);
  const r = radius + Math.min(0.45, Math.max(0, along * slack));
  const chord = r * r - (offset.lengthSq() - along * along);
  if (chord < 0) return Infinity;
  const half = Math.sqrt(chord);
  return along + half < 0 ? Infinity : Math.max(0, along - half);
}

export class OperationArena {
  constructor(scene, { ground = () => 0, reducedMotion = false, onTargetDestroyed = null } = {}) {
    this.scene = scene;
    this.ground = ground;
    this.reducedMotion = reducedMotion;
    this.onTargetDestroyed = onTargetDestroyed;

    this.group = new THREE.Group();
    this.group.visible = false;
    scene?.add(this.group);

    this.targets = [];
    this._v = new THREE.Vector3();

    // Holographic perimeter ring + beacon spire for hold / relay stages
    this.beaconGroup = new THREE.Group();
    this.beaconGroup.visible = false;
    const ringGeo = new THREE.RingGeometry(27.1, 28.0, 48).rotateX(-Math.PI / 2);
    this.ringMat = new THREE.MeshBasicMaterial({
      color: 0x7ef6ff, transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false, fog: false,
    });
    this.ringMesh = new THREE.Mesh(ringGeo, this.ringMat);
    this.ringMesh.layers.set(1);

    const spireGeo = new THREE.CylinderGeometry(0.28, 0.55, 4.2, 8).translate(0, 2.1, 0);
    const spireMat = new THREE.MeshBasicMaterial({ color: 0x3f4c73 });
    this.spireMesh = new THREE.Mesh(spireGeo, spireMat);
    this.spireMesh.layers.set(0);

    const haloGeo = new THREE.OctahedronGeometry(0.62, 0);
    this.haloMat = new THREE.MeshBasicMaterial({ color: 0x7ef6ff, fog: false });
    this.haloMesh = new THREE.Mesh(haloGeo, this.haloMat);
    this.haloMesh.position.y = 4.9;
    this.haloMesh.layers.set(1);

    const beamGeo = new THREE.CylinderGeometry(0.14, 0.45, 22, 8, 1, true).translate(0, 11, 0);
    this.beamMat = new THREE.MeshBasicMaterial({
      color: 0x7ef6ff, transparent: true, opacity: 0.24, side: THREE.DoubleSide, depthWrite: false, fog: false,
    });
    this.beamMesh = new THREE.Mesh(beamGeo, this.beamMat);
    this.beamMesh.layers.set(1);

    this.beaconGroup.add(this.ringMesh, this.spireMesh, this.haloMesh, this.beamMesh);
    this.group.add(this.beaconGroup);

    // Pooled destructible objective emplacements (jammers, vault pylons, mortars)
    const baseGeo = new THREE.CylinderGeometry(0.95, 1.35, 2.4, 6).translate(0, 1.2, 0);
    const coreGeo = new THREE.OctahedronGeometry(0.68, 0);
    const shieldGeo = new THREE.RingGeometry(1.5, 1.85, 24).rotateX(-Math.PI / 2);

    this._slots = Array.from({ length: MAX_TARGETS }, (_, i) => {
      const root = new THREE.Group();
      root.visible = false;
      const baseMat = new THREE.MeshBasicMaterial({ color: 0x4b3d64 });
      const coreMat = new THREE.MeshBasicMaterial({ color: 0xffa85c, fog: false });
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xff7852, transparent: true, opacity: 0.78, side: THREE.DoubleSide, depthWrite: false, fog: false,
      });
      const base = new THREE.Mesh(baseGeo, baseMat);
      base.layers.set(0);
      const core = new THREE.Mesh(coreGeo, coreMat);
      core.position.y = 3.15;
      core.layers.set(1);
      const ring = new THREE.Mesh(shieldGeo, ringMat);
      ring.position.y = 0.14;
      ring.layers.set(1);
      root.add(base, core, ring);
      this.group.add(root);
      return {
        index: i,
        root,
        base,
        core,
        ring,
        baseMat,
        coreMat,
        ringMat,
        active: false,
        hp: 0,
        maxHp: 100,
        flash: 0,
        kind: 'jammer',
        label: 'SIGNAL JAMMER',
        pos: new THREE.Vector3(),
      };
    });
  }

  configureStage({ anchor, stage, difficulty = null }) {
    this.clearProps();
    if (!anchor || !stage) return;
    this.group.visible = true;

    if (stage.kind === 'hold' || stage.kind === 'relay') {
      const y = this.ground(anchor.x, anchor.z);
      this.beaconGroup.position.set(anchor.x, y, anchor.z);
      this.beaconGroup.visible = true;
      this.ringMat.color.setHex(stage.kind === 'relay' ? 0xffd24a : 0x7ef6ff);
      this.haloMat.color.setHex(stage.kind === 'relay' ? 0xffd24a : 0x7ef6ff);
      this.beamMat.color.setHex(stage.kind === 'relay' ? 0xffd24a : 0x7ef6ff);
      return;
    }

    if ((stage.kind === 'destroy' || stage.kind === 'breach') && Array.isArray(stage.targetOffsets)) {
      const hpMul = difficulty?.hp ?? 1;
      const baseHp = Math.round((stage.targetHp ?? 130) * hpMul);
      const coreHex = stage.targetKind === 'pylon' ? 0xd49bff : stage.targetKind === 'mortar' ? 0xff6b52 : 0xffb84d;
      stage.targetOffsets.forEach((off, idx) => {
        if (idx >= MAX_TARGETS) return;
        const slot = this._slots[idx];
        const x = anchor.x + off.x;
        const z = anchor.z + off.z;
        const y = this.ground(x, z);
        slot.active = true;
        slot.hp = baseHp;
        slot.maxHp = baseHp;
        slot.flash = 0;
        slot.kind = stage.targetKind || 'jammer';
        slot.label = stage.targetLabel || 'TARGET';
        slot.pos.set(x, y, z);
        slot.root.position.set(x, y, z);
        slot.root.visible = true;
        slot.coreMat.color.setHex(coreHex);
        slot.ringMat.color.setHex(coreHex);
        this.targets.push(slot);
      });
    }
  }

  repositionBeacon(anchor) {
    if (!anchor || !this.beaconGroup.visible) return;
    const y = this.ground(anchor.x, anchor.z);
    this.beaconGroup.position.set(anchor.x, y, anchor.z);
  }

  hit(origin, dir, range, slack = 0) {
    let best = null;
    let bestT = range;
    const v = this._v;
    for (const t of this.targets) {
      if (!t.active) continue;
      // Check core weakpoint (crit) and armored pedestal
      v.copy(t.pos).sub(origin).y += 3.15;
      const coreT = raySphere(v, dir, 0.85, slack);
      v.copy(t.pos).sub(origin).y += 1.3;
      const bodyT = raySphere(v, dir, 1.35, slack);
      const hitT = Math.min(coreT, bodyT);
      if (hitT < bestT) {
        bestT = hitT;
        best = { target: t, t: hitT, crit: coreT <= bodyT };
      }
    }
    return best;
  }

  damage(target, amount, { crit = false } = {}) {
    if (!target || !target.active) return 0;
    const dealt = Math.max(1, Math.round(amount * (crit ? 1.5 : 1)));
    target.hp = Math.max(0, target.hp - dealt);
    target.flash = 0.16;
    if (target.hp <= 0) {
      target.active = false;
      target.root.visible = false;
      this.onTargetDestroyed?.(target);
    }
    return dealt;
  }

  shatterNear(pos, radius, dmg) {
    let hits = 0;
    for (const t of this.targets) {
      if (!t.active) continue;
      const d = t.pos.distanceTo(pos);
      if (d > radius) continue;
      this.damage(t, Math.round(dmg * (1 - 0.3 * (d / radius))), { crit: false });
      hits += 1;
    }
    return hits;
  }

  nearestActiveTarget(fromPos) {
    let best = null;
    let bestD = Infinity;
    for (const t of this.targets) {
      if (!t.active) continue;
      const d = fromPos ? t.pos.distanceTo(fromPos) : 0;
      if (d < bestD) { bestD = d; best = t; }
    }
    return best;
  }

  update(dt, t, { visible = true, outOfPerimeter = false } = {}) {
    if (!visible) {
      this.group.visible = false;
      return;
    }
    const anyActive = this.beaconGroup.visible || this.targets.some((s) => s.active);
    this.group.visible = anyActive;
    if (!anyActive || dt <= 0) return;

    if (this.beaconGroup.visible) {
      if (!this.reducedMotion) {
        this.haloMesh.rotation.y = t * 1.6;
        this.haloMesh.position.y = 4.9 + Math.sin(t * 2.8) * 0.28;
      }
      this.ringMat.opacity = outOfPerimeter
        ? 0.45 + 0.35 * Math.abs(Math.sin(t * 6))
        : 0.72;
    }

    for (const slot of this.targets) {
      if (!slot.active) continue;
      if (slot.flash > 0) slot.flash = Math.max(0, slot.flash - dt);
      if (!this.reducedMotion) {
        slot.core.rotation.y = t * 2.1 + slot.index;
        slot.core.position.y = 3.15 + Math.sin(t * 3.2 + slot.index) * 0.16;
      }
      const scale = 0.72 + 0.28 * (slot.hp / slot.maxHp);
      slot.core.scale.setScalar(slot.flash > 0 ? scale * 1.25 : scale);
    }
  }

  clearProps() {
    this.beaconGroup.visible = false;
    this.targets.length = 0;
    for (const slot of this._slots) {
      slot.active = false;
      slot.root.visible = false;
      slot.flash = 0;
    }
  }

  reset() {
    this.clearProps();
    this.group.visible = false;
  }
}
