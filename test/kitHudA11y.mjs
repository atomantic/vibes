// Pure-node regression tests for targeted HUD accessibility, reduced-motion,
// and input-mode wording fixes across index.html, styles.css, src/kitHud.js, and src/ui.js.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MockElement, registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');

// 1. Static markup checks in index.html
assert.match(
  html,
  /<div id="toolbelt" class="toolbelt" role="toolbar" aria-label="Field kit" hidden><\/div>/,
  '#toolbelt exposes role="toolbar" and aria-label="Field kit"',
);
assert.match(
  html,
  /<div id="bossBar" class="boss-bar" role="progressbar" aria-label="Boss health" aria-valuemin="0" aria-valuemax="260" aria-valuenow="260" hidden>/,
  '#bossBar exposes progressbar semantics without aria-hidden',
);
assert.doesNotMatch(html, /<div id="bossBar"[^>]*aria-hidden="true"/, '#bossBar must not have static aria-hidden="true"');
assert.match(
  html,
  /<div id="shield" class="shield" role="progressbar" aria-label="Suit shield" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100" hidden>/,
  '#shield exposes progressbar semantics without aria-hidden',
);
assert.doesNotMatch(html, /<div id="shield"[^>]*aria-hidden="true"/, '#shield must not have static aria-hidden="true"');
assert.match(
  html,
  /<div id="combatStatusLive" class="sr-only" role="status" aria-live="polite" aria-atomic="true"><\/div>/,
  '#combatStatusLive provides a polite live status region',
);
assert.match(
  html,
  /<button id="skipIntro"[^>]*>Skip <kbd class="keys-only">Enter<\/kbd><kbd class="pad-only" id="skipIntroGlyph">B<\/kbd><\/button>/,
  '#skipIntro renders both .keys-only and .pad-only glyphs',
);

// 2. Reduced-motion and focus-visible CSS checks in styles.css
assert.match(css, /\.tool-slot:focus-visible\s*\{[^}]*outline:/, '.tool-slot has an explicit :focus-visible style');
const rmBlocks = [...css.matchAll(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/g)].map((m) => m[1]);
assert.ok(rmBlocks.length > 0, 'prefers-reduced-motion block exists');
const rmBlock = rmBlocks.join('\n');
assert.match(rmBlock, /\.dmg-pop:not\(\.world-pop\)\s*\{\s*transform:\s*none !important;/, 'transform: none excludes .dmg-pop.world-pop');
assert.match(rmBlock, /\.dmg-pop\.world-pop\s*\{[^}]*transform:\s*translate\(-50%,\s*-50%\)/, '.dmg-pop.world-pop preserves translate(-50%, -50%)');
assert.match(rmBlock, /\.dmg-pop\s*\{[^}]*animation:\s*dmg-fade/, '.dmg-pop uses opacity-only fade under reduced motion');
assert.match(rmBlock, /\.reticle:is\(\.hit,\s*\.crit\)\s*\.hit-marker\s*\{[^}]*animation:\s*hitmark-fade/, '.hit-marker uses opacity-only fade so animationend still fires');

// 3. KitHud behavioral tests (focusability, pointer+click dedupe, aria-pressed, progressbar & polite status)
class ToolSlotMock extends MockElement {
  constructor(tag, id = '') {
    super(tag, id);
    this._innerHTML = '';
    this.style.setProperty = (k, v) => { this.style[k] = String(v); };
  }
  get innerHTML() { return this._innerHTML; }
  set innerHTML(v) {
    this._innerHTML = String(v);
    this.children = [];
    if (this.id === 'toolbelt') {
      for (const m of this._innerHTML.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)) {
        const attrs = m[1];
        const btn = new ToolSlotMock('button');
        const cls = attrs.match(/class="([^"]*)"/)?.[1] || '';
        btn.className = cls;
        for (const name of cls.split(/\s+/).filter(Boolean)) btn.classList.add(name);
        const tool = attrs.match(/data-tool="([^"]*)"/)?.[1] || '';
        btn.dataset.tool = tool;
        const tab = attrs.match(/tabindex="([^"]*)"/)?.[1];
        if (tab !== undefined) btn.setAttribute('tabindex', tab);
        const pressed = attrs.match(/aria-pressed="([^"]*)"/)?.[1];
        if (pressed !== undefined) btn.setAttribute('aria-pressed', pressed);
        const label = attrs.match(/aria-label="([^"]*)"/)?.[1];
        if (label !== undefined) btn.setAttribute('aria-label', label);
        const title = attrs.match(/title="([^"]*)"/)?.[1];
        if (title !== undefined) {
          btn.setAttribute('title', title);
          btn.title = title;
        }
        btn.innerMarkup = m[2];
        btn.closest = (sel) => (sel === '[data-tool]' ? btn : null);
        this.appendChild(btn);
      }
    }
  }
  querySelectorAll(sel) {
    if (sel === '.tool-slot') return this.children.filter((c) => c.classList.contains('tool-slot'));
    return [];
  }
  querySelector(sel) {
    if (sel === '.sight-pattern') return this._pattern ?? null;
    if (sel === '.sight-charge') return this._charge ?? null;
    if (sel === '.hit-marker') return this._hitMarker ?? null;
    if (sel === '.boss-fill') return this._bossFill ?? null;
    if (sel === '.boss-hp') return this._bossHp ?? null;
    if (sel === '.boss-head span') return this._bossHead ?? null;
    return null;
  }
  insertAdjacentHTML() {}
  replaceChildren(...nodes) { this.children = nodes; }
}

