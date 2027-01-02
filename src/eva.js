import * as THREE from 'three';
import { noGlow } from './builder.js';
import { gap, misses, Detour } from './guide.js';
import { TETHER_MAX } from './worldData.js';

// Spacewalk outside the Shearwater. The suit is a free-flying thruster pack on a
// tether: collisions are ray tests against the real exterior hull meshes, and
// five hull sensor nodes around the ship can be recalibrated by hand.

const SUIT_RADIUS = 0.75;
const LAMP_OFFSET = new THREE.Vector3(0.4, -0.1, -0.4); // the lamp's light, from the helmet camera

// Each node is placed by firing a ray at the hull from outside, so it always
// sits on the actual surface whatever the hull geometry is.
const NODE_SPECS = [
  { id: 'dorsal', name: 'Dorsal Spine', from: [-9, 40, 1.8], dir: [0, -1, 0] },
  { id: 'prow', name: 'Bow Array', from: [60, -0.2, 0], dir: [-1, 0, 0] },
  { id: 'port', name: 'Port Flank', from: [14, 2.3, -40], dir: [0, 0, 1] },
  { id: 'keel', name: 'Ventral Keel', from: [2, -40, 0.5], dir: [0, 1, 0] },
  { id: 'aft', name: 'Engineering Block', from: [-21.5, 2, 40], dir: [0, 0, -1] },
];

export const EVA_POD_SPECS = [
  { id: 'eva-dorsal', name: 'Dorsal Salvage Capsule', local: [10, 14.8, 4.5], reward: { sungold: 8, beryl: 10 } },
  { id: 'eva-port', name: 'Port Telemetry Cache', local: [-4, 3.2, -13.8], reward: { sungold: 6, core: 1 } },
  { id: 'eva-keel', name: 'Ventral Cargo Pod', local: [5, -10.4, 9.6], reward: { beryl: 8, quartz: 12 } },
];

// The ship as two boxes, the hull and the flight deck on its starboard side, and
// points in the open all round them, for finding a way from one side to another.
const HULL = [
  { lo: { x: -32.5, y: -6.2, z: -9.8 }, hi: { x: 35, y: 12.6, z: 9.8 } },
  { lo: { x: -15, y: -8.6, z: 3 }, hi: { x: 11.8, y: -2.4, z: 21.8 } },
];
const ROUND = [[17, 0], [17, -14], [3, -14], [-11, -14], [-12.5, 0], [-12.5, 14], [-12.5, 26], [2, 26], [3, 14], [17, 14]]; // y, z
const ALONG = [-37, -18, 0, 18, 39.5]; // x

