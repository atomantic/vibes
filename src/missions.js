// Operation Harmonic Dawn — 7-Chapter Expedition Campaign & Completion Engine.
// The Codex records exploration in any order. Campaign credit follows chapter
// order, using discoveries already in the Codex when each chapter unlocks.

import { LANDMARKS } from './landmarks.js';
import { MILESTONES } from './codex.js';

// The roadside landmarks that ring the frontier road — the surveyor's way of
// knowing the world. The Frontier Survey chapter asks the player to log five
// of them before the finale can begin, which is what finally makes the whole
// frontier a reason to walk. Derived from the landmark table, so a new
// landmark joins the survey (and its count) without a hand edit here.
export const FRONTIER_MILESTONES = LANDMARKS.map((l) => l.milestone);

// The first flight check stays in the chapter history, even after the player
// does all three. The Codex preserves discovery order across reloads.
const FLIGHT_CHECKS = new Map([
  ['orb', 'Grav-Orb goal'],
  ['circuit', 'Rover Circuit lap'],
  ['vaultbreaker', 'Warden vault cleared'],
]);

function flightCheck(c) {
  for (const id of c.milestones) if (FLIGHT_CHECKS.has(id)) return FLIGHT_CHECKS.get(id);
}

// Offer a short list of unrecorded instruments, including their map pins.
function surveyPins(c) {
  return LANDMARKS.filter((l) => !c.milestones.has(l.milestone)).slice(0, 3)
    .map((l) => ({ label: `Pin ${MILESTONES[l.milestone].title}`, pin: `lm:${l.key}` }));
}

