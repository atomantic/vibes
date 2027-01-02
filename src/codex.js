// Field Survey Codex, original world lore, discovery persistence, and waypoint tracker.

import { readArmory } from './armory.js';
import { readOrdnance } from './ordnance.js';
import { readExocraftMods } from './exocraftMods.js';
import { readShipArmory } from './ships.js';
import { readCyberware, CYBERWARE_SLOT_IDS } from './cyberware.js';
import { readRelics, RELIC_SLOT_IDS } from './relics.js';
import { readContraband, CONTRABAND_BY_ID, ANOINTMENT_BY_ID, ANOINTMENT_RARITIES } from './contraband.js';
import { readMastery, MASTERY_STAT_IDS } from './mastery.js';
import { readFleet, FRIGATE_IDS } from './fleetCommand.js';
import { readCrucible } from './crucible.js';
import { STYLE_RANK_IDS, styleRankIndex } from './combatFlow.js';
import { readLoadouts, LOADOUT_SLOT_IDS } from './loadouts.js';
import { readBounties } from './bounties.js';
import { readOperations, recordOperationClear, hasOperationProgress } from './operations.js';
import {
  SYSTEM_BY_ID, loadDispatches, WINGMAN_MODE_IDS, ACTION_SKILL_IDS,
  PHASE_RIFT_SITES, PHASE_SANCTUM_SITES, SKY_RAIL_LINES, SKY_ISLAND_SITES, CHOIR_VAULT_SITES,
  COMPANION_VARIANT_IDS, readCompanion,
} from './worldData.js';
import { circuitMedal } from './circuitMedal.js';
import { ITEMS, UPGRADES, packCapacity, packRoom } from './inventory.js';
import { storage, CODEX_BACKUP_KEY, setDefaultRestoreValidator } from './storage.js';

const CODEX_KEY = 'solistation-codex-v1';
const DEFAULT_FLUSH_DELAY_MS = 400;

// Persisted counters must be finite and non-negative; anything else falls back to the default.
const isCount = (v) => Number.isInteger(v) && v >= 0;
const isSpecimen = (v) => !!v && typeof v === 'object' && typeof v.name === 'string' && typeof v.band === 'string';

// Frequency (Hz) of each species' field hum, in the same order as CRYSTAL_TYPES.
// Unscanned clusters hum louder and scanned clusters settle into a lower shimmer.
export const CRYSTAL_HZ = [412.0, 528.0, 349.23, 659.25, 784.0];

export const CRYSTAL_TYPES = [
  {
    id: 'lilac-quartz',
    name: 'Serath Lilac Quartz',
    band: '412 Hz · Piezo-Violet',
    note: 'Crystalline lattice resonates faintly in Serath twilight wind. Primary ore processed at Mining Camp 04.',
  },
  {
    id: 'cyan-beryl',
    name: 'Harmonic Cyan Beryl',
    band: '528 Hz · Coherent-Teal',
    note: 'Naturally phase-locked silicate prisms. Used aboard the Shearwater to stabilize the harmonic drive core.',
  },
  {
    id: 'rose-selenite',
    name: 'Mesa Rose Selenite',
    band: '349 Hz · Sub-Acoustic',
    note: 'Forms along wind-carved mesa basins; emits faint bioluminescence when solar elevation drops below 12 degrees.',
  },
  {
    id: 'indigo-fulgurite',
    name: 'Atmospheric Fulgurite',
    band: '659 Hz · Ion-Glass',
    note: 'Vitrified sand tubes fused by upper-atmosphere violet discharges. Retains magnetic charge for decades.',
  },
  {
    id: 'singing-spire',
    name: 'Resonant Choir Spire',
    band: '784 Hz · Tri-Harmonic',
    note: 'Rare triple-axis crystal cluster whose acoustic overtones were first detected from orbit by relay KSO-R4.',
  },
];

const MINERALS = ['LILAC QUARTZ', 'CYAN BERYL', 'ROSE SELENITE', 'FULGURITE', 'CHOIR SPIRE'];
export const crystalName = (typeIndex) => MINERALS[typeIndex];

// Give the scanner one return per missing species before filling any spare
// channels by distance. Within each species the nearest cluster wins. The
// ordinary nearest-crystal map pin keeps working after the survey is complete.
export function radarSamples(crystals, codex, origin, count = 6) {
  const sorted = [];
  for (const c of crystals) {
    if (codex.crystals.has(c.index)) continue;
    const fresh = !codex.crystalTypes.has(CRYSTAL_TYPES[c.typeIndex].id);
    sorted.push({ ...c, fresh, dist: Math.hypot(c.x - origin.x, c.z - origin.z) });
  }
  sorted.sort((a, b) => a.dist - b.dist);
  const heard = new Set(), leads = [], spare = [];
  for (const c of sorted) {
    if (c.fresh && !heard.has(c.typeIndex)) {
      heard.add(c.typeIndex);
      leads.push(c);
    } else spare.push(c);
  }
  return leads.concat(spare).slice(0, count);
}

export const CREW_LOGS = {
  cabin1: {
    id: 'cabin1',
    author: 'Cmdr. H. Okafor',
    role: 'Mission Commander · Cabin 1',
    title: 'Sol 126, 02:14 — Cryo Directive 04',
    body: 'The deep-mantle quench hit twelve minutes after Dr. Vane’s midnight pulse. Camp 04 tripped offline, the Dry Well dropped thirty metres, and automated Sentinels woke across every Sungold vault. We have enough reserve power to seal four berths and wait for the harmonic tide to settle. I overrode Berth 5’s wake order: if reserve drops to 4%, wake our relief acoustic surveyor first. Someone who listens to Serath instead of drilling into it.',
  },
  cabin2: {
    id: 'cabin2',
    author: 'Dr. S. Vane',
    role: 'Lead Xenogeologist · Cabin 2',
    title: 'Sol 125, 19:40 — Something Answered',
    body: 'I was wrong about the piezo-crystal cavity beneath Kestrel basin. It is not natural geology. When Cryo-Comet Halcyon grazed the eastern belt tonight, the mantle began resonating in exact fifths with the arch on Vespera Shard. I pushed the extractor to force a harmonic lock—and something ancient pushed back. The great Sky Leviathan broke off her dusk pass and fled beyond the western mesas. God forgive me, we tripped a planetary choir we barely understand.',
  },
  cabin3: {
    id: 'cabin3',
    author: 'Ch. Eng. M. Lindqvist',
    role: 'Chief Engineer · Cabin 3',
    title: 'Sol 125, 23:05 — Counter-Wave Lockout',
    body: 'Port coolant manifold is fine; the Shearwater Drive Core isn’t broken either. A coherent damping wave climbed straight out of Kestrel valley and phase-locked our containment rings shut. Five exterior hull sensors drifted out of calibration in sixty seconds. Down in the cryo vault, PIP-1 keeps humming a five-note interval against the frosted glass like it’s trying to remember the tune for us.',
  },
  cabin4: {
    id: 'cabin4',
    author: 'Pilot R. Tenzin',
    role: 'Ibis-7 Flight Lead · Cabin 4',
    title: 'Sol 125, 16:22 — Crimson Wings in the Belt',
    body: 'Just got back from my belt supply run and my hands are still shaking. Angular crimson drones broke out of Vespera Shard’s ice ring and shadowed the Ibis-7 all the way past Cryo-Comet Halcyon. No transponders, just sharp plasma locks. I dropped six luminous telemetry gates along the safe ascent lane up to Shearwater before relay KSO-R4 went dark. Whoever wakes in Berth 5: thread my rings, come in slow, and please say hello to PIP-1 for me.',
  },
  relay: {
    id: 'relay',
    author: 'KSO-R4 Black Box',
    role: 'Orbital Telemetry Relay · Belt Sector',
    title: 'Sol 126 — Final Burst Transmission',
    body: 'Last coherent burst before carrier quench: deep-mantle piezo cavity beneath Kestrel basin phase-coupled to orbital moonlet Vespera Shard and eastern comet Halcyon. Ancient quarantine counter-wave active across belt and surface vaults. Relay handing off harmonic survey archive to Shearwater (KSO-1). Welcome back, surveyor.',
  },
  vespera: {
    id: 'vespera',
    author: 'Vespera Shard Arch',
    role: 'Captured Orbital Moonlet · High Belt',
    title: 'First Choir Orbital Amplifier',
    body: 'Crowned by a pre-Kestrel harmonic arch, this captured silicate moonlet acts as an orbital tuning fork for Serath’s deep crust. Synchronizing its north-pole beacon restored the upper carrier frequency—confirming the First Choir linked planet, moonlet, and comet into a single living instrument.',
  },
  monolith: {
    id: 'monolith',
    author: 'Obsidian Monolith',
    role: 'Northern Frontier · First Choir Anchor',
    title: 'Basalt Harmonic Ground',
    body: 'Suspended inside six basalt rune pillars, this pre-human obsidian polyhedron grounds Serath’s atmospheric ion currents. Awakening its heart floods exo-suit capacitors with clean harmonic shield charge and illuminates forgotten survey caches across the violet plains.',
  },
  halcyon: {
    id: 'halcyon',
    author: 'Cryo-Comet Halcyon',
    role: 'Volatile Ice Nucleus · Eastern High Belt',
    title: 'The Periodic Exciter',
    body: 'Every few hundred sols, Cryo-Comet Halcyon grazes Serath’s eastern belt, dusting the upper atmosphere with Cyan Beryl vapor and Sungold micro-grains. Its Sol 125 passage was what woke the First Choir’s mantle resonance—and what Vane’s drill inadvertently disrupted.',
  },
  observatory: {
    id: 'observatory',
    author: 'Sunken Observatory',
    role: 'Pre-Kestrel Geodesic Ruin · Southern Dunes',
    title: 'The Three-Ring Star-Chart',
    body: 'Beneath six leaning geodesic ribs stands a brass-and-quartz astrolabe still tracking Serath, Vespera Shard, and Cryo-Comet Halcyon in lockstep. Whoever raised these dunes didn’t conquer the sky—they tuned their world to sing with it.',
  },
  overlord: {
    id: 'overlord',
    author: 'Sovereign Vault Core',
    role: 'First Choir Quarantine Network',
    title: 'Sentinel Quarantine Header',
    body: 'Decoded from the downed Warden Overlord: automated custodian protocol awakened on Sol 126 when unauthorized deep-core extraction struck the Sungold mantle resonators. With the Overlord neutralized and the harmonic chord restored, the quarantine dampeners are standing down.',
  },
  raider: {
    id: 'raider',
    author: 'Ibis-7 Gun-Cam Telemetry',
    role: 'Orbital Belt Defense Analysis',
    title: 'Rogue Sentinel Interceptors',
    body: 'Flight telemetry confirms the crimson fighters patrolling Vespera Shard and Cryo-Comet Halcyon are orbital counterparts to Serath’s surface Wardens—autonomous First Choir sentries guarding the belt’s Sungold-rich crystal veins from unattuned craft.',
  },
  leviathan: {
    id: 'leviathan',
    author: 'Dr. Vane’s Field Addendum',
    role: 'Serath Bio-Acoustics Archive',
    title: 'The Great Sky Singer',
    body: 'Striders carry the bass, Skyrays weave the melody, and Glimmers keep the pulse. Together their three-part song summons Serath’s apex migrant—a 132-metre sky leviathan whose passage through dusk twilight naturally re-tunes the crystal crust below.',
  },
  canopy: {
    id: 'canopy',
    author: 'Moth · Albatross recorder',
    role: 'Fungal Grove · Wing temperature test',
    title: 'Warm wings',
    body: 'She made it to the first cap and fell asleep in the gills. The second took her a week. The morning she reached the third, I woke to eleven grams of hot feet on my face. I checked her flight trace. Every time she spread her wings, they cooled. I tried the same fold on the vents of my carbine. It worked. Blaster and lance shots now generate 20% less heat in the air.',
  },
  storm: {
    id: 'storm',
    author: 'Ch. Eng. Lindqvist’s Note',
    role: 'Atmospheric Telemetry · Serath',
    title: 'Crystal Storm Supercharge',
    body: 'When Serath’s violet dust builds enough piezo-static charge, Crystal Storms sweep the basin. Rather than hiding indoors, an attuned exo-suit can drink the ambient ion field—supercharging jetpack endurance, dash recharge, and mining-beam yield.',
  },
  phaseRift: {
    id: 'phaseRift',
    author: 'First Choir Phase Archive',
    role: 'Split-Polarity Harmonic Gates · Serath Frontier',
    title: 'The Dual-State Thresholds',
    body: 'Three octagonal Rift Portals anchor Serath’s eastern overlook, western basin, and northern canyon verge. Attuning a gate fractures local space into alternating Solar and Void shard-lines—flooding an attuned Exo-Suit with phase lift and supercharged resonance.',
  },
  anomaly: {
    id: 'anomaly',
    author: 'Deep-Space Astrometrics Log',
    role: 'Cluster-Wide Anomaly Telemetry · Stellar Vanguard',
    title: 'Wrecks, Medusae & Horizon Wells',
    body: 'Beyond Solis-IV, every star system harbors an older echo: split freighter hulks clinging to sealed cargo pods, bioluminescent astral jellyfish singing in harmonic fifths, and ancient Choir singularity gates that slingshot hulls between worlds.',
  },
  skyRail: {
    id: 'skyRail',
    author: 'Kestrel Transit Schematic',
    role: 'Harmonic Sky-Rail Network · Serath Valleys',
    title: 'Riding the High Wire',
    body: 'Three First-Choir energy conduits still arc between Kestrel Ridge, the Fungal Grove, KSS Albatross, and the Northern Arches. Locking Exo-Suit boot magnets onto the carrier cable lets a surveyor carve above the mesas at 38 m/s and vault straight into battle.',
  },
  aetherIsles: {
    id: 'aetherIsles',
    author: 'Upper-Atmosphere Survey Log',
    role: 'Floating Aether Sky-Islands · Serath Skyline',
    title: 'Stone Held by Song',
    body: 'Three inverted crystal-basalt sanctuaries float thirty metres above Serath’s plains, anchored by rising harmonic updraft columns. Each summit beacon harmonizes the upper sky directly into the Kestrel carrier chord.',
  },
  choirVault: {
    id: 'choirVault',
    author: 'First Choir Vault Archive',
    role: 'Resonance Vault Sanctuaries · Serath Frontier',
    title: 'Three Locks, One Chord',
    body: 'Three ancient open-air Reliquary Vaults rest along Serath’s outer ridges, each sealed behind three elemental lock pylons. Breaking the resonance locks awakens the central spire into an overcharge shrine and fast-travel anchor.',
  },
  crucible: {
    id: 'crucible',
    author: 'Southern Basin Acoustic Log',
    role: 'First-Choir Crucible · Serath Southern Basin',
    title: 'The Endless Refrain',
    body: 'South of Kestrel Outpost sits a sunken circular monolith ring whose obelisk answers combat cadence itself. Survive escalating Sentinel waves, weave harmonic Augments between surges, and extract before the chorus breaks.',
  },
  fleetCommand: {
    id: 'fleetCommand',
    author: 'KSO-1 Shearwater Astrogation',
    role: 'Capital Fleet Command · Shearwater Bridge',
    title: 'Wings Beyond Solis-IV',
    body: 'Shearwater’s dorsal command array can coordinate up to four autonomous escort frigates across charted hyperlanes — Meridian, Halberd, Solitude, and Aegis — returning deep-sector salvage, Sungold, and First-Choir schematics.',
  },
  convoy: {
    id: 'convoy',
    author: 'Frontier Intercept Log',
    role: 'Armored Cargo Convoy · Serath Western Plains',
    title: 'The Rolling Vault',
    body: 'An automated Sentinel armored hauler escorted by twin skimmer interceptors still sweeps Serath’s outer badlands carrying sealed Sungold vaults. Shattering all three cargo locks spills an Apex cache across the lilac dunes.',
  },
  sanctum: {
    id: 'sanctum',
    author: 'First Choir Polarity Codex',
    role: 'Vertical Phase Sanctuaries · Serath Horizons',
    title: 'Two Worlds, One Step',
    body: 'Three towering Equinox Sanctuaries stand along Serath’s distant ridges, built from alternating Solar Materia and Void Astral hard-light bridges. Only a surveyor who snaps polarity mid-leap can reach their summit beacons.',
  },
};

