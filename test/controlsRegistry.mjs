// Pure-Node tests for src/controlsRegistry.js:
// - Registry uniqueness and zero duplicate Hub Controls rows
// - Parity between CONTROL_ENTRIES and docs/GUIDE.md Controls table
// - Absence of internal "Panel" jargon and conflicting Command Hub aliases
// - Absence of keyboard or mouse copy in touch hints and touch controls
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MENU_LABELS,
  INPUT_MODES,
  CONTROL_ENTRIES,
  getGroupedMenuControlRows,
  getHelpControlRows,
  getHubControlCards,
  getInitialHint,
  getGalaxyHint,
  getSurveyMapAriaLabel,
  getSurveyMapNavigationHint,
} from '../src/controlsRegistry.js';
import { PAD_GLYPHS } from '../src/gamepad.js';

const readRepo = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

// 1. Registry uniqueness & structure
{
  const ids = new Set();
  for (const entry of CONTROL_ENTRIES) {
    assert.ok(entry.id, 'every entry has an id');
    assert.ok(!ids.has(entry.id), `duplicate entry id: ${entry.id}`);
    ids.add(entry.id);
    assert.ok(['foot', 'vehicles', 'menus'].includes(entry.category), `valid category for ${entry.id}`);
    assert.ok(Array.isArray(entry.guideKeys) && entry.guideKeys.length > 0, `guideKeys present for ${entry.id}`);
  }
}

// 2. Hub Controls cards: 3 balanced cards per input mode, zero duplicate rows
{
  assert.deepEqual(INPUT_MODES.map((m) => m.id), ['keyboard', 'controller', 'touch']);
  for (const mode of ['keyboard', 'controller', 'touch']) {
    for (const profile of mode === 'controller' ? ['xbox', 'playstation', 'nintendo'] : ['xbox']) {
      const cards = getHubControlCards(mode, profile);
      assert.equal(cards.length, 3, `${mode} (${profile}) renders 3 cards`);
      assert.deepEqual(cards.map((c) => c.title), ['ON FOOT', 'VEHICLES & SHUTTLE', 'MENUS & MAPS']);
      const seenActions = new Set();
      let fieldPackCount = 0;
      let codexCount = 0;
      for (const card of cards) {
        assert.ok(card.rows.length >= 5, `${mode} card ${card.title} has balanced rows`);
        for (const row of card.rows) {
          const norm = row.action.toLowerCase();
          assert.ok(!seenActions.has(norm), `duplicate Hub Controls row in ${mode}: ${row.action}`);
          seenActions.add(norm);
          if (norm.includes('field pack')) fieldPackCount++;
          if (norm.includes('codex')) codexCount++;
        }
      }
      assert.equal(fieldPackCount, 1, `${mode} lists Field Pack exactly once`);
      assert.equal(codexCount, 1, `${mode} lists Field Survey Codex exactly once`);
    }
  }
}

// 3. Menu & Mission Help compact rows and reconciled bindings
{
  const flatMenuRows = (profile) => getGroupedMenuControlRows(profile).flatMap((g) => g.rows);
  const menuRows = flatMenuRows('xbox');
  assert.ok(menuRows.length >= 20 && menuRows.length <= 28, `menu table stays compact (${menuRows.length})`);
  const menuActions = new Set(menuRows.map(([a]) => a.toLowerCase()));
  assert.equal(menuActions.size, menuRows.length, 'menu control rows have unique actions');
  assert.ok(menuRows.some(([, k]) => /\bTab\b/.test(k)), 'menu controls list Tab for Codex');
  assert.ok(menuRows.some(([a, k]) => a.includes('Command Hub') && /\bI\b/.test(k)), 'menu controls list I as Command Hub');
  const helpPauseRow = menuRows.find(([action]) => action === 'Mission help · pause');
  assert.ok(helpPauseRow, 'menu controls include Mission help and pause');
  for (const [profile, glyph] of [['xbox', 'Guide'], ['playstation', 'PS'], ['nintendo', 'Home']]) {
    const row = flatMenuRows(profile).find(([action]) => action === 'Mission help · pause');
    assert.ok(row?.[2].includes(glyph), `${profile} Mission help row includes its Guide glyph`);
    assert.ok(row?.[2].includes('Command Hub → Pause & Title Menu'), `${profile} Mission help row names the Pause menu path`);
  }

  const helpKb = getHelpControlRows('keyboard');
  const helpTouch = getHelpControlRows('touch');
  assert.ok(helpKb.length >= 14 && helpKb.length <= 22, `keyboard Mission Help stays compact (${helpKb.length})`);
  assert.ok(helpTouch.length >= 10 && helpTouch.length <= 20, `touch Mission Help stays compact (${helpTouch.length})`);
  const helpKbText = helpKb.map(([k, v]) => `${k} ${v}`).join('\n');
  const lookView = CONTROL_ENTRIES.find((entry) => entry.id === 'look-view');
  assert.match(lookView.menu.touch, /\bCAM\b/, 'look-view menu touch row lists CAM');
  assert.ok(lookTouchRow(helpTouch), 'Mission Help touch row lists CAM');
  assert.match(getHubControlCards('touch').flatMap((card) => card.rows).find((row) => /Look \/ Aim/.test(row.action)).value, /\bCAM\b/, 'Command Hub look-view touch card lists CAM');
  for (const token of ['Tab', 'U', 'Y', 'N', 'P', 'C (in flight)', 'Shift', 'Command Hub']) {
    assert.ok(helpKbText.includes(token), `Mission Help includes ${token}`);
  }
}

