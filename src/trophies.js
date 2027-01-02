// Kestrel Observation Bay Expedition Trophy & Relic Pedestal: a diegetic 3D
// showcase that visibly evolves as the player conquers major milestones across
// Serath, orbit, and the Sky Run arcade.
import * as THREE from 'three';
import { TROPHY_POS } from './worldData.js';

export const TROPHY_SPECS = [
  { id: 'vespera', name: 'Vespera Moonlet', color: 0xffa6e6, check: (c) => c.milestones.has('vespera') },
  { id: 'halcyon', name: 'Comet Halcyon', color: 0x8ef4ff, check: (c) => c.milestones.has('halcyon') },
  { id: 'overlord', name: 'Overlord Crown', color: 0xffc94d, check: (c) => c.milestones.has('overlord') },
  { id: 'acePilot', name: 'Belt Ace Wing', color: 0xff5470, check: (c) => c.milestones.has('acePilot') },
  { id: 'phaseRift', name: 'Phase Prism', color: 0xd49bff, check: (c) => (c.phaseRifts?.size || 0) > 0 || c.milestones.has('phaseRift') },
  { id: 'anomaly', name: 'Astral Spire', color: 0x7ef6ff, check: (c) => (c.anomalies?.size || 0) > 0 || c.milestones.has('anomalyHunter') },
  { id: 'skyRail', name: 'Rail Crest', color: 0x7fffe0, check: (c) => (c.skyRails?.size || 0) > 0 || c.milestones.has('skyRail') },
  { id: 'skyIsland', name: 'Aether Crown', color: 0xffe488, check: (c) => (c.skyIslands?.size || 0) > 0 || c.milestones.has('aetherWalker') },
  { id: 'choirVault', name: 'Choir Key', color: 0xff9a42, check: (c) => (c.choirVaults?.size || 0) > 0 || c.milestones.has('vaultMaster') },
  { id: 'glimmerBond', name: 'Glimmer Crest', color: 0xffd25e, check: (c) => Boolean(c.companion?.bonded) || c.milestones.has('glimmerBond') },
  { id: 'finale', name: 'Harmonic Dawn', color: 0x7fe3c8, check: (c) => Boolean(c.finaleCompleted) },
  { id: 'arcade', name: 'Sky Run Crest', color: 0xffdf7a, check: (c) => c.milestones.has('arcade') },
];