const byId = new Map();
const reg = (id, tag = 'div', hidden = false) => {
  const el = new ToolSlotMock(tag, id);
  el.hidden = hidden;
  byId.set(id, el);
  return el;
};

const belt = reg('toolbelt', 'div', true);
const heat = reg('toolHeat', 'div', true);
heat.appendChild(new ToolSlotMock('i'));
const shield = reg('shield', 'div', true);
shield.appendChild(new ToolSlotMock('i'));
reg('gains', 'div');
const bossBar = reg('bossBar', 'div', true);
bossBar._bossFill = new ToolSlotMock('i');
bossBar._bossHp = new ToolSlotMock('b');
bossBar._bossHead = new ToolSlotMock('span');
const combatStatusLive = reg('combatStatusLive', 'div');
let combatAnnouncements = 0;
let combatStatusText = '';
Object.defineProperty(combatStatusLive, 'textContent', {
  get() { return combatStatusText; },
  set(v) {
    combatStatusText = String(v);
    combatAnnouncements++;
  },
});
reg('dmgPops', 'div');
const reticle = reg('reticle', 'div');
reticle._pattern = new ToolSlotMock('path');
reticle._charge = new ToolSlotMock('path');
reticle._hitMarker = new ToolSlotMock('path');
reg('gearAim', 'div', true);
reg('hurt', 'div');
reg('fireBtn', 'button');
reg('packBody', 'div');
reg('packModal', 'div', true);
reg('bagFill', 'b');

const body = new ToolSlotMock('body');
globalThis.document = {
  body,
  documentElement: new ToolSlotMock('html'),
  getElementById: (id) => byId.get(id) ?? null,
  createElement: (tag) => new ToolSlotMock(tag),
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
  removeEventListener() {},
};
globalThis.getComputedStyle = () => ({ getPropertyValue: () => '0px' });
globalThis.window = {
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({ matches: false, addEventListener() {} }),
  innerWidth: 1280,
  innerHeight: 720,
};

const { KitHud } = await import('../src/kitHud.js');

const events = [];
const pack = {
  slots: [],
  capacity: 8,
  codex: { gear: new Set(['multitool', 'blaster']) },
  has: (id) => id === 'multitool' || id === 'blaster',
  count: () => 0,
};
const hud = new KitHud(pack, {
  select: (id) => events.push(['select', id]),
  pack: () => events.push(['pack']),
});