export const CHAPTERS = [
  {
    id: 'ch1',
    num: 1,
    title: 'Wake Kestrel Outpost',
    subtitle: 'Four sleepers. One drone on watch for 211 sols.',
    hint: 'Greet PIP-1 in the bay, cycle the Pod hologram, then exit the Airlock.',
    tasks: [
      {
        id: 't_drone',
        short: 'Say hello to the station drone',
        label: 'Greet an outpost drone (PIP-1, TERN-2, VESK-4, or GULL-3)',
        check: (c) => c.milestones.has('drone'),
        guide: {
          where: 'Kestrel Observation Bay (PIP-1), Outdoor Apron (TERN-2), Mining Camp 04 (VESK-4), or Shearwater Concourse (GULL-3)',
          steps: [
            'Look around the Observation Bay for the station drone, a white sphere with a blue eye. It is the one that woke you.',
            'Walk close and aim the center reticle at it until [E] GREET STATION DRONE appears.',
            'Press E to wave and log your first drone greeting.',
          ],
          actions: [{ label: 'Go to Observation Bay', go: 'bay' }],
        },
      },
      {
        id: 't_holo',
        short: 'Use the holo table in the pod',
        label: 'Cycle the Observation Pod holo table',
        check: (c) => c.podHoloCycled,
        guide: {
          where: 'Observation Pod (west of Observation Bay)',
          steps: [
            'From the Observation Bay, walk through the west sliding doorway and follow the Hallway into the circular Observation Pod.',
            'Walk up to the glowing holographic projector table in the center of the room.',
            'Aim at the hologram and press E to cycle its projection.',
          ],
          actions: [{ label: 'Go to Observation Pod', go: 'pod' }],
        },
      },
      {
        id: 't_out',
        short: 'Step outside through the airlock',
        label: 'Step outside onto the Serath frontier',
        check: (c) => c.zones.has('outdoors'),
        guide: {
          where: 'North Airlock from Kestrel Observation Bay',
          steps: [
            'In the Observation Bay, face the big window overlooking the landing pad and find the Airlock doorway on the north wall.',
            'Walk through the automatic sliding airlock doors and follow the exterior ramp down onto the apron.',
            'Once outside, the Rover is parked to the east and the Ibis-7 Shuttle sits straight ahead on the lit landing pad.',
          ],
          waypoint: 'outpost',
          actions: [{ label: 'Go to Observation Bay', go: 'bay' }],
        },
      },
    ],
  },
  {
    id: 'ch2',
    num: 2,
    title: 'The Singing Crust',
    subtitle: 'Trace the blackout to the drill at Camp 04.',
    hint: 'Restart the drill, scan three crystal species and check the Dry Well. Choose a flight check at the hoop, the circuit or a vault.',
    tasks: [
      {
        id: 't_mining',
        short: 'Start the extractor at Camp 04',
        label: 'Bring Mining Camp 04 Deep-Core Extractor online',
        check: (c) => c.milestones.has('mining'),
        guide: {
          where: 'Mining Camp 04 (out on the Serath frontier)',
          steps: [
            'Step outside Kestrel Outpost via the north Airlock ramp onto the apron.',
            'Board the 6-wheel Rover parked east of the landing pad: walk up until [E] BOARD & DRIVE ROVER appears and press E (W/S drive, A/D steer, Shift boost, E exit).',
            'Follow the ◆ CAMP 04 compass marker across the violet dunes to Mining Camp 04.',
            'Pull up to the tall Deep-Core Extractor rig, aim at it, and press E to bring it online.',
          ],
          waypoint: 'camp',
          actions: [
            { label: 'Pin Camp 04', pin: 'camp' },
            { label: 'Drive Rover', go: 'rover' },
            { label: 'Fast Travel: Camp 04', go: 'camp' },
          ],
        },
      },
      {
        id: 't_crystals',
        short: 'Scan 3 kinds of crystal',
        label: 'Catalog 3 distinct Serath crystal species',
        check: (c) => c.crystalTypes.size >= 3,
        progress: (c) => `${Math.min(3, c.crystalTypes.size)}/3`,
        guide: {
          where: 'Glowing crystal clusters across the Serath surface',
          steps: [
            'Go outdoors on foot or in the Rover (walk up to the Rover on the apron and press E to board).',
            'Press Q to fire a Radar Pulse — tall pink light pillars will mark nearby unscanned crystal clusters.',
            'Approach glowing clusters of different colors/formations, aim at them, and press E to scan (works on foot or from the Rover!).',
            'Scan 3 distinct species (5 exist across the frontier).',
          ],
          waypoint: 'crystal',
          actions: [
            { label: 'Pin Nearest Crystal', pin: 'crystal' },
            { label: 'Fire Radar Pulse (Q)', cmd: 'radar' },
            { label: 'Drive Rover', go: 'rover' },
          ],
        },
      },
      {
        id: 't_toy',
        short: 'Orb goal, rover lap or vault clear',
        label: 'Score a hoop, race one lap or clear a Warden vault',
        check: (c) => Boolean(flightCheck(c)),
        completedLabel: (c) => `Flight check · ${flightCheck(c)}`,
        pins: (c) => [c.gear.has('blaster')
          ? { label: 'Pin Road Vault', pin: 'gear:vault-road' }
          : { label: 'Pin Blaster Locker', pin: 'gear:blaster' }],
        guide: {
          where: 'Choose one flight check to calibrate your suit before launch.',
          steps: [
            'Precision · Line up the Grav-Orb with its hoop in the bay, Camp 04 or Shearwater Concourse. Aim at the orb and press E to send it through.',
            'Speed · Drive the rover through the golden Start Gate on the apron. Follow the lit arches to complete a lap.',
            'Combat · Pick up the blaster east of Kestrel. At any Sungold vault, take out every Warden. Keep moving and aim for the glowing eyes.',
          ],
          waypoint: 'rover',
          actions: [
            { label: 'Go to Bay (Grav-Orb)', go: 'bay' },
            { label: 'Drive Rover (Circuit)', go: 'rover' },
          ],
        },
      },
      {
        id: 't_well',
        short: 'Look down the Dry Well',
        label: 'Look into the Dry Well in the lee of Mining Camp 04',
        check: (c) => c.milestones.has('well'),
        guide: {
          where: 'Mining Camp 04 (south side, beside the camp dais)',
          steps: [
            'Step outside Kestrel Outpost via the north Airlock ramp onto the apron.',
            'Follow the ◆ CAMP 04 compass marker across the violet dunes to Mining Camp 04.',
            'Walk south of the camp dais to the stone-lined surveyor\'s well — a cold, dark shaft beside a leaning timber post.',
            'Aim at the well and press E to look down the shaft and log the Dry Well.',
          ],
          waypoint: 'camp',
          actions: [
            { label: 'Fast Travel: Camp 04', go: 'camp' },
          ],
        },
      },
    ],
  },
  {
    id: 'ch3',
    num: 3,
    title: 'Ascent Through the Belt',
    subtitle: 'Follow Tenzin’s rings to the last transmission.',
    hint: 'Lift off in the shuttle. Thread three belt gates, recover KSO-R4’s black box and dock with the Shearwater.',
    tasks: [
      {
        id: 't_liftoff',
        short: 'Lift off in the shuttle',
        label: 'Lift off from Serath in the Ibis-7 shuttle',
        check: (c) => c.milestones.has('liftoff'),
        guide: {
          where: 'Ibis-7 Shuttle on the lit circular Landing Pad outside Kestrel Airlock',
          steps: [
            'Exit Kestrel Outpost through the north Airlock ramp and walk straight ahead onto the circular Landing Pad.',
            'Board the Ibis-7 by walking up its starboard ramp (facing the station) OR aiming at the boarding hatch and pressing E.',
            'Walk forward into the cockpit and press E or F when [F] PILOT IBIS-7 SHUTTLE appears.',
            'Press Space to ignite thrusters and lift off! (W/S thrust, A/D turn, mouse or ↑/↓ pitch, Space/Shift climb/descend, X brake/hover-stop, V cockpit view.)',
          ],
          waypoint: 'shuttle',
          actions: [
            { label: 'Pin Ibis-7', pin: 'shuttle' },
            { label: 'Board Ibis-7 Cabin', go: 'ship' },
            { label: 'Jump to Pilot Seat', go: 'fly' },
          ],
        },
      },
      {
        id: 't_gates',
        short: 'Fly through 3 gates',
        label: 'Fly through 3 Orbital Telemetry Gates',
        check: (c) => c.gates.size >= 3,
        progress: (c) => `${Math.min(3, c.gates.size)}/3`,
        guide: {
          where: 'Upper atmosphere & asteroid belt above Kestrel Outpost (300m–2000m altitude)',
          steps: [
            'In the Ibis-7 cockpit, hold Space and W to climb past 300m altitude into the orbital asteroid belt.',
            'Look for the large glowing cyan-and-amber ring gates ascending toward the Shearwater starship.',
            'Fly straight through 3 gates — each boosts your speed and records telemetry automatically.',
          ],
          waypoint: 'shearwater',
          actions: [
            { label: 'Pin Shearwater', pin: 'shearwater' },
            { label: 'Fly Ibis-7', go: 'fly' },
          ],
        },
      },
      {
        id: 't_relay',
        short: 'Download the relay’s black box',
        label: 'Recover Derelict Relay KSO-R4 telemetry',
        check: (c) => c.milestones.has('relay'),
        guide: {
          where: 'Asteroid belt in orbit (~500m–900m altitude, marked ◆ RELAY R4)',
          steps: [
            'Fly the Ibis-7 straight up past 400 m into the asteroid belt (watch ALT in the bottom-left corner).',
            'In orbit, a pink ◆ RELAY KSO-R4 marker tracks the relay on screen with its distance and how far above or below you it is (an edge arrow points the way when it is off screen). Press Q for a fresh fix.',
            'Slow down within ~100m, aim toward the relay until [E] DOWNLOAD KSO-R4 BLACK-BOX TELEMETRY appears, and press E.',
          ],
          waypoint: 'relay',
          actions: [
            { label: 'Pin Relay R4', pin: 'relay' },
            { label: 'Fly Ibis-7', go: 'fly' },
          ],
        },
      },
      {
        id: 't_dock',
        short: 'Dock with the Shearwater',
        label: 'Dock aboard the Shearwater Flight Deck',
        check: (c) => c.milestones.has('dock'),
        guide: {
          where: 'Shearwater Starship in high orbit (~3000m altitude, lower starboard bay)',
          steps: [
            'Fly the Ibis-7 upward following the ◆ SHEARWATER compass marker until you reach the starship.',
            'Approach the illuminated Flight Deck docking chevrons on its lower starboard side and slow below 65 m/s.',
            'When the HUD displays [F] DOCK READY, press F to engage docking autopilot.',
            'Once cradled on the Flight Deck, press F to exit the pilot seat and walk down the ramp into Deck 02!',
          ],
          waypoint: 'shearwater',
          actions: [
            { label: 'Pin Shearwater', pin: 'shearwater' },
            { label: 'Fly Ibis-7', go: 'fly' },
          ],
        },
      },
    ],
  },
  {
    id: 'ch4',
    num: 4,
    title: 'Heart of the Shearwater',
    subtitle: 'A note from the valley is trapped in the drive core.',
    hint: 'Run an assay and check the archives on Deck 01. Head down to Deck 02 to tune the core and take a tethered walk outside.',
    tasks: [
      {
        id: 't_assay',
        short: 'Run the crystal assay',
        label: 'Run a Harmonic Crystal Assay in Survey Lab',
        check: (c) => c.milestones.has('assay'),
        guide: {
          where: 'Shearwater Deck 01 · Survey Lab (port side of forward Main Spine)',
          steps: [
            'Board the Shearwater (dock with Ibis-7 and climb the stairwell to Deck 01, or step on the Observation Pod Transit Pad and press T).',
            'From the Concourse, walk forward down the Main Spine corridor toward the Bridge.',
            'Turn port (left) into the Survey Lab, aim at the glowing Crystal Assay Scanner Arch, and press E.',
          ],
          actions: [{ label: 'Transit to Shearwater', go: 'starship' }],
        },
      },
      {
        id: 't_logs',
        short: 'Recover 2 archive records',
        label: 'Recover 2 crew logs or field records',
        check: (c) => c.logs.size >= 2,
        progress: (c) => `${Math.min(2, c.logs.size)}/2`,
        guide: {
          where: 'Shearwater Deck 01 · Crew Quarters (starboard side of forward Main Spine)',
          steps: [
            'Aboard Shearwater Deck 01, walk down the Main Spine past Medbay and turn starboard (right) into Crew Quarters.',
            'Walk up to the numbered Crew Cabin doors (they slide open automatically).',
            'Aim at a desk terminal and press E. Two archive entries complete the task, including the relay and field records.',
            'Visit all four cabins to hear what kept PIP-1 going through the long watch.',
          ],
          actions: [{ label: 'Transit to Shearwater', go: 'starship' }],
        },
      },
      {
        id: 't_core',
        short: 'Tune the drive core',
        label: 'Modulate the Harmonic Drive Core on Deck 02',
        check: (c) => c.milestones.has('overdrive'),
        guide: {
          where: 'Shearwater Deck 02 · Engineering (aft end past Hangar Bay)',
          steps: [
            'From Shearwater Deck 01 Main Spine, take the L-shaped Stairwell down to Deck 02 (or walk aft from the Flight Deck through Hangar Bay).',
            'Follow the Lower Spine aft through the Hangar Bay into Engineering.',
            'Aim at the glowing Harmonic Drive Core Console in front of the spinning core and press E.',
          ],
          actions: [{ label: 'Fast Travel: Drive Core', go: 'engineering' }],
        },
      },
      {
        id: 't_eva',
        short: 'Align 5 hull sensors',
        label: 'Align all 5 exterior hull sensor nodes on the Deck 02 spacewalk',
        check: (c) => c.milestones.has('hullSurvey'),
        progress: (c) => `${Math.min(5, c.hullNodes?.size ?? 0)}/5`,
        guide: {
          where: 'Shearwater Deck 02 · Life Support & EVA Bay (starboard side of the Lower Spine)',
          steps: [
            'Take the Stairwell down to Deck 02, step onto the Lower Spine, and walk aft a few metres.',
            'Turn starboard into Life Support & EVA, aim at the round exterior hatch past the suit lockers, and press E to suit up.',
            'Outside, press Q to ping the nearest sensor node, thrust over to it, and press E to align it. Repeat for all 5 (F returns you to the airlock).',
          ],
          actions: [{ label: 'Fast Travel: Deck 02', go: 'hydroponics' }],
        },
      },
    ],
  },
  {
    id: 'ch5',
    num: 5,
    title: 'Choir Calibration',
    subtitle: 'Teach the ship the tune PIP-1 kept alive.',
    hint: 'Open the Crystal Harmonic Synth (press H or use the Survey Lab tuner) and complete all 4 signal locks.',
    tasks: [
      {
        id: 't_synth',
        short: 'Tune the crystal synth',
        label: 'Complete the 4-stage Crystal Synth calibration (H)',
        check: (c) => c.synthCalibrated,
        guide: {
          where: 'Anywhere via [H] key, Pause menu, or Survey Lab console',
          steps: [
            'Press H, open Crystal Synth from the Pause menu, or use the Survey Lab console.',
            'Click "Start Signal Calibration (4 Rounds)".',
            'Watch and listen to the illuminated pad sequence, then repeat it with keys 1–5 or by clicking the pads to lock all 4 rounds.',
          ],
          actions: [{ label: 'Open Crystal Synth (H)', cmd: 'synth' }],
        },
      },
    ],
  },
  {
    id: 'ch6',
    num: 6,
    title: 'The Frontier Survey',
    subtitle: 'Find five places where the ground sings back.',
    hint: 'Follow the marker or pin an unlogged landmark in Help. The Dry Well and your earlier discoveries already count.',
    tasks: [
      {
        id: 't_survey',
        short: 'Log 5 frontier landmarks',
        label: `Log 5 of the ${FRONTIER_MILESTONES.length} frontier landmarks`,
        check: (c) => FRONTIER_MILESTONES.filter((k) => c.milestones.has(k)).length >= 5,
        progress: (c) => {
          const n = FRONTIER_MILESTONES.filter((k) => c.milestones.has(k)).length;
          return `${Math.min(5, n)}/5`;
        },
        pins: surveyPins,
        guide: {
          where: 'Serath · From Signal Ridge to the Fossil Ribcage',
          steps: [
            'Return to the plains. Choose Start trail on the Survey Map or pin one of the remaining sites below.',
            'Approach on foot, aim at the landmark and press E when its action appears. Each site adds one sample.',
            'Earlier readings count. Once you have five, take the chord back to the Shearwater bridge.',
          ],
          actions: [{ label: 'Fast Travel: Camp 04', go: 'camp' }],
        },
      },
    ],
  },
  {
    id: 'ch7',
    num: 7,
    title: 'Operation Harmonic Dawn',
    subtitle: 'Send the chord home. Wake the crew.',
    hint: 'Head to the Shearwater Command Bridge and activate the Astrogation Table (E) to ignite Serath’s aurora!',
    tasks: [
      {
        id: 't_finale',
        short: 'Wake the aurora from the bridge',
        label: 'Initiate Harmonic Dawn from the Bridge Astrogation Table',
        check: (c) => c.finaleCompleted,
        guide: {
          where: 'Shearwater Deck 01 · Command Bridge (forward end of Main Spine)',
          steps: [
            'Head to the Command Bridge at the forward end of Shearwater Deck 01.',
            'Walk past the Command Chair to the glowing central Astrogation Table.',
            'Aim at the table until [E] INITIATE HARMONIC DAWN appears and press E to awaken Serath’s aurora!',
          ],
          actions: [{ label: 'Fast Travel: Bridge', go: 'bridge' }],
        },
      },
    ],
  },
];

