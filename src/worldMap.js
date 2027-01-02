// The survey map (N): the frontier drawn from the same field the meadows grow
// from, with every landmark, vehicle and herd on it, and the three songs that
// call the Leviathan alongside. Clicking a landmark pins it to the compass.
import { clamp } from './util.js';
import { placeLabels } from './labelSolver.js';
import { keepFocus } from './focusTrap.js';
import { SONGS, GEYSER_SITES, MONOLITH_SITE, OBSERVATORY_SITE, PHASE_RIFT_SITES, PHASE_SANCTUM_SITES, SKY_RAIL_LINES, SKY_ISLAND_SITES, CHOIR_VAULT_SITES, CRUCIBLE_SITE, BIOME_SITES } from './worldData.js';
import { landmarkPoint, surveyTrail } from './landmarks.js';
import { GEAR } from './inventory.js';
import { LOCKERS, PODS, VAULTS } from './gearSites.js';
import { isTouch } from './touchText.js';
import { getSurveyMapAriaLabel, getSurveyMapNavigationHint } from './controlsRegistry.js';

export const MAP_VIEW = Object.freeze({ x: -24, z: -112, half: 234 }); // Fossil Ribcage in the west through the eastern salvage pods
const VIEW = MAP_VIEW;
const SIZE = 720;
const RELIEF = 360;
const _reliefCache = new WeakMap();