assert.equal(belt.children.length, 4, 'toolbelt renders 3 tools + bag');
for (const btn of belt.children) {
  assert.equal(btn.getAttribute('tabindex'), null, `${btn.dataset.tool} has no tabindex="-1"`);
  assert.equal(btn.getAttribute('aria-pressed'), 'false', `${btn.dataset.tool} starts aria-pressed="false"`);
  assert.ok(btn.getAttribute('aria-label'), `${btn.dataset.tool} has an accessible aria-label`);
  assert.match(btn.innerMarkup, /<kbd class="keys-only" aria-hidden="true">/, `${btn.dataset.tool} hides key badge from AT and non-keyboard modes`);
}

// Pointer click (pointerdown + click) fires once; rapid second pointer click fires once again.
const blasterBtn = belt.children.find((b) => b.dataset.tool === 'blaster');
const bagBtn = belt.children.find((b) => b.dataset.tool === 'bag');
let prevented = 0;
const makeEvent = (extra) => ({ ...extra, preventDefault() { prevented++; } });

belt.dispatch('pointerdown', makeEvent({ target: blasterBtn, button: 0, pointerId: 1 }));
assert.equal(prevented, 1, 'primary pointerdown prevents focus steal');
assert.equal(events.length, 0, 'pointerdown alone does not activate before native click');
belt.dispatch('click', makeEvent({ target: blasterBtn, detail: 1 }));
assert.deepEqual(events, [['select', 'blaster']], 'pointerdown + click triggers tool selection once');

belt.dispatch('pointerdown', makeEvent({ target: blasterBtn, button: 0, pointerId: 2 }));
belt.dispatch('click', makeEvent({ target: blasterBtn, detail: 1 }));
assert.deepEqual(events, [['select', 'blaster'], ['select', 'blaster']], 'second pointerdown + click triggers once');

// Long mouse press (>500ms) on blaster activates once on release, never double-toggling.
const realNow = Date.now;
try {
  let fakeNow = 10_000;
  Date.now = () => fakeNow;
  belt.dispatch('pointerdown', makeEvent({ target: blasterBtn, button: 0, pointerId: 3 }));
  fakeNow += 800;
  belt.dispatch('click', makeEvent({ target: blasterBtn, detail: 1 }));
} finally {
  Date.now = realNow;
}
assert.equal(events.length, 3, 'long mouse press (>500ms) triggers blaster once on release');
assert.deepEqual(events.at(-1), ['select', 'blaster']);

// Cancelled pointer gesture (no click after pointerdown) never swallows an immediate same-tool keyboard/AT click.
belt.dispatch('pointerdown', makeEvent({ target: blasterBtn, button: 0, pointerId: 4 }));
belt.dispatch('pointercancel', makeEvent({ target: blasterBtn, pointerId: 4 }));
assert.equal(events.length, 3, 'cancelled pointer gesture does not activate tool');
belt.dispatch('click', makeEvent({ target: blasterBtn, detail: 0 }));
assert.equal(events.length, 4, 'keyboard/AT click (detail === 0) on same tool after cancelled pointer still activates');
assert.deepEqual(events.at(-1), ['select', 'blaster']);

// Non-primary mouse button does not prevent default or trigger on pointerdown.
const preventedBeforeRightClick = prevented;
belt.dispatch('pointerdown', makeEvent({ target: blasterBtn, button: 2, pointerId: 5 }));
assert.equal(prevented, preventedBeforeRightClick, 'right-click pointerdown does not preventDefault');
assert.equal(events.length, 4, 'right-click pointerdown is ignored');

// Keyboard Enter / Space (click without pointerdown) triggers once.
belt.dispatch('click', makeEvent({ target: bagBtn, detail: 0 }));
assert.deepEqual(events.at(-1), ['pack'], 'keyboard click opens Field Pack');

// Toolbelt wording refresh across gamepad profiles and back to keyboard.
hud.refreshWording({ padPrompts: true, padProfile: 'playstation' });
assert.equal(blasterBtn.getAttribute('title'), 'Blaster');
assert.equal(bagBtn.getAttribute('title'), 'Field pack');
hud.refreshWording({ padPrompts: false });
assert.equal(blasterBtn.getAttribute('title'), 'Blaster (2)');
assert.equal(bagBtn.getAttribute('title'), 'Field pack (B)');

