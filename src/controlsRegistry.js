// Single source of truth for SoliStation controls, canonical menu labels,
// and input-aware hint strings. Pure and DOM-free so Node tests import it directly.
import { PAD_GLYPHS, padFlightGalaxyLabel } from './gamepad.js';

export const MENU_LABELS = Object.freeze({
  commandHub: 'Command Hub',
  skillsHub: 'Skills Hub',
  galaxyMap: 'Galaxy Map',
  surveyMap: 'Survey Map',
  fieldPack: 'Field Pack',
  codex: 'Field Survey Codex',
  missionTracker: 'Mission Tracker',
  crystalSynth: 'Crystal Harmonic Synth',
  photoMode: 'Photo Mode',
  outsideView: 'Outside View',
  missionHelp: 'Mission Help & Hints',
  pauseMenu: 'Pause Menu',
});

export const INPUT_MODES = Object.freeze([
  { id: 'keyboard', label: 'KEYBOARD & MOUSE' },
  { id: 'controller', label: 'CONTROLLER' },
  { id: 'touch', label: 'TOUCH' },
]);

const flightGalaxyControl = (_glyphs, profile) => `${padFlightGalaxyLabel(profile)} in flight`;

const padGlyphs = (profile = 'xbox') => PAD_GLYPHS[profile] || PAD_GLYPHS.xbox;
const starcatchChord = (g) => `Hold ${g.LT} + ${g.LB} (outdoors)`;

