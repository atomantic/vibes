// Field Pack economy, multi-tab editing and presentation contracts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerThreeLoader, mockLocalStorage } from './helpers.mjs';
import { Codex } from '../src/codex.js';
import { Pack, STACK, ITEMS, REFINERY } from '../src/inventory.js';
import { LOCKERS, PODS } from '../src/gearSites.js';
import { FRAMES, equipFrame, recoverFrame } from '../src/armory.js';
import { frameArt, itemArt } from '../src/packArt.js';
import { focusableIn } from '../src/focusTrap.js';

registerThreeLoader();
const { packPage, PackView } = await import('../src/packView.js');

const store = mockLocalStorage();
const fresh = () => new Pack(new Codex({ persist: false }));

// A batch may use the slot it empties, never a ninth slot.
{
  const p = fresh();
  p.add('quartz', 7 * STACK);
  p.add('ferrite', 21);
  assert.equal(p.refineBlocked('beryl'), 'full');
  assert.equal(p.refine('beryl'), false);
  assert.equal(p.count('ferrite'), 21);
  p.drop('ferrite', 1);
  assert.equal(p.refineBlocked('beryl'), null);
  assert.equal(p.refine('beryl'), true);
  assert.equal(p.count('beryl'), 10);
  assert.equal(p.slots.length, p.capacity);
  assert.equal(p.refine('beryl'), false);
  assert.equal(p.refine('toString'), false);
  assert.equal(p.refine('core'), false);
}

for (const [id, recipe] of Object.entries(REFINERY)) {
  const p = fresh();
  for (const [item, n] of Object.entries(recipe.cost)) {
    assert.ok(ITEMS[item]);
    assert.equal(p.refine(id), false, 'a partial recipe spends nothing');
    p.add(item, n);
  }
  let changes = 0;
  p.onChange = () => changes++;
  assert.equal(p.refine(id), true);
  assert.equal(changes, 1);
  assert.deepEqual(p.slots, [{ id, n: recipe.n }]);
}

// An unopened cache offers both items or neither. Another tab sees a single
// consistent state even if both tried to open it.
{
  const a = new Pack(new Codex()), b = new Pack(new Codex());
  const pod = PODS[0];
  a.add('beryl', 7 * STACK);
  assert.ok(Object.entries(pod.give).every(([id, n]) => a.room(id) >= n));
  assert.equal(a.canFit(pod.give), false, 'two deposits cannot share the same free slot');
  assert.equal(a.openCache(pod), null);
  assert.ok(!a.codex.caches.has(pod.id));
  assert.equal(a.count('ferrite'), 0);
  a.drop('beryl', STACK);
  assert.deepEqual(a.openCache(pod), { fresh: false, give: pod.give });
  assert.equal(b.openCache(pod), null);
  assert.equal(b.count('quartz'), pod.give.quartz);
  assert.equal(b.count('ferrite'), pod.give.ferrite);
  const locker = LOCKERS.find((c) => c.gear === 'blaster');
  assert.equal(b.openCache(locker).fresh, true);
  assert.equal(a.openCache(locker), null);
  assert.ok(a.has('blaster'));
  a.codex.reset();
}

{
  const p = fresh(), locker = LOCKERS.find((c) => c.gear === 'jetpack');
  p.grant('jetpack');
  assert.deepEqual(p.openCache(locker), { fresh: false, give: { ferrite: 30, beryl: 20 } });
  assert.equal(p.openCache(locker), null);
}

// Emergency reserves are limited, persisted, single-use, and reset with the
// expedition. The second tab cannot double-spend ore or a repair.
{
  const a = new Pack(new Codex());
  a.add('beryl', 40);
  a.add('ferrite', 50);
  a.add('sungold', 5);
  const b = new Pack(new Codex());
  assert.ok(a.refine('cell') && b.refine('cell'));
  assert.equal(a.refine('cell'), false);
  assert.equal(a.refineBlocked('cell'), 'limit');
  assert.equal(a.add('cell', 1), 0);
  assert.equal(a.count('ferrite'), 20);
  assert.ok(b.refine('patch'));
  assert.equal(a.refine('patch'), false);
  assert.equal(a.count('patch'), 1);
  assert.equal(a.patchHull(), true);
  assert.equal(b.patchHull(), false);
  assert.equal(b.saveShield(), true);
  assert.equal(new Pack(new Codex()).count('cell'), 1);
  a.codex.reset();
  assert.equal(b.saveShield(), false);
  assert.deepEqual(b.slots, []);
}