// Active tool updates both .on and aria-pressed.
hud.refresh();
hud.update({ allowed: true, ready: true, tool: 'blaster', shield: 1, heat: 0, overclock: 0 });
assert.equal(blasterBtn.classList.contains('on'), true);
assert.equal(blasterBtn.getAttribute('aria-pressed'), 'true');
assert.equal(belt.children.find((b) => b.dataset.tool === 'multitool').getAttribute('aria-pressed'), 'false');

// Overclock HUD stays visible during active outdoor play, including when the
// tool is holstered, and disappears indoors or while a modal pauses the game.
const overclockHud = (allowed, paused = false) => hud.update({
  allowed, paused, ready: false, tool: 'multitool', shield: 1, heat: 0, overclock: 3,
});
overclockHud(true);
assert.equal(heat.hidden, false, 'active outdoor overclock keeps the heat bar visible with tools holstered');
assert.equal(byId.get('gearAim').hidden, false, 'active outdoor overclock shows the aim readout');
assert.match(hud.aimText.textContent, /OVERCLOCK \+40%/);
overclockHud(false);
assert.equal(heat.hidden, true, 'indoor or vehicle state hides the overclock heat bar');
assert.equal(byId.get('gearAim').hidden, true, 'indoor or vehicle state hides the overclock readout');
overclockHud(true, true);
assert.equal(heat.hidden, true, 'paused state hides the overclock heat bar');
assert.equal(byId.get('gearAim').hidden, true, 'paused state hides the overclock readout');
overclockHud(true);
assert.equal(heat.hidden, false, 'unpausing restores the overclock heat bar');
assert.equal(byId.get('gearAim').hidden, false, 'unpausing restores the overclock readout');

// Shield progressbar updates and announces low-shield entry once without per-frame spam.
hud.update({ allowed: true, ready: true, tool: 'blaster', shield: 0.6, heat: 0, overclock: 0 });
assert.equal(shield.hidden, false);
assert.equal(shield.getAttribute('aria-valuenow'), '60');
assert.equal(shield.getAttribute('aria-label'), 'Suit shield');
assert.equal(combatAnnouncements, 0, 'shield above 35% does not announce low shield');

hud.update({ allowed: true, ready: true, tool: 'blaster', shield: 0.3, heat: 0, overclock: 0 });
assert.equal(shield.getAttribute('aria-valuenow'), '30');
assert.equal(shield.getAttribute('aria-label'), 'Suit shield low');
assert.equal(combatAnnouncements, 1, 'crossing below 35% announces low shield once');
assert.match(combatStatusText, /Suit shield low \(30%\)/);

hud.update({ allowed: true, ready: true, tool: 'blaster', shield: 0.22, heat: 0, overclock: 0 });
hud.update({ allowed: true, ready: true, tool: 'blaster', shield: 0.14, heat: 0, overclock: 0 });
assert.equal(shield.getAttribute('aria-valuenow'), '14');
assert.equal(combatAnnouncements, 1, 'continuous drain below 35% does not spam live announcements');

// Recovering above 35% then dropping again re-arms the low-shield announcement.
hud.update({ allowed: true, ready: true, tool: 'blaster', shield: 0.5, heat: 0, overclock: 0 });
hud.update({ allowed: true, ready: true, tool: 'blaster', shield: 0.25, heat: 0, overclock: 0 });
assert.equal(combatAnnouncements, 2);

// Boss progressbar updates and announces encounter start & phase change once per transition.
hud.update({ allowed: true, ready: true, tool: 'blaster', shield: 0.5, heat: 0, overclock: 0, boss: { hp: 260, maxHp: 260, phase: 0, site: { hostile: true } } });
assert.equal(bossBar.hidden, false);
assert.equal(bossBar.getAttribute('aria-valuemin'), '0');
assert.equal(bossBar.getAttribute('aria-valuemax'), '260');
assert.equal(bossBar.getAttribute('aria-valuenow'), '260');
assert.equal(bossBar.getAttribute('aria-label'), 'Sovereign Overlord health');
assert.equal(combatAnnouncements, 3, 'boss encounter start announces once');
assert.match(combatStatusText, /Boss encounter: Sovereign Overlord/);

