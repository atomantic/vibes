// Pure-Node unit tests for menu deduplication and the dual-mode Map modal.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();
const { FAST_TRAVEL_DESTINATIONS, UI } = await import('../src/ui.js');

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const uiSrc = readFileSync(new URL('../src/ui.js', import.meta.url), 'utf8');
const mainSrc = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');

// 1. Canonical fast-travel destination list has all 11 unique destinations.
{
  assert.equal(FAST_TRAVEL_DESTINATIONS.length, 11, 'canonical fast-travel list has 11 destinations');
  const dests = new Set(FAST_TRAVEL_DESTINATIONS.map((d) => d.dest));
  const ids = new Set(FAST_TRAVEL_DESTINATIONS.map((d) => d.id));
  assert.equal(dests.size, 11, 'all 11 fast-travel destination keys are unique');
  assert.equal(ids.size, 11, 'all 11 fast-travel button IDs are unique');
  for (const required of ['bay', 'hall', 'pod', 'camp', 'ship', 'fly', 'starship', 'bridge', 'engineering', 'hydroponics', 'flightDeck']) {
    assert.ok(dests.has(required), `canonical travel list includes ${required}`);
  }
}

// 2. Dual-mode #mapModal contains both Survey Map and Galaxy Map with WAI-ARIA tabs.
{
  assert.match(html, /id="mapModal"[\s\S]*?id="mapTabSurface"[^>]*data-map-mode="surface"/, '#mapModal has Surface mode tab');
  assert.match(html, /id="mapModal"[\s\S]*?id="mapTabGalaxy"[^>]*data-map-mode="galaxy"/, '#mapModal has Galaxy mode tab');
  assert.match(html, /id="mapPaneSurface"[^>]*data-map-pane="surface"[\s\S]*?id="mapCanvas"/, '#mapPaneSurface wraps #mapCanvas');
  assert.match(html, /id="mapPaneGalaxy"[^>]*data-map-pane="galaxy"[\s\S]*?id="galaxyCanvas"/, '#mapPaneGalaxy wraps #galaxyCanvas');
}

// 3. Command Hub has exactly 4 tabs and no duplicate tool launchers or shuttle buttons in World & Travel.
{
  const hubTabs = [...html.matchAll(/data-hub-tab="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(hubTabs, ['skills', 'starship', 'world', 'settings'], 'Command Hub exposes 4 focused tabs');
  for (const removed of ['hubTabGalaxy', 'hubTabControls', 'flyShip', 'boardShip', 'openPackPanel', 'openCodexPanel', 'openSynthPanel', 'openHelpPanel']) {
    assert.doesNotMatch(html, new RegExp(`id="${removed}"`), `index.html removes redundant #${removed}`);
  }
  assert.match(html, /id="hubTravelList"/, 'Command Hub World & Travel renders canonical #hubTravelList container');
  assert.match(html, /id="hangarFlyBtn"/, 'Command Hub Starship retains #hangarFlyBtn');
  assert.match(html, /id="hangarBoardBtn"/, 'Command Hub Starship retains #hangarBoardBtn');
}

// 4. Pause Menu Expedition section lists only the four symmetric top-level containers.
{
  const pauseSection = html.match(/<div class="pause-group-label">EXPEDITION<\/div>\s*<div class="pause-grid">([\s\S]*?)<\/div>/)?.[1] || '';
  const pauseIds = [...pauseSection.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(
    pauseIds.filter((id) => !id.endsWith('SpBadge')),
    ['pauseMap', 'pausePack', 'pauseCodex', 'pauseSettings'],
    'Pause Menu Expedition grid has 4 symmetric container buttons',
  );
  for (const removed of ['pauseSkills', 'pauseGalaxy', 'pauseOperation', 'pauseSynth']) {
    assert.doesNotMatch(html, new RegExp(`id="${removed}"`), `Pause Menu removes sub-tab duplicate #${removed}`);
  }
}

// 5. Survey Codex has no duplicate GO buttons and owns the single canonical #codexOpenSynth launcher.
{
  assert.doesNotMatch(uiSrc, /class="zone-go"/, 'Survey Codex Zones tab no longer renders duplicate GO buttons');
  assert.match(uiSrc, /id="codexOpenSynth"/, 'Survey Codex Toys tab owns the canonical touch-accessible #codexOpenSynth launcher');
  assert.match(uiSrc, /id="codexOpenTravel"/, 'Survey Codex Zones tab links to Command Hub Fast Travel');
}

// 6. GalaxyMap render loop only runs while #mapModal is open in galaxy mode.
{
  assert.match(
    mainSrc,
    /if\s*\(galaxyMap\s*&&\s*ui\.mapModal\s*&&\s*!ui\.mapModal\.hidden\s*&&\s*ui\.mapMode\s*===\s*'galaxy'\)/,
    'main loop pauses GalaxyMap rendering when #mapModal is hidden or in surface mode',
  );
}

// 7. setHubTab rejects removed tabs and stepHubTab wraps across the 4 remaining tabs.
{
  const calls = [];
  const fakeUi = {
    hubTab: 'skills',
    panel: { querySelector: () => null, querySelectorAll: () => [] },
    handlers: {},
    $: () => null,
    _syncHubExpanded() {},
    _scrollActiveHubTab() {},
    _syncHubBodyFade() {},
    _syncHubTabFades() {},
    renderStarshipHangar() {},
    setHubTab: UI.prototype.setHubTab,
  };
  const origDoc = globalThis.document;
  globalThis.document = { activeElement: null };
  try {
    UI.prototype.setHubTab.call(fakeUi, 'galaxy');
    assert.equal(fakeUi.hubTab, 'skills', 'setHubTab ignores removed galaxy tab');
    UI.prototype.setHubTab.call(fakeUi, 'controls');
    assert.equal(fakeUi.hubTab, 'skills', 'setHubTab ignores removed controls tab');
    for (const expected of ['starship', 'world', 'settings', 'skills']) {
      UI.prototype.stepHubTab.call(fakeUi, 1);
      calls.push(fakeUi.hubTab);
      assert.equal(fakeUi.hubTab, expected);
    }
    assert.deepEqual(calls, ['starship', 'world', 'settings', 'skills']);
  } finally {
    globalThis.document = origDoc;
  }
}

console.log('menuDedup: dual-mode map modal, 4-tab hub, canonical travel list & 4-button pause menu verified');
