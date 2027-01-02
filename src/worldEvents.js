// Dynamic Serath Frontier World Events: Storm-Fused Volatile Geode drops &
// Orbital Crash-Pod Salvage events. Pooled Three.js meshes with zero runtime
// deps, automatically suppressed indoors or during automated speedruns.
import * as THREE from 'three';

const EVENT_COOLDOWN = 75;
const EVENT_DURATION = 90;
const STORM_CRYSTAL_DURATION = 45;
const GEODE_HP = 45;
const STORM_CRYSTAL_HP = 30;
const REWARDS = {
  geode: { sungold: 25, beryl: 20, core: 1 },
  pod: { quartz: 20, sungold: 15, core: 1 },
  stormCrystal: { beryl: 28, sungold: 22 },
};

export class WorldEvents {
  constructor(scene, { mats = null, ground = () => 0, isClear = null, onEvent = null } = {}) {
    this.ground = ground;
    this.isClear = isClear;
    this.onEvent = onEvent;
    this.group = new THREE.Group();
    scene?.add(this.group);

    this.active = null; // { kind: 'geode' | 'pod', pos, hp, maxHp, ttl, label, hackProgress }
    this.cooldown = 32;
    this.completed = 0;

    // 1. Storm-Fused Volatile Geode cluster + scorched basalt impact crater + crackling plasma core
    this.geodeGroup = new THREE.Group();
    const gMat = mats?.sungold || new THREE.MeshBasicMaterial({ color: 0xffd24a });
    const darkMat = mats?.hullDark || new THREE.MeshBasicMaterial({ color: 0x241c2e });
    const gGlow = new THREE.MeshBasicMaterial({ color: 0xffc94d, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide });
    const gCrater = new THREE.Mesh(new THREE.TorusGeometry(2.05, 0.44, 6, 16), darkMat);
    gCrater.rotation.x = Math.PI / 2;
    gCrater.scale.set(1, 1, 0.85);
    gCrater.position.y = 0.28;
    const gCore = new THREE.Mesh(new THREE.IcosahedronGeometry(0.68, 0), new THREE.MeshBasicMaterial({ color: 0xfff0a8 }));
    gCore.position.y = 1.05;
    gCore.layers.set(1);
    const main = new THREE.Mesh(new THREE.OctahedronGeometry(1.45, 0), gMat);
    main.position.y = 1.25;
    main.scale.set(1, 1.45, 1);
    this.geodeGroup.add(gCrater, gCore, main);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.4;
      const sp = new THREE.Mesh(new THREE.OctahedronGeometry(0.78, 0), gMat);
      sp.position.set(Math.cos(a) * 1.15, 0.72, Math.sin(a) * 1.15);
      sp.rotation.set(Math.sin(a) * 0.4, a, -Math.cos(a) * 0.4);
      sp.scale.set(0.85, 1.5, 0.85);
      this.geodeGroup.add(sp);
    }
    const gBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.95, 58, 10, 1, true), gGlow);
    gBeam.position.y = 29;
    gBeam.layers.set(1);
    const gRing = new THREE.Mesh(new THREE.TorusGeometry(2.4, 0.08, 6, 28), gGlow);
    gRing.rotation.x = Math.PI / 2;
    gRing.position.y = 0.25;
    gRing.layers.set(1);
    this.geodeRing = gRing;
    this.geodeGroup.add(gBeam, gRing);
    this.geodeGroup.visible = false;
    this.group.add(this.geodeGroup);

    // 2. Orbital Crash-Pod Salvage + impact crater + open hatch + distress strobe
    this.podGroup = new THREE.Group();
    const pCrater = new THREE.Mesh(new THREE.TorusGeometry(2.15, 0.32, 6, 16), darkMat);
    pCrater.rotation.x = Math.PI / 2;
    pCrater.scale.set(1, 1, 0.42);
    pCrater.position.y = 0.1;
    const pBody = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.25, 2.2, 8), darkMat);
    pBody.position.y = 0.95;
    pBody.rotation.z = 0.28;
    const pCap = new THREE.Mesh(new THREE.ConeGeometry(0.95, 0.8, 8), mats?.rust || new THREE.MeshBasicMaterial({ color: 0xc9525c }));
    pCap.position.set(-0.42, 2.32, 0);
    pCap.rotation.z = 0.28;
    const pHatch = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.08, 0.72), mats?.frame || darkMat);
    pHatch.position.set(1.22, 0.42, 0.25);
    pHatch.rotation.z = -0.52;
    this.podStrobe = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff5a6e }));
    this.podStrobe.position.set(-0.55, 2.75, 0);
    this.podStrobe.layers.set(1);
    const pGlow = new THREE.MeshBasicMaterial({ color: 0x8ef4ff, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide });
    const pBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.85, 54, 10, 1, true), pGlow);
    pBeam.position.y = 27;
    pBeam.layers.set(1);
    const pRing = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.08, 6, 28), pGlow);
    pRing.rotation.x = Math.PI / 2;
    pRing.position.y = 0.22;
    pRing.layers.set(1);
    this.podRing = pRing;
    this.podGroup.add(pCrater, pBody, pCap, pHatch, this.podStrobe, pBeam, pRing);
    this.podGroup.visible = false;
    this.group.add(this.podGroup);

    // 3. Storm-Charged Arc Spire (forged by physical Crystal Storm lightning strikes)
    this.stormCrystalGroup = new THREE.Group();
    const scMat = new THREE.MeshBasicMaterial({ color: 0x7ef6ff });
    const scGoldMat = new THREE.MeshBasicMaterial({ color: 0xffdf7a });
    const scGlow = new THREE.MeshBasicMaterial({ color: 0x7ef6ff, transparent: true, opacity: 0.34, depthWrite: false, side: THREE.DoubleSide });
    const scBase = new THREE.Mesh(new THREE.TorusGeometry(1.55, 0.3, 6, 14), darkMat);
    scBase.rotation.x = Math.PI / 2;
    scBase.position.y = 0.2;
    const scSpire = new THREE.Mesh(new THREE.OctahedronGeometry(0.95, 0), scMat);
    scSpire.scale.set(0.75, 2.8, 0.75);
    scSpire.position.y = 2.0;
    scSpire.layers.set(1);
    const scCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.45, 0), scGoldMat);
    scCore.position.y = 2.15;
    scCore.layers.set(1);
    const scBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.65, 62, 8, 1, true), scGlow);
    scBeam.position.y = 31;
    scBeam.layers.set(1);
    const scRing = new THREE.Mesh(new THREE.TorusGeometry(2.0, 0.075, 6, 24), scGlow);
    scRing.rotation.x = Math.PI / 2;
    scRing.position.y = 0.35;
    scRing.layers.set(1);
    this.stormCrystalRing = scRing;
    this.stormCrystalGroup.add(scBase, scSpire, scCore, scBeam, scRing);
    this.stormCrystalGroup.visible = false;
    this.group.add(this.stormCrystalGroup);

    // Expanding shockwave ring on claim / shatter
    this.burstMat = new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false });
    this.burstRing = new THREE.Mesh(new THREE.RingGeometry(0.8, 1.4, 24), this.burstMat);
    this.burstRing.rotation.x = -Math.PI / 2;
    this.burstRing.layers.set(1);
    this.burstRing.visible = false;
    this.group.add(this.burstRing);
    this._burstT = -1;
  }

  spawn(kind, anchorPos, { angle = Math.random() * Math.PI * 2, dist = 82, exactPos = null } = {}) {
    let x, z;
    if (exactPos) {
      x = Math.max(-240, Math.min(240, exactPos.x));
      z = Math.max(-250, Math.min(60, exactPos.z));
    } else {
      x = Math.max(-240, Math.min(240, anchorPos.x + Math.cos(angle) * dist));
      z = Math.max(-250, Math.min(60, anchorPos.z + Math.sin(angle) * dist));
      if (this.isClear) {
        for (let attempt = 0; attempt < 16; attempt++) {
          const a = angle + attempt * 0.42;
          const d = dist + (attempt % 3) * 14 - 14;
          const cx = Math.max(-240, Math.min(240, anchorPos.x + Math.cos(a) * d));
          const cz = Math.max(-250, Math.min(60, anchorPos.z + Math.sin(a) * d));
          if (this.isClear(cx, cz)) { x = cx; z = cz; break; }
        }
      }
    }
    const y = this.ground(x, z);
    const pos = new THREE.Vector3(x, y, z);
    const isCrystal = kind === 'stormCrystal';
    const maxHp = kind === 'geode' ? GEODE_HP : isCrystal ? STORM_CRYSTAL_HP : 1;
    this.active = {
      kind,
      pos,
      hp: maxHp,
      maxHp,
      ttl: isCrystal ? STORM_CRYSTAL_DURATION : EVENT_DURATION,
      label: kind === 'geode' ? 'STORM GEODE' : isCrystal ? 'ARC SPIRE' : 'CRASH POD',
    };
    this.geodeGroup.visible = kind === 'geode';
    this.podGroup.visible = kind === 'pod';
    this.stormCrystalGroup.visible = isCrystal;
    const grp = kind === 'geode' ? this.geodeGroup : isCrystal ? this.stormCrystalGroup : this.podGroup;
    grp.position.copy(pos);
    this.cooldown = EVENT_COOLDOWN;
    this.onEvent?.('spawn', this.active);
    return this.active;
  }

  // Ray-sphere intersection against the active Geode or Storm-Charged Arc Spire.
  hitGeodeRay(origin, dir, maxDist = 80) {
    if (!this.active || (this.active.kind !== 'geode' && this.active.kind !== 'stormCrystal')) return null;
    const cx = this.active.pos.x;
    const cy = this.active.pos.y + 1.3;
    const cz = this.active.pos.z;
    const ocx = origin.x - cx, ocy = origin.y - cy, ocz = origin.z - cz;
    const b = ocx * dir.x + ocy * dir.y + ocz * dir.z;
    const r = 2.35;
    const c = ocx * ocx + ocy * ocy + ocz * ocz - r * r;
    if (c <= 0) return { geode: this.active, t: 0, pos: this.active.pos.clone() };
    if (b > 0) return null;
    const disc = b * b - c;
    if (disc < 0) return null;
    const t = -b - Math.sqrt(disc);
    if (t < 0 || t > maxDist) return null;
    return {
      geode: this.active,
      t,
      pos: new THREE.Vector3(origin.x + dir.x * t, origin.y + dir.y * t, origin.z + dir.z * t),
    };
  }

  // Damage active geode directly and deposit rewards into pack on shatter.
  damageGeode(geode, dmg, pack = null, onGain = null) {
    if (!this.active || this.active !== geode) return null;
    const res = this.hit(this.active.pos, 3.0, dmg);
    if (res?.shattered && res.rewards && pack) {
      for (const [item, qty] of Object.entries(res.rewards)) {
        const took = pack.add(item, qty);
        if (took > 0) onGain?.(item, took);
      }
    }
    return res;
  }

  // Area damage from Kinetic Ground Slam or explosions.
  shatterNear(pos, radius, dmg, pack = null, onGain = null) {
    if (!this.active) return 0;
    const res = this.hit(pos, radius, dmg);
    if (!res) return 0;
    if (res.shattered && (res.event.kind === 'geode' || res.event.kind === 'stormCrystal') && res.rewards && pack) {
      for (const [item, qty] of Object.entries(res.rewards)) {
        const took = pack.add(item, qty);
        if (took > 0) onGain?.(item, took);
      }
    }
    return res.shattered ? 1 : 0;
  }

  // Damage or shatter the active Geode/Pod from blaster, Plasma Lance, Ground Slam, or Rover Turret.
  hit(pos, radius = 3.2, dmg = 25) {
    if (!this.active) return null;
    const d = Math.hypot(pos.x - this.active.pos.x, pos.z - this.active.pos.z);
    if (d > radius + 1.8) return null;
    this.active.hp -= dmg;
    if (this.active.hp > 0) {
      this.onEvent?.('hit', { ...this.active, dmg });
      return { shattered: false, hp: this.active.hp };
    }
    return this.claim();
  }

  claim() {
    if (!this.active) return null;
    const done = this.active;
    const rewards = { ...REWARDS[done.kind] };
    this.active = null;
    this.geodeGroup.visible = false;
    this.podGroup.visible = false;
    this.stormCrystalGroup.visible = false;
    this.completed += 1;
    this.burstRing.position.set(done.pos.x, done.pos.y + 0.4, done.pos.z);
    this.burstRing.scale.setScalar(1);
    this.burstRing.visible = true;
    this.burstMat.color.setHex(done.kind === 'geode' ? 0xffd24a : done.kind === 'stormCrystal' ? 0x7ef6ff : 0x8ef4ff);
    this._burstT = 0;
    this.onEvent?.('complete', { event: done, rewards });
    return { shattered: true, event: done, rewards };
  }

  update(dt, t, { enabled = false, visible = true, anchor = null, storm = false } = {}) {
    this.group.visible = visible;
    if (!visible || dt <= 0) return;

    if (this._burstT >= 0) {
      this._burstT += dt;
      const u = Math.min(1, this._burstT / 0.85);
      this.burstRing.scale.setScalar(1 + u * 18);
      this.burstMat.opacity = (1 - u) * 0.78;
      if (u >= 1) { this._burstT = -1; this.burstRing.visible = false; }
    }

    if (this.active) {
      this.active.ttl -= dt;
      const ring = this.active.kind === 'geode' ? this.geodeRing : this.active.kind === 'stormCrystal' ? this.stormCrystalRing : this.podRing;
      ring.rotation.z = t * (this.active.kind === 'stormCrystal' ? 2.4 : 1.4);
      ring.scale.setScalar(1 + Math.sin(t * 3.5) * 0.14);
      if (this.podStrobe && this.active.kind === 'pod') {
        this.podStrobe.scale.setScalar(0.75 + 0.45 * Math.abs(Math.sin(t * 5.2)));
      }
      // Auto-claim Crash Pod if player walks or drives right up to it!
      if (this.active.kind === 'pod' && anchor && Math.hypot(anchor.x - this.active.pos.x, anchor.z - this.active.pos.z) < 4.2) {
        this.claim();
        return;
      }
      if (this.active.ttl <= 0) {
        this.active = null;
        this.geodeGroup.visible = false;
        this.podGroup.visible = false;
        this.stormCrystalGroup.visible = false;
      }
      return;
    }

    if (!enabled || !anchor) return;
    this.cooldown -= dt * (storm ? 2.5 : 1);
    if (this.cooldown <= 0) {
      this.spawn(storm ? 'geode' : (this.completed % 2 === 0 ? 'geode' : 'pod'), anchor);
    }
  }

  reset() {
    this.active = null;
    this.cooldown = 32;
    this.completed = 0;
    this.geodeGroup.visible = false;
    this.podGroup.visible = false;
    this.stormCrystalGroup.visible = false;
    this.burstRing.visible = false;
    this._burstT = -1;
  }
}