hud.update({ allowed: true, ready: true, tool: 'blaster', shield: 0.5, heat: 0, overclock: 0, boss: { hp: 220, maxHp: 260, phase: 0, site: { hostile: true } } });
hud.update({ allowed: true, ready: true, tool: 'blaster', shield: 0.5, heat: 0, overclock: 0, boss: { hp: 190, maxHp: 260, phase: 0, site: { hostile: true } } });
assert.equal(bossBar.getAttribute('aria-valuenow'), '190');
assert.equal(combatAnnouncements, 3, 'boss HP ticks within same phase do not spam live announcements');

hud.update({ allowed: true, ready: true, tool: 'blaster', shield: 0.5, heat: 0, overclock: 0, boss: { hp: 150, maxHp: 260, phase: 1, site: { hostile: true } } });
assert.equal(bossBar.getAttribute('aria-label'), 'Overlord Triad phase health');
assert.equal(combatAnnouncements, 4, 'boss phase change announces once');
assert.match(combatStatusText, /Boss phase change: Overlord Triad phase/);

// A plated suit reads actual shield units, including its last point. Waiting
// on the same tenth or a paused menu must not produce another announcement.
{
  const vitals = { max: 210, regen: 31.2, delay: 3.5 };
  const suit = { allowed: true, shield: 1, vitals, sinceHit: 99, cellSpent: false };
  const draw = (changes) => hud.update({ ...suit, ...changes });
  pack.count = () => 2;
  hud.refresh();
  draw();
  assert.equal(shield.hidden, false);
  assert.equal(shield.getAttribute('aria-valuemax'), '210');
  assert.equal(shield.getAttribute('aria-valuenow'), '210');
  assert.equal(shield.getAttribute('aria-valuetext'), '210 of 210, ready, 2 automatic Life Cells');

  const before = combatAnnouncements;
  const critical = { shield: 0.001, sinceHit: 0.5 };
  draw(critical);
  assert.equal(shield.getAttribute('aria-valuenow'), '1');
  assert.match(combatStatusText, /low \(1%\)/, 'never announce zero when still alive');
  assert.equal(shield.classList.contains('critical'), true);
  assert.equal(hud.gauge.track.classList.contains('hit'), true);
  assert.equal(hud.gauge.timer.textContent, '3.0s');
  let writes = 0;
  const setAttribute = shield.setAttribute;
  shield.setAttribute = function (...args) { writes++; setAttribute.apply(this, args); };
  for (let i = 0; i < 5; i++) draw({ ...critical, sinceHit: 0.5 + i / 60 });
  shield.setAttribute = setAttribute;
  assert.equal(writes, 0, 'no accessibility tree churn between countdown ticks');
  draw({ ...critical, paused: true });
  assert.equal(shield.hidden, true);
  draw(critical);
  assert.equal(combatAnnouncements, before + 1);
  pack.count = () => 1;
  hud.refresh();
  hud.cellFired(137, 210);
  draw({ shield: 137 / 210, sinceHit: 0, cellSpent: true });
  assert.match(combatStatusText, /Life Cell spent.*137 of 210.*1 remaining/);
  assert.equal(hud.gauge.cells.textContent, 'SPENT');
  draw({ shield: 0.999, sinceHit: 3.5 });
  assert.equal(shield.getAttribute('aria-valuenow'), '209');
  assert.equal(hud.gauge.timer.textContent, '+31.2/s');
  assert.equal(hud.gauge.cells.textContent, '1 CELL');
  draw({ shield: 0.5, reducedMotion: true });
  assert.equal(hud.gauge.track.classList.contains('hit'), false);
  draw({ allowed: false });
  assert.equal(shield.hidden, true, 'flight and interior views clear the suit readout');
  assert.equal(combatAnnouncements, before + 2);
}

// Hit-marker animationend still clears .hit and .crit classes.
hud.hitMark(true);
assert.equal(reticle.classList.contains('crit'), true);
reticle._hitMarker.dispatch('animationend');
assert.equal(reticle.classList.contains('crit'), false);
assert.equal(reticle.classList.contains('hit'), false);

