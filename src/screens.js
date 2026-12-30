import * as THREE from 'three';
import { isTouch } from './touchText.js';
import { padPromptKey } from './gamepad.js';

// Live procedural canvas displays, doorway wayfinding nameplates, and "you are here"
// deck directory maps. Strictly budgets canvas texture uploads (<= 4 / sec) and only
// updates screens whose zone / realm is currently visible.

const FONT = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const PAL = {
  bg: '#0e1320',
  bg2: '#151c2e',
  grid: 'rgba(127, 227, 200, 0.14)',
  border: '#49b2aa',
  teal: '#7fe3c8',
  cyan: '#8ef4ff',
  blue: '#59b7ff',
  amber: '#f5d27a',
  pink: '#ffa6e6',
  red: '#ff7373',
  lilac: '#d9c4ef',
  text: '#ece7f2',
  muted: '#8f99b3',
};

function drawFrame(ctx, w, h, title, tag = '') {
  ctx.fillStyle = PAL.bg;
  ctx.fillRect(0, 0, w, h);

  // subtle horizontal scanlines
  ctx.fillStyle = 'rgba(255,255,255,0.025)';
  for (let y = 0; y < h; y += 6) ctx.fillRect(0, y, w, 2);

  // outer border
  ctx.strokeStyle = PAL.border;
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 10, w - 20, h - 20);

  // header bar
  ctx.fillStyle = PAL.bg2;
  ctx.fillRect(14, 14, w - 28, 46);
  ctx.fillStyle = PAL.teal;
  ctx.fillRect(14, 14, 8, 46);

  ctx.fillStyle = PAL.text;
  ctx.font = `700 24px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 32, 38);

  if (tag) {
    ctx.fillStyle = PAL.amber;
    ctx.font = `700 20px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.fillText(tag, w - 26, 38);
  }
}

// Bridge and bay displays show the commissioned hull, not a fixed one.
const shipLabel = (st) => (st.shipName || 'IBIS-7').toUpperCase();

export class ScreenManager {
  constructor({ maxRedrawsPerSec = 4 } = {}) {
    this.screens = [];
    this.minInterval = 1 / maxRedrawsPerSec;
    this._lastUpload = -10;
    this._cursor = 0;
  }

  create({ width = 512, height = 384, draw, hz = 2, realm = 'surface', zones = null }) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = 4;
    const material = new THREE.MeshBasicMaterial({ map: tex });

    const entry = {
      canvas,
      ctx,
      tex,
      material,
      draw,
      hz,
      realm, // 'surface' | 'aboard' | 'both'
      zones: zones ? new Set(zones) : null,
      nextAt: 0,
      dirty: true,
    };

    // Initial draw at load time so every display starts crisp.
    draw(ctx, width, height, 0, {});
    tex.needsUpdate = true;
    if (hz > 0) this.screens.push(entry);
    return {
      material,
    };
  }

  markAllDirty() {
    for (const s of this.screens) s.dirty = true;
  }

  update(t, state) {
    if (!this.screens.length) return;
    if (t - this._lastUpload < this.minInterval) return;

    const aboard = Boolean(state.aboard);
    const visZones = state.visibleZones;
    const n = this.screens.length;

    for (let step = 0; step < n; step++) {
      const idx = (this._cursor + step) % n;
      const s = this.screens[idx];
      if (s.realm === 'surface' && aboard) continue;
      if (s.realm === 'aboard' && !aboard) continue;
      if (s.zones && visZones) {
        let vis = false;
        for (const z of s.zones) if (visZones.has(z)) { vis = true; break; }
        if (!vis) continue;
      }
      if (!s.dirty && t < s.nextAt) continue;

      s.draw(s.ctx, s.canvas.width, s.canvas.height, t, state);
      s.tex.needsUpdate = true;
      s.dirty = false;
      s.nextAt = t + (s.hz > 0 ? 1 / s.hz : 9999);
      this._lastUpload = t;
      this._cursor = (idx + 1) % n;
      break;
    }
  }
}

