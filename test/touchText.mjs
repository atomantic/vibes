// Pure-node tests for src/touchText.js: on a phone no guide, task or note may
// name a keyboard key, because there is no keyboard to press it on. padText()
// must do the same for a controller.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { touchText, keyText, padText, isTouch } from '../src/touchText.js';
import { CHAPTERS } from '../src/missions.js';
import { PAD_GLYPHS } from '../src/gamepad.js';
import { getHelpControlRows } from '../src/controlsRegistry.js';

const KEY = /\[[A-Z?]\]|\([A-Z?]\)|\(OR [A-Z]\)|\b[Pp]ress(?:ing)? (?:[A-Z?](?![\w-])|Space|Shift|Esc|Enter)|\b(?:Space|Shift|WASD|LMB|RMB|[Mm]ouse|[Cc]lick(?:ing)?)\b|\b[WA]\/[SD]\b|\bkeys\b/;
// A, B, X, Y, L and R are button names too, so they are not looked for here.
const PAD_KEY = /\[[EFQTHLW?]\]|\([EFQ]\)|\b[Pp]ress(?:ing)? (?:[?EFQTHNGVZCJKPW](?![\w-])|Space|Shift|Esc|Enter)|\b[EFQ] (?:to|returns|pings)\b|\b(?:Space|Shift|WASD|LMB|RMB|[Mm]ouse|[Cc]lick(?:ing)?)\b|\b[WA]\/[SD]\b|\bkeys\b/;
const clean = (text) => {
  const out = touchText(text);
  assert.doesNotMatch(out, KEY, `still names a key: ${out}`);
  assert.doesNotMatch(out, / {2}|undefined/, out);
  for (const profile of Object.keys(PAD_GLYPHS)) {
    const pad = padText(text, profile);
    assert.doesNotMatch(pad, PAD_KEY, `${profile} still names a key: ${pad}`);
    assert.doesNotMatch(pad, / {2}|undefined|\{(?:key:)?\w+\}/, pad);
    assert.equal(padText(pad, profile), pad, 'rewording twice changes nothing');
  }
};

let n = 0;
for (const ch of CHAPTERS) {
  for (const text of [ch.title, ch.subtitle, ch.hint]) { clean(text); n++; }
  for (const t of ch.tasks) {
    for (const text of [t.label, t.guide.where, ...t.guide.steps, ...t.guide.actions.map((a) => a.label)]) { clean(text); n++; }
  }
}
// The "right now" notes, flashes, toasts and arrival banners are written inline in these modules.
for (const file of ['missions.js', 'main.js']) {
  const src = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
  const calls = file === 'missions.js' ? /return '([^'\n]{20,})'/g : /(?:flash|showToast)\([^\n]*|arrivalSub = [^\n]*/g;
  for (const m of src.matchAll(calls)) {
    if (/isTouch/.test(m[0])) continue; // already has its own touch and pad wording
    clean((m[1] ?? m[0]).replace(/\$\{[^}]*\}/g, 'x')); // code inside a template is not text
    n++;
  }
}
assert.ok(n > 150, `only ${n} strings checked`);