export const ZONE_TITLES = {
  bay: { title: 'OBSERVATION BAY', sub: 'Kestrel Outpost · Serath Surface' },
  cryo: { title: 'CRYO VAULT', sub: 'Kestrel Outpost · Under the Bay' },
  hallway: { title: 'ACCESS CORRIDOR', sub: 'Kestrel Outpost · West Wing' },
  pod: { title: 'OBSERVATION POD', sub: 'Kestrel Outpost · Orbital Transit' },
  airlock: { title: 'AIRLOCK VESTIBULE', sub: 'Kestrel Outpost · Surface Egress' },
  outdoors: { title: 'SERATH FRONTIER', sub: 'Kestrel Apron & Violet Plains' },
  miningCamp: { title: 'MINING CAMP 04', sub: 'Serath Deep-Core Extraction Site' },
  cabin: { title: 'IBIS-7 CABIN', sub: 'Orbital Utility Lander' },
  cockpit: { title: 'IBIS-7 FLIGHT DECK', sub: 'Orbital Utility Lander' },
  space: { title: 'SERATH ORBITAL BELT', sub: 'Exosphere · Microgravity' },
  concourse: { title: 'ARRIVAL CONCOURSE', sub: 'Shearwater KSO-1 · Deck 01' },
  spineAft: { title: 'MAIN SPINE · AFT', sub: 'Shearwater KSO-1 · Deck 01' },
  spineFore: { title: 'MAIN SPINE · FORE', sub: 'Shearwater KSO-1 · Deck 01' },
  wardroom: { title: 'WARDROOM & GALLEY', sub: 'Shearwater KSO-1 · Deck 01 Port' },
  surveyLab: { title: 'SURVEY LAB', sub: 'Shearwater KSO-1 · Deck 01 Port' },
  medbay: { title: 'MEDBAY', sub: 'Shearwater KSO-1 · Deck 01 Starboard' },
  stairwell: { title: 'STAIRWELL HEAD', sub: 'Shearwater KSO-1 · Deck 01 -> 02' },
  quarters: { title: 'CREW QUARTERS', sub: 'Shearwater KSO-1 · Deck 01 Starboard' },
  cabin1: { title: 'CABIN 1 · CMDR. OKAFOR', sub: 'Shearwater KSO-1 · Crew Quarters' },
  cabin2: { title: 'CABIN 2 · DR. VANE', sub: 'Shearwater KSO-1 · Crew Quarters' },
  cabin3: { title: 'CABIN 3 · CH. ENG. LINDQVIST', sub: 'Shearwater KSO-1 · Crew Quarters' },
  cabin4: { title: 'CABIN 4 · PILOT TENZIN', sub: 'Shearwater KSO-1 · Crew Quarters' },
  bridge: { title: 'COMMAND BRIDGE', sub: 'Shearwater KSO-1 · Forward Canopy' },
  stairLower: { title: 'STAIRWELL LANDING', sub: 'Shearwater KSO-1 · Deck 02' },
  lowerSpine: { title: 'LOWER UTILITY SPINE', sub: 'Shearwater KSO-1 · Deck 02' },
  engineering: { title: 'ENGINEERING · DRIVE CORE', sub: 'Shearwater KSO-1 · Deck 02 Aft' },
  hangar: { title: 'HANGAR PREP BAY', sub: 'Shearwater KSO-1 · Deck 02 Ventral' },
  flightDeck: { title: 'ORBITAL FLIGHT DECK', sub: 'Shearwater KSO-1 · Starboard Cradle' },
  cargoHold: { title: 'CARGO HOLD', sub: 'Shearwater KSO-1 · Deck 02 Port' },
  hydroponics: { title: 'HYDROPONICS BAY', sub: 'Shearwater KSO-1 · Deck 02 Port' },
  evaBay: { title: 'LIFE SUPPORT & EVA', sub: 'Shearwater KSO-1 · Deck 02 Starboard' },
  eva: { title: 'OUTER HULL · EVA', sub: 'Shearwater KSO-1 · Tethered Spacewalk' },
};