{
  const p = fresh();
  p.setShipCargoBonus(4);
  p.add('ferrite', 9 * STACK);
  p.add('core', 2);
  p.setShipCargoBonus(0);
  const cargo = packPage(p, 'cargo', 9);
  assert.match(cargo, /Over capacity/);
  assert.match(cargo, /data-drop="core" data-n="2"/, 'cargo above capacity remains visible and droppable');
  assert.equal(p.room('core'), STACK - 2);
  assert.equal(p.room('beryl'), 0);
}

{
  const p = fresh();
  for (const id of Object.keys(ITEMS)) assert.doesNotMatch(itemArt(id), /undefined/);
  for (const f of FRAMES) assert.doesNotMatch(frameArt(f.id), /undefined/);
  const cargo = packPage(p, 'cargo');
  assert.match(cargo, /data-locate="multitool"/);
  assert.match(cargo, /data-build="frame"/);
  assert.equal(cargo.match(/<li /g).length, p.capacity);
  assert.match(packPage(p, 'armory', 'finch'), /data-locate="blaster"/);
  p.grant('blaster');
  assert.match(packPage(p, 'armory', 'finch'), /data-equip="finch" >Equip/);
  assert.match(packPage(p, 'armory', 'shrike'), /data-equip="shrike" disabled/);
  for (const tab of ['cargo', 'armory', 'bench', 'refine', 'tech']) {
    const page = packPage(p, tab);
    assert.doesNotMatch(page, /undefined|NaN/);
    assert.match(page, /<div class="kit-tabs overlay-tabs" role="tablist"/);
    assert.ok(page.includes(`class="overlay-tab" id="packTab-${tab}" role="tab"`));
    assert.ok(page.includes(`id="packPage" class="kit-page" role="tabpanel" aria-labelledby="packTab-${tab}"`));
    assert.ok(page.includes(`role="tab" data-pack-tab="${tab}" aria-selected="true" aria-controls="packPage" tabindex="0"`));
    for (const other of ['cargo', 'armory', 'bench', 'refine', 'tech']) {
      if (other !== tab) {
        assert.ok(page.includes(`role="tab" data-pack-tab="${other}" aria-selected="false" aria-controls="packPage" tabindex="-1"`));
      }
    }
  }
}
// Inspecting a locked frame explains its source without comparing to the
// default carbine as if it were already equipped. A rover can earn a frame
// before its owner has opened the grip locker.
{
  const p = fresh();
  const art = new Set();
  for (const frame of FRAMES) {
    art.add(frameArt(frame.id));
    const screen = packPage(p, 'armory', frame.id);
    assert.ok(screen.includes(frame.source));
    assert.ok(screen.includes(frame.perk));
    assert.equal(screen.match(/data-frame-id="/g).length, FRAMES.length);
    assert.equal(screen.match(/aria-pressed="true"/g).length, 1);
    assert.doesNotMatch(screen, /data-equip=|<strong>vs |NaN|undefined/);
  }
  assert.equal(art.size, FRAMES.length, 'each frame has a distinct silhouette');
  recoverFrame(p.codex, false);
  const recovered = packPage(p, 'armory', 'ibis');
  assert.match(recovered, /Frame recovered/);
  assert.match(recovered, /data-locate="blaster"/);
  assert.doesNotMatch(recovered, /data-equip=|Defeat a Warden/);
}

// The inspected Armory card is the only frame in Tab order. Preview changes
// keep the roving stop in sync with aria-pressed, while focusableIn skips the
// other cards and reaches the inspector action next.
{
  const p = fresh();
  p.grant('blaster');
  const html = packPage(p, 'armory', 'finch');
  const cards = [...html.matchAll(/data-frame-id="([^"]+)" aria-pressed="(true|false)" tabindex="(-?\d+)"/g)];
  assert.equal(cards.length, FRAMES.length);
  assert.equal(cards.filter(([, , pressed, tabIndex]) => pressed === 'true' && tabIndex === '0').length, 1);
  assert.ok(cards.filter(([, , pressed, tabIndex]) => pressed === 'false' && tabIndex === '-1').length === FRAMES.length - 1);

  const old = { attrs: { 'aria-pressed': 'true' }, tabIndex: 0,
    getAttribute(name) { return this.attrs[name] ?? null; },
    setAttribute(name, value) { this.attrs[name] = String(value); } };
  const next = { dataset: { frameId: 'rook' }, attrs: { 'aria-pressed': 'false' }, tabIndex: -1,
    getAttribute(name) { return this.attrs[name] ?? null; },
    setAttribute(name, value) { this.attrs[name] = String(value); } };
  const inspector = { innerHTML: '' };
  const view = { body: { querySelector(selector) {
    if (selector === '[data-frame-id][aria-pressed="true"]') return old;
    if (selector === '.kit-inspector') return inspector;
    return null;
  } }, pack: p };
  PackView.prototype.preview.call(view, next);
  assert.equal(old.getAttribute('aria-pressed'), 'false');
  assert.equal(old.tabIndex, -1);
  assert.equal(next.getAttribute('aria-pressed'), 'true');
  assert.equal(next.tabIndex, 0);

  const selected = { tabIndex: 0, disabled: false, offsetParent: {}, matches: () => false };
  const equip = { tabIndex: 0, disabled: false, offsetParent: {}, matches: () => false };
  const unselected = { tabIndex: -1, disabled: false, offsetParent: {}, matches: () => false };
  assert.deepEqual(focusableIn({ querySelectorAll: () => [selected, unselected, equip] }), [selected, equip],
    'Tab proceeds from the selected card to the enabled inspector action');
}

// One trigger pull is the unit of comparison. Check Finch's seven pellets,
// burst rate, speed and heat against Rook with and without live upgrades.
{
  const p = fresh();
  p.grant('blaster');
  const inspect = (id) => packPage(p, 'armory', id);
  const rows = (html) => Array.from(html.matchAll(/<b>(\d+)<\/b><em class="(gain|loss)">([+-]\d+)<\/em>/g),
    ([, value, tone, change]) => [+value, tone, +change]);
  const finch = inspect('finch');
  assert.match(finch, /vs Rook/);
  assert.match(finch, /8 × 7/);
  assert.deepEqual(rows(finch), [
    [56, 'gain', 36], [117, 'gain', 6], [125, 'loss', -208], [105, 'loss', -15], [7, 'loss', -12],
  ]);
  p.codex.upgrades.add('coil');
  p.codex.skills.add('van_bolts');
  assert.deepEqual(rows(inspect('finch')).slice(0, 2), [[126, 'gain', 82], [263, 'gain', 19]]);
  assert.equal(p.codex.armory.equipped, 'rook', 'previews never fit a frame');
  assert.ok(equipFrame(p, 'finch'));
  assert.match(inspect(), /data-frame-id="finch" aria-pressed="true"/);
  assert.deepEqual(rows(inspect()), []);
  assert.match(inspect('rook'), /vs Finch/);
  assert.match(packPage(p, 'cargo'), /126 dmg · 125 RPM/);
}

// A discovery reward is paid once across tabs, whole or not at all.
{
  const a = new Pack(new Codex({ flushDelayMs: 400 })), b = new Pack(new Codex({ flushDelayMs: 400 }));
  const done = (c) => c.milestones.has('monolith');
  const give = { sungold: 15, quartz: 15 };
  const record = (c) => { c.logs.add('monolith'); c.milestones.add('monolith'); };
  a.add('ferrite', 7 * STACK);
  assert.equal(a.payOnce(done, give, record), 'full');
  assert.equal(a.count('sungold') + a.count('quartz'), 0, 'a full pack takes no part of the reward');
  assert.ok(!a.codex.milestones.has('monolith'));
  assert.ok(!a.codex.logs.has('monolith'));
  a.drop('ferrite', STACK);
  assert.equal(a.payOnce(done, give, record), 'paid');
  // Without any flush() or storage event, the milestone/log and reward are already persisted atomically.
  const storedAfterA = JSON.parse(localStorage.getItem('solistation-codex-v1'));
  assert.ok(storedAfterA.milestones.includes('monolith'), 'monolith milestone persisted atomically with payOnce');
  assert.ok(storedAfterA.logs.includes('monolith'), 'monolith log persisted atomically with payOnce');
  assert.equal(storedAfterA.pack.sungold, 15);
  assert.equal(storedAfterA.pack.quartz, 15);
  assert.equal(b.payOnce(done, give, record), 'known', 'the other tab reads the saved record immediately without waiting for flush');
  assert.equal(b.count('sungold'), 15);
  assert.equal(b.count('quartz'), 15);
  // Flushing both tabs (e.g. timer or pagehide) never duplicates the reward.
  a.codex.flush();
  b.codex.flush();
  const storedAfterFlush = JSON.parse(localStorage.getItem('solistation-codex-v1'));
  assert.equal(storedAfterFlush.pack.sungold, 15, 'sungold stays 15 after both tabs flush');
  assert.equal(storedAfterFlush.pack.quartz, 15, 'quartz stays 15 after both tabs flush');
  // Immediate reload (pagehide without flush) still sees the claimed record and reward.
  const reloaded = new Pack(new Codex({ flushDelayMs: 400 }));
  assert.equal(reloaded.payOnce(done, give, record), 'known', 'reloaded tab cannot re-claim');
  assert.equal(reloaded.count('sungold'), 15);
  assert.equal(reloaded.count('quartz'), 15);
  a.codex.reset();
  assert.equal(b.payOnce(done, give, record), 'paid', 'a new expedition can claim again without a reload');
  assert.equal(b.count('sungold'), 15);
  b.codex.reset();
}

// Same two-tab atomic payOnce contract for Vespera, Halcyon, Observatory, and Wreck Salvage,
// plus source-level verification that main.js claimDiscovery wires all 5 sites through record.
{
  const discoveries = [
    { name: 'vespera', done: (c) => c.milestones.has('vespera'), give: { sungold: 25, beryl: 20 }, record: (c) => { c.logs.add('vespera'); c.milestones.add('vespera'); } },
    { name: 'halcyon', done: (c) => c.milestones.has('halcyon'), give: { beryl: 25, sungold: 15 }, record: (c) => { c.logs.add('halcyon'); c.milestones.add('halcyon'); } },
    { name: 'observatory', done: (c) => c.milestones.has('observatory'), give: { quartz: 15, sungold: 5 }, record: (c) => { c.logs.add('observatory'); c.milestones.add('observatory'); } },
    { name: 'wreck', done: (c) => c.wreckSalvaged, give: { ferrite: 25, core: 2 }, record: (c) => { c.wreckSalvaged = true; } },
  ];
  for (const d of discoveries) {
    store.clear();
    const tabA = new Pack(new Codex({ flushDelayMs: 400 }));
    const tabB = new Pack(new Codex({ flushDelayMs: 400 }));
    assert.equal(tabA.payOnce(d.done, d.give, d.record), 'paid', `${d.name}: tab A claims once`);
    assert.equal(tabB.payOnce(d.done, d.give, d.record), 'known', `${d.name}: tab B sees saved claim before any flush`);
    tabA.codex.flush();
    tabB.codex.flush();
    const after = new Pack(new Codex({ flushDelayMs: 400 }));
    for (const [item, qty] of Object.entries(d.give)) {
      assert.equal(after.count(item), qty, `${d.name}: ${item} stays ${qty} across tabs and pagehide`);
    }
    assert.equal(after.payOnce(d.done, d.give, d.record), 'known', `${d.name}: reloaded tab cannot re-claim`);
  }
  store.clear();

  const mainSrc = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const claimFn = mainSrc.slice(mainSrc.indexOf('function claimDiscovery('), mainSrc.indexOf('function registerExteriorInteractables('));
  assert.match(claimFn, /pack\.payOnce\(done, give, record\)/, 'claimDiscovery forwards atomic record callback to pack.payOnce');
  assert.match(mainSrc, /claimDiscovery\(\s*\(c\) => c\.milestones\.has\('vespera'\),\s*\{ sungold: 25, beryl: 20 \},\s*\{ log: 'vespera', milestone: 'vespera' \},?\s*\)/);
  assert.match(mainSrc, /claimDiscovery\(\s*\(c\) => c\.milestones\.has\('halcyon'\),\s*\{ beryl: 25, sungold: 15 \},\s*\{ log: 'halcyon', milestone: 'halcyon' \},?\s*\)/);
  assert.match(mainSrc, /claimDiscovery\(\s*\(c\) => c\.milestones\.has\('monolith'\),\s*\{ sungold: 15, quartz: 15 \},\s*\{ log: 'monolith', milestone: 'monolith' \},?\s*\)/);
  assert.match(mainSrc, /claimDiscovery\(\s*\(c\) => c\.milestones\.has\('observatory'\),\s*\{ quartz: 15, sungold: 5 \},\s*\{ log: 'observatory', milestone: 'observatory' \},?\s*\)/);
  assert.match(mainSrc, /claimDiscovery\(\(c\) => c\.wreckSalvaged, \{ ferrite: 25, core: 2 \}, \{ flag: 'wreckSalvaged' \}\)/);
}

// Inline drop safeguards, Undo banner, in-modal deploy status, and deployed roster.
{
  const p = fresh();
  p.add('ferrite', 45);
  p.add('quartz', 20);
  const unarmed = packPage(p, 'cargo', 0);
  assert.match(unarmed, /data-drop-part="ferrite" data-n="10"/, 'stacks over 10 offer partial Drop 10');
  assert.match(unarmed, /data-drop="ferrite" data-n="45"/, 'full stack drop starts unarmed');
  assert.doesNotMatch(unarmed, /data-drop-confirm=/, 'confirm button hidden until Drop is clicked');

  const armed = packPage(p, 'cargo', 0, { confirmDrop: { slot: 0, id: 'ferrite', n: 45 } });
  assert.match(armed, /data-drop-confirm="ferrite" data-n="45"/, 'inline confirm button appears when armed');
  assert.match(armed, /data-drop-cancel="1"/, 'inline cancel button appears when armed');

  const withUndo = packPage(p, 'cargo', 0, { undo: { item: 'quartz', n: 20 } });
  assert.match(withUndo, /Dropped <b>20 Lilac Quartz<\/b> from Cargo/, 'undo strip names dropped quantity and item');
  assert.match(withUndo, /data-undo-drop="1"/, 'undo strip renders Undo button');

  const indoorDeploy = packPage(p, 'tech', null, {
    deploy: {
      canDeploy: false,
      reason: 'surface',
      reasonLabel: 'Surface only',
      reasonDetail: 'Step outside onto Serath’s surface to deploy field tech.',
      items: [],
      maxItems: 12,
      playerPos: null,
    },
  });
  assert.match(indoorDeploy, /Step outside onto Serath’s surface to deploy field tech\./, 'indoor deploy shows in-modal status banner');
  assert.match(indoorDeploy, /data-open-build="1" disabled>Open 3D Build Mode/, '3D Build Mode is disabled indoors');
  assert.match(indoorDeploy, /data-deploy="beacon"[^>]*disabled>Surface only<\/button>/, 'indoor deploy disables button with Surface only');
  assert.match(indoorDeploy, /0 \/ 12 deployed/, 'deploy tab shows live deployed count');

  const vehicleDeploy = packPage(p, 'tech', null, {
    deploy: {
      canDeploy: false,
      reason: 'vehicle',
      reasonLabel: 'Exit vehicle',
      reasonDetail: 'Exit your vehicle to deploy field tech on foot.',
      items: [{ id: 'beacon-0', kind: 'beacon', pos: { x: 30, z: 40 } }],
      maxItems: 12,
      playerPos: { x: 0, z: 0 },
    },
  });
  assert.match(vehicleDeploy, /data-open-build="1" disabled>Open 3D Build Mode/, '3D Build Mode is disabled in a vehicle');
  assert.match(vehicleDeploy, /data-deploy="beacon"[^>]*disabled>Exit vehicle<\/button>/, 'vehicle deploy disables button with Exit vehicle');
  assert.match(vehicleDeploy, /1 \/ 12 deployed/, 'live count reflects deployed devices');
  assert.match(vehicleDeploy, /50 m away/, 'deployed roster shows distance from player');
  assert.match(vehicleDeploy, /data-dismantle="beacon-0"/, 'deployed roster provides Dismantle button');

  const capItems = Array.from({ length: 12 }, (_, i) => ({ id: `beacon-${i}`, kind: 'beacon', pos: { x: i * 10, z: 0 } }));
  const capPrompt = packPage(p, 'tech', null, {
    deploy: { canDeploy: true, reason: null, items: capItems, maxItems: 12, playerPos: { x: 0, z: 0 } },
    confirmReplace: { kind: 'pylon', oldId: 'beacon-0', oldName: 'Waypoint Beacon', newName: 'Solar Shield Pylon', dist: 12 },
  });
  assert.match(capPrompt, /12 \/ 12 deployed/, 'cap counter shows 12 / 12');
  assert.match(capPrompt, /Replace oldest <b>Waypoint Beacon<\/b> \(12 m away\) with <b>Solar Shield Pylon<\/b>\?/);
  assert.match(capPrompt, /data-open-build="1">Open 3D Build Mode/, '3D Build Mode is enabled on foot even at the deployment cap');
  assert.match(capPrompt, /data-deploy-replace="pylon"/);
  assert.match(capPrompt, /data-deploy-cancel="1"/);
  assert.match(capPrompt, /class="kit-oldest">Oldest<\/span>/, 'oldest device is tagged at cap');
}

// Cross-tab save integrity for Pack.drop, Pack.restoreDrop, and PackView Undo / cap reconfirmation.
{
  const makeFakeDom = () => {
    const summaryHolder = { before() {} };
    const modal = { hidden: false, addEventListener() {} };
    const body = {
      innerHTML: '',
      scrollTop: 0,
      addEventListener() {},
      closest: () => modal,
      contains: () => false,
      querySelector: () => null,
      getBoundingClientRect: () => ({ bottom: 600 }),
    };
    const prevDoc = globalThis.document;
    globalThis.document = {
      activeElement: null,
      createElement: () => ({ className: '', innerHTML: '', setAttribute() {} }),
      getElementById: () => summaryHolder,
    };
    return {
      body,
      restore: () => { globalThis.document = prevDoc; },
    };
  };

  // 1. Stale local quartz=100, stored quartz=10, request Drop 10 -> drops 10 and offers Undo 10 (never Undo 100).
  const dom = makeFakeDom();
  try {
    const tabA = new Pack(new Codex());
    tabA.codex.reset();
    tabA.add('quartz', 100);
    tabA.codex.flush();
    const tabB = new Pack(new Codex());
    assert.equal(tabB.drop('quartz', 90), 90, 'tabB drops 90 quartz in storage');
    assert.equal(tabA.count('quartz'), 100, 'tabA still has stale local quartz=100 before sync');

    const view = new PackView(dom.body, tabA, {
      drop: (item, n) => tabA.dropWithUndo(item, n),
      undoDrop: (item, n, tx) => tabA.restoreDrop(item, n, tx),
    });
    view._dropAndOfferUndo('quartz', 10);
    assert.equal(tabA.count('quartz'), 0, 'tabA synced to 10 and dropped 10');
    assert.equal(view.undo?.n, 10, 'undo offers exact synchronized dropped amount (10), never stale 100');

    view.activate({ dataset: { undoDrop: '1' } });
    assert.equal(tabA.count('quartz'), 10, 'undo restores only 10 quartz, preventing +90 resource duplication');
    assert.equal(view.undo, null, 'undo is consumed after restore');

    // 2. Undo is discarded on same-tab reset and never resurrects an erased save.
    tabA.add('ferrite', 20);
    view._dropAndOfferUndo('ferrite', 10);
    assert.equal(view.undo?.n, 10);
    tabA.codex.reset();
    assert.equal(store.get('solistation-codex-v1'), undefined, 'reset removed stored codex');
    view.activate({ dataset: { undoDrop: '1' } });
    assert.equal(tabA.count('ferrite'), 0, 'reset invalidates pending undo');
    assert.equal(store.get('solistation-codex-v1'), undefined, 'expired undo does not resurrect erased save');
    assert.match(view.notice?.text ?? '', /Undo expired/, 'expired undo explains why restore was skipped');

    // 3. Undo is discarded on unsynced cross-tab reset or external replacement.
    tabA.add('beryl', 30);
    view._dropAndOfferUndo('beryl', 10);
    assert.equal(view.undo?.n, 10);
    const tabC = new Pack(new Codex());
    tabC.add('beryl', 5); // External replacement of stored save by another tab
    tabC.codex.flush();
    view.activate({ dataset: { undoDrop: '1' } });
    assert.equal(tabA.count('beryl'), 25, 'external replacement invalidates undo and preserves tabC state (20 + 5)');
    assert.match(view.notice?.text ?? '', /Undo expired/, 'external replacement reports expired undo');

    tabA.add('beryl', 10);
    view._dropAndOfferUndo('beryl', 10);
    assert.equal(view.undo?.n, 10);
    tabC.codex.reset(); // External reset without storage event
    view.activate({ dataset: { undoDrop: '1' } });
    assert.equal(tabA.count('beryl'), 0, 'unsynced cross-tab reset invalidates undo');
    assert.equal(store.get('solistation-codex-v1'), undefined, 'unsynced cross-tab reset stays erased');

    // 4. Late cap replacement confirmation reconfirms when another tab changes the oldest device.
    let roster = Array.from({ length: 12 }, (_, i) => ({
      id: i === 0 ? 'beacon-0' : i === 1 ? 'miner-1' : `pylon-${i}`,
      kind: i === 0 ? 'beacon' : i === 1 ? 'miner' : 'pylon',
      pos: { x: i * 10, z: 0 },
    }));
    const deployCalls = [];
    const capView = new PackView(dom.body, tabA, {
      deployState: () => ({ canDeploy: true, reason: null, items: roster, maxItems: 12, playerPos: { x: 0, z: 0 } }),
      deploy: (kind, opts = {}) => {
        deployCalls.push({ kind, ...opts });
        if (opts.replaceOldest && opts.expectedOldestId && roster[0]?.id !== opts.expectedOldestId) {
          return 'stale';
        }
        roster = [...roster.slice(1), { id: `${kind}-new`, kind, pos: { x: 99, z: 0 } }];
        return 'ok';
      },
    });
    capView.tab = 'tech';
    capView.activate({ dataset: { deploy: 'pylon' } });
    assert.equal(capView.confirmReplace?.oldId, 'beacon-0', 'initial confirmation captures beacon-0');

    // Another tab replaces beacon-0 so miner-1 becomes oldest before user confirms.
    roster = [...roster.slice(1), { id: 'jumppad-12', kind: 'jumppad', pos: { x: 120, z: 0 } }];
    capView.activate({ dataset: { deployReplace: 'pylon' } });
    assert.equal(deployCalls.length, 1);
    assert.equal(deployCalls[0].expectedOldestId, 'beacon-0', 'confirmation forwards captured expectedOldestId');
    assert.equal(roster[0].id, 'miner-1', 'miner-1 was NOT evicted by stale confirmation');
    assert.equal(capView.confirmReplace?.oldId, 'miner-1', 'PackView re-arms confirmation with new oldest miner-1');
    assert.equal(capView.confirmReplace?.stale, true, 'reconfirmation flags stale roster change');
    assert.match(dom.body.innerHTML, /Deployed roster changed.*Auto-Harvester/, 'UI informs player of changed oldest device');

    // Second confirmation with fresh oldId succeeds.
    capView.activate({ dataset: { deployReplace: 'pylon' } });
    assert.equal(deployCalls.length, 2);
    assert.equal(deployCalls[1].expectedOldestId, 'miner-1');
    assert.equal(capView.confirmReplace, null);
    assert.equal(roster.at(-1).kind, 'pylon', 'reconfirmed deploy replaces current oldest');

    view.clearUndo();
    capView.clearUndo();
    tabA.codex.reset();
  } finally {
    dom.restore();
  }
}

// Hot Pack.add coalescing, full-pack short-circuiting, and synchronous critical transactions.
{
  const origStorage = globalThis.localStorage;
  let gets = 0;
  let sets = 0;
  globalThis.localStorage = {
    getItem: (k) => { gets++; return origStorage.getItem(k); },
    setItem: (k, v) => { sets++; return origStorage.setItem(k, v); },
    removeItem: (k) => origStorage.removeItem(k),
  };
  try {
    // 1. 1,000-call Pack.add burst coalesces to <= 1 getItem and 1 setItem after flush.
    const burstCodex = new Codex({ flushDelayMs: 400 });
    burstCodex.reset();
    const burstPack = new Pack(burstCodex);
    burstPack.setShipCargoBonus(4);
    gets = 0;
    sets = 0;
    for (let i = 0; i < 1000; i++) {
      const item = i < 500 ? 'ferrite' : i < 800 ? 'quartz' : 'beryl';
      assert.equal(burstPack.add(item, 1), 1);
    }
    assert.equal(gets, 0, '1,000 Pack.add calls trigger 0 sync reads during burst');
    assert.equal(sets, 0, '1,000 Pack.add calls trigger 0 sync writes during burst');
    assert.equal(burstCodex.flush(), true);
    assert.ok(gets <= 1, `expected <= 1 getItem after flush, got ${gets}`);
    assert.equal(sets, 1, `expected 1 setItem after flush, got ${sets}`);
    const reloadedBurst = new Pack(new Codex());
    assert.equal(reloadedBurst.count('ferrite'), 500);
    assert.equal(reloadedBurst.count('quartz'), 300);
    assert.equal(reloadedBurst.count('beryl'), 200);
    burstCodex.reset();

    // 2. Same-frame two-item harvest/reward coalesces to 1 setItem after flush.
    const rewardCodex = new Codex({ flushDelayMs: 400 });
    const rewardPack = new Pack(rewardCodex);
    gets = 0;
    sets = 0;
    assert.equal(rewardPack.add('quartz', 15), 15);
    assert.equal(rewardPack.add('sungold', 15), 15);
    assert.equal(sets, 0);
    assert.equal(rewardCodex.flush(), true);
    assert.equal(sets, 1, 'same-frame multi-item Pack.add coalesces to 1 write');
    assert.equal(new Pack(new Codex()).count('quartz'), 15);
    assert.equal(new Pack(new Codex()).count('sungold'), 15);
    rewardCodex.reset();

    // 3. Full-pack Pack.add (took === 0) triggers 0 setItem and 0 onChange callbacks.
    const fullCodex = new Codex({ flushDelayMs: 400 });
    const fullPack = new Pack(fullCodex);
    assert.equal(fullPack.add('ferrite', 8 * STACK), 8 * STACK);
    fullCodex.flush();
    let changes = 0;
    fullPack.onChange = () => changes++;
    gets = 0;
    sets = 0;
    assert.equal(fullPack.add('ferrite', 5), 0);
    assert.equal(fullPack.add('quartz', 5), 0);
    assert.equal(changes, 0, 'full-pack no-op add skips onChange');
    assert.equal(gets, 0, 'full-pack no-op add skips storage reads');
    assert.equal(sets, 0, 'full-pack no-op add skips storage writes');
    assert.equal(fullCodex._dirty, false, 'full-pack no-op add does not mark codex dirty');
    assert.equal(fullCodex._flushTimer, null, 'full-pack no-op add schedules no flush timer');
    fullCodex.reset();

    // 4. Critical Pack transactions flush pending deferred Pack.add writes synchronously.
    const txCodex = new Codex({ flushDelayMs: 400 });
    const txPack = new Pack(txCodex);
    txPack.add('ferrite', 60);
    txPack.add('quartz', 20);
    assert.equal(txCodex._dirty, true);
    assert.equal(txPack.build('frame'), true);
    assert.equal(txCodex._dirty, false, 'build flushes pending writes synchronously');
    assert.equal(new Pack(new Codex()).built('frame'), true);
    txCodex.reset();

    // 5. Concurrent capacity-8 tabs cannot bypass shared Pack.room capacity on sequential flush.
    const capCodexA = new Codex({ flushDelayMs: 400 });
    capCodexA.visitZone('bay');
    const capCodexB = new Codex({ flushDelayMs: 400 });
    const capPackA = new Pack(capCodexA);
    const capPackB = new Pack(capCodexB);
    assert.equal(capPackA.capacity, 8);
    assert.equal(capPackB.capacity, 8);
    assert.equal(capPackA.add('ferrite', 8 * STACK), 8 * STACK);
    assert.equal(capPackB.add('quartz', 8 * STACK), 8 * STACK);

    const conflicts = [];
    const notifications = [];
    const reloadEvents = [];
    capCodexB.onPackConflict = (info) => conflicts.push(info);
    capCodexB.onNotify = (kicker, body) => notifications.push({ kicker, body });
    capCodexB.onReload = (info) => reloadEvents.push(info);

    assert.equal(capCodexA.flush(), true, 'first tab persists its 8 slots');
    assert.equal(capCodexB.flush(), false, 'second tab cannot admit 8 more slots into a full 8-slot pack');
    assert.equal(capPackB.slots.length, 8, 'reconciled pack never exceeds capacity 8');
    assert.equal(capPackB.count('ferrite'), 800);
    assert.equal(capPackB.count('quartz'), 0);
    const storedAfterFull = new Pack(new Codex());
    assert.equal(storedAfterFull.slots.length, 8, 'stored pack never overfills to 16 slots');
    assert.equal(storedAfterFull.count('ferrite'), 800);
    assert.equal(storedAfterFull.count('quartz'), 0);
    assert.deepEqual(conflicts, [{ overflow: { quartz: 800 }, applied: {} }], 'conflict reports exact rejected overflow');
    assert.equal(reloadEvents.length, 1);
    assert.deepEqual({ ...reloadEvents[0].overflow }, { quartz: 800 });
    assert.equal(notifications.length, 1);
    assert.equal(notifications[0].kicker, 'PACK FULL');
    capCodexA.reset();

    // 6. Partial remaining capacity admits what fits and reports the exact overflow.
    const partCodexA = new Codex({ flushDelayMs: 400 });
    partCodexA.visitZone('bay');
    const partCodexB = new Codex({ flushDelayMs: 400 });
    const partPackA = new Pack(partCodexA);
    const partPackB = new Pack(partCodexB);
    assert.equal(partPackA.add('ferrite', 550), 550); // 6 slots (5 full + 50 loose)
    assert.equal(partPackB.add('quartz', 500), 500); // 5 slots requested, only 2 free after A flushes
    const partConflicts = [];
    partCodexB.onPackConflict = (info) => partConflicts.push(info);
    assert.equal(partCodexA.flush(), true);
    assert.equal(partCodexB.flush(), true, 'partial admission persists the 200 quartz that fit');
    assert.equal(partPackB.slots.length, 8, 'partial merge stays within capacity 8');
    assert.equal(partPackB.count('ferrite'), 550);
    assert.equal(partPackB.count('quartz'), 200);
    assert.deepEqual(partConflicts, [{ overflow: { quartz: 300 }, applied: { quartz: 200 } }]);
    const storedAfterPartial = new Pack(new Codex());
    assert.equal(storedAfterPartial.slots.length, 8);
    assert.equal(storedAfterPartial.count('ferrite'), 550);
    assert.equal(storedAfterPartial.count('quartz'), 200);
    partCodexA.reset();
  } finally {
    globalThis.localStorage = origStorage;
  }
}

console.log('pack: caches, refining, reserves, equipment and pack pages passed');
