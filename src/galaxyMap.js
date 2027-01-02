// No Man's Sky-inspired Interactive 3D Universe / Galaxy Map & Serath System Orrery.
// Features volumetric 3D nebula clouds, holographic reference plane with elevation
// stems, 3D sunlit planets with wrapped ring systems, BFS multi-hop hyperlane
// route planner with animated jump pulses, smooth camera focus damping, hover
// telemetry, discovery tracking, and Pulse-Jump / Interstellar Hyper-Warp.

import { clamp } from './util.js';
import { placeLabels } from './labelSolver.js';
import { GALAXY_FILTERS, SYSTEM_BODIES, STAR_SYSTEMS, SYSTEM_BY_ID, BODY_BY_ID } from './worldData.js';

function distLy(a, b) {
  return Math.round(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) * 115);
}

// Compute the shortest multi-hop hyperlane jump route between two star systems via BFS.
export function computeHyperRoute(fromId, toId) {
  if (!SYSTEM_BY_ID[fromId] || !SYSTEM_BY_ID[toId]) return { ids: [], jumps: 0, totalLy: 0 };
  if (fromId === toId) return { ids: [fromId], jumps: 0, totalLy: 0 };
  const queue = [[fromId]];
  const seen = new Set([fromId]);
  while (queue.length) {
    const path = queue.shift();
    const cur = SYSTEM_BY_ID[path[path.length - 1]];
    for (const nextId of cur.links || []) {
      if (seen.has(nextId)) continue;
      const nextPath = [...path, nextId];
      if (nextId === toId) {
        let totalLy = 0;
        for (let i = 0; i < nextPath.length - 1; i++) {
          totalLy += distLy(SYSTEM_BY_ID[nextPath[i]], SYSTEM_BY_ID[nextPath[i + 1]]);
        }
        return { ids: nextPath, jumps: nextPath.length - 1, totalLy };
      }
      seen.add(nextId);
      queue.push(nextPath);
    }
  }
  return { ids: [fromId, toId], jumps: 1, totalLy: distLy(SYSTEM_BY_ID[fromId], SYSTEM_BY_ID[toId]) };
}

// Deterministically selects 2 active Galactic Sector Signals (1 high-conflict
// Sector Threat bounty + 1 First Choir Harmonic Surge) rotating as the player
// clears sectors or completes surveys.
export function activeGalaxySignals(clearedSectors = null, fieldSurveys = null) {
  const remote = STAR_SYSTEMS.filter((s) => s.id !== 'solis-iv');
  const cleared = clearedSectors || new Set();
  const surveyed = fieldSurveys || new Set();
  const seed = cleared.size * 3 + surveyed.size * 5;
  const hostiles = remote.filter((s) => s.conflictTier >= 2);
  const openHostiles = hostiles.filter((s) => !cleared.has(s.id));
  const threatPool = openHostiles.length ? openHostiles : hostiles;
  const threatSys = threatPool[seed % threatPool.length];
  const openSurveys = remote.filter((s) => s.id !== threatSys?.id && !surveyed.has(s.id));
  const surgePool = openSurveys.length ? openSurveys : remote.filter((s) => s.id !== threatSys?.id);
  const surgeSys = surgePool[(seed + 2) % surgePool.length];
  const out = new Map();
  if (threatSys) {
    out.set(threatSys.id, {
      kind: 'bounty',
      label: threatSys.conflictTier >= 3 ? 'FRIGATE BOUNTY' : 'PATROL DISTRESS',
      detail: 'Clear the hostile squadron for +20 Sungold & +1 Warden Core bonus.',
      color: '#ff7a66',
    });
  }
  if (surgeSys) {
    out.set(surgeSys.id, {
      kind: 'surge',
      label: 'CHOIR HARMONIC SURGE',
      detail: 'Complete a field survey or clear this sector for +20 Sungold & +1 Warden Core bonus.',
      color: '#7ef6ff',
    });
  }
  return out;
}

const IDLE_FRAME_INTERVAL = 1 / 12; // Cap settled ambient redraws to 12 FPS
const CAMERA_EPS = 1e-3;

const NEBULA_CLOUDS = [
  { x: -1.4, y: 0.9, z: -1.8, r: 2.3, color: 'rgba(155, 86, 255, 0.14)' },
  { x: 1.5, y: -0.4, z: -0.9, r: 2.1, color: 'rgba(255, 190, 88, 0.10)' },
  { x: 0.8, y: 0.7, z: 1.5, r: 2.0, color: 'rgba(84, 232, 218, 0.10)' },
  { x: -1.9, y: -0.8, z: 0.9, r: 1.9, color: 'rgba(255, 92, 128, 0.09)' },
  { x: -0.1, y: 1.4, z: -3.2, r: 2.4, color: 'rgba(255, 236, 166, 0.13)' },
];

