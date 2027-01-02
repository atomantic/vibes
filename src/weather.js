// Living planetary weather on Serath: Clear twilight, Ion Squalls, and full
// Crystal Storms with soft feathered wind-slanted rain ribbons, terrain impact
// splash ripples, rolling atmospheric mist gusts, multi-branch forked 3D ion
// lightning, and No Man's Sky-inspired supercharged jetpack & mining bonuses.
import * as THREE from 'three';
import { clamp, damp } from './util.js';

export const WEATHER_MODES = ['auto', 'clear', 'squall', 'storm'];
// Bonus fraction each multiplier adds at full storm intensity, before Choir Attunement.
const STORM_BONUS = { jetpack: 0.55, mining: 0.5, dash: 0.35 };
const STREAK_COUNT = 380;
const SPLASH_COUNT = 120;
const MIST_COUNT = 44;
const BOLT_MAIN_SEGS = 10;
const BOLT_FORK_SEGS = 4;
const BOLT_SEG_TOTAL = BOLT_MAIN_SEGS + BOLT_FORK_SEGS * 2; // 18 line segments

const COL_CYAN = new THREE.Color(0x9ff6ff);
const COL_VIOLET = new THREE.Color(0xdcc2ff);
const COL_SILVER = new THREE.Color(0xeef6ff);
const COL_GOLD = new THREE.Color(0xffe6a6);

