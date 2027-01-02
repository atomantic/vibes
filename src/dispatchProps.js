// Physical 3D world props for live Serath Field Dispatches (src/dispatches.js):
// - Escort: hovering Moebius Survey Mule / Strider Pod convoy + 2 pooled
//   destructible Jammer Pylons with interference tethers
// - Courier: glowing Cryo-Core extraction canister & thermal drop beacon
// - Triage: levitating Erratic Choir Relic + harmonic channel tether beam
// Zero dynamic lights; pooled reusable meshes with full GPU cleanup on dispose().
import * as THREE from 'three';

const JAMMER_SLOTS = 2;
const JAMMER_HP = 85;
const COL_CYAN = 0x7ef6ff;
const COL_GOLD = 0xffd25e;
const COL_RED = 0xff5a72;
const COL_VIOLET = 0xd49bff;

function raySphere(offset, dir, radius, slack = 0) {
  const along = offset.dot(dir);
  const r = radius + Math.min(0.45, Math.max(0, along * slack));
  const chord = r * r - (offset.lengthSq() - along * along);
  if (chord < 0) return Infinity;
  const half = Math.sqrt(chord);
  return along + half < 0 ? Infinity : Math.max(0, along - half);
}

export class DispatchWorldProps {
  constructor(scene, { ground = () => 0, mats = null, onJammerDestroyed = null } = {}) {
    this.scene = scene;
    this.ground = ground;
    this.onJammerDestroyed = onJammerDestroyed;

    this.group = new THREE.Group();
    this.group.visible = false;
    scene?.add(this.group);

    this._v = new THREE.Vector3();
    this._activeJobId = null;

    const hullMat = mats?.hull || new THREE.MeshBasicMaterial({ color: 0xe6dff2 });
    const darkMat = mats?.hullDark || new THREE.MeshBasicMaterial({ color: 0x2a223c });

    // --- 1. Escort Hovering Survey Mule / Strider Pod Convoy ---
    this.convoy = new THREE.Group();
    this.convoy.visible = false;
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.05, 3.1), hullMat);
    body.position.y = 1.65;
    const packTop = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.55, 1.9), darkMat);
    packTop.position.set(0, 2.38, -0.2);
    const prow = new THREE.Mesh(new THREE.ConeGeometry(0.75, 1.1, 6), hullMat);
    prow.rotation.x = Math.PI / 2;
    prow.position.set(0, 1.65, 2.05);
    this.convoyShieldMat = new THREE.MeshBasicMaterial({
      color: COL_CYAN, transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false, fog: false,
    });
    this.convoyRing = new THREE.Mesh(new THREE.TorusGeometry(2.15, 0.08, 6, 28), this.convoyShieldMat);
    this.convoyRing.rotation.x = Math.PI / 2;
    this.convoyRing.position.y = 1.1;
    this.convoyRing.layers.set(1);

    this.convoyBeamMat = new THREE.MeshBasicMaterial({
      color: COL_CYAN, transparent: true, opacity: 0.16, side: THREE.DoubleSide,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    });
    const convoyBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.65, 34, 8, 1, true), this.convoyBeamMat);
    convoyBeam.position.y = 19;
    convoyBeam.layers.set(1);

    const thrMat = new THREE.MeshBasicMaterial({ color: COL_GOLD, fog: false });
    this.convoyThrust = new THREE.Mesh(new THREE.TorusGeometry(0.85, 0.1, 6, 18), thrMat);
    this.convoyThrust.rotation.x = Math.PI / 2;
    this.convoyThrust.position.y = 0.82;
    this.convoyThrust.layers.set(1);

    this.convoy.add(body, packTop, prow, this.convoyRing, convoyBeam, this.convoyThrust);
    this.group.add(this.convoy);

    // --- 2. Pooled Destructible Escort Jammer Pylons ---
    const jamBaseGeo = new THREE.CylinderGeometry(0.65, 1.05, 2.1, 6).translate(0, 1.05, 0);
    const jamCoreGeo = new THREE.OctahedronGeometry(0.62, 0);
    const jamRingGeo = new THREE.TorusGeometry(1.25, 0.08, 6, 20);
    this.jammers = Array.from({ length: JAMMER_SLOTS }, (_, i) => {
      const root = new THREE.Group();
      root.visible = false;
      const base = new THREE.Mesh(jamBaseGeo, darkMat);
      const coreMat = new THREE.MeshBasicMaterial({ color: COL_RED, fog: false });
      const ringMat = new THREE.MeshBasicMaterial({
        color: COL_RED, transparent: true, opacity: 0.78, side: THREE.DoubleSide, depthWrite: false, fog: false,
      });
      const core = new THREE.Mesh(jamCoreGeo, coreMat);
      core.position.y = 2.85;
      core.layers.set(1);
      const ring = new THREE.Mesh(jamRingGeo, ringMat);
      ring.position.y = 2.85;
      ring.layers.set(1);
      root.add(base, core, ring);

      const tetherBuf = new Float32Array(6);
      const tetherGeo = new THREE.BufferGeometry();
      tetherGeo.setAttribute('position', new THREE.BufferAttribute(tetherBuf, 3));
      const tetherMat = new THREE.LineBasicMaterial({ color: COL_RED, transparent: true, opacity: 0.65, fog: false });
      const tether = new THREE.Line(tetherGeo, tetherMat);
      tether.visible = false;
      tether.layers.set(1);
      tether.frustumCulled = false;

      this.group.add(root, tether);
      return {
        index: i,
        id: `dispatch-jammer-${i}`,
        hazardId: null,
        root,
        core,
        ring,
        coreMat,
        ringMat,
        tether,
        tetherGeo,
        tetherBuf,
        active: false,
        hp: JAMMER_HP,
        maxHp: JAMMER_HP,
        flash: 0,
        label: 'JAMMER PYLON',
        pos: new THREE.Vector3(),
      };
    });

    // --- 3. Courier Cryo-Core Canister & Drop Beacon ---
    this.courierBeacon = new THREE.Group();
    this.courierBeacon.visible = false;
    const padBase = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.85, 0.34, 8), darkMat);
    padBase.position.y = 0.17;
    this.canisterMat = new THREE.MeshBasicMaterial({ color: COL_CYAN, fog: false });
    this.canister = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 1.45, 8), this.canisterMat);
    this.canister.position.y = 1.65;
    this.canister.layers.set(1);
    this.courierRingMat = new THREE.MeshBasicMaterial({
      color: COL_CYAN, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false, fog: false,
    });
    this.courierRing = new THREE.Mesh(new THREE.TorusGeometry(1.8, 0.09, 6, 26), this.courierRingMat);
    this.courierRing.rotation.x = Math.PI / 2;
    this.courierRing.position.y = 0.55;
    this.courierRing.layers.set(1);
    this.courierBeamMat = new THREE.MeshBasicMaterial({
      color: COL_CYAN, transparent: true, opacity: 0.2, side: THREE.DoubleSide,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    });
    const courierBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.72, 42, 8, 1, true), this.courierBeamMat);
    courierBeam.position.y = 21;
    courierBeam.layers.set(1);
    this.courierBeacon.add(padBase, this.canister, this.courierRing, courierBeam);
    this.group.add(this.courierBeacon);

    // --- 4. Triage Erratic Choir Relic & Harmonic Siphon Tether ---
    this.relic = new THREE.Group();
    this.relic.visible = false;
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.55, 0.72, 6), darkMat);
    plinth.position.y = 0.36;
    this.relicCoreMat = new THREE.MeshBasicMaterial({ color: COL_VIOLET, fog: false });
    this.relicCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.95, 0), this.relicCoreMat);
    this.relicCore.scale.set(0.85, 1.45, 0.85);
    this.relicCore.position.y = 2.55;
    this.relicCore.layers.set(1);
    this.relicRingAMat = new THREE.MeshBasicMaterial({ color: COL_GOLD, transparent: true, opacity: 0.85, fog: false });
    this.relicRingA = new THREE.Mesh(new THREE.TorusGeometry(1.9, 0.08, 6, 24), this.relicRingAMat);
    this.relicRingA.position.y = 2.55;
    this.relicRingA.layers.set(1);
    this.relicRingB = new THREE.Mesh(new THREE.TorusGeometry(2.45, 0.06, 6, 24), this.relicCoreMat);
    this.relicRingB.position.y = 2.55;
    this.relicRingB.rotation.x = Math.PI / 2.2;
    this.relicRingB.layers.set(1);
    const relicBeam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.22, 0.85, 44, 8, 1, true),
      new THREE.MeshBasicMaterial({
        color: COL_VIOLET, transparent: true, opacity: 0.18, side: THREE.DoubleSide,
        depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      }),
    );
    relicBeam.position.y = 22;
    relicBeam.layers.set(1);
    this.relic.add(plinth, this.relicCore, this.relicRingA, this.relicRingB, relicBeam);

    const chBuf = new Float32Array(6);
    const chGeo = new THREE.BufferGeometry();
    chGeo.setAttribute('position', new THREE.BufferAttribute(chBuf, 3));
    this.channelMat = new THREE.LineBasicMaterial({ color: COL_CYAN, transparent: true, opacity: 0.9, fog: false });
    this.channelLine = new THREE.Line(chGeo, this.channelMat);
    this.channelLine.visible = false;
    this.channelLine.layers.set(1);
    this.channelLine.frustumCulled = false;
    this._chBuf = chBuf;
    this._chGeo = chGeo;

    this.group.add(this.relic, this.channelLine);
  }

  clear() {
    this._activeJobId = null;
    this.group.visible = false;
    this.convoy.visible = false;
    this.courierBeacon.visible = false;
    this.relic.visible = false;
    this.channelLine.visible = false;
    for (const j of this.jammers) {
      j.active = false;
      j.hazardId = null;
      j.hp = j.maxHp;
      j.root.visible = false;
      j.tether.visible = false;
    }
  }

  get activeJammers() {
    return this.jammers.filter((j) => j.active);
  }

  // Raycast hit against active Escort Jammer Pylons (blaster / lance / ordnance).
  hit(origin, dir, range, slack = 0) {
    let best = null;
    let bestT = range;
    const v = this._v;
    for (const j of this.jammers) {
      if (!j.active) continue;
      v.copy(j.pos).sub(origin).y += 2.85;
      const coreT = raySphere(v, dir, 0.95, slack);
      if (coreT < bestT) {
        bestT = coreT;
        best = { target: j, dist: coreT, crit: true, point: origin.clone().addScaledVector(dir, coreT) };
      }
      v.copy(j.pos).sub(origin).y += 1.2;
      const bodyT = raySphere(v, dir, 1.15, slack);
      if (bodyT < bestT) {
        bestT = bodyT;
        best = { target: j, dist: bodyT, crit: false, point: origin.clone().addScaledVector(dir, bodyT) };
      }
    }
    return best;
  }

  damageJammer(slot, amount = 40) {
    if (!slot || !slot.active) return { hit: false, destroyed: false };
    slot.hp = Math.max(0, slot.hp - Math.max(1, amount));
    slot.flash = 0.25;
    if (slot.hp > 0) return { hit: true, destroyed: false, hp: slot.hp, maxHp: slot.maxHp };
    slot.active = false;
    slot.root.visible = false;
    slot.tether.visible = false;
    const hazardId = slot.hazardId;
    slot.hazardId = null;
    this.onJammerDestroyed?.(slot, { hazardId, pos: slot.pos.clone() });
    return { hit: true, destroyed: true, hazardId, pos: slot.pos.clone() };
  }

  // Blast splash damage (e.g. Ordnance / Action Skill / Breach) against active Jammers.
  damageJammersInRadius(center, radius, amount = 90) {
    let destroyed = 0;
    for (const j of this.jammers) {
      if (!j.active) continue;
      if (j.pos.distanceTo(center) <= radius) {
        const res = this.damageJammer(j, amount);
        if (res.destroyed) destroyed++;
      }
    }
    return destroyed;
  }

  update(dt, t, { visible = true, job = null, playerPos = null } = {}) {
    if (!visible || !job) {
      if (this.group.visible) this.clear();
      return;
    }
    if (this._activeJobId !== job.id) {
      this.clear();
      this._activeJobId = job.id;
    }
    this.group.visible = true;

    if (job.archetype === 'escort') {
      this.convoy.visible = true;
      this.courierBeacon.visible = false;
      this.relic.visible = false;
      this.channelLine.visible = false;

      const ex = job.escortPos.x;
      const ez = job.escortPos.z;
      const ey = this.ground(ex, ez);
      this.convoy.position.set(ex, ey + Math.sin(t * 2.6) * 0.18, ez);
      const yaw = Math.atan2(job.destination.x - job.origin.x, job.destination.z - job.origin.z);
      this.convoy.rotation.y = yaw;
      this.convoyRing.rotation.z = t * 1.6;
      this.convoyThrust.scale.setScalar(0.92 + Math.sin(t * 8.5) * 0.12);

      const intCol = job.integrity > 60 ? COL_CYAN : job.integrity > 30 ? COL_GOLD : COL_RED;
      this.convoyShieldMat.color.setHex(intCol);
      this.convoyBeamMat.color.setHex(intCol);

      // Sync pooled Jammer Pylons to active hazards
      for (let i = 0; i < this.jammers.length; i++) {
        const j = this.jammers[i];
        const h = job.hazards?.[i];
        const shouldBeActive = Boolean(h && h.active && !h.cleared);
        if (shouldBeActive) {
          if (!j.active || j.hazardId !== h.id) {
            j.active = true;
            j.hazardId = h.id;
            j.hp = j.maxHp;
            j.flash = 0;
            const jx = h.pos.x + (i % 2 === 0 ? 7.5 : -7.5);
            const jz = h.pos.z + (i % 2 === 0 ? -5.5 : 5.5);
            const jy = this.ground(jx, jz);
            j.pos.set(jx, jy, jz);
            j.root.position.copy(j.pos);
            j.root.visible = true;
            j.tether.visible = true;
          }
          if (j.flash > 0) j.flash = Math.max(0, j.flash - dt);
          j.core.rotation.y = t * 3.1 + i;
          j.ring.rotation.x = t * 2.4;
          j.ring.rotation.y = -t * 1.8;
          j.coreMat.color.setHex(j.flash > 0 ? 0xffffff : COL_RED);
          j.tetherBuf[0] = j.pos.x;
          j.tetherBuf[1] = j.pos.y + 2.85;
          j.tetherBuf[2] = j.pos.z;
          j.tetherBuf[3] = ex;
          j.tetherBuf[4] = ey + 1.8;
          j.tetherBuf[5] = ez;
          j.tetherGeo.attributes.position.needsUpdate = true;
        } else if (j.active) {
          j.active = false;
          j.hazardId = null;
          j.root.visible = false;
          j.tether.visible = false;
        }
      }
      return;
    }

    if (job.archetype === 'courier') {
      this.convoy.visible = false;
      this.relic.visible = false;
      this.channelLine.visible = false;
      for (const j of this.jammers) { j.active = false; j.root.visible = false; j.tether.visible = false; }

      const isPickup = job.phase === 'pickup';
      const site = isPickup ? job.origin : job.destination;
      const sy = this.ground(site.x, site.z);
      this.courierBeacon.visible = true;
      this.courierBeacon.position.set(site.x, sy, site.z);
      this.canister.visible = isPickup;
      this.canister.rotation.y = t * 1.8;
      this.canister.position.y = 1.65 + Math.sin(t * 3.2) * 0.16;
      const urgent = !isPickup && (job.stability ?? 100) < 50;
      const col = isPickup ? COL_CYAN : urgent ? COL_RED : COL_GOLD;
      this.canisterMat.color.setHex(col);
      this.courierRingMat.color.setHex(col);
      this.courierBeamMat.color.setHex(col);
      this.courierRing.rotation.z = t * (urgent ? 4.2 : 1.5);
      this.courierRing.scale.setScalar(1 + Math.sin(t * (urgent ? 8 : 3)) * 0.12);
      return;
    }

    if (job.archetype === 'triage') {
      this.convoy.visible = false;
      this.courierBeacon.visible = false;
      for (const j of this.jammers) { j.active = false; j.root.visible = false; j.tether.visible = false; }

      const tx = job.target.x;
      const tz = job.target.z;
      const ty = this.ground(tx, tz);
      this.relic.visible = true;
      this.relic.position.set(tx, ty, tz);
      const channeling = job.phase === 'channeling';
      const spd = channeling ? 4.5 : 1.5;
      this.relicCore.rotation.y = t * spd;
      this.relicCore.position.y = 2.55 + Math.sin(t * 3.4) * 0.24;
      this.relicRingA.rotation.x = t * spd * 0.8;
      this.relicRingA.rotation.y = t * spd * 0.5;
      this.relicRingB.rotation.z = -t * spd * 0.9;
      this.relicCoreMat.color.setHex(channeling ? (job.choice === 'stabilize' ? COL_CYAN : COL_GOLD) : COL_VIOLET);

      if (channeling && playerPos) {
        this.channelLine.visible = true;
        this.channelMat.color.setHex(job.choice === 'stabilize' ? COL_CYAN : COL_GOLD);
        this._chBuf[0] = playerPos.x;
        this._chBuf[1] = playerPos.y + 1.25;
        this._chBuf[2] = playerPos.z;
        this._chBuf[3] = tx;
        this._chBuf[4] = ty + 2.55;
        this._chBuf[5] = tz;
        this._chGeo.attributes.position.needsUpdate = true;
      } else {
        this.channelLine.visible = false;
      }
    }
  }

  dispose() {
    this.clear();
    const seen = new Set();
    this.group.traverse((o) => {
      if (o.geometry && !seen.has(o.geometry)) { seen.add(o.geometry); o.geometry.dispose(); }
      if (o.material && !seen.has(o.material)) { seen.add(o.material); o.material.dispose(); }
    });
    this.group.removeFromParent();
  }
}
