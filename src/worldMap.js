// The survey map (N): the frontier drawn from the same field the meadows grow
// from, with every landmark, vehicle and herd on it, and the three songs that
// call the Leviathan alongside. Clicking a landmark pins it to the compass.
import { clamp } from './util.js';
import { SONGS } from './fauna.js';
import { GEAR } from './inventory.js';
import { LOCKERS, PODS, VAULTS } from './gearSites.js';
import { GEYSER_SITES, MONOLITH_SITE, OBSERVATORY_SITE } from './geysers.js';
import { isTouch } from './touchText.js';
import { getSurveyMapAriaLabel, getSurveyMapNavigationHint } from './controlsRegistry.js';

const VIEW = { x: 2, z: -112, half: 234 }; // include the rim and its salvage pods
const SIZE = 720;
const RELIEF = 360;
const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export const toMap = (x, z) => [((x - VIEW.x) / (VIEW.half * 2) + 0.5) * SIZE, ((z - VIEW.z) / (VIEW.half * 2) + 0.5) * SIZE];

export class WorldMap {
  constructor({ canvas, songsEl, readout, outside, ground, onPin }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.songsEl = songsEl;
    this.readout = readout;
    this.outside = outside;
    this.ground = ground;
    this.relief = null;
    this.spots = [];
    canvas.width = canvas.height = SIZE;
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'button');
    canvas.setAttribute('aria-label', getSurveyMapAriaLabel(isTouch ? 'touch' : 'keyboard'));
    canvas.setAttribute('aria-describedby', readout.id);
    canvas.addEventListener('focus', () => {
      const spot = this.spots.find((s) => s.id === this.hover) ?? this.spots.find((s) => s.id === this.pinned) ?? this.spots[0];
      this.hover = spot?.id;
      this._read(spot);
    });
    canvas.addEventListener('keydown', (e) => {
      if (!this.spots.length) return;
      if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
        e.preventDefault();
        const dir = e.code === 'ArrowLeft' ? -1 : 1;
        const i = this.spots.findIndex((s) => s.id === this.hover);
        const start = i < 0 ? (dir > 0 ? -1 : 0) : i;
        const spot = this.spots[(start + dir + this.spots.length) % this.spots.length];
        this.hover = spot.id;
        this._read(spot);
      } else if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat && this.spots.some((s) => s.id === this.hover)) onPin(this.hover);
      }
    });
    const hit = (e) => {
      const r = canvas.getBoundingClientRect();
      const mx = ((e.clientX - r.left) / r.width) * SIZE, my = ((e.clientY - r.top) / r.height) * SIZE;
      let best = null, d = 20;
      for (const s of this.spots) { const k = Math.hypot(s.x - mx, s.y - my); if (k < d) { d = k; best = s; } }
      return best;
    };
    canvas.addEventListener('pointermove', (e) => {
      const s = hit(e);
      canvas.style.cursor = s ? 'pointer' : 'default';
      if (s?.id !== this.hover) { this.hover = s?.id; this._read(s); }
    });
    canvas.addEventListener('click', (e) => {
      const s = hit(e);
      if (s) { this.hover = s.id; onPin(s.id); }
    });
    songsEl.addEventListener('click', (e) => {
      const b = e.target.closest('[data-track]');
      if (b) onPin(b.getAttribute('data-track'));
    });
  }

  _read(s) {
    const title = s ? `${s.id === this.pinned ? '◆ ' : ''}${s.name} · ${s.distance} m` : 'Survey signals';
    const nav = this.canvas.dataset.navigation || getSurveyMapNavigationHint(isTouch ? 'touch' : 'keyboard');
    const text = `${title} · ${nav}`;
    if (this.readout.textContent !== text) this.readout.textContent = text;
  }

  // Shaded relief, painted once.
  _paintRelief() {
    const c = document.createElement('canvas');
    c.width = c.height = RELIEF;
    const g = c.getContext('2d'), img = g.createImageData(RELIEF, RELIEF);
    const { field, mesaTop } = this.outside, step = (VIEW.half * 2) / RELIEF;
    const groundAt = (x, z) => field?.height?.(x, z) ?? this.ground(x, z);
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
    this.relief = c;
  }

  draw({ player, yaw, rover, shuttle, codex, names, herd, flock, warren, leviathan, wardens, pinned }) {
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
    const taken = [];
    const label = (text, px, py, color = '#efe8ff') => {
      g.font = '600 13px system-ui, sans-serif'; g.textBaseline = 'middle'; g.textAlign = 'left';
      const w = g.measureText(text).width;
      // right, left, below, above: the first side that is free
      const at = [[px + 10, py], [px - w - 10, py], [px - w / 2, py + 17], [px - w / 2, py - 17], [px + 10, py + 17], [px + 10, py - 17]]
        .find(([x, y]) => x > 2 && x + w < SIZE - 2 && !taken.some((t) => x < t[0] + t[2] && x + w > t[0] && Math.abs(y - t[1]) < 15)) ?? [px + 10, py];
      taken.push([...at, w]);
      g.lineWidth = 4; g.strokeStyle = 'rgba(14,11,26,0.85)'; g.lineJoin = 'round';
      g.strokeText(text, ...at); g.fillStyle = color; g.fillText(text, ...at);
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
    for (const c of outside.crystals) dot(c.x, c.z, 2.6, codex.crystals.has(c.index) ? '#7fffe0' : '#ff9fe0');
    for (const lm of outside.landmarks) {
      const seen = codex.milestones.has(lm.milestone), id = `lm:${lm.key}`;
      const [px, py] = dot(lm.obj.x, lm.obj.z, 5, seen ? '#f5d27a' : 'rgba(20,16,34,0.8)', pinned === id ? '#8ef4ff' : seen ? '#3b2a12' : '#b9a6dc');
      add(id, seen ? names[lm.milestone].title : 'Unsurveyed signal', px, py);
    }
    const place = (id, name, x, z, color) => { const [px, py] = dot(x, z, 6, color, pinned === id ? '#8ef4ff' : '#17111f'); label(name, px, py, color); add(id, name, px, py); };
    place('outpost', 'Kestrel Outpost', -4, -33, '#ffe9c4');
    place('camp', 'Camp 04', outside.camp.x, outside.camp.z, '#ffe9c4');
    place('rover', 'Rover', rover.x, rover.z, '#ff8a6a');
    if (shuttle.y < 300) place('shuttle', 'Ibis-7', shuttle.x, shuttle.z, '#7fe3c8');
    // Lockers still holding gear, opened pods and the vaults.
    const box = (id, name, x, z, color, r = 5) => {
      const [px, py] = toMap(x, z);
      g.fillStyle = color; g.strokeStyle = pinned === id ? '#8ef4ff' : '#17111f'; g.lineWidth = 2;
      g.beginPath(); g.rect(px - r, py - r, r * 2, r * 2); g.fill(); g.stroke();
      add(id, name, px, py);
      return [px, py];
    };
    for (const l of LOCKERS) if (!codex.gear.has(l.gear)) label(GEAR[l.gear].name, ...box(`gear:${l.id}`, `${GEAR[l.gear].name} locker`, l.x, l.z, '#8ef4ff'), '#8ef4ff');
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
      const pt = box(`gear:${v.id}`, title, v.x, v.z, color, v.boss ? 6.5 : 5);
      if (v.boss) label('Overlord', pt[0], pt[1], site?.cleared ? '#7fffe0' : '#ffd97a');
    }
    // Prism Thermal Geysers & Obsidian Monolith
    for (const gs of GEYSER_SITES) {
      const [px, py] = dot(gs.x, gs.z, 4.2, 'rgba(142, 244, 255, 0.28)', pinned === `wonder:${gs.id}` ? '#ffd97a' : '#8ef4ff');
      add(`wonder:${gs.id}`, `Prism Geyser · ${gs.name}`, px, py);
    }
    {
      const awoke = codex.milestones.has('monolith');
      const [px, py] = dot(MONOLITH_SITE.x, MONOLITH_SITE.z, 6.2, awoke ? '#8ef4ff' : '#d888ff', pinned === 'wonder:monolith' ? '#ffd97a' : '#17111f');
      label('Monolith', px, py, awoke ? '#8ef4ff' : '#e6b8ff');
      add('wonder:monolith', awoke ? 'Obsidian Monolith (awakened)' : 'Obsidian Monolith · Ancient Anomaly', px, py);
    }
    {
      const awoke = codex.milestones.has('observatory');
      const [px, py] = dot(OBSERVATORY_SITE.x, OBSERVATORY_SITE.z, 6.0, awoke ? '#8fffe2' : '#ffd97a', pinned === 'wonder:observatory' ? '#8ef4ff' : '#17111f');
      label('Observatory', px, py, awoke ? '#8fffe2' : '#ffe69c');
      add('wonder:observatory', awoke ? 'Sunken Observatory (astrolabe synced)' : 'Sunken Observatory · Ancient Dome', px, py);
    }
    for (const m of herd) dot(m.pos.x, m.pos.z, 2 + m.s * 2, '#c9a8ff', '#241c2e');
    label('Striders', ...toMap(herd[0].pos.x, herd[0].pos.z), '#d9c2ff');
    for (const m of flock) dot(m.pos.x, m.pos.z, 1.6, '#9ff2e4');
    label('Skyrays', ...toMap(flock[0].pos.x, flock[0].pos.z), '#9ff2e4');
    label('Glimmers', ...dot(warren.x, warren.y, 4, '#ffe58a', '#241c2e'), '#ffe58a');
    const [lx, ly] = toMap(leviathan.pos.x, leviathan.pos.z);
    if (lx > 0 && ly > 0 && lx < SIZE && ly < SIZE) {
      g.save(); g.translate(lx, ly); g.rotate(-leviathan.yaw);
      g.fillStyle = '#ffb2df'; g.beginPath(); g.ellipse(-30, 0, 44, 9, 0, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.moveTo(-6, 0); g.lineTo(-36, 34); g.lineTo(-26, 0); g.lineTo(-36, -34); g.fill(); g.restore();
      label('The Leviathan', lx, ly, '#ffd3ee');
    }
    const [ux, uy] = toMap(clamp(player.x, VIEW.x - VIEW.half + 8, VIEW.x + VIEW.half - 8), clamp(player.z, VIEW.z - VIEW.half + 8, VIEW.z + VIEW.half - 8));
    g.save(); g.translate(ux, uy); g.rotate(-yaw);
    g.fillStyle = '#fff'; g.strokeStyle = '#17111f'; g.lineWidth = 2.5;
    g.beginPath(); g.moveTo(0, -13); g.lineTo(8, 9); g.lineTo(0, 4); g.lineTo(-8, 9); g.closePath(); g.stroke(); g.fill(); g.restore();
    g.font = '700 13px system-ui, sans-serif'; g.textAlign = 'center'; g.fillStyle = '#efe8ff'; g.fillText('N', SIZE / 2, 16);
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
    }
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
    if (html !== this._html) { this._html = html; this.songsEl.innerHTML = html; }
  }
}

function lerpN(a, b, t) { return a + (b - a) * t; }
