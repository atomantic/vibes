// Lightweight shared world constants extracted so core boot modules avoid
// statically importing heavy 3D, orbital, and modal runtime modules.
import {
  LIFT, VAULT, ROOM, AIRLOCK, DOOR, HALL, POD,
  isStationInteriorPosition, predictSavedPositionRealm, predictLaunchPlan,
} from './bootUi.js';

// --- Shearwater orbital coordinates & zone table (re-exported by src/starship.js) ---
export const ORBIT = { x: 0, y: 3000, z: 0 };
export const DECK = { main: 0, lower: -4.5 };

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

// --- Cryo vault & lift coordinates (defined in src/bootUi.js, re-exported here and by src/vault.js) ---
export {
  LIFT, VAULT, ROOM, AIRLOCK, DOOR, HALL, POD,
  isStationInteriorPosition, predictSavedPositionRealm, predictLaunchPlan,
};
export const SHAFT_R = 1.62;

// --- Galaxy systems & Serath local bodies (re-exported by src/galaxyMap.js) ---
export const GALAXY_FILTERS = ['all', 'choir', 'economy', 'peaceful'];

export const SYSTEM_BODIES = [
  {
    id: 'serath-orbit',
    name: 'Serath · Kestrel Basin',
    kind: 'Ringed Twilight World',
    color: '#d9a4ff',
    darkColor: '#3a1d5e',
    ring: '#9df3ff',
    orbitR: 0.0,
    angle: 0,
    radius: 20,
    resources: ['Lilac Quartz', 'Cyan Beryl', 'Sungold'],
    threat: 'Low · Surface Wardens',
    desc: 'Your home survey world. Drop through the lilac twilight deck to Kestrel Outpost, Mining Camp 04, the Fungal Grove, and the KSS Albatross wreck.',
    warpOffset: [0, 260, 140],
  },
  {
    id: 'prism-belt',
    name: 'Prism Asteroid Belt',
    kind: 'High-Yield Mining Field',
    color: '#ffc94d',
    darkColor: '#5c3b0e',
    orbitR: 0.44,
    angle: 0.85,
    radius: 9,
    resources: ['Tritium Fuel', 'Sungold Vein', 'Lilac Quartz', 'Cyan Beryl'],
    threat: 'Moderate · Raider Patrols',
    desc: 'Dense orbital belt of crystalline asteroids. Switch to the Phase Mining Beam (C / □) for +50% ore yield and instant Pulse Engine fuel refills.',
    warpOffset: [165, 680, -180],
  },
  {
    id: 'relay-r4',
    name: 'Orbital Relay KSO-R4',
    kind: 'Telemetry Black Box',
    color: '#ff7a8a',
    darkColor: '#591624',
    orbitR: 0.56,
    angle: -0.68,
    radius: 7.5,
    resources: ['Survey Telemetry', 'Ferrite'],
    threat: 'Low · Derelict Beacon',
    desc: 'Kestrel orbital relay silenced on Sol 126. Recover its black-box archive to restore the basin carrier signal.',
    warpOffset: [210, 710, -290],
  },
  {
    id: 'vespera',
    name: 'Vespera Shard',
    kind: 'Captured Moonlet · First Choir',
    color: '#9df3ff',
    darkColor: '#1b4a66',
    ring: '#ffd27a',
    orbitR: 0.74,
    angle: 2.38,
    radius: 12.5,
    resources: ['Sungold', 'Cyan Beryl', 'Choir Harmonic'],
    threat: 'Elevated · Sentinel Interceptors',
    desc: 'Captured silicate moonlet ringed by Sungold shards and crowned with a pre-Kestrel harmonic amplifier arch.',
    warpOffset: [-265, 1300, -210],
  },
  {
    id: 'halcyon',
    name: 'Cryo-Comet Halcyon',
    kind: 'Volatile Ice Nucleus',
    color: '#7ef6ff',
    darkColor: '#174459',
    orbitR: 0.84,
    angle: -0.18,
    radius: 9.5,
    resources: ['Cyan Beryl Vapor', 'Sungold Grains', 'Tritium'],
    threat: 'Elevated · Ion Wake',
    desc: 'Periodic ice comet whose Sol 125 grazing passage awakened Serath’s mantle choir.',
    warpOffset: [420, 1490, 60],
  },
  {
    id: 'shearwater',
    name: 'KSO-1 Shearwater',
    kind: 'Orbital Expedition Carrier',
    color: '#7fffe0',
    darkColor: '#144d46',
    orbitR: 0.94,
    angle: 1.48,
    radius: 10.5,
    isCarrier: true,
    resources: ['Flight Deck Dock', 'Drive Core', 'Hydroponics'],
    threat: 'Safe · Allied Station',
    desc: 'Two-deck flagship stationed in high orbit. Enter the luminous Flight Deck docking corridor to land and walk all 21 interior zones.',
    warpOffset: [-70, 2380, -320],
  },
  {
    id: 'bellwether', name: 'The Bellwether', kind: 'Raider Flagship',
    color: '#ff7666', darkColor: '#681d4d', orbitR: 0.68, angle: -2.48, radius: 10,
    resources: ['Last Light', 'Missile upgrade'],
    threat: 'Severe · Three relay shields',
    desc: 'Break the three glowing relays, then hit the exposed heart. Roll through the charged shot. Its hold is full of light.',
    warpOffset: [0, 1480, -575],
  },
];

