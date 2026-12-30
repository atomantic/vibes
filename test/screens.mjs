// Pure-Node tests for the in-world screens (src/screens.js): the bridge and bay
// displays name the commissioned starship, and live prompts name the controller
// button while a controller is active, never a key that is not pressed there.
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

// A canvas context that records every fillText and ignores all other drawing.
const drawn = [];
const ctxStub = new Proxy({}, {
  get: (target, prop) => {
    if (prop === 'fillText') return (text) => drawn.push(String(text));
    if (prop === 'measureText') return () => ({ width: 0 });
    if (prop in target) return target[prop];
    return () => ({ width: 0, addColorStop() {} });
  },
  set: (target, prop, value) => { target[prop] = value; return true; },
});
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ctxStub }),
};

const { ScreenManager, createWorldScreens } = await import('../src/screens.js');

// Draw every screen (including static, hz 0 ones) once with the given state and
// return the text they show.
function render(state) {
  const mgr = new ScreenManager();
  const draws = [];
  const create = mgr.create.bind(mgr);
  mgr.create = (opts) => { draws.push(opts.draw); return create(opts); };
  createWorldScreens(mgr, []);
  const out = [];
  for (const draw of draws) {
    drawn.length = 0;
    draw(ctxStub, 512, 384, 1, state);
    out.push(...drawn);
  }
  return out;
}

// 1. Default starship and keyboard prompts are unchanged.
{
  const text = render({ aboard: true });
  assert.ok(text.includes('IBIS-7 TELEMETRY'), text.join(' | '));
  assert.ok(text.includes('SHUTTLE · IBIS-7'));
  assert.ok(text.includes('PRESS [T]'));
  assert.ok(text.includes('PRESS [E] TO PLAY ARCADE'));
  assert.ok(text.includes('INSPECT TERMINAL FOR CREW LOG'));
}

// 2. The commissioned ship's short name reaches the bridge and bay displays.
{
  const text = render({ aboard: true, shipName: 'Kestrel-9' });
  assert.ok(text.includes('KESTREL-9 TELEMETRY'), text.join(' | '));
  assert.ok(text.includes('SHUTTLE · KESTREL-9'));
  assert.ok(!text.some((t) => t.includes('IBIS-7')), 'no stale hull name');
}

// 3. With an Xbox-style controller every live prompt names its button.
{
  const text = render({ aboard: true, shipName: 'Albatross-IV', padProfile: 'xbox' });
  assert.ok(text.includes('PRESS RB'), 'transit on RB');
  assert.ok(text.includes('PRESS X TO PLAY ARCADE'), 'arcade on X');
  assert.ok(text.includes('LIGHTS: OFF · Y WHILE DRIVING'), 'rover lights on Y, only from the driver seat');
  assert.ok(text.includes('BELT GATES: 0/6 · Y PILOT'), 'pilot on Y');
  assert.ok(text.includes('SHUTTLE · ALBATROSS-IV'));
  assert.ok(!text.some((t) => /\[[A-Z]\]/.test(t)), `keyboard prompt left: ${text.join(' | ')}`);
}

// 4. PlayStation glyphs follow the profile.
{
  const text = render({ aboard: true, padProfile: 'playstation' });
  assert.ok(text.includes('PRESS □ TO PLAY ARCADE'), text.join(' | '));
  assert.ok(text.includes('PRESS R1'));
}

// 5. Without a controller the touch and keyboard wording still reads from input state.
//    (isTouch is false under Node, so the keyboard variant applies.)
{
  const text = render({ aboard: false, padProfile: null });
  assert.ok(text.includes('PRESS [T]'));
  assert.ok(!text.includes('PRESS RB'));
}

console.log('screens: all assertions passed');