// --- Static crisp wayfinding plaques (layer 1 decals)
export function makeNameplateMaterial(title, subtitle = '') {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#141928';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = '#49b2aa';
  ctx.lineWidth = 6;
  ctx.strokeRect(5, 5, c.width - 10, c.height - 10);
  ctx.fillStyle = '#49b2aa';
  ctx.fillRect(10, 10, 18, c.height - 20);

  ctx.fillStyle = '#ece7f2';
  ctx.font = `700 ${subtitle ? 40 : 46}px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(title.toUpperCase(), 42, subtitle ? 48 : 66);

  if (subtitle) {
    ctx.fillStyle = '#8ef4ff';
    ctx.font = `600 24px ${FONT}`;
    ctx.fillText(subtitle.toUpperCase(), 42, 92);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  return new THREE.MeshBasicMaterial({ map: tex });
}

export function makeDeckSignMaterial(deckCode, title, items = []) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 384;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#121726';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = '#49b2aa';
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, c.width - 16, c.height - 16);

  ctx.fillStyle = '#49b2aa';
  ctx.fillRect(14, 14, c.width - 28, 76);
  ctx.fillStyle = '#0e1320';
  ctx.font = `800 44px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(deckCode, 30, 54);

  ctx.fillStyle = '#8ef4ff';
  ctx.font = `700 26px ${FONT}`;
  ctx.fillText(title, 30, 126);

  ctx.fillStyle = '#ece7f2';
  ctx.font = `600 24px ${FONT}`;
  items.forEach((line, i) => {
    ctx.fillStyle = '#7fe3c8';
    ctx.fillRect(30, 168 + i * 40, 10, 10);
    ctx.fillStyle = '#ece7f2';
    ctx.fillText(line, 52, 174 + i * 40);
  });

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  return new THREE.MeshBasicMaterial({ map: tex });
}