// Canonical registry of every active control in SoliStation.
// Each entry has a unique id, category ('foot' | 'vehicles' | 'menus'),
// guideKeys (active keyboard tokens verified against docs/GUIDE.md),
// and representations for Menu/Pause table, Mission Help, and Command Hub cards.
export const CONTROL_ENTRIES = Object.freeze([
  // --- ON FOOT ---
  {
    id: 'move-sprint',
    category: 'foot',
    action: 'Move / Sprint',
    guideKeys: ['W', 'A', 'S', 'D', 'Shift'],
    menu: {
      action: 'Move · sprint',
      keyboard: 'W A S D · Shift',
      gamepad: (g) => `Left stick · ${g.L3}`,
      touch: 'Push left thumb further',
    },
    help: {
      keyboard: ['W A S D', 'Move / Drive / Thrust'],
      touch: ['Left thumb', 'Move / Drive / Thrust'],
    },
    hub: {
      keyboard: { action: 'Move / Sprint', keys: ['WASD', '/', 'Shift'] },
      controller: (g) => ({ action: 'Move / Sprint', value: `Left Stick / ${g.L3}` }),
      touch: { action: 'Move / Sprint', value: 'Left thumb / push further' },
    },
  },
  {
    id: 'look-view',
    category: 'foot',
    action: 'Look / Change View',
    guideKeys: ['Arrow keys', 'V'],
    menu: {
      action: 'Look · change view',
      keyboard: 'Mouse or arrows · V',
      gamepad: (g) => `Right stick · ${g.R3}`,
      touch: 'Right thumb · CAM for Shuttle cockpit / chase view',
    },
    help: {
      keyboard: ['Arrows / V', 'Look on Foot & EVA / Change View'],
      touch: ['Right thumb / CAM', 'Look / Aim / Flight Pitch / Shuttle cockpit / chase view'],
    },
    hub: {
      keyboard: { action: 'Look / Change View', keys: ['Arrows', '/', 'V'] },
      controller: (g) => ({ action: 'Look / Change View', value: `Right Stick / ${g.R3}` }),
      touch: { action: 'Look / Aim / Change View', value: 'Right thumb / CAM for Shuttle cockpit / chase view' },
    },
  },
  {
    id: 'jump-jetpack',
    category: 'foot',
    action: 'Jump / Jetpack / Climb',
    guideKeys: ['Space'],
    menu: {
      action: 'Jump · jetpack · climb',
      keyboard: 'Space (hold for jets)',
      gamepad: (g) => `${g.A} (hold for jets)`,
      touch: 'JUMP · UP',
    },
    help: {
      keyboard: ['Space', 'Jump / Jetpack / Lift off / Climb'],
      touch: ['JUMP', 'Jump, then hold to fly with a jetpack'],
    },
    hub: {
      keyboard: { action: 'Jump / Jetpack', keys: ['Space'] },
      controller: (g) => ({ action: 'Jump / Jetpack', value: g.A }),
      touch: { action: 'Jump / Jetpack', value: 'JUMP (hold)' },
    },
  },
  {
    id: 'dash-slide',
    category: 'foot',
    action: 'Parkour: Dash / Slide & Slam',
    guideKeys: ['Z', 'C'],
    menu: {
      action: 'Parkour · dash · slide / slam',
      keyboard: 'Z · C · Space on ledge',
      gamepad: (g) => `${g.RB} · ${g.B} outdoors`,
      touch: 'DASH · SLIDE / SLAM',
    },
    help: {
      keyboard: ['Z / C', 'Exo-Dash / Slide & Slam (wall-run & vault)'],
      touch: ['DASH · SLIDE / SLAM', 'Exo-dash · power slide, ground slam, wall-run & vault'],
    },
    hub: {
      keyboard: { action: 'Parkour / Dash / Slam', keys: ['Z', '/', 'C'] },
      controller: (g) => ({ action: 'Exo-Dash / Slide & Slam', value: `${g.RB} / ${g.B}` }),
      touch: { action: 'Parkour / Dash / Slam', value: 'DASH · SLIDE / SLAM' },
    },
  },
  {
    id: 'speeder-summon',
    category: 'vehicles',
    action: 'Summon Zephyr-9 Speeder',
    guideKeys: ['6'],
    menu: {
      action: 'Summon Zephyr-9 speeder',
      keyboard: '6 (outdoors)',
      gamepad: (g) => `Hold ${g.LT} + ↓ (outdoors)`,
      touch: 'BIKE',
    },
    help: null,
    hub: {
      keyboard: { action: 'Summon Speeder', keys: ['6'] },
      controller: (g) => ({ action: 'Summon Speeder', value: `Hold ${g.LT} + ↓ (outdoors)` }),
      touch: { action: 'Summon Speeder', value: 'BIKE' },
    },
  },
  {
    id: 'tools-select',
    category: 'foot',
    action: 'Draw or Holster Tool',
    guideKeys: ['1', '2', '3'],
    menu: {
      action: 'Draw or holster tool',
      keyboard: '1 · 2 · 3 · wheel',
      gamepad: (g) => `${g.Y} outdoors · ${g.B} indoors`,
      touch: 'Tool icons',
    },
    help: {
      keyboard: ['1 2 3', 'Mining Beam / Blaster / Grapple'],
      touch: ['Tool icons', 'Mining Beam / Blaster / Grapple'],
    },
    hub: {
      keyboard: { action: 'Tools', keys: ['1', '2', '3'] },
      controller: (g) => ({ action: 'Cycle Tool / Interact', value: `${g.Y} / ${g.X}` }),
      touch: { action: 'Tools', value: 'Tool icons' },
    },
  },
  {
    id: 'frame-swap',
    category: 'foot',
    action: 'Swap Blaster Frame',
    guideKeys: ['[', ']'],
    menu: null, // compact menu shares the grenade row
    help: {
      keyboard: ['[ ]', 'Cycle frames · hold either + 1–8 or wheel to choose'],
      touch: ['FRAME', 'Cycle blaster frames, then tap one to equip'],
    },
    hub: {
      keyboard: { action: 'Swap Blaster Frame', keys: ['[', ']', 'hold + 1–8'] },
      controller: (g) => ({ action: 'Swap Blaster Frame', value: `${g.LT} + ← / →` }),
      touch: { action: 'Swap Blaster Frame', value: 'FRAME · tap a frame' },
    },
  },
  {
    id: 'tool-vent',
    category: 'foot',
    action: 'Vent Hot Tool / Cycle',
    guideKeys: ['R'],
    menu: {
      action: 'Vent hot tool / cycle',
      keyboard: 'R',
      gamepad: (g) => `${g.Y} outdoors`,
      touch: 'VENT (when hot) · Tool icons',
    },
    help: {
      touch: ['VENT', 'Vent a hot tool to cool & overclock'],
    },
    hub: null,
  },
  {
    id: 'tool-use-visor',
    category: 'foot',
    action: 'Use Tool / Aim & Visor',
    guideKeys: ['X', '4'],
    menu: {
      action: 'Use tool · aim / visor',
      keyboard: 'Left mouse or X · right mouse, 4, or Alt',
      gamepad: (g) => `${g.RT} · ${g.LT}`,
      touch: 'MINE · FIRE · HOOK · VISOR',
    },
    help: {
      keyboard: ['LMB · X / RMB · 4 · Alt', 'Use Held Tool / Analysis Visor & Aim'],
      touch: ['MINE · FIRE · HOOK · VISOR', 'Use Held Tool · Rover turret · Starship cannons (BEAM when mining) · VISOR scans outdoors'],
    },
    hub: {
      keyboard: { action: 'Use Tool / Visor', keys: ['LMB', 'X', '/', 'RMB', '4', 'Alt'] },
      controller: (g) => ({ action: 'Use Tool / Visor', value: `${g.RT} / ${g.LT}` }),
      touch: { action: 'Use Tool / Visor', value: 'MINE · FIRE · HOOK · VISOR' },
    },
  },
  {
    id: 'interact-radar',
    category: 'foot',
    action: 'Interact / Radar Pulse',
    guideKeys: ['E', 'Q'],
    menu: {
      action: 'Interact · scan · rover · arcade',
      keyboard: 'E',
      gamepad: (g) => g.X,
      touch: 'Tap it, or the blue button',
    },
    help: {
      keyboard: ['E / Q', 'Interact & Scan / Radar Pulse'],
      touch: ['Tap · Action', 'Use, scan, or board the targeted object'],
    },
    hub: {
      keyboard: { action: 'Interact / Radar', keys: ['E', '/', 'Q'] },
      controller: (g) => ({ action: 'Radar Pulse', value: g.LB }),
      touch: { action: 'Interact / Radar', value: 'Tap target / PING' },
    },
  },
  {
    id: 'radar-pulse',
    category: 'foot',
    action: 'Radar Pulse',
    guideKeys: ['Q'],
    menu: {
      action: 'Radar pulse',
      keyboard: 'Q',
      gamepad: (g) => g.LB,
      touch: 'PING',
    },
    help: {
      touch: ['PING', 'Radar Pulse (ping crystals)'],
    },
    hub: null,
  },
  {
    id: 'starcatch',
    category: 'foot',
    action: 'Starcatch / Grenade',
    guideKeys: ['G'],
    menu: {
      action: 'Starcatch · grenade · frame swap',
      keyboard: 'G · [ ] or hold + 1–8',
      gamepad: (g) => `${g.R3} at a comet head · ${starcatchChord(g)} for Starcatch / grenade · ${g.LT} + ←/→ frames`,
      touch: 'STARCATCH · FRAG · FRAME',
    },
    help: null,
    hub: {
      controller: (g) => ({ action: 'Starcatch / Grenade', value: starcatchChord(g) }),
      touch: { action: 'Transit / Starcatch', value: 'TRANSIT · STARCATCH' },
    },
  },
  {
    id: 'build-mode',
    category: 'foot',
    action: '3D Base Build Mode',
    guideKeys: ['5'],
    menu: {
      action: '3D base build mode',
      keyboard: '5 (outdoors)',
      gamepad: () => 'Field Pack → Deploy',
      touch: 'BUILD',
    },
    help: null,
    hub: {
      keyboard: { action: '3D Build Mode', keys: ['5'] },
      touch: { action: '3D Build Mode', value: 'BUILD' },
    },
  },
  {
    id: 'transit-lamp',
    category: 'foot',
    action: 'Transit / EVA Lamp',
    guideKeys: ['T', 'L'],
    menu: {
      action: 'Transit · EVA lamp',
      keyboard: 'T · L',
      gamepad: (g) => `${g.RB} on pad or in EVA`,
      touch: 'TRANSIT · LAMP',
    },
    help: {
      keyboard: ['T / L', 'Orbital Transit Pad / Lights & Lamp'],
    },
    hub: {
      touch: { action: 'EVA Helmet Lamp', value: 'LAMP' },
    },
  },

  // --- VEHICLES & SHUTTLE ---
  {
    id: 'rover-drive-boost',
    category: 'vehicles',
    action: 'Rover Drive / Boost',
    guideKeys: ['W', 'S', 'Shift'],
    menu: {
      action: 'Rover drive / turbo · reverse',
      keyboard: 'W / Shift · S',
      gamepad: (g) => `${g.RT} / full pull · ${g.LT}`,
      touch: 'Push left thumb further',
    },
    help: {
      keyboard: ['Shift', 'Sprint / Rover Boost / Ship & EVA Descend'],
      touch: ['Left thumb, further', 'Run / Rover Boost'],
    },
    hub: {
      keyboard: { action: 'Rover Drive / Boost', keys: ['W', '/', 'Shift'] },
      controller: (g) => ({ action: 'Rover Drive / Reverse', value: `${g.RT} / ${g.LT}` }),
      touch: { action: 'Rover Drive / Boost', value: 'Left thumb / push further' },
    },
  },
  {
    id: 'rover-drift-lights',
    category: 'vehicles',
    action: 'Rover Drift / Lights',
    guideKeys: ['X', 'L'],
    menu: {
      action: 'Rover drift · turret · lights',
      keyboard: 'X · mouse or 1 · L',
      gamepad: (g) => `${g.B} · ${g.RB} · ${g.Y}`,
      touch: 'DRIFT · FIRE · LIGHTS',
    },
    help: {
      touch: ['DRIFT · LIGHTS', 'Rover powerslide drift & headlights'],
    },
    hub: {
      keyboard: { action: 'Rover Drift / Lights', keys: ['X', '/', 'L'] },
      controller: (g) => ({ action: 'Rover Drift / Turret / Lights', value: `${g.B} / ${g.RB} / ${g.Y}` }),
      touch: { action: 'Rover Drift / Lights', value: 'DRIFT · LIGHTS' },
    },
  },
  {
    id: 'ship-climb-descend',
    category: 'vehicles',
    action: 'Ship Climb / Descend',
    guideKeys: ['Space', 'Shift'],
    menu: {
      action: 'Fly · descend · brake',
      keyboard: 'W A S D · Shift · X',
      gamepad: (g) => `Left stick · ↓ · ${g.LT}`,
      touch: 'Left thumb · DOWN',
    },
    help: {
      touch: ['UP / DOWN', 'Lift off / Climb / Descend'],
    },
    hub: {
      keyboard: { action: 'Ship Climb / Descend', keys: ['Space', '/', 'Shift'] },
      controller: (g) => ({ action: 'Ship Climb / Descend', value: `${g.A} / ↓` }),
      touch: { action: 'Ship Climb / Descend', value: 'UP / DOWN' },
    },
  },
  {
    id: 'ship-hover-brake',
    category: 'vehicles',
    action: 'Ship Hover-Brake',
    guideKeys: ['X'],
    menu: null,
    help: {
      keyboard: ['↑ ↓ / X', 'Flight Pitch / Hover-Brake'],
    },
    hub: {
      keyboard: { action: 'Ship Hover-Brake', keys: ['X'] },
      controller: (g) => ({ action: 'Ship Hover-Brake', value: g.LT }),
      touch: { action: 'Ship Thrust / Aim', value: 'Left thumb / Right thumb' },
    },
  },
  {
    id: 'ship-weapons-swap',
    category: 'vehicles',
    action: 'Fire / Missiles / Swap Weapon',
    guideKeys: ['C'],
    menu: {
      action: 'Fire · missiles · swap weapon',
      keyboard: 'Left / right mouse · C',
      gamepad: (g) => `${g.RT} · ← · ${g.X}`,
      touch: 'FIRE · MISSILE · SWAP',
    },
    help: {
      keyboard: ['C (in flight)', 'Swap Shuttle Cannon & Mining Beam'],
      touch: ['MISSILE · SWAP', 'Launch starship missiles & swap cannon/beam'],
    },
    hub: {
      keyboard: { action: 'Fire / Missiles / Swap Weapon', keys: ['LMB', '/', 'RMB', '/', 'C'] },
      controller: (g) => ({ action: 'Fire / Missiles / Swap Weapon', value: `${g.RT} / ← / ${g.X}` }),
      touch: { action: 'Fire / Missiles / Swap', value: 'FIRE · MISSILE · SWAP' },
    },
  },
  {
    id: 'ship-boost-roll',
    category: 'vehicles',
    action: 'Pulse Boost / Barrel Roll',
    guideKeys: ['R', 'Z'],
    menu: {
      action: 'Boost · barrel roll · light',
      keyboard: 'R · Z · L',
      gamepad: (g) => `${g.B} · ${g.RB} · ${g.L3}`,
      touch: 'Push left thumb further · ROLL',
    },
    help: {
      keyboard: ['R / Z', 'Shuttle Pulse Boost / Barrel Roll'],
      touch: ['ROLL', 'Barrel roll in flight to dodge the railgun'],
    },
    hub: {
      keyboard: { action: 'Pulse Boost / Barrel Roll', keys: ['R', '/', 'Z'] },
      controller: (g) => ({ action: 'Pulse Boost / Barrel Roll', value: `${g.B} / ${g.RB}` }),
      touch: { action: 'Pulse Boost / Barrel Roll', value: 'Push left thumb further / ROLL' },
    },
  },
  {
    id: 'pilot-dock',
    category: 'vehicles',
    action: 'Pilot Seat / Dock',
    guideKeys: ['F'],
    menu: {
      action: 'Pilot seat · dock',
      keyboard: 'F',
      gamepad: (g) => g.Y,
      touch: 'SEAT · DOCK',
    },
    help: {
      keyboard: ['F', 'Pilot Seat / Dock / Disembark'],
    },
    hub: {
      keyboard: { action: 'Pilot Seat / Dock', keys: ['F'] },
      controller: (g) => ({ action: 'Pilot Seat / Dock', value: g.Y }),
      touch: { action: 'Pilot Seat / Dock', value: 'SEAT · DOCK' },
    },
  },

  // --- MENUS & MAPS ---
  {
    id: 'command-hub',
    category: 'menus',
    action: MENU_LABELS.commandHub,
    guideKeys: ['I'],
    menu: {
      action: `${MENU_LABELS.commandHub} · ${MENU_LABELS.skillsHub}`,
      keyboard: 'I · U',
      gamepad: (g) => `${g.Menu} · ${g.View}`,
      touch: 'Pause menu',
    },
    help: {
      keyboard: ['I / U', `${MENU_LABELS.commandHub} / ${MENU_LABELS.skillsHub}`],
      touch: ['PAUSE', `Maps, Field Pack, Survey Codex, Crystal Synth, Help & ${MENU_LABELS.commandHub}`],
    },
    hub: {
      keyboard: { action: MENU_LABELS.commandHub, keys: ['I'] },
      controller: (g) => ({ action: MENU_LABELS.commandHub, value: g.Menu }),
      touch: { action: MENU_LABELS.commandHub, value: 'Pause menu' },
    },
  },
  {
    id: 'skills-hub',
    category: 'menus',
    action: MENU_LABELS.skillsHub,
    guideKeys: ['U'],
    menu: null,
    help: null,
    hub: {
      keyboard: { action: MENU_LABELS.skillsHub, keys: ['U'] },
      controller: (g) => ({ action: MENU_LABELS.skillsHub, value: g.View }),
      touch: { action: MENU_LABELS.skillsHub, value: 'Pause menu' },
    },
  },
  {
    id: 'galaxy-map',
    category: 'menus',
    action: MENU_LABELS.galaxyMap,
    guideKeys: ['Y'],
    menu: {
      action: MENU_LABELS.galaxyMap,
      keyboard: 'Y',
      gamepad: flightGalaxyControl,
      touch: 'MAP → System & Galaxy',
    },
    help: {
      keyboard: ['Y / N', `${MENU_LABELS.galaxyMap} / ${MENU_LABELS.surveyMap}`],
      touch: ['MAP', `${MENU_LABELS.surveyMap} & ${MENU_LABELS.galaxyMap}`],
    },
    hub: {
      keyboard: { action: MENU_LABELS.galaxyMap, keys: ['Y'] },
      controller: (g, profile) => ({
        action: MENU_LABELS.galaxyMap,
        value: flightGalaxyControl(g, profile),
      }),
      touch: { action: MENU_LABELS.galaxyMap, value: 'MAP → System & Galaxy' },
    },
  },
  {
    id: 'survey-map',
    category: 'menus',
    action: MENU_LABELS.surveyMap,
    guideKeys: ['N'],
    menu: {
      action: 'Survey map · minimap · pin',
      keyboard: 'N · , · ←/→ · Enter',
      gamepad: (g) => `← on surface · ${g.LB}/${g.RB} · ${g.X}`,
      touch: 'MAP · tap',
    },
    help: null,
    hub: {
      keyboard: { action: MENU_LABELS.surveyMap, keys: ['N'] },
      controller: (g, profile) => ({
        action: MENU_LABELS.surveyMap,
        value: profile === 'playstation' ? `${g.Touch} on surface` : '← on surface',
      }),
      touch: { action: MENU_LABELS.surveyMap, value: 'MAP · tap to pin' },
    },
  },
  {
    id: 'minimap-cycle',
    category: 'menus',
    action: 'Toggle / Cycle Tactical Minimap',
    guideKeys: [','],
    menu: null, // compact menu shares the survey map row
    help: null,
    hub: {
      keyboard: { action: 'Tactical Minimap', keys: [','] },
      controller: () => ({ action: 'Tactical Minimap', value: `${MENU_LABELS.commandHub} → Settings` }),
      touch: { action: 'Tactical Minimap', value: `${MENU_LABELS.commandHub} → Settings` },
    },
  },
  {
    id: 'field-pack',
    category: 'menus',
    action: MENU_LABELS.fieldPack,
    guideKeys: ['B'],
    menu: {
      action: 'Field pack · change tabs',
      keyboard: 'B · arrows',
      gamepad: (g) => `↑ outdoors / ${g.LT} indoors · ${g.LB}/${g.RB}`,
      touch: 'Bag icon',
    },
    help: {
      keyboard: ['B', 'Field Pack & Workbench'],
      touch: ['Bag icon', 'Field Pack & Workbench'],
    },
    hub: {
      keyboard: { action: MENU_LABELS.fieldPack, keys: ['B'] },
      controller: (g) => ({ action: MENU_LABELS.fieldPack, value: `↑ outdoors / ${g.LT} indoors` }),
      touch: { action: MENU_LABELS.fieldPack, value: 'Bag icon' },
    },
  },
  {
    id: 'codex',
    category: 'menus',
    action: MENU_LABELS.codex,
    guideKeys: ['K', 'Tab'],
    menu: {
      action: MENU_LABELS.codex,
      keyboard: 'K · Tab (pointer lock)',
      gamepad: (g) => `Hold ${g.LT}, then ↑ outdoors`,
      touch: 'SURVEY',
    },
    help: {
      keyboard: ['K / Tab', `${MENU_LABELS.codex} (Tab under pointer lock)`],
      touch: ['SURVEY', MENU_LABELS.codex],
    },
    hub: {
      keyboard: { action: MENU_LABELS.codex, keys: ['K', '/', 'Tab'] },
      controller: (g) => ({ action: MENU_LABELS.codex, value: `Hold ${g.LT} + ↑` }),
      touch: { action: MENU_LABELS.codex, value: 'SURVEY' },
    },
  },
  {
    id: 'tracker-synth',
    category: 'menus',
    action: 'Mission Tracker / Synth',
    guideKeys: ['J', 'Shift+H'],
    menu: {
      action: 'Tracker · crystal synth',
      keyboard: 'J · Shift+H',
      gamepad: () => '↑ indoors · ↓ on foot',
      touch: '◆ Goal · PAUSE menu',
    },
    help: {
      keyboard: ['J / Shift+H', 'Mission Tracker / Crystal Harmonic Synth'],
      touch: ['◆ Goal', 'Open the Mission Card'],
    },
    hub: {
      keyboard: { action: 'Mission Tracker / Synth', keys: ['J', '/', 'Shift+H'] },
      controller: () => ({ action: 'Mission Tracker / Synth', value: '↑ indoors / ↓ on foot' }),
      touch: { action: 'Mission Tracker / Synth', value: '◆ Goal / PAUSE menu' },
    },
  },
  {
    id: 'hud-mode',
    category: 'menus',
    action: 'HUD Declutter Mode',
    guideKeys: ['H'],
    menu: null, // shared with photo-outside row to keep menu table compact
    help: {
      keyboard: ['H', 'Cycle HUD Mode (Full / Minimal / Immersive)'],
    },
    hub: {
      keyboard: { action: 'HUD Declutter Mode', keys: ['H'] },
    },
  },
  {
    id: 'photo-outside',
    category: 'menus',
    action: 'Photo Mode / Outside View',
    guideKeys: ['P', 'O'],
    menu: {
      action: 'Photo · outside · HUD',
      keyboard: 'P · O · H',
      gamepad: () => '→ · ← on Shearwater',
      touch: 'Pause menu · Command Hub',
    },
    help: {
      keyboard: ['P / O / M', 'Photo Mode / Outside View / Mute Sound'],
    },
    hub: {
      keyboard: { action: 'Photo Mode / Outside View', keys: ['P', '/', 'O'] },
      controller: () => ({ action: 'Photo Mode / Outside View', value: '→ / ← aboard' }),
      touch: { action: 'Photo Mode', value: 'Pause menu' },
    },
  },
  {
    id: 'mute-sound',
    category: 'menus',
    action: 'Mute / Unmute Sound',
    guideKeys: ['M'],
    menu: {
      action: 'Mute / unmute sound',
      keyboard: 'M',
      gamepad: () => `${MENU_LABELS.commandHub} → Settings`,
      touch: 'PAUSE → Command Hub',
    },
    help: null,
    hub: null,
  },
  {
    id: 'help-pause',
    category: 'menus',
    action: 'Mission Help / Pause',
    guideKeys: ['?', 'Esc'],
    menu: {
      action: 'Mission help · pause',
      keyboard: '? · Esc',
      gamepad: (g) => `${g.Guide} · ${MENU_LABELS.commandHub} → Pause & Title Menu`,
      touch: 'Pause menu · ❚❚',
    },
    help: {
      keyboard: ['? / Esc', `${MENU_LABELS.missionHelp} / ${MENU_LABELS.pauseMenu}`],
    },
    hub: {
      keyboard: { action: 'Mission Help / Pause', keys: ['?', '/', 'Esc'] },
      controller: (g) => ({ action: 'Switch Tabs / Close', value: `${g.LB}–${g.RB} / ${g.B}` }),
      touch: { action: 'Mission Help / Pause', value: 'Pause menu · ❚❚' },
    },
  },
]);