export class GalaxyMap {
  constructor(canvas, { onSelect = null, onWarp = null } = {}) {
    this.canvas = canvas;
    this.onSelect = onSelect;
    this.onWarp = onWarp;
    this._systemBodies = SYSTEM_BODIES;
    this._starSystems = STAR_SYSTEMS;
    this.view = 'system'; // 'system' (Serath Orrery) | 'galaxy' (14-star 3D Cluster)
    this.filter = 'all';
    this.currentSystemId = 'solis-iv';
    this.visitedSystems = new Set(['solis-iv']);
    this.fieldSurveys = new Set();
    this.clearedSectors = new Set();
    this.selectedId = 'prism-belt';
    this.hoveredId = null;
    this.yaw = 0.42;
    this.pitch = 0.54;
    this.zoom = 0.92;
    this._targetYaw = this.yaw;
    this._targetPitch = this.pitch;
    this._targetZoom = this.zoom;
    this._focus = { x: 0, y: 0, z: 0 };
    this._targetFocus = { x: 0, y: 0, z: 0 };
    this._t = 0;
    this._projected = []; // [{ id, x, y, r, z, label, sub }]
    this._lastPlacedLabels = [];
    this._lastLabelObstacles = [];
    this._drag = null;
    this._cssWidth = 0;
    this._cssHeight = 0;
    this._sizeStale = false;
    this._dirty = true;
    this._idleAcc = 0;
    this._lastDpr = null;
    this._lastHoveredId = null;
    this._lastCurrentSystemId = this.currentSystemId;
    this._lastView = this.view;
    this._lastFilter = this.filter;
    this._lastSelectedId = this.selectedId;
    this._lastVisitedMask = null;
    this._lastVisitedSize = null;
    this._lastShipAltNorm = null;
    this._bgCache = null;
    this._textWidthCache = new Map();
    this._motionQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
    this.reducedMotion = Boolean(this._motionQuery?.matches);
    this._onMotionChange = (e) => {
      const next = Boolean(e?.matches);
      if (next !== this.reducedMotion) this._dirty = true;
      this.reducedMotion = next;
      if (this.reducedMotion) this._snapCamera();
    };
    this._motionQuery?.addEventListener?.('change', this._onMotionChange);

    // 260 spiral-arm + deep-cosmos parallax background stars
    this._bgStars = Array.from({ length: 260 }, (_, i) => {
      if (i < 130) {
        // Subtle galactic spiral plane dust
        const arm = i % 2;
        const frac = (i / 130);
        const angle = frac * Math.PI * 3.4 + arm * Math.PI + ((i * 17) % 10) * 0.08;
        const rad = 0.6 + frac * 4.4;
        const y = (((i * 29) % 100) / 100 - 0.5) * (0.9 - frac * 0.45);
        const alpha = 0.18 + (i % 5) * 0.09;
        const tint = i % 4 === 0 ? '255,214,150' : i % 3 === 0 ? '150,242,255' : '225,210,255';
        return {
          x: Math.cos(angle) * rad,
          y,
          z: Math.sin(angle) * rad,
          s: 0.75 + (i % 3) * 0.45,
          alpha,
          tint,
          fillStyle: `rgba(${tint}, ${alpha})`,
        };
      }
      const a = i * 2.39996;
      const z = ((i * 37) % 200) / 100 - 1;
      const r = Math.sqrt(Math.max(0.01, 1 - z * z));
      const alpha = 0.22 + (i % 5) * 0.1;
      const tint = '225,232,255';
      return {
        x: Math.cos(a) * r * 5.6,
        y: z * 4.8,
        z: Math.sin(a) * r * 5.6,
        s: 0.65 + (i % 3) * 0.4,
        alpha,
        tint,
        fillStyle: `rgba(${tint}, ${alpha})`,
      };
    });

    if (canvas) {
      if (typeof ResizeObserver !== 'undefined') {
        this._resizeObserver = new ResizeObserver((entries) => {
          const rect = entries[entries.length - 1]?.contentRect;
          if (!rect) return;
          const w = rect.width;
          const h = rect.height;
          if (w > 0 && h > 0 && (w !== this._cssWidth || h !== this._cssHeight)) {
            this._cssWidth = w;
            this._cssHeight = h;
            this._dirty = true;
          }
        });
        this._resizeObserver.observe(canvas);
      } else {
        this._syncFallbackSize();
        this._onWindowResize = () => {
          this._sizeStale = true;
          this._syncFallbackSize();
        };
        if (typeof window !== 'undefined') {
          window.addEventListener?.('resize', this._onWindowResize);
        }
      }
      this._bindInput(canvas);
    }
  }

  _syncFallbackSize() {
    if (!this.canvas || this._resizeObserver) return;
    const w = this.canvas.clientWidth || 0;
    const h = this.canvas.clientHeight || 0;
    if (w > 0 && h > 0) {
      if (w !== this._cssWidth || h !== this._cssHeight) {
        this._cssWidth = w;
        this._cssHeight = h;
        this._dirty = true;
      }
      this._sizeStale = false;
    } else {
      this._sizeStale = true;
    }
  }

  _visitedMask() {
    const vs = this.visitedSystems;
    if (!vs) return 0;
    let mask = 0;
    for (let i = 0; i < STAR_SYSTEMS.length; i++) {
      if (vs.has(STAR_SYSTEMS[i].id)) mask |= (1 << i);
    }
    return mask;
  }