export function getContextualNote(taskId, { zone, mode, aboard, shuttleDocked } = {}) {
  if (!taskId) return '';
  if (mode === 'drive') {
    if (taskId === 't_mining') return 'You are driving the Rover — follow ◆ CAMP 04 on the compass, then aim at the rig and press E (or E to exit).';
    if (taskId === 't_well') return 'You are driving the Rover — follow ◆ CAMP 04 on the compass, exit the Rover near the well, then aim at the shaft and press E.';
    if (taskId === 't_crystals') return 'You are in the Rover — press Q to ping nearby crystals, drive close, aim and press E to scan!';
    if (taskId === 't_liftoff') return 'Press E to step out of the Rover, then head to the Ibis-7 Shuttle on the lit circular landing pad.';
    if (taskId === 't_survey') return 'You are driving the Rover — exit near an unlogged landmark, walk to it, aim at it and press E.';
  }
  if (mode === 'fly') {
    if (shuttleDocked && taskId === 't_dock') return 'You are docked on the Shearwater Flight Deck! Press F to leave the pilot seat and walk aboard Deck 02.';
    if (taskId === 't_liftoff') return 'You are in the pilot seat! Press Space to lift off from the landing pad.';
    if (taskId === 't_gates' || taskId === 't_relay' || taskId === 't_dock') {
      return 'You are flying the Ibis-7 — hold Space + W to climb, press Q to ping orbital distances, and press F inside Shearwater’s docking corridor.';
    }
  }
  if (mode === 'eva' && taskId === 't_eva') return 'You are on the spacewalk — press Q to ping the nearest unaligned sensor node, E to align it, and F to return to the airlock.';
  if (aboard) {
    if (['t_drone', 't_holo', 't_out', 't_mining', 't_well', 't_crystals', 't_liftoff', 't_survey'].includes(taskId)) {
      return 'You are currently aboard the Shearwater in orbit. Use the Concourse Transit Pad (T) or the quick button below to return to Serath.';
    }
    if (['t_core', 't_eva'].includes(taskId) && !['flightDeck', 'hangar', 'engineering', 'hydroponics', 'cargoHold', 'evaBay', 'lowerSpine', 'stairLower'].includes(zone)) {
      return 'You are on Deck 01. Take the Stairwell down to Deck 02 to reach this objective (or use the quick travel button below).';
    }
    if (zone === 'flightDeck' || zone === 'hangar' || zone === 'engineering' || zone === 'hydroponics' || zone === 'cargoHold' || zone === 'evaBay' || zone === 'lowerSpine' || zone === 'stairLower') {
      if (['t_assay', 't_logs', 't_finale'].includes(taskId)) {
        return 'You are on Deck 02. Walk forward along the Lower Spine and up the Stairwell to reach Deck 01 (or use the quick travel button below).';
      }
    }
  } else {
    if (taskId === 't_survey') {
      return 'You are on Serath — walk the road out to Mining Camp 04, aim at each landmark until its action appears and press E to log it.';
    }
    if (['t_assay', 't_logs', 't_core', 't_eva', 't_finale'].includes(taskId)) {
      return 'You are on Serath. Reach the Shearwater by flying the Ibis-7 to orbit OR stepping onto the Observation Pod Transit Pad (T).';
    }
    if ((zone === 'bay' || zone === 'hallway' || zone === 'pod') && ['t_mining', 't_well', 't_crystals', 't_liftoff'].includes(taskId)) {
      return 'You are inside Kestrel Outpost. Head out the north Airlock door and down the ramp to reach the Rover and Ibis-7 Landing Pad.';
    }
    if (zone === 'cabin' && taskId === 't_liftoff') {
      return 'You are inside the Ibis-7 cabin! Walk forward into the cockpit and press E or F to take pilot controls.';
    }
    if (zone === 'cockpit' && taskId === 't_liftoff') {
      return 'You are in the Ibis-7 cockpit! Press E or F to sit in the pilot seat, then press Space to lift off.';
    }
  }
  return '';
}