export const MILESTONES = {
  liftoff: { title: 'Atmospheric Ascent', desc: 'Lifted off from Serath in the Ibis-7 shuttle.' },
  orbit: { title: 'Into the Belt', desc: 'Crossed the Karman line into Serath orbit.' },
  relay: { title: 'Signal Recovered', desc: 'Downloaded the black-box telemetry from derelict relay KSO-R4.' },
  vespera: { title: 'Moonlet Cartographer', desc: 'Flew to the orbital moonlet Vespera Shard and synced its harmonic monolith.' },
  halcyon: { title: 'Comet Chaser', desc: 'Flew to Cryo-Comet Halcyon in the eastern high belt and scanned its icy core.' },
  acePilot: { title: 'Belt Ace', desc: 'Shot down a rogue orbital Raider interceptor while dogfighting in the Ibis-7.' },
  geyser: { title: 'Thermal Rider', desc: 'Rode a Serath Prism Geyser updraft skyward in your exo-suit.' },
  stormrider: { title: 'Stormrider', desc: 'Harnessed a Serath Ion Storm for supercharged jetpack flight or crystal mining.' },
  monolith: { title: 'Atlas Awakening', desc: 'Awakened the floating Obsidian Monolith on the northern frontier.' },
  observatory: { title: 'Stargazer', desc: 'Activated the ancient Star-Chart Astrolabe inside the Sunken Observatory.' },
  dock: { title: 'Orbital Docking', desc: 'Flew the Ibis-7 to orbit and docked at the Shearwater Flight Deck.' },
  mining: { title: 'Deep Core Online', desc: 'Activated the Mining Camp 04 extractor rig.' },
  drone: { title: 'Friendly Signal', desc: 'Greeted one of Kestrel Outpost\'s autonomous drones.' },
  assay: { title: 'Harmonic Assay', desc: 'Analyzed a Serath crystal specimen in the Shearwater Survey Lab.' },
  overdrive: { title: 'Harmonic Resonance', desc: 'Modulated the Shearwater Drive Core on Deck 02.' },
  synth: { title: 'Choir Calibration', desc: 'Tuned all 4 harmonic chord sequences on the Crystal Synth Console.' },
  orb: { title: 'Zero-G Striker', desc: 'Scored a goal with a Harmonic Grav-Orb through a floating holo-hoop.' },
  arcade: { title: 'Kestrel Arcade Pilot', desc: 'Launched Sky Run from an in-station arcade cabinet.' },
  circuit: { title: 'Frontier Drifter', desc: 'Completed a full lap of the Serath Apron Rover Circuit.' },
  songbook: { title: 'Song of the Deep Sky', desc: 'Recorded all three voices of the plains: Strider, Skyray and Glimmer.' },
  leviathan: { title: 'The Leviathan', desc: 'Called the sky whale down from the edge of sight and flew on her back.' },
  summit: { title: 'High Ground', desc: 'Landed on the summit of a mesa with the suit jetpack.' },
  prospector: { title: 'Prospector', desc: 'Mined a first load of resources with the mining beam.' },
  outfitted: { title: 'Fully Outfitted', desc: 'Found all four pieces of field gear: mining beam, jetpack, blaster and grappling hook.' },
  skyhook: { title: 'Skyhook', desc: 'Reeled up onto a mesa summit with the grappling hook.' },
  vaultbreaker: { title: 'Vaultbreaker', desc: 'Defeated every Warden guarding a Sungold vault.' },
  overlord: { title: 'Sovereign Slayer', desc: 'Defeated the armored Warden Overlord guarding the Sovereign Vault.' },
  frontierOps: { title: 'Frontier Operator', desc: 'Completed a multi-stage Frontier Combat Operation on Serath.' },
  apexOperator: { title: 'Apex Operator', desc: 'Earned a Gold medal or Apex-tier clear in a Frontier Combat Operation.' },
  tinkerer: { title: 'Tinkerer', desc: 'Built all ten field upgrades.' },
  finale: { title: 'Harmonic Dawn', desc: 'Ignited the Serath Orbital Resonance Beacon from the Shearwater Bridge.' },
  echo: { title: 'Echo Hunter', desc: 'Recovered all five harmonic Echo Shards drifting through Serath’s asteroid belt.' },
  eva: { title: 'First Steps Outside', desc: 'Cycled the Deck 02 airlock and floated out on a tethered spacewalk.' },
  skywatch: { title: 'Skywatcher', desc: 'Caught three shooting stars crossing the Serath sky.' },
  hullSurvey: { title: 'Hull Whisperer', desc: 'Recalibrated all 5 exterior hull sensor nodes around the Shearwater.' },
  carillon: { title: 'Carillon', desc: 'Rang the Serath Signal Bell across all five crystal species.' },
  ridge: { title: 'Signal Ridge', desc: 'Re-armed the Signal Ridge beacon on the road to Mining Camp 04.' },
  spire: { title: 'Resonant Choir Spire', desc: 'Resonated the triple-axis Choir Spire on the plains — the full chorus sings.' },
  phaseRift: { title: 'Phase Walker', desc: 'Harmonized a Split-Polarity Phase Rift trial across the Serath frontier.' },
  riftMaster: { title: 'Rift Harmonicist', desc: 'Harmonized all three Solar, Cryo, and Void Phase Rifts across Serath.' },
  anomalyHunter: { title: 'Astral Pathfinder', desc: 'Investigated three Deep-Space Anomalies across the star cluster.' },
  skyRail: { title: 'Rail Rider', desc: 'Traversed a Serath Harmonic Sky-Rail line across the frontier.' },
  aetherWalker: { title: 'Aether Climber', desc: 'Ascended a Floating Aether Sky-Island and claimed its summit beacon.' },
  aetherMaster: { title: 'Sky Sanctuary Sovereign', desc: 'Harmonized all three Floating Aether Sky-Island beacons across Serath.' },
  choirVault: { title: 'Choir Vault Breaker', desc: 'Cracked all three harmonic lock pylons and unsealed a First Choir Vault Sanctuary.' },
  vaultMaster: { title: 'Reliquary Sovereign', desc: 'Unsealed all three First Choir Resonance Vault Sanctuaries across Serath.' },
  cyberVanguard: { title: 'Chromed Vanguard', desc: 'Installed Cyberware implants across Exo-Suit anatomical slots.' },
  cavity: { title: 'Piezo Cavity', desc: 'Listened at the deep-mantle piezo cavity beneath Kestrel basin — the twilight answered.' },
  lens: { title: 'Meridian Lens', desc: 'Aligned the Meridian Lens on the ridge and surveyed the frontier — every landmark answered the survey.' },
  windwatch: { title: 'Windwatch', desc: 'Logged the wind at the Signal Ridge weather vane — the ridge reads the drift that sweeps the plains.' },
  hollow: { title: 'Hollow Spire', desc: 'Awakened the broken Hollow Spire on the western mesa rim — its old signal wakes.' },
  driftstones: { title: 'The Driftstones', desc: 'Rang the nine basalt stones on the western plains — the circle reads the dust drift.' },
  duskgate: { title: 'The Dusk Gate', desc: 'Opened the standing-stone gate on the far western plains — the way through the western frontier.' },
  shelter: { title: 'The Wayside Shelter', desc: 'Rested at the lean-to roadside rest between the beacon and the camp — the lantern answers the road.' },
  well: { title: 'The Dry Well', desc: 'Looked down the stone-lined surveyor\'s well in the lee of Mining Camp 04 — the camp\'s water source, gone dry.' },
  crag: { title: 'The Pale Crag', desc: 'Read the thin quartz vein in the leaning pale slab on the eastern shoulder of the road — the seam catches the light.' },
  cairn: { title: 'The Amber Cairn', desc: 'Read the amber seam climbing the stacked slabs on the eastern shoulder of the road — the cairn catches the last light of the plains.' },
  dial: { title: 'The Sundial', desc: 'Logged the sun at the ridge sundial — the ridge keeps the time of the day.' },
  lagoon: { title: 'The Stillwater Lagoon', desc: 'Sipped the Stillwater Lagoon — the mirror holds the sky and the frontier drinks it in.' },
  horn: { title: 'The Gale Horn', desc: 'Rang the Gale Horn on the western plains — the frontier answers the surveyor with a swell of wind.' },
  harp: { title: 'The Windharp', desc: 'Played the Windharp on the far northwest rim — the reeds sing back the gale.' },
  dustbell: { title: 'The Dust Bell', desc: 'Tapped the Dust Bell on the western plains — the basin exhales the fine dust back out to the frontier.' },
  hearth: { title: 'The Hearth', desc: 'Stoked the Hearth on the open western plains — the fire holds the warmth of the frontier.' },
  sunstalk: { title: 'The Sunstalk', desc: 'Pinched the Sunstalk on the open western plains — the bloom opens and the pollen rises off the frontier.' },
  kite: { title: 'The Survey Kite', desc: 'Hoisted the Survey Kite on the open western plains — the canopy lifts and the streamer tail streams.' },
  starwell: { title: 'The Starwell', desc: 'Looked into the Starwell on the open western plains — the well holds the night sky and answers with a ripple of stars.' },
  hourglass: { title: 'The Hourglass', desc: 'Read the Hourglass on the open western plains — the amber sand jumps and the instrument answers with a warm chime.' },
  sagetree: { title: 'The Sage Tree', desc: 'Stirred the Sage Tree on the open western plains — the crown breathes, the leaves flutter and the frontier takes its shade.' },
  glowcap: { title: 'The Glowcap Ring', desc: 'Woke the Glowcap Ring on the open western plains — the pale-teal caps flare and the frontier takes its night-light.' },
  roost: { title: 'The Moth Roost', desc: 'Listened at the Moth Roost on the open western plains — the moths drift the dark and the frontier takes its evening song.' },
  compass: { title: 'The Compass', desc: 'Read the Compass on the western rim — the needle settles onto the bearing home and the frontier reads its way back.' },
  orrery: { title: 'The Orrery', desc: 'Read the Orrery on the open western plains — the arms sweep around the small sun and the frontier keeps its own sky.' },
  lanternpost: { title: 'The Lantern Post', desc: 'Lit the Lantern Post on the far western rim — the frontier keeps its own lamp burning for the night.' },
  chimetree: { title: 'The Chime Tree', desc: 'Read the Chime Tree on the far open western plains — the quartz swings in the gale and the frontier keeps its own music.' },
  ribcage: { title: 'The Fossil Ribcage', desc: 'Read the Fossil Ribcage on the far western rim — the old ribs hold the frontier\'s deep time and the light sweeps down the spine.' },
  glimmerBond: { title: 'Meadow Bond', desc: 'Bonded with a wild Serath Meadow Glimmer companion — it now trots beside your Exo-Suit and senses hidden frontier finds.' },
  wormholeRider: { title: 'Singularity Jumper', desc: 'Slingshot through a Deep-Space Singularity Wormhole directly into a linked star system.' },
  colossusSlayer: { title: 'Titan Breaker', desc: 'Ruptured the leg thermal vents and brought down the roaming First-Choir Siege Colossus on Serath.' },
  dreadnoughtSlayer: { title: 'Dreadnought Bane', desc: 'Broke the trench shield generators and destroyed a Pirate or Singularity Dreadnought in deep space.' },
  apexPurger: { title: 'MaxTac Survivor', desc: 'Triggered and purged a high-tier Sentinel Threat Lockdown on Serath.' },
  kineticFinisher: { title: 'Kinetic Executioner', desc: 'Performed a close-quarters Stagger Execution finisher with your Exo-Suit.' },
  crucibleChampion: { title: 'Crucible Champion', desc: 'Cleared 3 or more escalating waves inside the First-Choir Crucible Arena in Serath\'s southern basin.' },
  fleetAdmiral: { title: 'Capital Fleet Admiral', desc: 'Dispatched and debriefed 3 autonomous Shearwater Frigate Expeditions across deep space.' },
  secondWindHero: { title: 'Second Wind', desc: 'Turned back from Last Stand by eliminating a hostile before bleedout.' },
  styleApex: { title: 'Harmonic Apex', desc: 'Reached Combat Style Rank S or higher through relentless high-variety frontier combat.' },
  convoyRaider: { title: 'Convoy Breaker', desc: 'Cracked all three cargo locks on Serath\'s roaming Armored Sentinel Cargo Convoy.' },
  phaseSanctum: { title: 'Split-Reality Climber', desc: 'Scaled a vertical Solar/Void Phase Sanctuary and claimed its Summit Equinox Beacon.' },
};

// Persisted Set fields: zones visited, crystal indices scanned, species ids
// discovered, crew/relay log ids read, milestone keys, orbital gate indices,
// exterior sensor node ids recalibrated on EVA, circuit medal ids, echo shard
// ids, starcatch ids, signal bell species indices rung, animal songs recorded,
// field gear found, upgrades built and lockers and salvage pods opened.
const PROGRESS_SETS = [
  'zones', 'crystals', 'crystalTypes', 'logs', 'milestones', 'gates', 'hullNodes',
  'circuitMedals', 'echoShards', 'starCatches', 'resonance', 'songs',
  'gear', 'upgrades', 'caches', 'heard', 'scannedBio', 'skills', 'dispatches', 'visitedSystems', 'fieldSurveys', 'roosts', 'clearedSectors', 'phaseRifts', 'phaseSanctums', 'anomalies', 'evaPods', 'skyRails', 'skyIslands', 'choirVaults', 'dreadnoughts',
];

export class Codex {
  constructor({ persist = true, listen = true, flushDelayMs = DEFAULT_FLUSH_DELAY_MS } = {}) {
    this.persist = persist; // false keeps every change in memory (automated runs)
    this._flushDelayMs = Math.max(0, Number(flushDelayMs) || 0);
    this._dirty = false;
    this._flushTimer = null;
    this._pendingOps = null;
    this._packCargoBonus = 0;
    this.pinnedWaypoint = null; // session-only: never persisted, kept across reload()
    this.orbScore = 0; // session-only: the current orb run, kept across reload()
    this._epoch = 0; // increments on reset() and reload() so transient UI undo tokens expire
    this._clearProgress();
    this.onNotify = () => {};
    this.onChange = () => {};
    // Called by reload() before onChange so owners can re-sync derived state
    // (mission chapters) without replaying notifications for it.
    this.onReload = () => {};
    // Called when reconciling pending pack deltas against another tab's write
    // hits Pack.room capacity or item limits.
    this.onPackConflict = () => {};
    // Called when a journaled critical mutation (such as a Pack transaction)
    // cannot be replayed against another tab's state during recovery.
    this.onMutationConflict = () => {};
    if (this.persist) this._load();
    // Another tab of this origin wrote or erased the codex: adopt its state so
    // this tab's next _save() does not overwrite newer progress with a stale
    // snapshot or resurrect an erased expedition. key === null is clear().
    if (listen && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('storage', (e) => {
        if (!this.persist) return; // automated runs keep their own in-memory state
        if (e.key === CODEX_KEY || e.key === null) this.reload();
      });
    }
  }

  // Every persisted field back to its empty default (session-only fields untouched).
  // Sets are cleared in place: other systems hold references (eva.setDone(hullNodes)).
  _clearProgress() {
    for (const k of PROGRESS_SETS) {
      if (this[k]) this[k].clear();
      else this[k] = new Set();
    }
    this._expedition = null; // id of the stored expedition; reset() starts a new one
    this._unknown = {};
    this.visitedSystems.add('solis-iv');
    this.armory = readArmory();
    this.ordnance = readOrdnance();
    this.exocraftMods = readExocraftMods();
    this.shipArmory = readShipArmory();
    this.cyberware = readCyberware();
    this.relics = readRelics();
    this.contraband = readContraband();
    this.mastery = readMastery();
    this.fleet = readFleet();
    this.crucible = readCrucible();
    this.styleBest = { rank: 'D', score: 0 };
    this.companion = readCompanion();
    this.loadouts = readLoadouts();
    this.wingmanMode = null;
    this.actionSkill = null;
    this.bounties = readBounties();
    this.operations = readOperations();
    loadDispatches(this);
    this.pack = {}; // item id -> count carried (src/inventory.js)
    this.lastCrystal = null;
    this.orbBest = 0;
    this.orbBestStreak = 0;
    this.goldenGoals = 0;
    this.roverBestSec = null;
    this.bellStrikes = 0; // total bell strikes this expedition
    this.colossusKills = 0;
    this.executions = 0;
    this.wantedPurges = 0;
    this.secondWinds = 0;
    this.convoyBreaches = 0;
    this.phaseParries = 0;
    this.synthCalibrated = false;
    this.finaleCompleted = false;
    this.crewMet = false; // said hello to all four, once they were up
    this.podHoloCycled = false;
    this.medScanned = false;
    this.hydroMisted = false;
    this.wreckSalvaged = false;
  }