export class EvaSystem {
  constructor(starship, { mats, origin, hatchLocal, scene, lampLight = null }) {
    this.starship = starship;
    this.active = false;
    this.taut = false;
    this.thrust = 0;

    const group = new THREE.Group();
    this.group = group;
    this.origin = new THREE.Vector3(origin.x, origin.y, origin.z);

    // --- exterior airlock hatch on the starboard lower flank
    const hatch = new THREE.Group();
    hatch.position.set(hatchLocal.x, hatchLocal.y, hatchLocal.z);
    const frame = new THREE.Mesh(new THREE.CylinderGeometry(1.02, 1.02, 0.2, 20).rotateX(Math.PI / 2), mats.frame);
    const door = new THREE.Mesh(new THREE.CylinderGeometry(0.78, 0.78, 0.26, 20).rotateX(Math.PI / 2), mats.door);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.09, 0.34), mats.panelDark);
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.1, 0.08), mats.greenLamp);
    lamp.position.set(0, 1.2, 0.1);
    hatch.add(frame, door, bar, lamp);
    for (const sx of [-1.35, 1.35]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.5, 0.07), mats.amberLamp);
      rail.position.set(sx, 0, 0.16);
      hatch.add(rail);
    }
    group.add(hatch);
    this.hatchWorld = new THREE.Vector3(origin.x + hatchLocal.x, origin.y + hatchLocal.y, origin.z + hatchLocal.z);
    this.anchor = this.hatchWorld.clone().add(new THREE.Vector3(0, -0.5, 0.3));
    this.startPos = this.hatchWorld.clone().add(new THREE.Vector3(0, 0.1, 3.2));
    this.hatchOut = this.hatchWorld.clone().add(new THREE.Vector3(0, 4.5, 10));

    // --- hull meshes the suit collides with: the exterior shell only
    starship.group.updateMatrixWorld(true);
    this.colliders = [];
    starship.group.traverse((o) => {
      if (!o.isMesh || o.material?.transparent) return;
      for (let p = o; p; p = p.parent) if (p === starship.interior) return;
      this.colliders.push(o);
    });
    this.ray = new THREE.Raycaster();
    this._dir = new THREE.Vector3();
    this._n = new THREE.Vector3();
    this._v = new THREE.Vector3();
    this._hits = [];

    // --- helmet lamp: a volumetric beam plus a warm work light, mounted on a
    // group that tracks the camera every frame. The beam is layer 1 so the normal
    // pass never inks it. The light stays in the scene, visible, and is switched
    // by intensity: a change in the number of visible lights rebuilds every lit
    // shader mid-frame.
    const lampGroup = new THREE.Group();
    const lampGeo = new THREE.ConeGeometry(2.4, 24, 14, 1, true);
    lampGeo.rotateZ(Math.PI / 2);
    // the tip starts 0.35 m in front of the helmet, so the body of the beam is
    // visible instead of a rim floating at the near plane
    lampGeo.translate(12.35, 0, 0); // tip at the helmet, wide end 24 m out
    // the helmet lamp is the hero light of the spacewalk: brighter than the
    // vehicle beams (which stay subtle), a clone of the shared beam material
    const lampBeamMat = mats.beam.clone();
    lampBeamMat.opacity = 0.3;
    const lampBeam = new THREE.Mesh(lampGeo, lampBeamMat);
    lampBeam.layers.set(1);
    // rotate so the +x-extending beam points along the camera's forward axis
    lampBeam.rotation.y = Math.PI / 2;
    const resolvedLampLight = lampLight || new THREE.PointLight(0xffe6c0, 0, 34, 1.7);
    resolvedLampLight.intensity = 0;
    lampGroup.add(lampBeam);
    lampGroup.visible = false;
    if (scene) {
      scene.add(lampGroup);
      if (!lampLight) scene.add(resolvedLampLight);
    }
    this.lampGroup = lampGroup;
    this.lampLight = resolvedLampLight;
    this.lampOn = false;

    // --- sensor nodes
    this.nodes = [];
    const baseGeo = new THREE.CylinderGeometry(0.42, 0.55, 0.3, 8);
    const mastGeo = new THREE.CylinderGeometry(0.05, 0.05, 1.1, 6);
    const ringGeo = new THREE.TorusGeometry(0.52, 0.045, 8, 28);
    const dishGeo = new THREE.ConeGeometry(0.3, 0.22, 10, 1, true);
    const up = new THREE.Vector3(0, 1, 0);
    for (const spec of NODE_SPECS) {
      const from = new THREE.Vector3(...spec.from).add(this.origin);
      const dir = new THREE.Vector3(...spec.dir);
      this.ray.set(from, dir);
      this.ray.far = 80;
      const hit = this.ray.intersectObjects(this.colliders, false)[0];
      const point = hit ? hit.point : from.clone().addScaledVector(dir, 34);
      const normal = dir.clone().negate();
      const node = new THREE.Group();
      node.position.copy(point).sub(this.origin);
      node.quaternion.setFromUnitVectors(up, normal);
      const ringMat = new THREE.MeshBasicMaterial({ color: 0xffc864 });
      const base = new THREE.Mesh(baseGeo, mats.shipHullDark);
      base.position.y = 0.15;
      const mast = new THREE.Mesh(mastGeo, mats.frame);
      mast.position.y = 0.85;
      const dish = new THREE.Mesh(dishGeo, noGlow(new THREE.MeshBasicMaterial({ color: 0xe6edf7, side: THREE.DoubleSide })));
      dish.position.y = 1.45;
      dish.rotation.x = Math.PI;
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.y = 0.95;
      ring.rotation.x = Math.PI / 2;
      node.add(base, mast, dish, ring);
      group.add(node);
      this.nodes.push({
        id: spec.id,
        name: spec.name,
        group: node,
        ring,
        ringMat,
        normal,
        // where the player aims: the ring, in world space
        world: point.clone().addScaledVector(normal, 0.95),
        out: point.clone().addScaledVector(normal, 6), // well clear of the hull
        done: false,
      });
    }
    const open = ALONG.flatMap((x) => ROUND.map(([y, z]) => new THREE.Vector3(x, y, z).add(this.origin)));
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    this.round = new Detour(open, (p, q) => {
      a.subVectors(p, this.origin);
      b.subVectors(q, this.origin);
      return HULL.every((box) => misses(a, b, box));
    });

    // --- drifting orbital salvage pods outside the hull (within tether reach)
    this.pods = [];
    const podCoreGeo = new THREE.OctahedronGeometry(0.56, 0);
    const podHaloGeo = new THREE.TorusGeometry(0.95, 0.045, 6, 22);
    const podCoreMat = new THREE.MeshBasicMaterial({ color: 0xffd266, fog: false });
    const podHaloMat = new THREE.MeshBasicMaterial({ color: 0x7ef6ff, transparent: true, opacity: 0.78, fog: false });
    for (const spec of EVA_POD_SPECS) {
      const podGroup = new THREE.Group();
      podGroup.position.set(...spec.local);
      const core = new THREE.Mesh(podCoreGeo, podCoreMat);
      const halo = new THREE.Mesh(podHaloGeo, podHaloMat);
      core.layers.set(1);
      halo.layers.set(1);
      podGroup.add(core, halo);
      group.add(podGroup);
      this.pods.push({
        id: spec.id,
        name: spec.name,
        reward: spec.reward,
        group: podGroup,
        core,
        halo,
        baseY: spec.local[1],
        world: new THREE.Vector3(...spec.local).add(this.origin),
        collected: false,
      });
    }

    // --- tether: a sagging line from the airlock to the suit
    const SEG = 20;
    this._tetherPos = new Float32Array((SEG + 1) * 3);
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(this._tetherPos, 3));
    this.tether = new THREE.Line(tg, new THREE.LineBasicMaterial({ color: 0xffd9a0 }));
    this.tether.frustumCulled = false;
    this.tether.visible = false;
    group.add(this.tether);
    this._seg = SEG;
    starship.group.add(group); // after the collider sweep, so the suit never collides with its own props
  }

  setLamp(on) {
    this.lampOn = Boolean(on);
    this.lampGroup.visible = this.lampOn;
    this.lampLight.intensity = this.lampOn && this.active ? 26 : 0;
    return this.lampOn;
  }

  // Toggle the helmet lamp and report the new state (mirrors rover/shuttle toggles).
  toggleLamp() {
    return this.setLamp(!this.lampOn);
  }

  setDone(ids) {
    for (const n of this.nodes) {
      n.done = ids.has(n.id);
      n.ringMat.color.setHex(n.done ? 0x7fffe0 : 0xffc864);
    }
  }

  setPodsCollected(ids) {
    for (const p of this.pods) {
      p.collected = Boolean(ids?.has?.(p.id));
      p.group.visible = !p.collected;
    }
  }

  nearestOpenPod(pos) {
    let best = null;
    for (const p of this.pods) {
      if (p.collected) continue;
      const d = p.world.distanceTo(pos);
      if (!best || d < best.dist) best = { pod: p, dist: d };
    }
    return best;
  }

  nearestOpenNode(pos) {
    let best = null;
    for (const n of this.nodes) {
      if (n.done) continue;
      const d = n.world.distanceTo(pos);
      if (!best || d < best.dist) best = { node: n, dist: d };
    }
    return best;
  }

  // Where to go from `pos` for the nearest sensor that is still out of line, or
  // back to the airlock after the last: round the ship, not through it.
  wayFrom(pos) {
    const node = this.nearestOpenNode(pos)?.node;
    const goal = node
      ? { id: `hullNode:${node.id}`, name: node.name.toUpperCase(), pos: node.world, out: node.out }
      : { id: 'evaReturn', name: 'AIRLOCK', pos: this.hatchWorld, out: this.hatchOut };
    return { ...goal, ...this.round.next(pos, goal, (p) => this._sees(pos, p)) };
  }

  _sees(from, to) {
    this._dir.subVectors(to, from).normalize();
    this.ray.set(from, this._dir);
    this.ray.far = Math.max(0.1, gap(from, to) - 0.6);
    this._hits.length = 0;
    this.ray.intersectObjects(this.colliders, false, this._hits);
    return this._hits.length === 0;
  }

  // Moves `pos` by `vel * dt`, stopping at the hull and keeping the tether length.
  resolve(pos, vel, dt) {
    let step = vel.length() * dt;
    if (step > 1e-5) {
      this._dir.copy(vel).normalize();
      // two passes: the second lets the suit slide along the surface it touched
      for (let pass = 0; pass < 2 && step > 1e-5; pass++) {
        this.ray.set(pos, this._dir);
        this.ray.far = step + SUIT_RADIUS;
        this._hits.length = 0;
        this.ray.intersectObjects(this.colliders, false, this._hits);
        const hit = this._hits[0];
        if (!hit) {
          pos.addScaledVector(this._dir, step);
          break;
        }
        const travel = Math.max(0, hit.distance - SUIT_RADIUS);
        pos.addScaledVector(this._dir, travel);
        this._n.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
        if (this._n.dot(this._dir) > 0) this._n.negate();
        vel.addScaledVector(this._n, -vel.dot(this._n));
        step = Math.min(step - travel, vel.length() * dt);
        if (step > 1e-5) this._dir.copy(vel).normalize();
      }
    }
    const out = this._v.subVectors(pos, this.anchor);
    const len = out.length();
    this.taut = len > TETHER_MAX - 6;
    if (len > TETHER_MAX) {
      out.multiplyScalar(1 / len);
      pos.copy(this.anchor).addScaledVector(out, TETHER_MAX);
      const away = vel.dot(out);
      if (away > 0) vel.addScaledVector(out, -away * 1.3); // the line snaps taut and tugs back
    }
    this.tetherLength = Math.min(len, TETHER_MAX);
  }

  update(dt, t, { active, camera }) {
    this.active = active;
    this.tether.visible = active;
    // The helmet lamp follows the view in world space, wherever the suit floats —
    // but never past the spacewalk, or a stray beam would hang in the bay.
    this.lampGroup.visible = active && this.lampOn;
    if (this.lampOn && active) {
      camera.getWorldPosition(this.lampGroup.position);
      camera.getWorldQuaternion(this.lampGroup.quaternion);
      this.lampLight.position.copy(LAMP_OFFSET).applyQuaternion(this.lampGroup.quaternion).add(this.lampGroup.position);
    }
    this.lampLight.intensity = active && this.lampOn ? 26 : 0;
    // The tether reads faintly glowing while slack and turns amber-hot when taut,
    // so the player can see the line snap before the suit starts tugging back.
    this.tether.material.color.setHex(this.taut ? 0xff9a6a : 0xffd9a0);
    for (const n of this.nodes) {
      const s = n.done ? 1 : 1 + 0.16 * Math.sin(t * 3.2 + n.world.x);
      n.ring.scale.setScalar(s);
      n.ring.rotation.z = t * (n.done ? 0.3 : 1.1);
    }
    for (let i = 0; i < this.pods.length; i++) {
      const p = this.pods[i];
      if (p.collected) continue;
      p.core.rotation.y = t * 1.1 + i;
      p.core.rotation.x = t * 0.65;
      p.halo.rotation.x = t * 1.3 + i * 0.7;
      p.halo.rotation.y = t * 0.9;
      p.group.position.y = p.baseY + Math.sin(t * 1.6 + i * 2.1) * 0.24;
    }
    if (!active) return;
    // clip the line to the suit's waist so it trails behind and below the view
    const end = this._v.set(0.25, -0.55, 0.25).applyQuaternion(camera.quaternion).add(camera.position);
    const a = this.anchor;
    const slack = Math.max(0, 1 - a.distanceTo(end) / TETHER_MAX);
    const sag = Math.min(4, a.distanceTo(end) * 0.12) * slack;
    for (let i = 0; i <= this._seg; i++) {
      const u = i / this._seg;
      const k = i * 3;
      this._tetherPos[k] = a.x + (end.x - a.x) * u - this.origin.x;
      this._tetherPos[k + 1] = a.y + (end.y - a.y) * u - Math.sin(u * Math.PI) * sag - this.origin.y;
      this._tetherPos[k + 2] = a.z + (end.z - a.z) * u + Math.sin(u * Math.PI * 2) * sag * 0.25 - this.origin.z;
    }
    this.tether.geometry.attributes.position.needsUpdate = true;
  }
}
