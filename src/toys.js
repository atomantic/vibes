import * as THREE from 'three';
import { clamp, damp } from './util.js';
import { ORBIT } from './worldData.js';
import { ROOM } from './room.js';
import { circuitMedal } from './circuitMedal.js';

// =============================================================================
// 1. HARMONIC GRAV-ORB TOY & FLOATING HOLO-HOOPS (Kestrel Bay, Shearwater Concourse & Mining Camp 04)
// =============================================================================
export class GravOrbSystem {
  constructor(scene, starshipInterior, { onBounce = () => {}, onScore = () => {}, camp = null, groundHeight = null } = {}) {
    this.onBounce = onBounce;
    this.onScore = onScore;
    this.orbs = [];

    const starshipParent = starshipInterior || new THREE.Group();
    this._starshipParent = starshipParent;
    const specs = [
      {
        id: 'orb-bay',
        realm: 'surface',
        parent: scene,
        zone: 'bay',
        home: new THREE.Vector3(-1.2, 0.6, 1.2),
        bounds: { x0: -ROOM.W / 2 + 0.6, x1: ROOM.W / 2 - 0.6, z0: -ROOM.D / 2 + 1.5, z1: ROOM.D / 2 - 0.6, y0: 0.34, y1: ROOM.H - 0.5 },
        hoop: new THREE.Vector3(-4.6, 2.55, -2.2),
        hoopRotY: Math.PI * 0.25,
        color: 0x8ef4ff,
      },
      {
        id: 'orb-concourse',
        realm: 'aboard',
        parent: starshipParent,
        zone: 'concourse',
        offset: new THREE.Vector3(ORBIT.x, ORBIT.y, ORBIT.z),
        home: new THREE.Vector3(-0.6, 0.55, 0.2),
        bounds: { x0: -6.4, x1: 6.4, z0: -3.4, z1: 3.1, y0: 0.34, y1: 4.1 },
        hoop: new THREE.Vector3(3.6, 2.35, -1.6),
        hoopRotY: -Math.PI * 0.25,
        color: 0xffa6e6,
      },
    ];

    // Mining Camp 04: a third low-G Striker on the clear apron just west of the
    // deep-core rig — kept clear of every camp blocker and the dome, so the orb
    // can bounce inside the box without clipping through the camp's equipment.
    if (camp && typeof groundHeight === 'function') {
      const gy = groundHeight(camp.x, camp.z);
      specs.push({
        id: 'orb-camp',
        realm: 'surface',
        parent: scene,
        zone: 'camp',
        home: new THREE.Vector3(camp.x - 6.6, gy + 0.55, camp.z - 5.2),
        bounds: { x0: camp.x - 9.2, x1: camp.x - 3.5, z0: camp.z - 9.2, z1: camp.z - 2.5, y0: gy + 0.32, y1: gy + 3.4 },
        hoop: new THREE.Vector3(camp.x - 8.4, gy + 2.35, camp.z - 7.6),
        hoopRotY: Math.PI * 0.4,
        color: 0xffd27a,
      });
    }

    const orbGeo = new THREE.IcosahedronGeometry(0.32, 1);
    const wireMat = new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true, transparent: true, opacity: 0.45 });
    const hoopGeo = new THREE.TorusGeometry(0.95, 0.06, 8, 28);
    const burstGeo = new THREE.RingGeometry(0.6, 1.05, 24);

    for (const s of specs) {
      const group = new THREE.Group();
      const coreMat = new THREE.MeshBasicMaterial({ color: s.color, transparent: true, opacity: 0.88 });
      const ball = new THREE.Mesh(orbGeo, coreMat);
      const wire = new THREE.Mesh(orbGeo, wireMat);
      wire.scale.setScalar(1.06);
      const equator = new THREE.Mesh(
        new THREE.TorusGeometry(0.38, 0.025, 6, 20),
        new THREE.MeshBasicMaterial({ color: 0xffe69c, transparent: true, opacity: 0.85 }),
      );
      group.add(ball, wire, equator);
      group.position.copy(s.home);
      group.traverse((o) => o.layers.set(1));
      s.parent.add(group);

      // Floating holographic scoring hoop
      const hoopMat = new THREE.MeshBasicMaterial({ color: 0x7fe3c8, transparent: true, opacity: 0.72, side: THREE.DoubleSide });
      const hoopMesh = new THREE.Mesh(hoopGeo, hoopMat);
      hoopMesh.position.copy(s.hoop);
      hoopMesh.rotation.y = s.hoopRotY;
      hoopMesh.layers.set(1);
      s.parent.add(hoopMesh);

      const burstMat = new THREE.MeshBasicMaterial({ color: 0xffe69c, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false });
      const burstMesh = new THREE.Mesh(burstGeo, burstMat);
      burstMesh.position.copy(s.hoop);
      burstMesh.rotation.y = s.hoopRotY;
      burstMesh.layers.set(1);
      burstMesh.visible = false;
      s.parent.add(burstMesh);

      this.orbs.push({
        ...s,
        group,
        coreMat,
        equator,
        hoopMesh,
        hoopMat,
        burstMesh,
        burstMat,
        vel: new THREE.Vector3(),
        worldPos: new THREE.Vector3(),
        scoreCooldown: 0,
        flashT: 0,
        prevHoopSide: 0,
        streak: 0,
        calmT: 0,
        goldenT: 0,
      });
    }
    this._syncWorldPositions();
  }

  attachStarshipInterior(interior) {
    if (!interior || this._starshipParent === interior) return;
    for (const o of this.orbs) {
      if (o.realm !== 'aboard') continue;
      interior.add(o.group, o.hoopMesh, o.burstMesh);
      o.parent = interior;
    }
    this._starshipParent = interior;
  }

  _syncWorldPositions() {
    for (const o of this.orbs) {
      if (o.offset) o.worldPos.copy(o.group.position).add(o.offset);
      else o.worldPos.copy(o.group.position);
    }
  }

  kick(id, dirVec, power = 9.2) {
    const o = this.orbs.find((x) => x.id === id);
    if (!o) return false;
    const d = dirVec.clone().normalize();
    o.vel.set(d.x * power, Math.max(4.6, d.y * power + 4.4), d.z * power);
    this.onBounce(o, 1.0);
    return true;
  }

  resetOrb(id) {
    const o = this.orbs.find((x) => x.id === id);
    if (!o) return;
    this._resetOrb(o);
  }

  _resetOrb(o) {
    o.group.position.copy(o.home);
    o.vel.set(0, 2.2, 0);
    o.scoreCooldown = 0;
    o.flashT = 0;
    o.prevHoopSide = 0;
    o.streak = 0;
    o.calmT = 0;
    o.goldenT = 0;
    o.burstMesh.visible = false;
    o.burstMat.opacity = 0;
    o.burstMat.color.setHex(0xffe69c);
    o.hoopMat.color.setHex(0x7fe3c8);
    o.hoopMat.opacity = 0.72;
    o.coreMat.color.setHex(o.color);
    o.equator.material.color.setHex(0xffe69c);
  }

  // Full reset for a fresh expedition: every orb home, unscored, idle.
  resetAll() {
    for (const o of this.orbs) this._resetOrb(o);
  }

  update(dt, t, { aboard, playerPos, playerVel, visibleZones, paused = false }) {
    const grav = -7.2; // playful 0.72G Serath gravity!
    for (const o of this.orbs) {
      const isAboard = o.realm === 'aboard';
      const vis = isAboard ? (aboard && (!visibleZones || visibleZones.has(o.zone))) : !aboard;
      o.group.visible = vis;
      o.hoopMesh.visible = vis;
      if (!vis) { o.burstMesh.visible = false; continue; }
      // Paused / modal open: freeze physics, golden window and streak timers.
      if (paused) continue;

      // Player dribble/bump nudge when walking right into the orb
      const lp = o.offset
        ? new THREE.Vector3(playerPos.x - o.offset.x, playerPos.y - o.offset.y, playerPos.z - o.offset.z)
        : playerPos;
      const dx = o.group.position.x - lp.x;
      const dz = o.group.position.z - lp.z;
      const dy = o.group.position.y - (lp.y + 0.85);
      const dHoriz = Math.hypot(dx, dz);
      if (dHoriz < 0.72 && Math.abs(dy) < 1.15 && dHoriz > 0.001) {
        const push = 4.6 + Math.hypot(playerVel.x, playerVel.z) * 0.65;
        o.vel.x = (dx / dHoriz) * push;
        o.vel.z = (dz / dHoriz) * push;
        o.vel.y = Math.max(o.vel.y, 2.8);
        this.onBounce(o, 0.55);
      }

      // Integrate 0.72G physics
      o.vel.y += grav * dt;
      o.group.position.addScaledVector(o.vel, dt);

      const b = o.bounds;
      let bounced = false;
      if (o.group.position.y < b.y0) {
        o.group.position.y = b.y0;
        if (Math.abs(o.vel.y) > 0.8) { o.vel.y = -o.vel.y * 0.78; bounced = true; }
        else o.vel.y = 0;
        o.vel.x *= Math.exp(-1.1 * dt);
        o.vel.z *= Math.exp(-1.1 * dt);
      } else if (o.group.position.y > b.y1) {
        o.group.position.y = b.y1;
        o.vel.y = -Math.abs(o.vel.y) * 0.75;
        bounced = true;
      }
      if (o.group.position.x < b.x0) { o.group.position.x = b.x0; o.vel.x = Math.abs(o.vel.x) * 0.82; bounced = true; }
      if (o.group.position.x > b.x1) { o.group.position.x = b.x1; o.vel.x = -Math.abs(o.vel.x) * 0.82; bounced = true; }
      if (o.group.position.z < b.z0) { o.group.position.z = b.z0; o.vel.z = Math.abs(o.vel.z) * 0.82; bounced = true; }
      if (o.group.position.z > b.z1) { o.group.position.z = b.z1; o.vel.z = -Math.abs(o.vel.z) * 0.82; bounced = true; }

      if (bounced && o.vel.length() > 1.4) {
        this.onBounce(o, clamp(o.vel.length() / 10, 0.25, 1.0));
      }

      // Gentle spin + subtle idle float bob when nearly still
      const spd = o.vel.length();
      o.group.rotation.y += dt * (1.2 + spd * 0.7);
      o.equator.rotation.x = t * 1.8;

      // Golden bonus window: a broken chain earns one — the next goal scored
      // while the hoop glows gold lands a triple-point golden bonus instead of
      // the usual single goal.
      if (o.goldenT > 0) o.goldenT = Math.max(0, o.goldenT - dt);

      // Streak tracking: a streak survives as long as the orb keeps moving. Once
      // it settles for a bit (and the player goes back to walking), the streak
      // resets — so a "best streak" is a genuinely earned combo, not a reroll.
      if (spd < 1.2) {
        o.calmT += dt;
        if (o.calmT > 1.5 && o.streak > 0) {
          o.streak = 0;
          o.goldenT = 12.0;
        }
      } else {
        o.calmT = 0;
      }

      // Floating hoop bob & goal detection
      const hoopY = o.hoop.y + Math.sin(t * 1.4) * 0.14;
      o.hoopMesh.position.y = hoopY;
      o.hoopMesh.rotation.z = Math.sin(t * 0.9) * 0.08;
      if (o.scoreCooldown > 0) o.scoreCooldown = Math.max(0, o.scoreCooldown - dt);

      const dHoop = Math.hypot(o.group.position.x - o.hoop.x, o.group.position.y - hoopY, o.group.position.z - o.hoop.z);
      const wasGolden = o.goldenT > 0;
      if (dHoop < 0.92 && o.scoreCooldown <= 0 && spd > 0.6) {
        o.scoreCooldown = 1.6;
        o.flashT = 1.0;
        o.streak += 1;
        o.calmT = 0;
        o.burstMesh.position.set(o.hoop.x, hoopY, o.hoop.z);
        o.burstMesh.visible = true;
        if (wasGolden) {
          o.burstMat.color.setHex(0xffd700);
          o.goldenT = 0;
        } else {
          o.burstMat.color.setHex(0xffe69c);
        }
        this.onScore(o, o.streak, wasGolden);
      }

      if (o.flashT > 0) {
        o.flashT = Math.max(0, o.flashT - dt * 1.6);
        const u = 1 - o.flashT;
        o.burstMesh.scale.setScalar(1 + u * 2.2);
        o.burstMat.opacity = o.flashT * 0.85;
        o.hoopMat.color.setHex(o.flashT > 0.2 ? 0xffe69c : 0x7fe3c8);
        if (o.flashT <= 0) o.burstMesh.visible = false;
      }

      // Golden bonus window: gold hoop + golden orb while it is open, restoring
      // the normal palette the moment it closes.
      if (o.goldenT > 0) {
        const pulse = 0.78 + 0.22 * Math.sin(t * 7.0);
        o.hoopMat.color.setHex(0xffd700);
        o.hoopMat.opacity = 0.88 * pulse;
        o.coreMat.color.setHex(0xffd700);
        o.equator.material.color.setHex(0xfff3b0);
      } else if (o.flashT <= 0) {
        o.hoopMat.color.setHex(0x7fe3c8);
        o.hoopMat.opacity = 0.72;
        o.coreMat.color.setHex(o.color);
        o.equator.material.color.setHex(0xffe69c);
      }

      if (o.offset) o.worldPos.copy(o.group.position).add(o.offset);
      else o.worldPos.copy(o.group.position);
    }
  }
}