  // Re-read the stored codex (an empty store means a fresh expedition) and
  // replace this tab's in-memory progress with it. Never writes storage.
  // onReload receives { erased, overflow, failedMutations }: erased is true
  // when another tab started a new expedition or reset everything — the store
  // is verified empty, or it now holds a different expedition. Pending deferred
  // pack deltas and journaled immediate mutations are preserved and replayed in
  // chronological order on same-expedition reloads, and dropped only on
  // verified erase / new expedition / corrupt lock.
  reload({ scheduleFlush = true } = {}) {
    if (!this.persist) return { ok: true, erased: false, overflow: null, failedMutations: 0 };
    const peek = storage.getJSON(CODEX_KEY, { quarantine: true, backupKey: CODEX_BACKUP_KEY });
    if (!peek.ok && !peek.corrupt) {
      return { ok: false, erased: false, overflow: null, failedMutations: 0 };
    }
    const hadDirty = this._dirty;
    const pendingOps = this._pendingOps;
    const was = this._expedition;
    this._cancelFlushTimer();
    this._epoch += 1;
    this._clearProgress();
    this._stored = peek.raw;
    if (peek.ok && peek.value && typeof peek.value === 'object' && !Array.isArray(peek.value)) {
      this._applyData(peek.value);
    }
    const verifiedEmpty = peek.ok && (peek.raw === null || peek.raw === '');
    const newExpedition = was !== null && this._expedition !== null && this._expedition !== was;
    const erased = verifiedEmpty || newExpedition;

    let overflow = null;
    let appliedDeltas = null;
    let failedMutations = 0;
    if (erased || peek.corrupt) {
      this._dirty = false;
      this._pendingOps = null;
    } else if (hadDirty) {
      if (pendingOps && pendingOps.length > 0) {
        const reconciled = this._reconcilePendingOps(pendingOps);
        overflow = reconciled.overflow;
        appliedDeltas = reconciled.appliedDeltas;
        failedMutations = reconciled.failedMutations;
        this._pendingOps = reconciled.ops.length > 0 ? reconciled.ops : null;
        this._dirty = reconciled.ops.length > 0;
      } else {
        this._pendingOps = null;
        this._dirty = true;
      }
      if (this._dirty && scheduleFlush) this._scheduleFlush();
    } else {
      this._dirty = false;
      this._pendingOps = null;
    }

    this.onReload({ erased, overflow, failedMutations });
    if (overflow) {
      const summary = Object.entries(overflow)
        .map(([id, n]) => `${n} ${ITEMS[id]?.name ?? id}`)
        .join(', ');
      this.onNotify('PACK FULL', `Could not fit ${summary} after syncing with another tab.`);
      this.onPackConflict({ overflow: { ...overflow }, applied: appliedDeltas ? { ...appliedDeltas } : {} });
    }
    if (failedMutations > 0) {
      const noun = failedMutations === 1 ? 'action' : 'actions';
      this.onNotify('SYNC CONFLICT', `Could not replay ${failedMutations} pending ${noun} after syncing with another tab.`);
      this.onMutationConflict({ count: failedMutations });
    }
    this.onChange();
    return { ok: true, erased, overflow, failedMutations };
  }

  // Storage events arrive asynchronously (and not at all for a no-op write),
  // so before mutating, compare the store with what this tab last read or
  // wrote: if another tab changed it meanwhile, adopt that first so the next
  // _save() builds on it instead of overwriting it with a stale snapshot.
  syncFromStorage({ scheduleFlush = true } = {}) {
    if (!this.persist) return { ok: true, reloaded: false, erased: false, overflow: null, failedMutations: 0 };
    const res = storage.getItem(CODEX_KEY, { suppressStatus: true });
    if (!res.ok) return { ok: false, reloaded: false, erased: false, overflow: null, failedMutations: 0 };
    if (res.value !== this._stored) {
      const { ok, erased, overflow, failedMutations } = this.reload({ scheduleFlush });
      if (!ok) return { ok: false, reloaded: false, erased: false, overflow: null, failedMutations: 0 };
      return { ok: true, reloaded: true, erased, overflow, failedMutations };
    }
    return { ok: true, reloaded: false, erased: false, overflow: null, failedMutations: 0 };
  }

  _scheduleFlush() {
    if (!this.persist || this._flushTimer !== null) return;
    const timer = setTimeout(() => {
      this._flushTimer = null;
      this.flush();
    }, this._flushDelayMs);
    timer?.unref?.();
    this._flushTimer = timer;
  }

  _cancelFlushTimer() {
    if (this._flushTimer !== null) {
      clearTimeout(this._flushTimer);
      this._flushTimer = null;
    }
  }

  get _pendingPackDeltas() {
    if (!this._pendingOps) return null;
    let merged = null;
    for (const op of this._pendingOps) {
      if (op.kind !== 'pack') continue;
      merged ??= Object.create(null);
      for (const [id, delta] of Object.entries(op.deltas)) {
        if (!delta) continue;
        const next = (merged[id] ?? 0) + delta;
        if (next === 0) delete merged[id];
        else merged[id] = next;
      }
    }
    return merged && Object.keys(merged).length > 0 ? merged : null;
  }

  get _pendingMutations() {
    if (!this._pendingOps) return null;
    const list = [];
    for (const op of this._pendingOps) {
      if (op.kind === 'mutation') list.push(op.replay);
    }
    return list.length > 0 ? list : null;
  }

  _recordPackDeltas(before) {
    if (!before) return;
    let diffs = null;
    for (const k of Object.keys(this.pack)) {
      const diff = (this.pack[k] ?? 0) - (before[k] ?? 0);
      if (diff !== 0) {
        diffs ??= Object.create(null);
        diffs[k] = (diffs[k] ?? 0) + diff;
      }
    }
    for (const k of Object.keys(before)) {
      if (!Object.hasOwn(this.pack, k)) {
        const diff = -(before[k] ?? 0);
        if (diff !== 0) {
          diffs ??= Object.create(null);
          diffs[k] = (diffs[k] ?? 0) + diff;
        }
      }
    }
    if (!diffs) return;
    const ops = (this._pendingOps ??= []);
    const tail = ops[ops.length - 1];
    // Coalesce adjacent deferred pack-delta groups only; preserve boundaries
    // across intervening immediate operations.
    if (tail && tail.kind === 'pack') {
      for (const [k, diff] of Object.entries(diffs)) {
        const next = (tail.deltas[k] ?? 0) + diff;
        if (next === 0) delete tail.deltas[k];
        else tail.deltas[k] = next;
      }
      if (Object.keys(tail.deltas).length === 0) {
        ops.pop();
        if (ops.length === 0) this._pendingOps = null;
      }
    } else {
      ops.push({ kind: 'pack', deltas: diffs });
    }
  }

  _reconcilePackDeltas(deltas) {
    const capacity = packCapacity(this.upgrades, this._packCargoBonus);
    const applied = Object.create(null);
    let overflow = null;
    let hasApplied = false;

    // Apply negative deltas first so freed slots are available to positive deltas.
    for (const [id, delta] of Object.entries(deltas)) {
      if (!delta || delta >= 0) continue;
      const cur = this.pack[id] ?? 0;
      const next = Math.max(0, cur + delta);
      const actual = next - cur;
      if (actual !== 0) {
        this.pack[id] = next;
        applied[id] = actual;
        hasApplied = true;
      }
    }

    // Apply positive deltas bounded by shared Pack.room capacity and item limits.
    for (const [id, delta] of Object.entries(deltas)) {
      if (!delta || delta <= 0) continue;
      const cur = this.pack[id] ?? 0;
      const room = Object.hasOwn(ITEMS, id)
        ? packRoom(this.pack, id, capacity)
        : Infinity;
      const admit = Math.min(delta, room);
      const dropped = delta - admit;
      if (admit > 0) {
        this.pack[id] = cur + admit;
        applied[id] = (applied[id] ?? 0) + admit;
        hasApplied = true;
      }
      if (dropped > 0) {
        overflow ??= Object.create(null);
        overflow[id] = (overflow[id] ?? 0) + dropped;
      }
    }

    return { applied, overflow, hasApplied };
  }

  _reconcilePendingOps(pendingOps) {
    const ops = [];
    let overflow = null;
    let appliedDeltas = null;
    let failedMutations = 0;

    for (const op of pendingOps) {
      if (op.kind === 'pack') {
        const reconciled = this._reconcilePackDeltas(op.deltas);
        if (reconciled.overflow) {
          overflow ??= Object.create(null);
          for (const [id, n] of Object.entries(reconciled.overflow)) {
            overflow[id] = (overflow[id] ?? 0) + n;
          }
        }
        if (reconciled.hasApplied) {
          ops.push({ kind: 'pack', deltas: reconciled.applied });
          appliedDeltas ??= Object.create(null);
          for (const [id, n] of Object.entries(reconciled.applied)) {
            appliedDeltas[id] = (appliedDeltas[id] ?? 0) + n;
          }
        }
      } else if (op.kind === 'mutation') {
        const res = op.replay();
        if (res !== false) {
          ops.push(op);
          if (res && typeof res === 'object' && res.overflow) {
            overflow ??= Object.create(null);
            for (const [id, n] of Object.entries(res.overflow)) {
              overflow[id] = (overflow[id] ?? 0) + n;
            }
          }
        } else if (op.critical) {
          failedMutations += 1;
        }
      }
    }

    return { ops, overflow, appliedDeltas, failedMutations };
  }

  _queuePendingMutation(replay, { critical = false } = {}) {
    if (!this.persist || typeof replay !== 'function') return;
    (this._pendingOps ??= []).push({ kind: 'mutation', replay, critical });
  }

  _deferMutation(replay, opts) {
    if (!this.persist) return false;
    this._dirty = true;
    this._queuePendingMutation(replay, opts);
    this._scheduleFlush();
    return true;
  }

  _syncBeforeMutation() {
    if (!this.persist) return true;
    if (this._dirty) {
      const { ok, erased } = this.syncFromStorage({ scheduleFlush: false });
      if (!ok) {
        this._cancelFlushTimer();
        return false;
      }
      if (!erased && this._dirty) {
        this._save();
      }
      return true;
    }
    const { ok } = this.syncFromStorage();
    return ok;
  }

  // Persist a mutation only when storage was verified in sync; if the pre-save
  // read failed (e.g. getItem threw while setItem still works), keep the
  // in-memory mutation and journal it for reconciliation on recovery rather
  // than writing a stale snapshot that would clobber another tab's progress.
  _commitMutation(syncOk, replay, opts) {
    if (!this.persist) return false;
    if (!syncOk) {
      this._dirty = true;
      this._queuePendingMutation(replay, opts);
      return false;
    }
    const saved = this._save();
    if (!saved) {
      this._dirty = true;
      this._queuePendingMutation(replay, opts);
    }
    return saved;
  }

  // Synchronously persist any pending deferred writes without losing queued
  // pack deltas if another tab updated the same expedition in the meantime.
  // Returns true only when storage was actually written; on a failed write,
  // retains dirty state and retryable deltas so a later flush (e.g. pagehide)
  // can persist them once storage recovers.
  flush() {
    this._cancelFlushTimer();
    if (!this._dirty || !this.persist) return false;
    const { ok, erased } = this.syncFromStorage({ scheduleFlush: false });
    if (!ok || erased || !this._dirty) return false;
    return this._save();
  }

  _load() {
    const res = storage.getJSON(CODEX_KEY, { quarantine: true, backupKey: CODEX_BACKUP_KEY });
    this._stored = res.ok || res.corrupt ? res.raw : null; // what syncFromStorage() compares the store against
    if (!res.ok || !res.value || typeof res.value !== 'object' || Array.isArray(res.value)) return res;
    this._applyData(res.value);
    return res;
  }

