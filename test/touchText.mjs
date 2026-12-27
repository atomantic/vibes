// Pure-node tests for src/touchText.js: on a phone no guide, task or note may
// name a keyboard key, because there is no keyboard to press it on.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { touchText, keyText, isTouch } from '../src/touchText.js';
import { CHAPTERS } from '../src/missions.js';

const KEY = /\[[A-Z?]\]|\([A-Z?]\)|\(OR [A-Z]\)|\b[Pp]ress(?:ing)? (?:[A-Z?](?![\w-])|Space|Shift|Esc|Enter)|\b(?:Space|Shift|WASD|LMB|RMB|[Mm]ouse|[Cc]lick(?:ing)?)\b|\b[WA]\/[SD]\b|\bkeys\b/;
const clean = (text) => {
  const out = touchText(text);
  assert.doesNotMatch(out, KEY, `still names a key: ${out}`);
  assert.doesNotMatch(out, / {2}|undefined/, out);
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
    if (/isTouch/.test(m[0])) continue; // already has its own touch wording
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
console.log(`touchText: ${n} strings carry no keyboard keys on touch`);