// =============================================================================
// 2. SERATH APRON ROVER CIRCUIT TIME TRIAL (5 Glowing Checkpoint Arches!)
// =============================================================================
export class RoverCircuit {
  constructor(scene, groundHeight, { onGate = () => {}, onLapComplete = () => {} } = {}) {
    this.onGate = onGate;
    this.onLapComplete = onLapComplete;
    this.group = new THREE.Group();
    scene.add(this.group);

    this.active = false;
    this.nextIndex = 0;
    this.elapsed = 0;
    this.cooldown = 0;
    // Persistent best lap (synced from the codex by the owner); shown in the HUD during a lap.
    this.bestSec = null;

    // 5 wide checkpoint arches around the open Serath apron (all clear of station, domes, tanks, and pad)
    const specs = [
      { x: 10, z: -30, rotY: 0.45 },   // Gate 1: Start / Finish right next to Rover
      { x: 30, z: -20, rotY: 1.55 },   // Gate 2: East outer apron sweep
      { x: 26, z: 4, rotY: 2.55 },     // Gate 3: South-east turn
      { x: -16, z: 18, rotY: 3.7 },    // Gate 4: South apron straight
      { x: -34, z: -26, rotY: 5.2 },   // Gate 5: West return hairpin back to Start
    ];

    this.gates = [];
    const postGeo = new THREE.CylinderGeometry(0.16, 0.22, 4.4, 8);
    const barGeo = new THREE.BoxGeometry(8.6, 0.28, 0.28);
    const ringGeo = new THREE.TorusGeometry(3.8, 0.14, 6, 28, Math.PI);

    specs.forEach((s, i) => {
      const y = typeof groundHeight === 'function' ? groundHeight(s.x, s.z) : -2.75; // apron terrain elevation
      const g = new THREE.Group();
      g.position.set(s.x, y, s.z);
      g.rotation.y = s.rotY;

      const mat = new THREE.MeshBasicMaterial({ color: i === 0 ? 0xf5d27a : 0x7fe3c8, transparent: true, opacity: i === 0 ? 0.92 : 0.48 });
      const postL = new THREE.Mesh(postGeo, mat);
      postL.position.set(-4.1, 2.2, 0);
      const postR = new THREE.Mesh(postGeo, mat);
      postR.position.set(4.1, 2.2, 0);
      const bar = new THREE.Mesh(barGeo, mat);
      bar.position.set(0, 4.4, 0);
      const arch = new THREE.Mesh(ringGeo, mat);
      arch.position.set(0, 0.4, 0);

      g.add(postL, postR, bar, arch);
      g.traverse((o) => o.layers.set(1));
      this.group.add(g);

      this.gates.push({ index: i, pos: g.position, group: g, mat, radius: 5.8 });
    });
  }