export const STAR_SYSTEMS = [
  {
    id: 'solis-iv',
    name: 'Solis-IV (Serath)',
    spectral: 'F6p · Lilac Twilight',
    color: '#d9a4ff',
    tintHex: 0xd9a4ff,
    nebulaHex: '#6c38a8',
    primaryOre: 'quartz',
    x: 0.0, y: 0.0, z: 0.0,
    ly: 0,
    planets: 3,
    economy: 'High · Harmonic Survey',
    economyTier: 3,
    conflict: 'Low',
    conflictTier: 1,
    lifeform: 'First Choir Echoes',
    choirPath: true,
    resources: ['Lilac Quartz', 'Cyan Beryl', 'Sungold'],
    links: ['vespera-prime', 'kestrel-deep', 'aurelia-drift', 'halcyon-gate'],
    desc: 'Home expedition system anchoring Kestrel Outpost, Shearwater (KSO-1), Vespera Shard, and Cryo-Comet Halcyon.',
  },
  {
    id: 'vespera-prime',
    name: 'Vespera Prime',
    spectral: 'A2v · Sapphire Blue',
    color: '#7ef6ff',
    tintHex: 0x7ef6ff,
    nebulaHex: '#1b6d8f',
    primaryOre: 'beryl',
    x: -1.4, y: 0.55, z: -0.9,
    ly: 142,
    planets: 5,
    economy: 'Opulent · Crystal Mining',
    economyTier: 3,
    conflict: 'Low',
    conflictTier: 1,
    lifeform: 'Autonomous Custodians',
    choirPath: true,
    resources: ['Cyan Beryl', 'Tritium', 'Sungold'],
    links: ['solis-iv', 'lyras-loom', 'selenite-crown'],
    desc: 'Origin belt of the captured Vespera Shard moonlet. Rich blue-star plasma streams supercharge asteroid crystal veins.',
  },
  {
    id: 'aurelia-drift',
    name: 'Aurelia Drift',
    spectral: 'G4 · Golden Dwarf',
    color: '#ffd266',
    tintHex: 0xffd266,
    nebulaHex: '#8a5a18',
    primaryOre: 'sungold',
    x: 1.5, y: 0.25, z: -1.1,
    ly: 188,
    planets: 4,
    economy: 'Booming · Trade Surge',
    economyTier: 3,
    conflict: 'Moderate',
    conflictTier: 2,
    lifeform: 'Nomad Cartographers',
    choirPath: false,
    resources: ['Sungold', 'Ferrite', 'Tritium'],
    links: ['solis-iv', 'halcyon-gate', 'okafor-beacon'],
    desc: 'Warm golden-star mining hub renowned for dense Sungold asteroid fields and salvageable freighter lanes.',
  },
  {
    id: 'halcyon-gate',
    name: 'Halcyon Gate',
    spectral: 'B8 · Cryo-Cyan',
    color: '#8ff0da',
    tintHex: 0x8ff0da,
    nebulaHex: '#1c7a6b',
    primaryOre: 'beryl',
    x: 1.25, y: -0.6, z: 1.05,
    ly: 215,
    planets: 2,
    economy: 'Flourishing · Ice Refinery',
    economyTier: 3,
    conflict: 'Low',
    conflictTier: 1,
    lifeform: 'First Choir Spire',
    choirPath: true,
    resources: ['Cyan Beryl', 'Tritium', 'Lilac Quartz'],
    links: ['solis-iv', 'aurelia-drift', 'choir-nexus'],
    desc: 'Long-period comet nursery where Cryo-Comet Halcyon passes every three centuries on its resonant loop.',
  },
  {
    id: 'kestrel-deep',
    name: 'Kestrel Deep',
    spectral: 'K3 · Amber Giant',
    color: '#ff9b6a',
    tintHex: 0xff9b6a,
    nebulaHex: '#8c3b1e',
    primaryOre: 'sungold',
    x: -1.35, y: -0.5, z: 1.15,
    ly: 164,
    planets: 4,
    economy: 'Medium · Frontier Salvage',
    economyTier: 2,
    conflict: 'High',
    conflictTier: 3,
    lifeform: 'Rogue Sentinels',
    choirPath: false,
    resources: ['Warden Cores', 'Ferrite', 'Sungold'],
    links: ['solis-iv', 'cinder-verge', 'obsidian-reach'],
    desc: 'Outer shipyard relay where KSS Albatross last transmitted before diverting toward Serath.',
  },
  {
    id: 'lyras-loom',
    name: "Lyra's Loom",
    spectral: 'O9 · Violet Supergiant',
    color: '#f29eff',
    tintHex: 0xf29eff,
    nebulaHex: '#7d2ea3',
    primaryOre: 'quartz',
    x: -2.4, y: 1.15, z: -1.9,
    ly: 326,
    planets: 6,
    economy: 'Opulent · Acoustic Labs',
    economyTier: 3,
    conflict: 'Low',
    conflictTier: 1,
    lifeform: 'Sky Leviathan Nursery',
    choirPath: true,
    resources: ['Lilac Quartz', 'Sungold', 'Cyan Beryl'],
    links: ['vespera-prime', 'selenite-crown', 'choir-nexus'],
    desc: 'Luminous violet nebula traversed by migrating Sky Leviathan pods singing in fifth-interval harmonics.',
  },
  {
    id: 'choir-nexus',
    name: 'Choir Nexus',
    spectral: 'F0 · Radiant White-Cyan',
    color: '#aef8ff',
    tintHex: 0xaef8ff,
    nebulaHex: '#2c789c',
    primaryOre: 'beryl',
    x: 0.4, y: 1.05, z: -2.6,
    ly: 410,
    planets: 5,
    economy: 'Opulent · Ancient Reliquary',
    economyTier: 3,
    conflict: 'Moderate',
    conflictTier: 2,
    lifeform: 'First Choir Architects',
    choirPath: true,
    resources: ['Sungold', 'Cyan Beryl', 'Warden Cores'],
    links: ['halcyon-gate', 'lyras-loom', 'galactic-core'],
    desc: 'Harmonic convergence of three ancient ring-worlds broadcasting the carrier chord across the local cluster.',
  },
  {
    id: 'cinder-verge',
    name: 'Cinder Verge',
    spectral: 'M2 · Crimson Dwarf',
    color: '#ff667a',
    tintHex: 0xff667a,
    nebulaHex: '#8a1e33',
    primaryOre: 'sungold',
    x: -2.6, y: -0.95, z: 0.4,
    ly: 294,
    planets: 3,
    economy: 'Developing · Ore Smelting',
    economyTier: 1,
    conflict: 'High',
    conflictTier: 3,
    lifeform: 'Sentinel Swarm',
    choirPath: false,
    resources: ['Ferrite', 'Warden Cores', 'Sungold'],
    links: ['kestrel-deep', 'eos-rift'],
    desc: 'Volcanic crimson belt patrolled by Sovereign Interceptor wings guarding deep-core reactor lodes.',
  },
  {
    id: 'obsidian-reach',
    name: 'Obsidian Reach',
    spectral: 'K7 · Dusk Orange',
    color: '#ffad5c',
    tintHex: 0xffad5c,
    nebulaHex: '#7a451a',
    primaryOre: 'quartz',
    x: -0.6, y: -1.3, z: 2.35,
    ly: 278,
    planets: 4,
    economy: 'Medium · Basalt Quarries',
    economyTier: 2,
    conflict: 'Moderate',
    conflictTier: 2,
    lifeform: 'Monolith Custodians',
    choirPath: false,
    resources: ['Ferrite', 'Lilac Quartz', 'Sungold'],
    links: ['kestrel-deep', 'thalassa-veil'],
    desc: 'Home to towering hexagonal basalt sanctuaries tuned to the same frequency as Serath’s Obsidian Monolith.',
  },
  {
    id: 'selenite-crown',
    name: 'Selenite Crown',
    spectral: 'A5 · Rose-Silver',
    color: '#ffb8df',
    tintHex: 0xffb8df,
    nebulaHex: '#8c3c72',
    primaryOre: 'quartz',
    x: -0.9, y: 1.55, z: -0.5,
    ly: 248,
    planets: 4,
    economy: 'High · Crystal Optics',
    economyTier: 3,
    conflict: 'Low',
    conflictTier: 1,
    lifeform: 'Peaceful Surveyors',
    choirPath: false,
    resources: ['Lilac Quartz', 'Cyan Beryl'],
    links: ['vespera-prime', 'lyras-loom'],
    desc: 'Crystalline rose-selenite cluster bathed in gentle twilight; ideal for calm orbital asteroid harvesting.',
  },
  {
    id: 'okafor-beacon',
    name: "Okafor's Beacon",
    spectral: 'G1 · Solar Gold',
    color: '#ffe082',
    tintHex: 0xffe082,
    nebulaHex: '#8c7224',
    primaryOre: 'sungold',
    x: 2.65, y: 0.75, z: -0.35,
    ly: 312,
    planets: 3,
    economy: 'High · Relay Logistics',
    economyTier: 3,
    conflict: 'Low',
    conflictTier: 1,
    lifeform: 'Kestrel Fleet Outpost',
    choirPath: false,
    resources: ['Tritium', 'Ferrite', 'Cyan Beryl'],
    links: ['aurelia-drift', 'thalassa-veil'],
    desc: 'Deep-space supply waypoint charted by Commander H. Okafor during the initial Shearwater survey.',
  },
  {
    id: 'eos-rift',
    name: 'Eos Rift',
    spectral: 'B3 · Electric Indigo',
    color: '#9aa8ff',
    tintHex: 0x9aa8ff,
    nebulaHex: '#353e9e',
    primaryOre: 'beryl',
    x: -2.2, y: -0.2, z: -2.4,
    ly: 382,
    planets: 5,
    economy: 'Medium · Ion Harvesting',
    economyTier: 2,
    conflict: 'High',
    conflictTier: 3,
    lifeform: 'Storm-Born Fauna',
    choirPath: false,
    resources: ['Cyan Beryl', 'Sungold', 'Warden Cores'],
    links: ['cinder-verge', 'galactic-core'],
    desc: 'Ionized purple rift shimmering with perpetual crystal storms and dense Tritium-rich belts.',
  },
  {
    id: 'thalassa-veil',
    name: 'Thalassa Veil',
    spectral: 'F2 · Seafoam Mint',
    color: '#7fffe0',
    tintHex: 0x7fffe0,
    nebulaHex: '#1b7a68',
    primaryOre: 'beryl',
    x: 1.85, y: -1.05, z: 2.2,
    ly: 344,
    planets: 6,
    economy: 'Opulent · Bio-Reserves',
    economyTier: 3,
    conflict: 'Low',
    conflictTier: 1,
    lifeform: 'Pelagic Choir',
    choirPath: false,
    resources: ['Cyan Beryl', 'Lilac Quartz', 'Tritium'],
    links: ['obsidian-reach', 'okafor-beacon'],
    desc: 'Oceanic twilight worlds crowned by bioluminescent fungal archipelagos.',
  },
  {
    id: 'galactic-core',
    name: 'Galactic Core Relay',
    spectral: 'Q0 · Singularity Beacon',
    color: '#fff2b2',
    tintHex: 0xfff2b2,
    nebulaHex: '#b38b32',
    primaryOre: 'sungold',
    x: -0.15, y: 1.85, z: -3.75,
    ly: 685,
    planets: 1,
    economy: 'Transcendent · Core Anchor',
    economyTier: 3,
    conflict: 'Low',
    conflictTier: 1,
    lifeform: 'The First Choir',
    choirPath: true,
    resources: ['Sungold', 'Cyan Beryl', 'Lilac Quartz', 'Warden Cores'],
    links: ['choir-nexus', 'eos-rift'],
    desc: 'Radiant core beacon at the heart of the First Choir harmonic network. Every attuned star sings toward this horizon.',
  },
];