export function computeRank(sum, finaleCompleted) {
  const pct = sum.maxScore > 0 ? sum.score / sum.maxScore : 0;
  if (finaleCompleted && pct >= 0.9) return { title: 'GRAND HARMONIC ARCHIVIST', tier: 'S' };
  if (finaleCompleted && pct >= 0.65) return { title: 'CHIEF XENOGEOLOGIST', tier: 'A' };
  if (finaleCompleted) return { title: 'ORBITAL EXPEDITION LEAD', tier: 'A' };
  if (pct >= 0.5) return { title: 'SENIOR FIELD SURVEYOR', tier: 'B' };
  if (pct >= 0.2) return { title: 'FRONTIER SCOUT', tier: 'C' };
  return { title: 'NEW ARRIVAL', tier: 'D' };
}

export class MissionManager {
  constructor(codex, { onChapterComplete = () => {}, onFinaleReady = () => {} } = {}) {
    this.codex = codex;
    this.onChapterComplete = onChapterComplete;
    this.onFinaleReady = onFinaleReady;
    this._completedChapters = new Set();
    this._finaleReadyNotified = false;
    this._syncInitial();
  }

  _syncInitial() {
    const state = this.evaluate();
    for (const ch of state.chapters) {
      if (ch.done) this._completedChapters.add(ch.id);
    }
    this._finaleReadyNotified = state.finaleReady;
  }

