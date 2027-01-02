// No Man's Sky-inspired Floating Harmonic Aether Sky-Islands on Serath:
// Three monumental floating crystal-basalt monoliths hovering 26-34 m above
// Serath's open plains, each paired with a zero-collision ground Ascension
// Updraft Column, walkable stone summit deck, orbital Choir halo rings, and
// an interactive Aether Relic Beacon that lights the 10th Kestrel Trophy Relic.
import * as THREE from 'three';
import { Builder } from './builder.js';
import { clamp } from './util.js';
import { SKY_ISLAND_SITES } from './worldData.js';

export { SKY_ISLAND_SITES };

export const AETHER_UPDRAFT_RADIUS = 5.4;
export const AETHER_UPDRAFT_VY = 18.5;
const COL_CLAIMED = 0x7fffe0;
const COL_GOLD = 0xffe488;
const MOTE_PER_ISLAND = 12;

export class SkyIslandNetwork {
  constructor(scene, { mats = null, ground = () => 0 } = {}) {
    this.ground = ground;
    this.group = new THREE.Group();
    this.obstacles = [];
    this.islands = [];
    this._liftCool = 0;
    this._burstAge = -1;
    this._tmpMat = new THREE.Matrix4();
    this._tmpPos = new THREE.Vector3();
    this._tmpScale = new THREE.Vector3(1, 1, 1);
    this._tmpQuat = new THREE.Quaternion();

    const b = new Builder();
    const darkMat = mats?.shipHullDark || mats?.hullDark || new THREE.MeshBasicMaterial({ color: 0x241c2e });
    const rockMat = mats?.rock || mats?.hull || new THREE.MeshBasicMaterial({ color: 0x56466b });
    const hullMat = mats?.hull || new THREE.MeshBasicMaterial({ color: 0xe6e0f0 });
    const frameMat = mats?.frame || new THREE.MeshBasicMaterial({ color: 0x62587a });

    const haloGeo = new THREE.TorusGeometry(11.4, 0.24, 6, 36);
    haloGeo.rotateX(Math.PI / 2);
    const crownGeo = new THREE.TorusGeometry(2.15, 0.08, 6, 24);
    const coreGeo = new THREE.OctahedronGeometry(0.88, 0);
    const padRingGeo = new THREE.TorusGeometry(AETHER_UPDRAFT_RADIUS * 0.9, 0.12, 6, 28);
    padRingGeo.rotateX(Math.PI / 2);

    const moteColors = [];
    for (let i = 0; i < SKY_ISLAND_SITES.length; i++) {
      const site = SKY_ISLAND_SITES[i];
      const gy = ground(site.x, site.z);
      const deckY = gy + site.alt;
      const r = site.deckRadius || 9.0;

      // Sculpted floating basalt monolith: inverted spire cone + stepped summit plateau + 4 crystal rune pillars
      const cone = new THREE.ConeGeometry(r * 0.96, 13.5, 8);
      cone.rotateX(Math.PI);
      cone.translate(site.x, deckY - 7.35, site.z);
      b.add(cone, rockMat);

      b.cyl(r * 0.98, r * 0.88, 1.2, 8, darkMat, site.x, deckY - 0.6, site.z);
      b.cyl(r * 0.84, r * 0.88, 0.26, 8, hullMat, site.x, deckY + 0.08, site.z);
      // Central altar pedestal for the Aether Relic Beacon
      b.cyl(1.6, 2.1, 0.55, 6, frameMat, site.x, deckY + 0.42, site.z);
      for (let p = 0; p < 4; p++) {
        const a = (p / 4) * Math.PI * 2 + Math.PI / 4;
        const px = site.x + Math.cos(a) * (r * 0.72);
        const pz = site.z + Math.sin(a) * (r * 0.72);
        b.box(0.58, 2.8, 0.58, darkMat, px, deckY + 1.45, pz, { rotY: -a, rotZ: 0.12 });
      }

      // Walkable floating deck obstacle (y0..y1 sits high in the air: zero ground obstruction!)
      const deckObstacle = {
        x: site.x,
        z: site.z,
        r: r * 0.95,
        y0: deckY - 2.6,
        y1: deckY + 0.22,
        zone: 'outdoors',
        surface: 'deck',
      };
      this.obstacles.push(deckObstacle);

      // Layer-1 dynamic emissive rig (orbital halo, summit beacon crystal, updraft beam & ground pad ring)
      const ringMat = new THREE.MeshBasicMaterial({
        color: site.hex, transparent: true, opacity: 0.85, fog: false,
      });
      const accentMat = new THREE.MeshBasicMaterial({
        color: site.accentHex, transparent: true, opacity: 0.76, fog: false,
      });
      const beamMat = new THREE.MeshBasicMaterial({
        color: site.hex, transparent: true, opacity: 0.16, side: THREE.DoubleSide,
        depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      });

      const halo = new THREE.Mesh(haloGeo, ringMat);
      halo.position.set(site.x, deckY - 1.2, site.z);
      halo.layers.set(1);

      const beaconGroup = new THREE.Group();
      beaconGroup.position.set(site.x, deckY + 2.3, site.z);
      const crystal = new THREE.Mesh(coreGeo, ringMat);
      crystal.scale.set(0.76, 1.5, 0.76);
      const crownA = new THREE.Mesh(crownGeo, accentMat);
      const crownB = new THREE.Mesh(crownGeo, ringMat);
      crownB.rotation.y = Math.PI / 2;
      beaconGroup.add(crystal, crownA, crownB);
      beaconGroup.traverse((o) => o.layers.set(1));

      // Ground-to-island Ascension Updraft Column (soft translucent rising beam + surface vortex ring)
      // Placed at the outer lip (x + r + 2.2) so rising straight up delivers the player smoothly beside the deck lip!
      const updraftX = site.x + r + 1.8;
      const updraftZ = site.z;
      const updraftGy = ground(updraftX, updraftZ);
      const colH = Math.max(18, deckY - updraftGy + 5.5);
      const updraftCol = new THREE.Mesh(
        new THREE.CylinderGeometry(1.8, 3.6, colH, 12, 1, true),
        beamMat,
      );
      updraftCol.position.set(updraftX, updraftGy + colH * 0.5, updraftZ);
      updraftCol.layers.set(1);

      const groundRing = new THREE.Mesh(padRingGeo, accentMat);
      groundRing.position.set(updraftX, updraftGy + 0.18, updraftZ);
      groundRing.layers.set(1);

      // Sky-beacon spire above summit (brightens when claimed)
      const skyBeamMat = new THREE.MeshBasicMaterial({
        color: site.hex, transparent: true, opacity: 0.12, side: THREE.DoubleSide,
        depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      });
      const skyBeam = new THREE.Mesh(
        new THREE.CylinderGeometry(0.28, 1.05, 56, 10, 1, true),
        skyBeamMat,
      );
      skyBeam.position.set(site.x, deckY + 29, site.z);
      skyBeam.layers.set(1);

      this.group.add(halo, beaconGroup, updraftCol, groundRing, skyBeam);

      for (let m = 0; m < MOTE_PER_ISLAND; m++) moteColors.push(new THREE.Color(site.hex));

      this.islands.push({
        ...site,
        gy,
        deckY,
        deckRadius: r,
        deckObstacle,
        interactPos: new THREE.Vector3(site.x, deckY + 2.0, site.z),
        landingPos: new THREE.Vector3(site.x + r * 0.45, deckY + 0.35, site.z),
        updraftPos: new THREE.Vector3(updraftX, updraftGy, updraftZ),
        updraftTopY: deckY + 5.5,
        halo,
        beaconGroup,
        crystal,
        crownA,
        crownB,
        groundRing,
        ringMat,
        accentMat,
        beamMat,
        skyBeamMat,
        claimed: false,
      });
    }

    b.finish(this.group);

    // Pooled rising energy motes across all 3 updraft columns (1 draw call total)
    const totalMotes = this.islands.length * MOTE_PER_ISLAND;
    this.moteMesh = new THREE.InstancedMesh(
      new THREE.OctahedronGeometry(0.22, 0),
      new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }),
      totalMotes,
    );
    this.moteMesh.layers.set(1);
    this.moteMesh.frustumCulled = false;
    for (let i = 0; i < totalMotes; i++) this.moteMesh.setColorAt(i, moteColors[i]);
    if (this.moteMesh.instanceColor) this.moteMesh.instanceColor.needsUpdate = true;
    this.group.add(this.moteMesh);

    // Celebratory harmonic claim shockwave ring
    const burstGeo = new THREE.RingGeometry(0.76, 1.0, 40);
    burstGeo.rotateX(-Math.PI / 2);
    this.burstMat = new THREE.MeshBasicMaterial({
      color: COL_GOLD, transparent: true, opacity: 0, side: THREE.DoubleSide,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    });
    this.burstRing = new THREE.Mesh(burstGeo, this.burstMat);
    this.burstRing.layers.set(1);
    this.burstRing.visible = false;
    this.group.add(this.burstRing);

    scene?.add(this.group);
  }

  get claimedCount() {
    let n = 0;
    for (const isl of this.islands) if (isl.claimed) n++;
    return n;
  }

  // Idempotent Codex sync: sets every island's claimed illumination with zero fanfare.
  syncClaimed(ids) {
    const set = ids instanceof Set ? ids : new Set(Array.isArray(ids) ? ids : []);
    for (const isl of this.islands) {
      const on = set.has(isl.id);
      isl.claimed = on;
      isl.ringMat.color.setHex(on ? COL_CLAIMED : isl.hex);
      isl.accentMat.color.setHex(on ? COL_GOLD : isl.accentHex);
      isl.beamMat.color.setHex(on ? COL_CLAIMED : isl.hex);
      isl.skyBeamMat.color.setHex(on ? COL_GOLD : isl.hex);
      isl.skyBeamMat.opacity = on ? 0.28 : 0.12;
    }
  }

  // Claim an Aether Relic Beacon atop a floating sky-island.
  claim(islandOrId) {
    const isl = typeof islandOrId === 'string'
      ? this.islands.find((o) => o.id === islandOrId)
      : islandOrId;
    if (!isl) return null;
    const first = !isl.claimed;
    isl.claimed = true;
    isl.ringMat.color.setHex(COL_CLAIMED);
    isl.accentMat.color.setHex(COL_GOLD);
    isl.beamMat.color.setHex(COL_CLAIMED);
    isl.skyBeamMat.color.setHex(COL_GOLD);
    isl.skyBeamMat.opacity = 0.28;
    this.burstRing.position.set(isl.x, isl.deckY + 0.5, isl.z);
    this.burstRing.scale.setScalar(1);
    this.burstRing.visible = true;
    this.burstMat.opacity = 0.92;
    this._burstAge = 0;
    return { island: isl, first, reward: isl.reward };
  }

  update(dt, t, { visible = true, controls = null, sound = null, onUpdraft = null } = {}) {
    this.group.visible = visible;
    if (!visible) return;
    if (this._liftCool > 0) this._liftCool = Math.max(0, this._liftCool - dt);

    let moteIdx = 0;
    for (let i = 0; i < this.islands.length; i++) {
      const isl = this.islands[i];
      isl.halo.rotation.z = t * (isl.claimed ? 0.52 : 0.28) + i;
      isl.crystal.rotation.y = t * 1.15 + i;
      isl.crystal.position.y = Math.sin(t * 2.2 + i) * 0.18;
      isl.crownA.rotation.x = t * 0.9 + i;
      isl.crownA.rotation.y = t * 0.6;
      isl.crownB.rotation.z = -t * 1.1;
      isl.groundRing.rotation.z = t * 0.75;

      // Animate rising updraft motes
      const span = Math.max(16, isl.updraftTopY - isl.updraftPos.y);
      for (let m = 0; m < MOTE_PER_ISLAND; m++) {
        const phase = ((t * 0.34 + m / MOTE_PER_ISLAND + i * 0.23) % 1);
        const ang = phase * Math.PI * 5 + m * 1.3;
        const rad = 1.6 + (1 - phase) * 2.2;
        this._tmpPos.set(
          isl.updraftPos.x + Math.cos(ang) * rad,
          isl.updraftPos.y + phase * span,
          isl.updraftPos.z + Math.sin(ang) * rad,
        );
        const s = Math.sin(phase * Math.PI) * 1.15;
        this._tmpScale.setScalar(Math.max(0.05, s));
        this._tmpMat.compose(this._tmpPos, this._tmpQuat, this._tmpScale);
        this.moteMesh.setMatrixAt(moteIdx++, this._tmpMat);
      }

      // Check Exo-Suit Ascension Updraft lift
      if (dt > 0 && controls?.mode === 'walk' && controls.pos) {
        const dx = controls.pos.x - isl.updraftPos.x;
        const dz = controls.pos.z - isl.updraftPos.z;
        const hd = Math.hypot(dx, dz);
        if (hd <= AETHER_UPDRAFT_RADIUS && controls.pos.y >= isl.updraftPos.y - 2 && controls.pos.y <= isl.updraftTopY) {
          controls.vy = Math.max(controls.vy || 0, AETHER_UPDRAFT_VY);
          controls.grounded = false;
          controls.jetFlight = true;
          controls.jetFuel = Math.min(1, (controls.jetFuel ?? 0) + dt * 0.65);
          // Gently steer player inward toward island summit deck once clearing the rim
          if (controls.pos.y >= isl.deckY - 2 && controls.vel) {
            const toX = isl.x - controls.pos.x;
            const toZ = isl.z - controls.pos.z;
            const toD = Math.hypot(toX, toZ) || 1;
            controls.vel.x += (toX / toD) * 14 * dt;
            controls.vel.z += (toZ / toD) * 14 * dt;
          }
          if (this._liftCool <= 0) {
            this._liftCool = 1.6;
            controls.addParkourFlow?.('AETHER UPDRAFT');
            sound?.play?.('aetherLift', { at: isl.updraftPos, ref: 30, gain: 0.85 });
            onUpdraft?.(isl);
          }
        }
      }
    }
    this.moteMesh.instanceMatrix.needsUpdate = true;

    if (this._burstAge >= 0 && dt > 0) {
      this._burstAge += dt;
      const u = clamp(this._burstAge / 0.95, 0, 1);
      const ease = 1 - Math.pow(1 - u, 3);
      this.burstRing.scale.setScalar(1 + ease * 24);
      this.burstMat.opacity = (1 - u) * (1 - u) * 0.92;
      if (u >= 1) {
        this._burstAge = -1;
        this.burstRing.visible = false;
      }
    }
  }

  reset() {
    this._liftCool = 0;
    this._burstAge = -1;
    this.burstRing.visible = false;
    this.syncClaimed(null);
  }

  dispose() {
    this.group.traverse((o) => {
      if (o.isMesh) {
        o.geometry?.dispose?.();
        o.material?.dispose?.();
      }
    });
    this.group.parent?.remove(this.group);
  }
}