export const SYSTEM_BY_ID = Object.fromEntries(STAR_SYSTEMS.map((s) => [s.id, s]));
export const BODY_BY_ID = Object.fromEntries(SYSTEM_BODIES.map((b) => [b.id, b]));

// --- Deployable frontier base tech recipes (re-exported by src/baseBuild.js) ---
export const TECH_RECIPES = {
  beacon: {
    id: 'beacon',
    name: 'Waypoint Beacon',
    category: 'tech',
    note: 'Tall sky-flare marker shown on your compass.',
    cost: { ferrite: 15 },
    color: 0x8ef4ff,
    snap: 'center',
  },
  pylon: {
    id: 'pylon',
    name: 'Solar Shield Pylon',
    category: 'tech',
    note: '16 m dome rapidly recharging shield, jetpack & Exo-Dash.',
    cost: { ferrite: 20, quartz: 15 },
    color: 0x7fffe0,
    snap: 'center',
  },
  miner: {
    id: 'miner',
    name: 'Auto-Harvester Rig',
    category: 'tech',
    note: 'Passively extracts Quartz & Sungold whenever you pass by.',
    cost: { ferrite: 25, beryl: 15 },
    color: 0xffd24a,
    snap: 'center',
  },
  jumppad: {
    id: 'jumppad',
    name: 'Portable Jump-Pad',
    category: 'tech',
    note: 'Launches Exo-Suit, Speeder or Rover skyward anywhere on Serath.',
    cost: { ferrite: 20, sungold: 10 },
    color: 0xff8ad8,
    snap: 'center',
  },
  foundation: {
    id: 'foundation',
    name: 'Hex-Plate Deck',
    category: 'structure',
    note: '4 m walkable frontier deck. Snaps edge-to-edge on a modular grid.',
    cost: { ferrite: 10 },
    color: 0x9bd4e8,
    snap: 'grid',
  },
  wall: {
    id: 'wall',
    name: 'Viewport Bulkhead',
    category: 'structure',
    note: 'Armored cover wall with Moebius glass. Blocks fire & supports wall-running.',
    cost: { ferrite: 10, quartz: 5 },
    color: 0xd8a8e8,
    snap: 'edge',
  },
  ramp: {
    id: 'ramp',
    name: 'Access Ramp',
    category: 'structure',
    note: 'Sloped walkway connecting terrain to elevated decks.',
    cost: { ferrite: 10 },
    color: 0x9bd4e8,
    snap: 'edge',
  },
  roof: {
    id: 'roof',
    name: 'Solar Canopy',
    category: 'structure',
    note: 'Skylight louvered roof that snaps atop bulkheads.',
    cost: { ferrite: 10, beryl: 5 },
    color: 0x7fffe0,
    snap: 'roof',
  },
  hab: {
    id: 'hab',
    name: 'Habitat Dome',
    category: 'structure',
    note: 'Walkable geodesic shelter with warm lantern & shield restoration.',
    cost: { ferrite: 25, quartz: 15, beryl: 10 },
    color: 0xffc88a,
    snap: 'grid',
  },
  turret: {
    id: 'turret',
    name: 'Auto-Pulse Turret',
    category: 'defense',
    note: 'Autonomous defense cannon that tracks & fires at hostiles within 40 m.',
    cost: { ferrite: 20, beryl: 15, sungold: 10 },
    color: 0xff6b7a,
    snap: 'center',
  },
  reactor: {
    id: 'reactor',
    name: 'Crystal Power Conduit',
    category: 'tech',
    note: 'Links to nearby turrets, miners, pylons & habs within 28 m (+50% output).',
    cost: { ferrite: 20, quartz: 15, sungold: 10 },
    color: 0x7ef6ff,
    snap: 'center',
  },
  pad: {
    id: 'pad',
    name: 'Speeder Launch Pad',
    category: 'tech',
    note: 'Refuels & supercharges nearby Speeder Bikes or Rovers.',
    cost: { ferrite: 25, beryl: 10, sungold: 5 },
    color: 0xffd25e,
    snap: 'grid',
  },
  door: {
    id: 'door',
    name: 'Doorway Bulkhead',
    category: 'structure',
    note: 'Auto-sliding armored bulkhead doorway that opens smoothly on approach.',
    cost: { ferrite: 12, quartz: 6 },
    color: 0xb6d6ff,
    snap: 'edge',
  },
  relay: {
    id: 'relay',
    name: 'Power Relay Mast',
    category: 'tech',
    note: 'Chains Crystal Power Conduit energy across multi-hop 28 m spans.',
    cost: { ferrite: 14, quartz: 10 },
    color: 0x64f0ff,
    snap: 'center',
  },
  silo: {
    id: 'silo',
    name: 'Resource Silo',
    category: 'tech',
    note: 'Auto-gathers & stores Quartz and Sungold from linked Harvesters.',
    cost: { ferrite: 22, quartz: 12, beryl: 10 },
    color: 0xffe078,
    snap: 'center',
  },
  teleporter: {
    id: 'teleporter',
    name: 'Harmonic Warp Gate',
    category: 'tech',
    note: 'Walk-up stargate linking your Frontier Base with Kestrel & other gates.',
    cost: { ferrite: 25, beryl: 15, sungold: 15 },
    color: 0xd49bff,
    snap: 'grid',
  },
  geobay: {
    id: 'geobay',
    name: 'Exocraft Geobay',
    category: 'tech',
    note: 'Orbital digistruct pad that supercharges & repairs Rovers and Zephyr-9 speeders.',
    cost: { ferrite: 30, beryl: 14, sungold: 10 },
    color: 0x7ef6ff,
    snap: 'grid',
  },
  scanner: {
    id: 'scanner',
    name: 'Planetary Signal Dish',
    category: 'tech',
    note: 'Powered harmonic array that boosts nearby Harvesters (+25%) & Loot Magnet reach.',
    cost: { ferrite: 18, quartz: 16, sungold: 8 },
    color: 0xffd452,
    snap: 'center',
  },
};

