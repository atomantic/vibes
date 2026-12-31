import * as THREE from 'three';
import { clamp } from './util.js';

// Analytical gaze-target interaction registry + 3D diegetic highlight ring +
// expanding ground/space Radar Pulse Scanner wave (Q).
export class Interactables {
  constructor(scene) {
    this.scene = scene;
    this.items = [];
    this.active = null;
    this._camDir = new THREE.Vector3();
    this._toTarget = new THREE.Vector3();
    this._targetPos = new THREE.Vector3();

    // Four open arcs, one draw. The aperture frames a drone's wings without
    // putting a second reticle over its moving eye.
    const arcs = [];
    for (let quadrant = 0; quadrant < 4; quadrant++) {
      const a = Math.PI * (0.5 * quadrant + 0.15);
      for (let i = 0; i < 6; i++) {
        const point = (step, r) => {
          const theta = a + step * Math.PI / 30;
          arcs.push(Math.cos(theta) * r, Math.sin(theta) * r, 0);
        };
        point(i, 0.93); point(i, 1); point(i + 1, 1);
        point(i, 0.93); point(i + 1, 1); point(i + 1, 0.93);
      }
    }
    const ringGeo = new THREE.BufferGeometry();
    ringGeo.setAttribute('position', new THREE.Float32BufferAttribute(arcs, 3));
    this.marker = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ color: 0x8ef4ff, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthTest: false, depthWrite: false, fog: false }),
    );
    this.marker.visible = false;
    this.marker.layers.set(1);
    this.marker.renderOrder = 10;
    scene.add(this.marker);

    // Expanding 3D Radar Pulse Wave (triggered by Q)
    const pulseGeo = new THREE.RingGeometry(0.92, 1.0, 48);
    pulseGeo.rotateX(-Math.PI / 2);
    this.pulseMesh = new THREE.Mesh(
      pulseGeo,
      new THREE.MeshBasicMaterial({ color: 0x7fe3ff, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, fog: false }),
    );
    this.pulseMesh.layers.set(1);
    this.pulseMesh.visible = false;
    scene.add(this.pulseMesh);

    const spherePulseGeo = new THREE.SphereGeometry(1, 20, 12);
    this.spacePulseMesh = new THREE.Mesh(
      spherePulseGeo,
      new THREE.MeshBasicMaterial({ color: 0x8ef4ff, wireframe: true, transparent: true, opacity: 0, depthWrite: false, fog: false }),
    );
    this.spacePulseMesh.layers.set(1);
    this.spacePulseMesh.visible = false;
    scene.add(this.spacePulseMesh);

    this.pulse = null; // { origin, age, maxAge, maxRadius, space }

    // Crystal / object active scan column
    const beamGeo = new THREE.CylinderGeometry(0.85, 1.1, 3.2, 16, 1, true);
    this.scanBeam = new THREE.Mesh(
      beamGeo,
      new THREE.MeshBasicMaterial({ color: 0x8ef4ff, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, fog: false }),
    );
    this.scanBeam.layers.set(1);
    this.scanBeam.visible = false;
    scene.add(this.scanBeam);
    this._scanAnim = null;

    // Temporary ping beacons spawned by Radar Pulse for nearby unscanned crystals
    this.pingBeacons = [];
    const pillarGeo = new THREE.CylinderGeometry(0.14, 0.3, 18, 8, 1, true);
    const pillarMat = new THREE.MeshBasicMaterial({ color: 0xffa6e6, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false, fog: false });
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(pillarGeo, pillarMat.clone());
      m.layers.set(1);
      m.visible = false;
      scene.add(m);
      this.pingBeacons.push({ mesh: m, age: 99, maxAge: 8 });
    }
  }

  add(item) {
    // item: { id, pos (Vector3 or () => Vector3), radius, maxDist, realm, label, action, badge, onInteract, enabled? }
    // `near`: for a thing that reaches far, the distance to judge it by, so that what is at hand comes first
    this.items.push(item);
    return item;
  }

  clearSignals() {
    this.pulse = null;
    this._scanAnim = null;
    this.scanBeam.visible = this.pulseMesh.visible = this.spacePulseMesh.visible = false;
    for (const b of this.pingBeacons) {
      b.target = null;
      b.mesh.visible = false;
    }
  }

  triggerScanBeam(pos, color = 0x8ef4ff) {
    this.scanBeam.position.set(pos.x, pos.y + 1.4, pos.z);
    this.scanBeam.material.color.setHex(color);
    this.scanBeam.visible = true;
    this._scanAnim = { age: 0, dur: 1.1 };
  }

  triggerPulse(origin, { space = false, surface = false, pingTargets = [] } = {}) {
    this.pulse = {
      origin: origin.clone(),
      age: 0,
      maxAge: space ? 1.8 : 1.5,
      maxRadius: space ? 220 : 120,
      space, surface, radius: 1,
    };
    if (space) {
      this.spacePulseMesh.position.copy(origin);
      this.spacePulseMesh.scale.setScalar(2);
      this.spacePulseMesh.visible = true;
      this.pulseMesh.visible = false;
    } else {
      this.pulseMesh.position.set(origin.x, origin.y + 0.35, origin.z);
      this.pulseMesh.scale.setScalar(1);
      this.pulseMesh.visible = !surface;
      this.spacePulseMesh.visible = false;
    }

    // Highlight up to 6 nearest unscanned targets with tall temporary beacons
    for (let i = 0; i < this.pingBeacons.length; i++) {
      const b = this.pingBeacons[i];
      const tgt = pingTargets[i];
      b.target = tgt ?? null;
      if (tgt) {
        b.mesh.position.set(tgt.x, tgt.y + 9, tgt.z);
        b.mesh.material.color.setHex(tgt.tint ?? 0xffa6e6);
        b.mesh.visible = !surface;
        b.mesh.material.opacity = 0;
        b.age = 0;
        // The return becomes visible as the wave crosses the deposit.
        const fraction = Math.min(1, Math.hypot(tgt.x - origin.x, tgt.z - origin.z) / this.pulse.maxRadius);
        b.delay = surface ? Math.min(0.95, this.pulse.maxAge * (1 - (1 - fraction) ** 0.4)) : 0;
      } else {
        b.mesh.visible = false;
      }
    }
  }

  _getPos(item, out) {
    if (typeof item.pos === 'function') {
      const p = item.pos();
      return out.copy(p);
    }
    return out.copy(item.pos);
  }

  _usable(item, { mode, aboard, zone, visibleZones, offworld }) {
    if (offworld) return false;
    if (item.enabled && !item.enabled()) return false;
    if (item.modes ? !item.modes.includes(mode) : mode !== 'walk') return false;
    if (item.realm === 'surface' && aboard) return false;
    if (item.realm === 'aboard' && !aboard) return false;
    // Neighbours render through open doors, but their consoles must not
    // steal the prompt or accept taps through the compartment wall.
    if (item.realm === 'aboard' && item.zone && zone && item.zone !== zone) return false;
    return !(item.zone && aboard && visibleZones && !visibleZones.has(item.zone));
  }

  // What a finger tapped: the thing nearest to the ray through it, within a
  // fingertip of the thing itself and a step or two of its usual reach.
  pick(ray, ctx) {
    let best = null, bestScore = Infinity;
    for (const item of this.items) {
      if (!this._usable(item, ctx)) continue;
      this._toTarget.subVectors(this._getPos(item, this._targetPos), ray.origin);
      const dist = this._toTarget.length(), along = this._toTarget.dot(ray.direction);
      if (along <= 0 || dist > (item.maxDist ?? 4.2) * 1.25 + 0.6) continue;
      const off = Math.sqrt(Math.max(0, dist * dist - along * along)), size = Math.min(item.radius ?? 0.95, 3) + along * 0.05;
      const score = off / size + (item.near ? dist / item.near : 0);
      if (off < size && score < bestScore) { bestScore = score; best = item; }
    }
    return best;
  }

  update(dt, t, camera, ctx) {
    const { mode } = ctx;
    // Animate radar pulse
    if (this.pulse) {
      this.pulse.age += dt;
      const u = clamp(this.pulse.age / this.pulse.maxAge, 0, 1);
      const ease = 1 - Math.pow(1 - u, 2.5);
      const r = 1 + ease * this.pulse.maxRadius;
      this.pulse.radius = r;
      const fade = (1 - u) * (1 - u);
      if (this.pulse.space) {
        this.spacePulseMesh.scale.setScalar(r);
        this.spacePulseMesh.material.opacity = fade * 0.28;
      } else {
        this.pulseMesh.scale.setScalar(r);
        this.pulseMesh.material.opacity = fade * 0.72;
      }
      if (u >= 1) {
        this.pulse = null;
        this.pulseMesh.visible = false;
        this.spacePulseMesh.visible = false;
      }
    }

    // Animate scan beam
    if (this._scanAnim) {
      this._scanAnim.age += dt;
      const u = clamp(this._scanAnim.age / this._scanAnim.dur, 0, 1);
      this.scanBeam.rotation.y += dt * 4.2;
      const s = 1 + u * 0.45;
      this.scanBeam.scale.set(s, 1 - u * 0.25, s);
      this.scanBeam.material.opacity = Math.sin(u * Math.PI) * 0.55;
      if (u >= 1) {
        this._scanAnim = null;
        this.scanBeam.visible = false;
      }
    }

    // Animate ping beacons
    for (const b of this.pingBeacons) {
      if (!b.target) continue;
      b.age += dt;
      if (b.age < b.delay) continue;
      b.mesh.visible = true;
      const u = clamp(b.age / b.maxAge, 0, 1);
      const pulse = 0.78 + 0.22 * Math.sin(t * 4);
      const rise = b.delay ? Math.min(1, (b.age - b.delay) * 4) : 1;
      b.mesh.scale.y = rise;
      b.mesh.position.y = b.target.y + 9 * rise;
      b.mesh.material.opacity = Math.min(1, (1 - u) * 3) * (b.target.fresh ? 0.76 : 0.38) * pulse;
      if (u >= 1) { b.mesh.visible = false; b.target = null; }
    }

    // Evaluate best gaze interactable (active in walk & drive/fly for in-range special targets)
    this.active = null;
    if (mode !== 'walk' && mode !== 'drive' && mode !== 'fly' && mode !== 'eva') {
      this.marker.visible = false;
      return null;
    }

    camera.getWorldDirection(this._camDir);
    const camPos = camera.position;
    let bestScore = Infinity;
    let bestItem = null;
    let bestPos = null;

    for (const item of this.items) {
      if (!this._usable(item, ctx)) continue;

      this._getPos(item, this._targetPos);
      this._toTarget.subVectors(this._targetPos, camPos);
      const dist = this._toTarget.length();
      const maxDist = (item.maxDist ?? 4.2) + (ctx.extraDist || 0);
      if (dist > maxDist || dist < 0.2) continue;

      const dot = this._toTarget.dot(this._camDir) / dist;
      const minDot = item.minDot ?? (mode === 'fly' ? 0.5 : mode === 'eva' ? 0.8 : 0.88);
      // Also check angular radius around target so small props are forgiving to aim at
      const perp = Math.sqrt(Math.max(0, 1 - dot * dot)) * dist;
      const rad = item.radius ?? 0.95;
      // Standing right up against a thing puts it below the view: still in hand.
      const touching = mode === 'walk' && dist < 1.5 && dot > 0.4 && perp < rad;
      if (!touching && (dot < minDot || (perp > rad && dot < 0.96))) continue;

      const score = (1 - dot) * 4 + dist / (item.near ?? maxDist);
      if (score < bestScore) {
        bestScore = score;
        bestItem = item;
        bestPos = this._targetPos.clone();
      }
    }

    this.active = bestItem;
    if (bestItem && bestPos && (mode === 'walk' || mode === 'eva')) {
      const distToBest = bestPos.distanceTo(camPos);
      this.marker.visible = distToBest > 2.4;
      if (this.marker.visible) {
        this.marker.position.copy(bestPos);
        this.marker.quaternion.copy(camera.quaternion);
        const sc = bestItem.focusRadius ?? clamp(distToBest * 0.023, 0.09, 0.44);
        this.marker.scale.setScalar(sc);
      }
    } else {
      this.marker.visible = false;
    }
    return bestItem;
  }

  triggerActive() { return this.trigger(this.active); }

  trigger(item) {
    if (!item) return false;
    item.onInteract?.(item);
    return true;
  }
}