function makeRelicMesh(id, colorHex) {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.9 });
  const wireMat = new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true, transparent: true, opacity: 0.35 });

  if (id === 'vespera') {
    const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.11, 0), mat);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.014, 6, 20), wireMat);
    ring.rotation.set(1.15, 0.3, 0);
    g.add(core, ring);
  } else if (id === 'halcyon') {
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.1, 0), mat);
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.24, 8, 1, true), wireMat);
    tail.position.set(0.11, 0.06, 0);
    tail.rotation.z = -1.1;
    g.add(core, tail);
  } else if (id === 'overlord') {
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), mat);
    const crown = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.02, 6, 6), mat);
    crown.rotation.x = Math.PI / 2;
    crown.position.y = 0.09;
    g.add(core, crown);
  } else if (id === 'acePilot') {
    const body = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.22, 4), mat);
    body.rotation.x = Math.PI / 2;
    const wing = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.02, 0.09), mat);
    wing.position.z = -0.02;
    g.add(body, wing);
  } else if (id === 'phaseRift') {
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.095, 0), mat);
    core.scale.set(0.85, 1.35, 0.85);
    const outer = new THREE.Mesh(new THREE.TorusGeometry(0.155, 0.014, 6, 8), mat);
    const inner = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.011, 6, 8), wireMat);
    inner.rotation.y = Math.PI / 2;
    g.add(core, outer, inner);
  } else if (id === 'anomaly') {
    const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.085, 0), mat);
    const lens = new THREE.Mesh(new THREE.TorusGeometry(0.155, 0.014, 6, 20), mat);
    lens.rotation.x = Math.PI * 0.35;
    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.01, 6, 16), wireMat);
    halo.rotation.y = Math.PI * 0.5;
    g.add(core, lens, halo);
  } else if (id === 'skyRail') {
    const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.08, 0), mat);
    gem.scale.set(0.75, 1.35, 0.75);
    const arcA = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.013, 6, 16, Math.PI), mat);
    arcA.rotation.set(0.35, 0.25, 0);
    const arcB = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.011, 6, 16, Math.PI), wireMat);
    arcB.rotation.set(-0.35, Math.PI + 0.25, 0);
    g.add(gem, arcA, arcB);
  } else if (id === 'skyIsland') {
    const spire = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.22, 6), mat);
    spire.rotation.x = Math.PI;
    spire.position.y = -0.02;
    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.014, 6, 18), mat);
    halo.rotation.x = Math.PI / 2;
    halo.position.y = 0.04;
    const crown = new THREE.Mesh(new THREE.OctahedronGeometry(0.055, 0), wireMat);
    crown.position.y = 0.12;
    g.add(spire, halo, crown);
  } else if (id === 'choirVault') {
    const key = new THREE.Mesh(new THREE.OctahedronGeometry(0.095, 0), mat);
    key.scale.set(0.75, 1.55, 0.75);
    const ringA = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.014, 6, 6), mat);
    const ringB = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.011, 6, 6), wireMat);
    ringB.rotation.x = Math.PI / 2;
    g.add(key, ringA, ringB);
  } else if (id === 'glimmerBond') {
    const head = new THREE.Mesh(new THREE.OctahedronGeometry(0.085, 0), mat);
    const earL = new THREE.Mesh(new THREE.ConeGeometry(0.036, 0.12, 4), mat);
    earL.position.set(-0.055, 0.09, 0);
    earL.rotation.z = 0.25;
    const earR = new THREE.Mesh(new THREE.ConeGeometry(0.036, 0.12, 4), mat);
    earR.position.set(0.055, 0.09, 0);
    earR.rotation.z = -0.25;
    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.155, 0.013, 6, 18), wireMat);
    halo.rotation.x = Math.PI / 2.2;
    g.add(head, earL, earR, halo);
  } else if (id === 'finale') {
    const orb = new THREE.Mesh(new THREE.IcosahedronGeometry(0.09, 1), mat);
    const r1 = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.014, 6, 20), mat);
    const r2 = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.014, 6, 20), wireMat);
    r2.rotation.y = Math.PI / 2;
    g.add(orb, r1, r2);
  } else {
    // arcade Sky Run crest
    const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.12, 0), mat);
    star.scale.set(1.3, 0.85, 0.5);
    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.015, 6, 18), wireMat);
    g.add(star, halo);
  }
  g.traverse((o) => o.layers.set(1));
  return g;
}