// --- EVA constants (re-exported by src/eva.js) ---
export const TETHER_MAX = 120;
export const HULL_NODE_IDS = ['dorsal', 'prow', 'port', 'keel', 'aft'];

// --- Trophy pedestal position (re-exported by src/trophies.js) ---
export const TROPHY_POS = { x: -5.0, y: 0, z: 7.25 };

// --- Sky Run URL hash matcher ---
export const isSkyRouteHash = (hash) => /^#\/sky(?:\/([^/?#]*))?\/?$/.test(hash);

// --- Last Light save-state constants & loader (re-exported by src/lastLight.js) ---
export const DIALS = [2, 4, 3];
export const STOPS = 5;
const LAST_LIGHT_SIGNAL_CHECKS = [
  (c) => c.gear.has('blaster'),
  (c) => c.milestones.has('vaultbreaker'),
  (c) => c.wreckSalvaged,
  (c) => c.milestones.has('relay'),
  (c) => c.dispatches.has('bellwether'),
];
const LAST_LIGHT_CHANNEL_IDS = ['ground-link', 'orbit-link'];
export function loadDispatches(codex, data = {}) {
  const flags = codex.dispatches;
  const has = (k) => Array.isArray(data.dispatches) && data.dispatches.includes(k);
  codex.dials = DIALS.map((_, i) => {
    const value = data.dials?.[i];
    return Number.isInteger(value) && value >= 0 && value < STOPS ? value : 0;
  });
  if (has('bellwether')) flags.add('bellwether');
  const linkId = LAST_LIGHT_CHANNEL_IDS.find((id) => has(id));
  if (has('last-light') && linkId && LAST_LIGHT_SIGNAL_CHECKS.every((fn) => fn(codex))) {
    flags.add('last-light');
    flags.add(linkId);
    codex.dials = [...DIALS];
  } else if (has('tracking')) flags.add('tracking');
}

