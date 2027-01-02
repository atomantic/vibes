// Screen-facing ink strokes with world-space endpoints. A single batch holds
// muzzle petals, contrails, sparks and expanding pressure rings. The depth
// test is the scene's, so a flash can't shine through the back of a wall.
import * as THREE from 'three';

const V = THREE.Vector3, Color = THREE.Color;
const STREAK = 0, STAR = 1, RING = 2, GLINT = 3, SMOKE = 4;
const LIMIT = 640, TAU = Math.PI * 2;
const palette = {
  rook: 0xff761b, finch: 0xff344b, ibis: 0x1bcaff, shrike: 0xa354ff, afterglow: 0xffbf20,
  kestrel: 0x5be4ff, helion: 0xff6e1f, vortex: 0xb866ff, solaris: 0xffcb47, tempest: 0x54ecff,
  glacier: 0x6cf0ff, eclipse: 0xd98aff,
  speeder: 0x62f2ff, turret: 0xff5a6e, grenade: 0xffd24a,
  lance: 0x35efde, rover: 0x43ccff, enemy: 0xff3946,
  hot: 0xffefa1, plasma: 0xc4fffe, dust: 0xb47f8c, spore: 0x43ffcf, mist: 0xb29ab0,
  rockChip: 0xd99b7c, rockGlow: 0xff9a52, metalSpark: 0xfff0b8, metalArc: 0x72e8ff,
  crystalPrism: 0x68f7ff, crystalViolet: 0xe07cff,
};
const colors = Object.fromEntries(Object.entries(palette).map(([k, v]) => [k, new Color(v)]));
const vertexShader = /* glsl */ `
  attribute vec4 head, tail, tint;
  attribute vec2 brush;
  varying vec2 p;
  varying vec4 ink;
  varying float kind;
  void main() {
    vec4 a = viewMatrix * vec4(head.xyz, 1.);
    vec4 b = viewMatrix * vec4(tail.xyz, 1.);
    kind = brush.x;
    ink = tint;
    p = position.xy;
    if (kind < .5) {
      // Project the endpoints before constructing a perpendicular, even
      // for a round travelling almost exactly along the sight line.
      vec2 axis = a.xy * b.z - b.xy * a.z;
      axis = dot(axis,axis) > 1e-10 ? normalize(axis) : vec2(0.,1.);
      float t = p.x * .5 + .5;
      a = mix(b, a, t);
      a.xy += vec2(axis.y, -axis.x) * p.y * mix(tail.w, head.w, t);
    } else {
      float c = cos(brush.y), s = sin(brush.y);
      a.xy += mat2(c,s,-s,c) * p * vec2(head.w, tail.w);
    }
    gl_Position = projectionMatrix * a;
  }
`;
const fragmentShader = /* glsl */ `
  varying vec2 p;
  varying vec4 ink;
  varying float kind;
  void main() {
    float d = length(p), alpha, white = 0.;
    if (kind < .5) {
      float edge = abs(p.y);
      alpha = (1. - smoothstep(.57,1.,edge)) * (.65 + .35 * p.x);
      white = (1. - smoothstep(.09,.45,edge)) * smoothstep(-.85,.5,p.x);
    } else if (kind < 1.5) {
      // A faceted, asymmetric six-lobed bloom with a hot central knot.
      float a = atan(p.y,p.x);
      float petals = pow(.5+.5*cos(a*6.), 8.)*(.61+.23*sin(3.*a+.7));
      float edge = d / (.22 + petals + .05*cos(11.*a));
      alpha = max(1.-smoothstep(.82,1.,edge), .62*pow(max(0.,1.-d),2.));
      white = max(1.-smoothstep(.10,.23,d), 1.-smoothstep(.31,.62,edge));
    } else if (kind < 2.5) {
      float a = atan(p.y,p.x);
      float band = abs(d-.8);
      float w = max(.038,fwidth(d));
      alpha = (1.-smoothstep(.01,w+.025,band)) * smoothstep(-.97,-.58,sin(3.*a+.9));
      white = .4;
    } else if (kind < 3.5) {
      alpha = max(1.-smoothstep(.25,.48,d), .52*max(0.,1.-d));
      white = 1.-smoothstep(.14,.32,d);
    } else {
      float a = atan(p.y,p.x);
      alpha = .55*(1.-smoothstep(.37,.85,d+.08*sin(a*5.)));
    }
    gl_FragColor = vec4(mix(ink.rgb,vec3(1.),white),alpha * ink.a);
  }
`;

