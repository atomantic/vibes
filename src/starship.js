import * as THREE from 'three';
import { Builder } from './builder.js';
import { wallFrame, decorateWall, plate, vent, conduit, screen, pipeH, pipeV, transitPad } from './greebles.js';
import { chair, bench, table, bunk, locker, console as propConsole, rack, crate, pottedPlant, growRack, crateRack, suitLocker, scrubber, arcadeCabinet } from './props.js';
import { makeNameplateMaterial, makeDeckSignMaterial } from './screens.js';
import { rng, clamp, damp } from './util.js';

export const ORBIT = { x: 0, y: 3000, z: 0 };
export const DECK = { main: 0, lower: -4.5 };

const DOOR_H = 2.6;
const POOL_SIZE = 6;
const POOL_TRANSITION_SEC = 0.4;

// Zone table for the Shearwater (ship-local coordinates relative to ORBIT).
// Walkable regions, doorways, sliding doors, lighting fixtures, zone culling,
// acoustics, and wayfinding all key off this table.
export const ZONES = [
  // ======================== DECK 01 (MAIN DECK) ========================
  {
    id: 'concourse',
    name: 'Concourse',
    deck: 'main',
    bounds: { x0: -7.0, x1: 7.0, z0: -4.0, z1: 4.0 },
    floorY: DECK.main,
    height: 4.6,
    surface: 'deck',
    acoustics: { dims: [14, 4.6, 8], absorption: 0.14 },
    extraVisible: ['engineering', 'medbay', 'wardroom'],
    doors: [
      { to: 'spineAft', x0: 7.0, x1: 7.0, z0: -1.0, z1: 1.0 },
    ],
    fixtures: [
      { x: -3.5, y: 4.15, z: 0, color: 0xfff0dd, power: 18 },
      { x: 3.5, y: 4.15, z: 0, color: 0xfff0dd, power: 18 },
    ],
  },
  {
    id: 'spineAft',
    name: 'Main Spine (Aft)',
    deck: 'main',
    bounds: { x0: 7.0, x1: 13.8, z0: -1.2, z1: 1.2 },
    floorY: DECK.main,
    height: 3.8,
    surface: 'deck',
    acoustics: { dims: [6.8, 3.8, 2.4], absorption: 0.12 },
    doors: [
      { to: 'concourse', x0: 7.0, x1: 7.0, z0: -1.0, z1: 1.0 },
      { to: 'wardroom', x0: 9.4, x1: 11.2, z0: -1.2, z1: -1.2 },
      { to: 'medbay', x0: 7.8, x1: 9.4, z0: 1.2, z1: 1.2 },
      { to: 'stairwell', x0: 10.5, x1: 12.1, z0: 1.2, z1: 1.2 },
      { to: 'spineFore', x0: 13.8, x1: 13.8, z0: -1.0, z1: 1.0 },
    ],
    fixtures: [
      { x: 10.4, y: 3.45, z: 0, color: 0xfff0dd, power: 16 },
    ],
  },
  {
    id: 'spineFore',
    name: 'Main Spine (Forward)',
    deck: 'main',
    bounds: { x0: 13.8, x1: 20.0, z0: -1.2, z1: 1.2 },
    floorY: DECK.main,
    height: 3.8,
    surface: 'deck',
    acoustics: { dims: [6.2, 3.8, 2.4], absorption: 0.12 },
    doors: [
      { to: 'spineAft', x0: 13.8, x1: 13.8, z0: -1.0, z1: 1.0 },
      { to: 'surveyLab', x0: 15.8, x1: 17.6, z0: -1.2, z1: -1.2 },
      { to: 'quarters', x0: 14.2, x1: 15.8, z0: 1.2, z1: 1.2 },
      { to: 'bridge', x0: 20.0, x1: 20.0, z0: -1.0, z1: 1.0 },
    ],
    fixtures: [
      { x: 16.9, y: 3.45, z: 0, color: 0xfff0dd, power: 16 },
    ],
  },
  {
    id: 'wardroom',
    name: 'Wardroom & Galley',
    deck: 'main',
    bounds: { x0: 7.0, x1: 13.8, z0: -5.2, z1: -1.2 },
    floorY: DECK.main,
    height: 3.8,
    surface: 'deck',
    acoustics: { dims: [6.8, 3.8, 4.0], absorption: 0.22 },
    doors: [
      { to: 'spineAft', x0: 9.4, x1: 11.2, z0: -1.2, z1: -1.2 },
    ],
    fixtures: [
      { x: 9.0, y: 3.45, z: -3.2, color: 0xffebd2, power: 18 },
      { x: 12.0, y: 3.45, z: -3.2, color: 0xffebd2, power: 18 },
    ],
  },
  {
    id: 'surveyLab',
    name: 'Survey Lab',
    deck: 'main',
    bounds: { x0: 13.8, x1: 20.0, z0: -5.2, z1: -1.2 },
    floorY: DECK.main,
    height: 3.8,
    surface: 'deck',
    acoustics: { dims: [6.2, 3.8, 4.0], absorption: 0.16 },
    doors: [
      { to: 'spineFore', x0: 15.8, x1: 17.6, z0: -1.2, z1: -1.2 },
    ],
    fixtures: [
      { x: 15.6, y: 3.45, z: -3.2, color: 0xe6f6ff, power: 18 },
      { x: 18.4, y: 3.45, z: -3.2, color: 0xe6f6ff, power: 16 },
    ],
  },
  {
    id: 'medbay',
    name: 'Medbay',
    deck: 'main',
    bounds: { x0: 7.0, x1: 10.2, z0: 1.2, z1: 5.2 },
    floorY: DECK.main,
    height: 3.8,
    surface: 'deck',
    acoustics: { dims: [3.2, 3.8, 4.0], absorption: 0.18 },
    doors: [
      { to: 'spineAft', x0: 7.8, x1: 9.4, z0: 1.2, z1: 1.2 },
    ],
    fixtures: [
      { x: 8.6, y: 3.45, z: 3.2, color: 0xecfaff, power: 20 },
    ],
  },
  {
    id: 'stairwell',
    name: 'Stairwell',
    deck: 'main',
    bounds: { x0: 10.2, x1: 12.4, z0: 1.2, z1: 5.2 },
    floorY: DECK.main,
    height: 3.8,
    surface: 'grate',
    customFloor: true,
    extraVisible: ['stairLower', 'lowerSpine'],
    acoustics: { dims: [2.2, 8.0, 4.0], absorption: 0.11 },
    doors: [
      { to: 'spineAft', x0: 10.5, x1: 12.1, z0: 1.2, z1: 1.2 },
    ],
    fixtures: [
      { x: 11.3, y: 3.45, z: 2.8, color: 0xfff0dd, power: 16 },
      { x: 11.4, y: -0.2, z: 4.5, color: 0xdff6ff, power: 14 },
    ],
  },
  {
    id: 'quarters',
    name: 'Crew Quarters',
    deck: 'main',
    bounds: { x0: 12.4, x1: 20.0, z0: 1.2, z1: 2.6 },
    floorY: DECK.main,
    height: 3.6,
    surface: 'deck',
    acoustics: { dims: [7.6, 3.6, 1.4], absorption: 0.2 },
    doors: [
      { to: 'spineFore', x0: 14.2, x1: 15.8, z0: 1.2, z1: 1.2 },
      { to: 'cabin1', x0: 13.25, x1: 14.1, z0: 2.6, z1: 2.6 },
      { to: 'cabin2', x0: 15.15, x1: 16.0, z0: 2.6, z1: 2.6 },
      { to: 'cabin3', x0: 17.05, x1: 17.9, z0: 2.6, z1: 2.6 },
      { to: 'cabin4', x0: 18.95, x1: 19.8, z0: 2.6, z1: 2.6 },
    ],
    fixtures: [
      { x: 14.4, y: 3.28, z: 1.9, color: 0xffebd4, power: 13 },
      { x: 18.2, y: 3.28, z: 1.9, color: 0xffebd4, power: 13 },
    ],
  },
  {
    id: 'cabin1',
    name: 'Cabin 1',
    deck: 'main',
    bounds: { x0: 12.4, x1: 14.3, z0: 2.6, z1: 5.2 },
    floorY: DECK.main,
    height: 3.4,
    surface: 'deck',
    acoustics: { dims: [1.9, 3.4, 2.6], absorption: 0.3 },
    doors: [{ to: 'quarters', x0: 13.25, x1: 14.1, z0: 2.6, z1: 2.6 }],
    fixtures: [{ x: 13.35, y: 3.12, z: 3.9, color: 0xffe8cc, power: 13 }],
  },
  {
    id: 'cabin2',
    name: 'Cabin 2',
    deck: 'main',
    bounds: { x0: 14.3, x1: 16.2, z0: 2.6, z1: 5.2 },
    floorY: DECK.main,
    height: 3.4,
    surface: 'deck',
    acoustics: { dims: [1.9, 3.4, 2.6], absorption: 0.3 },
    doors: [{ to: 'quarters', x0: 15.15, x1: 16.0, z0: 2.6, z1: 2.6 }],
    fixtures: [{ x: 15.25, y: 3.12, z: 3.9, color: 0xffe8cc, power: 13 }],
  },
  {
    id: 'cabin3',
    name: 'Cabin 3',
    deck: 'main',
    bounds: { x0: 16.2, x1: 18.1, z0: 2.6, z1: 5.2 },
    floorY: DECK.main,
    height: 3.4,
    surface: 'deck',
    acoustics: { dims: [1.9, 3.4, 2.6], absorption: 0.3 },
    doors: [{ to: 'quarters', x0: 17.05, x1: 17.9, z0: 2.6, z1: 2.6 }],
    fixtures: [{ x: 17.15, y: 3.12, z: 3.9, color: 0xffe8cc, power: 13 }],
  },
  {
    id: 'cabin4',
    name: 'Cabin 4',
    deck: 'main',
    bounds: { x0: 18.1, x1: 20.0, z0: 2.6, z1: 5.2 },
    floorY: DECK.main,
    height: 3.4,
    surface: 'deck',
    acoustics: { dims: [1.9, 3.4, 2.6], absorption: 0.3 },
    doors: [{ to: 'quarters', x0: 18.95, x1: 19.8, z0: 2.6, z1: 2.6 }],
    fixtures: [{ x: 19.05, y: 3.12, z: 3.9, color: 0xffe8cc, power: 13 }],
  },
  {
    id: 'bridge',
    name: 'Bridge',
    deck: 'main',
    bounds: { x0: 20.0, x1: 26.0, z0: -3.8, z1: 3.8 },
    floorY: DECK.main,
    height: 4.0,
    surface: 'deck',
    acoustics: { dims: [6.0, 4.0, 7.6], absorption: 0.16 },
    doors: [{ to: 'spineFore', x0: 20.0, x1: 20.0, z0: -1.0, z1: 1.0 }],
    fixtures: [
      { x: 22.0, y: 3.65, z: -1.8, color: 0xe6f4ff, power: 18 },
      { x: 22.0, y: 3.65, z: 1.8, color: 0xe6f4ff, power: 18 },
      { x: 24.4, y: 3.65, z: 0, color: 0xfff0dd, power: 16 },
    ],
  },

  // ======================== DECK 02 (LOWER DECK) ========================
  {
    id: 'stairLower',
    name: 'Stairwell Landing',
    deck: 'lower',
    bounds: { x0: 14.4, x1: 16.6, z0: 1.2, z1: 5.0 },
    floorY: DECK.lower,
    height: 3.8,
    surface: 'grate',
    extraVisible: ['stairwell', 'lowerSpine'],
    acoustics: { dims: [2.2, 3.8, 3.8], absorption: 0.12 },
    doors: [
      { to: 'lowerSpine', x0: 14.8, x1: 16.2, z0: 1.2, z1: 1.2 },
    ],
    fixtures: [
      { x: 15.5, y: DECK.lower + 3.4, z: 3.1, color: 0xdff6ff, power: 16 },
    ],
  },
  {
    id: 'lowerSpine',
    name: 'Lower Spine',
    deck: 'lower',
    bounds: { x0: 7.0, x1: 19.6, z0: -1.2, z1: 1.2 },
    floorY: DECK.lower,
    height: 3.8,
    surface: 'grate',
    extraVisible: ['stairwell'],
    acoustics: { dims: [12.6, 3.8, 2.4], absorption: 0.11 },
    doors: [
      { to: 'hangar', x0: 7.0, x1: 7.0, z0: -1.0, z1: 1.0 },
      { to: 'cargoHold', x0: 8.8, x1: 10.6, z0: -1.2, z1: -1.2 },
      { to: 'hydroponics', x0: 15.0, x1: 16.8, z0: -1.2, z1: -1.2 },
      { to: 'evaBay', x0: 7.8, x1: 9.4, z0: 1.2, z1: 1.2 },
      { to: 'stairLower', x0: 14.8, x1: 16.2, z0: 1.2, z1: 1.2 },
    ],
    fixtures: [
      { x: 10.0, y: DECK.lower + 3.4, z: 0, color: 0xffe8cc, power: 16 },
      { x: 16.0, y: DECK.lower + 3.4, z: 0, color: 0xdff4ff, power: 16 },
    ],
  },
  {
    id: 'cargoHold',
    name: 'Cargo Hold',
    deck: 'lower',
    bounds: { x0: 7.0, x1: 13.2, z0: -4.0, z1: -1.2 },
    floorY: DECK.lower,
    height: 3.8,
    surface: 'grate',
    acoustics: { dims: [6.2, 3.8, 2.8], absorption: 0.14 },
    doors: [
      { to: 'lowerSpine', x0: 8.8, x1: 10.6, z0: -1.2, z1: -1.2 },
    ],
    fixtures: [
      { x: 10.1, y: DECK.lower + 3.4, z: -2.6, color: 0xffebd2, power: 18 },
    ],
  },
  {
    id: 'hydroponics',
    name: 'Hydroponics',
    deck: 'lower',
    bounds: { x0: 13.2, x1: 19.6, z0: -4.0, z1: -1.2 },
    floorY: DECK.lower,
    height: 3.8,
    surface: 'deck',
    acoustics: { dims: [6.4, 3.8, 2.8], absorption: 0.34 },
    doors: [
      { to: 'lowerSpine', x0: 15.0, x1: 16.8, z0: -1.2, z1: -1.2 },
    ],
    fixtures: [
      { x: 15.2, y: DECK.lower + 3.4, z: -2.6, color: 0xf4dcff, power: 18 },
      { x: 18.0, y: DECK.lower + 3.4, z: -2.6, color: 0xd8ffeb, power: 18 },
    ],
  },
  {
    id: 'evaBay',
    name: 'Life Support & EVA',
    deck: 'lower',
    bounds: { x0: 7.0, x1: 10.2, z0: 1.2, z1: 4.0 },
    floorY: DECK.lower,
    height: 3.8,
    surface: 'grate',
    acoustics: { dims: [3.2, 3.8, 2.8], absorption: 0.16 },
    doors: [
      { to: 'lowerSpine', x0: 7.8, x1: 9.4, z0: 1.2, z1: 1.2 },
    ],
    fixtures: [
      { x: 8.6, y: DECK.lower + 3.4, z: 2.6, color: 0xe6f8ff, power: 18 },
    ],
  },
  {
    id: 'hangar',
    name: 'Hangar Bay',
    deck: 'lower',
    bounds: { x0: -7.0, x1: 7.0, z0: -3.8, z1: 3.8 },
    floorY: DECK.lower,
    height: 3.9,
    surface: 'grate',
    acoustics: { dims: [14.0, 3.9, 7.6], absorption: 0.1 },
    doors: [
      { to: 'lowerSpine', x0: 7.0, x1: 7.0, z0: -1.0, z1: 1.0 },
      { to: 'engineering', x0: -7.0, x1: -7.0, z0: -1.1, z1: 1.1 },
      { to: 'flightDeck', x0: -2.2, x1: 0.2, z0: 3.8, z1: 3.8 },
    ],
    fixtures: [
      { x: -3.0, y: DECK.lower + 3.5, z: 0, color: 0xfff0dd, power: 22 },
      { x: 3.2, y: DECK.lower + 3.5, z: 0, color: 0xdff6ff, power: 22 },
    ],
  },
  {
    id: 'engineering',
    name: 'Engineering',
    deck: 'lower',
    bounds: { x0: -20.5, x1: -7.0, z0: -4.0, z1: 4.0 },
    floorY: DECK.lower,
    height: 8.6,
    surface: 'grate',
    extraVisible: ['concourse'],
    acoustics: { dims: [13.5, 8.6, 8.0], absorption: 0.09 },
    doors: [
      { to: 'hangar', x0: -7.0, x1: -7.0, z0: -1.1, z1: 1.1 },
    ],
    fixtures: [
      { x: -13.0, y: DECK.lower + 4.4, z: 0, color: 0x7ef6ff, power: 26 },
      { x: -10.0, y: DECK.lower + 3.4, z: 0, color: 0xffe4be, power: 18 },
      { x: -16.8, y: DECK.lower + 3.4, z: 0, color: 0x8ef4ff, power: 16 },
    ],
  },
  {
    id: 'flightDeck',
    name: 'Orbital Flight Deck',
    deck: 'lower',
    bounds: { x0: -14.5, x1: 10.5, z0: 3.8, z1: 21.0 },
    floorY: DECK.lower,
    height: 7.0,
    surface: 'pad',
    alwaysVisible: true,
    customFloor: true,
    acoustics: { dims: [25.0, 7.0, 17.2], absorption: 0.85 },
    doors: [
      { to: 'hangar', x0: -2.2, x1: 0.2, z0: 3.8, z1: 3.8 },
    ],
    fixtures: [
      { x: -1.0, y: DECK.lower + 4.8, z: 12.0, color: 0x8ef4ff, power: 24 },
    ],
  },
];

