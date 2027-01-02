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
  { id: 'colossus', name: 'Titan Crest', color: 0xff5c72, check: (c) => (c.colossusKills || 0) > 0 || c.milestones.has('colossusSlayer') },
  { id: 'dreadnought', name: 'Dreadnought Core', color: 0x6ef3ff, check: (c) => (c.dreadnoughts?.size || 0) > 0 || c.milestones.has('dreadnoughtSlayer') },
  { id: 'crucible', name: 'Crucible Crown', color: 0xff9a42, check: (c) => (c.crucible?.bestWave || 0) >= 3 || c.milestones.has('crucibleChampion') },
  { id: 'fleet', name: 'Admiral Astrolabe', color: 0x6ff0b4, check: (c) => (c.fleet?.completedCount || 0) >= 3 || c.milestones.has('fleetAdmiral') },
  { id: 'convoy', name: 'Convoy Crest', color: 0xffd452, check: (c) => (c.convoyBreaches || 0) > 0 || c.milestones.has('convoyRaider') },
  { id: 'sanctum', name: 'Equinox Prism', color: 0xd49bff, check: (c) => (c.phaseSanctums?.size || 0) > 0 || c.milestones.has('phaseSanctum') },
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
  } else if (id === 'colossus') {
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.09, 0), mat);
    const hornL = new THREE.Mesh(new THREE.ConeGeometry(0.032, 0.14, 5), mat);
    hornL.position.set(-0.08, 0.08, 0);
    hornL.rotation.z = 0.35;
    const hornR = new THREE.Mesh(new THREE.ConeGeometry(0.032, 0.14, 5), mat);
    hornR.position.set(0.08, 0.08, 0);
    hornR.rotation.z = -0.35;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.145, 0.014, 6, 16), wireMat);
    ring.rotation.x = Math.PI / 2;
    g.add(core, hornL, hornR, ring);
  } else if (id === 'dreadnought') {
    const spine = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.24), mat);
    const prowL = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.045, 0.2), mat);
    prowL.position.set(-0.075, 0, 0.02);
    const prowR = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.045, 0.2), mat);
    prowR.position.set(0.075, 0, 0.02);
    const dome = new THREE.Mesh(new THREE.IcosahedronGeometry(0.15, 0), wireMat);
    g.add(spine, prowL, prowR, dome);
  } else if (id === 'crucible') {
    const obelisk = new THREE.Mesh(new THREE.OctahedronGeometry(0.085, 0), mat);
    obelisk.scale.set(0.85, 1.5, 0.85);
    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.015, 6, 8), mat);
    halo.rotation.x = Math.PI / 2;
    const crown = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.011, 6, 6), wireMat);
    crown.position.y = 0.09;
    crown.rotation.x = Math.PI / 2;
    g.add(obelisk, halo, crown);
  } else if (id === 'fleet') {
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.065, 0), mat);
    const ring1 = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.013, 6, 20), mat);
    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(0.125, 0.011, 6, 18), wireMat);
    ring2.rotation.set(Math.PI / 3, Math.PI / 4, 0);
    const ring3 = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.01, 6, 16), wireMat);
    ring3.rotation.set(-Math.PI / 3, -Math.PI / 4, 0);
    g.add(core, ring1, ring2, ring3);
  } else if (id === 'convoy') {
    const hull = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.075, 0.24), mat);
    const wingL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.04, 0.14), wireMat);
    wingL.position.set(-0.095, 0, 0.02);
    const wingR = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.04, 0.14), wireMat);
    wingR.position.set(0.095, 0, 0.02);
    const lock = new THREE.Mesh(new THREE.OctahedronGeometry(0.055, 0), mat);
    lock.position.y = 0.085;
    g.add(hull, wingL, wingR, lock);
  } else if (id === 'sanctum') {
    const spireTop = new THREE.Mesh(new THREE.ConeGeometry(0.085, 0.15, 6), mat);
    spireTop.position.y = 0.075;
    const spireBot = new THREE.Mesh(new THREE.ConeGeometry(0.085, 0.15, 6), wireMat);
    spireBot.rotation.x = Math.PI;
    spireBot.position.y = -0.075;
    const eqRing = new THREE.Mesh(new THREE.TorusGeometry(0.145, 0.014, 6, 18), mat);
    eqRing.rotation.x = Math.PI / 2;
    g.add(spireTop, spireBot, eqRing);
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
    const base = new THREE.Mesh(new THREE.BoxGeometry(2.75, 0.16, 0.88), bodyMat);
    base.position.set(0, 0.08, 0);
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.55, 0.78, 0.72), bodyMat);
    body.position.set(0, 0.55, 0);
    const top = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.08, 0.78), trimMat);
    top.position.set(0, 0.98, 0);
    const riser = new THREE.Mesh(new THREE.BoxGeometry(2.58, 0.12, 0.34), bodyMat);
    riser.position.set(0, 1.08, 0.18);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.05, 0.05), frameMat);
    rail.position.set(0, 0.92, -0.37);
    // Sculpted plinth with illuminated front rim trim & 2-row stepped holographic gallery
    const trimGlow = new THREE.Mesh(
      new THREE.BoxGeometry(2.58, 0.035, 0.035),
      new THREE.MeshBasicMaterial({ color: 0x8ef4ff }),
    );
    trimGlow.position.set(0, 0.97, -0.39);
    trimGlow.layers.set(1);
    this.group.add(base, body, top, riser, rail, trimGlow);

    // Staggered 2-row stepped relic gallery (front row + elevated rear row, zero socket overlap)
    const padGeo = new THREE.CylinderGeometry(0.11, 0.13, 0.05, 12);
    const ringGeo = new THREE.TorusGeometry(0.13, 0.014, 6, 18);
    const coneGeo = new THREE.ConeGeometry(0.15, 0.40, 12, 1, true);
    coneGeo.rotateX(Math.PI);
    const rowSize = Math.ceil(TROPHY_SPECS.length / 2);
    this.slots = TROPHY_SPECS.map((spec, i) => {
      const rear = i >= rowSize;
      const col = rear ? i - rowSize : i;
      const colsInRow = rear ? Math.max(1, TROPHY_SPECS.length - rowSize) : rowSize;
      const span = 2.36;
      const lx = colsInRow <= 1 ? 0 : -span * 0.5 + (col / (colsInRow - 1)) * span;
      const lz = rear ? 0.18 : -0.18;
      const baseY = rear ? 1.165 : 1.045;
      const pad = new THREE.Mesh(padGeo, frameMat);
      pad.position.set(lx, baseY, lz);
      const ringMat = new THREE.MeshBasicMaterial({ color: 0x4a4263, transparent: true, opacity: 0.45 });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(lx, baseY + 0.035, lz);
      ring.layers.set(1);

      const coneMat = new THREE.MeshBasicMaterial({
        color: spec.color, transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide,
      });
      const cone = new THREE.Mesh(coneGeo, coneMat);
      cone.position.set(lx, baseY + 0.255, lz);
      cone.layers.set(1);
      cone.visible = false;

      const relic = makeRelicMesh(spec.id, spec.color);
      relic.position.set(lx, baseY + 0.335, lz);
      relic.visible = false;
      this.group.add(pad, ring, cone, relic);
      return { ...spec, lx, lz, baseY, ringMat, cone, relic, unlocked: false };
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
      s.relic.position.y = (s.baseY ?? 1.045) + 0.335 + Math.sin(t * 2.1 + i * 1.1) * 0.045;
      s.relic.rotation.y = t * 0.9 + i * 0.7;
    }
  }
}