  _applyData(d) {
    // Carry future fields through saves without exposing unknown items to gameplay.
    const { pack: storedPack, ...fields } = d;
    this._unknown = { ...fields, pack: {} };
    if (typeof d.expedition === 'string') this._expedition = d.expedition;
    for (const k of ['visitedSystems', 'fieldSurveys', 'clearedSectors', 'anomalies', 'dreadnoughts']) {
      if (!Array.isArray(d[k])) continue;
      for (const id of d[k]) {
        if (typeof id !== 'string' || !Object.hasOwn(SYSTEM_BY_ID, id) || id === 'solis-iv') continue;
        this.visitedSystems.add(id);
        this[k].add(id);
      }
    }
    if (Array.isArray(d.evaPods)) {
      for (const id of d.evaPods) {
        if (typeof id === 'string' && id.length > 0) this.evaPods.add(id);
      }
    }
    if (Array.isArray(d.zones)) d.zones.forEach((v) => this.zones.add(v));
    if (Array.isArray(d.crystals)) d.crystals.forEach((v) => this.crystals.add(v));
    if (Array.isArray(d.crystalTypes)) d.crystalTypes.forEach((v) => this.crystalTypes.add(v));
    if (Array.isArray(d.logs)) d.logs.forEach((v) => this.logs.add(v));
    if (Array.isArray(d.roosts)) for (const n of d.roosts) {
      if (Number.isInteger(n) && n >= 0 && n < 3) this.roosts.add(n);
    }
    if (this.roosts.size === 3) this.logs.add('canopy');
    else this.logs.delete('canopy');
    if (Array.isArray(d.milestones)) d.milestones.forEach((v) => this.milestones.add(v));
    if (Array.isArray(d.gates)) d.gates.forEach((v) => this.gates.add(v));
    if (Array.isArray(d.hullNodes)) d.hullNodes.forEach((v) => this.hullNodes.add(v));
    // Only a specimen with text name/band can render on the Survey Lab display.
    if (isSpecimen(d.lastCrystal)) this.lastCrystal = d.lastCrystal;
    if (isCount(d.orbBest)) this.orbBest = d.orbBest;
    if (isCount(d.orbBestStreak)) this.orbBestStreak = d.orbBestStreak;
    if (isCount(d.goldenGoals)) this.goldenGoals = d.goldenGoals;
    if (Number.isFinite(d.roverBestSec) && d.roverBestSec > 0) this.roverBestSec = d.roverBestSec;
    if (Array.isArray(d.circuitMedals)) d.circuitMedals.forEach((v) => this.circuitMedals.add(v));
    // Saves from before medals existed carry only roverBestSec: backfill the
    // tier that best lap already earned so the Codex agrees with the HUD.
    if (this.roverBestSec !== null && this.roverBestSec > 0) {
      const m = circuitMedal(this.roverBestSec);
      if (m) this.circuitMedals.add(m.id);
    }
    if (Array.isArray(d.echoShards)) d.echoShards.forEach((v) => this.echoShards.add(v));
    if (Array.isArray(d.starCatches)) d.starCatches.forEach((v) => this.starCatches.add(v));
    if (Array.isArray(d.resonance)) d.resonance.forEach((v) => this.resonance.add(v));
    if (Array.isArray(d.songs)) d.songs.forEach((v) => this.songs.add(v));
    if (Array.isArray(d.heard)) d.heard.forEach((v) => this.heard.add(v));
    if (Array.isArray(d.scannedBio)) d.scannedBio.forEach((v) => this.scannedBio.add(v));
    if (Array.isArray(d.skills)) d.skills.forEach((v) => this.skills.add(v));
    if (Array.isArray(d.upgrades)) d.upgrades.forEach((v) => this.upgrades.add(v));
    // Tinkerer tracks every workbench upgrade: saves from when there were seven
    // re-earn it once any newer upgrade is built.
    if (this.milestones.has('tinkerer') && Object.keys(UPGRADES).some((id) => !this.upgrades.has(id))) {
      this.milestones.delete('tinkerer');
    }
    if (Array.isArray(d.caches)) d.caches.forEach((v) => this.caches.add(v));
    if (storedPack && typeof storedPack === 'object' && !Array.isArray(storedPack)) {
      this._unknown.pack = Object.fromEntries(Object.entries(storedPack).filter(([id, count]) =>
        !Object.hasOwn(ITEMS, id) && isCount(count)));
      for (const id of Object.keys(ITEMS)) if (isCount(storedPack[id])) this.pack[id] = storedPack[id];
    }
    if (Array.isArray(d.gear)) d.gear.forEach((v) => this.gear.add(v));
    // The jetpack used to come with the suit: an expedition that had already
    // been outside keeps it.
    else if (this.zones.has('outdoors')) this.gear.add('jetpack');
    if (isCount(d.bellStrikes)) this.bellStrikes = d.bellStrikes;
    if (isCount(d.colossusKills)) this.colossusKills = d.colossusKills;
    if (isCount(d.executions)) this.executions = d.executions;
    if (isCount(d.wantedPurges)) this.wantedPurges = d.wantedPurges;
    if (isCount(d.secondWinds)) this.secondWinds = d.secondWinds;
    if (isCount(d.convoyBreaches)) this.convoyBreaches = d.convoyBreaches;
    if (isCount(d.phaseParries)) this.phaseParries = d.phaseParries;
    if (d.synthCalibrated) this.synthCalibrated = true;
    if (d.finaleCompleted) this.finaleCompleted = true;
    if (d.crewMet) this.crewMet = true;
    if (d.podHoloCycled) this.podHoloCycled = true;
    if (d.medScanned) this.medScanned = true;
    if (d.hydroMisted) this.hydroMisted = true;
    if (d.wreckSalvaged) this.wreckSalvaged = true;
    this.armory = readArmory(d.armory);
    this.ordnance = readOrdnance(d.ordnance);
    this.exocraftMods = readExocraftMods(d.exocraftMods);
    this.shipArmory = readShipArmory(d.shipArmory);
    this.cyberware = readCyberware(d.cyberware);
    this.relics = readRelics(d.relics);
    this.contraband = readContraband(d.contraband);
    this.mastery = readMastery(d.mastery);
    this.fleet = readFleet(d.fleet);
    this.crucible = readCrucible(d.crucible);
    if (d.styleBest && typeof d.styleBest === 'object') {
      const r = typeof d.styleBest.rank === 'string' && STYLE_RANK_IDS.includes(d.styleBest.rank) ? d.styleBest.rank : 'D';
      const sc = isCount(d.styleBest.score) ? d.styleBest.score : 0;
      this.styleBest = { rank: r, score: sc };
    }
    this.companion = readCompanion(d.companion);
    this.loadouts = readLoadouts(d.loadouts);
    if (typeof d.wingmanMode === 'string' && WINGMAN_MODE_IDS.includes(d.wingmanMode)) {
      this.wingmanMode = d.wingmanMode;
    }
    if (typeof d.actionSkill === 'string' && ACTION_SKILL_IDS.includes(d.actionSkill)) {
      this.actionSkill = d.actionSkill;
    }
    if (Array.isArray(d.phaseRifts)) {
      const validIds = new Set(PHASE_RIFT_SITES.map((s) => s.id));
      for (const id of d.phaseRifts) if (validIds.has(id)) this.phaseRifts.add(id);
    }
    if (Array.isArray(d.phaseSanctums)) {
      const validSanctumIds = new Set(PHASE_SANCTUM_SITES.map((s) => s.id));
      for (const id of d.phaseSanctums) if (validSanctumIds.has(id)) this.phaseSanctums.add(id);
    }
    if (Array.isArray(d.skyRails)) {
      const validRailIds = new Set(SKY_RAIL_LINES.map((s) => s.id));
      for (const id of d.skyRails) if (validRailIds.has(id)) this.skyRails.add(id);
    }
    if (Array.isArray(d.skyIslands)) {
      const validIslandIds = new Set(SKY_ISLAND_SITES.map((s) => s.id));
      for (const id of d.skyIslands) if (validIslandIds.has(id)) this.skyIslands.add(id);
    }
    if (Array.isArray(d.choirVaults)) {
      const validVaultIds = new Set(CHOIR_VAULT_SITES.map((s) => s.id));
      for (const id of d.choirVaults) if (validVaultIds.has(id)) this.choirVaults.add(id);
    }
    this.bounties = readBounties(d.bounties);
    this.operations = readOperations(d.operations);
    loadDispatches(this, d);
  }

  hasProgress() {
    for (const k of PROGRESS_SETS) {
      if (k === 'visitedSystems') {
        for (const id of this.visitedSystems) {
          if (id !== 'solis-iv') return true;
        }
      } else if (k === 'zones') {
        // A lone starting zone ('bay' or 'cryo' during the opening intro) is
        // logged on entry and is not meaningful progress on its own; visiting
        // any other zone or reaching both ('cryo' -> 'bay') counts as progress.
        if (this.zones.size > 1) return true;
        for (const id of this.zones) {
          if (id !== 'bay' && id !== 'cryo') return true;
        }
      } else if (this[k].size > 0) {
        return true;
      }
    }
    if (Array.isArray(this.dials) && this.dials.some((v) => v > 0)) return true;
    if (Object.values(this.pack).some((v) => v > 0)) return true;
    if (this.armory && (
      this.armory.equipped !== 'rook'
      || this.armory.finds.length > 0
      || (Array.isArray(this.armory.mods) && this.armory.mods.length > 0)
      || (this.armory.fitted && Object.keys(this.armory.fitted).length > 0)
    )) return true;
    if (this.ordnance && (
      this.ordnance.equipped !== 'frag'
      || (Array.isArray(this.ordnance.owned) && this.ordnance.owned.some((id) => id !== 'frag'))
    )) return true;
    if (this.exocraftMods && (
      (Array.isArray(this.exocraftMods.owned) && this.exocraftMods.owned.length > 0)
      || (Array.isArray(this.exocraftMods.equipped) && this.exocraftMods.equipped.length > 0)
    )) return true;
    if (this.shipArmory && (
      (Array.isArray(this.shipArmory.mods) && this.shipArmory.mods.length > 0)
      || (Array.isArray(this.shipArmory.equipped) && this.shipArmory.equipped.length > 0)
    )) return true;
    if (this.cyberware && (
      (Array.isArray(this.cyberware.owned) && this.cyberware.owned.length > 0)
      || (this.cyberware.equipped && Object.values(this.cyberware.equipped).some(Boolean))
    )) return true;
    if (this.relics && (
      (Array.isArray(this.relics.owned) && this.relics.owned.length > 0)
      || (this.relics.equipped && Object.values(this.relics.equipped).some(Boolean))
    )) return true;
    if (this.contraband && (
      (Array.isArray(this.contraband.ownedProtocols) && this.contraband.ownedProtocols.length > 0)
      || Boolean(this.contraband.equippedProtocol)
      || (this.contraband.anointments && Object.keys(this.contraband.anointments).length > 0)
      || this.contraband.forgeCount > 0
      || this.contraband.trades > 0
    )) return true;
    if (this.mastery && (this.mastery.xp > 0 || Object.values(this.mastery.stats || {}).some((v) => v > 0))) return true;
    if (this.fleet && (this.fleet.owned?.length > 0 || this.fleet.completedCount > 0 || this.fleet.active?.length > 0)) return true;
    if (this.crucible && (this.crucible.bestWave > 0 || this.crucible.totalWaves > 0 || this.crucible.clears > 0)) return true;
    if (this.styleBest && (this.styleBest.score > 0 || this.styleBest.rank !== 'D')) return true;
    if (this.companion && (this.companion.bonded || this.companion.pets > 0)) return true;
    if (this.loadouts && Object.keys(this.loadouts).length > 0) return true;
    if (this.wingmanMode && this.wingmanMode !== 'overwatch') return true;
    if (this.actionSkill && this.actionSkill !== 'supernova') return true;
    if (this.bounties && (this.bounties.completedCount > 0 || this.bounties.streak > 0 || this.bounties.active?.some((a) => a.progress > 0))) return true;
    if (hasOperationProgress(this.operations)) return true;
    if (this.lastCrystal !== null) return true;
    if (this.orbBest > 0 || this.orbBestStreak > 0 || this.goldenGoals > 0 || this.bellStrikes > 0 || this.colossusKills > 0 || this.executions > 0 || this.wantedPurges > 0 || this.secondWinds > 0 || this.convoyBreaches > 0 || this.phaseParries > 0) return true;
    if (this.roverBestSec !== null && this.roverBestSec > 0) return true;
    return Boolean(
      this.synthCalibrated || this.finaleCompleted || this.crewMet
      || this.podHoloCycled || this.medScanned || this.hydroMisted || this.wreckSalvaged,
    );
  }

