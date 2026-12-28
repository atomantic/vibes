// Optional field operation. Its evidence lives in the expedition itself, so a
// discovery before taking the job still counts and never advances a story gate.
import { DIALS, STOPS, loadDispatches } from './worldData.js';

export { DIALS, STOPS, loadDispatches };
export const SIGNALS = [
  {
    id: 'locker', place: 'East ridge', title: 'Dead air',
    objective: 'Open the blaster locker east of Kestrel',
    hint: 'Find the cyan shaft of light on the east ridge. The case holds a carbine and a scattergun. Swap frames in your field pack.',
    source: 'MOTH · FLIGHT RECORDER',
    message: 'Albatross to Kestrel. I have a passenger. She weighs eleven grams and she’s chewing through my antenna.',
    found: (c) => c.gear.has('blaster'),
  },
  {
    id: 'vault', place: 'Sungold vaults', title: 'Eleven grams',
    objective: 'Clear the sentries at any Warden vault',
    hint: 'Fire at a sentry to wake the vault. Move across its line of fire. Hit the glowing eye while it charges, or pull in a target with the grapple.',
    source: 'MOTH · QUARANTINE TAPE',
    message: 'They want the nest out of my engine. I’ve cut power. I can land on the salt flats. Please leave the runway lights on.',
    found: (c) => c.milestones.has('vaultbreaker'),
  },
  {
    id: 'wreck', place: 'Serath · crash site', title: 'No runway',
    objective: 'Salvage the KSS Albatross cargo pod',
    hint: 'Look for a glowing cargo pod in the wreck. You can pull its flight recorder from the rover or on foot.',
    source: 'MOTH · RESERVE POWER',
    message: 'Three weeks in the sand. Today she flew. She came back twice to show me how.',
    found: (c) => c.wreckSalvaged,
  },
  {
    id: 'relay', place: 'Orbital belt', title: 'Flight school',
    objective: 'Link to the KSO-R4 relay in orbit',
    hint: 'Board your ship. Launch and climb toward the relay, slow within 100 m, then face the beacon and interact. The Galaxy Map also offers a jump to KSO-R4.',
    source: 'KSO-R4 · BUFFER 126',
    message: 'The nest is empty. Every dusk the wreck still blinks a landing pattern. The flagship has been answering it for two hundred sols.',
    found: (c) => c.milestones.has('relay'),
  },
  {
    id: 'bellwether', place: 'High belt', title: 'The night watch',
    objective: 'Silence the Bellwether’s three relays and core',
    hint: 'Face the flagship at about 200 m. Break the orbiting relay nodes, then fire into the exposed core. Roll when its railgun locks.',
    source: 'THE BELLWETHER · REPEATER',
    message: 'Five hundred and nine wings checked in tonight. Little one, I can’t fly with you. Let me be the light you follow home.',
    found: (c) => c.dispatches.has('bellwether'),
  },
];

export const CHANNELS = [
  { id: 'ground-link', name: 'Light the valley', perk: '+20% suit mining speed', reply: 'At dusk, tiny lights come down to land along the broken wing. Moth counts them all.' },
  { id: 'orbit-link', name: 'Light the belt', perk: '25% less ship beam heat', reply: 'The hull ticks in the quiet. A dozen little shadows have tucked themselves behind your warm engines.' },
];

const TUNER = {
  id: 'dial', place: 'Last Light · receiver', title: 'Leave a light on',
  objective: 'Open Last Light in the Codex and tune the signal',
  hint: 'Match each amber trace to the dotted pattern. Then choose where to send Moth’s beacon.',
};

export function operation(c) {
  const received = SIGNALS.filter((s) => s.found(c));
  const next = SIGNALS.find((s) => !received.includes(s)) ?? TUNER;
  const channel = CHANNELS.find((ch) => c.dispatches.has(ch.id));
  const complete = c.dispatches.has('last-light');
  return { received, next, channel, complete, tracking: !complete && c.dispatches.has('tracking') };
}

// Only a fully recovered tape can be routed. Re-tuning changes the active
// bonus without paying out the blaster again.
export function dispatch(codex, action) {
  let changed = false;
  codex.edit(() => {
    const { dispatches: flags } = codex;
    const { complete, next } = operation(codex);
    if (action === 'bellwether' || (action === 'tracking' && !complete)) {
      changed = !flags.has(action);
      flags.add(action);
    } else if (action === 'stop') {
      changed = flags.delete('tracking');
    } else if (next === TUNER && CHANNELS.some((v) => v.id === action) && !flags.has(action)
        && (complete || DIALS.every((n, i) => codex.dials[i] === n))) {
      for (const ch of CHANNELS) flags.delete(ch.id);
      flags.delete('tracking');
      flags.add('last-light');
      flags.add(action);
      changed = true;
    }
  });
  if (changed) codex.onChange();
  return changed;
}

export function turnDial(codex, index) {
  if (!Number.isInteger(index) || index < 0 || index >= DIALS.length) return false;
  let turned = false;
  codex.edit(() => {
    const { next, complete } = operation(codex);
    if (next !== TUNER || complete || codex.dials[index] === DIALS[index]) return;
    codex.dials[index] = (codex.dials[index] + 1) % STOPS;
    turned = true;
  });
  return turned;
}