// --- Exterior wildlife song metadata (re-exported by src/fauna.js) ---
export const SONGS = [
  { id: 'strider', name: 'Strider', part: 'the low call', hint: 'The giants walk the plains north-west of the outpost. Get within 45 m.' },
  { id: 'skyray', name: 'Skyray', part: 'the melody', hint: 'The flock loops over the plains. Look up, or jet closer.' },
  { id: 'glimmer', name: 'Glimmer', part: 'the rhythm', hint: 'They hide in the meadows and flee from running feet. Walk, then stand still.' },
];

// --- Frontier wonder sites & exclusions (re-exported by src/geysers.js) ---
export const GEYSER_SITES = [
  { id: 'geyser-apron', name: 'Apron Rim Vent', x: -28, z: -76 },
  { id: 'geyser-camp', name: 'Camp 04 Thermal Vent', x: 54, z: -172 },
  { id: 'geyser-west', name: 'Western Mesa Vent', x: -132, z: -138 },
  { id: 'geyser-vault', name: 'Eastern Vault Updraft', x: 148, z: -142 },
  { id: 'geyser-north', name: 'Northern Rim Geyser', x: 44, z: -268 },
];

export const MONOLITH_SITE = { id: 'monolith', name: 'Obsidian Monolith', x: 112, z: -238, r: 4.5 };
export const OBSERVATORY_SITE = { id: 'observatory', name: 'Sunken Observatory', x: -154, z: 48, r: 6.2 };

// --- Split-Fiction-inspired Harmonic Phase Rift Portals on Serath ---
export const PHASE_RIFT_SITES = Object.freeze([
  {
    id: 'rift-solar',
    name: 'Solar Rift · Mesa Overlook',
    shortName: 'Solar Rift',
    polarity: 'solar',
    color: '#ffcf66',
    hex: 0xffcf66,
    accentHex: 0xff864c,
    x: 88,
    z: -56,
    r: 4.2,
    yaw: -0.65,
    course: [
      [14, 4.2, -16, 'solar'],
      [26, 7.6, -30, 'void'],
      [10, 9.2, -46, 'solar'],
      [-10, 6.8, -36, 'void'],
      [-2, 4.6, -14, 'solar'],
    ],
  },
  {
    id: 'rift-cryo',
    name: 'Cryo Rift · Western Basin',
    shortName: 'Cryo Rift',
    polarity: 'cryo',
    color: '#7ef6ff',
    hex: 0x7ef6ff,
    accentHex: 0xd4a6ff,
    x: -82,
    z: -34,
    r: 4.2,
    yaw: 0.72,
    course: [
      [-15, 4.0, -14, 'void'],
      [-28, 7.4, -26, 'solar'],
      [-14, 9.0, -44, 'void'],
      [8, 6.5, -34, 'solar'],
      [2, 4.4, -14, 'void'],
    ],
  },
  {
    id: 'rift-void',
    name: 'Void Rift · Canyon Verge',
    shortName: 'Void Rift',
    polarity: 'void',
    color: '#d49bff',
    hex: 0xd49bff,
    accentHex: 0x7ef6ff,
    x: 12,
    z: -242,
    r: 4.2,
    yaw: 0.25,
    course: [
      [-16, 4.6, 14, 'void'],
      [-26, 8.2, 30, 'solar'],
      [-8, 9.8, 44, 'void'],
      [14, 7.2, 32, 'solar'],
      [4, 4.8, 12, 'void'],
    ],
  },
]);

// --- Borderlands 4 / Split-Fiction-inspired Harmonic Sky-Rail Lines on Serath ---
export const SKY_RAIL_LINES = Object.freeze([
  {
    id: 'rail-grove',
    name: 'Emerald Grove Sky-Rail',
    shortName: 'EMERALD GROVE LINE',
    route: 'Kestrel Apron ↔ Fungal Grove ↔ Observatory',
    color: '#7fffe0',
    hex: 0x7fffe0,
    accentHex: 0x8ef4ff,
    anchors: [
      [-36, -42, 6.2],
      [-68, -74, 11.5],
      [-106, -90, 12.8],
      [-132, -26, 10.5],
      [-142, 34, 6.4],
    ],
  },
  {
    id: 'rail-albatross',
    name: 'Albatross Salvage Sky-Rail',
    shortName: 'ALBATROSS LINE',
    route: 'Kestrel Ridge ↔ Albatross Wreck ↔ Monolith Approach',
    color: '#ffd266',
    hex: 0xffd266,
    accentHex: 0xff8a4c,
    anchors: [
      [38, -32, 6.2],
      [74, -76, 10.8],
      [102, -106, 12.2],
      [86, -158, 11.4],
      [96, -216, 6.6],
    ],
  },
  {
    id: 'rail-canyon',
    name: 'Choir Canyon Sky-Rail',
    shortName: 'CHOIR CANYON LINE',
    route: 'Fungal Rim ↔ Resonant Arches ↔ Monolith Vista',
    color: '#d49bff',
    hex: 0xd49bff,
    accentHex: 0x7ef6ff,
    anchors: [
      [-86, -132, 6.4],
      [-58, -172, 12.0],
      [-16, -188, 12.8],
      [42, -176, 11.8],
      [94, -226, 6.6],
    ],
  },
]);

