// No Man's Sky-inspired Interactive 3D Universe / Galaxy Map & Serath System Orrery.
// Features volumetric 3D nebula clouds, holographic reference plane with elevation
// stems, 3D sunlit planets with wrapped ring systems, BFS multi-hop hyperlane
// route planner with animated jump pulses, smooth camera focus damping, hover
// telemetry, discovery tracking, and Pulse-Jump / Interstellar Hyper-Warp.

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
    this._drag = null;
    this._motionQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
    this.reducedMotion = Boolean(this._motionQuery?.matches);
    this._onMotionChange = (e) => {
      this.reducedMotion = Boolean(e?.matches);
      if (this.reducedMotion) this._snapCamera();
    };
    if (this._motionQuery) {
      if (typeof this._motionQuery.addEventListener === 'function') {
        this._motionQuery.addEventListener('change', this._onMotionChange);
      } else if (typeof this._motionQuery.addListener === 'function') {
        this._motionQuery.addListener(this._onMotionChange);
      }
    }

    // 260 spiral-arm + deep-cosmos parallax background stars
    this._bgStars = Array.from({ length: 260 }, (_, i) => {
      if (i < 130) {
        // Subtle galactic spiral plane dust
        const arm = i % 2;
        const frac = (i / 130);
        const angle = frac * Math.PI * 3.4 + arm * Math.PI + ((i * 17) % 10) * 0.08;
        const rad = 0.6 + frac * 4.4;
        const y = (((i * 29) % 100) / 100 - 0.5) * (0.9 - frac * 0.45);
        return {
          x: Math.cos(angle) * rad,
          y,
          z: Math.sin(angle) * rad,
          s: 0.75 + (i % 3) * 0.45,
          alpha: 0.18 + (i % 5) * 0.09,
          tint: i % 4 === 0 ? '255,214,150' : i % 3 === 0 ? '150,242,255' : '225,210,255',
        };
      }
      const a = i * 2.39996;
      const z = ((i * 37) % 200) / 100 - 1;
      const r = Math.sqrt(Math.max(0.01, 1 - z * z));
      return {
        x: Math.cos(a) * r * 5.6,
        y: z * 4.8,
        z: Math.sin(a) * r * 5.6,
        s: 0.65 + (i % 3) * 0.4,
        alpha: 0.22 + (i % 5) * 0.1,
        tint: '225,232,255',
      };
    });

    if (canvas) this._bindInput(canvas);
  }

  _bindInput(canvas) {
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
      } else {
        const hit = this._hitTest(px, py);
        this.hoveredId = hit?.id || null;
        canvas.style.cursor = hit ? 'pointer' : 'grab';
      }
    });
    canvas.addEventListener('pointerleave', () => {
      this.hoveredId = null;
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
    if (this.reducedMotion) this._snapCamera();
  }

  resetCamera() {
    this._targetYaw = this.view === 'galaxy' ? 0.48 : 0.42;
    this._targetPitch = this.view === 'galaxy' ? 0.36 : 0.54;
    this._targetZoom = this.view === 'galaxy' ? 0.56 : 0.92;
    this._targetFocus = { x: 0, y: 0, z: 0 };
    if (this.reducedMotion) this._snapCamera();
  }

  markVisited(systemId) {
    if (SYSTEM_BY_ID[systemId]) this.visitedSystems.add(systemId);
  }

  getRoute(toId = this.selectedId) {
    return computeHyperRoute(this.currentSystemId, toId);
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
    this.selectedId = view === 'system'
      ? 'prism-belt'
      : (this.currentSystemId === 'solis-iv' ? 'vespera-prime' : 'solis-iv');
    this.resetCamera();
    this._focusSelected();
    this.onSelect?.(this.getSelected());
  }

  setFilter(filter) {
    if (!GALAXY_FILTERS.includes(filter)) return;
    this.filter = filter;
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
    this._focusSelected();
    this.onSelect?.(this.getSelected());
    return true;
  }

  cycleSelection(dir = 1) {
    const list = this.view === 'system'
      ? SYSTEM_BODIES
      : STAR_SYSTEMS.filter((s) => this.matchesFilter(s));
    if (!list.length) return null;
    const idx = list.findIndex((o) => o.id === this.selectedId);
    const next = list[(idx + dir + list.length) % list.length];
    this.selectedId = next.id;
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
      this._focusSelected();
      this.onSelect?.(this.getSelected());
      return best.id;
    }
    return null;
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
    if (this._motionQuery) this.reducedMotion = Boolean(this._motionQuery.matches);
    if (this.reducedMotion) {
      this._snapCamera();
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
    }

    if (!this.canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = this.canvas.clientWidth || 720;
    const h = this.canvas.clientHeight || 420;
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);

    // Deep space backdrop
    const bg = ctx.createRadialGradient(w * 0.5, h * 0.45, 20, w * 0.5, h * 0.5, Math.max(w, h) * 0.75);
    bg.addColorStop(0, this.view === 'galaxy' ? 'rgba(34, 20, 66, 1)' : 'rgba(24, 18, 48, 1)');
    bg.addColorStop(0.55, 'rgba(10, 9, 20, 1)');
    bg.addColorStop(1, 'rgba(4, 4, 10, 1)');
    ctx.fillStyle = bg;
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
      ctx.fillStyle = `rgba(${st.tint}, ${st.alpha})`;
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

  _drawSmartLabel(ctx, placed, text, x, y, w, h, { font, color }) {
    ctx.font = font;
    const tw = ctx.measureText(text).width + 8;
    const th = 13;
    let lx = Math.max(tw * 0.5 + 8, Math.min(w - tw * 0.5 - 8, x));
    let ly = Math.max(32, Math.min(h - 26, y));
    for (let attempt = 0; attempt < 4; attempt++) {
      const hit = placed.find((b) => Math.abs(b.x - lx) < (b.w + tw) * 0.5 && Math.abs(b.y - ly) < th);
      if (!hit) break;
      ly = ly <= hit.y ? ly - th : ly + th;
      ly = Math.max(32, Math.min(h - 26, ly));
    }
    placed.push({ x: lx, y: ly, w: tw });
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.fillText(text, lx, ly);
  }

  _renderSystem(ctx, w, h, scale, shipPos) {
    this._drawReferenceGrid(ctx, w, h, scale, [0.75, 1.35, 1.85], null);
    const placedLabels = [];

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

      // Crisp non-overlapping label
      this._drawSmartLabel(ctx, placedLabels, b.name.toUpperCase(), proj.x, proj.y + r + 18, w, h, {
        font: selected ? '700 11px ui-monospace, monospace' : '600 10px ui-monospace, monospace',
        color: selected ? '#8ef4ff' : hovered ? '#ffe082' : 'rgba(235, 232, 246, 0.88)',
      });
    }

    // The local orrery is always a chart of Serath.
    if (this.currentSystemId !== 'solis-iv') return;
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
    ctx.font = '700 8px ui-monospace, monospace';
    ctx.fillStyle = '#ffe082';
    ctx.textAlign = 'center';
    ctx.fillText('YOU', sp.x, sp.y - 10);
    ctx.restore();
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
    const stars = [...projMap.values()].sort((a, c) => c.proj.z - a.proj.z);
    const placedLabels = [];

    for (const { s, proj, foot } of stars) {
      const match = this.matchesFilter(s);
      const selected = s.id === this.selectedId;
      const hovered = s.id === this.hoveredId;
      const here = s.id === this.currentSystemId;
      const visited = this.visitedSystems.has(s.id);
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

      if (match || selected || here || onRoute) {
        const prefix = here ? '★ ' : visited ? '✓ ' : '';
        this._drawSmartLabel(ctx, placedLabels, `${prefix}${s.name.toUpperCase()}`, proj.x, proj.y + r + 16, w, h, {
          font: selected || here ? '700 10px ui-monospace, monospace' : '500 9px ui-monospace, monospace',
          color: selected ? '#8ef4ff' : here ? '#ffe082' : hovered ? '#ffe082' : 'rgba(235, 232, 246, 0.84)',
        });
      }
      ctx.globalAlpha = 1;
    }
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
        ctx.font = '600 10px ui-monospace, monospace';
        const tw = ctx.measureText(txt).width + 16;
        const bx = Math.max(10, Math.min(w - tw - 10, p.x - tw * 0.5));
        const by = Math.max(30, p.y - p.r - 32);
        ctx.fillStyle = 'rgba(10, 11, 24, 0.88)';
        ctx.strokeStyle = 'rgba(255, 224, 130, 0.6)';
        ctx.lineWidth = 1;
        ctx.fillRect(bx, by, tw, 20);
        ctx.strokeRect(bx, by, tw, 20);
        ctx.fillStyle = '#ffe082';
        ctx.textAlign = 'left';
        ctx.fillText(txt, bx + 8, by + 13);
      }
    }
    ctx.restore();
  }
}