  // Full reset for a fresh expedition: no active lap, gate 0 re-highlighted.
  reset() {
    this.active = false;
    this.nextIndex = 0;
    this.elapsed = 0;
    this.cooldown = 0;
    this.bestSec = null;
  }

  // The medal the lap running right now is on pace for — null once no tier is
  // reachable, so a slow lap reads as no-medal rather than gold-with-jammed-timer.
  get projectedMedal() {
    if (!this.active) return null;
    return circuitMedal(this.elapsed);
  }

  get statusText() {
    if (!this.active) return null;
    const passed = this.nextIndex === 0 ? this.gates.length : this.nextIndex;
    const pace = this.projectedMedal ? ` · ${this.projectedMedal.label} PACE` : '';
    const medal = circuitMedal(this.bestSec);
    const best = Number.isFinite(this.bestSec)
      ? ` · BEST ${this.bestSec.toFixed(2)}s${medal ? ` · ${medal.label}` : ''}`
      : '';
    return `CIRCUIT GATE ${passed}/${this.gates.length} · ${this.elapsed.toFixed(1)}s${pace}${best}`;
  }

  update(dt, t, { aboard, mode, rover, paused = false }) {
    this.group.visible = !aboard;
    if (aboard) return;

    // Paused / modal open: the lap clock, cooldown and gate triggers all hold.
    if (!paused && this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - dt);
    if (this.active && !paused) {
      this.elapsed += dt;
      const next = this.gates[this.nextIndex].pos;
      const gone = rover && Math.hypot(rover.x - next.x, rover.z - next.z) > 120; // off somewhere else
      if (this.elapsed > 180 || mode !== 'drive' || gone) {
        this.active = false;
        this.nextIndex = 0;
        this.elapsed = 0;
      }
    }

    // Highlight next gate cleanly. The next gate pulses in the projected medal
    // color — gold/silver/bronze while the lap is still on pace for it — so the
    // HUD readout is also visible on the track itself. The Start/Finish gate
    // keeps its own gold identity.
    const projected = this.projectedMedal;
    for (const g of this.gates) {
      const isNext = g.index === this.nextIndex;
      const pulse = 0.78 + 0.22 * Math.sin(t * 5.0);
      g.mat.opacity = isNext ? pulse : 0.26;
      g.mat.color.setHex(isNext ? (g.index === 0 ? 0xf5d27a : projected ? projected.color : 0x8ef4ff) : 0x62b8aa);
      g.group.scale.setScalar(isNext ? 1.0 + 0.03 * Math.sin(t * 5.0) : 0.96);
    }

    if (paused || mode !== 'drive' || !rover || this.cooldown > 0) return;

    const target = this.gates[this.nextIndex];
    const dist = Math.hypot(rover.x - target.pos.x, rover.z - target.pos.z);
    if (dist < target.radius) {
      this.cooldown = 0.5;
      // Playful speed burst + turbo boost cell refill on gate pass
      if (typeof rover.surge === 'function') rover.surge(0.35, 5.5, 0.65);
      else rover.speed = Math.min(26, Math.max(rover.speed + 4.5, 12));

      if (!this.active) {
        // Crossed Start Gate 0 -> begin lap!
        this.active = true;
        this.elapsed = 0;
        this.nextIndex = 1;
        this.onGate(0, this.gates.length, true);
      } else if (this.nextIndex === 0) {
        // Crossed Finish Gate 0 after passing all 5!
        const finalSec = this.elapsed;
        this.active = false;
        this.nextIndex = 0;
        this.elapsed = 0;
        this.onLapComplete(finalSec);
      } else {
        const hitIdx = this.nextIndex;
        this.nextIndex = (this.nextIndex + 1) % this.gates.length;
        this.onGate(hitIdx, this.gates.length, false);
      }
    }
  }
}