// Helper: add an RCS quad thruster block at (x, y, z).
function addRcsQuad(b, mats, x, y, z, sx, sy, sz) {
  b.box(0.85, 0.7, 0.85, mats.shipHullDark, x, y, z);
  b.cyl(0.08, 0.16, 0.34, 8, mats.frame, x + sx * 0.56, y, z, { rotZ: -sx * Math.PI / 2, ink: false });
  b.cyl(0.08, 0.16, 0.34, 8, mats.frame, x, y + sy * 0.48, z, { rotX: sy > 0 ? 0 : Math.PI, ink: false });
  b.cyl(0.08, 0.16, 0.34, 8, mats.frame, x, y, z + sz * 0.56, { rotX: sz * Math.PI / 2, ink: false });
  b.cyl(0.08, 0.16, 0.34, 8, mats.frame, x - sx * 0.56, y, z, { rotZ: sx * Math.PI / 2, ink: false });
}

// Helper: recessed solid viewport strip along exterior hull flanks.
function addViewportStrip(b, mats, x0, x1, y0, y1, zFace, zSide, panes = 4) {
  const len = x1 - x0;
  const h = y1 - y0;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const rotY = zSide > 0 ? 0 : Math.PI;
  b.box(len + 0.24, h + 0.24, 0.12, mats.frame, cx, cy, zFace + zSide * 0.04);
  b.box(len, h, 0.08, mats.screenBody, cx, cy, zFace + zSide * 0.09, { ink: false });
  b.plane(len - 0.08, h - 0.08, mats.canopy, cx, cy, zFace + zSide * 0.145, { rotY });
  for (let i = 1; i < panes; i++) {
    const mx = x0 + (len * i) / panes;
    b.box(0.14, h + 0.06, 0.14, mats.frame, mx, cy, zFace + zSide * 0.09, { ink: false });
  }
}

// Helper: wall slab with rectangular openings (doors or windows).
function addWallWithOpenings(b, mats, matrix, len, h, thick, openings, wallMat = mats.wall, { trim = true } = {}) {
  const uMin = -len / 2;
  const uMax = len / 2;
  const sorted = [...openings].sort((a, c) => a.u0 - c.u0);
  const zMid = -thick / 2;
  let cursor = uMin;

  for (const op of sorted) {
    const a = Math.max(uMin, op.u0);
    const c = Math.min(uMax, op.u1);
    if (a > cursor + 0.01) {
      const segW = a - cursor;
      const segU = (cursor + a) / 2;
      b.box(segW, h, thick, wallMat, segU, h / 2, zMid, { matrix });
      if (trim) {
        b.box(segW, 0.28, 0.06, mats.dark, segU, 0.14, 0.03, { matrix });
        b.box(segW, 0.2, 0.08, mats.shipHullDark, segU, h - 0.1, 0.04, { matrix });
      }
    }
    const ow = c - a;
    const ou = (a + c) / 2;
    if (ow > 0.01) {
      if (op.v0 > 0.01) {
        b.box(ow, op.v0, thick, wallMat, ou, op.v0 / 2, zMid, { matrix });
        if (trim) b.box(ow, 0.28, 0.06, mats.dark, ou, 0.14, 0.03, { matrix });
      }
      if (op.v1 < h - 0.01) {
        const hh = h - op.v1;
        b.box(ow, hh, thick, wallMat, ou, op.v1 + hh / 2, zMid, { matrix });
        if (trim) b.box(ow, 0.2, 0.08, mats.shipHullDark, ou, h - 0.1, 0.04, { matrix });
      }
      if (op.kind === 'door') {
        b.box(ow + 0.26, 0.2, 0.16, mats.frame, ou, op.v1 + 0.1, 0.04, { matrix });
        b.box(0.14, op.v1, 0.16, mats.frame, a - 0.06, op.v1 / 2, 0.04, { matrix });
        b.box(0.14, op.v1, 0.16, mats.frame, c + 0.06, op.v1 / 2, 0.04, { matrix });
        b.box(0.42, 0.06, 0.04, mats.shipTeal, ou, op.v1 + 0.24, 0.08, { matrix, ink: false });
      } else if (op.kind === 'window') {
        const oh = op.v1 - op.v0;
        const ov = (op.v0 + op.v1) / 2;
        b.box(ow + 0.16, 0.12, thick + 0.1, mats.frame, ou, op.v0 - 0.04, zMid, { matrix });
        b.box(ow + 0.16, 0.12, thick + 0.1, mats.frame, ou, op.v1 + 0.04, zMid, { matrix });
        b.box(0.12, oh + 0.16, thick + 0.1, mats.frame, a - 0.04, ov, zMid, { matrix });
        b.box(0.12, oh + 0.16, thick + 0.1, mats.frame, c + 0.04, ov, zMid, { matrix });
        const panes = op.panes || Math.max(1, Math.round(ow / 1.4));
        for (let i = 1; i < panes; i++) {
          const mu = a + (ow * i) / panes;
          b.box(0.09, oh, thick + 0.06, mats.frame, mu, ov, zMid, { matrix, ink: false });
        }
        b.plane(ow - 0.04, oh - 0.04, mats.glass, ou, ov, 0.01, { matrix });
      }
    }
    cursor = Math.max(cursor, c);
  }

  if (uMax > cursor + 0.01) {
    const segW = uMax - cursor;
    const segU = (cursor + uMax) / 2;
    b.box(segW, h, thick, wallMat, segU, h / 2, zMid, { matrix });
    if (trim) {
      b.box(segW, 0.28, 0.06, mats.dark, segU, 0.14, 0.03, { matrix });
      b.box(segW, 0.2, 0.08, mats.shipHullDark, segU, h - 0.1, 0.04, { matrix });
    }
  }
}

function addExteriorFlank(b, mats, x0, x1, y0, y1, zFace, zSide, cutouts, mat = mats.shipHull) {
  const len = x1 - x0;
  const h = y1 - y0;
  const cx = (x0 + x1) / 2;
  const rotY = zSide > 0 ? 0 : Math.PI;
  const m = wallFrame(new THREE.Vector3(cx, y0, zFace), rotY);
  const openings = cutouts.map((c) => {
    const uA = zSide > 0 ? c.x0 - cx : cx - c.x1;
    const uB = zSide > 0 ? c.x1 - cx : cx - c.x0;
    return { u0: uA, u1: uB, v0: c.y0 - y0, v1: c.y1 - y0, kind: c.kind || 'window', panes: c.panes };
  });
  addWallWithOpenings(b, mats, m, len, h, 0.18, openings, mat, { trim: false });
}

function wallDoorOpenings(zone, side) {
  const { x0, x1, z0, z1 } = zone.bounds;
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  const eps = 0.05;
  const out = [];
  for (const d of zone.doors) {
    if (side === 'north' && Math.abs(d.z0 - z0) < eps && Math.abs(d.z1 - z0) < eps) {
      out.push({ u0: d.x0 - cx, u1: d.x1 - cx, v0: 0, v1: DOOR_H, kind: 'door', to: d.to });
    } else if (side === 'south' && Math.abs(d.z0 - z1) < eps && Math.abs(d.z1 - z1) < eps) {
      out.push({ u0: cx - d.x1, u1: cx - d.x0, v0: 0, v1: DOOR_H, kind: 'door', to: d.to });
    } else if (side === 'west' && Math.abs(d.x0 - x0) < eps && Math.abs(d.x1 - x0) < eps) {
      out.push({ u0: cz - d.z1, u1: cz - d.z0, v0: 0, v1: DOOR_H, kind: 'door', to: d.to });
    } else if (side === 'east' && Math.abs(d.x0 - x1) < eps && Math.abs(d.x1 - x1) < eps) {
      out.push({ u0: d.z0 - cz, u1: d.z1 - cz, v0: 0, v1: DOOR_H, kind: 'door', to: d.to });
    }
  }
  return out;
}

function buildCompartmentShell(b, mats, zone, { windows = {}, wallMat = mats.wall, floorMat = mats.floor, skipFloor = false, extraOpenings = {}, decalBuilder = null, zoneById = null } = {}) {
  const { x0, x1, z0, z1 } = zone.bounds;
  const W = x1 - x0;
  const D = z1 - z0;
  const H = zone.height;
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  const y0 = zone.floorY;

  if (!skipFloor) {
    const nx = Math.max(1, Math.round(W / 1.9));
    const nz = Math.max(1, Math.round(D / 1.9));
    const tw = W / nx;
    const td = D / nz;
    for (let ix = 0; ix < nx; ix++) {
      for (let iz = 0; iz < nz; iz++) {
        b.box(tw - 0.04, 0.06, td - 0.04, floorMat, x0 + (ix + 0.5) * tw, y0 - 0.03, z0 + (iz + 0.5) * td);
      }
    }
  }

  b.box(W - 0.04, 0.08, D - 0.04, mats.ceiling, cx, y0 + H + 0.04, cz);
  const ribs = Math.max(1, Math.floor(W / 2.6));
  for (let i = 1; i <= ribs; i++) {
    const rx = x0 + (W * i) / (ribs + 1);
    b.box(0.16, 0.14, D - 0.18, mats.frame, rx, y0 + H - 0.07, cz);
  }

  for (const fx of zone.fixtures) {
    const fw = Math.min(1.8, W * 0.55);
    const fd = Math.min(0.42, D * 0.3);
    b.box(fw + 0.18, 0.08, fd + 0.14, mats.panelDark, fx.x, y0 + H - 0.04, fx.z);
    b.box(fw, 0.04, fd, mats.fixtureGlow, fx.x, y0 + H - 0.09, fx.z, { ink: false });
  }

  if (!skipFloor) {
    b.box(W - 0.36, 0.015, 0.05, mats.shipTeal, cx, y0 + 0.008, z0 + 0.16, { ink: false });
    b.box(W - 0.36, 0.015, 0.05, mats.shipTeal, cx, y0 + 0.008, z1 - 0.16, { ink: false });
  }

  const wallSpecs = [
    { side: 'north', pos: new THREE.Vector3(cx, y0, z0 + 0.08), rotY: 0, len: W - 0.04 },
    { side: 'south', pos: new THREE.Vector3(cx, y0, z1 - 0.08), rotY: Math.PI, len: W - 0.04 },
    { side: 'west', pos: new THREE.Vector3(x0 + 0.08, y0, cz), rotY: Math.PI / 2, len: D - 0.04 },
    { side: 'east', pos: new THREE.Vector3(x1 - 0.08, y0, cz), rotY: -Math.PI / 2, len: D - 0.04 },
  ];

  const walls = {};
  for (const ws of wallSpecs) {
    const m = wallFrame(ws.pos, ws.rotY);
    const doorOps = wallDoorOpenings(zone, ws.side);
    const openings = [
      ...doorOps,
      ...(windows[ws.side] || []),
      ...(extraOpenings[ws.side] || []),
    ];
    addWallWithOpenings(b, mats, m, ws.len, H, 0.08, openings, wallMat);

    // Doorway wayfinding nameplates above doors (in spine / concourse / hangar / lowerSpine)
    if (decalBuilder && zoneById && (zone.id === 'spineAft' || zone.id === 'spineFore' || zone.id === 'lowerSpine' || zone.id === 'hangar' || zone.id === 'concourse' || zone.id === 'quarters')) {
      for (const op of doorOps) {
        const dest = zoneById.get(op.to);
        if (!dest) continue;
        const ou = (op.u0 + op.u1) / 2;
        const pw = Math.min(1.25, Math.max(0.72, (op.u1 - op.u0) * 0.8));
        const mat = makeNameplateMaterial(dest.name, dest.deck === 'lower' ? 'DECK 02' : 'DECK 01');
        decalBuilder.plane(pw, 0.28, mat, ou, op.v1 + 0.42, 0.06, { matrix: m });
      }
    }

    const exclude = openings.map((op) => [op.u0 - 0.25, op.u1 + 0.25, Math.max(0, op.v0 - 0.2), op.v1 + 0.62]);
    walls[ws.side] = {
      matrix: m,
      uMin: -ws.len / 2 + 0.25,
      uMax: ws.len / 2 - 0.25,
      vMin: 0.42,
      vMax: H - 0.36,
      exclude,
    };
  }
  return walls;
}