const MENU_GROUPS = Object.freeze([
  { id: 'foot', title: 'ON FOOT & PARKOUR' },
  { id: 'vehicles', title: 'VEHICLES & FLIGHT' },
  { id: 'menus', title: 'MENUS & MAPS' },
]);

export function getGroupedMenuControlRows(profile = 'xbox') {
  const g = padGlyphs(profile);
  return MENU_GROUPS.map(({ id, title }) => {
    const rows = [];
    for (const entry of CONTROL_ENTRIES) {
      if (entry.category !== id || !entry.menu) continue;
      rows.push([
        entry.menu.action,
        entry.menu.keyboard,
        entry.menu.gamepad(g, profile),
        entry.menu.touch,
      ]);
    }
    return { id, title, rows };
  });
}

export function getHelpControlRows(inputMode = 'keyboard', profile = 'xbox') {
  // A controller lists the same bindings as the Hub's controller cards.
  if (inputMode === 'controller') {
    return getHubControlCards('controller', profile).flatMap((card) => card.rows.map((r) => [r.value, r.action]));
  }
  const mode = inputMode === 'touch' ? 'touch' : 'keyboard';
  const rows = [];
  for (const entry of CONTROL_ENTRIES) {
    const row = entry.help?.[mode];
    if (row) rows.push(row);
  }
  return rows;
}