function lookTouchRow(rows) {
  return rows.some(([label, value]) => /\bCAM\b/.test(`${label} ${value}`));
}

// 4. docs/GUIDE.md parity check
{
  const guide = readRepo('docs/GUIDE.md');
  const controlsStart = guide.indexOf('## Controls');
  const controlsEnd = guide.indexOf('## Waking up', controlsStart);
  assert.ok(controlsStart >= 0 && controlsEnd > controlsStart, 'Controls section found in docs/GUIDE.md');
  const tableLines = guide
    .slice(controlsStart, controlsEnd)
    .split('\n')
    .filter((l) => l.startsWith('| ') && !l.startsWith('| Input ') && !l.startsWith('| --- '));
  const tableRows = tableLines.map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));
  const inputColumn = tableRows.map((r) => r[0]).join('\n');

  const allGuideKeys = new Set(CONTROL_ENTRIES.flatMap((e) => e.guideKeys));
  for (const key of allGuideKeys) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pat = /^[A-Za-z0-9]+$/.test(key) ? new RegExp(`\\b${escaped}\\b`) : new RegExp(escaped);
    assert.match(inputColumn, pat, `docs/GUIDE.md Controls table documents active key "${key}"`);
  }

  // Verify C is weapon swap and NOT shuttle descend, and Shift is descend.
  const shiftRow = tableRows.find((r) => r[0] === 'Shift');
  assert.ok(shiftRow && /Descend/i.test(shiftRow[3]) && /Go down/i.test(shiftRow[4]), 'GUIDE.md maps Shift to shuttle & EVA descend');
  const zcRow = tableRows.find((r) => r[0] === 'Z / C');
  assert.ok(zcRow && /swap cannon and mining beam/i.test(zcRow[3]), 'GUIDE.md maps C to shuttle weapon swap');
  assert.ok(
    !tableRows.some((r) => /\bC\b/.test(r[0]) && /descend/i.test(r[3])),
    'GUIDE.md must not map C to shuttle descend',
  );

  // Verify Command Hub, Skills Hub, and Tab in GUIDE.md
  const iRow = tableRows.find((r) => r[0] === 'I');
  assert.ok(iRow && iRow[1] === MENU_LABELS.commandHub, 'GUIDE.md maps I to Command Hub');
  const uRow = tableRows.find((r) => r[0] === 'U');
  assert.ok(uRow && uRow[1] === MENU_LABELS.skillsHub, 'GUIDE.md maps U to Skills Hub');
  const kRow = tableRows.find((r) => /\bK\b/.test(r[0]) && /\bTab\b/.test(r[0]));
  assert.ok(kRow && /Codex/i.test(kRow[1]), 'GUIDE.md maps K / Tab to Codex');
  assert.match(guide, /^## Command Hub$/m, 'GUIDE.md has ## Command Hub section');
  assert.doesNotMatch(guide, /^## Panel$/m, 'GUIDE.md no longer has ## Panel heading');
  assert.doesNotMatch(guide, /\[Panel\]\(#panel\)/, 'GUIDE.md TOC no longer links to Panel');
  assert.doesNotMatch(guide, /Settings panel/i, 'GUIDE.md no longer refers to Settings panel');
}

// 5. Absence of Panel jargon and conflicting Command Hub aliases in UI & HTML
{
  const html = readRepo('index.html');
  const ui = readRepo('src/ui.js');
  const menu = readRepo('src/menu.js');
  assert.match(html, /id="panel"/, 'index.html preserves id="panel" for selectors');
  assert.match(html, /aria-label="Command Hub"/, 'index.html uses Command Hub aria-label');
  assert.doesNotMatch(html, /id="hubTabControls"/, 'Command Hub no longer duplicates Controls tab');
  assert.doesNotMatch(html, /id="hubTabGalaxy"/, 'Command Hub no longer embeds Galaxy Map tab');
  assert.match(html, /id="titleControls"[^>]*role="region"/, 'Title screen exposes #titleControls');
  assert.match(html, /id="pauseControls"[^>]*role="region"/, 'Pause menu exposes #pauseControls');
  assert.match(html, /id="pauseSettings"[\s\S]*?>Command Hub</, 'Pause menu button is labeled Command Hub');
  for (const [name, src] of [['index.html', html], ['src/ui.js', ui], ['src/menu.js', menu]]) {
    assert.doesNotMatch(src, /Settings &amp; Fast Travel|Settings & Fast Travel|Settings Command Hub|Command Hub &amp; Settings|Solis Command Hub/, `${name} has no conflicting Command Hub alias`);
  }
  assert.doesNotMatch(ui, /Panel\s*\(<strong>I<\/strong>\)|Panel \(I\)/, 'src/ui.js has no Panel (I) jargon');
}

// On a DualSense the touchpad opens a different map in flight, so the Hub's
// controller cards must not give both maps the same label.
{
  const values = getHubControlCards('controller', 'playstation')
    .flatMap((c) => c.rows)
    .filter((r) => r.action === MENU_LABELS.galaxyMap || r.action === MENU_LABELS.surveyMap)
    .map((r) => r.value);
  assert.deepEqual(values, ['Touchpad in flight', 'Touchpad on surface']);

  for (const [profile, shortcut] of [['xbox', 'LT+↑ in flight'], ['nintendo', 'ZL+↑ in flight']]) {
    const row = getGroupedMenuControlRows(profile).flatMap((g) => g.rows)
      .find(([action]) => action === MENU_LABELS.galaxyMap);
    assert.equal(row?.[2], shortcut);
  }
}

// 6. Absence of keyboard/mouse copy in touch hints and touch controls
{
  const DESKTOP_COPY = /\b(?:WASD|LMB|RMB|Space|Shift|Esc|Enter|Tab|Mouse|Click|Double-click|Scroll|Press|Arrow)\b|←\/→|\[[A-Z?]\]/;
  const touchStrings = [
    getInitialHint('touch'),
    getGalaxyHint('touch'),
    getSurveyMapAriaLabel('touch'),
    getSurveyMapNavigationHint('touch'),
    ...getHelpControlRows('touch').flat(),
    ...getHubControlCards('touch').flatMap((c) => c.rows.flatMap((r) => [r.action, r.value])),
  ];
  for (const text of touchStrings) {
    assert.ok(typeof text === 'string' && text.length > 0, 'touch string is non-empty');
    assert.doesNotMatch(text, DESKTOP_COPY, `touch string leaks desktop copy: "${text}"`);
  }
  const kbGalaxyHint = getGalaxyHint('keyboard');
  assert.match(kbGalaxyHint, /←\/→/, 'keyboard galaxy hint mentions arrow selection');
  assert.match(kbGalaxyHint, /\+\/-/, 'keyboard galaxy hint mentions +/- zoom');
  assert.match(kbGalaxyHint, /\bEnter\b/, 'keyboard galaxy hint mentions Enter to jump');
}

// 7. Zero keybind collisions between menus and gameplay actions, plus grouped menu rows
{
  const buildEntry = CONTROL_ENTRIES.find((e) => e.id === 'build-mode');
  const speederEntry = CONTROL_ENTRIES.find((e) => e.id === 'speeder-summon');
  assert.deepEqual(buildEntry?.guideKeys, ['5'], '3D Base Build Mode uses Digit5');
  assert.deepEqual(speederEntry?.guideKeys, ['6'], 'Zephyr-9 speeder summon uses Digit6');

  const menuKeys = new Map();
  for (const entry of CONTROL_ENTRIES) {
    if (entry.category !== 'menus') continue;
    for (const k of entry.guideKeys) {
      if (k.length === 1) menuKeys.set(k.toUpperCase(), entry.id);
    }
  }
  for (const entry of CONTROL_ENTRIES) {
    if (entry.category === 'menus') continue;
    for (const k of entry.guideKeys) {
      if (k.length === 1) {
        assert.ok(
          !menuKeys.has(k.toUpperCase()),
          `key "${k}" collides between ${entry.id} (${entry.category}) and ${menuKeys.get(k.toUpperCase())} (menus)`,
        );
      }
    }
  }

  const grouped = getGroupedMenuControlRows('xbox');
  assert.equal(grouped.length, 3, 'grouped menu rows have 3 categories');
  assert.deepEqual(grouped.map((g) => g.id), ['foot', 'vehicles', 'menus']);
  for (const g of grouped) assert.ok(g.rows.length > 0, `group ${g.id} is non-empty`);
  assert.equal(
    grouped.reduce((n, g) => n + g.rows.length, 0),
    CONTROL_ENTRIES.filter((e) => e.menu).length,
    'grouped menu rows match total menu entries',
  );
}

// 8. Controller and touch bindings match src/gamepad.js, the Field Pack tabs and the touch buttons
{
  const packView = readRepo('src/packView.js');
  assert.match(packView, /tech: 'Deploy'/, 'Field Pack has a Deploy tab');
  assert.match(packView, /armory: 'Armory'/, 'Field Pack has an Armory tab');

  const touchCards = getHubControlCards('touch');
  const touchVehicles = touchCards.find((c) => c.id === 'vehicles').rows;
  assert.ok(
    touchVehicles.some((r) => r.action === 'Pulse Boost / Barrel Roll' && r.value === 'Push left thumb further / ROLL'),
    'touch VEHICLES & SHUTTLE lists Pulse Boost / Barrel Roll',
  );
  assert.ok(!touchVehicles.some((r) => /Starcatch/.test(r.action)), 'touch VEHICLES & SHUTTLE no longer lists on-foot Starcatch');
  const touchFoot = touchCards.find((c) => c.id === 'foot').rows;
  assert.equal(touchFoot.filter((r) => r.action === 'Transit / Starcatch').length, 1, 'touch ON FOOT lists Transit / Starcatch once');

  for (const profile of ['playstation', 'xbox', 'nintendo']) {
    const g = PAD_GLYPHS[profile];
    const menuRows = getGroupedMenuControlRows(profile).flatMap((grp) => grp.rows);

    const buildRow = menuRows.find(([action]) => action === '3D base build mode');
    assert.equal(buildRow?.[2], 'Field Pack → Deploy', `${profile} 3D base build mode names the Deploy tab`);

    const speederValue = `Hold ${g.LT} + ↓ (outdoors)`;
    const menuSpeeder = menuRows.find(([action]) => action === 'Summon Zephyr-9 speeder');
    assert.equal(menuSpeeder?.[2], speederValue, `${profile} menu Speeder row`);
    const hubSpeeder = getHubControlCards('controller', profile).find((c) => c.id === 'vehicles').rows.find((r) => r.action === 'Summon Speeder');
    assert.equal(hubSpeeder?.value, speederValue, `${profile} Command Hub Speeder row`);
    const helpSpeeder = getHelpControlRows('controller', profile).find(([, action]) => action === 'Summon Speeder');
    assert.equal(helpSpeeder?.[0], speederValue, `${profile} Mission Help Speeder row`);

    const fieldPackValue = `↑ outdoors / ${g.LT} indoors`;
    const hubFieldPack = getHubControlCards('controller', profile).flatMap((c) => c.rows).find((r) => r.action === MENU_LABELS.fieldPack);
    assert.equal(hubFieldPack?.value, fieldPackValue, `${profile} Command Hub Field Pack controller row`);
    const helpFieldPack = getHelpControlRows('controller', profile).find(([, what]) => what === MENU_LABELS.fieldPack);
    assert.equal(helpFieldPack?.[0], fieldPackValue, `${profile} Mission Help Field Pack controller row`);
    const menuFieldPack = menuRows.find(([action]) => action === 'Field pack · change tabs');
    assert.ok(menuFieldPack?.[2].includes(fieldPackValue), `${profile} menu Field Pack row agrees with the hub`);

    const starRow = menuRows.find(([action]) => action.startsWith('Starcatch'));
    const [cometBinding, chordBinding, frameBinding] = starRow[2].split(' · ');
    const starcatchValue = `Hold ${g.LT} + ${g.LB} (outdoors)`;
    assert.equal(cometBinding, `${g.R3} at a comet head`, `${profile} R3 is qualified as a comet catch`);
    assert.equal(chordBinding, `${starcatchValue} for Starcatch / grenade`, `${profile} menu Starcatch / Grenade chord`);
    assert.equal(frameBinding, `${g.LT} + ←/→ frames`, `${profile} menu retains frame swapping`);
    const hubStarcatch = getHubControlCards('controller', profile).find((c) => c.id === 'foot').rows.find((r) => r.action === 'Starcatch / Grenade');
    assert.equal(hubStarcatch?.value, starcatchValue, `${profile} Command Hub Starcatch / Grenade chord`);
    const helpStarcatch = getHelpControlRows('controller', profile).find(([, action]) => action === 'Starcatch / Grenade');
    assert.equal(helpStarcatch?.[0], starcatchValue, `${profile} Mission Help Starcatch / Grenade chord`);
  }
}

console.log(`controlsRegistry: ${CONTROL_ENTRIES.length} entries verified (uniqueness, GUIDE.md parity, Command Hub naming, touch-safe copy)`);