// Shared shaded-relief terrain canvas builder used by both WorldMap and TacticalMinimap.
export function paintReliefCanvas(outside, ground) {
  if (outside && _reliefCache.has(outside)) return _reliefCache.get(outside);
  const c = document.createElement('canvas');
  c.width = c.height = RELIEF;
  const g = c.getContext('2d'), img = g.createImageData(RELIEF, RELIEF);
  const { field, mesaTop } = outside, step = (VIEW.half * 2) / RELIEF;
  const groundAt = (x, z) => field?.height?.(x, z) ?? ground(x, z);
  const evalH = (x, z) => {
    const m = mesaTop(x, z), y = groundAt(x, z);
    return m > y ? y + (m - y) * 0.55 : y;
  };
  const hereBuf = new Float32Array(RELIEF * RELIEF);
  const shift = 2 / step, minIdx = Math.ceil(shift);
  for (let j = 0; j < RELIEF; j++) for (let i = 0; i < RELIEF; i++) {
    const x = VIEW.x - VIEW.half + (i + 0.5) * step, z = VIEW.z - VIEW.half + (j + 0.5) * step;
    const top = mesaTop(x, z), y = groundAt(x, z);
    const rock = top > y;
    const here = rock ? y + (top - y) * 0.55 : y;
    const idx = j * RELIEF + i;
    hereBuf[idx] = here;
    let prev;
    if (i >= minIdx && j >= minIdx) {
      const u = i - shift, v = j - shift;
      const i0 = Math.floor(u), j0 = Math.floor(v);
      const tx = u - i0, tz = v - j0;
      const r0 = j0 * RELIEF, r1 = r0 + RELIEF;
      const a = hereBuf[r0 + i0] + (hereBuf[r0 + i0 + 1] - hereBuf[r0 + i0]) * tx;
      const b = hereBuf[r1 + i0] + (hereBuf[r1 + i0 + 1] - hereBuf[r1 + i0]) * tx;
      prev = a + (b - a) * tz;
    } else {
      prev = evalH(x - 2, z - 2);
    }
    const lit = clamp(0.8 + (prev - here) * -0.16, 0.45, 1.25);
    const v = field.drift(x, z), m = field.density(x, z);
    let r = 74, gr = 58, b = 104;
    if (rock) { r = 196; gr = 118; b = 172; } else {
      r += (lerpN(58, 128, v) - r) * m * 0.8; gr += (lerpN(128, 76, v) - gr) * m * 0.8; b += (lerpN(150, 148, v) - b) * m * 0.8;
    }
    const band = Math.abs((here * 1.1) % 1) < 0.1 && !rock ? 1.12 : 1; // contour lines
    const k = idx * 4;
    img.data[k] = r * lit * band; img.data[k + 1] = gr * lit * band; img.data[k + 2] = b * lit * band; img.data[k + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  if (outside) _reliefCache.set(outside, c);
  return c;
}
const LABEL_PX = 13;
const MIN_SCREEN_LABEL = 11; // CSS px
const HIT_RADIUS = 20;
const MIN_SCREEN_HIT = 22; // CSS px
const SELECTION_RING_OUTER = 16; // 13px radius + 3px half-stroke of 6px outer outline
const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const toMap = (x, z) => [((x - VIEW.x) / (VIEW.half * 2) + 0.5) * SIZE, ((z - VIEW.z) / (VIEW.half * 2) + 0.5) * SIZE];
const bearings = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

function membershipBits(items, hasFn) {
  if (!items?.length) return '0';
  let out = '';
  let word = 0;
  let bit = 0;
  for (let i = 0; i < items.length; i++) {
    if (hasFn(items[i])) word |= (1 << bit);
    bit++;
    if (bit === 30) {
      out += `${word.toString(36)}.`;
      word = 0;
      bit = 0;
    }
  }
  if (bit > 0 || !out) out += word.toString(36);
  return out;
}

export class WorldMap {
  constructor({ canvas, songsEl, trailEl, readout, travelBtn = null, outside, ground, onPin, onFastTravel = null }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.songsEl = songsEl;
    this.trailEl = trailEl;
    this.travelBtn = travelBtn;
    this.onFastTravel = onFastTravel;
    this._travelSpot = null;
    travelBtn?.addEventListener('click', () => {
      if (this._travelSpot && this.onFastTravel) this.onFastTravel(this._travelSpot);
    });
    trailEl?.querySelector('#trailToggle').addEventListener('click', () => {
      if (!this.trailPin) return;
      this.hover = this.trailPin.replace('trail:', 'lm:');
      onPin(this.trailPin);
    });
    this.readout = readout;
    this.outside = outside;
    this.ground = ground;
    this.relief = null;
    this.spots = [];
    this.trailLabels = [];
    this._width = 0;
    this._sizeStale = false;
    this._lastDrawSig = null;
    this._textWidthCache = new Map();
    // Canvas spots keep their normal landmark IDs while the session pin
    // distinguishes a trail from a one-off visit to that same site.
    const select = (id) => onPin(id === this.pinned ? this._frame.pinned : id);
    canvas.width = canvas.height = SIZE;
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'application');
    canvas.setAttribute('aria-label', getSurveyMapAriaLabel(isTouch ? 'touch' : 'keyboard'));
    canvas.setAttribute('aria-describedby', readout.id);
    canvas.addEventListener('focus', () => {
      const spot = this.spots.find((s) => s.id === this.hover) ?? this.spots.find((s) => s.id === this.pinned) ?? this.spots[0];
      const nextHover = spot?.id;
      const changed = nextHover !== this.hover;
      this.hover = nextHover;
      this._read(spot);
      if (changed && this._frame) this.draw(this._frame);
    });
    canvas.addEventListener('keydown', (e) => {
      if (!this.spots.length) return;
      if (e.code === 'ArrowLeft' || e.code === 'ArrowRight' || e.code === 'ArrowUp' || e.code === 'ArrowDown') {
        e.preventDefault();
        const dir = (e.code === 'ArrowLeft' || e.code === 'ArrowUp') ? -1 : 1;
        const i = this.spots.findIndex((s) => s.id === this.hover);
        const start = i < 0 ? (dir > 0 ? -1 : 0) : i;
        const spot = this.spots[(start + dir + this.spots.length) % this.spots.length];
        const changed = spot.id !== this.hover;
        this.hover = spot.id;
        this._read(spot);
        if (changed && this._frame) this.draw(this._frame);
      } else if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat && this.spots.some((s) => s.id === this.hover)) select(this.hover);
      }
    });
    // A rotated or resized window changes the label scale; repaint at once.
    if (typeof ResizeObserver !== 'undefined') {
      this._resizeObserver = new ResizeObserver((entries) => {
        const w = entries[entries.length - 1]?.contentRect?.width;
        if (w > 0 && w !== this._width) {
          this._width = w;
          if (this._frame) this.draw(this._frame);
        }
      });
      this._resizeObserver.observe(canvas);
    } else {
      this._syncFallbackWidth();
      this._onWindowResize = () => {
        this._sizeStale = true;
        if (this._syncFallbackWidth() && this._frame) this.draw(this._frame);
      };
      if (typeof window !== 'undefined') {
        window.addEventListener?.('resize', this._onWindowResize);
      }
    }
    const hit = (e) => {
      const r = canvas.getBoundingClientRect();
      const mx = ((e.clientX - r.left) / r.width) * SIZE, my = ((e.clientY - r.top) / r.height) * SIZE;
      for (const label of this.trailLabels) {
        if (Math.hypot(label.x - mx, label.y - my) <= label.r) return this.spots.find((s) => s.id === label.id);
      }
      const scale = r.width > 0 ? SIZE / r.width : this._scale();
      let best = null, d = Math.max(HIT_RADIUS, MIN_SCREEN_HIT * scale);
      for (const s of this.spots) { const k = Math.hypot(s.x - mx, s.y - my); if (k < d) { d = k; best = s; } }
      return best;
    };
    canvas.addEventListener('pointermove', (e) => {
      const s = hit(e);
      canvas.style.cursor = s ? 'pointer' : 'default';
      if (s?.id !== this.hover) {
        this.hover = s?.id;
        this._read(s);
        if (this._frame) this.draw(this._frame);
      }
    });
    canvas.addEventListener('click', (e) => {
      const s = hit(e);
      if (s) { this.hover = s.id; select(s.id); }
    });
    canvas.addEventListener('dblclick', (e) => {
      const s = hit(e);
      if (s?.fastTravel && this.onFastTravel) this.onFastTravel(s);
    });
    songsEl.addEventListener('click', (e) => {
      const b = e.target.closest('[data-track]');
      if (b) onPin(b.getAttribute('data-track'));
    });
  }

  // Canvas units per CSS pixel: the 720 px canvas is scaled down by CSS.
  _scale() {
    return this._width ? SIZE / this._width : 1;
  }

  _syncFallbackWidth() {
    if (!this.canvas || this._resizeObserver) return false;
    const w = this.canvas.clientWidth || 0;
    if (w > 0) {
      const changed = w !== this._width;
      this._width = w;
      this._sizeStale = false;
      return changed;
    }
    this._sizeStale = true;
    return false;
  }

  _measureText(font, text) {
    let byText = this._textWidthCache.get(font);
    if (!byText) {
      if (this._textWidthCache.size >= 16) this._textWidthCache.clear();
      byText = new Map();
      this._textWidthCache.set(font, byText);
    }
    let w = byText.get(text);
    if (w === undefined) {
      this.ctx.font = font;
      w = this.ctx.measureText(text).width;
      byText.set(text, w);
    }
    return w;
  }

  _frameSignature(frame) {
    const { player, yaw, rover, speeder, shuttle, codex, herd, flock, warren, leviathan, wardens, patrols, worldEvent, baseItems } = frame;
    const crystalBits = membershipBits(this.outside.crystals, (c) => codex.crystals.has(c.index));
    const milestoneBits = membershipBits(this.outside.landmarks, (lm) => codex.milestones.has(lm.milestone));
    const gearBits = membershipBits(LOCKERS, (l) => codex.gear.has(l.gear));
    const cacheBits = membershipBits(PODS, (p) => codex.caches.has(p.id));
    const songBits = membershipBits(SONGS, (s) => codex.songs.has(s.id));
    let sig = `${Math.round(player.x * 4)},${Math.round(player.z * 4)},${Math.round((yaw || 0) * 100)}`
      + `|${rover ? `${Math.round(rover.x * 4)},${Math.round(rover.z * 4)}` : ''}`
      + `|${speeder ? `${Math.round(speeder.x * 4)},${Math.round(speeder.z * 4)}` : ''}`
      + `|${shuttle ? `${Math.round(shuttle.x * 4)},${Math.round(shuttle.z * 4)},${shuttle.y < 300 ? 1 : 0}` : ''}`
      + `|${crystalBits},${milestoneBits},${gearBits},${cacheBits},${songBits},${codex.songs.size}`
      + `,${codex.milestones.has('monolith') ? 1 : 0}${codex.milestones.has('observatory') ? 1 : 0}${codex.milestones.has('leviathan') ? 1 : 0}${codex.wreckSalvaged ? 1 : 0}`
      + `,${codex.phaseRifts?.size || 0},${codex.skyRails?.size || 0},${codex.skyIslands?.size || 0},${codex.choirVaults?.size || 0}`
      + `|${frame.pinned || ''}|${this.hover || ''}|${this._width}`;
    if (worldEvent?.pos) {
      sig += `|e:${worldEvent.kind},${Math.round(worldEvent.pos.x * 2)},${Math.round(worldEvent.pos.z * 2)}`;
    }
    if (baseItems?.length) {
      sig += '|b:';
      for (let i = 0; i < baseItems.length; i++) {
        const b = baseItems[i];
        if (b?.pos && (b.kind === 'beacon' || b.kind === 'hab' || b.kind === 'reactor' || b.kind === 'pad' || b.kind === 'teleporter' || b.kind === 'silo' || b.kind === 'relay')) {
          sig += `${b.id}:${Math.round(b.pos.x)},${Math.round(b.pos.z)};`;
        }
      }
    }
    if (wardens?.sites?.length) {
      let ws = '';
      for (let i = 0; i < wardens.sites.length; i++) {
        const s = wardens.sites[i];
        ws += (s.cleared ? 2 : 0) | (s.hostile ? 1 : 0);
      }
      sig += `|w:${ws}`;
    }
    if (herd?.length) {
      sig += '|h:';
      for (let i = 0; i < herd.length; i++) {
        const p = herd[i].pos;
        sig += `${Math.round(p.x * 2)},${Math.round(p.z * 2)};`;
      }
    }
    if (flock?.length) {
      sig += '|f:';
      for (let i = 0; i < flock.length; i++) {
        const p = flock[i].pos;
        sig += `${Math.round(p.x * 2)},${Math.round(p.z * 2)};`;
      }
    }
    if (warren) sig += `|r:${Math.round(warren.x * 2)},${Math.round(warren.y * 2)}`;
    if (leviathan) sig += `|l:${Math.round(leviathan.pos.x * 2)},${Math.round(leviathan.pos.z * 2)},${Math.round((leviathan.yaw || 0) * 50)}`;
    if (patrols?.length) {
      sig += '|p:';
      for (let i = 0; i < patrols.length; i++) {
        const p = patrols[i];
        sig += `${p.id}:${Math.round(p.x)},${Math.round(p.z)},${Math.round(p.coneX)},${Math.round(p.coneZ)},${p.state};`;
      }
    }
    return sig;
  }

  _read(s) {
    const title = s ? `${s.id === this.pinned ? '◆ ' : ''}${s.name} · ${s.distance} m` : 'Survey signals';
    const nav = this.canvas.dataset.navigation || getSurveyMapNavigationHint(isTouch ? 'touch' : 'keyboard');
    const text = `${title} · ${nav}`;
    if (this.readout.textContent !== text) this.readout.textContent = text;
    if (this.travelBtn) {
      const canTravel = Boolean(s?.fastTravel && this.onFastTravel);
      this._travelSpot = canTravel ? s : null;
      if (this.travelBtn.hidden === canTravel) this.travelBtn.hidden = !canTravel;
      if (canTravel) {
        const label = `Fast-travel → ${s.name}`;
        if (this.travelBtn.textContent !== label) this.travelBtn.textContent = label;
      }
    }
  }

  _trail({ logged, stops, pin }, player, active) {
    const el = this.trailEl, total = this.outside.landmarks.length;
    this.trailPin = pin;
    let signal = 'All landmarks logged';
    if (stops.length) {
      const at = landmarkPoint(stops[0]);
      const dx = at.x - player.x, dz = at.z - player.z;
      const bearing = bearings[(Math.round(Math.atan2(dx, -dz) * 4 / Math.PI) + 8) % 8];
      const distance = Math.round(Math.hypot(dx, dz));
      signal = distance ? `${active ? 'Next' : 'Nearest'} signal · ${distance} m ${bearing}` : 'At the signal';
    }
    const button = el.querySelector('#trailToggle');
    const progress = el.querySelector('progress');
    if (progress.max !== total || progress.value !== logged) {
      progress.max = total;
      progress.value = logged;
      el.querySelector('#trailCount').textContent = `${logged} / ${total} logged`;
    }
    const readout = el.querySelector('#trailSignal');
    if (readout.textContent !== signal) readout.textContent = signal;
    const action = active ? 'Stop trail' : 'Start trail';
    if (button.textContent !== action) button.textContent = action;
    if (button.hidden !== !pin) keepFocus(el, () => {
      button.hidden = !pin;
      el.querySelector('#trailHint').hidden = !pin;
    });
    if (el.hidden) el.hidden = false;
  }

  // Shaded relief, painted once and shared with TacticalMinimap.
  _paintRelief() {
    this.relief = paintReliefCanvas(this.outside, this.ground);
  }

  draw(frame) {
    const { player, yaw, rover, speeder, shuttle, codex, names, herd, flock, warren, leviathan, wardens, patrols, worldEvent, baseItems } = frame;
    const pinned = frame.pinned?.replace(/^trail:/, 'lm:');
    this._frame = frame;
    if (!this._resizeObserver && (this._sizeStale || this._width <= 0)) {
      this._syncFallbackWidth();
    }
    const sig = this._frameSignature(frame);
    if (this.relief && sig === this._lastDrawSig) return;
    this._lastDrawSig = sig;
    const labelPx = Math.max(LABEL_PX, MIN_SCREEN_LABEL * this._scale());
    const ratio = labelPx / LABEL_PX;
    const labelFont = `600 ${labelPx}px system-ui, sans-serif`;
    if (!this.relief) this._paintRelief();
    const { ctx: g, outside } = this;
    g.imageSmoothingEnabled = true;
    g.drawImage(this.relief, 0, 0, SIZE, SIZE);
    const dot = (x, z, r, fill, ring) => {
      const [px, py] = toMap(x, z);
      g.beginPath(); g.arc(px, py, r, 0, Math.PI * 2); g.fillStyle = fill; g.fill();
      if (ring) { g.strokeStyle = ring; g.lineWidth = 2; g.stroke(); }
      return [px, py];
    };
    const obstacles = [];
    const pendingLabels = [];
    const addObstacle = (px, py, r) => obstacles.push({ x0: px - r, y0: py - r, x1: px + r, y1: py + r });
    g.font = labelFont;
    const queueLabel = (text, px, py, color = '#efe8ff', meta = {}) => {
      pendingLabels.push({
        id: meta.id ?? null,
        text,
        x: px,
        y: py,
        width: meta.step ? 17 * ratio : this._measureText(labelFont, text),
        step: meta.step,
        color,
        priority: meta.priority ?? 5,
        radius: meta.radius ?? 6,
      });
    };
    // the road and the outpost
    g.strokeStyle = 'rgba(30,22,48,0.85)'; g.lineWidth = 5; g.lineCap = 'round'; g.beginPath();
    outside.road.forEach(([x, z], i) => { const [px, py] = toMap(x, z); if (i) g.lineTo(px, py); else g.moveTo(px, py); });
    g.stroke();
    const [ax, ay] = toMap(-73, -45), [bx, by] = toMap(41, 29);
    g.fillStyle = 'rgba(38,29,56,0.9)'; g.fillRect(ax, ay, bx - ax, by - ay);
    g.fillStyle = '#d9cfe9'; { const [x0, y0] = toMap(-9, -8), [x1, y1] = toMap(9, 8); g.fillRect(x0, y0, x1 - x0, y1 - y0); }

    this.spots = [];
    const add = (id, name, px, py) => this.spots.push({ id, name, x: px, y: py });
    const [ux, uy] = toMap(clamp(player.x, VIEW.x - VIEW.half + 8, VIEW.x + VIEW.half - 8), clamp(player.z, VIEW.z - VIEW.half + 8, VIEW.z + VIEW.half - 8));
    const trail = surveyTrail(outside.landmarks, codex.milestones, player, frame.pinned);
    const active = Boolean(trail.pin && frame.pinned === trail.pin);
    this._trail(trail, player, active);
    if (active) {
      g.save();
      g.beginPath(); g.moveTo(ux, uy);
      for (const lm of trail.stops) {
        const at = landmarkPoint(lm);
        g.lineTo(...toMap(at.x, at.z));
      }
      g.setLineDash([6, 7]);
      g.lineWidth = 5; g.strokeStyle = '#17112c'; g.stroke();
      g.lineWidth = 2.5; g.strokeStyle = '#7fffe0'; g.stroke();
      g.restore();
    }
    for (const c of outside.crystals) dot(c.x, c.z, 2.6, codex.crystals.has(c.index) ? '#7fffe0' : '#ff9fe0');
    for (const lm of outside.landmarks) {
      const seen = codex.milestones.has(lm.milestone), at = landmarkPoint(lm);
      const step = active ? trail.stops.indexOf(lm) + 1 : 0;
      const id = `lm:${lm.key}`;
      if (step) {
        const [px, py] = dot(at.x, at.z, 6, step === 1 ? '#7fffe0' : '#17112c', step === 1 ? '#17112c' : '#7fffe0');
        queueLabel(String(step), px, py, '#7fffe0', { id, step, priority: 0 });
        addObstacle(px, py, 7);
        add(id, `Survey Trail · Stop ${step}`, px, py);
      } else {
        const [px, py] = dot(at.x, at.z, 5, seen ? '#f5d27a' : 'rgba(20,16,34,0.8)', pinned === id ? '#8ef4ff' : seen ? '#3b2a12' : '#b9a6dc');
        addObstacle(px, py, 6);
        add(id, seen ? names[lm.milestone].title : 'Unsurveyed signal', px, py);
      }
    }
    const place = (id, name, x, z, color, priority) => {
      const [px, py] = dot(x, z, 6, color, pinned === id ? '#8ef4ff' : '#17111f');
      addObstacle(px, py, 7);
      queueLabel(name, px, py, color, { id, priority, radius: 6 });
      add(id, name, px, py);
    };
    place('outpost', 'Kestrel Outpost', -4, -33, '#ffe9c4', 1);
    place('camp', 'Camp 04', outside.camp.x, outside.camp.z, '#ffe9c4', 1);
    place('rover', 'Rover', rover.x, rover.z, '#ff8a6a', 2);
    if (speeder) place('speeder', 'Zephyr-9', speeder.x, speeder.z, '#7ef6ff', 2);
    if (shuttle.y < 300) place('shuttle', 'Ibis-7', shuttle.x, shuttle.z, '#7fe3c8', 2);
    // Signature Frontier Biomes (Fungal Grove, KSS Albatross, First Choir Arches)
    if (BIOME_SITES?.fungal) {
      const [px, py] = dot(BIOME_SITES.fungal.x, BIOME_SITES.fungal.z, 5.4, '#7fffe0', pinned === 'biome:fungal' ? '#ffe082' : '#17111f');
      addObstacle(px, py, 6.5);
      queueLabel('Fungal Grove', px, py, '#9effea', { id: 'biome:fungal', priority: 4, radius: 6 });
      add('biome:fungal', 'Bioluminescent Fungal Grove', px, py);
    }
    // Serath Harmonic Sky-Rail Lines (glowing transit corridors)
    if (SKY_RAIL_LINES?.length) {
      for (const rail of SKY_RAIL_LINES) {
        const done = Boolean(codex.skyRails?.has(rail.id));
        g.save();
        g.beginPath();
        rail.anchors.forEach(([x, z], i) => {
          const [px, py] = toMap(x, z);
          if (i) g.lineTo(px, py); else g.moveTo(px, py);
        });
        g.lineCap = 'round';
        g.lineJoin = 'round';
        g.lineWidth = 4;
        g.strokeStyle = 'rgba(18,14,32,0.75)';
        g.stroke();
        g.lineWidth = done ? 2.4 : 1.7;
        g.setLineDash(done ? [] : [5, 4]);
        g.strokeStyle = rail.color;
        g.globalAlpha = done ? 0.92 : 0.65;
        g.stroke();
        g.restore();
      }
    }
    const freighterSite = BIOME_SITES?.freighter || BIOME_SITES?.wreck;
    if (freighterSite) {
      const [px, py] = dot(freighterSite.x, freighterSite.z, 5.4, codex.wreckSalvaged ? '#8fd8cc' : '#ffb86b', pinned === 'biome:freighter' ? '#8ef4ff' : '#17111f');
      addObstacle(px, py, 6.5);
      queueLabel('Albatross', px, py, '#ffd29e', { id: 'biome:freighter', priority: 4, radius: 6 });
      add('biome:freighter', codex.wreckSalvaged ? 'KSS Albatross (salvaged)' : 'KSS Albatross Wreck', px, py);
    }
    if (BIOME_SITES?.arches?.[0]) {
      const arch = BIOME_SITES.arches[0];
      const [px, py] = dot(arch.x, arch.z, 4.8, '#d49bff', pinned === 'biome:arches' ? '#ffe082' : '#17111f');
      addObstacle(px, py, 6);
      add('biome:arches', 'First Choir Resonance Arches', px, py);
    }
    // Dynamic World Event (Volatile Geode / Orbital Crash-Pod)
    if (worldEvent?.pos) {
      const evColor = worldEvent.kind === 'geode' ? '#ff9852' : '#7ef6ff';
      const evLabel = worldEvent.kind === 'geode' ? 'Volatile Geode' : 'Crash-Pod';
      const [px, py] = dot(worldEvent.pos.x, worldEvent.pos.z, 6.2, evColor, '#ffffff');
      addObstacle(px, py, 7.5);
      queueLabel(evLabel, px, py, evColor, { id: 'worldEvent', priority: 2, radius: 7 });
      add('worldEvent', `${evLabel} · Dynamic Frontier Event`, px, py);
    }
    // Deployed Frontier Base Key Nodes (beacons, hab domes, reactors, pads)
    if (baseItems?.length) {
      for (const b of baseItems) {
        if (!b?.pos || (b.kind !== 'beacon' && b.kind !== 'hab' && b.kind !== 'reactor' && b.kind !== 'pad' && b.kind !== 'teleporter' && b.kind !== 'silo' && b.kind !== 'relay')) continue;
        const [px, py] = toMap(b.pos.x, b.pos.z);
        g.save();
        g.translate(px, py);
        g.rotate(Math.PI / 4);
        g.fillStyle = b.kind === 'teleporter' ? '#d49bff' : b.kind === 'silo' ? '#ffe078' : b.kind === 'relay' ? '#64f0ff' : b.kind === 'beacon' ? '#7ef6ff' : b.kind === 'reactor' ? '#ffd266' : '#8ff0da';
        g.strokeStyle = pinned === `base:${b.id}` ? '#ffe082' : '#17111f';
        g.lineWidth = 1.8;
        g.fillRect(-4, -4, 8, 8);
        g.strokeRect(-4, -4, 8, 8);
        g.restore();
        addObstacle(px, py, 6);
        const bName = b.kind === 'teleporter' ? 'Harmonic Warp Gate' : b.kind === 'silo' ? 'Resource Silo' : b.kind === 'relay' ? 'Power Relay Mast' : b.kind === 'beacon' ? 'Base Beacon' : b.kind === 'hab' ? 'Hab Dome' : b.kind === 'reactor' ? 'Solar Reactor' : 'Vehicle Pad';
        const spot = { id: `base:${b.id}`, name: bName, x: px, y: py };
        if (b.kind === 'beacon' || b.kind === 'hab' || b.kind === 'teleporter') {
          spot.fastTravel = true;
          spot.worldPos = b.pos;
          spot.kind = b.kind;
        }
        this.spots.push(spot);
      }
    }
    // Lockers still holding gear, opened pods and the vaults.
    const box = (id, name, x, z, color, r = 5) => {
      const [px, py] = toMap(x, z);
      g.fillStyle = color; g.strokeStyle = pinned === id ? '#8ef4ff' : '#17111f'; g.lineWidth = 2;
      g.beginPath(); g.rect(px - r, py - r, r * 2, r * 2); g.fill(); g.stroke();
      addObstacle(px, py, r + 1.5);
      add(id, name, px, py);
      return [px, py];
    };
    for (const l of LOCKERS) {
      if (!codex.gear.has(l.gear)) {
        const id = `gear:${l.id}`;
        const [px, py] = box(id, `${GEAR[l.gear].name} locker`, l.x, l.z, '#8ef4ff');
        queueLabel(GEAR[l.gear].name, px, py, '#8ef4ff', { id, priority: 3, radius: 6 });
      }
    }
    for (const p of PODS) if (codex.caches.has(p.id)) box(`gear:${p.id}`, 'Salvage pod, emptied', p.x, p.z, '#5f5570', 3.5);
    for (const v of VAULTS) {
      const site = wardens?.sites?.find((s) => s.id === v.id);
      const color = site?.cleared ? '#7fffe0' : site?.hostile ? '#ff3d4a' : v.boss ? '#ffd97a' : '#ff7a5a';
      const title = site?.cleared
        ? `${v.name || 'Warden vault'}: cleared`
        : site?.hostile
          ? `${v.name || 'Warden vault'}: Wardens alerted!`
          : v.boss
            ? 'Sovereign Vault · Warden Overlord Boss'
            : 'Warden vault: Sungold, guarded';
      const id = `gear:${v.id}`;
      const pt = box(id, title, v.x, v.z, color, v.boss ? 6.5 : 5);
      if (v.boss) queueLabel('Overlord', pt[0], pt[1], site?.cleared ? '#7fffe0' : '#ffd97a', { id, priority: 3, radius: 7.5 });
    }
    // Prism Thermal Geysers & Obsidian Monolith
    for (const gs of GEYSER_SITES) {
      const [px, py] = dot(gs.x, gs.z, 4.2, 'rgba(142, 244, 255, 0.28)', pinned === `wonder:${gs.id}` ? '#ffd97a' : '#8ef4ff');
      addObstacle(px, py, 5.5);
      add(`wonder:${gs.id}`, `Prism Geyser · ${gs.name}`, px, py);
    }
    {
      const awoke = codex.milestones.has('monolith');
      const [px, py] = dot(MONOLITH_SITE.x, MONOLITH_SITE.z, 6.2, awoke ? '#8ef4ff' : '#d888ff', pinned === 'wonder:monolith' ? '#ffd97a' : '#17111f');
      addObstacle(px, py, 7.5);
      queueLabel('Monolith', px, py, awoke ? '#8ef4ff' : '#e6b8ff', { id: 'wonder:monolith', priority: 4, radius: 6.5 });
      add('wonder:monolith', awoke ? 'Obsidian Monolith (awakened)' : 'Obsidian Monolith · Ancient Anomaly', px, py);
    }
    {
      const awoke = codex.milestones.has('observatory');
      const [px, py] = dot(OBSERVATORY_SITE.x, OBSERVATORY_SITE.z, 6.0, awoke ? '#8fffe2' : '#ffd97a', pinned === 'wonder:observatory' ? '#8ef4ff' : '#17111f');
      addObstacle(px, py, 7.5);
      queueLabel('Observatory', px, py, awoke ? '#8fffe2' : '#ffe69c', { id: 'wonder:observatory', priority: 4, radius: 6.5 });
      add('wonder:observatory', awoke ? 'Sunken Observatory (astrolabe synced)' : 'Sunken Observatory · Ancient Dome', px, py);
    }
    for (const rf of PHASE_RIFT_SITES) {
      const done = Boolean(codex.phaseRifts?.has(rf.id));
      const [px, py] = toMap(rf.x, rf.z);
      g.save();
      g.translate(px, py);
      g.rotate(Math.PI / 4);
      g.fillStyle = done ? '#7fffe0' : rf.color;
      g.strokeStyle = pinned === `wonder:${rf.id}` ? '#ffffff' : '#17111f';
      g.lineWidth = pinned === `wonder:${rf.id}` ? 2.4 : 1.8;
      g.fillRect(-4.6, -4.6, 9.2, 9.2);
      g.strokeRect(-4.6, -4.6, 9.2, 9.2);
      g.restore();
      addObstacle(px, py, 7.2);
      queueLabel(rf.shortName, px, py, done ? '#7fffe0' : rf.color, { id: `wonder:${rf.id}`, priority: 4, radius: 6.5 });
      add(`wonder:${rf.id}`, done ? `${rf.name} (harmonized)` : `${rf.name} · Phase Trial`, px, py);
    }
    // Floating Harmonic Aether Sky-Islands (Fast-Travel enabled once claimed!)
    for (const isl of SKY_ISLAND_SITES) {
      const claimed = Boolean(codex.skyIslands?.has(isl.id));
      const id = `island:${isl.id}`;
      const [px, py] = toMap(isl.x, isl.z);
      g.save();
      g.translate(px, py);
      g.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2 - Math.PI / 2;
        const rx = Math.cos(a) * 6.2;
        const ry = Math.sin(a) * 6.2;
        if (k === 0) g.moveTo(rx, ry); else g.lineTo(rx, ry);
      }
      g.closePath();
      g.fillStyle = claimed ? '#7fffe0' : isl.color;
      g.strokeStyle = pinned === id ? '#ffffff' : '#17111f';
      g.lineWidth = pinned === id ? 2.4 : 1.8;
      g.fill();
      g.stroke();
      g.restore();
      addObstacle(px, py, 7.5);
      queueLabel(isl.shortName, px, py, claimed ? '#7fffe0' : isl.color, { id, priority: 4, radius: 7 });
      const spot = {
        id,
        name: claimed ? `${isl.name} (claimed)` : `${isl.name} · Floating Isle`,
        x: px,
        y: py,
      };
      if (claimed) {
        spot.fastTravel = true;
        spot.worldPos = { x: isl.x + (isl.deckRadius || 9) * 0.45, y: this.ground(isl.x, isl.z) + isl.alt + 0.5, z: isl.z };
        spot.kind = 'skyIsland';
      }
      this.spots.push(spot);
    }
    // First Choir Resonance Vault Sanctuaries (Fast-Travel + Overcharge Shrine once unsealed!)
    for (const cv of CHOIR_VAULT_SITES) {
      const unsealed = Boolean(codex.choirVaults?.has(cv.id));
      const id = `vault:${cv.id}`;
      const [px, py] = toMap(cv.x, cv.z);
      g.save();
      g.translate(px, py);
      g.beginPath();
      g.moveTo(0, -6.8);
      g.lineTo(6.2, 0);
      g.lineTo(0, 6.8);
      g.lineTo(-6.2, 0);
      g.closePath();
      g.fillStyle = unsealed ? '#7fffe0' : cv.color;
      g.strokeStyle = pinned === id ? '#ffffff' : '#ffe488';
      g.lineWidth = pinned === id ? 2.4 : 1.7;
      g.fill();
      g.stroke();
      g.restore();
      addObstacle(px, py, 7.8);
      queueLabel(cv.shortName, px, py, unsealed ? '#7fffe0' : cv.color, { id, priority: 3, radius: 7 });
      const spot = {
        id,
        name: unsealed ? `${cv.name} (unsealed)` : `${cv.name} · 3-Pylon Choir Vault`,
        x: px,
        y: py,
      };
      if (unsealed) {
        spot.fastTravel = true;
        spot.worldPos = { x: cv.x + 5.6, y: this.ground(cv.x, cv.z) + 0.6, z: cv.z };
        spot.kind = 'choirVault';
      }
      this.spots.push(spot);
    }
    // First-Choir Crucible Endless Arena (Southern Basin)
    {
      const id = `crucible:${CRUCIBLE_SITE.id}`;
      const bestWave = codex.crucible?.bestWave || 0;
      const [px, py] = toMap(CRUCIBLE_SITE.x, CRUCIBLE_SITE.z);
      g.save();
      g.translate(px, py);
      g.beginPath();
      g.arc(0, 0, 7.2, 0, Math.PI * 2);
      g.fillStyle = bestWave >= 3 ? '#ffe488' : CRUCIBLE_SITE.color;
      g.strokeStyle = pinned === id ? '#ffffff' : '#7ef6ff';
      g.lineWidth = pinned === id ? 2.4 : 1.8;
      g.fill();
      g.stroke();
      g.restore();
      addObstacle(px, py, 8.2);
      queueLabel(CRUCIBLE_SITE.shortName, px, py, '#ffcf66', { id, priority: 3, radius: 8 });
      const spot = {
        id,
        name: bestWave > 0 ? `${CRUCIBLE_SITE.name} (Best: Wave ${bestWave})` : `${CRUCIBLE_SITE.name} · Endless Arena`,
        x: px,
        y: py,
      };
      if (bestWave > 0) {
        spot.fastTravel = true;
        spot.worldPos = { x: CRUCIBLE_SITE.x + 12, y: this.ground(CRUCIBLE_SITE.x + 12, CRUCIBLE_SITE.z) + 0.6, z: CRUCIBLE_SITE.z };
        spot.kind = 'crucible';
      }
      this.spots.push(spot);
    }
    // Split-Reality Vertical Phase Sanctuaries (3 Dual-Polarity Towers)
    for (const ps of PHASE_SANCTUM_SITES) {
      const id = `sanctum:${ps.id}`;
      const claimed = codex.phaseSanctums?.has(ps.id);
      const [px, py] = toMap(ps.x, ps.z);
      g.save();
      g.translate(px, py);
      g.rotate(Math.PI / 4);
      g.fillStyle = claimed ? '#7fffe0' : ps.color;
      g.strokeStyle = pinned === id ? '#ffffff' : '#17111f';
      g.lineWidth = pinned === id ? 2.3 : 1.7;
      g.fillRect(-5.2, -5.2, 10.4, 10.4);
      g.strokeRect(-5.2, -5.2, 10.4, 10.4);
      g.restore();
      addObstacle(px, py, 7.2);
      queueLabel(ps.shortName, px, py, claimed ? '#7fffe0' : ps.color, { id, priority: 3, radius: 7 });
      const spot = {
        id,
        name: claimed ? `${ps.name} (Harmonized · Fast Travel)` : `${ps.name} · Split-Polarity Tower`,
        x: px,
        y: py,
      };
      if (claimed) {
        spot.fastTravel = true;
        spot.worldPos = { x: ps.x + 2.4, y: this.ground(ps.x, ps.z) + 20.0, z: ps.z };
        spot.kind = 'sanctum';
      }
      this.spots.push(spot);
    }
    if (herd?.length) {
      for (const m of herd) dot(m.pos.x, m.pos.z, 2 + m.s * 2, '#c9a8ff', '#241c2e');
      const [hx, hy] = toMap(herd[0].pos.x, herd[0].pos.z);
      addObstacle(hx, hy, 5);
      queueLabel('Striders', hx, hy, '#d9c2ff', { priority: 5, radius: 5 });
    }
    if (flock?.length) {
      for (const m of flock) dot(m.pos.x, m.pos.z, 1.6, '#9ff2e4');
      const [fx, fy] = toMap(flock[0].pos.x, flock[0].pos.z);
      addObstacle(fx, fy, 4);
      queueLabel('Skyrays', fx, fy, '#9ff2e4', { priority: 5, radius: 4 });
    }
    if (warren) {
      const [wx, wy] = dot(warren.x, warren.y, 4, '#ffe58a', '#241c2e');
      addObstacle(wx, wy, 5);
      queueLabel('Glimmers', wx, wy, '#ffe58a', { priority: 5, radius: 5 });
    }
    if (leviathan) {
      const [lx, ly] = toMap(leviathan.pos.x, leviathan.pos.z);
      if (lx > 0 && ly > 0 && lx < SIZE && ly < SIZE) {
        g.save(); g.translate(lx, ly); g.rotate(-leviathan.yaw);
        g.fillStyle = '#ffb2df'; g.beginPath(); g.ellipse(-30, 0, 44, 9, 0, 0, Math.PI * 2); g.fill();
        g.beginPath(); g.moveTo(-6, 0); g.lineTo(-36, 34); g.lineTo(-26, 0); g.lineTo(-36, -34); g.fill(); g.restore();
        queueLabel('The Leviathan', lx, ly, '#ffd3ee', { priority: 5, radius: 8 });
      }
    }
    if (patrols?.length) {
      const mapScale = SIZE / (VIEW.half * 2);
      for (const p of patrols) {
        const [dx, dy] = toMap(p.x, p.z);
        if (dx < -30 || dy < -30 || dx > SIZE + 30 || dy > SIZE + 30) continue;
        const color = p.state === 'alerted' ? '#ff3d54'
          : p.state === 'suspicious' ? '#ffba42'
            : p.blind ? '#9c7fd4' : '#6ce8ff';
        if (!p.blind) {
          const [cx, cy] = toMap(p.coneX, p.coneZ);
          const cr = Math.max(5, (p.coneRadius || 8) * mapScale);
          const vx = cx - dx, vy = cy - dy;
          const vlen = Math.hypot(vx, vy) || 1;
          const nx = -vy / vlen, ny = vx / vlen;
          g.save();
          g.fillStyle = p.state === 'alerted' ? 'rgba(255,61,84,0.28)'
            : p.state === 'suspicious' ? 'rgba(255,186,66,0.25)'
              : 'rgba(108,232,255,0.18)';
          g.beginPath();
          g.moveTo(dx, dy);
          g.lineTo(cx + nx * cr, cy + ny * cr);
          g.arc(cx, cy, cr, Math.atan2(ny, nx), Math.atan2(-ny, -nx), false);
          g.closePath();
          g.fill();
          g.strokeStyle = color;
          g.lineWidth = 1.1;
          g.globalAlpha = 0.55;
          g.beginPath();
          g.arc(cx, cy, cr, 0, Math.PI * 2);
          g.stroke();
          g.restore();
        }
        g.save();
        g.translate(dx, dy);
        g.rotate(p.yaw);
        g.fillStyle = color;
        g.strokeStyle = '#17111f';
        g.lineWidth = 1.8;
        g.beginPath();
        g.moveTo(0, 7);
        g.lineTo(6, -5);
        g.lineTo(0, -2);
        g.lineTo(-6, -5);
        g.closePath();
        g.fill();
        g.stroke();
        g.restore();
        addObstacle(dx, dy, 8);
      }
    }
    g.save(); g.translate(ux, uy); g.rotate(-yaw);
    g.fillStyle = '#fff'; g.strokeStyle = '#17111f'; g.lineWidth = 2.5;
    g.beginPath(); g.moveTo(0, -13); g.lineTo(8, 9); g.lineTo(0, 4); g.lineTo(-8, 9); g.closePath(); g.stroke(); g.fill(); g.restore();
    obstacles.push({ x0: ux - 10, y0: uy - 14, x1: ux + 10, y1: uy + 11 });
    const north = 16 * ratio;
    g.font = `700 ${labelPx}px system-ui, sans-serif`; g.textAlign = 'center'; g.fillStyle = '#efe8ff'; g.fillText('N', SIZE / 2, north);
    obstacles.push({ x0: SIZE / 2 - 8 * ratio, y0: north - 8 * ratio, x1: SIZE / 2 + 8 * ratio, y1: north + 8 * ratio });
    this.pinned = pinned;
    const [px, py] = toMap(player.x, player.z);
    for (const s of this.spots) s.distance = Math.round(Math.hypot(s.x - px, s.y - py) * VIEW.half * 2 / SIZE);
    this.spots.sort((a, b) => a.distance - b.distance);
    const selected = this.spots.find((s) => s.id === this.hover);
    if (selected) {
      const { x, y } = selected;
      g.save();
      g.beginPath();
      g.arc(x, y, 13, 0, Math.PI * 2);
      g.lineWidth = 6; g.strokeStyle = '#17112c'; g.stroke();
      g.lineWidth = 3; g.strokeStyle = pinned === selected.id ? '#7fffe0' : '#ffe18c'; g.stroke();
      g.restore();
      addObstacle(x, y, SELECTION_RING_OUTER + 1);
    }
    for (const item of pendingLabels) {
      if (item.id && (item.id === selected?.id || item.id === pinned)) item.priority = 0;
      if (item.id && item.id === selected?.id) item.radius = SELECTION_RING_OUTER;
    }
    const placed = placeLabels(pendingLabels, obstacles, {
      labelHeight: 15 * ratio, labelMargin: 2 * ratio, farStep: 14 * ratio, gapScale: ratio,
    });
    g.save();
    g.lineWidth = 1.25;
    g.lineCap = 'round';
    g.strokeStyle = 'rgba(239, 232, 255, 0.45)';
    for (const item of placed) {
      if (!item.leader || item.step) continue;
      const nx = clamp(item.x, item.box.x0, item.box.x1);
      const ny = clamp(item.y, item.box.y0, item.box.y1);
      const dx = nx - item.x, dy = ny - item.y, dist = Math.hypot(dx, dy);
      const startR = (item.radius ?? 6) + 2;
      if (dist > startR + 3) {
        g.beginPath();
        g.moveTo(item.x + (dx / dist) * startR, item.y + (dy / dist) * startR);
        g.lineTo(nx - (dx / dist) * 2, ny - (dy / dist) * 2);
        g.stroke();
      }
    }
    g.font = labelFont;
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    g.lineWidth = 4 * ratio;
    g.strokeStyle = 'rgba(14,11,26,0.85)';
    g.lineJoin = 'round';
    this.trailLabels = [];
    for (const item of placed) {
      if (item.step) {
        // Offset the numbers like labels so close pairs stay legible even on a phone.
        const x = item.labelX + item.width / 2;
        this.trailLabels.push({ id: item.id, x, y: item.labelY, r: item.width / 2 });
        g.save();
        g.beginPath(); g.moveTo(item.x, item.y); g.lineTo(x, item.labelY);
        g.lineWidth = 1.5 * ratio; g.strokeStyle = item.color; g.stroke();
        g.beginPath(); g.arc(x, item.labelY, item.width / 2, 0, Math.PI * 2);
        g.fillStyle = item.step === 1 ? item.color : '#17112c';
        g.strokeStyle = item.step === 1 ? '#17112c' : item.color;
        g.lineWidth = 1.5 * ratio; g.fill(); g.stroke();
        g.textAlign = 'center'; g.fillStyle = g.strokeStyle;
        g.fillText(item.text, x, item.labelY);
        g.restore();
        continue;
      }
      g.strokeText(item.text, item.labelX, item.labelY);
      g.fillStyle = item.color;
      g.fillText(item.text, item.labelX, item.labelY);
    }
    g.restore();
    this._read(selected);
    this._songs(codex, pinned);
  }

  _songs(codex, pinned) {
    const done = codex.songs.size, all = done >= SONGS.length, met = codex.milestones.has('leviathan');
    const rows = SONGS.map((s) => {
      const has = codex.songs.has(s.id), id = `song:${s.id}`;
      return `<li class="${has ? 'done' : ''}"><b>${has ? '♪' : '○'} ${escapeHtml(s.name)}</b><span>${has ? `Recorded: ${escapeHtml(s.part)}.` : escapeHtml(s.hint)}</span>${
        has ? '' : `<button class="btn" type="button" data-track="${id}">${pinned === id ? 'Tracking' : 'Track'}</button>`}</li>`;
    }).join('');
    const html = `<div class="codex-kicker">SONG OF THE DEEP SKY</div>
      <h3>${met ? 'She knows your voice' : all ? 'Sing at the Choir Spire' : 'Something vast is singing'}</h3>
      <p>${met ? 'Ring the Choir Spire whenever you want to fly with her again.' : all ? 'You carry the whole song. Play it at the Choir Spire and watch the sky.' : 'Three animals of the plains each carry a part of its song. Record all three.'}</p>
      <ul>${rows}</ul>${all ? `<button class="btn accent" type="button" data-track="lm:spire">${pinned === 'lm:spire' ? 'Choir Spire pinned' : 'Pin the Choir Spire'}</button>` : ''}`;
    if (html !== this._html) { this._html = html; keepFocus(this.songsEl, () => { this.songsEl.innerHTML = html; }); }
  }
}

function lerpN(a, b, t) { return a + (b - a) * t; }