const HUB_CATEGORIES = Object.freeze([
  { id: 'foot', title: 'ON FOOT' },
  { id: 'vehicles', title: 'VEHICLES & SHUTTLE' },
  { id: 'menus', title: 'MENUS & MAPS' },
]);

export function getHubControlCards(inputMode = 'keyboard', profile = 'xbox') {
  const mode = inputMode === 'touch' ? 'touch' : inputMode === 'controller' ? 'controller' : 'keyboard';
  const g = padGlyphs(profile);
  return HUB_CATEGORIES.map(({ id, title }) => {
    const rows = [];
    for (const entry of CONTROL_ENTRIES) {
      if (entry.category !== id || !entry.hub?.[mode]) continue;
      const spec = entry.hub[mode];
      const item = typeof spec === 'function' ? spec(g, profile) : spec;
      if (item) rows.push(item);
    }
    return { id, title, rows };
  });
}

export function getInitialHint(inputMode = 'keyboard', profile = 'xbox') {
  if (inputMode === 'touch') {
    return 'Left thumb walks · right thumb looks · tap a thing to use it · PING finds crystals';
  }
  if (inputMode === 'gamepad' || inputMode === 'controller') {
    const g = padGlyphs(profile);
    return `Left stick move · right stick look · ${g.X} interact · ${g.LB} radar · ${g.View} skills · ${g.Menu} ${MENU_LABELS.commandHub}`;
  }
  return 'Click for mouse look · arrows look · WASD move · E interact · N map · ? help · K codex';
}