  _bindInput(canvas) {
    canvas.tabIndex = 0;
    if (!canvas.getAttribute?.('role')) {
      canvas.setAttribute?.('role', 'application');
    }
    if (!canvas.getAttribute?.('aria-label')) {
      canvas.setAttribute?.('aria-label', 'Interactive 3D Universe and Star System Map');
    }
    if (!canvas.getAttribute?.('aria-describedby')) {
      canvas.setAttribute?.('aria-describedby', 'galaxyCanvasHint');
    }
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture?.(e.pointerId);
      this._drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0 };
    });
    canvas.addEventListener('pointermove', (e) => {
      const rect = canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      if (this._drag && this._drag.id === e.pointerId) {
        const dx = e.clientX - this._drag.x;
        const dy = e.clientY - this._drag.y;
        this._drag.x = e.clientX;
        this._drag.y = e.clientY;
        this._drag.moved += Math.hypot(dx, dy);
        this._targetYaw += dx * 0.0085;
        this._targetPitch = Math.max(-1.15, Math.min(1.22, this._targetPitch + dy * 0.0075));
        this.yaw = this._targetYaw;
        this.pitch = this._targetPitch;
        this._dirty = true;
      } else {
        const hit = this._hitTest(px, py);
        const nextHover = hit?.id || null;
        if (nextHover !== this.hoveredId) {
          this.hoveredId = nextHover;
          this._dirty = true;
        }
        canvas.style.cursor = hit ? 'pointer' : 'grab';
      }
    });
    canvas.addEventListener('pointerleave', () => {
      if (this.hoveredId !== null) {
        this.hoveredId = null;
        this._dirty = true;
      }
    });
    const end = (e) => {
      if (!this._drag || this._drag.id !== e.pointerId) return;
      const wasClick = this._drag.moved < 8;
      this._drag = null;
      if (wasClick) {
        const rect = canvas.getBoundingClientRect();
        this.pickAt(e.clientX - rect.left, e.clientY - rect.top);
      }
    };
    canvas.addEventListener('pointerup', end);
    // A touch swipe the browser takes over to scroll is cancelled, never a tap.
    canvas.addEventListener('pointercancel', (e) => {
      if (this._drag?.id === e.pointerId) this._drag = null;
    });
    canvas.addEventListener('dblclick', (e) => {
      const rect = canvas.getBoundingClientRect();
      const hitId = this.pickAt(e.clientX - rect.left, e.clientY - rect.top);
      if (hitId) this.onWarp?.(this.getSelected());
    });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoomBy(e.deltaY > 0 ? 0.90 : 1.11);
    }, { passive: false });
    canvas.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const code = e.code || '';
      const key = e.key || '';
      if (code === 'ArrowLeft' || key === 'ArrowLeft' || code === 'ArrowUp' || key === 'ArrowUp') {
        e.preventDefault?.();
        this.cycleSelection(-1);
      } else if (code === 'ArrowRight' || key === 'ArrowRight' || code === 'ArrowDown' || key === 'ArrowDown') {
        e.preventDefault?.();
        this.cycleSelection(1);
      } else if (code === 'Enter' || code === 'Space' || key === 'Enter' || key === ' ') {
        e.preventDefault?.();
        if (!e.repeat) {
          const sel = this.getSelected();
          if (sel?.item) this.onWarp?.(sel);
        }
      } else if (key === '+' || key === '=' || code === 'Equal' || code === 'NumpadAdd') {
        e.preventDefault?.();
        this.zoomBy(1.18);
      } else if (key === '-' || key === '_' || code === 'Minus' || code === 'NumpadSubtract') {
        e.preventDefault?.();
        this.zoomBy(0.84);
      } else if (key === '0' || code === 'Digit0' || code === 'Numpad0') {
        e.preventDefault?.();
        this.resetCamera();
      } else if (key === 'v' || key === 'V' || code === 'KeyV') {
        e.preventDefault?.();
        if (!e.repeat) this.setView(this.view === 'system' ? 'galaxy' : 'system');
      }
    });
  }

  _snapCamera() {
    this.yaw = this._targetYaw;
    this.pitch = this._targetPitch;
    this.zoom = this._targetZoom;
    this._focus.x = this._targetFocus.x;
    this._focus.y = this._targetFocus.y;
    this._focus.z = this._targetFocus.z;
  }

  zoomBy(factor) {
    this._targetZoom = Math.max(0.55, Math.min(2.25, this._targetZoom * factor));
    this._dirty = true;
    if (this.reducedMotion) this._snapCamera();
  }

  resetCamera() {
    this._targetYaw = this.view === 'galaxy' ? 0.48 : 0.42;
    this._targetPitch = this.view === 'galaxy' ? 0.36 : 0.54;
    this._targetZoom = this.view === 'galaxy' ? 0.56 : 0.92;
    this._targetFocus = { x: 0, y: 0, z: 0 };
    this._dirty = true;
    if (this.reducedMotion) this._snapCamera();
  }

  markVisited(systemId) {
    if (SYSTEM_BY_ID[systemId]) {
      this.visitedSystems.add(systemId);
      this._dirty = true;
    }
  }

  getRoute(toId = this.selectedId) {
    return computeHyperRoute(this.currentSystemId, toId);
  }

  getActiveSignals() {
    return activeGalaxySignals(this.clearedSectors, this.fieldSurveys);
  }

  _focusSelected() {
    if (this.view === 'galaxy') {
      const s = SYSTEM_BY_ID[this.selectedId];
      if (s) {
        this._targetFocus = { x: s.x * 0.14, y: s.y * 0.14, z: s.z * 0.14 };
      }
    } else {
      this._targetFocus = { x: 0, y: 0, z: 0 };
    }
    if (this.reducedMotion) this._snapCamera();
  }

  setView(view) {
    if (view !== 'system' && view !== 'galaxy') return;
    this.view = view;
    this._dirty = true;
    this.selectedId = view === 'system'
      ? 'prism-belt'
      : (this.currentSystemId === 'solis-iv' ? 'vespera-prime' : 'solis-iv');
    if (view === 'galaxy') {
      const current = this._starSystems.find((s) => s.id === this.selectedId);
      if (!current || !this.matchesFilter(current)) {
        const next = this._starSystems.find((s) => this.matchesFilter(s));
        if (next) this.selectedId = next.id;
      }
    }
    this.resetCamera();
    this._focusSelected();
    this.onSelect?.(this.getSelected());
  }

  setFilter(filter) {
    if (!GALAXY_FILTERS.includes(filter)) return;
    this.filter = filter;
    this._dirty = true;
    if (this.view === 'galaxy') {
      const current = this._starSystems.find((s) => s.id === this.selectedId);
      if (!current || !this.matchesFilter(current)) {
        const next = this._starSystems.find((s) => this.matchesFilter(s));
        if (next) {
          this.selectedId = next.id;
          this._focusSelected();
          this.onSelect?.(this.getSelected());
        }
      }
    }
  }

  matchesFilter(sys) {
    if (this.filter === 'choir') return Boolean(sys.choirPath);
    if (this.filter === 'economy') return sys.economyTier >= 3;
    if (this.filter === 'peaceful') return sys.conflictTier === 1;
    return true;
  }

  getSelected() {
    if (this.view === 'system') {
      const b = BODY_BY_ID[this.selectedId] || SYSTEM_BODIES[0];
      return { view: 'system', item: b, route: null };
    }
    const s = SYSTEM_BY_ID[this.selectedId] || STAR_SYSTEMS[0];
    return { view: 'galaxy', item: s, route: this.getRoute(s.id) };
  }

  select(id) {
    const valid = this.view === 'system' ? Boolean(BODY_BY_ID[id]) : Boolean(SYSTEM_BY_ID[id]);
    if (!valid) return false;
    this.selectedId = id;
    this._dirty = true;
    this._focusSelected();
    this.onSelect?.(this.getSelected());
    return true;
  }

  cycleSelection(dir = 1) {
    const list = this.view === 'system'
      ? this._systemBodies
      : this._starSystems.filter((s) => this.matchesFilter(s));
    if (!list.length) return null;
    const idx = list.findIndex((o) => o.id === this.selectedId);
    const start = idx < 0 ? (dir > 0 ? -1 : 0) : idx;
    const next = list[(start + dir + list.length) % list.length];
    this.selectedId = next.id;
    this._dirty = true;
    this._focusSelected();
    const sel = this.getSelected();
    this.onSelect?.(sel);
    return sel;
  }

  _hitTest(px, py) {
    let best = null;
    let bestD = 32;
    for (const p of this._projected) {
      const d = Math.hypot(p.x - px, p.y - py);
      if (d < Math.max(bestD, p.r + 14)) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  pickAt(px, py) {
    const best = this._hitTest(px, py);
    if (best) {
      this.selectedId = best.id;
      this._dirty = true;
      this._focusSelected();
      this.onSelect?.(this.getSelected());
      return best.id;
    }
    return null;
  }

  _measureText(ctx, font, text) {
    let byText = this._textWidthCache.get(font);
    if (!byText) {
      byText = new Map();
      this._textWidthCache.set(font, byText);
    }
    let w = byText.get(text);
    if (w === undefined) {
      ctx.font = font;
      w = ctx.measureText(text).width;
      byText.set(text, w);
    }
    return w;
  }

  _project(x, y, z, w, h, scale) {
    const fx = x - this._focus.x;
    const fy = y - this._focus.y;
    const fz = z - this._focus.z;
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const rx = fx * cy - fz * sy;
    const rz0 = fx * sy + fz * cy;
    const ry = fy * cp - rz0 * sp;
    const rz = fy * sp + rz0 * cp;
    const camZ = 6.2;
    const persp = camZ / Math.max(1.2, camZ + rz);
    return {
      x: w * 0.5 + rx * scale * persp,
      y: h * 0.5 - ry * scale * persp,
      z: rz,
      persp,
    };
  }

  render(dt = 0.016, { shipPos = null } = {}) {
    if (!this._resizeObserver && (this._sizeStale || this._cssWidth <= 0 || this._cssHeight <= 0)) {
      this._syncFallbackSize();
    }
    if (this._motionQuery) {
      const next = Boolean(this._motionQuery.matches);
      if (next !== this.reducedMotion) {
        this.reducedMotion = next;
        this._dirty = true;
      }
    }
    const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
    const w = this._cssWidth || 720;
    const h = this._cssHeight || 420;
    const targetW = Math.round(w * dpr);
    const targetH = Math.round(h * dpr);
    if (dpr !== this._lastDpr) this._dirty = true;
    if (this.canvas && (this.canvas.width !== targetW || this.canvas.height !== targetH)) {
      this._dirty = true;
    }
    if (this.hoveredId !== this._lastHoveredId) this._dirty = true;
    if (this.currentSystemId !== this._lastCurrentSystemId) this._dirty = true;
    if (this.view !== this._lastView) this._dirty = true;
    if (this.filter !== this._lastFilter) this._dirty = true;
    if (this.selectedId !== this._lastSelectedId) this._dirty = true;
    const visitedMask = this._visitedMask();
    const visitedSize = this.visitedSystems ? this.visitedSystems.size : 0;
    if (visitedMask !== this._lastVisitedMask || visitedSize !== this._lastVisitedSize) {
      this._dirty = true;
    }
    if (this.view === 'system') {
      const altNorm = shipPos ? Math.min(0.95, Math.max(0.14, (shipPos.y || 0) / 2450)) : 0.16;
      if (this._lastShipAltNorm === null || Math.abs(altNorm - this._lastShipAltNorm) > 1e-4) {
        this._lastShipAltNorm = altNorm;
        this._dirty = true;
      }
    }

    let cameraSettled = true;
    if (this.reducedMotion) {
      this._snapCamera();
      if (!this.canvas || !this._dirty) return;
    } else {
      this._t += dt;
      // Smooth damped camera & focus easing
      const k = 1 - Math.exp(-8 * Math.min(0.05, dt));
      this.yaw += (this._targetYaw - this.yaw) * k;
      this.pitch += (this._targetPitch - this.pitch) * k;
      this.zoom += (this._targetZoom - this.zoom) * k;
      this._focus.x += (this._targetFocus.x - this._focus.x) * k;
      this._focus.y += (this._targetFocus.y - this._focus.y) * k;
      this._focus.z += (this._targetFocus.z - this._focus.z) * k;
      cameraSettled =
        Math.abs(this._targetYaw - this.yaw) < CAMERA_EPS &&
        Math.abs(this._targetPitch - this.pitch) < CAMERA_EPS &&
        Math.abs(this._targetZoom - this.zoom) < CAMERA_EPS &&
        Math.abs(this._targetFocus.x - this._focus.x) < CAMERA_EPS &&
        Math.abs(this._targetFocus.y - this._focus.y) < CAMERA_EPS &&
        Math.abs(this._targetFocus.z - this._focus.z) < CAMERA_EPS;
    }

    if (!this.canvas) return;
    if (!this.reducedMotion && cameraSettled && !this._drag && !this._dirty) {
      this._idleAcc += dt;
      if (this._idleAcc < IDLE_FRAME_INTERVAL) return;
      this._idleAcc %= IDLE_FRAME_INTERVAL;
    } else {
      this._idleAcc = 0;
    }

    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);

    // Deep space backdrop (cached per canvas size and view)
    if (!this._bgCache || this._bgCache.ctx !== ctx || this._bgCache.w !== w || this._bgCache.h !== h || this._bgCache.view !== this.view) {
      const bg = ctx.createRadialGradient(w * 0.5, h * 0.45, 20, w * 0.5, h * 0.5, Math.max(w, h) * 0.75);
      bg.addColorStop(0, this.view === 'galaxy' ? 'rgba(34, 20, 66, 1)' : 'rgba(24, 18, 48, 1)');
      bg.addColorStop(0.55, 'rgba(10, 9, 20, 1)');
      bg.addColorStop(1, 'rgba(4, 4, 10, 1)');
      this._bgCache = { ctx, w, h, view: this.view, grad: bg };
    }
    ctx.fillStyle = this._bgCache.grad;
    ctx.fillRect(0, 0, w, h);

    const scale = Math.min(w, h) * 0.35 * this.zoom;

    // 3D Parallax volumetric nebula clouds
    for (const c of NEBULA_CLOUDS) {
      const p = this._project(c.x, c.y, c.z, w, h, scale * 0.85);
      const rad = c.r * scale * 0.55 * p.persp;
      if (rad <= 4) continue;
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, rad);
      g.addColorStop(0, c.color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
      ctx.fill();
    }

    // Parallax spiral dust & background stars
    for (const st of this._bgStars) {
      const p = this._project(st.x, st.y, st.z, w, h, scale * 0.62);
      ctx.fillStyle = st.fillStyle;
      ctx.beginPath();
      ctx.arc(p.x, p.y, st.s * p.persp, 0, Math.PI * 2);
      ctx.fill();
    }

    this._projected = [];

    if (this.view === 'system') {
      this._renderSystem(ctx, w, h, scale, shipPos);
    } else {
      this._renderGalaxy(ctx, w, h, scale);
    }

    // Crisp floating canvas HUD header & route readout
    this._renderCanvasOverlay(ctx, w, h);
    ctx.restore();
    this._dirty = false;
    this._lastDpr = dpr;
    this._lastHoveredId = this.hoveredId;
    this._lastCurrentSystemId = this.currentSystemId;
    this._lastView = this.view;
    this._lastFilter = this.filter;
    this._lastSelectedId = this.selectedId;
    this._lastVisitedMask = visitedMask;
    this._lastVisitedSize = visitedSize;
  }

  _drawReferenceGrid(ctx, w, h, scale, radii, labels) {
    ctx.save();
    for (let ri = 0; ri < radii.length; ri++) {
      const rad = radii[ri];
      ctx.strokeStyle = ri === 0 ? 'rgba(142, 244, 255, 0.14)' : 'rgba(142, 244, 255, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i <= 64; i++) {
        const a = (i / 64) * Math.PI * 2;
        const p = this._project(Math.cos(a) * rad, 0, Math.sin(a) * rad, w, h, scale);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
      if (labels?.[ri]) {
        const lp = this._project(rad, 0, 0, w, h, scale);
        ctx.font = '600 9px ui-monospace, monospace';
        ctx.fillStyle = 'rgba(142, 244, 255, 0.34)';
        ctx.textAlign = 'left';
        ctx.fillText(labels[ri], lp.x + 4, lp.y + 3);
      }
    }
    // 8 subtle radial compass spokes
    const outer = radii[radii.length - 1];
    ctx.strokeStyle = 'rgba(142, 244, 255, 0.05)';
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const p0 = this._project(0, 0, 0, w, h, scale);
      const p1 = this._project(Math.cos(a) * outer, 0, Math.sin(a) * outer, w, h, scale);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawReticle(ctx, x, y, rad, color, dashed = false) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = dashed ? 1.2 : 1.8;
    if (dashed) ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    // 4 crisp corner ticks
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      const ca = Math.cos(a), sa = Math.sin(a);
      ctx.beginPath();
      ctx.moveTo(x + ca * (rad - 3), y + sa * (rad - 3));
      ctx.lineTo(x + ca * (rad + 5), y + sa * (rad + 5));
      ctx.stroke();
    }
    ctx.restore();
  }

  _renderPlacedLabels(ctx, placed) {
    ctx.save();
    ctx.lineWidth = 1;
    ctx.lineCap = 'round';
    for (const item of placed) {
      if (!item.leader) continue;
      const nx = clamp(item.x, item.box.x0, item.box.x1);
      const ny = clamp(item.y, item.box.y0, item.box.y1);
      const dx = nx - item.x;
      const dy = ny - item.y;
      const dist = Math.hypot(dx, dy);
      const startR = (item.leaderStartR ?? item.radius ?? 6) + 2;
      if (dist > startR + 3) {
        ctx.strokeStyle = item.leaderColor || 'rgba(142, 244, 255, 0.36)';
        ctx.beginPath();
        ctx.moveTo(item.x + (dx / dist) * startR, item.y + (dy / dist) * startR);
        ctx.lineTo(nx - (dx / dist) * 2, ny - (dy / dist) * 2);
        ctx.stroke();
      }
    }
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.lineWidth = 3.5;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(6, 5, 14, 0.9)';
    for (const item of placed) {
      ctx.font = item.font;
      ctx.strokeText(item.text, item.labelX, item.labelY);
      ctx.fillStyle = item.color;
      ctx.fillText(item.text, item.labelX, item.labelY);
    }
    ctx.restore();
  }

  _renderSystem(ctx, w, h, scale, shipPos) {
    this._drawReferenceGrid(ctx, w, h, scale, [0.75, 1.35, 1.85], null);
    const obstacles = [];
    const pendingLabels = [];

    // Orbital ellipses
    for (const b of SYSTEM_BODIES) {
      if (b.orbitR <= 0) continue;
      const isSel = b.id === this.selectedId;
      ctx.strokeStyle = isSel
        ? 'rgba(126, 246, 255, 0.45)'
        : b.id === 'prism-belt' ? 'rgba(255, 201, 77, 0.28)' : 'rgba(142, 244, 255, 0.16)';
      ctx.lineWidth = isSel ? 1.6 : b.id === 'prism-belt' ? 1.4 : 1;
      ctx.beginPath();
      for (let i = 0; i <= 72; i++) {
        const a = (i / 72) * Math.PI * 2;
        const p = this._project(Math.cos(a) * b.orbitR * 1.72, 0, Math.sin(a) * b.orbitR * 1.72, w, h, scale);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
    }

    // 120 sparkling crystal asteroid specks in the Prism Belt
    for (let i = 0; i < 120; i++) {
      const a = (i / 120) * Math.PI * 2 + this._t * 0.035;
      const rr = (0.39 + ((i * 19) % 12) * 0.009) * 1.72;
      const y = (((i * 7) % 10) - 5) * 0.014;
      const p = this._project(Math.cos(a) * rr, y, Math.sin(a) * rr, w, h, scale);
      ctx.fillStyle = i % 5 === 0 ? 'rgba(255, 209, 102, 0.78)' : i % 3 === 0 ? 'rgba(142, 244, 255, 0.65)' : 'rgba(220, 180, 255, 0.48)';
      ctx.fillRect(p.x, p.y, 2, 2);
    }

    // Project bodies & ship position
    const bodyMap = new Map();
    const drawList = SYSTEM_BODIES.map((b) => {
      const ang = b.angle + this._t * (b.orbitR > 0 ? 0.045 / (0.4 + b.orbitR) : 0);
      const bx = Math.cos(ang) * b.orbitR * 1.72;
      const bz = Math.sin(ang) * b.orbitR * 1.72;
      const by = b.id === 'vespera' ? 0.26 : b.id === 'halcyon' ? -0.22 : b.id === 'shearwater' ? 0.14 : 0;
      const proj = this._project(bx, by, bz, w, h, scale);
      const foot = this._project(bx, 0, bz, w, h, scale);
      const entry = { b, bx, by, bz, ang, proj, foot };
      bodyMap.set(b.id, entry);
      return entry;
    }).sort((a, c) => c.proj.z - a.proj.z);

    // Live ship marker + curved Pulse-Jump trajectory vector to selected body!
    const altNorm = shipPos ? Math.min(0.95, Math.max(0.14, (shipPos.y || 0) / 2450)) : 0.16;
    const sx = Math.cos(0.45) * altNorm * 1.72;
    const sz = Math.sin(0.45) * altNorm * 1.72;
    const sp = this._project(sx, 0.12, sz, w, h, scale);
    const targetEntry = bodyMap.get(this.selectedId);
    if (targetEntry && this.currentSystemId === 'solis-iv') {
      ctx.save();
      ctx.strokeStyle = 'rgba(126, 246, 255, 0.65)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([6, 5]);
      ctx.lineDashOffset = -this._t * 28;
      ctx.beginPath();
      const midX = (sp.x + targetEntry.proj.x) * 0.5;
      const midY = (sp.y + targetEntry.proj.y) * 0.5 - 26;
      ctx.moveTo(sp.x, sp.y);
      ctx.quadraticCurveTo(midX, midY, targetEntry.proj.x, targetEntry.proj.y);
      ctx.stroke();
      ctx.restore();
    }

    for (const { b, by, proj, foot } of drawList) {
      const r = b.radius * proj.persp * Math.max(0.85, Math.min(1.45, this.zoom));
      const selected = b.id === this.selectedId;
      const hovered = b.id === this.hoveredId;
      this._projected.push({ id: b.id, x: proj.x, y: proj.y, r, z: proj.z, label: b.name, sub: b.kind });

      // Elevation drop-stem for off-plane bodies
      if (Math.abs(by) > 0.02) {
        ctx.strokeStyle = 'rgba(142, 244, 255, 0.25)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(proj.x, proj.y);
        ctx.lineTo(foot.x, foot.y);
        ctx.stroke();
        ctx.fillStyle = 'rgba(142, 244, 255, 0.32)';
        ctx.beginPath();
        ctx.arc(foot.x, foot.y, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // Atmospheric halo
      const halo = ctx.createRadialGradient(proj.x, proj.y, r * 0.2, proj.x, proj.y, r * 2.5);
      halo.addColorStop(0, `${b.color}55`);
      halo.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(proj.x, proj.y, r * 2.5, 0, Math.PI * 2);
      ctx.fill();

      // Back half of planetary ring (behind sphere)
      if (b.ring) {
        ctx.strokeStyle = `${b.ring}99`;
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.ellipse(proj.x, proj.y, r * 1.95, r * 0.56, -0.24, Math.PI, Math.PI * 2);
        ctx.stroke();
      }

      if (b.isCarrier) {
        // KSO-1 Shearwater sleek holographic carrier diamond icon
        ctx.save();
        ctx.translate(proj.x, proj.y);
        ctx.rotate(-0.35);
        ctx.fillStyle = b.color;
        ctx.beginPath();
        ctx.moveTo(r * 1.25, 0);
        ctx.lineTo(0, r * 0.55);
        ctx.lineTo(-r * 1.15, r * 0.28);
        ctx.lineTo(-r * 0.9, 0);
        ctx.lineTo(-r * 1.15, -r * 0.28);
        ctx.lineTo(0, -r * 0.55);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      } else {
        // 3D directional sunlit shaded planet sphere
        const grad = ctx.createRadialGradient(
          proj.x - r * 0.36, proj.y - r * 0.34, r * 0.12,
          proj.x, proj.y, r * 1.05,
        );
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.28, b.color);
        grad.addColorStop(0.82, b.darkColor || '#24183a');
        grad.addColorStop(1, '#090714');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(proj.x, proj.y, r, 0, Math.PI * 2);
        ctx.fill();
        // Subtle sunlit rim highlight
        ctx.strokeStyle = `${b.color}88`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(proj.x, proj.y, r, -Math.PI * 0.9, -Math.PI * 0.1);
        ctx.stroke();
      }

      // Front half of planetary ring (in front of sphere!)
      if (b.ring) {
        ctx.strokeStyle = b.ring;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.ellipse(proj.x, proj.y, r * 1.95, r * 0.56, -0.24, 0, Math.PI);
        ctx.stroke();
      }

      if (selected) {
        this._drawReticle(ctx, proj.x, proj.y, r + 9 + Math.sin(this._t * 5) * 1.8, '#7ef6ff', false);
      } else if (hovered) {
        this._drawReticle(ctx, proj.x, proj.y, r + 7, 'rgba(255, 224, 130, 0.85)', true);
      }

      let obsRx = b.ring ? r * 1.95 + 2 : b.isCarrier ? r * 1.25 + 2 : r + 2;
      let obsRy = b.ring ? Math.max(r + 2, r * 0.9 + 2) : b.isCarrier ? r * 0.8 + 2 : r + 2;
      if (selected) {
        const reticleR = r + 16;
        obsRx = Math.max(obsRx, reticleR);
        obsRy = Math.max(obsRy, reticleR);
      } else if (hovered) {
        const reticleR = r + 12;
        obsRx = Math.max(obsRx, reticleR);
        obsRy = Math.max(obsRy, reticleR);
      }
      obstacles.push({
        x0: proj.x - obsRx,
        y0: proj.y - obsRy,
        x1: proj.x + obsRx,
        y1: proj.y + obsRy,
      });

      const onScreen = proj.x >= -24 && proj.x <= w + 24 && proj.y >= -24 && proj.y <= h + 24;
      if (onScreen) {
        const font = selected ? '700 11px ui-monospace, monospace' : '600 10px ui-monospace, monospace';
        const text = b.name.toUpperCase();
        const width = this._measureText(ctx, font, text) + 4;
        pendingLabels.push({
          id: b.id,
          text,
          x: proj.x,
          y: proj.y,
          width,
          height: selected ? 14 : 13,
          radius: Math.max(obsRx, obsRy),
          radiusX: obsRx,
          radiusY: obsRy,
          leaderStartR: Math.min(obsRx, obsRy),
          priority: selected ? 0 : hovered ? 1 : 2,
          font,
          color: selected ? '#8ef4ff' : hovered ? '#ffe082' : 'rgba(235, 232, 246, 0.9)',
          leaderColor: selected ? 'rgba(142, 244, 255, 0.5)' : 'rgba(210, 228, 255, 0.34)',
        });
      }
    }

    // The local orrery is always a chart of Serath.
    if (this.currentSystemId === 'solis-iv') {
      ctx.save();
      ctx.fillStyle = '#ffe082';
      ctx.strokeStyle = '#181226';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(sp.x, sp.y - 7);
      ctx.lineTo(sp.x + 6, sp.y + 6);
      ctx.lineTo(sp.x, sp.y + 3);
      ctx.lineTo(sp.x - 6, sp.y + 6);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      obstacles.push({
        x0: sp.x - 8,
        y0: sp.y - 9,
        x1: sp.x + 8,
        y1: sp.y + 8,
      });
      const youFont = '700 9px ui-monospace, monospace';
      pendingLabels.push({
        id: '__you__',
        text: 'YOU',
        x: sp.x,
        y: sp.y,
        width: this._measureText(ctx, youFont, 'YOU') + 4,
        height: 12,
        radius: 9,
        radiusX: 8,
        radiusY: 9,
        leaderStartR: 8,
        priority: 0,
        font: youFont,
        color: '#ffe082',
        leaderColor: 'rgba(255, 224, 130, 0.48)',
      });
    }

    const placed = placeLabels(pendingLabels, obstacles, {
      width: w,
      height: h,
      pad: 8,
      padTop: 30,
      padBottom: 22,
      labelHeight: 13,
      labelMargin: 3,
      farStep: 14,
      leaderRadius: Infinity,
      extraRings: 2,
    });
    this._lastLabelObstacles = obstacles;
    this._lastPlacedLabels = placed;
    this._renderPlacedLabels(ctx, placed);
  }

  _renderGalaxy(ctx, w, h, scale) {
    // Holographic galactic reference grid (150 / 350 / 550 / 700 LY rings)
    this._drawReferenceGrid(ctx, w, h, scale, [0.95, 1.65, 2.35, 3.05], ['150 LY', '300 LY', '450 LY', '650 LY']);

    // Compute active BFS multi-hop route from current system to selected system
    const route = this.getRoute(this.selectedId);
    const routeEdgeSet = new Set();
    for (let i = 0; i < route.ids.length - 1; i++) {
      const a = route.ids[i], b = route.ids[i + 1];
      routeEdgeSet.add(a < b ? `${a}:${b}` : `${b}:${a}`);
    }

    // Project all systems first
    const projMap = new Map();
    for (const s of STAR_SYSTEMS) {
      const sx = s.x * 0.76, sy = s.y * 0.76, sz = s.z * 0.76;
      projMap.set(s.id, {
        s,
        proj: this._project(sx, sy, sz, w, h, scale),
        foot: this._project(sx, 0, sz, w, h, scale),
      });
    }

    // Draw hyperlane jump network
    const drawn = new Set();
    for (const s of STAR_SYSTEMS) {
      const p1 = projMap.get(s.id).proj;
      for (const linkId of s.links) {
        const key = s.id < linkId ? `${s.id}:${linkId}` : `${linkId}:${s.id}`;
        if (drawn.has(key)) continue;
        drawn.add(key);
        const other = projMap.get(linkId);
        if (!other) continue;
        const p2 = other.proj;
        const onRoute = routeEdgeSet.has(key);
        const choirEdge = s.choirPath && other.s.choirPath;
        ctx.strokeStyle = onRoute
          ? 'rgba(126, 246, 255, 0.92)'
          : choirEdge ? 'rgba(255, 214, 102, 0.45)' : 'rgba(142, 244, 255, 0.14)';
        ctx.lineWidth = onRoute ? 2.6 : choirEdge ? 1.7 : 1.0;
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
      }
    }

    // Animated light-packet pulses streaming along the plotted multi-hop jump route!
    if (route.ids.length >= 2) {
      for (let i = 0; i < route.ids.length - 1; i++) {
        const a = projMap.get(route.ids[i])?.proj;
        const b = projMap.get(route.ids[i + 1])?.proj;
        if (!a || !b) continue;
        const u = (this._t * 0.85 + i * 0.35) % 1;
        const px = a.x + (b.x - a.x) * u;
        const py = a.y + (b.y - a.y) * u;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(px, py, 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(126, 246, 255, 0.55)';
        ctx.beginPath();
        ctx.arc(px, py, 7, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Depth-sort stars
    const signals = activeGalaxySignals(this.clearedSectors, this.fieldSurveys);
    const stars = [...projMap.values()].sort((a, c) => c.proj.z - a.proj.z);
    const obstacles = [];
    const pendingLabels = [];

    for (const { s, proj, foot } of stars) {
      const match = this.matchesFilter(s);
      const selected = s.id === this.selectedId;
      const hovered = s.id === this.hoveredId;
      const here = s.id === this.currentSystemId;
      const visited = this.visitedSystems.has(s.id);
      const sig = signals.get(s.id);
      const onRoute = route.ids.includes(s.id);
      const r = (here ? 10.5 : selected ? 9.5 : 6.8) * proj.persp;
      this._projected.push({ id: s.id, x: proj.x, y: proj.y, r, z: proj.z, label: s.name, sub: `${s.spectral} · ${s.ly} LY` });

      ctx.globalAlpha = match || selected || here || onRoute ? 1 : 0.22;

      // 3D Elevation stem down to galactic reference plane (y = 0)
      if (Math.abs(s.y) > 0.05) {
        ctx.strokeStyle = selected || onRoute ? 'rgba(126, 246, 255, 0.38)' : 'rgba(180, 172, 220, 0.16)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(proj.x, proj.y);
        ctx.lineTo(foot.x, foot.y);
        ctx.stroke();
        ctx.fillStyle = selected ? 'rgba(126, 246, 255, 0.45)' : 'rgba(180, 172, 220, 0.22)';
        ctx.beginPath();
        ctx.arc(foot.x, foot.y, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }

      // Spectral corona glow + subtle diffraction cross spikes
      const halo = ctx.createRadialGradient(proj.x, proj.y, 1, proj.x, proj.y, r * 3.8);
      halo.addColorStop(0, `${s.color}cc`);
      halo.addColorStop(0.4, `${s.color}38`);
      halo.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(proj.x, proj.y, r * 3.8, 0, Math.PI * 2);
      ctx.fill();

      // Subtle diffraction flare lines on prominent/selected stars
      if (selected || here || s.id === 'galactic-core') {
        ctx.strokeStyle = `${s.color}88`;
        ctx.lineWidth = 1.1;
        const flare = r * 2.6;
        ctx.beginPath();
        ctx.moveTo(proj.x - flare, proj.y);
        ctx.lineTo(proj.x + flare, proj.y);
        ctx.moveTo(proj.x, proj.y - flare * 0.75);
        ctx.lineTo(proj.x, proj.y + flare * 0.75);
        ctx.stroke();
      }

      // Star photosphere + white-hot core
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(proj.x, proj.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(proj.x, proj.y, r * 0.52, 0, Math.PI * 2);
      ctx.fill();

      if (sig) {
        const pulse = this.reducedMotion ? 0.5 : (0.5 + 0.5 * Math.sin(this._t * 4.4));
        ctx.strokeStyle = sig.color;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(proj.x, proj.y, r + 6.5 + pulse * 4.5, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (visited && !here) {
        ctx.strokeStyle = 'rgba(127, 255, 224, 0.65)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(proj.x, proj.y, r + 4, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (here) {
        ctx.strokeStyle = '#ffd266';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(proj.x, proj.y, r + 5.5, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (selected) {
        this._drawReticle(ctx, proj.x, proj.y, r + 10 + Math.sin(this._t * 5) * 1.8, '#7ef6ff', false);
      } else if (hovered) {
        this._drawReticle(ctx, proj.x, proj.y, r + 8, 'rgba(255, 224, 130, 0.85)', true);
      }

      const obsR = selected ? r + 17 : hovered ? r + 13 : here ? r + 7 : visited ? r + 5.5 : r + 3;
      obstacles.push({
        x0: proj.x - obsR,
        y0: proj.y - obsR,
        x1: proj.x + obsR,
        y1: proj.y + obsR,
      });

      const onScreen = proj.x >= -24 && proj.x <= w + 24 && proj.y >= -24 && proj.y <= h + 24;
      if (onScreen && (match || selected || here || onRoute)) {
        const prefix = here ? '★ ' : visited ? '✓ ' : '';
        const text = `${prefix}${s.name.toUpperCase()}`;
        const font = selected || here ? '700 10px ui-monospace, monospace' : '500 9px ui-monospace, monospace';
        pendingLabels.push({
          id: s.id,
          text,
          x: proj.x,
          y: proj.y,
          width: this._measureText(ctx, font, text) + 4,
          height: selected || here ? 13 : 12,
          radius: obsR,
          leaderStartR: obsR,
          priority: selected || here ? 0 : hovered ? 1 : onRoute ? 2 : 3,
          font,
          color: selected ? '#8ef4ff' : here ? '#ffe082' : hovered ? '#ffe082' : 'rgba(235, 232, 246, 0.88)',
          leaderColor: selected ? 'rgba(142, 244, 255, 0.5)' : here ? 'rgba(255, 224, 130, 0.48)' : 'rgba(210, 228, 255, 0.32)',
        });
      }
      ctx.globalAlpha = 1;
    }

    const placed = placeLabels(pendingLabels, obstacles, {
      width: w,
      height: h,
      pad: 8,
      padTop: 30,
      padBottom: 26,
      labelHeight: 12,
      labelMargin: 3,
      farStep: 13,
      leaderRadius: Infinity,
      extraRings: 5,
    });
    this._lastLabelObstacles = obstacles;
    this._lastPlacedLabels = placed;
    this._renderPlacedLabels(ctx, placed);
  }

  _renderCanvasOverlay(ctx, w, h) {
    ctx.save();
    // Top-left tactical sector telemetry pill
    ctx.font = '700 10px ui-monospace, monospace';
    ctx.fillStyle = 'rgba(142, 244, 255, 0.85)';
    ctx.textAlign = 'left';
    const head = this.view === 'system'
      ? 'ORRERY // SOLIS-IV (SERATH)'
      : `FIRST CHOIR CLUSTER // CHARTED ${this.visitedSystems.size}/${STAR_SYSTEMS.length}`;
    ctx.fillText(head, 14, 22);

    // Bottom-left plotted jump route readout in Galaxy view
    if (this.view === 'galaxy') {
      const route = this.getRoute(this.selectedId);
      if (route.jumps > 0) {
        const names = route.ids.map((id) => SYSTEM_BY_ID[id]?.name?.split(' ')[0] || id).join(' → ');
        ctx.font = '600 10px ui-monospace, monospace';
        ctx.fillStyle = 'rgba(255, 224, 130, 0.92)';
        ctx.fillText(`ROUTE: ${names.toUpperCase()} · ${route.jumps} ${route.jumps === 1 ? 'JUMP' : 'JUMPS'} · ${route.totalLy} LY`, 14, h - 14);
      }
    }

    // Hover callout pill
    if (this.hoveredId && this.hoveredId !== this.selectedId) {
      const p = this._projected.find((item) => item.id === this.hoveredId);
      if (p) {
        const txt = `${p.label.toUpperCase()} · ${p.sub}`;
        const calloutFont = '600 10px ui-monospace, monospace';
        const tw = this._measureText(ctx, calloutFont, txt) + 16;
        const bx = Math.max(10, Math.min(w - tw - 10, p.x - tw * 0.5));
        const by = Math.max(30, p.y - p.r - 32);
        ctx.fillStyle = 'rgba(10, 11, 24, 0.88)';
        ctx.strokeStyle = 'rgba(255, 224, 130, 0.6)';
        ctx.lineWidth = 1;
        ctx.fillRect(bx, by, tw, 20);
        ctx.strokeRect(bx, by, tw, 20);
        ctx.font = calloutFont;
        ctx.fillStyle = '#ffe082';
        ctx.textAlign = 'left';
        ctx.fillText(txt, bx + 8, by + 13);
      }
    }
    ctx.restore();
  }
}