function makeRainTex() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  // Soft tapered teardrop streak: feathered tail at top, bright fine bead near bottom
  const g = ctx.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0.0, 'rgba(255,255,255,0)');
  g.addColorStop(0.35, 'rgba(225,245,255,0.22)');
  g.addColorStop(0.78, 'rgba(240,252,255,0.72)');
  g.addColorStop(0.92, 'rgba(255,255,255,0.95)');
  g.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  // Soft horizontal falloff so edges never look sharp/boxy
  const hg = ctx.createLinearGradient(0, 0, 16, 0);
  hg.addColorStop(0, 'rgba(255,255,255,0)');
  hg.addColorStop(0.5, 'rgba(255,255,255,1)');
  hg.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillRect(0, 0, 16, 128);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = hg;
  ctx.fillRect(0, 0, 16, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function makeMistTex() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(210,225,255,0.34)');
  g.addColorStop(0.5, 'rgba(185,175,240,0.14)');
  g.addColorStop(1, 'rgba(160,150,220,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

// Two crossed vertical quads so every rain streak is visible from every viewing azimuth
function makeCrossedRibbonGeo(w, h) {
  const hw = w * 0.5, hh = h * 0.5;
  const pos = new Float32Array([
    // Plane A (XY)
    -hw, -hh, 0,  hw, -hh, 0,  hw,  hh, 0,
    -hw, -hh, 0,  hw,  hh, 0, -hw,  hh, 0,
    // Plane B (ZY)
    0, -hh, -hw,  0, -hh,  hw,  0,  hh,  hw,
    0, -hh, -hw,  0,  hh,  hw,  0,  hh, -hw,
  ]);
  const uv = new Float32Array([
    0, 0,  1, 0,  1, 1,  0, 0,  1, 1,  0, 1,
    0, 0,  1, 0,  1, 1,  0, 0,  1, 1,  0, 1,
  ]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

export class SerathWeather {
  constructor(scene, { ground = null } = {}) {
    this.scene = scene;
    this.ground = ground;
    this.mode = 'auto'; // 'auto' | 'clear' | 'squall' | 'storm'
    this.state = 'clear'; // 'clear' | 'squall' | 'storm'
    this.intensity = 0; // 0 = clear, 0.5 = squall, 1 = full crystal storm
    this.flash = 0; // 0..1 brief lightning flash
    this.skillBonus = 1; // upgraded by Choir Attunement skill
    this._cycleT = 0;
    this._boltCool = 5;
    this._boltAge = 0;
    this._announced = 'clear';

    this.group = new THREE.Group();
    this.group.frustumCulled = false;

    // 1. Soft feathered wind-slanted raindrop streaks (crossed quads + gradient alpha texture)
    const rainTex = makeRainTex();
    const streakGeo = makeCrossedRibbonGeo(0.048, 2.15);
    const streakMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: rainTex,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    this.streaks = new THREE.InstancedMesh(streakGeo, streakMat, STREAK_COUNT);
    this.streaks.layers.set(1);
    this.streaks.frustumCulled = false;
    this.streaks.count = 0;
    this._drops = Array.from({ length: STREAK_COUNT }, (_, i) => {
      // Distribute across near (4..18m) & mid (18..34m) shells for genuine atmospheric parallax
      const ring = (i % 3 === 0) ? 16 : 32;
      const a = i * 2.39996;
      const rad = 2.2 + ((i * 17.3) % ring);
      return {
        ox: Math.cos(a) * rad,
        oy: ((i * 19.7) % 24) - 2,
        oz: Math.sin(a) * rad,
        spd: 19 + (i % 9) * 2.6,
        len: 0.72 + (i % 6) * 0.22,
        thick: 0.75 + (i % 4) * 0.2,
      };
    });
    for (let i = 0; i < STREAK_COUNT; i++) {
      const col = i % 11 === 0 ? COL_GOLD : i % 3 === 0 ? COL_CYAN : i % 3 === 1 ? COL_SILVER : COL_VIOLET;
      this.streaks.setColorAt(i, col);
    }
    if (this.streaks.instanceColor) this.streaks.instanceColor.needsUpdate = true;

    // 2. Ground impact splash ripples (delicate expanding translucent rings where raindrops hit Serath!)
    const splashGeo = new THREE.RingGeometry(0.085, 0.112, 16);
    splashGeo.rotateX(-Math.PI / 2);
    const splashMat = new THREE.MeshBasicMaterial({
      color: 0xc8f4ff,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    this.splashes = new THREE.InstancedMesh(splashGeo, splashMat, SPLASH_COUNT);
    this.splashes.layers.set(1);
    this.splashes.frustumCulled = false;
    this.splashes.count = 0;
    this._splashPool = Array.from({ length: SPLASH_COUNT }, (_, i) => ({
      ox: (((i * 61.7) % 34) - 17),
      oz: (((i * 37.3) % 34) - 17),
      age: (i / SPLASH_COUNT) * 0.42,
      dur: 0.28 + (i % 5) * 0.055,
      scale: 0.7 + (i % 4) * 0.32,
      gy: undefined,
      gx: NaN,
      gz: NaN,
    }));

    // 3. Rolling low-altitude storm mist gusts sweeping through the wind
    const mistTex = makeMistTex();
    const mistGeo = new THREE.PlaneGeometry(7.5, 3.8);
    const mistMat = new THREE.MeshBasicMaterial({
      color: 0xd8d6ff,
      map: mistTex,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.mist = new THREE.InstancedMesh(mistGeo, mistMat, MIST_COUNT);
    this.mist.layers.set(1);
    this.mist.frustumCulled = false;
    this.mist.count = 0;
    this._mistPool = Array.from({ length: MIST_COUNT }, (_, i) => ({
      ox: ((i * 53.3) % 52) - 26,
      oy: 0.6 + (i % 7) * 1.15,
      oz: ((i * 29.7) % 52) - 26,
      spd: 7.5 + (i % 5) * 1.9,
      yaw: (i * 0.85) % Math.PI,
      sc: 0.85 + (i % 5) * 0.28,
    }));

    // 4. Multi-branch forked 3D ion lightning bolt (main trunk + 2 secondary forks)
    const boltPos = new Float32Array(BOLT_SEG_TOTAL * 2 * 3);
    const boltGeo = new THREE.BufferGeometry();
    boltGeo.setAttribute('position', new THREE.BufferAttribute(boltPos, 3));
    this.boltMat = new THREE.LineBasicMaterial({
      color: 0xd4faff,
      transparent: true,
      opacity: 0,
      fog: false,
      blending: THREE.AdditiveBlending,
    });
    this.bolt = new THREE.LineSegments(boltGeo, this.boltMat);
    this.bolt.layers.set(1);
    this.bolt.frustumCulled = false;
    this.bolt.visible = false;

    this.group.add(this.streaks, this.splashes, this.mist, this.bolt);
    scene?.add(this.group);

    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._qFlat = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._s = new THREE.Vector3();
    this._p = new THREE.Vector3();
  }

  setMode(mode) {
    if (!WEATHER_MODES.includes(mode)) return;
    this.mode = mode;
  }

  // Gameplay multipliers active during Ion Squalls & Crystal Storms (amplified by Choir Attunement skill)
  get jetpackMul() { return 1 + this.intensity * STORM_BONUS.jetpack * this.skillBonus; }
  get miningMul() { return 1 + this.intensity * STORM_BONUS.mining * this.skillBonus; }
  get dashMul() { return 1 + this.intensity * STORM_BONUS.dash * this.skillBonus; }
  // Full-storm percentages for UI text; intensity is still ramping when a storm is announced.
  get peakBonusPct() {
    const pct = (bonus) => Math.round(bonus * this.skillBonus * 100);
    return { jetpack: pct(STORM_BONUS.jetpack), mining: pct(STORM_BONUS.mining) };
  }
  get label() {
    if (this.intensity >= 0.72) return 'CRYSTAL STORM';
    if (this.intensity >= 0.25) return 'ION SQUALL';
    return 'CLEAR';
  }

  _spawnBolt(anchor, t, targets = null) {
    let bx, bz, botY;
    let struck = null;
    if (Array.isArray(targets) && targets.length > 0) {
      // Prioritize conductive frontier anchors (Obsidian Monolith, base reactors, Prism Geysers) within 140 m
      const near = [];
      for (const item of targets) {
        if (!item?.pos) continue;
        const d = Math.hypot(item.pos.x - anchor.x, item.pos.z - anchor.z);
        if (d >= 10 && d <= 140) near.push(item);
      }
      if (near.length > 0) {
        struck = near[Math.floor((Math.abs(t * 7.3) + this._cycleT) % near.length)];
        bx = struck.pos.x;
        bz = struck.pos.z;
        botY = Number.isFinite(struck.pos.y) ? struck.pos.y : anchor.y - 2;
      }
    }
    if (!struck) {
      const angle = (t * 2.7 + this._cycleT) % (Math.PI * 2);
      const dist = 70 + ((t * 31) % 68);
      bx = anchor.x + Math.cos(angle) * dist;
      bz = anchor.z + Math.sin(angle) * dist;
      botY = anchor.y - 4;
    }
    const topY = Math.max(anchor.y, botY) + 98;
    const attr = this.bolt.geometry.attributes.position;

    // Build jagged main trunk points
    const pts = [];
    for (let i = 0; i <= BOLT_MAIN_SEGS; i++) {
      const u = i / BOLT_MAIN_SEGS;
      const jitter = i === 0 || i === BOLT_MAIN_SEGS ? 0 : Math.sin(i * 4.7 + t * 17) * 6.4;
      const jitterZ = i === 0 || i === BOLT_MAIN_SEGS ? 0 : Math.cos(i * 3.9 + t * 13) * 6.4;
      pts.push([bx + jitter, topY + (botY - topY) * u, bz + jitterZ]);
    }
    let idx = 0;
    for (let i = 0; i < BOLT_MAIN_SEGS; i++) {
      attr.setXYZ(idx++, ...pts[i]);
      attr.setXYZ(idx++, ...pts[i + 1]);
    }
    // Two jagged secondary forks branching off the upper/mid trunk
    const forkStarts = [3, 6];
    for (let f = 0; f < 2; f++) {
      let [fx, fy, fz] = pts[forkStarts[f]];
      const dirX = f === 0 ? 1 : -1;
      const dirZ = f === 0 ? -0.6 : 0.8;
      for (let s = 0; s < BOLT_FORK_SEGS; s++) {
        const nx = fx + dirX * (4.2 + s * 1.4) + Math.sin(t * 21 + s * 5 + f) * 2.5;
        const ny = fy - (7.5 + s * 1.8);
        const nz = fz + dirZ * (3.6 + s * 1.1) + Math.cos(t * 19 + s * 4 + f) * 2.5;
        attr.setXYZ(idx++, fx, fy, fz);
        attr.setXYZ(idx++, nx, ny, nz);
        fx = nx; fy = ny; fz = nz;
      }
    }
    attr.needsUpdate = true;
    this._boltAge = 0.34;
    this.flash = 1;
    this.bolt.visible = true;
    this.boltMat.opacity = 1;
    this.lastStrike = {
      pos: new THREE.Vector3(bx, botY, bz),
      targetKind: struck?.kind || 'terrain',
      target: struck?.target || null,
    };
    return this.lastStrike;
  }

  update(dt, t, { visible = true, outdoors = false, anchor = null, targets = null, onEvent = null } = {}) {
    this.group.visible = visible;
    if (dt > 0) this._cycleT += dt;

    // Determine target intensity from mode or natural 180s weather cycle
    let target;
    if (this.mode === 'clear') {
      target = 0;
    } else if (this.mode === 'squall') {
      target = 0.52;
    } else if (this.mode === 'storm') {
      target = 1.0;
    } else {
      const phase = this._cycleT % 180;
      if (phase >= 110 && phase < 150) target = 1.0;
      else if (phase >= 75 && phase < 110) target = 0.52;
      else target = 0;
    }

    this.intensity = dt > 0 ? damp(this.intensity, target, 0.9, dt) : target;
    if (this.intensity < 0.01 && target === 0) this.intensity = 0;
    this.state = this.intensity >= 0.72 ? 'storm' : this.intensity >= 0.25 ? 'squall' : 'clear';

    if (outdoors && this.state !== this._announced) {
      const prev = this._announced;
      this._announced = this.state;
      if (this.state !== 'clear') onEvent?.('state', { state: this.state, prev });
    } else if (!outdoors && this.state === 'clear') {
      this._announced = 'clear';
    }

    // Lightning flash decay & multi-flicker bolt during squalls / storms
    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt * 4.2);
    if (this._boltAge > 0) {
      this._boltAge = Math.max(0, this._boltAge - dt);
      const u = clamp(this._boltAge / 0.34, 0, 1);
      const flicker = 0.72 + 0.28 * Math.sin(t * 95);
      this.boltMat.opacity = u * flicker;
      if (this._boltAge <= 0) this.bolt.visible = false;
    }

    if (visible && outdoors && anchor && this.intensity >= 0.35) {
      this._boltCool -= dt * (0.6 + this.intensity);
      if (this._boltCool <= 0) {
        this._boltCool = 4.2 + ((t * 1.7) % 3.5);
        const strike = this._spawnBolt(anchor, t, targets);
        onEvent?.('thunder', { intensity: this.intensity });
        onEvent?.('strike', { ...strike, intensity: this.intensity });
      }
    }

    const active = visible && outdoors && anchor && this.intensity > 0.06;
    const activeStreaks = active ? Math.min(STREAK_COUNT, Math.round(STREAK_COUNT * this.intensity)) : 0;
    this.streaks.count = activeStreaks;
    this.streaks.material.opacity = 0.32 + this.intensity * 0.34;

    if (activeStreaks > 0) {
      // Dynamic gusting wind slant angle so rain sheets visibly breathe with gusts!
      const gust = 0.75 + 0.35 * Math.sin(t * 0.85) + 0.15 * Math.sin(t * 2.1);
      const windX = 7.4 * this.intensity * gust;
      const windZ = 3.2 * this.intensity * gust;
      this._q.setFromEuler(this._e.set(-0.12 * this.intensity * gust, 0, -0.34 * this.intensity * gust));
      const wrap = 52;
      const hWrap = 24;
      for (let i = 0; i < activeStreaks; i++) {
        const d = this._drops[i];
        d.oy -= d.spd * (0.72 + this.intensity * 0.55) * dt;
        d.ox += windX * dt;
        d.oz += windZ * dt;
        if (d.oy < -3) d.oy += hWrap;
        if (d.ox > wrap * 0.5) d.ox -= wrap;
        if (d.oz > wrap * 0.5) d.oz -= wrap;
        this._p.set(anchor.x + d.ox, anchor.y + d.oy, anchor.z + d.oz);
        this._m.compose(this._p, this._q, this._s.set(d.thick, d.len * (0.72 + this.intensity * 0.58), d.thick));
        this.streaks.setMatrixAt(i, this._m);
      }
      this.streaks.instanceMatrix.needsUpdate = true;
    }

    // Ground impact splash ripples around the player
    const activeSplashes = active ? Math.min(SPLASH_COUNT, Math.round(SPLASH_COUNT * this.intensity)) : 0;
    this.splashes.count = activeSplashes;
    if (activeSplashes > 0) {
      for (let i = 0; i < activeSplashes; i++) {
        const sp = this._splashPool[i];
        sp.age += dt;
        if (sp.age >= sp.dur) {
          sp.age -= sp.dur;
          // Respawn freshly around the player's current footprint
          const a = ((i * 2.39996 + t * 13.7) % (Math.PI * 2));
          const rad = 1.6 + (((i * 7.3 + t * 19.1) % 1) * 16.5);
          sp.ox = Math.cos(a) * rad;
          sp.oz = Math.sin(a) * rad;
          sp.gy = undefined;
        }
        const u = clamp(sp.age / sp.dur, 0, 1);
        const wx = anchor.x + sp.ox;
        const wz = anchor.z + sp.oz;
        let groundY;
        if (this.ground) {
          if (sp.gy === undefined || sp.gx !== wx || sp.gz !== wz) {
            sp.gy = this.ground(wx, wz);
            sp.gx = wx;
            sp.gz = wz;
          }
          groundY = sp.gy;
        } else {
          groundY = anchor.y - 1.6;
        }
        const wy = groundY + 0.05;
        const radScale = sp.scale * (0.28 + u * 0.72) * (1 - u * 0.35);
        this._m.compose(this._p.set(wx, wy, wz), this._qFlat, this._s.set(radScale, 1, radScale));
        this.splashes.setMatrixAt(i, this._m);
      }
      this.splashes.material.opacity = 0.14 + this.intensity * 0.16;
      this.splashes.instanceMatrix.needsUpdate = true;
    }

    // Rolling wind-driven atmospheric mist gusts
    const activeMist = active ? Math.min(MIST_COUNT, Math.round(MIST_COUNT * this.intensity)) : 0;
    this.mist.count = activeMist;
    if (activeMist > 0) {
      this.mist.material.opacity = 0.08 + this.intensity * 0.16;
      for (let i = 0; i < activeMist; i++) {
        const ms = this._mistPool[i];
        ms.ox += ms.spd * (0.6 + this.intensity * 0.8) * dt;
        ms.oz += ms.spd * 0.35 * dt;
        if (ms.ox > 26) ms.ox -= 52;
        if (ms.oz > 26) ms.oz -= 52;
        const wx = anchor.x + ms.ox;
        const wz = anchor.z + ms.oz;
        const wy = (this.ground ? this.ground(wx, wz) : anchor.y) + ms.oy;
        this._q.setFromEuler(this._e.set(0, ms.yaw, 0));
        this._m.compose(this._p.set(wx, wy, wz), this._q, this._s.set(ms.sc * (1 + this.intensity * 0.35), ms.sc, 1));
        this.mist.setMatrixAt(i, this._m);
      }
      this.mist.instanceMatrix.needsUpdate = true;
    }
  }

  reset() {
    this.state = 'clear';
    this.intensity = 0;
    this.flash = 0;
    this._cycleT = 0;
    this._boltCool = 5;
    this._boltAge = 0;
    this._announced = 'clear';
    this.bolt.visible = false;
    this.lastStrike = null;
    this.streaks.count = 0;
    this.splashes.count = 0;
    this.mist.count = 0;
    for (const sp of this._splashPool) {
      sp.gy = undefined;
      sp.gx = NaN;
      sp.gz = NaN;
    }
  }
}