class Strokes {
  constructor(scene) {
    const base = new THREE.PlaneGeometry(2, 2);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setIndex(base.index);
    geometry.setAttribute('position', base.attributes.position);
    for (const id of ['head', 'tail', 'tint', 'brush']) {
      const n = id === 'brush' ? 2 : 4;
      const attr = new THREE.InstancedBufferAttribute(new Float32Array(LIMIT * n), n);
      geometry.setAttribute(id, attr.setUsage(THREE.DynamicDrawUsage));
    }
    this.attrs = geometry.attributes;
    this.mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
      vertexShader, fragmentShader, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      forceSinglePass: true,
    }));
    this.mesh.renderOrder = 8;
    this.mesh.layers.set(1);
    this.mesh.visible = this.mesh.frustumCulled = false;
    this.count = geometry.instanceCount = 0;
    scene.add(this.mesh);
  }

  add(a, b, aw, bw, color, opacity = 1, kind = STREAK, angle = 0) {
    if (this.count >= LIMIT || opacity < 0.015) return;
    const i = this.count++;
    const { head, tail, tint, brush } = this.attrs;
    head.setXYZW(i, a.x, a.y, a.z, aw);
    tail.setXYZW(i, b.x, b.y, b.z, bw);
    tint.setXYZW(i, color.r, color.g, color.b, opacity);
    brush.setXY(i, kind, angle);
  }

  flush(visible) {
    this.mesh.visible = visible && this.count > 0;
    this.mesh.geometry.instanceCount = this.count;
    if (this.mesh.visible) {
      for (const name of ['head', 'tail', 'tint', 'brush']) {
        const attr = this.attrs[name];
        attr.clearUpdateRanges();
        attr.addUpdateRange(0, this.count * attr.itemSize);
        attr.needsUpdate = true;
      }
    }
    this.count = 0;
  }
}

const a = new V(), b = new V(), right = new V(), up = new V(), v = new V();
const across = (dir) => {
  right.set(-dir.z, 0, dir.x);
  if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
  right.normalize();
  up.crossVectors(right, dir);
};
function radial(angle, length) {
  return v.copy(right).multiplyScalar(Math.cos(angle) * length).addScaledVector(up, Math.sin(angle) * length);
}

export class WeaponFx {
  constructor(scene, reducedMotion = false, { lightPool = null } = {}) {
    this.reduced = reducedMotion;
    this.strokes = new Strokes(scene);
    this.particles = Array.from({ length: 256 }, () => ({ ttl: 0, pos: new V(), vel: new V() }));
    this.scorches = Array.from({ length: 24 }, () => ({ ttl: 0, life: 1, pos: new V(), color: colors.rockGlow, size: 0.24, angle: 0 }));
    this.index = 0;
    this.scorchIndex = 0;
    if (lightPool) {
      this.light = lightPool.register({
        color: 0xff7711,
        intensity: 0,
        distance: 3.6,
        decay: 1.55,
        priority: 10,
        snap: true,
      });
    } else {
      this.light = new THREE.PointLight(0xff7711, 0, 3.6, 1.55);
      // Keep the light count constant to avoid a shader rebuild on the first shot.
      scene.add(this.light);
    }
    this.reset();
  }

  reset() {
    for (const p of this.particles) p.ttl = 0;
    for (const s of this.scorches) s.ttl = 0;
    this.light.intensity = this.lightTime = this.strength = 0;
    this.strokes.flush(false);
  }

  _spawnScorch(origin, color, size, duration) {
    const s = this.scorches[this.scorchIndex++ % this.scorches.length];
    s.pos.copy(origin);
    s.color = color;
    s.size = size;
    s.ttl = s.life = duration;
    s.angle = Math.random() * TAU;
  }