  _save() {
    if (!this.persist) return false;
    // Saves from before expedition ids get one on their first write.
    const expedition = this._expedition ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const res = storage.setJSON(CODEX_KEY, {
      ...this._unknown,
      expedition,
      zones: [...this.zones],
      crystals: [...this.crystals],
      crystalTypes: [...this.crystalTypes],
      logs: [...this.logs],
      milestones: [...this.milestones],
      gates: [...this.gates],
      hullNodes: [...this.hullNodes],
      lastCrystal: this.lastCrystal,
      orbBest: this.orbBest,
      orbBestStreak: this.orbBestStreak,
      goldenGoals: this.goldenGoals,
      roverBestSec: this.roverBestSec,
      circuitMedals: [...this.circuitMedals],
      echoShards: [...this.echoShards],
      starCatches: [...this.starCatches],
      resonance: [...this.resonance],
      songs: [...this.songs],
      heard: [...this.heard],
      scannedBio: [...this.scannedBio],
      skills: [...this.skills],
      gear: [...this.gear],
      upgrades: [...this.upgrades],
      caches: [...this.caches],
      pack: { ...this._unknown.pack, ...this.pack },
      armory: this.armory,
      ordnance: this.ordnance,
      exocraftMods: this.exocraftMods,
      shipArmory: this.shipArmory,
      cyberware: this.cyberware,
      relics: this.relics,
      contraband: this.contraband,
      mastery: this.mastery,
      fleet: this.fleet,
      crucible: this.crucible,
      styleBest: this.styleBest,
      companion: this.companion,
      loadouts: this.loadouts,
      ...(this.wingmanMode ? { wingmanMode: this.wingmanMode } : {}),
      ...(this.actionSkill ? { actionSkill: this.actionSkill } : {}),
      phaseRifts: [...this.phaseRifts],
      phaseSanctums: [...this.phaseSanctums],
      anomalies: [...this.anomalies],
      dreadnoughts: [...this.dreadnoughts],
      evaPods: [...this.evaPods],
      skyRails: [...this.skyRails],
      skyIslands: [...this.skyIslands],
      choirVaults: [...this.choirVaults],
      bounties: this.bounties,
      operations: this.operations,
      dispatches: [...this.dispatches],
      dials: this.dials,
      visitedSystems: [...this.visitedSystems],
      fieldSurveys: [...this.fieldSurveys],
      clearedSectors: [...this.clearedSectors],
      roosts: [...this.roosts],
      bellStrikes: this.bellStrikes,
      colossusKills: this.colossusKills,
      executions: this.executions,
      wantedPurges: this.wantedPurges,
      secondWinds: this.secondWinds,
      convoyBreaches: this.convoyBreaches,
      phaseParries: this.phaseParries,
      synthCalibrated: this.synthCalibrated,
      finaleCompleted: this.finaleCompleted,
      crewMet: this.crewMet,
      podHoloCycled: this.podHoloCycled,
      medScanned: this.medScanned,
      hydroMisted: this.hydroMisted,
      wreckSalvaged: this.wreckSalvaged,
    });
    if (res.ok) {
      this._expedition = expedition;
      this._stored = res.raw;
      this._dirty = false;
      this._pendingOps = null;
      this._cancelFlushTimer();
    }
    return Boolean(res.ok);
  }

  markHeard(id) {
    if (this.heard.has(id)) return false;
    this.heard.add(id);
    this._deferMutation(() => {
      if (this.heard.has(id)) return false;
      this.heard.add(id);
      return true;
    });
    return true;
  }

  recordBioScan(id) {
    if (this.scannedBio.has(id)) return false;
    this.scannedBio.add(id);
    this._deferMutation(() => {
      if (this.scannedBio.has(id)) return false;
      this.scannedBio.add(id);
      return true;
    });
    this.onChange();
    return true;
  }

  recordOperationClear(opId, difficulty, medal, elapsedSec, mutators = []) {
    const res = recordOperationClear(this.operations, opId, difficulty, medal, elapsedSec, mutators);
    if (!res) return null;
    this._deferMutation(() => Boolean(recordOperationClear(this.operations, opId, difficulty, medal, elapsedSec)));
    this.unlockMilestone('frontierOps');
    if (medal === 'gold' || difficulty === 'apex') this.unlockMilestone('apexOperator');
    this.onChange();
    return res;
  }

  unlockSkill(id) {
    if (this.skills.has(id)) return false;
    this.skills.add(id);
    this._deferMutation(() => {
      if (this.skills.has(id)) return false;
      this.skills.add(id);
      return true;
    });
    this.onChange();
    return true;
  }

  respecSkills() {
    if (!this.skills.size) return false;
    this.skills.clear();
    this._deferMutation(() => {
      if (!this.skills.size) return false;
      this.skills.clear();
      return true;
    });
    this.onChange();
    return true;
  }

  reset() {
    this._cancelFlushTimer();
    this._dirty = false;
    this._pendingOps = null;
    this._epoch += 1;
    this._clearProgress();
    this.pinnedWaypoint = null;
    this.orbScore = 0;
    if (this.persist) {
      const res = storage.removeItem(CODEX_KEY);
      if (res.ok) this._stored = null;
    }
    this.onChange();
  }

  markFlag(key) {
    if (this[key]) return false;
    this[key] = true;
    this._deferMutation(() => {
      if (this[key]) return false;
      this[key] = true;
      return true;
    });
    this.onChange();
    return true;
  }

  // One change to the field pack: sync, change, save. Mining calls this several
  // times a second, so unlike the other records it does not fire onChange and
  // can coalesce hot additive writes via `{ defer: true }`.
  edit(fn, { defer = false, replay = null } = {}) {
    if (defer) {
      const before = this.persist ? { ...this.pack } : null;
      if (fn() === false) return false;
      if (this.persist) {
        this._dirty = true;
        this._recordPackDeltas(before);
        this._scheduleFlush();
      }
      return true;
    }
    const syncOk = this._syncBeforeMutation();
    if (fn() === false) return false;
    this._commitMutation(syncOk, replay ?? fn, { critical: true });
    return true;
  }

  recordOrbGoal(streak = 1, golden = false) {
    // A golden bonus goal scores three points (a triple-point shot through a
    // golden window) instead of the usual single point.
    const prevBest = this.orbBest;
    this.orbScore += golden ? 3 : 1;
    if (this.orbScore > this.orbBest) this.orbBest = this.orbScore;
    if (streak > this.orbBestStreak) this.orbBestStreak = streak;
    if (golden) this.goldenGoals += 1;
    const scoreAtGoal = this.orbScore;
    this._deferMutation(() => {
      if (scoreAtGoal > this.orbBest) this.orbBest = scoreAtGoal;
      if (streak > this.orbBestStreak) this.orbBestStreak = streak;
      if (golden) this.goldenGoals += 1;
      return true;
    });
    this.unlockMilestone('orb');
    this.onChange();
    return { score: this.orbScore, best: this.orbBest, bestStreak: this.orbBestStreak, streak, golden, isBest: this.orbBest > prevBest };
  }

  recordRoverLap(sec) {
    // Judge on the rounded, displayed time so stored best and medal agree.
    sec = Math.round(sec * 100) / 100;
    const medal = circuitMedal(sec);
    const isBest = this.roverBestSec === null || sec < this.roverBestSec;
    if (isBest) this.roverBestSec = sec;
    // A medal tier is a one-time earned record: track only the first lap that
    // earns it, so the medal ceremony fires once per tier, not per lap.
    const isNewMedal = Boolean(medal) && !this.circuitMedals.has(medal.id);
    if (isNewMedal) this.circuitMedals.add(medal.id);
    this._deferMutation(() => {
      let changed = false;
      if (this.roverBestSec === null || sec < this.roverBestSec) {
        this.roverBestSec = sec;
        changed = true;
      }
      if (medal && !this.circuitMedals.has(medal.id)) {
        this.circuitMedals.add(medal.id);
        changed = true;
      }
      return changed;
    });
    this.unlockMilestone('circuit');
    this.onChange();
    return { sec, best: this.roverBestSec, isBest, medal, isNewMedal };
  }

  recordStarCatch() {
    const id = `star-${this.starCatches.size + 1}`;
    this.starCatches.add(id);
    this._deferMutation(() => {
      this.starCatches.add(`star-${this.starCatches.size + 1}`);
      if (this.starCatches.size >= 3) this.milestones.add('skywatch');
      return true;
    });
    // Three caught comets make the Skywatcher milestone — once per expedition.
    if (this.starCatches.size >= 3) this.unlockMilestone('skywatch');
    this.onChange();
    return { count: this.starCatches.size, milestone: this.milestones.has('skywatch') };
  }

  recordEchoShard(shardId) {
    if (this.echoShards.has(shardId)) return { count: this.echoShards.size, isNew: false };
    this.echoShards.add(shardId);
    this._deferMutation(() => {
      if (this.echoShards.has(shardId)) return false;
      this.echoShards.add(shardId);
      if (this.echoShards.size === 5) this.milestones.add('echo');
      return true;
    });
    // A full belt sweep is the Echo Hunter milestone — once per expedition.
    if (this.echoShards.size === 5) this.unlockMilestone('echo');
    this.onChange();
    return { count: this.echoShards.size, isNew: true };
  }

  // First landing on each of the three high caps. Save the last stamp and
  // its flight recorder together, including when another tab just landed.
  recordRoost(n) {
    if (!Number.isInteger(n) || n < 0 || n >= 3) return false;
    const syncOk = this._syncBeforeMutation();
    if (this.roosts.has(n)) return false;
    this.roosts.add(n);
    if (this.roosts.size === 3) this.logs.add('canopy');
    this._commitMutation(syncOk, () => {
      if (this.roosts.has(n)) return false;
      this.roosts.add(n);
      if (this.roosts.size === 3) this.logs.add('canopy');
      return true;
    });
    this.onChange();
    return true;
  }

  // One animal's part of the Leviathan's song; `total` parts complete it.
  recordSong(id, total) {
    const isNew = !this.songs.has(id);
    if (isNew) {
      this.songs.add(id);
      this._deferMutation(() => {
        if (this.songs.has(id)) return false;
        this.songs.add(id);
        if (this.songs.size >= total) this.milestones.add('songbook');
        return true;
      });
      if (this.songs.size >= total) this.unlockMilestone('songbook');
      this.onChange();
    }
    return { count: this.songs.size, isNew };
  }

  recordBellRing(speciesIdx) {
    // Every strike counts toward the tally (the codex tracks the five species
    // and the strike count, not the order).
    this.bellStrikes += 1;
    const isNew = !this.resonance.has(speciesIdx);
    this.resonance.add(speciesIdx);
    this._deferMutation(() => {
      this.bellStrikes += 1;
      this.resonance.add(speciesIdx);
      if (this.resonance.size >= 5) this.milestones.add('carillon');
      return true;
    });
    // All five species rung is the Carillon milestone — once per expedition.
    if (this.resonance.size >= 5) this.unlockMilestone('carillon');
    this.onChange();
    return { count: this.resonance.size, strikes: this.bellStrikes, isNew };
  }

  visitZone(zoneId) {
    if (!zoneId || this.zones.has(zoneId)) return false; // checked every frame: no storage read
    this.zones.add(zoneId);
    this._deferMutation(() => {
      if (this.zones.has(zoneId)) return false;
      this.zones.add(zoneId);
      return true;
    });
    this.onChange();
    return true;
  }

  // Discover a species without scanning a cluster: the Resonant Choir Spire
  // plays the full chorus through a landmark, not a scan — the species it
  // reveals still counts as a discovery (it is rare and otherwise scary to
  // find), so the survey log and the chapter-2 task both advance.
  discoverSpecies(typeIndex) {
    const type = CRYSTAL_TYPES[typeIndex % CRYSTAL_TYPES.length];
    const isNewType = !this.crystalTypes.has(type.id);
    if (!isNewType) return { type, isNewType: false };
    this.crystalTypes.add(type.id);
    this.lastCrystal = type;
    this._deferMutation(() => {
      if (this.crystalTypes.has(type.id)) return false;
      this.crystalTypes.add(type.id);
      this.lastCrystal = type;
      return true;
    });
    this.onNotify('NEW SPECIMEN CATALOGUED', `${type.name} · ${type.band}`);
    this.onChange();
    return { type, isNewType: true };
  }

  scanCrystal(index, typeIndex) {
    const syncOk = this._syncBeforeMutation();
    const type = CRYSTAL_TYPES[typeIndex % CRYSTAL_TYPES.length];
    const isNewCluster = !this.crystals.has(index);
    const isNewType = !this.crystalTypes.has(type.id);
    this.crystals.add(index);
    this.crystalTypes.add(type.id);
    this.lastCrystal = type;
    this._commitMutation(syncOk, () => {
      this.crystals.add(index);
      this.crystalTypes.add(type.id);
      this.lastCrystal = type;
      return true;
    });
    if (isNewType) {
      this.onNotify('NEW SPECIMEN CATALOGUED', `${type.name} · ${type.band}`);
    } else if (isNewCluster) {
      this.onNotify('CRYSTAL RESONANCE LOGGED', `${type.name} (#${this.crystals.size} scanned)`);
    }
    this.onChange();
    return { type, isNewCluster, isNewType };
  }

  unlockLog(id) {
    const entry = CREW_LOGS[id];
    if (!entry) return null;
    const isNew = !this.logs.has(id);
    if (isNew) {
      this.logs.add(id);
      this._deferMutation(() => {
        if (this.logs.has(id)) return false;
        this.logs.add(id);
        return true;
      });
      this.onNotify('LOG RECOVERED', `${entry.title} — ${entry.author}`);
      this.onChange();
    }
    return { entry, isNew };
  }

  unlockMilestone(key) {
    const m = MILESTONES[key];
    if (!m || this.milestones.has(key)) return false; // checked every frame: no storage read
    this.milestones.add(key);
    this._deferMutation(() => {
      if (this.milestones.has(key)) return false;
      this.milestones.add(key);
      return true;
    });
    this.onNotify('SURVEY MILESTONE', m.title);
    this.onChange();
    return true;
  }