  reset() {
    this._completedChapters.clear();
    this._finaleReadyNotified = false;
  }

  // The codex was reloaded from storage (another tab progressed or erased the
  // expedition): adopt its chapter state as already announced, so the next
  // checkProgress() neither replays another tab's chapter toasts nor stays
  // silent when a chapter that was erased is completed again.
  syncFromCodex() {
    this.reset();
    this._syncInitial();
  }

  evaluate() {
    const c = this.codex;
    let locked = false;
    const chapters = CHAPTERS.map((ch) => {
      const tasks = ch.tasks.map((t) => {
        const done = !locked && Boolean(t.check(c));
        const guide = !locked && !done && t.pins
          ? { ...t.guide, actions: [...t.guide.actions, ...t.pins(c)] }
          : t.guide;
        return {
          id: t.id,
          label: done && t.completedLabel ? t.completedLabel(c) : t.label,
          short: t.short,
          done,
          progress: !locked && t.progress ? t.progress(c) : null,
          guide: guide || null,
        };
      });
      const doneCount = tasks.filter((t) => t.done).length;
      const done = !locked && doneCount === tasks.length;
      const chapter = {
        ...ch,
        tasks,
        doneCount,
        totalCount: tasks.length,
        locked,
        done,
      };
      locked = !done;
      return chapter;
    });

    const completedCount = chapters.filter((ch) => ch.done).length;
    const active = chapters.find((ch) => !ch.done) || chapters[chapters.length - 1];
    const finale = chapters[chapters.length - 1];
    const preFinaleDone = !finale.locked;
    const finaleReady = preFinaleDone && !finale.done;
    const allDone = completedCount === chapters.length;
    const sum = c.summary();
    const rank = computeRank(sum, c.finaleCompleted);

    return {
      chapters,
      active,
      completedCount,
      totalChapters: chapters.length,
      preFinaleDone,
      finaleReady,
      allDone,
      rank,
      pct: Math.round((completedCount / chapters.length) * 100),
    };
  }