  _spawn(kind, origin, velocity, color, size, duration, alpha = 1, gravity = 0, fixed = false) {
    const p = this.particles[this.index++ % this.particles.length];
    p.kind = kind; p.pos.copy(origin); p.vel.copy(velocity);
    p.color = color; p.size = size; p.ttl = p.life = duration;
    p.angle = Math.random() * TAU;
    p.alpha = alpha; p.gravity = gravity; p.fixed = fixed;
  }

  discharge(pos, dir, id, power = 1, hot = false) {
    const color = colors[id], scale = power * (this.reduced ? 0.6 : 1);
    const lance = id === 'lance';
    this.light.position.copy(pos).addScaledVector(dir, 0.19);
    this.light.color.copy(color);
    this.lightTime = 0.095;
    this.strength = this.reduced ? 0 : 0.55 * power;
    across(dir);
    const front = a.copy(pos).addScaledVector(dir, 0.09);
    this._spawn(STAR, front, v.copy(dir).multiplyScalar(1.5), color, 0.25 * scale, lance ? 0.13 : 0.088);
    this._spawn(GLINT, front, v.copy(dir).multiplyScalar(3.4), hot ? colors.plasma : color, 0.117 * scale, 0.091);
    if (this.reduced) return;
    const n = lance ? 11 : id === 'finch' ? 8 : 5;
    for (let i = 0; i < n; i++) {
      const speed = (i % 2 ? 1 : 0.38) * scale;
      const velocity = radial(i * TAU / n + Math.random() * 0.4, speed * 3).addScaledVector(dir, 4 + Math.random() * 10);
      this._spawn(STREAK, front, velocity, i % 3 === 0 ? colors.hot : color, (0.006 + Math.random() * 0.01) * scale, 0.08 + Math.random() * 0.088);
    }
    if (hot || lance || id === 'ibis') this._spawn(RING, front, v.copy(dir).multiplyScalar(8), hot ? colors.spore : color, 0.26 * scale, 0.16);
    this._spawn(SMOKE, front, v.copy(up).multiplyScalar(0.45).addScaledVector(dir, 1.3), colors.mist, 0.105 * scale, 0.32, 0.36);
  }

  // Twin coolant valves on the grip. Exhaust shoots clear of the bore, then
  // hangs in world space while the player swings away. Keep the reticle free.
  vent(hand) {
    if (this.reduced) return;
    for (const side of [-1, 1]) {
      a.set(side * 0.056, 0.053, -0.11).applyMatrix4(hand.matrixWorld);
      for (let i = 0; i < 5; i++) {
        v.set(side * (0.86 + 0.12 * i), 0.09 + 0.14 * i, -0.42 + 0.12 * i).applyQuaternion(hand.quaternion);
        this._spawn(STREAK, a, v, i % 2 ? colors.spore : colors.plasma, 0.007, 0.105 + 0.02 * i, 0.92);
        this._spawn(SMOKE, a, v.multiplyScalar(0.48), colors.lance, 0.076, 0.32 + 0.04 * i, 0.38, -0.26);
      }
      this._spawn(GLINT, a, v.set(0, 0, 0), colors.plasma, 0.046, 0.125);
    }
  }