assert.equal(touchText('Press Q outdoors, then press E.'), 'Tap PING outdoors, then tap the action button.');
assert.equal(touchText('until [E] GREET PIP-1 DRONE appears'), 'until GREET PIP-1 DRONE appears');
assert.equal(touchText('Radar pulse · nearest 40 m'), 'Radar pulse · nearest 40 m');
// Node has no coarse pointer: keyboard wording is left alone.
assert.equal(isTouch, false);
assert.equal(keyText('press E'), 'press E');
assert.equal(padText('press E or F to pilot', 'playstation'), 'press □ or △ to pilot');
assert.equal(padText('Press N for the survey map', 'playstation'), 'Press Touchpad for the survey map');
assert.equal(padText('until [F] DOCK READY, press F.', 'nintendo'), 'until [X] DOCK READY, press X.');
assert.equal(padText('press <b>G</b> to catch it', 'xbox'), 'press <b>R3</b> to catch it');
const synthHelp = CHAPTERS.find((ch) => ch.id === 'ch5').tasks.find((task) => task.id === 't_synth').guide;
assert.match(synthHelp.where, /Survey Codex \(Toys & Records\)/);
assert.match(synthHelp.steps[0], /Survey Codex → Toys & Records/);
assert.match(touchText(synthHelp.steps[0]), /Open Survey Codex → Toys & Records → Open Crystal Synth/);
assert.match(padText(synthHelp.steps[0]), /D-pad/);
assert.doesNotMatch(`${synthHelp.where} ${synthHelp.steps.join(' ')}`, /Pause menu|topbar SYNTH|SYNTH in the top bar/);
// Text already worded for a controller is left alone.
assert.equal(padText('Hold B to slow your fall', 'nintendo'), 'Hold B to slow your fall');
// HUD tooltips, toolbelt slots, and Codex Missions help strip keyboard-only keys on touch and gamepad.
const HUD_LABELS = [
  'Toggle Mission Tracker (J)',
  'Field Survey Codex (K)',
  'Survey map (N)',
  'Field Pack (B)',
  'Command Hub · Skills, Galaxy & Settings (U / Y / I)',
  'Pause (Esc)',
  'Hide (J)',
  'Step-by-step hint for next goal (?)',
  'Open Step-by-Step Help (?)',
  'Mining Beam (1)',
  'Blaster (2)',
  'Grappling Hook (3)',
  'Field pack (B)',
];
for (const label of HUD_LABELS) {
  clean(label);
  assert.doesNotMatch(touchText(label), /\((?:[A-Z0-9?]|Esc|U \/ Y \/ I)\)/, `touch leaked shortcut: ${label}`);
  for (const profile of Object.keys(PAD_GLYPHS)) {
    const pad = padText(label, profile);
    assert.doesNotMatch(pad, /\((?:[JKNB1-3?]|Esc|U \/ Y \/ I)\)/, `${profile} leaked shortcut: ${pad}`);
  }
}
assert.equal(touchText('Command Hub · Skills, Galaxy & Settings (U / Y / I)'), 'Command Hub · Skills, Galaxy & Settings');
assert.equal(touchText('Pause (Esc)'), 'Pause');
assert.equal(touchText('Mining Beam (1)'), 'Mining Beam');
assert.equal(padText('Open Step-by-Step Help (?)', 'playstation'), 'Open Step-by-Step Help (PS)');
assert.equal(padText('Command Hub · Skills, Galaxy & Settings (U / Y / I)', 'xbox'), 'Command Hub · Skills, Galaxy & Settings (Menu / View)');
assert.equal(padText('Toggle Mission Tracker (J)', 'xbox'), 'Toggle Mission Tracker');
assert.equal(padText('Field Survey Codex (K)', 'xbox'), 'Field Survey Codex');
assert.equal(padText('Survey map (N)', 'playstation'), 'Survey map');
assert.equal(padText('Field Pack (B)', 'nintendo'), 'Field Pack');
assert.equal(padText('Field pack (B)', 'playstation'), 'Field pack');
assert.equal(padText('Hide (J)', 'playstation'), 'Hide');
assert.equal(padText('Mine crystals for the workbench in your pack (B).', 'nintendo'), 'Mine crystals for the workbench in your pack (D-pad ↑).');
assert.equal(padText('Pause (Esc)', 'xbox'), 'Pause');
assert.equal(padText('Blaster (2)', 'playstation'), 'Blaster');
for (const profile of Object.keys(PAD_GLYPHS)) {
  const rows = getHelpControlRows('controller', profile);
  assert.ok(rows.length > 10 && rows.every(([button, what]) => button && what), profile);
  assert.doesNotMatch(rows.flat().join(' · '), /WASD|\bShift\b|\bLMB\b|\bRMB\b/, profile);
}
console.log(`touchText: ${n} strings carry no keyboard keys on touch or a controller`);