export function getGalaxyHint(inputMode = 'keyboard', profile = 'xbox') {
  if (inputMode === 'touch') {
    return 'Tap a destination · Double-tap to jump · Swipe sideways to orbit';
  }
  if (inputMode === 'gamepad' || inputMode === 'controller') {
    const g = padGlyphs(profile);
    return `${g.X} change view · ${g.LT} / ${g.RT} select destination · ${g.A} jump`;
  }
  return 'Drag to orbit · ←/→ select · +/- or scroll to zoom · V view · 0 reset · Enter or double-click to jump';
}

export function getSurveyMapAriaLabel(inputMode = 'keyboard', profile = 'xbox') {
  if (inputMode === 'touch') {
    return 'Survey map. Tap a signal to toggle its compass pin.';
  }
  if (inputMode === 'gamepad' || inputMode === 'controller') {
    const g = padGlyphs(profile);
    return `Survey map. Choose a signal with ${g.LB} or ${g.RB} and press ${g.X} to toggle its compass pin.`;
  }
  return 'Survey map. Choose a signal with left or right and press Enter to toggle its compass pin.';
}

export function getSurveyMapNavigationHint(inputMode = 'keyboard', profile = 'xbox') {
  if (inputMode === 'touch') return 'Tap to pin';
  if (inputMode === 'gamepad' || inputMode === 'controller') {
    const g = padGlyphs(profile);
    return `${g.LB}/${g.RB} select · ${g.X} pin`;
  }
  return '←/→ select · Enter to pin';
}