  // One short wake per projectile. A long rail slug sheds ion rings, the
  // bow trails a pair of gold barbs and the repeater paints twin violet arcs.
  tracer(bolt, frame) {
    const { pos, dir, distance: d } = bolt;
    const id = frame.id, color = colors[id];
    const rail = id === 'ibis', bow = id === 'afterglow', split = frame.pellets > 1;
    const radius = (bow ? 0.13 : split ? 0.042 : 0.075) * (1 + Math.min(1.7, d / 32));
    const length = Math.min(d, rail ? 8 : split ? 1.45 : 3.2);
    if (!length) return;
    a.copy(pos).addScaledVector(dir, -length);
    this.strokes.add(pos, a, radius * 2, 0, color, 0.32);
    this.strokes.add(pos, a, radius, 0, color);
    this.strokes.add(pos, pos, radius * 2.45, radius * 2.45, color, 1, GLINT);
    if (this.reduced || id === 'finch') return;
    across(dir);
    if (bow || id === 'shrike') {
      const angle = d * 0.42 + (bolt.pellet ? Math.PI : 0);
      for (const side of bow ? [-1, 1] : [1]) {
        a.copy(pos).addScaledVector(dir, -length * 0.67).add(radial(angle, side * radius * 4));
        b.copy(pos).addScaledVector(dir, -length);
        this.strokes.add(pos, a, radius * 0.48, radius * 0.14, color);
        this.strokes.add(a, b, radius * 0.16, 0, color, 0.8);
      }
    }
    const mark = Math.floor(d / (rail ? 4 : 2.7));
    if (mark > bolt.mark && d < 70) {
      bolt.mark = mark;
      if (rail) this._spawn(RING, pos, v.copy(dir).multiplyScalar(3), color, 0.32 + d * 0.009, 0.16, 0.85);
      else this._spawn(STREAK, pos, radial(Math.random() * TAU, 2).addScaledVector(dir, 6), color, radius * 0.36, 0.135, 0.82);
    }
  }

  // At close range a fast shot can land on the very tick it leaves the
  // barrel. Retain just the last few metres of that path for two frames.
  residue(from, dir, distance, frame) {
    if (this.reduced || distance < 0.14) return;
    const length = Math.min(distance, frame.id === 'ibis' ? 5 : 1.8);
    a.copy(from).addScaledVector(dir, distance);
    this._spawn(STREAK, a, v.copy(dir).multiplyScalar(length / 0.055), colors[frame.id],
      frame.pellets > 1 ? 0.027 : 0.053, 0.055, 0.75, 0, true);
  }

  // A snap of light followed by spaced, travelling induction rings. The
  // lance deals damage immediately; no delayed second hit lives in this wake.
  lance(from, to, id, power = 1) {
    const length = from.distanceTo(to);
    if (length < 0.01) return;
    const dir = new V().subVectors(to, from).divideScalar(length);
    const color = colors[id], accent = id === 'rover' ? color : colors.lance;
    this.discharge(from, dir, id === 'rover' ? id : 'lance', power);
    const speed = Math.max(1, length / 0.055);
    this._spawn(STREAK, to, v.copy(dir).multiplyScalar(speed), accent, 0.039 * power, 0.078, 1, 0, true);
    const sections = Math.min(36, Math.ceil(length / 0.85));
    across(dir);
    for (let i = 0; i < sections; i++) {
      const d = i * length / sections;
      const radius = Math.min(d * 0.038, 0.28) * power;
      a.copy(from).addScaledVector(dir, d);
      if (i % 3 === 1) this._spawn(RING, a, v.copy(dir).multiplyScalar(3), accent, (0.23 + d * 0.017) * power, 0.21, 0.78);
      if (this.reduced) continue;
      const k = i * 1.2;
      a.add(radial(k, radius));
      b.copy(from).addScaledVector(dir, (i + 1) * length / sections).add(radial(k + 1.2, radius));
      this._spawn(STREAK, b, v.subVectors(b, a).multiplyScalar(18), color, 0.026 * power, 0.11 + i / sections * 0.11, 1, 0, true);
    }
  }