  calibrateHullNode(id, name, total) {
    if (this.hullNodes.has(id)) return false;
    this.hullNodes.add(id);
    this._deferMutation(() => {
      if (this.hullNodes.has(id)) return false;
      this.hullNodes.add(id);
      if (this.hullNodes.size >= total) this.milestones.add('hullSurvey');
      return true;
    });
    this.onNotify('HULL SENSOR RECALIBRATED', `${name} · ${this.hullNodes.size}/${total} nodes aligned`);
    if (this.hullNodes.size >= total) this.unlockMilestone('hullSurvey');
    this.onChange();
    return true;
  }

  passGate(idx) {
    const isNew = !this.gates.has(idx);
    if (isNew) {
      this.gates.add(idx);
      this._deferMutation(() => {
        if (this.gates.has(idx)) return false;
        this.gates.add(idx);
        return true;
      });
      this.onNotify('TELEMETRY GATE LOGGED', `Belt Gate ${idx + 1} · ${this.gates.size}/6 passed`);
      this.onChange();
    }
    return isNew;
  }

  setWingmanMode(mode) {
    if (!WINGMAN_MODE_IDS.includes(mode)) return false;
    if (this.wingmanMode === mode) return true;
    const saved = this.edit(() => { this.wingmanMode = mode; });
    if (saved) this.onChange();
    return saved;
  }

  setActionSkill(id) {
    if (!ACTION_SKILL_IDS.includes(id)) return false;
    if (this.actionSkill === id) return true;
    const saved = this.edit(() => { this.actionSkill = id; });
    if (saved) this.onChange();
    return saved;
  }

  harmonizeRift(id) {
    const valid = PHASE_RIFT_SITES.some((s) => s.id === id);
    if (!valid || this.phaseRifts.has(id)) return false;
    let added = false;
    this.edit(() => {
      if (this.phaseRifts.has(id)) return false;
      this.phaseRifts.add(id);
      added = true;
    });
    if (added) this.onChange();
    return added;
  }

  recordAnomaly(systemId) {
    if (!systemId || systemId === 'solis-iv' || !Object.hasOwn(SYSTEM_BY_ID, systemId) || this.anomalies.has(systemId)) {
      return false;
    }
    let added = false;
    this.edit(() => {
      if (this.anomalies.has(systemId)) return false;
      this.visitedSystems.add(systemId);
      this.anomalies.add(systemId);
      added = true;
    });
    if (added) {
      this.unlockLog('anomaly');
      if (this.anomalies.size >= 3) this.unlockMilestone('anomalyHunter');
      this.onChange();
    }
    return added;
  }

  recordEvaPod(podId) {
    if (!podId || typeof podId !== 'string' || this.evaPods.has(podId)) return false;
    let added = false;
    this.edit(() => {
      if (this.evaPods.has(podId)) return false;
      this.evaPods.add(podId);
      added = true;
    });
    if (added) this.onChange();
    return added;
  }

  recordSkyRail(lineId) {
    const valid = SKY_RAIL_LINES.some((l) => l.id === lineId);
    if (!valid || this.skyRails.has(lineId)) return false;
    let added = false;
    this.edit(() => {
      if (this.skyRails.has(lineId)) return false;
      this.skyRails.add(lineId);
      added = true;
    });
    if (added) {
      this.unlockLog('skyRail');
      this.unlockMilestone('skyRail');
      this.onChange();
    }
    return added;
  }

  recordSkyIsland(islandId) {
    const valid = SKY_ISLAND_SITES.some((s) => s.id === islandId);
    if (!valid || this.skyIslands.has(islandId)) return false;
    let added = false;
    this.edit(() => {
      if (this.skyIslands.has(islandId)) return false;
      this.skyIslands.add(islandId);
      added = true;
    });
    if (added) {
      this.unlockLog('aetherIsles');
      this.unlockMilestone('aetherWalker');
      if (this.skyIslands.size >= SKY_ISLAND_SITES.length) this.unlockMilestone('aetherMaster');
      this.onChange();
    }
    return added;
  }

  recordChoirVault(vaultId) {
    const valid = CHOIR_VAULT_SITES.some((s) => s.id === vaultId);
    if (!valid || this.choirVaults.has(vaultId)) return false;
    let added = false;
    this.edit(() => {
      if (this.choirVaults.has(vaultId)) return false;
      this.choirVaults.add(vaultId);
      added = true;
    });
    if (added) {
      this.unlockLog('choirVault');
      this.unlockMilestone('choirVault');
      if (this.choirVaults.size >= CHOIR_VAULT_SITES.length) this.unlockMilestone('vaultMaster');
      this.onChange();
    }
    return added;
  }

  bondCompanion(variant = 'amber') {
    const clean = COMPANION_VARIANT_IDS.includes(variant) ? variant : 'amber';
    let first = false;
    this.edit(() => {
      if (!this.companion) this.companion = readCompanion();
      first = !this.companion.bonded;
      this.companion.bonded = true;
      this.companion.summoned = true;
      this.companion.variant = clean;
      return true;
    });
    if (first) this.unlockMilestone('glimmerBond');
    this.onChange();
    return { first, companion: this.companion };
  }

  setCompanionSummoned(on) {
    if (!this.companion?.bonded) return false;
    const next = Boolean(on);
    if (this.companion.summoned === next) return false;
    this.edit(() => {
      this.companion.summoned = next;
      return true;
    });
    this.onChange();
    return true;
  }

  setCompanionVariant(variant) {
    if (!COMPANION_VARIANT_IDS.includes(variant)) return false;
    this.edit(() => {
      if (!this.companion) this.companion = readCompanion();
      this.companion.variant = variant;
      return true;
    });
    this.onChange();
    return true;
  }

  recordCompanionPet() {
    if (!this.companion?.bonded) return 0;
    this.edit(() => {
      this.companion.pets = (this.companion.pets || 0) + 1;
      return true;
    });
    this.onChange();
    return this.companion.pets;
  }

  recordColossusKill() {
    let first = false;
    this.edit(() => {
      first = this.colossusKills === 0;
      this.colossusKills = (this.colossusKills || 0) + 1;
      return true;
    });
    if (first) this.unlockMilestone('colossusSlayer');
    this.onChange();
    return { first, count: this.colossusKills };
  }

  recordDreadnought(systemId) {
    if (!systemId || !Object.hasOwn(SYSTEM_BY_ID, systemId) || systemId === 'solis-iv') return { first: false, total: this.dreadnoughts.size };
    let first = false;
    this.edit(() => {
      first = !this.dreadnoughts.has(systemId);
      this.visitedSystems.add(systemId);
      this.dreadnoughts.add(systemId);
      return true;
    });
    if (first) this.unlockMilestone('dreadnoughtSlayer');
    this.onChange();
    return { first, total: this.dreadnoughts.size };
  }

  recordExecution() {
    let first = false;
    this.edit(() => {
      first = this.executions === 0;
      this.executions = (this.executions || 0) + 1;
      return true;
    });
    if (first) this.unlockMilestone('kineticFinisher');
    this.onChange();
    return { first, count: this.executions };
  }

  recordWantedPurge(peakTier = 1) {
    let first = false;
    this.edit(() => {
      first = this.wantedPurges === 0;
      this.wantedPurges = (this.wantedPurges || 0) + 1;
      return true;
    });
    if (first || peakTier >= 4) this.unlockMilestone('apexPurger');
    this.onChange();
    return { first, count: this.wantedPurges };
  }

  recordSecondWind() {
    let first = false;
    this.edit(() => {
      first = (this.secondWinds || 0) === 0;
      this.secondWinds = (this.secondWinds || 0) + 1;
      return true;
    });
    if (first) this.unlockMilestone('secondWindHero');
    this.onChange();
    return { first, count: this.secondWinds };
  }

  recordStylePeak(rankId, score = 0) {
    if (!STYLE_RANK_IDS.includes(rankId)) return false;
    const cleanScore = Math.max(0, Math.round(Number(score) || 0));
    let improved = false;
    this.edit(() => {
      if (!this.styleBest) this.styleBest = { rank: 'D', score: 0 };
      if (styleRankIndex(rankId) > styleRankIndex(this.styleBest.rank)) {
        this.styleBest.rank = rankId;
        improved = true;
      }
      if (cleanScore > (this.styleBest.score || 0)) {
        this.styleBest.score = cleanScore;
        improved = true;
      }
      return improved;
    });
    if (styleRankIndex(rankId) >= styleRankIndex('S')) this.unlockMilestone('styleApex');
    if (improved) this.onChange();
    return improved;
  }

  recordCrucibleRun(wavesCleared = 0) {
    const w = Math.max(0, Math.floor(Number(wavesCleared) || 0));
    if (w <= 0) return { bestWave: this.crucible?.bestWave || 0, newRecord: false };
    let newRecord = false;
    this.edit(() => {
      this.crucible = readCrucible(this.crucible);
      if (w > this.crucible.bestWave) {
        this.crucible.bestWave = w;
        newRecord = true;
      }
      this.crucible.totalWaves += w;
      this.crucible.clears += 1;
      return true;
    });
    this.unlockLog('crucible');
    if (w >= 3) this.unlockMilestone('crucibleChampion');
    this.onChange();
    return { bestWave: this.crucible.bestWave, newRecord };
  }

  recordConvoyBreach() {
    let first = false;
    this.edit(() => {
      first = (this.convoyBreaches || 0) === 0;
      this.convoyBreaches = (this.convoyBreaches || 0) + 1;
      return true;
    });
    this.unlockLog('convoy');
    if (first) this.unlockMilestone('convoyRaider');
    this.onChange();
    return { first, count: this.convoyBreaches };
  }

  recordPhaseSanctum(sanctumId) {
    if (!PHASE_SANCTUM_SITES.some((s) => s.id === sanctumId)) return { first: false, total: this.phaseSanctums.size };
    let first = false;
    this.edit(() => {
      first = !this.phaseSanctums.has(sanctumId);
      this.phaseSanctums.add(sanctumId);
      return first;
    });
    this.unlockLog('sanctum');
    if (first) this.unlockMilestone('phaseSanctum');
    this.onChange();
    return { first, total: this.phaseSanctums.size };
  }

  recordPhaseParry() {
    this.edit(() => {
      this.phaseParries = (this.phaseParries || 0) + 1;
      return true;
    });
    this.onChange();
    return this.phaseParries;
  }

  summary() {
    const totalZones = Object.keys(ZONE_TITLES).length;
    const score = this.zones.size + this.crystalTypes.size + this.logs.size + this.milestones.size + this.gates.size;
    const maxScore = totalZones + CRYSTAL_TYPES.length + Object.keys(CREW_LOGS).length + Object.keys(MILESTONES).length + 6;
    return {
      zones: this.zones.size,
      totalZones,
      crystals: this.crystals.size,
      crystalTypes: this.crystalTypes.size,
      totalCrystalTypes: CRYSTAL_TYPES.length,
      logs: this.logs.size,
      totalLogs: Object.keys(CREW_LOGS).length,
      milestones: this.milestones.size,
      totalMilestones: Object.keys(MILESTONES).length,
      gates: this.gates.size,
      totalGates: 6,
      score,
      maxScore,
    };
  }
}

const CODEX_STRING_ARRAY_FIELDS = new Set([
  'zones', 'crystalTypes', 'logs', 'milestones', 'hullNodes', 'circuitMedals',
  'echoShards', 'starCatches', 'songs', 'gear', 'upgrades', 'caches',
  'heard', 'scannedBio', 'skills', 'dispatches', 'visitedSystems', 'fieldSurveys', 'clearedSectors', 'phaseRifts', 'phaseSanctums', 'anomalies', 'dreadnoughts', 'evaPods', 'skyRails', 'skyIslands', 'choirVaults',
]);
const CODEX_INT_ARRAY_FIELDS = new Set(['crystals', 'gates', 'resonance', 'dials']);
const CODEX_COUNT_FIELDS = new Set(['orbBest', 'orbBestStreak', 'goldenGoals', 'bellStrikes', 'colossusKills', 'executions', 'wantedPurges', 'secondWinds', 'convoyBreaches', 'phaseParries']);
const CODEX_BOOL_FIELDS = new Set([
  'synthCalibrated', 'finaleCompleted', 'crewMet',
  'podHoloCycled', 'medScanned', 'hydroMisted', 'wreckSalvaged',
]);

