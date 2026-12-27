// Prompts and guides are written for the keyboard. On a touch device there is no
// keyboard, so touchText() rewords them for the on-screen buttons, and keyText()
// does so only where it is needed. Pure apart from the isTouch lookup.

export const isTouch = globalThis.matchMedia?.('(pointer: coarse)').matches ?? false;

// In order: whole phrases first, then single keys. The round action button is
// renamed for whatever is in reach (OPEN, SCAN, BOARD…), so E has no fixed name.
const RULES = [
  [/W\/S drive, A\/D steer, Shift boost, E exit/g, 'left thumb drives, right thumb looks, EXIT gets out'],
  [/W\/S thrust, A\/D turn, mouse or ↑\/↓ pitch, Space\/Shift climb\/descend, X brake\/hover-stop, V cockpit view/g, 'left thumb thrusts and turns, right thumb pitches, UP climbs, DOWN descends'],
  [/hold Space (?:and|\+) W to climb/g, 'hold UP and push the left thumb forward to climb'],
  [/Anywhere via \[H\] key \/ topbar SYNTH button/g, 'Anywhere, from the PAUSE menu'],
  [/Press H \(or click SYNTH in the top bar\) to open the Crystal Harmonic Synth/g, 'Tap PAUSE, then Crystal synth'],
  [/press H or use/g, 'from the PAUSE menu or'],
  [/Press H anywhere/g, 'Open it from the PAUSE menu'],
  [/with keys 1–5 or by clicking the pads/g, 'by tapping the pads'],
  [/press keys 1–5 or click pads/g, 'tap the pads'],
  [/\bClick "/g, 'Tap "'],
  [/\(or press \? for Help\)/g, '(or tap HELP)'],
  [/\(or E to exit\)/g, '(or EXIT to get out)'],
  [/Press E to step out of the Rover/g, 'Tap EXIT to step out of the Rover'],
  [/(p)ress (?:E or F|F or E)\b/gi, (_, p) => `${p === 'P' ? 'T' : 't'}ap SEAT`],
  [/\s*\(E\/F\)/g, ''],
  [/\s*\(OR [EF]\)/g, ''],
  [/, E to align it, and F to return to the airlock/g, ', ALIGN to align it, and AIRLOCK to return'],
  [/\(F returns you to the airlock\)/g, '(AIRLOCK takes you back inside)'],
  [/press F (to engage|inside)/g, 'tap DOCK $1'],
  [/\b(P|p)ress F\b/g, (_, p) => `${p === 'P' ? 'Tap' : 'tap'} LEAVE`],
  [/\b(P|p)ress Space\b/g, (_, p) => `${p === 'P' ? 'Hold' : 'hold'} UP`],
  [/\b(P|p)ress Q\b/g, (_, p) => `${p === 'P' ? 'Tap' : 'tap'} PING`],
  [/\b(P|p)ress T\b/g, (_, p) => `${p === 'P' ? 'Tap' : 'tap'} TRANSIT`],
  [/\bpress <b>G<\/b>/g, 'tap <b>STARCATCH</b>'],
  [/\b(P|p)ress \?/g, (_, p) => `${p === 'P' ? 'Tap' : 'tap'} HELP`],
  [/\bpressing E\b/g, 'tapping the action button'],
  [/\b(P|p)ress E\b/g, (_, p) => `${p === 'P' ? 'Tap' : 'tap'} the action button`],
  [/lift off with Space/g, 'lift off with UP'],
  [/Hold LMB \/ R2 on/g, 'Hold BEAM on'],
  [/ in Codex, K\)/g, ' in the Codex)'],
  [/\[[A-Z?]\] /g, ''],
  [/ \([A-Z?]\)/g, ''],
];

export const touchText = (text) => RULES.reduce((s, [from, to]) => s.replace(from, to), text);
export const keyText = (text) => (isTouch ? touchText(text) : text);