// --- Live screen painter factories
export function createWorldScreens(mgr, zones = []) {
  const s = {};

  // 1. BRIDGE: Orbital plot of Serath + Shearwater + Outpost link
  s.bridgeOrbit = mgr.create({
    width: 512, height: 384, hz: 2, realm: 'aboard', zones: ['bridge', 'spineFore'],
    draw(ctx, w, h, t, st) {
      drawFrame(ctx, w, h, 'ORBITAL PLOT · SERATH', 'ALT 3000m');
      const cx = w * 0.45, cy = h * 0.57, r = 92;

      // grid circles
      ctx.strokeStyle = PAL.grid;
      ctx.lineWidth = 2;
      for (const rr of [118, 146]) {
        ctx.beginPath();
        ctx.ellipse(cx, cy, rr * 1.28, rr * 0.72, -0.18, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Serath disc
      ctx.fillStyle = '#6c518b';
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = PAL.lilac;
      ctx.lineWidth = 4;
      ctx.stroke();

      // Outpost marker on surface
      const ox = cx - 22, oy = cy - 42;
      ctx.fillStyle = PAL.amber;
      ctx.beginPath();
      ctx.arc(ox, oy, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = `700 18px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.fillText('KESTREL', ox + 12, oy + 2);

      // Moving Shearwater marker on orbit ellipse
      const ang = t * 0.25;
      const sx = cx + Math.cos(ang) * 146 * 1.28;
      const sy = cy + Math.sin(ang) * 146 * 0.72;
      ctx.strokeStyle = 'rgba(142,244,255,0.45)';
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(sx, sy);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = PAL.cyan;
      ctx.beginPath();
      ctx.arc(sx, sy, 8, 0, Math.PI * 2);
      ctx.fill();

      // Right-hand orbital data column
      const rx = w - 160;
      ctx.fillStyle = PAL.muted;
      ctx.font = `600 18px ${FONT}`;
      ctx.fillText('VESSEL', rx, 98);
      ctx.fillStyle = PAL.text;
      ctx.font = `700 22px ${FONT}`;
      ctx.fillText('KSO-1', rx, 124);

      ctx.fillStyle = PAL.muted;
      ctx.font = `600 18px ${FONT}`;
      ctx.fillText('LINK', rx, 174);
      ctx.fillStyle = PAL.teal;
      ctx.font = `700 22px ${FONT}`;
      ctx.fillText('LOCKED', rx, 200);

      ctx.fillStyle = PAL.muted;
      ctx.font = `600 18px ${FONT}`;
      ctx.fillText('SURVEY', rx, 250);
      ctx.fillStyle = PAL.pink;
      ctx.font = `700 22px ${FONT}`;
      ctx.fillText(`${st.crystalsScanned ?? 0} CRYSTL`, rx, 276);

      ctx.fillStyle = PAL.amber;
      ctx.font = `700 18px ${FONT}`;
      ctx.fillText(st.relayRecovered ? 'R4: ONLINE' : 'R4: SOS', rx, 326);
    },
  });

  // 2. BRIDGE: Real-time Ibis-7 Shuttle Telemetry
  s.bridgeShuttle = mgr.create({
    width: 512, height: 384, hz: 2, realm: 'aboard', zones: ['bridge', 'hangar', 'flightDeck', 'spineFore'],
    draw(ctx, w, h, t, st) {
      const sh = st.shuttle;
      const docked = Boolean(sh?.docked);
      const landed = sh ? sh.landed : true;
      const alt = Math.max(0, Math.round(sh?.altitude ?? 0));
      const spd = Math.round(sh?.speed ?? 0);
      const status = docked ? 'DOCKED · HANGAR' : landed ? 'PAD · KESTREL' : alt > 300 ? 'ORBITAL FLIGHT' : 'AIRBORNE';
      const statusCol = docked ? PAL.cyan : landed ? PAL.teal : PAL.amber;

      drawFrame(ctx, w, h, `${shipLabel(st)} TELEMETRY`, docked ? 'DECK 02' : 'SURFACE');

      ctx.fillStyle = PAL.bg2;
      ctx.fillRect(28, 78, w - 56, 62);
      ctx.fillStyle = statusCol;
      ctx.font = `700 30px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText(status, w / 2, 110);

      // Stylized shuttle silhouette
      ctx.save();
      ctx.translate(w * 0.3, h * 0.64);
      ctx.strokeStyle = statusCol;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(64, 0);
      ctx.lineTo(18, -28);
      ctx.lineTo(-56, -28);
      ctx.lineTo(-68, -14);
      ctx.lineTo(-68, 14);
      ctx.lineTo(-56, 28);
      ctx.lineTo(18, 28);
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(14, -28); ctx.lineTo(-10, -54); ctx.lineTo(-28, -28);
      ctx.moveTo(14, 28); ctx.lineTo(-10, 54); ctx.lineTo(-28, 28);
      ctx.stroke();
      ctx.restore();

      // Telemetry readouts
      const lx = 264;
      ctx.textAlign = 'left';
      const rows = [
        ['ALTITUDE', `${alt} m`, PAL.text],
        ['SPEED', `${spd} m/s`, PAL.text],
        ['HULL', '100% SEAL', PAL.teal],
        ['GATES', `${st.gatesPassed ?? 0} / 6`, PAL.pink],
      ];
      rows.forEach(([k, v, col], i) => {
        const y = 180 + i * 44;
        ctx.fillStyle = PAL.muted;
        ctx.font = `600 18px ${FONT}`;
        ctx.fillText(k, lx, y);
        ctx.fillStyle = col;
        ctx.font = `700 24px ${FONT}`;
        ctx.fillText(v, lx + 115, y);
      });
    },
  });

  // 3. ENGINEERING: Drive Core Output & Coolant Loop
  s.engineering = mgr.create({
    width: 512, height: 384, hz: 2, realm: 'aboard', zones: ['engineering', 'hangar', 'concourse'],
    draw(ctx, w, h, t, st) {
      const mode = st.coreMode || 'CRUISE';
      const mult = mode === 'OVERDRIVE' ? 1.0 : mode === 'STANDBY' ? 0.38 : 0.72;
      const accent = mode === 'OVERDRIVE' ? PAL.pink : mode === 'STANDBY' ? PAL.blue : PAL.cyan;
      drawFrame(ctx, w, h, 'HARMONIC DRIVE CORE', mode);

      // Output bars
      const bars = 12;
      const bw = (w - 92) / bars;
      for (let i = 0; i < bars; i++) {
        const wave = 0.75 + 0.25 * Math.sin(t * 2.4 + i * 0.6);
        const bh = Math.round(136 * mult * wave);
        ctx.fillStyle = i % 3 === 0 ? accent : PAL.teal;
        ctx.fillRect(46 + i * bw, 232 - bh, bw - 8, bh);
      }

      ctx.strokeStyle = PAL.grid;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(36, 234); ctx.lineTo(w - 36, 234);
      ctx.stroke();

      const outMW = (140 * mult + Math.sin(t) * 2.4).toFixed(1);
      const tempK = (288 + 94 * mult + Math.cos(t * 0.8) * 1.6).toFixed(0);
      ctx.textAlign = 'left';
      ctx.fillStyle = PAL.muted;
      ctx.font = `600 20px ${FONT}`;
      ctx.fillText('OUTPUT', 36, 276);
      ctx.fillStyle = accent;
      ctx.font = `700 28px ${FONT}`;
      ctx.fillText(`${outMW} MW`, 36, 312);

      ctx.fillStyle = PAL.muted;
      ctx.font = `600 20px ${FONT}`;
      ctx.fillText('COOLANT', 220, 276);
      ctx.fillStyle = PAL.amber;
      ctx.font = `700 28px ${FONT}`;
      ctx.fillText(`${tempK} K`, 220, 312);

      ctx.fillStyle = PAL.muted;
      ctx.font = `600 20px ${FONT}`;
      ctx.fillText('SYNC', 376, 276);
      ctx.fillStyle = PAL.teal;
      ctx.font = `700 28px ${FONT}`;
      ctx.fillText('99.8%', 376, 312);
    },
  });

  // 4. SURVEY LAB: Crystal Assay Spectrum
  s.surveyLab = mgr.create({
    width: 512, height: 384, hz: 2, realm: 'aboard', zones: ['surveyLab', 'spineFore'],
    draw(ctx, w, h, t, st) {
      const sp = st.lastCrystal;
      drawFrame(ctx, w, h, 'CRYSTAL ASSAY LAB', st.assayActive ? 'SCANNING' : 'READY');

      // Waveform spectrum
      ctx.strokeStyle = PAL.pink;
      ctx.lineWidth = 4;
      ctx.beginPath();
      for (let x = 32; x < w - 32; x += 6) {
        const u = (x - 32) / (w - 64);
        const amp = st.assayActive ? 54 : 30;
        const y = 158 - Math.sin(u * 18 + t * 3.5) * Math.sin(u * Math.PI) * amp
          - Math.cos(u * 42 - t * 2) * (amp * 0.35);
        if (x === 32) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      ctx.strokeStyle = PAL.cyan;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let x = 32; x < w - 32; x += 8) {
        const u = (x - 32) / (w - 64);
        const y = 158 + Math.cos(u * 14 - t * 2.5) * Math.sin(u * Math.PI) * 26;
        if (x === 32) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.fillStyle = PAL.muted;
      ctx.font = `600 18px ${FONT}`;
      ctx.fillText('ACTIVE SPECIMEN', 34, 248);
      ctx.fillStyle = PAL.cyan;
      ctx.font = `700 26px ${FONT}`;
      ctx.fillText(sp ? sp.name.toUpperCase() : 'SERATH LILAC QUARTZ', 34, 282);
      ctx.fillStyle = PAL.amber;
      ctx.font = `600 20px ${FONT}`;
      ctx.fillText(sp ? sp.band : '412 Hz · BASELINE SAMPLE', 34, 316);

      ctx.textAlign = 'right';
      ctx.fillStyle = PAL.teal;
      ctx.font = `700 22px ${FONT}`;
      ctx.fillText(`${st.crystalsScanned ?? 0} LOGGED`, w - 32, 348);
    },
  });

  // 5. MEDBAY: Heart-Rate Trace & Bioscan
  s.medbay = mgr.create({
    width: 512, height: 384, hz: 2, realm: 'aboard', zones: ['medbay', 'spineAft'],
    draw(ctx, w, h, t, st) {
      drawFrame(ctx, w, h, 'MEDBAY VITALS', st.bioscanActive ? 'BIOSCAN' : 'NOMINAL');

      // ECG trace
      ctx.strokeStyle = PAL.grid;
      ctx.lineWidth = 1;
      for (let x = 32; x < w - 32; x += 32) {
        ctx.beginPath(); ctx.moveTo(x, 82); ctx.lineTo(x, 224); ctx.stroke();
      }
      for (let y = 82; y <= 224; y += 32) {
        ctx.beginPath(); ctx.moveTo(32, y); ctx.lineTo(w - 32, y); ctx.stroke();
      }

      ctx.strokeStyle = PAL.teal;
      ctx.lineWidth = 4;
      ctx.beginPath();
      for (let x = 32; x < w - 32; x += 4) {
        const phase = ((x - 32) / 92 + t * 1.1) % 1;
        let dy = 0;
        if (phase > 0.42 && phase < 0.46) dy = -12;
        else if (phase >= 0.46 && phase < 0.50) dy = 68;
        else if (phase >= 0.50 && phase < 0.54) dy = -26;
        else if (phase >= 0.62 && phase < 0.72) dy = 14;
        const y = 166 - dy;
        if (x === 32) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      const hr = Math.round(68 + Math.sin(t * 0.7) * 3);
      ctx.textAlign = 'left';
      ctx.fillStyle = PAL.teal;
      ctx.font = `700 32px ${FONT}`;
      ctx.fillText(`HR ${hr} BPM`, 34, 282);
      ctx.fillStyle = PAL.cyan;
      ctx.fillText('O2  99%', 276, 282);
      ctx.fillStyle = PAL.muted;
      ctx.font = `600 20px ${FONT}`;
      ctx.fillText('RAD DOSE: 0.04 mSv · ALL CREW CLEAR', 34, 332);
    },
  });

  // 6. CARGO HOLD: Ore Manifest (static / slow update)
  s.cargo = mgr.create({
    width: 512, height: 384, hz: 0.5, realm: 'aboard', zones: ['cargoHold', 'lowerSpine'],
    draw(ctx, w, h, t, st) {
      drawFrame(ctx, w, h, 'CARGO MANIFEST', 'HOLD 02');
      const items = [
        ['KSO-MINE-04', 'LILAC QUARTZ', '14.2 t', PAL.pink],
        ['KSO-MINE-07', 'CYAN BERYL', '03.8 t', PAL.cyan],
        ['KSO-SUP-11', 'HYDRO NUTRIENT', '02.4 t', PAL.teal],
        ['KSO-EVA-02', 'N2 / O2 CELLS', '01.9 t', PAL.amber],
      ];
      ctx.textAlign = 'left';
      items.forEach(([code, name, wt, col], i) => {
        const y = 104 + i * 58;
        ctx.fillStyle = PAL.bg2;
        ctx.fillRect(28, y - 22, w - 56, 46);
        ctx.fillStyle = col;
        ctx.fillRect(28, y - 22, 8, 46);
        ctx.font = `700 20px ${FONT}`;
        ctx.fillStyle = PAL.muted;
        ctx.fillText(code, 48, y + 2);
        ctx.fillStyle = PAL.text;
        ctx.fillText(name, 206, y + 2);
        ctx.textAlign = 'right';
        ctx.fillStyle = col;
        ctx.fillText(wt, w - 42, y + 2);
        ctx.textAlign = 'left';
      });
      ctx.fillStyle = PAL.teal;
      ctx.font = `700 20px ${FONT}`;
      ctx.fillText(`MINING RIG: ${st.miningActive ? 'EXTRACTING' : 'STANDBY'}`, 32, 344);
    },
  });

  // 7. HYDROPONICS: Grow Cycle Progress
  s.hydroponics = mgr.create({
    width: 512, height: 384, hz: 1, realm: 'aboard', zones: ['hydroponics', 'lowerSpine'],
    draw(ctx, w, h, t, st) {
      drawFrame(ctx, w, h, 'HYDROPONICS BAY', st.mistActive ? 'MISTING' : 'UV CYCLE');
      const bays = [
        ['VIOLET KALE', 0.86, '#7bc28f'],
        ['SERATH MOSS', 0.64, PAL.pink],
        ['ALGAE SPIRAL', 0.92, PAL.teal],
        ['DWARF CITRUS', 0.51, PAL.amber],
      ];
      bays.forEach(([label, pct, col], i) => {
        const y = 106 + i * 56;
        ctx.textAlign = 'left';
        ctx.fillStyle = PAL.text;
        ctx.font = `700 20px ${FONT}`;
        ctx.fillText(label, 34, y);
        ctx.textAlign = 'right';
        ctx.fillStyle = col;
        ctx.fillText(`${Math.round(pct * 100)}%`, w - 34, y);
        ctx.fillStyle = PAL.bg2;
        ctx.fillRect(34, y + 14, w - 68, 16);
        ctx.fillStyle = col;
        ctx.fillRect(34, y + 14, (w - 68) * pct, 16);
      });
      ctx.textAlign = 'left';
      ctx.fillStyle = PAL.cyan;
      ctx.font = `700 22px ${FONT}`;
      const hum = st.mistActive ? '88%' : '68%';
      ctx.fillText(`HUMIDITY ${hum} · O2 +14.2 L/H`, 34, 346);
    },
  });

  // 8. TRANSIT PAD PEDESTAL (Pod & Concourse)
  s.transit = mgr.create({
    width: 512, height: 384, hz: 1, realm: 'both',
    draw(ctx, w, h, t, st) {
      const aboard = Boolean(st.aboard);
      drawFrame(ctx, w, h, 'ORBITAL TRANSIT PAD', 'READY');
      ctx.textAlign = 'center';
      ctx.fillStyle = PAL.cyan;
      ctx.font = `700 32px ${FONT}`;
      ctx.fillText(aboard ? 'DEST: KESTREL POD' : 'DEST: SHEARWATER', w / 2, 134);

      const pulse = 0.5 + 0.5 * Math.sin(t * 3.0);
      ctx.strokeStyle = PAL.teal;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(w / 2, 232, 46 + pulse * 10, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = PAL.amber;
      ctx.font = `700 24px ${FONT}`;
      const pad = st.padProfile;
      ctx.fillText(pad ? `PRESS ${padPromptKey('T', pad)}` : isTouch ? 'TAP TRANSIT' : 'PRESS [T]', w / 2, 236);

      ctx.fillStyle = PAL.muted;
      ctx.font = `600 20px ${FONT}`;
      ctx.fillText('QUANTUM RELAY PHASE LOCKED · 3000m', w / 2, 336);
    },
  });

  // 9. DECK DIRECTORY ("You Are Here" live map of BOTH Deck 1 & Deck 2!)
  s.deckMap = mgr.create({
    width: 512, height: 384, hz: 1.5, realm: 'aboard',
    draw(ctx, w, h, t, st) {
      const curZone = st.zone || 'concourse';
      drawFrame(ctx, w, h, 'SHEARWATER DECK MAP', 'KSO-1');

      const drawDeck = (deckId, label, ox, oy, scale) => {
        ctx.textAlign = 'left';
        ctx.fillStyle = PAL.amber;
        ctx.font = `700 18px ${FONT}`;
        ctx.fillText(label, ox, oy - 12);

        const deckZones = zones.filter((z) => z.deck === deckId && z.id !== 'flightDeck');
        for (const z of deckZones) {
          const x = ox + (z.bounds.x0 + 22) * scale;
          const y = oy + (z.bounds.z0 + 5.6) * scale;
          const zw = (z.bounds.x1 - z.bounds.x0) * scale;
          const zh = (z.bounds.z1 - z.bounds.z0) * scale;
          const active = z.id === curZone;
          ctx.fillStyle = active ? 'rgba(142,244,255,0.34)' : 'rgba(73,178,170,0.12)';
          ctx.fillRect(x, y, zw, zh);
          ctx.strokeStyle = active ? PAL.cyan : PAL.border;
          ctx.lineWidth = active ? 3 : 1.5;
          ctx.strokeRect(x, y, zw, zh);

          if (active) {
            const pulse = 5 + 3 * Math.sin(t * 5);
            ctx.fillStyle = PAL.pink;
            ctx.beginPath();
            ctx.arc(x + zw / 2, y + zh / 2, pulse, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      };

      drawDeck('main', 'DECK 01 · HABITATION & BRIDGE', 28, 96, 9.2);
      drawDeck('lower', 'DECK 02 · ENGINEERING & HANGAR', 28, 240, 9.2);

      const curObj = zones.find((z) => z.id === curZone);
      ctx.textAlign = 'right';
      ctx.fillStyle = PAL.pink;
      ctx.font = `700 20px ${FONT}`;
      ctx.fillText(`HERE: ${(curObj?.name || curZone).toUpperCase()}`, w - 26, h - 24);
    },
  });

  // 10. CABINS 1-4: Personal screens (static rich art + crew badge)
  const cabinMeta = [
    ['CMDR. OKAFOR', 'LOG 114 · BRIDGE DUTY', PAL.teal],
    ['DR. S. VANE', 'LOG 118 · XENOGEOLOGY', PAL.pink],
    ['M. LINDQVIST', 'LOG 121 · CORE SPECS', PAL.amber],
    ['PILOT TENZIN', 'LOG 124 · BELT GATES', PAL.cyan],
  ];
  s.cabins = cabinMeta.map(([name, note, col], i) => mgr.create({
    width: 512, height: 384, hz: 0, realm: 'aboard',
    draw(ctx, w, h) {
      drawFrame(ctx, w, h, `CABIN ${i + 1}`, 'LOG READY');
      ctx.textAlign = 'left';
      ctx.fillStyle = col;
      ctx.font = `700 32px ${FONT}`;
      ctx.fillText(name, 34, 122);
      ctx.fillStyle = PAL.text;
      ctx.font = `600 22px ${FONT}`;
      ctx.fillText(note, 34, 166);

      // Decorative mini illustration
      ctx.strokeStyle = col;
      ctx.lineWidth = 3;
      ctx.strokeRect(34, 198, w - 68, 108);
      for (let k = 0; k < 5; k++) {
        ctx.fillStyle = k % 2 === 0 ? col : PAL.lilac;
        ctx.globalAlpha = 0.25 + k * 0.14;
        ctx.beginPath();
        ctx.arc(105 + k * 74, 252, 22 + (k % 2) * 10, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = PAL.amber;
      ctx.font = `700 20px ${FONT}`;
      ctx.fillText('INSPECT TERMINAL FOR CREW LOG', 34, 342);
    },
  }));

  // 11. KESTREL BAY: Outpost Status & Mood Board
  s.bayStatus = mgr.create({
    width: 512, height: 384, hz: 1, realm: 'surface',
    draw(ctx, w, h, t, st) {
      const mood = (st.stationMood || 'standard').toUpperCase();
      drawFrame(ctx, w, h, 'KESTREL OUTPOST', mood);
      const sunPct = Math.round((st.sun ?? 0.3) * 100);
      const phase = (st.sun ?? 0.3) < 0.16 ? 'VIOLET TWILIGHT' : (st.sun ?? 0.3) > 0.65 ? 'HIGH SERATH DAY' : 'LILAC MORNING';
      const rows = [
        ['WORLD', 'SERATH · 0.72 G', PAL.lilac],
        ['SKY PHASE', `${phase} (${sunPct}%)`, PAL.amber],
        ['SHEARWATER', 'OVERHEAD · 3000m', PAL.cyan],
        ['MINING RIG', st.miningActive ? 'ACTIVE · CAMP 04' : 'STANDBY · CAMP 04', st.miningActive ? PAL.teal : PAL.muted],
        ['CRYSTALS', `${st.crystalsScanned ?? 0} RESONANCE LOGS`, PAL.pink],
      ];
      ctx.textAlign = 'left';
      rows.forEach(([k, v, col], i) => {
        const y = 104 + i * 50;
        ctx.fillStyle = PAL.muted;
        ctx.font = `600 18px ${FONT}`;
        ctx.fillText(k, 32, y);
        ctx.fillStyle = col;
        ctx.font = `700 22px ${FONT}`;
        ctx.fillText(v, 186, y);
      });
    },
  });

  // 12. KESTREL BAY: Live Vehicle Bay (Shuttle & Rover)
  s.bayVehicles = mgr.create({
    width: 512, height: 384, hz: 1.5, realm: 'surface',
    draw(ctx, w, h, t, st) {
      drawFrame(ctx, w, h, 'VEHICLE TELEMETRY', 'APRON');
      const rv = st.rover;
      const sh = st.shuttle;
      const rDist = rv ? Math.round(Math.hypot(rv.x, rv.z)) : 23;
      const rSpd = rv ? Math.abs(rv.speed).toFixed(1) : '0.0';
      const shStatus = !sh ? 'PAD · READY' : sh.docked ? 'DOCKED · KSO-1' : sh.landed ? 'PAD · READY' : `ALT ${Math.round(sh.altitude)}m`;

      // Rover card
      ctx.fillStyle = PAL.bg2;
      ctx.fillRect(28, 82, w - 56, 114);
      ctx.fillStyle = PAL.amber;
      ctx.fillRect(28, 82, 8, 114);
      ctx.textAlign = 'left';
      ctx.fillStyle = PAL.amber;
      ctx.font = `700 24px ${FONT}`;
      ctx.fillText('ROVER · 6X6 SCOUT', 48, 114);
      ctx.fillStyle = PAL.text;
      ctx.font = `600 20px ${FONT}`;
      ctx.fillText(`RANGE: ${rDist} m · SPD: ${rSpd} m/s`, 48, 150);
      ctx.fillStyle = PAL.teal;
      const pad = st.padProfile;
      // On foot in the bay that button boards the shuttle, so say when it works the lights.
      const lightsKey = pad ? ` · ${padPromptKey('L', pad)} WHILE DRIVING` : isTouch ? '' : ' · [L] TOGGLE';
      ctx.fillText(rv?.headlights ? 'LIGHTS: ON · RADAR READY' : `LIGHTS: OFF${lightsKey}`, 48, 178);

      // Shuttle card
      ctx.fillStyle = PAL.bg2;
      ctx.fillRect(28, 214, w - 56, 134);
      ctx.fillStyle = PAL.cyan;
      ctx.fillRect(28, 214, 8, 134);
      ctx.fillStyle = PAL.cyan;
      ctx.font = `700 24px ${FONT}`;
      ctx.fillText(`SHUTTLE · ${shipLabel(st)}`, 48, 246);
      ctx.fillStyle = PAL.text;
      ctx.font = `700 24px ${FONT}`;
      ctx.fillText(shStatus, 48, 286);
      ctx.fillStyle = PAL.pink;
      ctx.font = `600 20px ${FONT}`;
      const pilotKey = pad ? ` · ${padPromptKey('F', pad)} PILOT` : isTouch ? '' : ' · [F] PILOT';
      ctx.fillText(`BELT GATES: ${st.gatesPassed ?? 0}/6${pilotKey}`, 48, 322);
    },
  });

  // 13. KESTREL BAY: Serath Weather & Shearwater Pass
  s.bayWeather = mgr.create({
    width: 512, height: 384, hz: 1, realm: 'surface',
    draw(ctx, w, h, t, st) {
      drawFrame(ctx, w, h, 'SERATH ATMOSPHERE', 'PASS 04');
      // Orbit arc
      ctx.strokeStyle = PAL.lilac;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(w / 2, 232, 136, Math.PI * 1.12, Math.PI * 1.88);
      ctx.stroke();

      const a = Math.PI * (1.15 + ((t * 0.04) % 0.7));
      ctx.fillStyle = PAL.cyan;
      ctx.beginPath();
      ctx.arc(w / 2 + Math.cos(a) * 136, 232 + Math.sin(a) * 136, 9, 0, Math.PI * 2);
      ctx.fill();

      ctx.textAlign = 'center';
      ctx.fillStyle = PAL.cyan;
      ctx.font = `700 20px ${FONT}`;
      ctx.fillText('SHEARWATER OVERHEAD', w / 2, 194);

      const wind = (8.4 + Math.sin(t * 0.4) * 2.1 + (st.weatherIntensity ?? 0) * 18.5).toFixed(1);
      ctx.textAlign = 'left';
      ctx.fillStyle = PAL.text;
      ctx.font = `700 22px ${FONT}`;
      ctx.fillText(`WIND ${wind} m/s · 0.84 ATM`, 36, 280);
      const wLabel = st.weatherState === 'storm'
        ? `STORM · +${st.weatherPeakPct.jetpack}% JET · +${st.weatherPeakPct.mining}% MINE`
        : st.weatherState === 'squall'
          ? 'ION SQUALL · WINDS RISING'
          : 'ION DUST: LOW · VISIBILITY CLEAR';
      ctx.fillStyle = st.weatherState === 'storm' ? PAL.amber : st.weatherState === 'squall' ? PAL.cyan : PAL.pink;
      ctx.fillText(wLabel, 36, 322);
    },
  });

  // 14. IN-STATION ARCADE CABINET: Live Sky Run Attract Screen
  s.arcade = mgr.create({
    width: 512, height: 384, hz: 2, realm: 'both',
    draw(ctx, w, h, t, st) {
      // Sunset-violet canyon sky gradient
      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, '#140e34');
      sky.addColorStop(0.55, '#4b2668');
      sky.addColorStop(1, '#ff7d5c');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);

      // Perspective neon horizon grid
      ctx.strokeStyle = 'rgba(142, 244, 255, 0.28)';
      ctx.lineWidth = 2;
      const hy = 236;
      for (let i = 0; i < 6; i++) {
        const y = hy + Math.pow(i / 5, 1.7) * (h - hy);
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
      }
      for (let i = -5; i <= 5; i++) {
        ctx.beginPath(); ctx.moveTo(w / 2 + i * 24, hy); ctx.lineTo(w / 2 + i * 115, h); ctx.stroke();
      }

      // Approaching glowing flight rings
      for (let i = 0; i < 3; i++) {
        const phase = (t * 0.42 + i / 3) % 1;
        const rx = w / 2 + Math.sin(phase * 4 + i * 2) * 58 * phase;
        const ry = 165 + (1 - phase) * 52;
        const rad = 16 + phase * 64;
        ctx.strokeStyle = i === 0 ? '#ffd97a' : '#8ef4ff';
        ctx.lineWidth = 2 + phase * 4;
        ctx.beginPath(); ctx.arc(rx, ry, rad, 0, Math.PI * 2); ctx.stroke();
      }

      // Banking kite silhouette
      const kx = w / 2 + Math.sin(t * 1.4) * 44;
      const ky = 258 + Math.cos(t * 1.9) * 14;
      ctx.save();
      ctx.translate(kx, ky);
      ctx.rotate(Math.sin(t * 1.4) * 0.28);
      ctx.fillStyle = '#fff5e4';
      ctx.beginPath();
      ctx.moveTo(0, -24); ctx.lineTo(36, 14); ctx.lineTo(0, 5); ctx.lineTo(-36, 14);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#ff7952';
      ctx.fillRect(-5, 4, 10, 12);
      ctx.restore();

      // Header marquee + live medals + attract banner
      ctx.fillStyle = 'rgba(14, 11, 32, 0.82)';
      ctx.fillRect(14, 14, w - 28, 74);
      ctx.strokeStyle = '#ff8b66';
      ctx.lineWidth = 3;
      ctx.strokeRect(14, 14, w - 28, 74);

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fff4e6';
      ctx.font = `900 34px ${FONT}`;
      ctx.fillText('SKY RUN', w / 2, 42);
      ctx.fillStyle = PAL.cyan;
      ctx.font = `700 16px ${FONT}`;
      const m = st.arcadeMedals || { gold: 0, medals: 0, total: 65 };
      ctx.fillText(`KITE TIME TRIAL · ${m.gold} GOLD · ${m.medals}/${m.total} MEDALS`, w / 2, 71);

      const blink = Math.floor(t * 2.2) % 2 === 0;
      ctx.fillStyle = 'rgba(14, 11, 32, 0.86)';
      ctx.fillRect(66, h - 54, w - 132, 38);
      ctx.fillStyle = blink ? PAL.amber : PAL.cyan;
      ctx.font = `800 20px ${FONT}`;
      const pad = st.padProfile;
      ctx.fillText(pad ? `PRESS ${padPromptKey('E', pad)} TO PLAY ARCADE` : isTouch ? 'TAP CABINET TO PLAY' : 'PRESS [E] TO PLAY ARCADE', w / 2, h - 35);
    },
  });

  return s;
}
