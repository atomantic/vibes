// Prompts and guides are written for the keyboard. On a touch device there is no
// keyboard, so touchText() rewords them for the on-screen buttons, and keyText()
// does so only where it is needed. padText() does the same for a controller.
// Pure apart from the isTouch lookup.
import { PAD_GLYPHS, padPromptKey } from './gamepad.js';

export const isTouch = globalThis.matchMedia?.('(pointer: coarse)').matches ?? false;

// In order: whole phrases first, then single keys. The round action button is
// renamed for whatever is in reach (OPEN, SCAN, BOARD…), so E has no fixed name.
const RULES = [
  [/W\/S drive, A\/D steer, Shift boost, E exit/g, 'left thumb drives, right thumb looks, EXIT gets out'],
  [/W\/S thrust, A\/D turn, mouse or ↑\/↓ pitch, Space\/Shift climb\/descend, X brake\/hover-stop, V cockpit view/g, 'left thumb thrusts and turns, right thumb pitches, UP climbs, DOWN descends'],
  [/hold Space (?:and|\+) W to climb/g, 'hold UP and push the left thumb forward to climb'],
  [/Anywhere via \[H\] key, Survey Codex \(Toys & Records\), or Survey Lab console/g, 'Anywhere, from Survey Codex → Toys & Records or the Survey Lab console'],
  [/Press H, open Crystal Synth from Survey Codex → Toys & Records, or use the Survey Lab console/g, 'Open Survey Codex → Toys & Records → Open Crystal Synth, or use the Survey Lab console'],
  [/press H, open Survey Codex → Toys & Records, or use/g, 'open Survey Codex → Toys & Records or use'],
  [/Press H anywhere, open it below, or visit/g, 'Open it below or visit'],
  [/Press H anywhere/g, 'Open it from Survey Codex → Toys & Records'],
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
  [/ \((?:Esc|U \/ Y \/ I|[A-Z0-9?])\)/g, ''],
];

export const touchText = (text) => RULES.reduce((s, [from, to]) => s.replace(from, to), text);
export const keyText = (text) => (isTouch ? touchText(text) : text);

// Controller wording. {X}, {Guide} … are PAD_GLYPHS names and {key:E} is the
// button that sends that key, so a button name is never read back as a key.
// In order: whole phrases first, then single keys.
const PAD_RULES = [
  [/W\/S drive, A\/D steer, Shift boost, E exit/g, 'left stick steers, {RT} drives, a full pull boosts, {X} exits'],
  [/W\/S thrust, A\/D turn, mouse or ↑\/↓ pitch, Space\/Shift climb\/descend, X brake\/hover-stop, V cockpit view/g, 'left stick thrusts and turns, right stick aims, {A} climbs, D-pad {DDown} descends, {LT} brakes, {R3} changes view'],
  [/([Hh])old Space (?:and|\+) W to climb/g, '$1old {A} and push the left stick forward to climb'],
  [/Anywhere via \[H\] key, Survey Codex \(Toys & Records\), or Survey Lab console/g, 'Anywhere, with D-pad {DDown} or at the Survey Lab console'],
  [/Press H, open Crystal Synth from Survey Codex → Toys & Records, or use the Survey Lab console/g, 'Open Crystal Synth with D-pad {DDown} or use the Survey Lab console'],
  [/press H, open Survey Codex → Toys & Records, or use/g, 'press D-pad {DDown} or use'],
  [/Press H anywhere, open it below, or visit/g, 'Press D-pad {DDown}, open it below, or visit'],
  [/with keys 1–5 or by clicking the pads/g, 'with {X}, {Y}, {A}, {LB} and {RB}'],
  [/press keys 1–5 or click pads/g, 'play the pads with {X}, {Y}, {A}, {LB} and {RB}'],
  [/\bClick "/g, 'Choose "'],
  [/LMB \/ R2/g, '{RT}'],
  [/\(or press \? for Help\)/g, '(or press {Guide} for Help)'],
  [/press \? for Mission Help/g, 'press {Guide} for Mission Help'],
  [/\b([Pp])ress (E or F|F or E)\b/g, (_, p, keys) => `${p}ress {key:${keys[0]}} or {key:${keys.at(-1)}}`],
  [/\(or E to exit\)/g, '(or {X} to exit)'],
  [/, E to align it, and F to return/g, ', {X} to align it, and {Y} to return'],
  [/\(F returns you/g, '({Y} returns you'],
  [/\bQ pings\b/g, '{LB} pings'],
  [/in your pack \(B\)/g, 'in your pack (D-pad {DUp})'],
  [/\[L\] LIGHTS/g, '[{Y}] LIGHTS'],
  [/\[L\] OFF/g, '[{RB}] OFF'],
  [/\(U \/ Y \/ I\)/g, '({Menu} / {View})'],
  [/ \((?:Esc|[1-3]|[JKNB])\)/g, ''],
  [/\(\?\)/g, '({Guide})'],
  [/\(E\/F\)/g, '({X}/{Y})'],
  [/\(([EFQTH])\)/g, '({key:$1})'],
  [/\(OR ([EF])\)/g, '(OR {key:$1})'],
  [/\[([EFQTH])\]/g, '[{key:$1}]'],
  // Only letters that no controller uses as a button name (not A, B, X, Y, L, R).
  [/\b([Pp]ress(?:ing)?|[Hh]old) (<(?:b|strong)>)?(Space|[EFQTHNGVZCJKP])(?![\w-])/g, (_, verb, tag = '', key) => `${verb} ${tag}{key:${key}}`],
];

const padButton = (key, profile) => {
  const g = PAD_GLYPHS[profile] || PAD_GLYPHS.xbox;
  const extra = { H: `D-pad ${g.DDown}`, J: `D-pad ${g.DUp}`, K: `${g.LT} + D-pad ${g.DUp}`, P: `D-pad ${g.DRight}` };
  return extra[key] || padPromptKey(key, profile);
};

export function padText(text, profile = 'xbox') {
  const g = PAD_GLYPHS[profile] || PAD_GLYPHS.xbox;
  return PAD_RULES.reduce((s, [from, to]) => s.replace(from, to), text)
    .replace(/\{(?:key:(\w+)|(\w+))\}/g, (token, key, name) => (key ? padButton(key, profile) : g[name] ?? token));
}