  impact(pos, dir, id, kind, power = 1) {
    const soft = kind === 'fungal' || kind === 'wildlife';
    const hot = kind === 'critical' || kind === 'armor';
    const isRock = kind === 'rock' || kind === 'ground';
    const isMetal = kind === 'metal' || kind === 'hull';
    const isCrystal = kind === 'crystal' || kind === 'ore';
    const color = soft ? colors.spore
      : kind === 'critical' ? colors.hot
        : isCrystal ? colors.crystalPrism
          : isMetal ? colors.metalSpark
            : isRock ? colors.rockGlow
              : (colors[id] ?? colors.hot);
    const scale = power * (this.reduced ? 0.65 : 1);
    a.copy(pos).addScaledVector(dir, -0.065);
    this._spawn(STAR, a, v.copy(dir).multiplyScalar(-0.7), color, (hot ? 1.13 : isMetal ? 0.96 : 0.85) * scale, 0.117);
    if (isRock || isMetal || isCrystal) {
      const scorchColor = isCrystal ? colors.crystalViolet : isMetal ? colors.metalSpark : colors.rockGlow;
      const scorchDur = isMetal ? 0.92 : isCrystal ? 0.88 : 0.82;
      this._spawnScorch(a, scorchColor, (isMetal ? 0.28 : isCrystal ? 0.3 : 0.25) * scale, scorchDur);
    }
    if (this.reduced) return;
    this._spawn(RING, a, v.copy(dir).multiplyScalar(-1.1), isCrystal ? colors.crystalViolet : color, scale * (soft ? 0.97 : isCrystal ? 0.78 : 0.64), 0.215, 0.85);
    across(dir);
    // On a weak-point hit, four long gold pen strokes break out through
    // the ring. The empty centre leaves the next target readable.
    if (kind === 'critical') {
      for (let i = 0; i < 4; i++) {
        const angle = (i + 0.5) * Math.PI / 2;
        b.copy(a).add(radial(angle, 0.24 * scale));
        const velocity = radial(angle, (i % 2 ? 5.6 : 3.9) * scale).addScaledVector(dir, -0.96);
        this._spawn(STREAK, b, velocity, colors.hot, 0.061 * scale, 0.21);
        this._spawn(GLINT, b, velocity.multiplyScalar(0.71), colors.plasma, 0.087 * scale, 0.18);
      }
    }
    if (isMetal) {
      // High-velocity narrow-ricochet welding sparks (white-hot gold + electric cyan)
      const n = Math.ceil(11 * scale);
      for (let i = 0; i < n; i++) {
        const vel = radial(i * TAU / n + Math.random() * 0.22, 2.8 + Math.random() * 8.5).addScaledVector(dir, -(2.4 + Math.random() * 5.2));
        vel.y += 2.2;
        this._spawn(STREAK, a, vel, i % 3 === 0 ? colors.metalArc : colors.metalSpark,
          0.032 * scale, 0.16 + Math.random() * 0.22, 1, 10.5);
      }
    } else if (isCrystal) {
      // Wide prismatic diamond-glint scatter (dichroic cyan + violet)
      const n = Math.ceil(10 * scale);
      for (let i = 0; i < n; i++) {
        const vel = radial(i * TAU / n + Math.random() * 0.35, 1.8 + Math.random() * 5.8).addScaledVector(dir, -(1.2 + Math.random() * 3.4));
        vel.y += 2.6;
        const c = i % 3 === 0 ? colors.plasma : i % 2 ? colors.crystalPrism : colors.crystalViolet;
        this._spawn(i % 2 ? GLINT : STREAK, a, vel, c,
          (i % 2 ? 0.105 : 0.038) * scale, 0.2 + Math.random() * 0.3, 0.96, 4.5);
      }
    } else if (isRock) {
      // Heavy warm ochre/ember rock grit + Serath dust puffs
      const n = Math.ceil(8 * scale);
      for (let i = 0; i < n; i++) {
        const vel = radial(i * TAU / n + Math.random() * 0.3, 1.2 + Math.random() * 4.8).addScaledVector(dir, -(0.8 + Math.random() * 3.2));
        vel.y += 2.4;
        this._spawn(STREAK, a, vel, i % 3 === 0 ? colors.rockGlow : colors.rockChip,
          0.038 * scale, 0.14 + Math.random() * 0.2, 1, 16);
      }
      for (let i = 0; i < 3; i++) this._spawn(SMOKE, a, v.set(Math.random() * 3 - 1.5, 1.3, Math.random() * 3 - 1.5), colors.dust, 0.42 * scale, 0.44, 0.74);
    } else {
      const n = Math.ceil((hot ? 13 : 8) * scale);
      for (let i = 0; i < n; i++) {
        const vel = radial(i * TAU / n + Math.random() * 0.25, 1 + Math.random() * (soft ? 2 : 7)).addScaledVector(dir, -Math.random() * 4);
        vel.y += soft ? 1.8 : 2;
        this._spawn(soft ? GLINT : STREAK, a, vel, i % 3 ? color : soft ? colors.plasma : colors.hot,
          (soft ? 0.115 : 0.036) * scale, 0.15 + Math.random() * (soft ? 0.42 : 0.2), 1, soft ? 2 : 11);
      }
    }
  }