export const SKY_RAIL_PYLON_EXCLUSIONS = SKY_RAIL_LINES.flatMap((line) =>
  line.anchors.map(([x, z], idx) => ({
    name: `${line.id}-p${idx}`,
    x,
    z,
    r: 2.2,
    mesa: 14,
    scatter: 0,
    sage: 8,
  })),
);

// --- No Man's Sky-inspired Floating Harmonic Aether Sky-Islands on Serath ---
export const SKY_ISLAND_SITES = Object.freeze([
  {
    id: 'aether-solar',
    name: 'Solar Crown Isle',
    shortName: 'Solar Crown',
    desc: 'Floating amber basalt sanctuary overlooking Kestrel Outpost and the eastern plains.',
    color: '#ffcf66',
    hex: 0xffcf66,
    accentHex: 0x7ef6ff,
    x: 64,
    z: 18,
    alt: 26,
    deckRadius: 9.0,
    reward: { sungold: 28, beryl: 18, core: 1 },
  },
  {
    id: 'aether-cryo',
    name: 'Cryo Veil Sanctum',
    shortName: 'Cryo Veil',
    desc: 'Glacial crystalline spire suspended above the southern basin and Sunken Observatory.',
    color: '#7ce8ff',
    hex: 0x7ce8ff,
    accentHex: 0xff9ce6,
    x: -118,
    z: 84,
    alt: 30,
    deckRadius: 9.0,
    reward: { beryl: 28, quartz: 22, core: 1 },
  },
  {
    id: 'aether-zenith',
    name: 'Choir Zenith Spire',
    shortName: 'Choir Zenith',
    desc: 'High-altitude violet Choir monolith soaring above Serath\'s central valley approach.',
    color: '#d49bff',
    hex: 0xd49bff,
    accentHex: 0xffd97a,
    x: -6,
    z: -112,
    alt: 34,
    deckRadius: 9.2,
    reward: { sungold: 30, beryl: 24, core: 2 },
  },
]);

export const SKY_ISLAND_EXCLUSIONS = SKY_ISLAND_SITES.map((s) => ({
  name: s.id,
  x: s.x,
  z: s.z,
  r: 5.5,
  mesa: 18,
  scatter: 0,
  sage: 10,
}));

// --- First Choir Resonance Vault Sanctuaries on Serath (3 dual-polarity lock arenas) ---
export const CHOIR_VAULT_SITES = Object.freeze([
  {
    id: 'vault-embers',
    name: 'Vault of Embers',
    shortName: 'Ember Vault',
    desc: 'Southeast Solar-Void First Choir sanctuary sealed by 3 harmonic lock pylons.',
    color: '#ff9a42',
    hex: 0xff9a42,
    accentHex: 0xd49bff,
    x: 158,
    z: 58,
    polarities: ['solar', 'void', 'solar'],
    reward: { sungold: 34, beryl: 20, core: 2 },
  },
  {
    id: 'vault-frost',
    name: 'Vault of Frost',
    shortName: 'Frost Vault',
    desc: 'Southwest Cryo-Arc First Choir sanctuary shimmering across the far badlands.',
    color: '#7ce8ff',
    hex: 0x7ce8ff,
    accentHex: 0x64f0ff,
    x: -220,
    z: 92,
    polarities: ['cryo', 'arc', 'cryo'],
    reward: { beryl: 34, quartz: 24, core: 2 },
  },
  {
    id: 'vault-echoes',
    name: 'Vault of Echoes',
    shortName: 'Echo Vault',
    desc: 'Northern Tri-Harmonic Grand Reliquary harmonizing Solar, Cryo, and Void frequencies.',
    color: '#d49bff',
    hex: 0xd49bff,
    accentHex: 0xffdf7a,
    x: -44,
    z: -262,
    polarities: ['solar', 'cryo', 'void'],
    reward: { sungold: 38, beryl: 28, core: 3 },
  },
]);

export const CHOIR_VAULT_EXCLUSIONS = CHOIR_VAULT_SITES.map((s) => ({
  name: s.id,
  x: s.x,
  z: s.z,
  r: 12.5,
  mesa: 24,
  scatter: 0,
  sage: 16,
}));

// --- Split-Fiction-inspired Vertical Dual-Polarity Phase Sanctuaries on Serath ---
export const PHASE_SANCTUM_SITES = Object.freeze([
  {
    id: 'sanctum-solar',
    name: 'Solaris Spire Sanctum',
    shortName: 'Solaris Spire',
    desc: 'Eastern mesa dual-reality ascent tower alternating Solar and Void hard-light bridges.',
    startPolarity: 'solar',
    color: '#ffcf66',
    hex: 0xffcf66,
    accentHex: 0xd49bff,
    x: 186,
    z: -48,
    reward: { sungold: 36, beryl: 24, core: 2 },
  },
  {
    id: 'sanctum-void',
    name: 'Umbral Cascade Sanctum',
    shortName: 'Umbral Cascade',
    desc: 'Western dusk rim vertical polarity tower suspended over Serath’s outer badlands.',
    startPolarity: 'void',
    color: '#d49bff',
    hex: 0xd49bff,
    accentHex: 0x7ef6ff,
    x: -196,
    z: -124,
    reward: { beryl: 34, quartz: 26, core: 2 },
  },
  {
    id: 'sanctum-equinox',
    name: 'Equinox Crown Sanctum',
    shortName: 'Equinox Crown',
    desc: 'Northern horizon monolith crest testing mid-air Solar/Void polarity switching.',
    startPolarity: 'solar',
    color: '#7fffe0',
    hex: 0x7fffe0,
    accentHex: 0xffcf66,
    x: -128,
    z: -292,
    reward: { sungold: 42, beryl: 28, core: 3 },
  },
]);

const PHASE_SANCTUM_EXCLUSIONS = PHASE_SANCTUM_SITES.map((s) => ({
  name: s.id,
  x: s.x,
  z: s.z,
  r: 13.5,
  mesa: 26,
  scatter: 0,
  sage: 16,
}));