// =============================================================================
// 3. GRAND FINALE SPECTACLE: OPERATION HARMONIC DAWN (Aurora + Resonance Beam!)
// =============================================================================
export class HarmonicFinale {
  constructor(scene, skyRig) {
    this.active = false;
    this.progress = 0;
    this.time = 0;

    // 1. Shimmering Cel-Shaded Aurora Borealis Dome in skyRig (visible from Serath AND Shearwater!)
    this.auroraUniforms = {
      uTime: { value: 0 },
      uIntensity: { value: 0 },
    };
    const auroraGeo = new THREE.CylinderGeometry(720, 760, 560, 64, 1, true);
    const auroraMat = new THREE.ShaderMaterial({
      uniforms: this.auroraUniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uIntensity;
        varying vec2 vUv;
        // One curtain: a sharp hem that wanders, and rays that climb from it and fade.
        vec4 curtain(float a, float y, float seed, float t) {
          float hem = 0.13 + 0.07 * sin(a * 3.0 + seed + t * 0.13) + 0.035 * sin(a * 8.0 - seed * 2.0 - t * 0.21);
          float fold = sin(a * 17.0 + seed * 3.0 + 2.2 * sin(a * 5.0 + t * 0.17));
          float ray = 0.5 + 0.3 * sin(a * 61.0 + seed + 4.0 * sin(a * 9.0 - t * 0.23)) + 0.2 * sin(a * 143.0 - 6.0 * sin(a * 7.0 + t * 0.31));
          float gust = smoothstep(-0.9, 0.7, sin(a * 2.0 + seed * 1.7 - t * 0.09) + 0.4 * fold);
          float h = (y - hem) / (0.5 + 0.22 * gust + 0.1 * ray);
          float glow = smoothstep(0.0, 0.03, h) * pow(max(0.0, 1.0 - h), 1.5) * gust * (0.45 + 0.7 * ray);
          glow = mix(glow, floor(glow * 6.0 + 0.5) / 6.0, 0.6); // flat steps, like the rest of the ink
          vec3 col = mix(vec3(0.36, 1.0, 0.8), vec3(0.66, 0.6, 1.0), smoothstep(0.04, 0.36, h));
          col = mix(col, vec3(1.0, 0.5, 0.88), smoothstep(0.28, 0.8, h));
          return vec4(col, glow);
        }
        void main() {
          float a = vUv.x * 6.2831853;
          vec4 near = curtain(a, vUv.y, 0.0, uTime), far = curtain(a, vUv.y - 0.12, 2.6, uTime * 1.2);
          float k = near.a + far.a * 0.7;
          vec3 col = (near.rgb * near.a + far.rgb * far.a * 0.7) / max(k, 0.001);
          gl_FragColor = vec4(col, min(k, 1.0) * uIntensity * 0.9);
        }`,
    });
    this.aurora = new THREE.Mesh(auroraGeo, auroraMat);
    this.aurora.position.y = 236;
    this.aurora.layers.set(1);
    this.aurora.frustumCulled = false;
    this.aurora.visible = false;
    skyRig.add(this.aurora);

    // 2. Massive Orbital Resonance Beam descending from Shearwater toward Serath!
    this.beamGroup = new THREE.Group();
    const beamCore = new THREE.Mesh(
      new THREE.CylinderGeometry(2.8, 18, 2900, 18, 1, true),
      new THREE.MeshBasicMaterial({ color: 0x8ef4ff, transparent: true, opacity: 0.24, side: THREE.DoubleSide, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }),
    );
    beamCore.position.set(ORBIT.x - 13, ORBIT.y - 1455, ORBIT.z);
    const beamHalo = new THREE.Mesh(
      new THREE.CylinderGeometry(5.5, 34, 2900, 18, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xffa6e6, transparent: true, opacity: 0.14, side: THREE.DoubleSide, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }),
    );
    beamHalo.position.copy(beamCore.position);

    // Expanding orbital shockwave rings around Shearwater
    this.waves = [];
    for (let i = 0; i < 3; i++) {
      const m = new THREE.Mesh(
        new THREE.TorusGeometry(18, 0.65, 8, 48),
        new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? 0x8ef4ff : 0xffa6e6, transparent: true, opacity: 0, depthWrite: false, fog: false }),
      );
      m.rotation.x = Math.PI / 2;
      m.position.set(ORBIT.x, ORBIT.y - 6, ORBIT.z);
      this.beamGroup.add(m);
      this.waves.push({ mesh: m, phase: i / 3 });
    }
    this.beamGroup.add(beamCore, beamHalo);
    this.beamGroup.traverse((o) => { o.layers.set(1); o.frustumCulled = false; });
    this.beamGroup.visible = false;
    scene.add(this.beamGroup);
    this._beamCore = beamCore;
    this._beamHalo = beamHalo;
  }

  ignite() {
    this.active = true;
    this.aurora.visible = true;
    this.beamGroup.visible = true;
  }

  reset() {
    this.active = false;
    this.progress = 0;
    this.aurora.visible = false;
    this.beamGroup.visible = false;
    this.auroraUniforms.uIntensity.value = 0;
  }

  update(dt, t) {
    if (!this.active) return;
    this.time += dt;
    this.progress = damp(this.progress, 1, 0.9, dt);
    this.auroraUniforms.uTime.value = t;
    // the beam strikes down first, and the sky answers
    const lit = clamp((this.progress - 0.7) / 0.295, 0, 1), reach = Math.min(1, this.progress * 1.6) ** 2;
    this.auroraUniforms.uIntensity.value = lit * lit * (3 - 2 * lit);
    for (const beam of [this._beamCore, this._beamHalo]) {
      beam.scale.y = reach;
      beam.position.y = ORBIT.y - 5 - 1450 * reach;
    }

    const pulse = 0.8 + 0.2 * Math.sin(t * 3.8);
    this._beamCore.material.opacity = 0.22 * this.progress * pulse;
    this._beamHalo.material.opacity = 0.13 * this.progress * pulse;
    this._beamCore.rotation.y = t * 0.4;

    for (const w of this.waves) {
      w.phase = (w.phase + dt * 0.22) % 1;
      const sc = 0.8 + w.phase * 7.5;
      w.mesh.scale.setScalar(sc);
      w.mesh.position.y = ORBIT.y - 6 - w.phase * 140;
      w.mesh.material.opacity = Math.sin(w.phase * Math.PI) * 0.55 * this.progress;
    }
  }
}

// =============================================================================
// 4. PLAYABLE CRYSTAL HARMONIC SYNTHESIZER & SIGNAL CALIBRATION GAME (4 ROUNDS)
// =============================================================================
export const SYNTH_CHANNELS = [
  { idx: 0, key: '1', hz: 349.23, label: '349 Hz', name: 'Rose Selenite', color: '#ff9bc8' },
  { idx: 1, key: '2', hz: 412.0, label: '412 Hz', name: 'Lilac Quartz', color: '#d4a6ff' },
  { idx: 2, key: '3', hz: 528.0, label: '528 Hz', name: 'Cyan Beryl', color: '#7fe3c8' },
  { idx: 3, key: '4', hz: 659.25, label: '659 Hz', name: 'Fulgurite', color: '#8ef4ff' },
  { idx: 4, key: '5', hz: 784.0, label: '784 Hz', name: 'Choir Spire', color: '#f5d27a' },
];

// Named rounds: each is a pad-index sequence the player must repeat back. The
// final Overdrive round is deliberately scrambled (no sequential runs) so it
// lands as the hardest lock, matching the chord-set fanfare that follows it.
export const CALIBRATION_ROUND_NAMES = [
  'Serath Triad',
  'Harmonic Fifths',
  'Full 5-Crystal Choir Lock',
  'Overdrive Choir Override',
];

export const CALIBRATION_ROUNDS = [
  [0, 2, 4],       // Round 1: Serath Triad
  [1, 2, 4, 3],    // Round 2: Harmonic Fifths
  [0, 1, 2, 3, 4], // Round 3: Full 5-Crystal Choir Lock
  [3, 1, 4, 2, 0], // Round 4: Overdrive Choir Override
];

export class HarmonicSynth {
  constructor({ sound, codex, onCalibrated = () => {}, onState = () => {} }) {
    this.sound = sound;
    this.codex = codex;
    this.onCalibrated = onCalibrated;
    this.onState = onState;

    this.mode = 'free'; // 'free' | 'playing' | 'listening' | 'done'
    this.round = 0;
    this.inputSeq = [];
    this.status = 'Free Play — press keys 1–5 or click pads, or start Signal Calibration.';
    this.lastHz = 412;
    this.lastColor = '#8ef4ff';
    this.waveAmp = 0;
    this._timers = [];
  }

  _clearTimers() {
    for (const id of this._timers) clearTimeout(id);
    this._timers.length = 0;
  }

  stop() {
    // Closing the modal abandons whatever calibration was in progress — playing,
    // listening or already finished — and leaves the synth in the clean free state.
    this.reset();
  }

  // Full reset for a fresh expedition: calibration abandoned, rounds cleared.
  reset() {
    this._clearTimers();
    this.mode = 'free';
    this.round = 0;
    this.inputSeq = [];
    this.status = 'Free Play — press keys 1–5 or click pads, or start Signal Calibration.';
    this.waveAmp = 0;
  }

  startCalibration() {
    this._clearTimers();
    this.round = 0;
    this._playRound(0);
  }

  _playRound(rIdx) {
    this._clearTimers();
    this.round = rIdx;
    this.inputSeq = [];
    this.mode = 'playing';
    const seq = CALIBRATION_ROUNDS[rIdx];
    this.status = `Round ${rIdx + 1}/${CALIBRATION_ROUNDS.length} · ${CALIBRATION_ROUND_NAMES[rIdx]} — Listen to the Serath carrier wave…`;
    this.onState({ highlight: -1 });

    seq.forEach((padIdx, i) => {
      const t1 = setTimeout(() => {
        const ch = SYNTH_CHANNELS[padIdx];
        this.sound.playNote(ch.hz, { gain: 0.65, dur: 0.6 });
        this.lastHz = ch.hz;
        this.lastColor = ch.color;
        this.waveAmp = 1;
        this.onState({ highlight: padIdx });
      }, 360 + i * 520);
      const t2 = setTimeout(() => {
        this.onState({ highlight: -1 });
      }, 360 + i * 520 + 360);
      this._timers.push(t1, t2);
    });

    const tEnd = setTimeout(() => {
      this.mode = 'listening';
      this.status = `Round ${rIdx + 1}/${CALIBRATION_ROUNDS.length} · ${CALIBRATION_ROUND_NAMES[rIdx]} — Repeat the ${seq.length}-note harmonic sequence!`;
      this.onState({ highlight: -1 });
    }, 420 + seq.length * 520);
    this._timers.push(tEnd);
  }

  pressPad(idx) {
    const ch = SYNTH_CHANNELS[idx];
    if (!ch) return false;
    this.sound.playNote(ch.hz, { gain: 0.7, dur: 0.9 });
    this.lastHz = ch.hz;
    this.lastColor = ch.color;
    this.waveAmp = 1;

    if (this.mode !== 'listening') {
      this.onState({ highlight: idx });
      return true;
    }

    const expected = CALIBRATION_ROUNDS[this.round];
    // A just-locked round is waiting out its hand-off timer in 'listening' mode;
    // pressing pads now must not replay it (the stray input during the hand-off
    // used to clear the lock and re-run the round from the top).
    if (!expected || this.inputSeq.length >= expected.length) {
      this.onState({ highlight: idx });
      return true;
    }
    const step = this.inputSeq.length;
    if (expected[step] === idx) {
      this.inputSeq.push(idx);
      if (this.inputSeq.length === expected.length) {
        if (this.round + 1 < CALIBRATION_ROUNDS.length) {
          this.status = `Round ${this.round + 1} · ${CALIBRATION_ROUND_NAMES[this.round]} LOCKED! Preparing next harmonic band…`;
          this.sound.play('chime', { gain: 0.7, pitch: 1.15 + this.round * 0.1 });
          this.onState({ highlight: idx });
          const t = setTimeout(() => this._playRound(this.round + 1), 850);
          this._timers.push(t);
        } else {
          this.mode = 'done';
          this.status = 'OVERDRIVE LOCKED (100%) — Overdrive Choir Override engaged — Serath harmonic array tuned!';
          this.codex.markFlag('synthCalibrated');
          this.codex.unlockMilestone('synth');
          this.sound.play('overdrive', { gain: 0.95 });
          this.onCalibrated();
          this.onState({ highlight: idx });
        }
      } else {
        this.status = `Round ${this.round + 1}/${CALIBRATION_ROUNDS.length} — Matched ${this.inputSeq.length}/${expected.length}…`;
        this.onState({ highlight: idx });
      }
      return true;
    }

    // Wrong note: gently replay current round
    this.inputSeq = [];
    this.status = `Signal drift — replaying Round ${this.round + 1} · ${CALIBRATION_ROUND_NAMES[this.round]}…`;
    this.sound.play('knock', { gain: 0.6 });
    this.onState({ highlight: idx, error: true });
    const t = setTimeout(() => this._playRound(this.round), 750);
    this._timers.push(t);
    return false;
  }
}

// ============================================================================
// 5. BELT ECHO SHARDS — FIVE HOLOGRAPHIC HARMONIC BEACONS (Asteroid Belt)
// ============================================================================
// Five drifting holographic shards, one per Serath crystal species, placed along
// the ascent lane through the asteroid belt. Each shard carries its species
// color and hums its species frequency; flying within scoop range recovers it —
// a distinct 'shard' fanfare on its own pitch, a toast and a codex record.
// Unlike the telemetry gates these are NOT on the boost path (no boost, no
// ring) — they are a side hunt that rewards the belt with something extra.
export const ECHO_SHARD_COLORS = [0xd4a6ff, 0x7fe3c8, 0xff9bc8, 0x8ef4ff, 0xf5d27a];
export const ECHO_SHARD_POSITIONS = [
  [-70, 640, -170],
  [260, 850, -300],
  [150, 1140, -330],
  [80, 1520, -260],
  [-40, 2050, 160],
];
const ECHO_SCOOP = 30;

export class EchoShardSystem {
  constructor(scene, { onCollect = () => {} } = {}) {
    this.onCollect = onCollect;
    this.shards = [];

    const coreGeo = new THREE.OctahedronGeometry(1.15, 0);
    const haloGeo = new THREE.OctahedronGeometry(1.45, 1);
    const pillarGeo = new THREE.CylinderGeometry(0.42, 0.9, 60, 10, 1, true);
    const haloMat = new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true, transparent: true, opacity: 0.5 });

    for (let i = 0; i < ECHO_SHARD_POSITIONS.length; i++) {
      const [x, y, z] = ECHO_SHARD_POSITIONS[i];
      const group = new THREE.Group();
      group.position.set(x, y, z);

      const coreMat = new THREE.MeshBasicMaterial({ color: ECHO_SHARD_COLORS[i], transparent: true, opacity: 0.92 });
      const core = new THREE.Mesh(coreGeo, coreMat);
      const halo = new THREE.Mesh(haloGeo, haloMat.clone());
      halo.material.color.setHex(ECHO_SHARD_COLORS[i]);
      const pillar = new THREE.Mesh(
        pillarGeo,
        new THREE.MeshBasicMaterial({ color: ECHO_SHARD_COLORS[i], transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false }),
      );
      pillar.position.y = -24;
      group.add(core, halo, pillar);
      group.traverse((o) => o.layers.set(1));
      scene.add(group);

      this.shards.push({
        id: `echo-${i}`,
        speciesIdx: i,
        group,
        core,
        halo,
        coreMat,
        haloMat: halo.material,
        pillarMat: pillar.material,
        homeY: y,
        pos: new THREE.Vector3(x, y, z),
        phase: i * 1.37,
        collected: false,
        collectFlash: 0,
      });
    }
  }

  get collectedCount() {
    return this.shards.filter((s) => s.collected).length;
  }

  // The next uncollected shard, or null when the belt is fully swept.
  nextOpen() {
    return this.shards.find((s) => !s.collected) ?? null;
  }

  // Match the saved record: the shards in `ids` become quiet husks and the rest
  // reopen, without the burst or the onCollect callback. A shard that already
  // matches is left alone, so a fresh pickup keeps its burst.
  setCollected(ids) {
    const set = new Set(ids ?? []);
    for (const s of this.shards) {
      if (set.has(s.id) !== s.collected) this._setShard(s, !s.collected);
    }
  }

  _setShard(s, collected) {
    const color = ECHO_SHARD_COLORS[s.speciesIdx];
    s.collected = collected;
    s.collectFlash = 0;
    s.coreMat.opacity = collected ? 0.14 : 0.92;
    s.coreMat.color.setHex(collected ? 0x3a3644 : color);
    s.haloMat.opacity = collected ? 0.35 : 0.5;
    s.haloMat.color.setHex(collected ? 0x6f7386 : color);
    s.halo.scale.setScalar(1);
    s.pillarMat.opacity = collected ? 0 : 0.16;
  }

  reset() {
    for (const s of this.shards) {
      this._setShard(s, false);
      s.group.visible = true;
      s.group.position.set(s.pos.x, s.homeY, s.pos.z);
    }
  }

  update(dt, t, { shuttle, aboard, spaceMix } = {}) {
    const vis = !aboard || spaceMix > 0.4;
    for (const s of this.shards) {
      s.group.visible = vis;
      if (!vis) continue;

      // Bob & spin gently; collected shards drift to a calm dark husk.
      s.group.position.y = s.homeY + Math.sin(t * 0.9 + s.phase) * 1.8;
      s.pos.copy(s.group.position);
      s.group.rotation.y += dt * (s.collected ? 0.35 : 0.8);
      s.core.rotation.x = t * (s.collected ? 0.5 : 1.4);

      if (s.collected) {
        if (s.collectFlash > 0) {
          // A short burst: the halo brightens and holds a wide-ish scale as it
          // decays, then settles to the quiet husk state the shard keeps.
          s.collectFlash = Math.max(0, s.collectFlash - dt * 1.4);
          const u = s.collectFlash;
          s.haloMat.opacity = 0.35 + u * 0.75;
          s.halo.scale.setScalar(1 + u * 0.55);
          if (s.collectFlash <= 0) { s.haloMat.opacity = 0.35; s.halo.scale.setScalar(1); }
        }
        continue;
      }

      // Slowly fade the pillar so the shard reads as a faint beacon beam.
      s.pillarMat.opacity = 0.12 + 0.05 * Math.sin(t * 2.2 + s.phase);

      // Collect: the airframe slips within scoop range of the shard.
      if (shuttle && !shuttle.landed) {
        const d = shuttle.group.position.distanceTo(s.group.position);
        if (d < ECHO_SCOOP) {
          // Record first: recording can adopt another tab's save, and
          // setCollected would reopen a shard that is not recorded yet.
          this.onCollect(s);
          this._setShard(s, true);
          s.collectFlash = 1.0;
        }
      }
    }
  }
}

// =============================================================================
// 5. SERATH SIGNAL BELL — an interactive glass signal bell in the Hangar Bay (Deck 02)
// =============================================================================
// Five species, one per Serath crystal type — lilac quartz, cyan beryl, mesa rose
// selenite, atmospheric fulgurite and the singing choir spire. Each strike swings
// the brass bowl on its cradle, sends a shimmer ring across the deck, lights the
// species dot on the tracker totem and re-glows the rim in the species color.
// The caller (main.js) owns the sequence (next unrung species, then melody);
// the bell owns the spectacle and the pristine-reset contract. Mounted in the
// Hangar Bay (Deck 02), where the hangar's clear center floor gives it room.
export const SIGNAL_BELL_COLORS = [0xd4a6ff, 0x7fe3c8, 0xff9bc8, 0x8ef4ff, 0xf5d27a]; // same order as CRYSTAL_TYPES
export const SIGNAL_BELL_SPECIES = 5;

export class SignalBell {
  constructor(interior, { origin = ORBIT, local = { x: 0, y: -4.5, z: -2.6 }, mats = null, rotY = 0.77 } = {}) {
    this._swingT = 99;
    this._swingDur = 3.4;
    this._swingAmp = 0.6;
    this._shimmerT = 99;
    this._shimmerDur = 1.15;
    this._strikes = 0;
    this._rung = new Set();
    this._full = false;

    const ox = origin?.x ?? 0;
    const oy = origin?.y ?? 0;
    const oz = origin?.z ?? 0;

    const group = new THREE.Group();
    group.position.set(local.x, local.y ?? 0, local.z);
    // Face the stand toward the hangar center (Deep-Core side), the natural
    // approach direction from the Main Spine door.
    group.rotation.y = rotY;
    this.group = group;
    interior.add(group);

    const frameMat = mats?.frame ?? new THREE.MeshBasicMaterial({ color: 0x5b4c6e });
    const darkMat = mats?.dark ?? new THREE.MeshBasicMaterial({ color: 0x463b54 });

    // Pedestal + pole
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.5, 0.22, 14), darkMat);
    base.position.set(0, 0.11, 0);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 1.12, 10), frameMat);
    pole.position.set(0, 0.77, 0);
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.21, 0.12, 10), frameMat);
    collar.position.set(0, 1.32, 0);
    // Arm extends toward the room's approach side (+z) so the bell hangs in front of the pole.
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.09, 0.56), frameMat);
    arm.position.set(0, 1.38, 0.22);
    group.add(base, pole, collar, arm);

    // Swinging cradle/clapper (pivot at the arm's far end)
    this._pivot = new THREE.Group();
    this._pivot.position.set(0, 1.40, 0.44);
    group.add(this._pivot);

    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.16, 0.07), frameMat);
    strap.position.set(0, -0.02, 0);
    this._pivot.add(strap);

    const bellPts = [
      new THREE.Vector2(0.02, -0.01),
      new THREE.Vector2(0.08, -0.03),
      new THREE.Vector2(0.115, -0.07),
      new THREE.Vector2(0.14, -0.20),
      new THREE.Vector2(0.19, -0.34),
      new THREE.Vector2(0.27, -0.43),
      new THREE.Vector2(0.30, -0.46),
      new THREE.Vector2(0.315, -0.475),
    ];
    const bellGeo = new THREE.LatheGeometry(bellPts, 22);
    this._bellMat = new THREE.MeshBasicMaterial({ color: 0xe8c47a, transparent: true, opacity: 0.9, side: THREE.DoubleSide });
    const bellMesh = new THREE.Mesh(bellGeo, this._bellMat);
    this._pivot.add(bellMesh);

    this._rimMat = new THREE.MeshBasicMaterial({ color: 0xffe69c, transparent: true, opacity: 0.95 });
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.305, 0.032, 8, 26), this._rimMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = -0.465;
    this._pivot.add(rim);

    this._clapper = new THREE.Group();
    this._clapper.position.set(0, -0.04, 0);
    const clapperBall = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), new THREE.MeshBasicMaterial({ color: 0x332d3d }));
    clapperBall.position.y = -0.40;
    this._clapper.add(clapperBall);
    this._pivot.add(this._clapper);

    // Ground shimmer ring — expands outward on every strike
    this._shimmerMat = new THREE.MeshBasicMaterial({ color: 0xffe69c, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
    this._shimmer = new THREE.Mesh(new THREE.RingGeometry(0.44, 0.62, 26), this._shimmerMat);
    this._shimmer.rotation.x = -Math.PI / 2;
    this._shimmer.position.y = 0.05;
    this._shimmer.visible = false;
    group.add(this._shimmer);

    // Ground glow tint under the bell
    this._glowMat = new THREE.MeshBasicMaterial({ color: 0xffe69c, transparent: true, opacity: 0.10, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const glow = new THREE.Mesh(new THREE.CircleGeometry(0.62, 22), this._glowMat);
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = 0.03;
    group.add(glow);

    // Tracker totem: a slim sign board above the arm, so the species dots read
    // clearly from the approach side in front of the bell
    this._panelFrameMat = new THREE.MeshBasicMaterial({ color: 0x3a3450 });
    const panelPost = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.16, 0.06), frameMat);
    panelPost.position.set(0, 1.42, -0.05);
    group.add(panelPost);
    const panel = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.30, 0.06), this._panelFrameMat);
    panel.position.set(0, 1.64, -0.05);
    group.add(panel);
    this._dots = [];
    for (let i = 0; i < SIGNAL_BELL_SPECIES; i++) {
      const dotMat = new THREE.MeshBasicMaterial({ color: 0x4a4358, transparent: true, opacity: 0.5 });
      const dot = new THREE.Mesh(new THREE.CircleGeometry(0.052, 14), dotMat);
      dot.position.set((i - 2) * 0.17, 1.64, -0.015);
      group.add(dot);
      this._dots.push(dot);
    }

    // All bell visuals sit on layer 1 like the other toys (drawn in the toon pass)
    group.traverse((o) => o.layers.set(1));

    // Static world-space obstacle for the walkable world (like the wardroom counter)
    const floorY = local.y ?? 0;
    this.obstacle = {
      x0: ox + local.x - 0.5,
      x1: ox + local.x + 0.5,
      z0: oz + local.z - 0.55,
      z1: oz + local.z + 0.55,
      y0: oy + floorY,
      y1: oy + floorY + 1.55,
    };
    this.worldPos = new THREE.Vector3(ox + local.x, oy + floorY + 1.38, oz + local.z);
  }

  get strikes() {
    return this._strikes;
  }

  get full() {
    return this._full;
  }

  get pristine() {
    return this._strikes === 0 && this._rung.size === 0
      && this._swingT >= this._swingDur && this._shimmerT >= this._shimmerDur;
  }

  // Record a strike of the given species: kicks the pendulum, fires the shimmer
  // ring and tints the rim/glow in the species color. Pure visual state — the
  // caller owns codex/milestone bookkeeping.
  ring(speciesIdx) {
    if (!Number.isInteger(speciesIdx) || speciesIdx < 0 || speciesIdx >= SIGNAL_BELL_SPECIES) return;
    this._strikes += 1;
    this._swingT = 0;
    this._swingAmp = 0.5 + Math.random() * 0.18;
    this._shimmerT = 0;
    this._shimmer.visible = true;
    this._rimMat.color.setHex(SIGNAL_BELL_COLORS[speciesIdx]);
    this._glowMat.color.setHex(SIGNAL_BELL_COLORS[speciesIdx]);
    this._shimmerMat.color.setHex(SIGNAL_BELL_COLORS[speciesIdx]);
  }

  // Reflect the set of rung species on the tracker totem.
  setRungs(set) {
    this._rung = new Set(set ?? []);
    this._full = this._rung.size >= SIGNAL_BELL_SPECIES;
    this._panelFrameMat.color.setHex(this._full ? 0xc9922e : 0x3a3450);
  }

  reset() {
    this._swingT = 99;
    this._shimmerT = 99;
    this._strikes = 0;
    this._rung = new Set();
    this._full = false;
    this._pivot.rotation.set(0, 0, 0);
    this._clapper.rotation.set(0, 0, 0);
    this._shimmer.visible = false;
    this._shimmerMat.opacity = 0;
    this._shimmer.scale.setScalar(1);
    this._rimMat.color.setHex(0xffe69c);
    this._glowMat.color.setHex(0xffe69c);
    this._glowMat.opacity = 0.10;
    this._shimmerMat.color.setHex(0xffe69c);
    this._panelFrameMat.color.setHex(0x3a3450);
    for (const d of this._dots) { d.material.color.setHex(0x4a4358); d.material.opacity = 0.5; }
  }

  update(dt, t) {
    if (this._swingT < this._swingDur) {
      this._swingT += dt;
      const u = this._swingT;
      const ang = this._swingAmp * Math.exp(-2.0 * u) * Math.sin(u * 8.5);
      this._pivot.rotation.x = ang;
      this._clapper.rotation.x = -ang * 1.7;
    } else {
      // Faint idle breathing keeps the piece alive even before the first strike.
      const ang = Math.sin(t * 0.9) * 0.045;
      this._pivot.rotation.x = ang;
      this._clapper.rotation.x = -ang * 1.7;
    }

    if (this._shimmerT < this._shimmerDur) {
      this._shimmerT += dt;
      const u = Math.min(1, this._shimmerT / this._shimmerDur);
      this._shimmer.scale.setScalar(1 + u * 2.6);
      this._shimmerMat.opacity = (1 - u) * 0.65;
      if (u >= 1) { this._shimmer.visible = false; this._shimmer.scale.setScalar(1); this._shimmerMat.opacity = 0; }
    }

    // Ground glow: idle breathing, brighter right after a strike.
    const strikeGlow = this._shimmerT < this._shimmerDur ? Math.max(0, 1 - this._shimmerT / 0.6) * 0.32 : 0;
    const idleGlow = this._full ? 0.30 + 0.08 * Math.sin(t * 2.2) : 0.10;
    this._glowMat.opacity = Math.min(0.62, idleGlow + strikeGlow);

    // Totem dots
    for (let i = 0; i < SIGNAL_BELL_SPECIES; i++) {
      const dot = this._dots[i];
      if (this._rung.has(i)) {
        dot.material.color.setHex(SIGNAL_BELL_COLORS[i]);
        dot.material.opacity = 0.68 + 0.3 * Math.sin(t * 4.6 + i * 1.1);
      } else {
        dot.material.color.setHex(0x4a4358);
        dot.material.opacity = 0.5;
      }
    }
  }
}