function makeShipDoor(mats, doorParent, ax, ay, az, d, floorY, zones) {
  const alongZ = Math.abs(d.x1 - d.x0) < 0.05;
  const span = alongZ ? Math.abs(d.z1 - d.z0) : Math.abs(d.x1 - d.x0);
  const cx = (d.x0 + d.x1) / 2;
  const cz = (d.z0 + d.z1) / 2;
  const w = Math.max(0.6, span - 0.04);
  const h = DOOR_H;
  const geo = alongZ ? new THREE.BoxGeometry(0.1, h, w) : new THREE.BoxGeometry(w, h, 0.1);
  const mesh = new THREE.Mesh(geo, mats.door);
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0x241c2e }));
  edges.layers.set(1);
  mesh.add(edges);

  const baseY = floorY + h / 2;
  mesh.position.set(cx, baseY, cz);
  doorParent.add(mesh);

  return {
    mesh,
    baseY,
    center: new THREE.Vector3(ax + cx, ay + floorY, az + cz),
    worldPos: new THREE.Vector3(ax + cx, ay + baseY, az + cz),
    slide: h - 0.14,
    zones,
  };
}

// The Shearwater (KSO-1): 65 m orbital survey tender with full Deck 01 + Deck 02,
// walkable L-shaped stairwell, two-storey animated Harmonic Drive Core, live screens,
// wayfinding plaques, Starboard Orbital Flight Deck, docking autopilot & hull bumpers.
export function buildStarship(scene, { mats, rng: r, screens = null }, at = ORBIT) {
  const ax = at.x ?? ORBIT.x;
  const ay = at.y ?? ORBIT.y;
  const az = at.z ?? ORBIT.z;
  const origin = { x: ax, y: ay, z: az };
  const sMat = (key, fallback) => (screens?.[key]?.material) || fallback;

  const W = 14, D = 8, H = 4.6;
  const hw = W / 2, hd = D / 2;
  const vpDz = 1.4;
  const tilt = Math.atan2(vpDz, H);
  const slant = Math.hypot(vpDz, H);
  const vpZ = -hd - vpDz / 2;
  const vpY = H / 2;

  // =========================================================================
  // 1. EXTERIOR HULL SHELL (alwaysVisible when starship is visible)
  // =========================================================================
  const b = new Builder();

  // Aft habitat hollow shell (x = -16..-7, z = -5.4..+5.4) so Engineering's
  // upper Drive Core gallery is visible through Concourse's West window!
  b.box(9.0, H + 0.16, 1.2, mats.shipHull, -11.5, H / 2, -4.8);
  b.box(9.0, H + 0.16, 1.2, mats.shipHull, -11.5, H / 2, 4.8);
  b.box(0.5, H + 0.16, 10.8, mats.shipHull, -16.0, H / 2, 0);

  // Starboard hull backing behind concourse back wall (x = -7..+7, z = +4..+5.4)
  b.box(W, H + 0.16, 1.4, mats.shipHull, 0, H / 2, hd + 0.7);
  // Port & starboard chine fairings framing concourse viewport
  b.box(0.6, H + 0.2, 1.6, mats.shipHullDark, -hw - 0.1, H / 2, -hd - 0.7);
  b.box(0.6, H + 0.2, 1.6, mats.shipHullDark, hw + 0.1, H / 2, -hd - 0.7);

  // Forward habitat hollow shell (x = +7..+20, z = -5.4..+5.4, y = 0..4.6)
  addExteriorFlank(b, mats, 7.0, 20.0, 0, H, -5.4, -1, [
    { x0: 7.8, x1: 13.0, y0: 0.85, y1: 2.95, panes: 4 },
    { x0: 14.6, x1: 19.2, y0: 1.0, y1: 2.8, panes: 3 },
  ]);
  addExteriorFlank(b, mats, 7.0, 20.0, 0, H, 5.4, 1, [
    { x0: 7.7, x1: 9.5, y0: 1.25, y1: 2.55, panes: 2 },
    { x0: 12.9, x1: 13.8, y0: 1.35, y1: 2.25, panes: 1 },
    { x0: 14.8, x1: 15.7, y0: 1.35, y1: 2.25, panes: 1 },
    { x0: 16.7, x1: 17.6, y0: 1.35, y1: 2.25, panes: 1 },
    { x0: 18.6, x1: 19.5, y0: 1.35, y1: 2.25, panes: 1 },
  ]);
  // Forward habitat belly slab between Deck 1 and Deck 2 (excluding stairwell opening x=10.2..12.4, z=2.0..5.2)
  b.box(13.0, 0.2, 6.6, mats.shipHullDark, 13.5, -0.22, -2.1, { ink: false });
  b.box(3.2, 0.2, 4.2, mats.shipHullDark, 8.6, -0.22, 3.3, { ink: false });
  b.box(7.6, 0.2, 4.2, mats.shipHullDark, 16.2, -0.22, 3.3, { ink: false });
  for (const sz of [-1, 1]) {
    b.box(0.3, H + 0.16, 1.5, mats.shipHull, 20.0, H / 2, sz * 4.75);
  }

  // Lower deck exterior shell (hollow, offset to z = +-4.38 so zero z-fighting with Deck 02 walls at +-4.0!)
  // Port flank (-Z = -4.38) with real window cutout for Hydroponics overlooking Serath!
  addExteriorFlank(b, mats, -16.0, 20.0, DECK.lower - 0.2, -0.1, -4.38, -1, [
    { x0: 14.2, x1: 18.8, y0: DECK.lower + 1.1, y1: DECK.lower + 2.75, panes: 3 }, // Hydroponics viewport
  ], mats.shipHullDark);
  // Starboard lower flank (+Z = +4.38) with Hangar airlock opening to Flight Deck & stairwell sponson
  addExteriorFlank(b, mats, -16.0, 10.2, DECK.lower - 0.2, -0.1, 4.38, 1, [
    { x0: -2.2, x1: 0.2, y0: DECK.lower, y1: DECK.lower + DOOR_H, kind: 'door' }, // Hangar -> Flight Deck
  ], mats.shipHullDark);
  // Stairwell exterior sponson (x = 10.2..17.0, z = +4.38..+5.42, y = -4.7..-0.1)
  b.box(6.8, 4.6, 0.22, mats.shipHullDark, 13.6, -2.4, 5.42);
  b.box(0.22, 4.6, 1.1, mats.shipHullDark, 10.2, -2.4, 4.9);
  b.box(0.22, 4.6, 1.1, mats.shipHullDark, 17.0, -2.4, 4.9);
  b.box(3.0, 4.6, 0.22, mats.shipHullDark, 18.5, -2.4, 4.38);
  // Lower deck belly bottom slab
  b.box(36.0, 0.32, 9.0, mats.shipHullDark, 2.0, DECK.lower - 0.28, 0);
  b.box(6.8, 0.32, 1.4, mats.shipHullDark, 13.6, DECK.lower - 0.28, 4.8);

  for (const sz of [-1, 1]) {
    b.box(34.0, 0.34, 0.22, mats.shipHull, 2.0, -0.35, sz * 4.46);
    b.box(32.0, 0.3, 0.2, mats.shipHull, 2.0, -4.35, sz * 4.44);
    b.box(34.0, 0.18, 0.08, mats.shipTeal, 2.0, -0.1, sz * 4.56, { ink: false });
  }

  // Aft & lower exterior viewport strips (decorative where solid walls sit behind)
  for (const sz of [-1, 1]) {
    addViewportStrip(b, mats, -15.0, -8.2, 0.9, 2.7, sz * 5.4, sz, 3);
    addViewportStrip(b, mats, -14.8, -8.0, -3.1, -1.5, sz * 4.42, sz, 3);
  }
  addViewportStrip(b, mats, 7.6, 12.6, -3.1, -1.5, -4.42, -1, 3);
  addViewportStrip(b, mats, -6.2, 6.2, 0.9, 3.6, 5.4, 1, 5);

  // Roof deck slab & raised dorsal spine
  b.box(36.0, 0.65, 10.8, mats.shipHull, 2.0, H + 0.35, 0);
  b.box(34.0, 1.0, 6.4, mats.shipHull, 1.5, H + 1.18, 0);
  b.box(32.0, 0.16, 0.55, mats.shipTeal, 1.5, H + 1.72, 0, { ink: false });
  for (const sz of [-1, 1]) {
    b.box(33.0, 0.22, 0.12, mats.shipHullDark, 1.5, H + 1.15, sz * 3.24, { ink: false });
    b.box(35.4, 0.22, 0.1, mats.shipTeal, 2.0, H + 0.38, sz * 5.44, { ink: false });
  }

  // =========================================================================
  // 2. TAPERED FORWARD BRIDGE & BOW SECTION (x = +20..+32.8)
  // =========================================================================
  b.box(6.2, 3.68, 8.4, mats.shipHull, 23.0, -1.96, 0);
  b.box(6.2, 0.7, 8.2, mats.shipHull, 23.0, 4.4, 0);
  for (const sz of [-1, 1]) {
    b.box(6.2, 1.05, 0.22, mats.shipHull, 23.0, 0.525, sz * 4.0);
    b.box(6.2, 0.7, 0.22, mats.shipHull, 23.0, 3.7, sz * 4.0);
    b.box(5.8, 0.2, 0.08, mats.shipTeal, 23.0, 0.85, sz * 4.14, { ink: false });
  }
  b.box(4.4, 3.75, 6.4, mats.shipHull, 28.2, -0.92, 0);
  b.box(2.8, 2.6, 4.0, mats.shipHullDark, 30.8, -0.45, 0);
  b.box(4.8, 1.1, 5.4, mats.shipHullDark, 26.8, -3.2, 0);
  b.box(1.4, 1.8, 2.4, mats.shipHull, 32.1, -0.2, 0);
  b.box(0.24, 1.4, 2.5, mats.shipTeal, 32.85, -0.2, 0, { ink: false });
  for (const sz of [-1, 1]) {
    b.cyl(0.09, 0.16, 2.6, 8, mats.frame, 33.4, -0.35, sz * 1.1, { rotZ: Math.PI / 2 });
    b.box(4.2, 0.22, 0.08, mats.shipTeal, 28.2, 0.5, sz * 3.24, { ink: false });
  }

  // Elevated dorsal bridge superstructure
  b.box(6.0, 1.65, 5.8, mats.shipHull, 22.8, 5.55, 0);
  b.box(6.4, 0.3, 6.2, mats.shipHullDark, 22.8, 6.48, 0);
  b.box(0.18, 0.9, 5.2, mats.screenBody, 25.84, 5.58, 0, { ink: false });
  b.plane(5.0, 0.82, mats.canopy, 25.96, 5.58, 0, { rotY: Math.PI / 2 });
  for (const mz of [-1.7, 0, 1.7]) b.box(0.22, 0.94, 0.15, mats.frame, 25.86, 5.58, mz, { ink: false });
  for (const sz of [-1, 1]) {
    b.box(5.0, 0.9, 0.18, mats.screenBody, 23.0, 5.58, sz * 2.94, { ink: false });
    b.plane(4.8, 0.82, mats.canopy, 23.0, 5.58, sz * 3.06, { rotY: sz > 0 ? 0 : Math.PI });
    for (const mx of [21.3, 23.0, 24.7]) b.box(0.15, 0.94, 0.22, mats.frame, mx, 5.58, sz * 2.96, { ink: false });
  }

  // =========================================================================
  // 3. VENTRAL HANGAR BAY KEEL & CLAMSHELL DOORS (x = -10..+10)
  // =========================================================================
  b.box(20.0, 0.8, 7.6, mats.shipHullDark, 0, -5.1, 0);
  for (const sz of [-1, 1]) {
    b.box(14.8, 0.24, 3.1, mats.door, 0, -5.56, sz * 1.62);
    for (const rx of [-5.2, -1.8, 1.8, 5.2]) {
      b.box(0.24, 0.12, 2.9, mats.frame, rx, -5.68, sz * 1.62, { ink: false });
    }
    b.box(16.0, 0.1, 0.42, mats.stripes, 0, -5.54, sz * 3.45, { ink: false });
  }
  b.box(15.0, 0.14, 0.14, mats.shipTeal, 0, -5.66, 0, { ink: false });

  // =========================================================================
  // 4. AFT ENGINEERING BLOCK (HOLLOW CORE SHELL) & TWIN DRIVE NACELLES
  // =========================================================================
  // Hollow engineering outer hull walls around x = -21..-16 (outer skin clear of z = +-4.0 interior)
  b.box(11.0, 9.6, 0.9, mats.shipHull, -21.5, 0.3, -4.85);
  b.box(11.0, 9.6, 0.9, mats.shipHull, -21.5, 0.3, 4.85);
  b.box(6.0, 9.6, 10.6, mats.shipHull, -24.0, 0.3, 0);
  b.box(11.0, 0.9, 10.6, mats.shipHull, -21.5, 4.65, 0);
  b.box(11.0, 0.8, 10.6, mats.shipHullDark, -21.5, -4.95, 0);
  b.box(9.6, 1.4, 6.2, mats.shipHullDark, -21.5, 5.7, 0);
  b.box(1.0, 6.8, 8.2, mats.shipHullDark, -27.3, 0.2, 0);
  for (const sz of [-1, 1]) {
    b.cyl(0.75, 0.95, 1.0, 12, mats.frame, -28.0, -0.6, sz * 2.4, { rotZ: Math.PI / 2 });
    b.cyl(0.58, 0.58, 0.16, 12, mats.engineGlow, -28.52, -0.6, sz * 2.4, { rotZ: Math.PI / 2, ink: false });
  }
  for (const sz of [-1, 1]) {
    b.box(10.0, 2.2, 2.4, mats.shipHullDark, -21.5, 0.4, sz * 5.8);
    b.box(8.8, 0.24, 2.2, mats.shipTeal, -21.0, 1.56, sz * 5.8, { ink: false });
    b.box(15.0, 3.6, 3.2, mats.shipHull, -22.0, 0.4, sz * 7.4);
    b.box(13.6, 0.34, 3.32, mats.shipHullDark, -22.0, 2.28, sz * 7.4);
    b.box(13.6, 0.34, 3.32, mats.shipHullDark, -22.0, -1.48, sz * 7.4);
    b.box(12.8, 0.26, 0.1, mats.shipTeal, -22.0, 0.4, sz * 9.04, { ink: false });
    b.box(1.4, 3.0, 2.8, mats.shipHullDark, -14.1, 0.4, sz * 7.4);
    b.box(0.24, 2.2, 2.0, mats.screenBody, -13.36, 0.4, sz * 7.4, { ink: false });
    b.cyl(1.42, 1.62, 2.0, 14, mats.shipHullDark, -30.5, 0.4, sz * 7.4, { rotZ: Math.PI / 2 });
    b.cyl(1.18, 1.32, 0.55, 14, mats.frame, -31.7, 0.4, sz * 7.4, { rotZ: Math.PI / 2 });
    b.cyl(1.06, 1.06, 0.18, 14, mats.engineGlow, -31.98, 0.4, sz * 7.4, { rotZ: Math.PI / 2, ink: false });
  }

  // =========================================================================
  // 5. DORSAL RADIATOR FINS, SENSOR MAST, AND ROTATING SURVEY DISH BASE
  // =========================================================================
  for (const fx of [-24.5, -21.0, -17.5]) {
    for (const sz of [-1, 1]) {
      b.box(2.2, 3.2, 0.24, mats.shipHullDark, fx, 7.6, sz * 2.2, { rotX: sz * 0.22 });
      b.box(1.8, 2.6, 0.3, mats.panelDark, fx, 7.6, sz * 2.2, { rotX: sz * 0.22, ink: false });
      b.box(2.25, 0.14, 0.28, mats.shipTeal, fx, 9.15, sz * 2.52, { rotX: sz * 0.22, ink: false });
    }
  }
  b.cyl(0.22, 0.38, 4.8, 10, mats.frame, 12.2, 8.7, 0);
  b.box(0.55, 0.55, 3.2, mats.shipHullDark, 12.2, 9.6, 0);
  b.box(0.32, 0.22, 1.8, mats.shipTeal, 12.2, 10.4, 0, { ink: false });
  b.cyl(0.08, 0.12, 1.2, 8, mats.frame, 12.2, 11.4, 0);

  // Survey dish pedestal (dish itself is an animated sub-group!)
  b.cyl(0.32, 0.48, 2.2, 10, mats.frame, -3.8, 7.4, 1.6);
  b.box(1.2, 0.36, 1.2, mats.shipHullDark, -3.8, 6.45, 1.6);

  // =========================================================================
  // 6. RCS QUADS & RUNNING LIGHTS
  // =========================================================================
  for (const sy of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addRcsQuad(b, mats, 25.4, sy * 3.6 + 0.5, sz * 4.4, 1, sy, sz);
      addRcsQuad(b, mats, -28.6, sy * 1.9 + 0.4, sz * 8.8, -1, sy, sz);
    }
  }
  for (const sz of [-1, 1]) {
    const navMat = sz < 0 ? mats.redLamp : mats.greenLamp;
    b.box(0.55, 0.32, 0.24, navMat, 28.4, 0.4, sz * 3.32, { ink: false });
    b.box(0.65, 0.36, 0.26, navMat, -15.2, 1.8, sz * 9.12, { ink: false });
    b.box(0.48, 0.28, 0.22, navMat, 18.4, 4.7, sz * 5.5, { ink: false });
    b.box(0.36, 0.36, 0.36, mats.strobeLamp, -29.2, 2.45, sz * 9.0, { ink: false });
  }
  b.box(0.42, 0.42, 0.42, mats.strobeLamp, 12.2, 12.15, 0, { ink: false });
  b.box(0.42, 0.36, 0.42, mats.strobeLamp, 22.0, -4.05, 0, { ink: false });

  // =========================================================================
  // 7. EXTERIOR HULL DRESSING & CONCOURSE VIEWPORT
  // =========================================================================
  for (const sz of [-1, 1]) {
    for (const rx of [-15.8, -7.2, 7.2, 19.8]) {
      b.box(0.24, H + 0.24, 0.14, mats.shipHullDark, rx, H / 2, sz * 5.44, { ink: false });
    }
    const engWall = {
      matrix: wallFrame(new THREE.Vector3(-21.5, -4.0, sz * 5.2), sz > 0 ? 0 : Math.PI),
      uMin: -4.6, uMax: 4.6, vMin: 0.6, vMax: 8.4,
      // second band: the side engine nacelle (y -1.4..2.2) sits just outboard of this wall
      exclude: [[-1.6, 1.6, 5.2, 7.8], [-4.6, 4.6, 2.3, 6.3]],
    };
    decorateWall(b, mats, r, engWall, { density: 0.48, cell: 1.8 });
    vent(b, mats, engWall, -3.2, 2.2, 1.8, 1.1);
    vent(b, mats, engWall, 3.2, 2.2, 1.8, 1.1);
    conduit(b, mats, r, engWall, 0, 1.8);
    b.box(2.8, 0.16, 0.08, mats.stripes, -21.5, -3.2, sz * 5.26, { ink: false });
  }

  // Concourse angled viewport mullions & glass
  b.box(W + 0.2, 0.1, 0.28, mats.frame, 0, -0.05, -hd);
  b.box(W + 0.2, 0.24, 0.35, mats.frame, 0, H - 0.08, -hd - vpDz);
  for (const x of [-hw, -2.8, 2.8, hw]) {
    b.box(0.22, slant, 0.3, mats.frame, x, vpY, vpZ, { rotX: -tilt });
  }
  b.box(W, 0.14, 0.24, mats.frame, 0, 3.8, -hd - vpDz * (3.8 / H), { rotX: -tilt });
  b.plane(W, slant, mats.glass, 0, vpY, vpZ, { rotX: -tilt });

  const group = b.finish(scene);
  group.position.set(ax, ay, az);
  group.updateMatrixWorld(true);

  // Rotating exterior survey dish
  const dishPivot = new THREE.Group();
  dishPivot.position.set(-3.8, 8.5, 1.6);
  const dishB = new Builder();
  const dishGeo = new THREE.SphereGeometry(2.1, 18, 8, 0, Math.PI * 2, 0, Math.PI / 3);
  dishGeo.rotateX(-Math.PI / 2 + 0.55);
  dishB.add(dishGeo, mats.shipHull, { angle: 60 });
  dishB.cyl(0.07, 0.1, 1.3, 8, mats.shipTeal, 0, 0.55, -0.85, { rotX: -0.95, ink: false });
  dishB.finish(dishPivot);
  group.add(dishPivot);

  // Exterior hull decals (layer 1)
  const mb = new Builder();
  mb.plane(7.2, 1.8, mats.shipName, 13.5, 3.72, 5.48);
  mb.plane(7.2, 1.8, mats.shipName, 13.5, 3.72, -5.48, { rotY: Math.PI });
  mb.plane(3.2, 1.2, mats.shipRegistry, -21.5, 2.6, 5.26);
  mb.plane(3.2, 1.2, mats.shipRegistry, -21.5, 2.6, -5.26, { rotY: Math.PI });
  mb.plane(3.4, 1.28, mats.shipRegistry, 28.2, 0.98, 0, { rotX: -Math.PI / 2 });
  mb.plane(4.4, 4.4, mats.shipEmblem, 3.5, H + 1.74, 0, { rotX: -Math.PI / 2 });
  mb.finish(group, { layer: 1 });

  // =========================================================================
  // 8. STARBOARD ORBITAL FLIGHT DECK (alwaysVisible: part of exterior + walkable!)
  // =========================================================================
  const fdb = new Builder();
  const fdY = DECK.lower;
  const fdCx = -1.5, fdCz = 12.8;
  // Main cantilevered deck platform (x = -14.8..+10.8, z = 4.0..21.2)
  fdb.box(25.6, 0.65, 17.2, mats.shipHullDark, fdCx, fdY - 0.34, fdCz);
  fdb.box(25.2, 0.08, 16.8, mats.floor, fdCx, fdY - 0.04, fdCz);
  // Structural under-trusses anchoring Flight Deck to the lower hull
  for (const tx of [-11.5, -5.0, 2.0, 8.5]) {
    const strut = new THREE.BoxGeometry(0.65, 0.65, 11.0);
    strut.rotateX(0.28);
    strut.translate(tx, fdY - 1.9, 8.6);
    fdb.add(strut, mats.frame);
  }
  // Illuminated landing cradle ring centered at (-1.0, fdY, 14.0)
  const cradleX = -1.0, cradleZ = 14.0;
  const padRing = new THREE.TorusGeometry(6.8, 0.14, 6, 40);
  padRing.rotateX(Math.PI / 2);
  padRing.translate(cradleX, fdY + 0.04, cradleZ);
  fdb.add(padRing, mats.crystalCyan, { ink: false });
  // Landing corner brackets & hazard stripes
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      fdb.box(2.8, 0.06, 0.45, mats.stripes, cradleX + sx * 7.5, fdY + 0.03, cradleZ + sz * 5.2, { ink: false });
      fdb.box(0.45, 0.06, 2.8, mats.stripes, cradleX + sx * 8.6, fdY + 0.03, cradleZ + sz * 4.0, { ink: false });
      fdb.cyl(0.14, 0.18, 1.3, 8, mats.frame, cradleX + sx * 10.6, fdY + 0.65, cradleZ + sz * 6.0);
      fdb.box(0.32, 0.32, 0.32, mats.crystalCyan, cradleX + sx * 10.6, fdY + 1.42, cradleZ + sz * 6.0, { ink: false });
    }
  }
  // Walkway light guides from Hangar Airlock (-1.0, 4.0) out to Shuttle ramp (-1.0, 7.2)
  for (const dx of [-1.4, 1.4]) {
    fdb.box(0.09, 0.04, 3.6, mats.shipTeal, -1.0 + dx, fdY + 0.02, 5.8, { ink: false });
  }
  // Low perimeter deck curbing & starboard guide beacons (clear above deck for shuttle approach!)
  fdb.box(25.6, 0.35, 0.28, mats.frame, fdCx, fdY + 0.18, 21.2);
  fdb.box(0.28, 0.35, 17.2, mats.frame, -14.3, fdY + 0.18, fdCz);
  fdb.box(0.28, 0.35, 17.2, mats.frame, 11.1, fdY + 0.18, fdCz);
  // Subtle overhead atmospheric containment arch frames on edges only (clear of 15m wingspan)
  for (const rx of [-14.0, 10.8]) {
    fdb.box(0.38, 6.2, 0.42, mats.shipHullDark, rx, fdY + 3.1, 20.9);
    fdb.box(0.38, 0.38, 16.8, mats.shipTeal, rx, fdY + 6.2, 12.6, { ink: false });
  }
  const flightDeckExterior = fdb.finish(group);

  // Animated Mag-Containment Field & Docking Guide Chevrons (layer 1)
  const dockChevrons = new THREE.Group();
  const chevronMats = [];
  for (let i = 0; i < 4; i++) {
    const cm = new THREE.MeshBasicMaterial({ color: 0x62f2e0, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false, fog: false });
    const ring = new THREE.Mesh(new THREE.RingGeometry(4.2 + i * 1.1, 4.65 + i * 1.1, 6), cm);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(cradleX, fdY + 4.5 + i * 4.5, cradleZ + 2.5 + i * 4.0);
    ring.layers.set(1);
    dockChevrons.add(ring);
    chevronMats.push(cm);
  }
  group.add(dockChevrons);

  // Animated Flight Deck Force-Field Barrier (fades smoothly during shuttle docking/undocking!)
  const dockFieldMat = mats.dockField.clone();
  const dockField = new THREE.Mesh(new THREE.PlaneGeometry(24.4, 5.6), dockFieldMat);
  dockField.position.set(fdCx, fdY + 3.0, 21.05);
  dockField.layers.set(1);
  group.add(dockField);

  // =========================================================================
  // 9. INTERIOR ROOT (hidden in outside view) + PER-ZONE BUILDERS
  // =========================================================================
  const interior = new THREE.Group();
  group.add(interior);

  const obstacles = [];
  const allowed = [];
  const zoneGroups = new Map();
  const zoneById = new Map(ZONES.map((z) => [z.id, z]));
  const zoneNeighbors = new Map(ZONES.map((z) => {
    const set = new Set(z.doors.map((d) => d.to));
    if (z.extraVisible) z.extraVisible.forEach((id) => set.add(id));
    return [z.id, set];
  }));

  // --- Zone 1: Concourse (with West viewing window into Engineering Drive Core!)
  const concourseZone = zoneById.get('concourse');
  {
    const cb = new Builder();
    const decals = new Builder();
    for (let x = -hw + 1; x < hw; x += 2) {
      for (let z = -hd + 1; z < hd; z += 2) {
        cb.box(1.94, 0.06, 1.94, mats.floor, x, -0.03, z);
      }
    }
    cb.box(W, 0.06, D + vpDz, mats.ceiling, 0, H + 0.03, -vpDz / 2);
    for (const x of [-4.5, -1.5, 1.5, 4.5]) cb.box(0.24, 0.2, D + vpDz - 0.2, mats.frame, x, H - 0.1, -vpDz / 2);
    cb.box(W, 0.18, 0.26, mats.frame, 0, H - 0.09, 0.2);

    // Viewport safety railing
    const rz = -hd + 0.15;
    for (let x = -6.5; x <= 6.5; x += 2.6) cb.cyl(0.025, 0.025, 0.78, 8, mats.frame, x, 0.39, rz);
    cb.cyl(0.028, 0.028, 13.2, 8, mats.frame, 0, 0.78, rz, { rotZ: Math.PI / 2 });

    // West wall has a wide armored observation window looking straight at the Drive Core!
    const cWestM = wallFrame(new THREE.Vector3(-hw + 0.04, 0, 0), Math.PI / 2);
    const cSouthM = wallFrame(new THREE.Vector3(0, 0, hd - 0.04), Math.PI);
    const cEastM = wallFrame(new THREE.Vector3(hw - 0.04, 0, 0), -Math.PI / 2);
    addWallWithOpenings(cb, mats, cWestM, D, H, 0.08, [
      { u0: -2.3, u1: 2.3, v0: 0.95, v1: 3.45, kind: 'window', panes: 3 },
    ], mats.wall);
    addWallWithOpenings(cb, mats, cSouthM, W, H, 0.08, [], mats.wall);
    addWallWithOpenings(cb, mats, cEastM, D, H, 0.08, wallDoorOpenings(concourseZone, 'east'), mats.wall);

    // Nameplates above Concourse East door & Core Observation Window
    decals.plane(1.3, 0.3, makeNameplateMaterial('MAIN SPINE', 'DECK 01'), 0, DOOR_H + 0.42, 0.06, { matrix: cEastM });
    decals.plane(1.6, 0.3, makeNameplateMaterial('DRIVE CORE GALLERY', 'DECK 02 BELOW'), 0, 3.78, 0.06, { matrix: cWestM });

    cb.box(W - 0.6, 0.02, 0.07, mats.shipTeal, 0, 0.01, hd - 0.14, { ink: false });
    cb.box(0.07, 0.02, D - 0.6, mats.shipTeal, -hw + 0.14, 0.01, 0, { ink: false });

    for (const x of [-4.5, 0, 4.5]) {
      for (const z of [-1.8, 1.8]) {
        cb.box(2.4, 0.1, 0.48, mats.panelDark, x, H - 0.05, z);
        cb.box(2.1, 0.05, 0.26, mats.fixtureGlow, x, H - 0.11, z, { ink: false });
      }
    }

    const cLeft = { matrix: cWestM, uMin: -hd + 0.3, uMax: hd - 0.3, vMin: 0.45, vMax: H - 0.4, exclude: [[-2.6, 2.6, 0.7, 4.1]] };
    const cRight = { matrix: cEastM, uMin: -hd + 0.3, uMax: hd - 0.3, vMin: 0.45, vMax: H - 0.4, exclude: [[-1.6, 1.6, 0, 3.6], [1.4, 3.0, 1.2, 2.9]] };
    const cBack = { matrix: cSouthM, uMin: -hw + 0.3, uMax: hw - 0.3, vMin: 0.45, vMax: H - 0.4, exclude: [[-5.2, 1.4, 0, 1.2], [-3.8, -1.4, 1.4, 3.6], [1.4, 3.8, 1.4, 3.6]] };
    pipeH(cb, mats, r, cBack, 0, H - 0.65, 11);
    cBack.exclude.push([-6.5, 6.5, H - 0.9, H - 0.4]);
    // Live Deck Directory right next to the Main Spine doorway + live Transit/Orbit display
    screen(cb, mats, r, cRight, 2.2, 2.05, 1.35, 1.0, 1, sMat('deckMap', mats.screens[1]));
    screen(cb, mats, r, cBack, -2.2, 2.55, 1.4, 1.0, 2, sMat('bridgeOrbit', mats.screens[2]));
    decorateWall(cb, mats, r, cLeft, { density: 0.65, cell: 1.1 });
    decorateWall(cb, mats, r, cRight, { density: 0.65, cell: 1.1 });
    decorateWall(cb, mats, r, cBack, { density: 0.7, cell: 1.1 });

    // Concourse emblem plaque & benches
    cb.box(1.9, 1.9, 0.1, mats.shipHullDark, -2.6, 2.55, hd - 0.09);
    for (const bx of [0.2, 3.6]) {
      obstacles.push(bench(cb, mats, bx, 0, hd - 0.68, { length: 2.4, depth: 0.58, seatMat: mats.shipTeal, origin }));
    }
    const padLocal = { x: -3.8, z: 1.4 };
    const ped = transitPad(cb, mats, padLocal.x, padLocal.z, Math.PI, {
      ringMat: mats.crystalCyan,
      accentMat: mats.shipHullDark,
      screenMat: sMat('transit', mats.screens[0]),
    });
    obstacles.push({ x: ax + ped.x, z: az + ped.z, r: 0.45, y0: ay, y1: ay + 2.0 });

    const concourseGroup = cb.finish(interior);
    decals.plane(1.65, 1.65, mats.shipEmblem, -2.6, 2.55, hd - 0.15, { rotY: Math.PI });
    decals.finish(concourseGroup, { layer: 1 });
    zoneGroups.set('concourse', concourseGroup);
  }

  // --- Zones 2a & 2b: Main Spine (Aft & Forward)
  for (const id of ['spineAft', 'spineFore']) {
    const z = zoneById.get(id);
    const zb = new Builder();
    const decals = new Builder();
    const walls = buildCompartmentShell(zb, mats, z, { decalBuilder: decals, zoneById });
    const span = z.bounds.x1 - z.bounds.x0 - 0.8;
    pipeH(zb, mats, r, walls.north, 0, z.height - 0.55, span);
    pipeH(zb, mats, r, walls.south, 0, z.height - 0.55, span);
    walls.north.exclude.push([-span / 2 - 0.3, span / 2 + 0.3, z.height - 0.85, z.height - 0.3]);
    walls.south.exclude.push([-span / 2 - 0.3, span / 2 + 0.3, z.height - 0.85, z.height - 0.3]);
    if (id === 'spineAft') {
      screen(zb, mats, r, walls.north, -2.2, 1.9, 1.25, 0.92, 0, sMat('deckMap', mats.screens[0]));
      walls.north.exclude.push([-3.0, -1.4, 1.2, 2.6]);
    }
    decorateWall(zb, mats, r, walls.north, { density: 0.6, cell: 1.15 });
    decorateWall(zb, mats, r, walls.south, { density: 0.6, cell: 1.15 });
    const zg = zb.finish(interior);
    decals.finish(zg, { layer: 1 });
    zoneGroups.set(z.id, zg);
  }

  // --- Zone 3: Wardroom & Galley
  {
    const z = zoneById.get('wardroom');
    const zb = new Builder();
    const cx = (z.bounds.x0 + z.bounds.x1) / 2;
    const walls = buildCompartmentShell(zb, mats, z, {
      windows: { north: [{ u0: 7.8 - cx, u1: 13.0 - cx, v0: 0.85, v1: 2.95, kind: 'window', panes: 4 }] },
    });
    obstacles.push(bench(zb, mats, 10.4, 0, -4.78, { length: 4.8, depth: 0.5, seatMat: mats.cushion, origin }));
    obstacles.push(table(zb, mats, 10.6, 0, -3.15, { w: 2.4, d: 0.96, h: 0.76, topMat: mats.woodLam, origin }));
    obstacles.push(bench(zb, mats, 10.6, 0, -2.35, { length: 2.1, depth: 0.42, seatMat: mats.cushion, origin }));
    obstacles.push(bench(zb, mats, 10.6, 0, -3.95, { length: 2.1, depth: 0.42, seatMat: mats.cushion, origin }));

    const gx = 7.46;
    zb.box(0.68, 0.88, 2.7, mats.shipHullDark, gx, 0.44, -3.1);
    zb.box(0.72, 0.06, 2.74, mats.shipHull, gx, 0.91, -3.1);
    zb.box(0.46, 0.52, 0.62, mats.panelDark, gx - 0.04, 1.2, -3.85);
    zb.box(0.32, 0.24, 0.44, mats.dark, gx + 0.14, 1.12, -3.85, { ink: false });
    zb.box(0.04, 0.05, 0.36, mats.crystalCyan, gx + 0.2, 1.38, -3.85, { ink: false });
    zb.box(0.4, 0.46, 0.52, mats.frame, gx - 0.06, 1.17, -2.45);
    zb.cyl(0.09, 0.1, 0.22, 8, mats.shipHull, gx + 0.14, 1.05, -2.45);
    zb.cyl(0.05, 0.05, 0.1, 8, mats.shipTeal, gx + 0.18, 0.99, -2.18, { ink: false });
    zb.cyl(0.05, 0.05, 0.1, 8, mats.woodLam, gx + 0.14, 0.99, -2.02, { ink: false });
    obstacles.push({ x0: ax + 7.08, x1: ax + 7.86, z0: az - 4.5, z1: az - 1.7, y0: ay, y1: ay + 1.6 });
    obstacles.push(locker(zb, mats, 13.44, 0, -2.2, { rotY: -Math.PI / 2, origin }));
    obstacles.push(locker(zb, mats, 13.44, 0, -2.82, { rotY: -Math.PI / 2, origin }));
    obstacles.push(arcadeCabinet(zb, mats, 13.34, 0, -3.74, {
      rotY: -Math.PI / 2,
      screenMat: sMat('arcade', mats.screens[0]),
      origin,
    }));
    obstacles.push(pottedPlant(zb, mats, 13.32, 0, -4.65, { scale: 1.05, seed: 3, origin }));

    walls.west.exclude.push([-1.6, 1.6, 0, 1.8]);
    walls.east.exclude.push([-1.8, 1.8, 0, 2.5]);
    walls.south.exclude.push([-3.5, -2.5, 0, 2.3]); // lockers in the south-east corner
    decorateWall(zb, mats, r, walls.west, { density: 0.6, cell: 1.1 });
    decorateWall(zb, mats, r, walls.east, { density: 0.65, cell: 1.1 });
    decorateWall(zb, mats, r, walls.south, { density: 0.6, cell: 1.1 });
    zoneGroups.set(z.id, zb.finish(interior));
  }

  // --- Zone 4: Survey Lab
  {
    const z = zoneById.get('surveyLab');
    const zb = new Builder();
    const cx = (z.bounds.x0 + z.bounds.x1) / 2;
    const walls = buildCompartmentShell(zb, mats, z, {
      windows: { north: [{ u0: 14.6 - cx, u1: 19.2 - cx, v0: 1.0, v1: 2.8, kind: 'window', panes: 3 }] },
    });
    obstacles.push(rack(zb, mats, 14.18, 0, -2.4, { rotY: Math.PI / 2, w: 1.4, items: 'crystals', origin }));
    obstacles.push(rack(zb, mats, 14.18, 0, -4.0, { rotY: Math.PI / 2, w: 1.4, items: 'crystals', origin }));
    const bx = 17.0, bz = -3.65;
    obstacles.push(table(zb, mats, bx, 0, bz, { w: 2.2, d: 0.9, h: 0.84, topMat: mats.shipHull, origin }));
    zb.box(0.14, 0.9, 0.14, mats.frame, bx - 0.68, 1.29, bz);
    zb.box(0.14, 0.9, 0.14, mats.frame, bx + 0.68, 1.29, bz);
    zb.box(1.5, 0.16, 0.26, mats.shipHullDark, bx, 1.76, bz);
    zb.box(1.1, 0.05, 0.08, mats.crystalCyan, bx, 1.66, bz, { ink: false });
    zb.cyl(0.03, 0.1, 0.32, 6, mats.crystal, bx, 1.0, bz);
    zb.cyl(0.02, 0.07, 0.24, 6, mats.crystalCyan, bx + 0.14, 0.96, bz + 0.08, { rotZ: -0.2 });

    zb.box(0.76, 2.05, 1.45, mats.shipHull, 19.5, 1.025, -3.55);
    zb.box(0.06, 1.75, 1.24, mats.shipHullDark, 19.1, 1.025, -3.55);
    zb.box(0.08, 1.5, 0.08, mats.crystalCyan, 19.08, 1.05, -3.55, { ink: false });
    zb.box(0.08, 0.14, 0.45, mats.screenBody, 19.08, 1.82, -3.15, { ink: false });
    obstacles.push({ x0: ax + 19.1, x1: ax + 19.92, z0: az - 4.3, z1: az - 2.8, y0: ay, y1: ay + 2.1 });
    obstacles.push(propConsole(zb, mats, 19.45, 0, -2.05, { rotY: -Math.PI / 2, w: 1.1, screenMat: sMat('surveyLab', mats.screens[2]), origin }));
    screen(zb, mats, r, walls.south, -1.6, 2.1, 1.35, 1.0, 2, sMat('surveyLab', mats.screens[2]));
    walls.south.exclude.push([-2.4, -0.8, 1.4, 2.8]);

    walls.west.exclude.push([-1.8, 1.8, 0, 2.1]);
    walls.east.exclude.push([-1.8, 1.8, 0, 2.2]);
    decorateWall(zb, mats, r, walls.east, { density: 0.55, cell: 1.1 });
    decorateWall(zb, mats, r, walls.south, { density: 0.55, cell: 1.1 });
    zoneGroups.set(z.id, zb.finish(interior));
  }

  // --- Zone 5: Medbay
  {
    const z = zoneById.get('medbay');
    const zb = new Builder();
    const cx = (z.bounds.x0 + z.bounds.x1) / 2;
    const walls = buildCompartmentShell(zb, mats, z, {
      windows: { south: [{ u0: cx - 9.5, u1: cx - 7.7, v0: 1.25, v1: 2.55, kind: 'window', panes: 2 }] },
    });
    const ex = 8.15, ez = 3.55;
    zb.box(0.92, 0.52, 2.05, mats.shipHull, ex, 0.26, ez);
    zb.box(0.86, 0.14, 1.96, mats.bedding, ex, 0.59, ez);
    zb.box(0.64, 0.09, 0.34, mats.shipTeal, ex, 0.69, ez + 0.72);
    zb.box(0.16, 1.65, 0.16, mats.frame, ex - 0.55, 0.825, ez - 0.1);
    zb.box(0.75, 0.14, 0.36, mats.shipHullDark, ex - 0.16, 1.62, ez - 0.1);
    zb.cyl(0.32, 0.32, 0.1, 14, mats.shipHull, ex + 0.02, 1.52, ez - 0.1);
    zb.cyl(0.24, 0.24, 0.04, 14, mats.crystalCyan, ex + 0.02, 1.46, ez - 0.1, { ink: false });
    obstacles.push({ x0: ax + ex - 0.55, x1: ax + ex + 0.5, z0: az + ez - 1.05, z1: az + ez + 1.05, y0: ay, y1: ay + 1.8 });

    obstacles.push(propConsole(zb, mats, 9.74, 0, 2.65, { rotY: -Math.PI / 2, w: 1.15, screenMat: sMat('medbay', mats.screens[0]), origin }));
    obstacles.push(locker(zb, mats, 9.84, 0, 3.85, { rotY: -Math.PI / 2, accentMat: mats.crystalCyan, origin }));
    obstacles.push(locker(zb, mats, 9.84, 0, 4.46, { rotY: -Math.PI / 2, accentMat: mats.redLamp, origin }));
    screen(zb, mats, r, walls.west, 0.1, 2.1, 1.25, 0.9, 0, sMat('medbay', mats.screens[0]));
    walls.west.exclude.push([-0.7, 0.9, 1.4, 2.8]);

    walls.east.exclude.push([-1.8, 1.8, 0, 2.2]);
    decorateWall(zb, mats, r, walls.west, { density: 0.55, cell: 1.1 });
    decorateWall(zb, mats, r, walls.north, { density: 0.55, cell: 1.1 });
    zoneGroups.set(z.id, zb.finish(interior));
  }

  // --- Zone 6: Walkable L-Shaped Stairwell (Deck 01 y=0 -> Mid y=-2.25 -> Deck 02 y=-4.5!)
  {
    const z = zoneById.get('stairwell');
    const zb = new Builder();
    const decals = new Builder();
    const walls = buildCompartmentShell(zb, mats, z, { skipFloor: true });

    // Top landing deck plate (z = 1.2..2.12, y = 0)
    zb.box(2.12, 0.08, 0.94, mats.floor, 11.3, -0.04, 1.66);
    zb.box(2.0, 0.03, 0.08, mats.stripes, 11.3, 0.02, 2.08, { ink: false });

    // Lower stairwell vertical shaft walls enclosing Flight 1 & Mid-Landing (y = -4.5..0)
    zb.box(0.12, 4.5, 4.0, mats.wall, 10.26, -2.25, 3.2); // West shaft wall
    zb.box(0.12, 4.5, 2.6, mats.wall, 12.34, -2.25, 2.5); // East shaft wall (stops at z=3.8 for Flight 2!)
    zb.box(2.2, 4.5, 0.12, mats.wall, 11.3, -2.25, 5.14); // South shaft back wall
    zb.box(2.2, 4.5, 0.12, mats.wall, 11.3, -2.25, 1.26); // North shaft wall under top landing

    // Flight 1: descends South (+Z) from z=2.1 (y=0) to z=4.1 (y=-2.25), 10 crisp treads
    const steps1 = 10;
    for (let i = 0; i < steps1; i++) {
      const tz = 2.1 + (i + 0.5) * (2.0 / steps1);
      const ty = -((i + 1) / steps1) * 2.25;
      zb.box(1.96, 0.24, 0.22, mats.shipHullDark, 11.3, ty - 0.1, tz);
      zb.box(1.84, 0.02, 0.04, mats.shipTeal, 11.3, ty + 0.025, tz + 0.08, { ink: false });
    }
    // Handrails on Flight 1
    const railLen1 = Math.hypot(2.0, 2.25);
    const railAng1 = Math.atan2(2.25, 2.0);
    for (const rx of [10.42, 12.18]) {
      const g = new THREE.BoxGeometry(0.06, 0.06, railLen1);
      g.rotateX(railAng1);
      g.translate(rx, -1.125 + 0.88, 3.1);
      zb.add(g, mats.shipTeal);
    }

    // Mid-Landing (x = 10.3..12.4, z = 4.0..5.1, y = -2.25)
    zb.box(2.12, 0.12, 1.12, mats.floor, 11.35, -2.31, 4.56);
    zb.box(1.2, 0.08, 0.4, mats.fixtureGlow, 11.3, -0.08, 4.45, { ink: false });

    // Flight 2 enclosure walls (x = 12.35..14.65, z = 3.8..5.1, y = -4.5..0)
    zb.box(2.4, 4.5, 0.12, mats.wall, 13.5, -2.25, 5.14); // South outer wall
    zb.box(2.4, 4.5, 0.12, mats.wall, 13.5, -2.25, 3.82); // North inner partition
    zb.box(2.4, 0.12, 1.35, mats.ceiling, 13.5, -0.08, 4.48); // Under Deck 1 ceiling slab

    // Flight 2: descends East (+X) from x=12.35 (y=-2.25) to x=14.65 (y=-4.5), 10 crisp treads
    const steps2 = 10;
    for (let i = 0; i < steps2; i++) {
      const tx = 12.35 + (i + 0.5) * (2.3 / steps2);
      const ty = -2.25 - ((i + 1) / steps2) * 2.25;
      zb.box(0.24, 0.24, 1.24, mats.shipHullDark, tx, ty - 0.1, 4.46);
      zb.box(0.04, 0.02, 1.12, mats.shipTeal, tx + 0.09, ty + 0.025, 4.46, { ink: false });
    }
    // Handrails on Flight 2
    const railLen2 = Math.hypot(2.3, 2.25);
    const railAng2 = Math.atan2(2.25, 2.3);
    for (const rz of [3.94, 4.98]) {
      const g = new THREE.BoxGeometry(railLen2, 0.06, 0.06);
      g.rotateZ(-railAng2);
      g.translate(13.5, -3.375 + 0.88, rz);
      zb.add(g, mats.shipTeal);
    }

    // Crisp Deck Signage on Stairwell walls!
    const deck1Sign = makeDeckSignMaterial('DECK 01', 'HABITATION & BRIDGE', ['BRIDGE & CONCOURSE', 'WARDROOM & SURVEY LAB', 'MEDBAY & CREW QUARTERS']);
    const deck2Sign = makeDeckSignMaterial('DECK 02', 'ENGINEERING & HANGAR', ['HARMONIC DRIVE CORE', 'HANGAR & FLIGHT DECK', 'HYDROPONICS · CARGO · EVA']);
    decals.plane(1.2, 0.9, deck1Sign, 10.34, 1.9, 2.6, { rotY: Math.PI / 2 });
    decals.plane(1.3, 0.96, deck2Sign, 11.3, -0.7, 5.04, { rotY: Math.PI });

    // Walkable regions for the entire seamless L-Stairwell
    allowed.push(
      { x0: ax + 10.42, x1: ax + 12.18, z0: az + 1.35, z1: az + 2.25, y: ay + 0, indoor: true, zone: 'stairwell', surface: 'grate' },
      {
        x0: ax + 10.45, x1: ax + 12.15, z0: az + 2.05, z1: az + 4.18,
        y: (x, z) => ay - 2.25 * clamp((z - (az + 2.1)) / 2.0, 0, 1),
        indoor: true, zone: 'stairwell', surface: 'grate',
      },
      { x0: ax + 10.45, x1: ax + 12.48, z0: az + 3.92, z1: az + 4.98, y: ay - 2.25, indoor: true, zone: 'stairwell', surface: 'grate' },
      {
        x0: ax + 12.22, x1: ax + 14.78, z0: az + 3.92, z1: az + 4.96,
        y: (x, z) => ay - 2.25 - 2.25 * clamp((x - (ax + 12.35)) / 2.3, 0, 1),
        indoor: true, zone: 'stairLower', surface: 'grate',
      },
    );

    pipeV(zb, mats, r, walls.west, -1.2, 2.0, 2.8);
    pipeV(zb, mats, r, walls.east, 1.2, 2.0, 2.8);
    decorateWall(zb, mats, r, walls.south, { density: 0.5, cell: 1.1 });
    const zg = zb.finish(interior);
    decals.finish(zg, { layer: 1 });
    zoneGroups.set(z.id, zg);
  }

  // --- Zone 7: Crew Quarters Side Corridor
  {
    const z = zoneById.get('quarters');
    const zb = new Builder();
    const decals = new Builder();
    const walls = buildCompartmentShell(zb, mats, z, { decalBuilder: decals, zoneById });
    pipeH(zb, mats, r, walls.north, 0, z.height - 0.5, 6.8);
    walls.north.exclude.push([-3.6, 3.6, z.height - 0.8, z.height - 0.25]);
    decorateWall(zb, mats, r, walls.north, { density: 0.6, cell: 1.15 });
    decorateWall(zb, mats, r, walls.east, { density: 0.5, cell: 1.1 });
    decorateWall(zb, mats, r, walls.west, { density: 0.5, cell: 1.1 });
    const zg = zb.finish(interior);
    decals.finish(zg, { layer: 1 });
    zoneGroups.set(z.id, zg);
  }

  // --- Zones 8–11: Four Crew Cabins (each with personalized crew log terminal!)
  const cabinIds = ['cabin1', 'cabin2', 'cabin3', 'cabin4'];
  const posterMats = [mats.shipTeal, mats.mesa, mats.woodLam, mats.crystalCyan];
  for (let i = 0; i < cabinIds.length; i++) {
    const z = zoneById.get(cabinIds[i]);
    const rc = rng(4100 + i * 97);
    const zb = new Builder();
    const walls = buildCompartmentShell(zb, mats, z, {
      windows: { south: [{ u0: -0.45, u1: 0.45, v0: 1.35, v1: 2.25, kind: 'window', panes: 1 }] },
    });
    const messy = i % 2 === 1;
    const bedMat = i % 2 === 0 ? mats.beddingAlt : mats.cushion;
    obstacles.push(bunk(zb, mats, z.bounds.x0 + 0.46, 0, z.bounds.z1 - 1.08, { bedMat, messy, origin }));
    obstacles.push(locker(zb, mats, z.bounds.x0 + 0.36, 0, z.bounds.z0 + 0.36, { w: 0.48, d: 0.44, rotY: Math.PI / 2, origin }));
    const deskX = z.bounds.x1 - 0.26;
    const deskZ = z.bounds.z0 + 1.55;
    zb.box(0.32, 0.05, 0.88, mats.woodLam, deskX, 0.74, deskZ);
    zb.box(0.28, 0.26, 0.06, mats.frame, deskX + 0.02, 0.6, deskZ - 0.34);
    zb.box(0.28, 0.26, 0.06, mats.frame, deskX + 0.02, 0.6, deskZ + 0.34);
    const cabinScreenMat = screens?.cabins?.[i]?.material || mats.screens[i % 3];
    screen(zb, mats, rc, walls.east, deskZ - (z.bounds.z0 + z.bounds.z1) / 2, 1.32, 0.66, 0.48, i % 3, cabinScreenMat);
    walls.east.exclude.push([-0.6, 0.8, 0.5, 1.9]);
    const posterU = rc.range(-0.4, 0.4);
    zb.box(0.56, 0.72, 0.03, mats.frame, posterU, 1.65, 0.02, { matrix: walls.west.matrix });
    zb.box(0.48, 0.64, 0.04, posterMats[i % posterMats.length], posterU, 1.65, 0.03, { matrix: walls.west.matrix, ink: false });
    walls.west.exclude.push([posterU - 0.35, posterU + 0.35, 1.2, 2.1]);

    if (i === 0 || i === 2) {
      obstacles.push(pottedPlant(zb, mats, z.bounds.x1 - 0.34, 0, z.bounds.z1 - 0.36, { scale: 0.78, seed: 10 + i, origin }));
    } else {
      obstacles.push(crate(zb, mats, z.bounds.x1 - 0.34, 0, z.bounds.z1 - 0.38, { w: 0.42, h: 0.38, d: 0.42, accentMat: posterMats[i % posterMats.length], origin }));
    }

    decorateWall(zb, mats, rc, walls.west, { density: 0.35, cell: 1.0 });
    decorateWall(zb, mats, rc, walls.east, { density: 0.32, cell: 1.0 });
    zoneGroups.set(z.id, zb.finish(interior));
  }

  // --- Zone 12: Bridge (live Orbit Plot, live Shuttle Telemetry, Astrogation Table)
  const bridgeHolo = new THREE.Group();
  {
    const z = zoneById.get('bridge');
    const zb = new Builder();
    const walls = buildCompartmentShell(zb, mats, z, {
      windows: {
        east: [{ u0: -3.2, u1: 3.2, v0: 1.05, v1: 3.35, kind: 'window', panes: 5 }],
        north: [{ u0: -2.4, u1: 2.6, v0: 1.05, v1: 3.35, kind: 'window', panes: 4 }],
        south: [{ u0: -2.6, u1: 2.4, v0: 1.05, v1: 3.35, kind: 'window', panes: 4 }],
      },
    });
    obstacles.push(chair(zb, mats, 22.1, 0, 0, { rotY: Math.PI / 2, command: true, origin }));
    const atx = 24.0, atz = 0;
    obstacles.push(table(zb, mats, atx, 0, atz, { w: 1.35, d: 1.7, h: 0.84, topMat: mats.shipHullDark, origin }));
    zb.box(1.12, 0.03, 1.46, mats.screenBody, atx, 0.86, atz);
    zb.cyl(0.42, 0.42, 0.02, 20, mats.crystalCyan, atx, 0.88, atz, { ink: false });

    // Live consoles on the bridge!
    obstacles.push(propConsole(zb, mats, 24.4, 0, -2.25, { rotY: -Math.PI / 2 - 0.35, w: 1.45, screenMat: sMat('bridgeOrbit', mats.screens[1]), origin }));
    obstacles.push(chair(zb, mats, 23.45, 0, -1.95, { rotY: Math.PI / 2 - 0.35, origin }));
    obstacles.push(propConsole(zb, mats, 24.4, 0, 2.25, { rotY: -Math.PI / 2 + 0.35, w: 1.45, screenMat: sMat('bridgeShuttle', mats.screens[2]), origin }));
    obstacles.push(chair(zb, mats, 23.45, 0, 1.95, { rotY: Math.PI / 2 + 0.35, origin }));
    obstacles.push(propConsole(zb, mats, 20.6, 0, -2.55, { rotY: Math.PI / 2, w: 1.25, screenMat: sMat('deckMap', mats.screens[0]), origin }));
    obstacles.push(propConsole(zb, mats, 20.6, 0, 2.55, { rotY: Math.PI / 2, w: 1.25, screenMat: sMat('engineering', mats.screens[1]), origin }));

    walls.west.exclude.push([-3.3, -1.7, 0, 1.6], [1.7, 3.3, 0, 1.6]);
    decorateWall(zb, mats, r, walls.west, { density: 0.65, cell: 1.1 });
    const bg = zb.finish(interior);

    // Floating holographic planetary sphere above the astrogation table
    const bhSphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.28, 14, 10),
      new THREE.MeshBasicMaterial({ color: 0x8ef4ff, wireframe: true, transparent: true, opacity: 0.65 }),
    );
    const bhRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.46, 0.014, 6, 32),
      new THREE.MeshBasicMaterial({ color: 0xffa6e6, transparent: true, opacity: 0.7 }),
    );
    bhRing.rotation.x = Math.PI / 2 - 0.3;
    bridgeHolo.add(bhSphere, bhRing);
    bridgeHolo.position.set(atx, 1.32, atz);
    bridgeHolo.traverse((o) => o.layers.set(1));
    bg.add(bridgeHolo);

    zoneGroups.set(z.id, bg);
  }

  // =========================================================================
  // 10. DECK 02 LOWER-DECK COMPARTMENTS
  // =========================================================================

  // --- Lower Deck 1: Stairwell Lower Landing
  {
    const z = zoneById.get('stairLower');
    const zb = new Builder();
    const decals = new Builder();
    // Leave West wall open at z = 3.8..5.0 (u = 0.7..1.9) for Flight 2 stairs!
    const walls = buildCompartmentShell(zb, mats, z, {
      floorMat: mats.shipHullDark,
      extraOpenings: { west: [{ u0: -1.9, u1: -0.6, v0: 0, v1: 3.1, kind: 'door' }] },
      decalBuilder: decals,
      zoneById,
    });
    const d2sign = makeDeckSignMaterial('DECK 02', 'LOWER OPERATIONS', ['← ENGINEERING & HANGAR', '↑ CARGO & HYDROPONICS', '↓ LIFE SUPPORT & EVA']);
    decals.plane(1.2, 0.9, d2sign, 16.5, DECK.lower + 2.0, 3.1, { rotY: -Math.PI / 2 });
    decorateWall(zb, mats, r, walls.east, { density: 0.45, cell: 1.1 });
    decorateWall(zb, mats, r, walls.south, { density: 0.5, cell: 1.1 });
    const zg = zb.finish(interior);
    decals.finish(zg, { layer: 1 });
    zoneGroups.set(z.id, zg);
  }

  // --- Lower Deck 2: Lower Spine
  {
    const z = zoneById.get('lowerSpine');
    const zb = new Builder();
    const decals = new Builder();
    const walls = buildCompartmentShell(zb, mats, z, { floorMat: mats.shipHullDark, decalBuilder: decals, zoneById });
    const span = z.bounds.x1 - z.bounds.x0 - 0.8;
    pipeH(zb, mats, r, walls.north, 0, z.height - 0.52, span);
    pipeH(zb, mats, r, walls.south, 0, z.height - 0.52, span);
    walls.north.exclude.push([-span / 2 - 0.3, span / 2 + 0.3, z.height - 0.85, z.height - 0.3]);
    walls.south.exclude.push([-span / 2 - 0.3, span / 2 + 0.3, z.height - 0.85, z.height - 0.3]);
    // Live Deck Directory at east end bulkhead
    screen(zb, mats, r, walls.east, 0, 1.9, 1.4, 1.0, 0, sMat('deckMap', mats.screens[0]));
    walls.east.exclude.push([-0.9, 0.9, 1.1, 2.7]);
    decorateWall(zb, mats, r, walls.north, { density: 0.55, cell: 1.15 });
    decorateWall(zb, mats, r, walls.south, { density: 0.55, cell: 1.15 });
    const zg = zb.finish(interior);
    decals.finish(zg, { layer: 1 });
    zoneGroups.set(z.id, zg);
  }

  // --- Lower Deck 3: Cargo Hold
  {
    const z = zoneById.get('cargoHold');
    const zb = new Builder();
    const y0 = DECK.lower;
    const walls = buildCompartmentShell(zb, mats, z, { floorMat: mats.shipHullDark });
    // Tall ore crate racks along port & east walls
    obstacles.push(crateRack(zb, mats, 8.6, y0, -3.52, { w: 2.2, origin }));
    obstacles.push(crateRack(zb, mats, 11.4, y0, -3.52, { w: 2.2, origin }));
    // Cargo lift platform on floor + hazard border
    zb.box(2.2, 0.08, 1.4, mats.frame, 11.6, y0 + 0.04, -2.0);
    zb.box(2.3, 0.03, 0.12, mats.stripes, 11.6, y0 + 0.09, -1.32, { ink: false });
    obstacles.push(crate(zb, mats, 12.1, y0 + 0.08, -2.15, { w: 0.78, h: 0.62, d: 0.72, accentMat: mats.crystal, origin }));
    obstacles.push(propConsole(zb, mats, 7.55, y0, -2.4, { rotY: Math.PI / 2, w: 1.15, screenMat: sMat('cargo', mats.screens[1]), origin }));
    // shifted north so the crate rack's end post stays clear of the screen
    screen(zb, mats, r, walls.east, 0.15, 2.0, 1.35, 1.0, 1, sMat('cargo', mats.screens[1]));
    walls.east.exclude.push([-0.65, 0.95, 1.2, 2.8]);
    walls.west.exclude.push([-1.2, 1.2, 0, 1.8]);
    decorateWall(zb, mats, r, walls.west, { density: 0.5, cell: 1.1 });
    decorateWall(zb, mats, r, walls.north, { density: 0.45, cell: 1.1 });
    zoneGroups.set(z.id, zb.finish(interior));
  }

  // --- Lower Deck 4: Hydroponics (lush violet & green botanical sanctuary!)
  {
    const z = zoneById.get('hydroponics');
    const zb = new Builder();
    const y0 = DECK.lower;
    const cx = (z.bounds.x0 + z.bounds.x1) / 2;
    const walls = buildCompartmentShell(zb, mats, z, {
      windows: { north: [{ u0: 14.2 - cx, u1: 18.8 - cx, v0: 1.1, v1: 2.75, kind: 'window', panes: 3 }] },
    });
    // Tiered botanical grow racks with UV light bars
    obstacles.push(growRack(zb, mats, 15.3, y0, -3.45, { w: 1.75, seed: 1, origin }));
    obstacles.push(growRack(zb, mats, 18.4, y0, -3.45, { w: 1.75, seed: 2, origin }));
    obstacles.push(growRack(zb, mats, 18.95, y0, -2.1, { rotY: -Math.PI / 2, w: 1.45, h: 1.8, tiers: 2, seed: 3, origin }));
    obstacles.push(pottedPlant(zb, mats, 13.75, y0, -2.1, { scale: 1.15, seed: 7, origin }));
    obstacles.push(pottedPlant(zb, mats, 16.6, y0, -3.55, { scale: 1.25, seed: 9, origin }));
    // Interactive Mist & Nutrient Control Console
    obstacles.push(propConsole(zb, mats, 13.72, y0, -2.95, { rotY: Math.PI / 2, w: 1.05, screenMat: sMat('hydroponics', mats.screens[0]), origin }));
    // mounted high: the short grow rack along this wall sits in front of the lower half
    screen(zb, mats, r, walls.east, 0.2, 2.95, 1.25, 0.9, 0, sMat('hydroponics', mats.screens[0]));
    walls.east.exclude.push([-0.6, 1.0, 2.2, 3.6]);
    decorateWall(zb, mats, r, walls.west, { density: 0.45, cell: 1.1 });
    zoneGroups.set(z.id, zb.finish(interior));
  }

  // --- Lower Deck 5: Life Support & EVA Bay
  {
    const z = zoneById.get('evaBay');
    const zb = new Builder();
    const y0 = DECK.lower;
    const walls = buildCompartmentShell(zb, mats, z, { floorMat: mats.shipHullDark });
    // Atmospheric scrubber stacks along west wall
    obstacles.push(scrubber(zb, mats, 7.58, y0, 2.55, { rotY: Math.PI / 2, origin }));
    // Suit lockers with hanging procedural EVA pressure suits along east wall!
    obstacles.push(suitLocker(zb, mats, 9.75, y0, 2.05, { rotY: -Math.PI / 2, accentMat: mats.shipTeal, origin }));
    obstacles.push(suitLocker(zb, mats, 9.75, y0, 3.02, { rotY: -Math.PI / 2, accentMat: mats.rust, origin }));
    // Sealed exterior EVA hatch on South outer hull wall with glowing vacuum status lamp
    zb.cyl(0.92, 0.92, 0.16, 18, mats.frame, 8.6, y0 + 1.5, 3.86, { rotX: Math.PI / 2 });
    zb.cyl(0.7, 0.7, 0.12, 18, mats.door, 8.6, y0 + 1.5, 3.76, { rotX: Math.PI / 2 });
    zb.box(0.85, 0.08, 0.08, mats.panelDark, 8.6, y0 + 1.5, 3.68);
    zb.box(0.32, 0.08, 0.04, mats.greenLamp, 8.6, y0 + 2.65, 3.86, { ink: false });
    decorateWall(zb, mats, r, walls.west, { density: 0.4, cell: 1.1 });
    zoneGroups.set(z.id, zb.finish(interior));
  }

  // --- Lower Deck 6: Hangar Prep Bay (links Engineering, Lower Spine, and Starboard Orbital Flight Deck!)
  {
    const z = zoneById.get('hangar');
    const zb = new Builder();
    const decals = new Builder();
    const y0 = DECK.lower;
    const walls = buildCompartmentShell(zb, mats, z, { floorMat: mats.shipHullDark, decalBuilder: decals, zoneById });
    // Recessed ventral glass inspection well in center of hangar floor
    zb.box(6.4, 0.05, 3.0, mats.screenBody, 0, y0 + 0.01, -0.4);
    zb.box(6.6, 0.03, 0.14, mats.stripes, 0, y0 + 0.03, 1.16, { ink: false });
    zb.box(6.6, 0.03, 0.14, mats.stripes, 0, y0 + 0.03, -1.96, { ink: false });
    // Overhead yellow/frame gantry crane beam
    zb.box(12.8, 0.24, 0.34, mats.rust, 0, y0 + 3.42, 0);
    zb.box(1.1, 0.32, 0.65, mats.shipHullDark, -1.6, y0 + 3.16, 0);
    // Fuel umbilical manifold & parts loader along port wall (z = -3.4)
    obstacles.push(crateRack(zb, mats, -3.2, y0, -3.3, { w: 2.4, origin }));
    obstacles.push(scrubber(zb, mats, 2.8, y0, -3.25, { origin }));
    // Hangar Flight Operations console overlooking the Flight Deck airlock
    obstacles.push(propConsole(zb, mats, 3.4, y0, 3.1, { rotY: Math.PI, w: 1.5, screenMat: sMat('bridgeShuttle', mats.screens[2]), origin }));
    screen(zb, mats, r, walls.south, -4.2, 2.05, 1.45, 1.0, 2, sMat('bridgeShuttle', mats.screens[2]));
    walls.south.exclude.push([-5.2, -3.2, 1.2, 2.8]);
    decorateWall(zb, mats, r, walls.north, { density: 0.55, cell: 1.2 });
    decorateWall(zb, mats, r, walls.south, { density: 0.55, cell: 1.2 });
    const zg = zb.finish(interior);
    decals.finish(zg, { layer: 1 });
    zoneGroups.set(z.id, zg);
  }

  // --- Lower Deck 7: Two-Storey Engineering & Animated Harmonic Drive Core!
  const driveCore = new THREE.Group();
  let coreRingA, coreRingB, coreColumnMat;
  {
    const z = zoneById.get('engineering');
    const zb = new Builder();
    const y0 = DECK.lower;
    const walls = buildCompartmentShell(zb, mats, z, {
      floorMat: mats.shipHullDark,
      windows: {
        // Upper half of East wall opens directly onto Concourse's West window (y = 0.95..3.45 -> v = 5.45..7.95)!
        east: [{ u0: -2.3, u1: 2.3, v0: 5.45, v1: 7.95, kind: 'window', panes: 3 }],
      },
    });

    // Core containment plinth & upper ceiling anchor at (-13.0, y, 0)
    const coreX = -13.0;
    zb.cyl(2.2, 2.5, 0.45, 18, mats.shipHullDark, coreX, y0 + 0.225, 0);
    zb.cyl(2.35, 2.35, 0.08, 18, mats.stripes, coreX, y0 + 0.06, 0, { ink: false });
    zb.cyl(2.0, 2.2, 0.55, 18, mats.shipHullDark, coreX, y0 + z.height - 0.28, 0);
    // Four massive structural containment ribs framing the two-storey core well
    for (const a of [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75]) {
      const rx = coreX + Math.cos(a) * 2.15;
      const rz = Math.sin(a) * 2.15;
      zb.box(0.28, z.height - 0.6, 0.28, mats.frame, rx, y0 + z.height / 2, rz);
    }
    obstacles.push({ x: ax + coreX, z: az, r: 2.45, y0: ay + y0, y1: ay + y0 + z.height });

    // Coolant manifolds along port & starboard walls
    for (const sz of [-1, 1]) {
      for (const mx of [-17.6, -15.2, -10.8]) {
        zb.cyl(0.26, 0.26, z.height - 0.8, 10, mats.pipe, mx, y0 + z.height / 2, sz * 3.45);
        zb.cyl(0.32, 0.32, 0.2, 10, mats.shipTeal, mx, y0 + 2.2, sz * 3.45, { ink: false });
        zb.cyl(0.32, 0.32, 0.2, 10, mats.shipTeal, mx, y0 + 5.6, sz * 3.45, { ink: false });
      }
    }
    // keep wall-dressing screens and panels out from behind the manifold pipes
    for (const side of ['north', 'south']) {
      const inv = walls[side].matrix.clone().invert();
      for (const mx of [-17.6, -15.2, -10.8]) {
        const u = new THREE.Vector3(mx, y0, side === 'north' ? -3.45 : 3.45).applyMatrix4(inv).x;
        walls[side].exclude.push([u - 0.45, u + 0.45, -1, 99]);
      }
    }

    // Interactive Drive Core Control Console & live status wall screen
    obstacles.push(propConsole(zb, mats, -9.4, y0, 0, { rotY: -Math.PI / 2, w: 1.5, screenMat: sMat('engineering', mats.screens[0]), origin }));
    screen(zb, mats, r, walls.north, -2.5, 2.1, 1.5, 1.05, 0, sMat('engineering', mats.screens[0]));
    walls.north.exclude.push([-3.5, -1.5, 1.2, 2.9]);
    decorateWall(zb, mats, r, walls.north, { density: 0.45, cell: 1.3 });
    decorateWall(zb, mats, r, walls.south, { density: 0.45, cell: 1.3 });
    decorateWall(zb, mats, r, walls.west, { density: 0.55, cell: 1.3 });

    const eg = zb.finish(interior);

    // Animated Harmonic Drive Core plasma column + counter-rotating gyro containment rings!
    coreColumnMat = mats.corePlasma.clone();
    const coreCol = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.76, z.height - 0.9, 16), coreColumnMat);
    coreCol.position.set(coreX, y0 + z.height / 2, 0);
    coreCol.layers.set(1);

    const innerHelix = new THREE.Mesh(
      new THREE.CylinderGeometry(1.06, 1.06, z.height - 1.4, 8, 6, true),
      new THREE.MeshBasicMaterial({ color: 0xffa6e6, wireframe: true, transparent: true, opacity: 0.42 }),
    );
    innerHelix.position.copy(coreCol.position);
    innerHelix.layers.set(1);

    coreRingA = new THREE.Mesh(new THREE.TorusGeometry(1.68, 0.14, 10, 28), mats.coreRing);
    coreRingA.position.set(coreX, y0 + 2.6, 0);
    coreRingB = new THREE.Mesh(new THREE.TorusGeometry(1.68, 0.14, 10, 28), mats.coreRing);
    coreRingB.position.set(coreX, y0 + 6.55, 0); // visible right through the Concourse West window!

    driveCore.add(coreCol, innerHelix, coreRingA, coreRingB);
    driveCore.userData.helix = innerHelix;
    eg.add(driveCore);

    zoneGroups.set(z.id, eg);
  }

  // --- Flight Deck Walkable Region + Shuttle Cradle (`vehicleFloor: true`)
  zoneGroups.set('flightDeck', flightDeckExterior);
  allowed.push(
    // Walkable Flight Deck apron (accessible from Hangar airlock door at x=-2.2..0.2, z=3.8)
    { x0: ax - 13.8, x1: ax + 10.4, z0: az + 4.0, z1: az + 20.6, y: ay + DECK.lower, indoor: true, zone: 'flightDeck', surface: 'pad' },
    // Vehicle landing cradle for the Ibis-7 shuttle!
    { x: ax + cradleX, z: az + cradleZ, r: 11.5, y: ay + DECK.lower, indoor: true, vehicleFloor: true, zone: 'flightDeck', surface: 'pad' },
  );

  // =========================================================================
  // 11. WALKABLE REGIONS & SLIDING DOORS (generated from ZONES)
  // =========================================================================
  const doorParent = new THREE.Group();
  interior.add(doorParent);
  const doors = [];
  const seenDoors = new Set();

  // First add all room floors so rooms take priority over narrow doorway threshold bridges
  for (const z of ZONES) {
    if (!z.customFloor) {
      const inset = z.id === 'concourse' ? 0.4 : (z.id === 'stairLower' ? 0.16 : (z.id === 'quarters' || z.id.startsWith('cabin') ? 0.26 : 0.32));
      allowed.push({
        x0: ax + z.bounds.x0 + inset,
        x1: ax + z.bounds.x1 - inset,
        z0: az + z.bounds.z0 + inset,
        z1: az + z.bounds.z1 - inset,
        y: ay + z.floorY,
        indoor: true,
        zone: z.id,
        surface: z.surface,
      });
    }
  }

  for (const z of ZONES) {
    for (const d of z.doors) {
      const key = [z.id, d.to].sort().join('|');
      if (seenDoors.has(key)) continue;
      seenDoors.add(key);

      const alongZ = Math.abs(d.x1 - d.x0) < 0.05;
      const pad = 0.44;
      const trim = 0.14;
      if (alongZ) {
        const dx = (d.x0 + d.x1) / 2;
        allowed.push({
          x0: ax + dx - pad,
          x1: ax + dx + pad,
          z0: az + Math.min(d.z0, d.z1) + trim,
          z1: az + Math.max(d.z0, d.z1) - trim,
          y: ay + z.floorY,
          indoor: true,
          zone: z.id,
          surface: z.surface,
        });
      } else {
        const dz = (d.z0 + d.z1) / 2;
        allowed.push({
          x0: ax + Math.min(d.x0, d.x1) + trim,
          x1: ax + Math.max(d.x0, d.x1) - trim,
          z0: az + dz - pad,
          z1: az + dz + pad,
          y: ay + z.floorY,
          indoor: true,
          zone: z.id,
          surface: z.surface,
        });
      }

      doors.push(makeShipDoor(mats, doorParent, ax, ay, az, d, z.floorY, [z.id, d.to]));
    }
  }

  // =========================================================================
  // 12. SOLID HULL BUMPER SPHERES (for orbital shuttle collision!)
  // =========================================================================
  const bumperSpecs = [
    [-26, 0, -7.4, 5.2], [-26, 0, 7.4, 5.2], // aft nacelles
    [-20, 0, 0, 6.2],                         // engineering block
    [-10, 0.5, 0, 6.0],                       // aft hull
    [0, 0.5, 0, 6.0],                         // mid concourse / hangar
    [10, 0.5, 0, 6.0],                        // forward spine
    [18, 0.5, 0, 5.8],                        // forward quarters / lab
    [25, 0.8, 0, 5.2],                        // bridge
    [30, -0.4, 0, 3.6],                       // prow
    [12, 9.0, 0, 3.4],                        // dorsal sensor mast
    [-21, 7.2, 0, 3.8],                       // radiator fins
    [-1, -7.2, 13.5, 4.5],                    // underside of flight deck platform
  ];
  const bumpers = bumperSpecs.map(([bx, by, bz, br]) => ({
    position: new THREE.Vector3(ax + bx, ay + by, az + bz),
    userData: { r: br, spin: new THREE.Vector3(), isShipHull: true },
  }));

  // Docking corridor & autopilot waypoints (world-space)
  const cradleWorld = new THREE.Vector3(ax + cradleX, ay + DECK.lower + 1.3, az + cradleZ);
  const docking = {
    cradlePos: cradleWorld,
    cradleYaw: Math.PI,
    corridorCenter: new THREE.Vector3(ax + cradleX, ay + DECK.lower + 14.0, az + cradleZ + 22.0),
    corridorRadius: 42,
    approachPoints: [
      new THREE.Vector3(ax + cradleX, ay + DECK.lower + 12.0, az + cradleZ + 14.0),
      new THREE.Vector3(ax + cradleX, ay + DECK.lower + 7.5, az + cradleZ + 3.5),
      new THREE.Vector3(ax + cradleX, ay + DECK.lower + 1.3, az + cradleZ),
    ],
    undockPoints: [
      new THREE.Vector3(ax + cradleX, ay + DECK.lower + 1.3, az + cradleZ),
      new THREE.Vector3(ax + cradleX, ay + DECK.lower + 9.0, az + cradleZ + 5.0),
      new THREE.Vector3(ax + cradleX, ay + DECK.lower + 16.0, az + cradleZ + 26.0),
    ],
  };

  // =========================================================================
  // 13. FIXED LIGHT POOL (6 PointLights smoothly tracking current & neighbor zones)
  // =========================================================================
  const lightPoolGroup = new THREE.Group();
  interior.add(lightPoolGroup);
  const lightPool = [];
  for (let i = 0; i < POOL_SIZE; i++) {
    const light = new THREE.PointLight(0xfff0dd, 0, 20, 2);
    light.position.set(0, 3.5, 0);
    lightPoolGroup.add(light);
    lightPool.push({
      light,
      fromPos: new THREE.Vector3(0, 3.5, 0),
      toPos: new THREE.Vector3(0, 3.5, 0),
      fromColor: new THREE.Color(0xfff0dd),
      toColor: new THREE.Color(0xfff0dd),
      fromPower: 0,
      toPower: 0,
      t: 1,
    });
  }

  let activeZoneId = null;
  let visibleZones = new Set(['concourse', 'spineAft', 'engineering', 'medbay', 'wardroom']);
  let coreMode = 'CRUISE'; // 'STANDBY' | 'CRUISE' | 'OVERDRIVE'
  let shipMood = 'STANDARD'; // 'STANDARD' | 'AURORA' | 'ALERT'
  let harmonicDawn = false;
  let dockOpenTarget = 0;
  let dockOpenAmt = 0;

  function pickTargets(zoneId, px, pz) {
    const cur = zoneById.get(zoneId) || concourseZone;
    const dist2 = (f) => (f.x - px) * (f.x - px) + (f.z - pz) * (f.z - pz);
    const chosen = [...cur.fixtures].sort((a, c) => dist2(a) - dist2(c));
    if (chosen.length < POOL_SIZE) {
      const neighborFixtures = [];
      for (const nId of zoneNeighbors.get(cur.id) || []) {
        const nz = zoneById.get(nId);
        if (nz) neighborFixtures.push(...nz.fixtures);
      }
      neighborFixtures.sort((a, c) => dist2(a) - dist2(c));
      for (const nf of neighborFixtures) {
        if (chosen.length >= POOL_SIZE) break;
        chosen.push(nf);
      }
    }
    return chosen.slice(0, POOL_SIZE);
  }

  function retargetPool(zoneId, playerPos, immediate = false) {
    const px = playerPos ? playerPos.x - ax : 0;
    const pz = playerPos ? playerPos.z - az : 0;
    const targets = pickTargets(zoneId, px, pz);
    for (let i = 0; i < POOL_SIZE; i++) {
      const slot = lightPool[i];
      slot.fromPos.copy(slot.light.position);
      slot.fromColor.copy(slot.light.color);
      slot.fromPower = slot.light.intensity;
      const target = targets[i];
      if (target) {
        slot.toPos.set(target.x, target.y, target.z);
        if (shipMood === 'ALERT') slot.toColor.setHex(0xff7878);
        else if (shipMood === 'AURORA') slot.toColor.setHex(i % 2 === 0 ? 0x9ef8ff : 0xf4b6ff);
        else slot.toColor.setHex(target.color);
        slot.toPower = target.power * (shipMood === 'ALERT' ? 1.15 : 1.0);
      } else {
        slot.toPos.copy(slot.light.position);
        slot.toColor.copy(slot.light.color);
        slot.toPower = 0;
      }
      slot.t = immediate ? 1 : 0;
      if (immediate) {
        slot.light.position.copy(slot.toPos);
        slot.light.color.copy(slot.toColor);
        slot.light.intensity = slot.toPower;
      }
    }
  }

  function applyZoneCulling(zoneId) {
    const cur = zoneById.has(zoneId) ? zoneId : 'concourse';
    visibleZones = new Set([cur, ...(zoneNeighbors.get(cur) || [])]);
    for (const z of ZONES) {
      const zg = zoneGroups.get(z.id);
      if (zg) zg.visible = Boolean(z.alwaysVisible) || visibleZones.has(z.id);
    }
    for (const dr of doors) {
      dr.mesh.visible = dr.zones.some((zid) => visibleZones.has(zid));
    }
  }

  function cycleCoreMode() {
    const order = ['STANDBY', 'CRUISE', 'OVERDRIVE'];
    coreMode = order[(order.indexOf(coreMode) + 1) % order.length];
    return coreMode;
  }

  function cycleShipMood() {
    const order = ['STANDARD', 'AURORA', 'ALERT'];
    shipMood = order[(order.indexOf(shipMood) + 1) % order.length];
    retargetPool(activeZoneId || 'concourse', null, false);
    return shipMood;
  }

  function setHarmonicDawn(on) {
    harmonicDawn = Boolean(on);
    if (harmonicDawn) {
      coreMode = 'OVERDRIVE';
      shipMood = 'AURORA';
    } else {
      // The finale drove the core to Overdrive and the lights to Aurora — the
      // off path restores that baseline (Cruise / Standard), or a fresh
      // expedition would inherit the aurora.
      coreMode = 'CRUISE';
      shipMood = 'STANDARD';
    }
    retargetPool(activeZoneId || 'concourse', null, false);
  }

  function setDockOpen(open) {
    dockOpenTarget = open ? 1 : 0;
  }

  function setDockChevronsVisible(show) {
    dockChevrons.visible = Boolean(show);
  }

  let coreAngle = 0;
  function update(dt, playerPos, zoneId, t = 0) {
    const resolved = zoneById.has(zoneId) ? zoneId : (activeZoneId || 'concourse');
    if (resolved !== activeZoneId) {
      const first = activeZoneId === null;
      activeZoneId = resolved;
      applyZoneCulling(activeZoneId);
      retargetPool(activeZoneId, playerPos, first);
    }
    if (dt > 0) {
      for (const slot of lightPool) {
        if (slot.t >= 1) continue;
        slot.t = Math.min(1, slot.t + dt / POOL_TRANSITION_SEC);
        const u = slot.t * slot.t * (3 - 2 * slot.t);
        slot.light.position.lerpVectors(slot.fromPos, slot.toPos, u);
        slot.light.color.copy(slot.fromColor).lerp(slot.toColor, u);
        slot.light.intensity = slot.fromPower + (slot.toPower - slot.fromPower) * u;
      }

      // Animate Harmonic Drive Core
      const spd = harmonicDawn ? 4.2 : coreMode === 'OVERDRIVE' ? 2.8 : coreMode === 'STANDBY' ? 0.45 : 1.2;
      coreAngle += dt * spd;
      coreRingA.rotation.set(Math.sin(coreAngle * 0.7) * 0.55, coreAngle, Math.cos(coreAngle * 0.5) * 0.4);
      coreRingB.rotation.set(Math.cos(coreAngle * 0.6) * 0.55, -coreAngle * 1.15, Math.sin(coreAngle * 0.4) * 0.4);
      driveCore.userData.helix.rotation.y = coreAngle * 0.6;
      const pulse = 0.8 + 0.2 * Math.sin(t * (harmonicDawn ? 12 : coreMode === 'OVERDRIVE' ? 9 : 3.2));
      if (harmonicDawn) coreColumnMat.color.setRGB(0.95 * pulse, 0.92 * pulse, 1.0 * pulse);
      else if (coreMode === 'OVERDRIVE') coreColumnMat.color.setRGB(1.0 * pulse, 0.55 * pulse, 0.92 * pulse);
      else if (coreMode === 'STANDBY') coreColumnMat.color.setRGB(0.35 * pulse, 0.68 * pulse, 0.92 * pulse);
      else coreColumnMat.color.setRGB(0.5 * pulse, 0.96 * pulse, 1.0 * pulse);

      // Animate Bridge astrogation holo
      bridgeHolo.rotation.y = t * 0.45;
      bridgeHolo.position.y = 1.32 + Math.sin(t * 1.8) * 0.03;

      // Animate Flight Deck approach chevrons & containment field barrier
      dockOpenAmt = damp(dockOpenAmt, dockOpenTarget, 3.5, dt);
      dockFieldMat.opacity = (1 - dockOpenAmt) * (0.14 + 0.04 * Math.sin(t * 2.5));
      for (let i = 0; i < chevronMats.length; i++) {
        const wave = 0.5 + 0.5 * Math.sin(t * 3.2 - i * 1.1);
        chevronMats[i].opacity = (0.16 + 0.34 * wave) * (dockOpenTarget ? 1.4 : 1.0);
        chevronMats[i].color.setHex(dockOpenTarget ? 0x6cff8a : 0x62f2e0);
      }
    }
  }

  // Initialize culling & light pool on arrival concourse for shader precompile
  update(0, new THREE.Vector3(ax, ay, az), 'concourse', 0);

  return {
    group,
    interior,
    dishPivot,
    zones: ZONES,
    zoneGroups,
    lightPool,
    bumpers,
    docking,
    center: new THREE.Vector3(ax, ay + 0.5, az + 2.0),
    allowed,
    obstacles,
    doors,
    arrival: { pos: new THREE.Vector3(ax, ay, az - 3.48), yaw: 0 },
    pad: { x: ax - 3.8, z: az + 1.4, r: 1.5 },
    get visibleZones() { return visibleZones; },
    get coreMode() { return coreMode; },
    get shipMood() { return shipMood; },
    get harmonicDawn() { return harmonicDawn; },
    cycleCoreMode,
    cycleShipMood,
    setHarmonicDawn,
    setDockOpen,
    setDockChevronsVisible,
    update,
  };
}