// --- First-Choir Crucible Endless Arena on Serath's Southern Basin ---
export const CRUCIBLE_SITE = Object.freeze({
  id: 'choir-crucible',
  name: 'First-Choir Crucible',
  shortName: 'Choir Crucible',
  desc: 'Sunken circular resonance arena in Serath\'s southern basin for endless roguelike wave trials.',
  color: '#ff9a42',
  hex: 0xff9a42,
  x: 36,
  z: 196,
  r: 22,
});

// Exclusions keep mesas and sage clear without shifting saved crystal indices (scatter: 0).
export const FRONTIER_EXCLUSIONS = [
  ...GEYSER_SITES.map((g) => ({ name: g.id, x: g.x, z: g.z, r: 3.2, mesa: 18, scatter: 0, sage: 10 })),
  { name: MONOLITH_SITE.id, x: MONOLITH_SITE.x, z: MONOLITH_SITE.z, r: MONOLITH_SITE.r, mesa: 24, scatter: 0, sage: 16 },
  { name: OBSERVATORY_SITE.id, x: OBSERVATORY_SITE.x, z: OBSERVATORY_SITE.z, r: OBSERVATORY_SITE.r, mesa: 26, scatter: 0, sage: 18 },
  ...PHASE_RIFT_SITES.map((p) => ({ name: p.id, x: p.x, z: p.z, r: p.r, mesa: 18, scatter: 0, sage: 12 })),
  ...SKY_RAIL_PYLON_EXCLUSIONS,
  ...SKY_ISLAND_EXCLUSIONS,
  ...CHOIR_VAULT_EXCLUSIONS,
  ...PHASE_SANCTUM_EXCLUSIONS,
  { name: CRUCIBLE_SITE.id, x: CRUCIBLE_SITE.x, z: CRUCIBLE_SITE.z, r: CRUCIBLE_SITE.r, mesa: 30, scatter: 0, sage: 22 },
];

// --- Surface biome site coordinates (used by src/biomes.js and core HUD/waypoints) ---
export const BIOME_SITES = {
  fungal: { x: -96, z: -96, name: 'Bioluminescent Fungal Grove' },
  freighter: { x: 112, z: -116, name: 'KSS Albatross Wreck' },
  arches: [
    { x: -30, z: -194, yaw: 0.25, scale: 1.12 },
    { x: 54, z: -162, yaw: -0.42, scale: 0.96 },
    { x: -72, z: -168, yaw: 0.68, scale: 0.88 },
  ],
};

// --- Surface launch pad geometry (re-exported by src/outside.js) ---
export const PAD = { x: -4, z: -33, top: -2.25, r: 9 };

// --- Playable crystal harmonic synthesizer channels (re-exported by src/toys.js) ---
export const SYNTH_CHANNELS = [
  { idx: 0, key: '1', hz: 349.23, label: '349 Hz', name: 'Rose Selenite', color: '#ff9bc8' },
  { idx: 1, key: '2', hz: 412.0, label: '412 Hz', name: 'Lilac Quartz', color: '#d4a6ff' },
  { idx: 2, key: '3', hz: 528.0, label: '528 Hz', name: 'Cyan Beryl', color: '#7fe3c8' },
  { idx: 3, key: '4', hz: 659.25, label: '659 Hz', name: 'Fulgurite', color: '#8ef4ff' },
  { idx: 4, key: '5', hz: 784.0, label: '784 Hz', name: 'Choir Spire', color: '#f5d27a' },
];

// --- PIP-1 Field Wingman protocols (shared cleanly by codex, packView & wingman without Three.js) ---
export const WINGMAN_MODES = Object.freeze({
  overwatch: {
    id: 'overwatch',
    name: 'OVERWATCH',
    short: 'Auto-tags hostiles & fires interrupting Arc zaps',
    color: '#7ef6ff',
    hex: 0x7ef6ff,
  },
  aegis: {
    id: 'aegis',
    name: 'AEGIS PULSE',
    short: 'Emergency +30 Shield beam (<45%) & +15% passive regen',
    color: '#7fffe0',
    hex: 0x7fffe0,
  },
  tractor: {
    id: 'tractor',
    name: 'TRACTOR HARVEST',
    short: '2.5× salvage orb pull radius & +4/s Suit RAM regen',
    color: '#ffd97a',
    hex: 0xffd97a,
  },
  echo: {
    id: 'echo',
    name: 'HARMONIC ECHO',
    short: 'Mirrors crits, lances & melee in opposite polarity to trigger reactions',
    color: '#f29eff',
    hex: 0xf29eff,
  },
  standby: {
    id: 'standby',
    name: 'STANDBY',
    short: 'Docked at Kestrel Outpost',
    color: '#b4a8c8',
    hex: 0xb4a8c8,
  },
});

export const WINGMAN_MODE_IDS = Object.freeze(['overwatch', 'aegis', 'tractor', 'echo', 'standby']);

export function normalizeWingmanMode(id) {
  return Object.hasOwn(WINGMAN_MODES, id) ? id : 'overwatch';
}

// --- Exo-Suit Action Skills (shared by codex, actionSkills, packView & pilot without Three.js) ---
export const ACTION_SKILLS = Object.freeze({
  supernova: {
    id: 'supernova',
    branch: 'vanguard',
    name: 'SOLAR SUPERNOVA',
    shortName: 'SUPERNOVA',
    color: '#ff9a42',
    hex: 0xff9a42,
    short: '18 m Solar shockwave · breaks Aegis · triggers reactions · +50% Shield',
  },
  sandevistan: {
    id: 'sandevistan',
    branch: 'surveyor',
    name: 'CHRONO OVERDRIVE',
    shortName: 'CHRONO',
    color: '#7ef6ff',
    hex: 0x7ef6ff,
    short: '6.5 s time-dilation · zero blaster heat · 3× dash/jet refill · +50% crit',
  },
  singularity: {
    id: 'singularity',
    branch: 'resonator',
    name: 'CHOIR SINGULARITY',
    shortName: 'SINGULARITY',
    color: '#d49bff',
    hex: 0xd49bff,
    short: '5 s graviton well · pulls & tags foes · Void/Arc pulses · +45 Suit RAM',
  },
});

export const ACTION_SKILL_IDS = Object.freeze(['supernova', 'sandevistan', 'singularity']);