  checkProgress() {
    const state = this.evaluate();
    const completed = state.chapters.filter((ch) => ch.done && !this._completedChapters.has(ch.id));
    for (const ch of completed) this._completedChapters.add(ch.id);
    for (const ch of completed) this.onChapterComplete(ch, state, completed);
    if (state.finaleReady && !this._finaleReadyNotified) {
      this._finaleReadyNotified = true;
      this.onFinaleReady(state);
    }
    return state;
  }
}

// Compute Title screen save summary from hydrated Codex progress and optional
// saved position. The opening cryo vault and observation bay are logged
// automatically on entry, so codex.hasProgress() ignores a lone 'bay' or 'cryo'
// zone; any other hydrated progress (including pack items, roosts, armory,
// visited systems, gear, or dispatches) or a saved position makes the
// expedition resumable.
export function buildTitleSummary({ codex, missions, storage, saveKey = 'solistation-save-v1' }) {
  const sum = codex.summary();
  const posRes = storage.getItem(saveKey);
  const hasPosition = Boolean(posRes.ok && posRes.value);
  if (!codex.hasProgress() && !hasPosition) return null;
  const st = missions.evaluate();
  return {
    chapter: st.active.num,
    chapterTitle: st.active.title,
    rank: st.rank.title,
    score: sum.score,
    maxScore: sum.maxScore,
    complete: st.allDone,
  };
}