// 4. UI wording refresh for topbar, mission card, #skipIntroGlyph, and Codex Missions help button
const titledButtons = {
  missionBtn: 'Toggle Mission Tracker (J)',
  codexBtn: 'Field Survey Codex (K)',
  mapBtn: 'Survey map (N)',
  packBtn: 'Field Pack (B)',
  hubBtn: 'Command Hub · Skills, Galaxy & Settings (U / Y / I)',
  pauseBtn: 'Pause (Esc)',
  mcCollapse: 'Hide (J)',
  mcHelp: 'Step-by-step hint for next goal (?)',
};
for (const [id, title] of Object.entries(titledButtons)) {
  const btn = reg(id, 'button');
  btn.setAttribute('title', title);
  btn.title = title;
}
const skipIntroGlyph = reg('skipIntroGlyph', 'kbd');
skipIntroGlyph.textContent = 'B';
const codexModal = reg('codexModal', 'div', false);
reg('codexStats', 'div');
const codexBody = reg('codexBody', 'div');
reg('codexBadge', 'span');
reg('codexRankBadge', 'span');

const { UI } = await import('../src/ui.js');
const ui = new UI({}, {});

ui.updatePadProfileUI('playstation');
assert.equal(skipIntroGlyph.textContent, '○', '#skipIntroGlyph updates for PlayStation');
ui.updatePadProfileUI('nintendo');
assert.equal(skipIntroGlyph.textContent, 'A', '#skipIntroGlyph updates for Nintendo');
ui.updatePadProfileUI('xbox');
assert.equal(skipIntroGlyph.textContent, 'B', '#skipIntroGlyph updates for Xbox');

ui.padPrompts = true;
ui.padProfile = 'playstation';
ui.refreshWording();
assert.equal(byId.get('missionBtn').getAttribute('title'), 'Toggle Mission Tracker');
assert.equal(byId.get('codexBtn').getAttribute('title'), 'Field Survey Codex');
assert.equal(byId.get('mapBtn').getAttribute('title'), 'Survey map');
assert.equal(byId.get('packBtn').getAttribute('title'), 'Field Pack');
assert.equal(byId.get('hubBtn').getAttribute('title'), 'Command Hub · Skills, Galaxy & Settings (Options / Create)');
assert.equal(byId.get('pauseBtn').getAttribute('title'), 'Pause');
assert.equal(byId.get('mcCollapse').getAttribute('title'), 'Hide');
assert.equal(byId.get('mcHelp').getAttribute('title'), 'Step-by-step hint for next goal (PS)');

// Codex Missions help button uses this.words(...)
const fakeCodex = {
  summary: () => ({ score: 0, maxScore: 10, zones: 0, totalZones: 1, crystalTypes: 0, totalCrystalTypes: 1, logs: 0, totalLogs: 1, gates: 0, totalGates: 1, milestones: 0, totalMilestones: 1 }),
  pinnedWaypoint: null,
};
const fakeMissionState = {
  rank: { tier: 1, title: 'NEW ARRIVAL' },
  active: { id: 'ch1', num: 1, title: 'Wake Kestrel Outpost', doneCount: 0, totalCount: 1 },
  totalChapters: 7,
  completedCount: 0,
  finaleReady: false,
  allDone: false,
  chapters: [{ id: 'ch1', num: 1, title: 'Wake Kestrel Outpost', subtitle: 'Power up', hint: 'Look around', doneCount: 0, totalCount: 1, locked: false, done: false, tasks: [] }],
};
ui.codexTab = 'missions';
codexModal.hidden = false;
ui.renderCodex(fakeCodex, [], () => {}, fakeMissionState);
assert.match(codexBody.innerHTML, /Open Step-by-Step Help \(PS\)/, 'Codex Missions help button uses gamepad wording');
assert.doesNotMatch(codexBody.innerHTML, /\(\?\)/, 'Codex Missions help button omits (?) in gamepad mode');

// Switching back to keyboard restores original titles.
ui.padPrompts = false;
ui.refreshWording();
for (const [id, title] of Object.entries(titledButtons)) {
  assert.equal(byId.get(id).getAttribute('title'), title, `${id} restores keyboard title`);
}

console.log('kitHudA11y: HUD accessibility, reduced-motion, and wording checks passed');