export function normalizeActionSkill(id) {
  return Object.hasOwn(ACTION_SKILLS, id) ? id : 'supernova';
}

// --- Rotating Frontier Contracts & Bounties (shared by codex, bounties & ui) ---
export const BOUNTY_SLOTS = Object.freeze(['combat', 'mobility', 'frontier']);

export const BOUNTY_SPECS = Object.freeze([
  {
    id: 'elemental_chain', slot: 'combat', discipline: 'VANGUARD', event: 'reaction', goal: 2,
    title: 'Elemental Alchemist', desc: 'Trigger 2 elemental reactions (Thermal, Superconduct, Singularity, or Overload).',
    color: '#ff8a3d', reward: { beryl: 20, sungold: 15, core: 1 },
  },
  {
    id: 'visor_breach', slot: 'combat', discipline: 'NETRUNNER', event: 'breach', goal: 2,
    title: 'Neural Breach Specialist', desc: 'Upload 2 Visor Quickhacks into locked hostiles or plasma barrels.',
    color: '#7ef6ff', reward: { quartz: 20, sungold: 15, core: 1 },
  },
  {
    id: 'action_surge', slot: 'combat', discipline: 'OVERDRIVE', event: 'actionSkill', goal: 1,
    title: 'Apex Action Surge', desc: 'Unleash your Exo-Suit Action Skill in the field.',
    color: '#ffcf66', reward: { ferrite: 25, sungold: 15, cell: 1 },
  },
  {
    id: 'hostile_sweep', slot: 'combat', discipline: 'VANGUARD', event: 'hostileKill', goal: 3,
    title: 'Frontier Warden Hunt', desc: 'Neutralize 3 Vault Wardens or Frontier Raiders on Serath.',
    color: '#ff7a6a', reward: { sungold: 25, core: 1 },
  },
  {
    id: 'parkour_flow', slot: 'mobility', discipline: 'SURVEYOR', event: 'flow', goal: 3,
    title: 'Kinetic Parkour Flow', desc: 'Build 3 Parkour Flow chains or launch off Prism Thermal Geysers.',
    color: '#7ef6ff', reward: { ferrite: 25, beryl: 20 },
  },
  {
    id: 'arch_boost', slot: 'mobility', discipline: 'VELOCITY', event: 'archBoost', goal: 2,
    title: 'Choir Slipstream', desc: 'Boost through 2 First Choir Arches or drift-slingshot Zephyr-9.',
    color: '#9cf6ff', reward: { quartz: 20, sungold: 20 },
  },
  {
    id: 'phase_runner', slot: 'mobility', discipline: 'RIFT RUNNER', event: 'riftShard', goal: 5,
    title: 'Phase Rift Cascade', desc: 'Collect 5 Split-Polarity Shards during any Phase Rift Trial.',
    color: '#d49bff', reward: { beryl: 25, sungold: 20, core: 1 },
  },
  {
    id: 'storm_salvage', slot: 'frontier', discipline: 'SALVAGE', event: 'worldEvent', goal: 1,
    title: 'Frontier Drop Salvage', desc: 'Shatter a Storm Geode, Arc Spire, or claim an Orbital Crash Pod.',
    color: '#ffd24a', reward: { quartz: 20, sungold: 20, core: 1 },
  },
  {
    id: 'field_mining', slot: 'frontier', discipline: 'PROSPECTOR', event: 'mine', goal: 25,
    title: 'Resonant Prospector', desc: 'Extract 25 mineral units with your Mining Beam.',
    color: '#ffa6e6', reward: { ferrite: 25, sungold: 15 },
  },
  {
    id: 'base_ops', slot: 'frontier', discipline: 'ARCHITECT', event: 'baseDeploy', goal: 2,
    title: 'Outpost Architect', desc: 'Deploy 2 modular frontier base structures or tech rigs.',
    color: '#7fffe0', reward: { ferrite: 30, quartz: 20 },
  },
  {
    id: 'belt_aces', slot: 'frontier', discipline: 'STARBOUND', event: 'spaceKill', goal: 2,
    title: 'Orbital Interceptor', desc: 'Destroy 2 Orbital Raiders, Deep-Space units, or proximity mines.',
    color: '#ff6f80', reward: { sungold: 25, core: 1, patch: 1 },
  },
  {
    id: 'belt_ore', slot: 'frontier', discipline: 'STARBOUND', event: 'asteroidCrack', goal: 2,
    title: 'Belt Asteroid Cracker', desc: 'Fracture 2 crystalline ore asteroids in orbit or deep space.',
    color: '#9df3ff', reward: { beryl: 25, sungold: 20 },
  },
]);

export const BOUNTY_BY_ID = Object.freeze(Object.fromEntries(BOUNTY_SPECS.map((b) => [b.id, b])));

// --- Meadow Glimmer Companion metadata & state sanitizer (pure, shared by codex & companions) ---
export const COMPANION_VARIANTS = Object.freeze([
  Object.freeze({ id: 'amber', name: 'Meadow Spark', body: 0xffc86b, glow: 0xffe488, ear: 0xff9a42 }),
  Object.freeze({ id: 'cyan', name: 'Stillwater Wisp', body: 0x8ef4ff, glow: 0x7fffe0, ear: 0x58c4e8 }),
  Object.freeze({ id: 'violet', name: 'Choir Echo', body: 0xd9a8ff, glow: 0xf4c8ff, ear: 0x9b72d6 }),
]);

export const COMPANION_VARIANT_IDS = Object.freeze(COMPANION_VARIANTS.map((v) => v.id));
export const COMPANION_BY_ID = Object.freeze(Object.fromEntries(COMPANION_VARIANTS.map((v) => [v.id, v])));

export function readCompanion(raw) {
  const bonded = Boolean(raw?.bonded);
  const summoned = bonded ? (raw?.summoned !== false) : false;
  const variant = typeof raw?.variant === 'string' && Object.hasOwn(COMPANION_BY_ID, raw.variant)
    ? raw.variant
    : 'amber';
  const pets = Number.isInteger(raw?.pets) && raw.pets >= 0 ? raw.pets : 0;
  return { bonded, summoned, variant, pets };
}