export class TrophyPedestal {
  constructor(scene, { mats, lights = null, light = null } = {}) {
    this.group = new THREE.Group();
    this.group.position.set(TROPHY_POS.x, TROPHY_POS.y, TROPHY_POS.z);

    const bodyMat = mats?.panelDark || new THREE.MeshBasicMaterial({ color: 0x262135 });
    const trimMat = mats?.ledge || new THREE.MeshBasicMaterial({ color: 0x453d5c });
    const frameMat = mats?.frame || new THREE.MeshBasicMaterial({ color: 0x62587a });

    // Stepped sculpted plinth
    const base = new THREE.Mesh(new THREE.BoxGeometry(2.55, 0.16, 0.88), bodyMat);
    base.position.set(0, 0.08, 0);
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.78, 0.72), bodyMat);
    body.position.set(0, 0.55, 0);
    const top = new THREE.Mesh(new THREE.BoxGeometry(2.45, 0.08, 0.78), trimMat);
    top.position.set(0, 0.98, 0);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.05, 0.05), frameMat);
    rail.position.set(0, 0.92, -0.37);
    // Sculpted plinth with illuminated front rim trim & 6 holographic projector cones
    const trimGlow = new THREE.Mesh(
      new THREE.BoxGeometry(2.38, 0.035, 0.035),
      new THREE.MeshBasicMaterial({ color: 0x8ef4ff }),
    );
    trimGlow.position.set(0, 0.97, -0.39);
    trimGlow.layers.set(1);
    this.group.add(base, body, top, rail, trimGlow);

    // 6 relic sockets + translucent holographic projector cones + miniature animated sculptures
    const padGeo = new THREE.CylinderGeometry(0.12, 0.14, 0.05, 12);
    const ringGeo = new THREE.TorusGeometry(0.14, 0.014, 6, 18);
    const coneGeo = new THREE.ConeGeometry(0.17, 0.44, 12, 1, true);
    coneGeo.rotateX(Math.PI);
    this.slots = TROPHY_SPECS.map((spec, i) => {
      const lx = -1.1 + (i / Math.max(1, TROPHY_SPECS.length - 1)) * 2.2;
      const pad = new THREE.Mesh(padGeo, frameMat);
      pad.position.set(lx, 1.045, 0);
      const ringMat = new THREE.MeshBasicMaterial({ color: 0x4a4263, transparent: true, opacity: 0.45 });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(lx, 1.08, 0);
      ring.layers.set(1);

      const coneMat = new THREE.MeshBasicMaterial({
        color: spec.color, transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide,
      });
      const cone = new THREE.Mesh(coneGeo, coneMat);
      cone.position.set(lx, 1.3, 0);
      cone.layers.set(1);
      cone.visible = false;

      const relic = makeRelicMesh(spec.id, spec.color);
      relic.position.set(lx, 1.38, 0);
      relic.visible = false;
      this.group.add(pad, ring, cone, relic);
      return { ...spec, lx, ringMat, cone, relic, unlocked: false };
    });

    if (light) {
      this.light = light;
      this.light.intensity = 2.2;
    } else if (lights) {
      this.light = new THREE.PointLight(0x8ef4ff, 2.2, 4.8, 2);
      this.light.position.set(TROPHY_POS.x, 1.85, TROPHY_POS.z - 0.6);
      lights.add(this.light);
    }

    scene?.add(this.group);
    this.obstacle = {
      x0: TROPHY_POS.x - 1.35,
      x1: TROPHY_POS.x + 1.35,
      z0: TROPHY_POS.z - 0.55,
      z1: TROPHY_POS.z + 0.65,
      y0: -0.5,
      y1: 5.2,
    };
    this.unlockedCount = 0;
  }

  sync(codex) {
    if (!codex) return 0;
    let count = 0;
    for (const s of this.slots) {
      const on = Boolean(s.check(codex));
      s.unlocked = on;
      s.relic.visible = on;
      if (s.cone) s.cone.visible = on;
      s.ringMat.color.setHex(on ? s.color : 0x4a4263);
      s.ringMat.opacity = on ? 0.9 : 0.38;
      if (on) count++;
    }
    this.unlockedCount = count;
    if (this.light) this.light.intensity = 1.6 + count * 0.65;
    return count;
  }

  summary() {
    const names = this.slots.filter((s) => s.unlocked).map((s) => s.name);
    if (!names.length) return `0/${this.slots.length} Expedition Relics lit — explore Vespera Shard, Comet Halcyon, Sovereign Vault, Raiders, Phase Rifts, Aurora & Sky Run!`;
    return `${names.length}/${this.slots.length} Relics lit: ${names.join(' · ')}`;
  }

  update(dt, t, visible = true) {
    this.group.visible = visible;
    if (!visible) return;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (!s.unlocked) continue;
      s.relic.position.y = 1.38 + Math.sin(t * 2.1 + i * 1.1) * 0.045;
      s.relic.rotation.y = t * 0.9 + i * 0.7;
    }
  }
}