  // Stylized graphic-novel burst for Elemental Reactions, Volatile Nova and Ricochet Prism.
  reaction(pos, kind, power = 1) {
    const scale = power * (this.reduced ? 0.6 : 1);
    const primary = kind === 'thermal' ? colors.helion
      : kind === 'superconduct' ? colors.ibis
        : kind === 'singularity' ? colors.vortex
          : kind === 'overload' ? colors.lance
            : kind === 'fracture' ? colors.glacier
              : kind === 'plasmaArc' ? colors.solaris
                : kind === 'ricochet' ? colors.afterglow
                  : colors.hot;
    const secondary = kind === 'thermal' ? colors.kestrel
      : kind === 'singularity' ? colors.afterglow
        : kind === 'fracture' ? colors.eclipse
          : kind === 'plasmaArc' ? colors.tempest
            : colors.plasma;
    const implode = kind === 'singularity' || kind === 'fracture';
    this._spawn(STAR, pos, v.set(0, 0.4, 0), primary, 1.15 * scale, 0.16);
    this._spawn(RING, pos, v.set(0, 0.2, 0), primary, 1.45 * scale, 0.28, 0.92);
    if (this.reduced) return;
    this._spawn(RING, pos, v.set(0, 0.1, 0), secondary, 0.95 * scale, 0.24, 0.85);
    const count = kind === 'ricochet' ? 6 : 12;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * TAU + (i % 2) * 0.18;
      const spd = (implode ? -3.4 : 4.6) * scale * (0.7 + (i % 3) * 0.25);
      v.set(Math.cos(ang) * spd, 1.4 + (i % 3) * 0.9, Math.sin(ang) * spd);
      this._spawn(i % 2 ? STREAK : GLINT, pos, v, i % 2 ? primary : secondary,
        (i % 2 ? 0.048 : 0.11) * scale, 0.2 + (i % 3) * 0.05, 0.95, implode ? 0 : 7);
    }
  }

  update(dt, visible) {
    this.light.intensity = visible ? this.strength * (this.lightTime / 0.095) ** 2 : 0;
    this.lightTime = Math.max(0, this.lightTime - dt);
    for (const p of this.particles) {
      if (p.ttl <= 0) continue;
      const u = p.ttl / p.life, alpha = p.alpha * Math.min(1, u * 1.6);
      if (p.kind === STREAK) {
        b.copy(p.pos).addScaledVector(p.vel, p.fixed ? -0.055 : -Math.min(0.055, p.life - p.ttl + 0.004));
        this.strokes.add(p.pos, b, p.size * u, p.size * u * 0.09, p.color, alpha);
      } else {
        const grow = p.kind === RING || p.kind === SMOKE;
        const r = p.size * (grow ? 1.15 - u : Math.sqrt(u));
        this.strokes.add(p.pos, p.pos, r, r, p.color, alpha, p.kind, p.angle + 0.45 * u);
      }
      p.ttl -= dt;
      if (p.fixed) continue;
      p.vel.y -= dt * p.gravity;
      p.pos.addScaledVector(p.vel, dt);
    }
    for (const s of this.scorches) {
      if (s.ttl <= 0) continue;
      const u = s.ttl / s.life;
      const alpha = 0.52 * u * u;
      const r = s.size * (0.72 + 0.28 * Math.sqrt(u));
      this.strokes.add(s.pos, s.pos, r, r, s.color, alpha, GLINT, s.angle);
      s.ttl -= dt;
    }
    this.strokes.flush(visible);
  }
}