// Validates a candidate save backup against both nested field types and actual
// Codex hydration so payloads whose recognized fields are malformed or discarded
// on load cannot erase quarantine and hydrate an empty expedition.
export function validateCodexBackup(parsed, { allowEmpty = false } = {}) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      hasProgress: false,
      error: 'invalid-structure',
      message: 'Save data must be a JSON object (for example, {"zones":[...]}).',
    };
  }
  let recognizedFields = 0;
  for (const [k, val] of Object.entries(parsed)) {
    if (k === 'expedition') {
      if (typeof val !== 'string' || val.length === 0) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: 'Save field "expedition" must be a non-empty string.' };
      }
      recognizedFields += 1;
    } else if (CODEX_STRING_ARRAY_FIELDS.has(k)) {
      if (!Array.isArray(val) || !val.every((v) => typeof v === 'string' && v.length > 0)) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: `Save field "${k}" must be an array of non-empty strings.` };
      }
      recognizedFields += 1;
    } else if (CODEX_INT_ARRAY_FIELDS.has(k)) {
      if (!Array.isArray(val) || !val.every(isCount)) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: `Save field "${k}" must be an array of non-negative integers.` };
      }
      recognizedFields += 1;
    } else if (k === 'roosts') {
      if (!Array.isArray(val) || !val.every((n) => Number.isInteger(n) && n >= 0 && n < 3)) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: 'Save field "roosts" must be an array of integers between 0 and 2.' };
      }
      recognizedFields += 1;
    } else if (CODEX_COUNT_FIELDS.has(k)) {
      if (!isCount(val)) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: `Save field "${k}" must be a non-negative integer.` };
      }
      recognizedFields += 1;
    } else if (k === 'roverBestSec') {
      if (val !== null && (!Number.isFinite(val) || val <= 0)) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: 'Save field "roverBestSec" must be null or a positive number.' };
      }
      recognizedFields += 1;
    } else if (CODEX_BOOL_FIELDS.has(k)) {
      if (typeof val !== 'boolean') {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: `Save field "${k}" must be true or false.` };
      }
      recognizedFields += 1;
    } else if (k === 'lastCrystal') {
      if (val !== null && (!isSpecimen(val) || Array.isArray(val) || val.name.length === 0 || val.band.length === 0)) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: 'Save field "lastCrystal" has an invalid format.' };
      }
      recognizedFields += 1;
    } else if (k === 'pack') {
      if (!val || typeof val !== 'object' || Array.isArray(val) || !Object.values(val).every(isCount)) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: 'Save field "pack" must map item names to non-negative integers.' };
      }
      recognizedFields += 1;
    } else if (k === 'armory') {
      const validMods = val?.mods === undefined
        || (Array.isArray(val.mods) && val.mods.every((v) => typeof v === 'string' && v.length > 0));
      const validFitted = val?.fitted === undefined
        || (Boolean(val.fitted) && typeof val.fitted === 'object' && !Array.isArray(val.fitted)
          && Object.entries(val.fitted).every(([fk, mv]) => fk.length > 0 && typeof mv === 'string' && mv.length > 0));
      if (!val || typeof val !== 'object' || Array.isArray(val)
        || (val.equipped !== undefined && (typeof val.equipped !== 'string' || val.equipped.length === 0))
        || (val.finds !== undefined && (!Array.isArray(val.finds) || !val.finds.every((v) => typeof v === 'string' && v.length > 0)))
        || !validMods || !validFitted) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: 'Save field "armory" has an invalid format.' };
      }
      recognizedFields += 1;
    } else if (k === 'ordnance') {
      const validOwned = val?.owned === undefined
        || (Array.isArray(val.owned) && val.owned.every((v) => typeof v === 'string' && v.length > 0));
      const validEq = val?.equipped === undefined
        || (typeof val.equipped === 'string' && val.equipped.length > 0);
      if (!val || typeof val !== 'object' || Array.isArray(val) || !validOwned || !validEq) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: 'Save field "ordnance" has an invalid format.' };
      }
      recognizedFields += 1;
    } else if (k === 'exocraftMods') {
      const validOwned = val?.owned === undefined
        || (Array.isArray(val.owned) && val.owned.every((v) => typeof v === 'string' && v.length > 0));
      const validEq = val?.equipped === undefined
        || (Array.isArray(val.equipped) && val.equipped.every((v) => typeof v === 'string' && v.length > 0));
      if (!val || typeof val !== 'object' || Array.isArray(val) || !validOwned || !validEq) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: 'Save field "exocraftMods" has an invalid format.' };
      }
      recognizedFields += 1;
    } else if (k === 'shipArmory') {
      const validMods = val?.mods === undefined
        || (Array.isArray(val.mods) && val.mods.every((v) => typeof v === 'string' && v.length > 0));
      const validEq = val?.equipped === undefined
        || (Array.isArray(val.equipped) && val.equipped.every((v) => typeof v === 'string' && v.length > 0));
      if (!val || typeof val !== 'object' || Array.isArray(val) || !validMods || !validEq) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: 'Save field "shipArmory" has an invalid format.' };
      }
      recognizedFields += 1;
    } else if (k === 'cyberware') {
      const validOwned = val?.owned === undefined
        || (Array.isArray(val.owned) && val.owned.every((v) => typeof v === 'string' && v.length > 0));
      const validEq = val?.equipped === undefined
        || (Boolean(val.equipped) && typeof val.equipped === 'object' && !Array.isArray(val.equipped)
          && Object.entries(val.equipped).every(([sk, iv]) => CYBERWARE_SLOT_IDS.includes(sk) && (iv === null || (typeof iv === 'string' && iv.length > 0))));
      if (!val || typeof val !== 'object' || Array.isArray(val) || !validOwned || !validEq) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: 'Save field "cyberware" has an invalid format.' };
      }
      recognizedFields += 1;
    } else if (k === 'relics') {
      const validOwned = val?.owned === undefined
        || (Array.isArray(val.owned) && val.owned.every((v) => typeof v === 'string' && v.length > 0));
      const validEq = val?.equipped === undefined
        || (Boolean(val.equipped) && typeof val.equipped === 'object' && !Array.isArray(val.equipped)
          && Object.entries(val.equipped).every(([sk, iv]) => RELIC_SLOT_IDS.includes(sk) && (iv === null || (typeof iv === 'string' && iv.length > 0))));
      if (!val || typeof val !== 'object' || Array.isArray(val) || !validOwned || !validEq) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: 'Save field "relics" has an invalid format.' };
      }
      recognizedFields += 1;
    } else if (k === 'contraband') {
      const validOwned = val?.ownedProtocols === undefined
        || (Array.isArray(val.ownedProtocols) && val.ownedProtocols.every((v) => typeof v === 'string' && Object.hasOwn(CONTRABAND_BY_ID, v)));
      const validEq = val?.equippedProtocol === undefined || val?.equippedProtocol === null
        || (typeof val.equippedProtocol === 'string' && Object.hasOwn(CONTRABAND_BY_ID, val.equippedProtocol));
      const validAnoint = val?.anointments === undefined
        || (Boolean(val.anointments) && typeof val.anointments === 'object' && !Array.isArray(val.anointments)
          && Object.values(val.anointments).every((a) => Boolean(a) && typeof a === 'object' && !Array.isArray(a)
            && typeof a.id === 'string' && Object.hasOwn(ANOINTMENT_BY_ID, a.id)
            && (a.rarity === undefined || Object.hasOwn(ANOINTMENT_RARITIES, a.rarity))
            && (a.roll === undefined || Number.isFinite(a.roll))));
      const validForge = val?.forgeCount === undefined || isCount(val.forgeCount);
      const validTrades = val?.trades === undefined || isCount(val.trades);
      if (!val || typeof val !== 'object' || Array.isArray(val) || !validOwned || !validEq || !validAnoint || !validForge || !validTrades) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: 'Save field "contraband" has an invalid format.' };
      }
      recognizedFields += 1;
    } else if (k === 'mastery') {
      const validXp = val?.xp === undefined || isCount(val.xp);
      const validStats = val?.stats === undefined
        || (Boolean(val.stats) && typeof val.stats === 'object' && !Array.isArray(val.stats)
          && Object.entries(val.stats).every(([sk, sv]) => MASTERY_STAT_IDS.includes(sk) && isCount(sv)));
      if (!val || typeof val !== 'object' || Array.isArray(val) || !validXp || !validStats) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: 'Save field "mastery" has an invalid format.' };
      }
      recognizedFields += 1;
    } else if (k === 'fleet') {
      const validOwned = val?.owned === undefined
        || (Array.isArray(val.owned) && val.owned.every((id) => FRIGATE_IDS.includes(id)));
      const validMissions = val?.missions === undefined
        || (Boolean(val.missions) && typeof val.missions === 'object' && !Array.isArray(val.missions)
          && Object.entries(val.missions).every(([fk, mv]) => FRIGATE_IDS.includes(fk) && isCount(mv)));
      const validActive = val?.active === undefined
        || (Array.isArray(val.active) && val.active.every((e) => Boolean(e) && typeof e === 'object' && FRIGATE_IDS.includes(e.frigateId) && typeof e.systemId === 'string'));
      const validCount = val?.completedCount === undefined || isCount(val.completedCount);
      if (!val || typeof val !== 'object' || Array.isArray(val) || !validOwned || !validMissions || !validActive || !validCount) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: 'Save field "fleet" has an invalid format.' };
      }
      recognizedFields += 1;
    } else if (k === 'crucible') {
      if (!val || typeof val !== 'object' || Array.isArray(val)
        || (val.bestWave !== undefined && !isCount(val.bestWave))
        || (val.totalWaves !== undefined && !isCount(val.totalWaves))
        || (val.clears !== undefined && !isCount(val.clears))) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: 'Save field "crucible" has an invalid format.' };
      }
      recognizedFields += 1;
    } else if (k === 'styleBest') {
      if (!val || typeof val !== 'object' || Array.isArray(val)
        || (val.rank !== undefined && !STYLE_RANK_IDS.includes(val.rank))
        || (val.score !== undefined && !isCount(val.score))) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: 'Save field "styleBest" has an invalid format.' };
      }
      recognizedFields += 1;
    } else if (k === 'companion') {
      const validVar = val?.variant === undefined || COMPANION_VARIANT_IDS.includes(val.variant);
      const validPets = val?.pets === undefined || isCount(val.pets);
      if (!val || typeof val !== 'object' || Array.isArray(val)
        || (val.bonded !== undefined && typeof val.bonded !== 'boolean')
        || (val.summoned !== undefined && typeof val.summoned !== 'boolean')
        || !validVar || !validPets) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: 'Save field "companion" has an invalid format.' };
      }
      recognizedFields += 1;
    } else if (k === 'loadouts') {
      const valid = Boolean(val) && typeof val === 'object' && !Array.isArray(val)
        && Object.entries(val).every(([sk, preset]) => LOADOUT_SLOT_IDS.includes(sk)
          && Boolean(preset) && typeof preset === 'object' && !Array.isArray(preset));
      if (!valid) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: 'Save field "loadouts" has an invalid format.' };
      }
      recognizedFields += 1;
    } else if (k === 'wingmanMode') {
      if (val !== null && (typeof val !== 'string' || !WINGMAN_MODE_IDS.includes(val))) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: 'Save field "wingmanMode" has an invalid mode.' };
      }
      recognizedFields += 1;
    } else if (k === 'actionSkill') {
      if (val !== null && (typeof val !== 'string' || !ACTION_SKILL_IDS.includes(val))) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: 'Save field "actionSkill" has an invalid id.' };
      }
      recognizedFields += 1;
    } else if (k === 'bounties') {
      const validActive = val?.active === undefined
        || (Array.isArray(val.active) && val.active.every((e) => e && typeof e === 'object' && typeof e.id === 'string' && isCount(e.progress ?? 0)));
      if (!val || typeof val !== 'object' || Array.isArray(val)
        || (val.completedCount !== undefined && !isCount(val.completedCount))
        || (val.streak !== undefined && !isCount(val.streak))
        || (val.seed !== undefined && !isCount(val.seed))
        || !validActive) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: 'Save field "bounties" has an invalid format.' };
      }
      recognizedFields += 1;
    }
  }
  if (recognizedFields === 0) {
    return {
      ok: false,
      hasProgress: false,
      error: 'invalid-structure',
      message: 'Backup does not contain recognized Vibes expedition save data.',
    };
  }
  const probe = new Codex({ persist: false, listen: false });
  probe._applyData(parsed);
  const hasProgress = probe.hasProgress();
  if (!hasProgress && !allowEmpty) {
    return {
      ok: false,
      hasProgress: false,
      error: 'empty-save',
      message: 'Backup contains no valid expedition progress. Use "Clear & start fresh" if you want a new expedition.',
    };
  }
  return { ok: true, hasProgress, error: null, message: null };
}

setDefaultRestoreValidator(validateCodexBackup);
