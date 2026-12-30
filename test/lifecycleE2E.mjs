// Boot -> Title -> save -> reload -> Continue -> Pause -> Reset all, driven through the real DOM.
// The speedrun boots with ?debug=1 and never shows the Title, so this phase navigates the same
// Chrome to ?title=1 (plus debug=1 only to read state back through window.__lilac).
import { playActions } from './actionsE2E.mjs';
import { flyFrontier } from './frontierE2E.mjs';

const SETTINGS_KEY = 'lilac-frontier-settings-v1';
const SAVE_KEY = 'solistation-save-v1';
const CODEX_KEY = 'solistation-codex-v1';
const CODEX_BACKUP_KEY = 'solistation-codex-v1-backup';
const BASE_KEY = 'solistation-base-v1';
const SKY_RECORD = 'solistation-kite-v1-0';
const SKY_HISTORICAL_RECORD = 'solistation-kite-v1-999';
const SKY_FILTERS = 'solistation-kite-filters';
// A reset codex persists as a pristine record (the bay is logged once the world runs) rather than disappearing.
const pristineCodex = (raw) => {
  if (raw === null) return true;
  const c = JSON.parse(raw);
  return c.crystals.length === 0 && c.logs.length === 0 && c.milestones.length === 0 && c.zones.length <= 1;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForCondition(condition, label, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await condition().catch(() => false)) return true;
    await sleep(100);
  }
  throw new Error(`lifecycle: timed out waiting for ${label}`);
}

// The restoring text may appear before CDP delivers Fetch.requestPaused.
// Both the actual held request and the new document's loading state are required.
export function waitForTitle0Barrier(getHeldRequest, isRestoring, ms) {
  return waitForCondition(async () => Boolean(getHeldRequest()) && isRestoring(),
    'title=0 intercepted starship fetch and delayed saved realm', ms);
}

// Run in the page. Rewrites the stored codex as another tab would and sends the
// matching storage event, so the world must follow it on and off again.
function syncAcrossTabs(key) {
  const a = window.__lilac;
  const { codex, echoShards, outside, space, frontier, biomes, circuit, finale, starship, sound } = a;
  const results = [];
  const check = (name, ok, detail = '') => results.push({ name: 'lifecycle: other tab ' + name, ok: Boolean(ok), detail: ok ? '' : String(detail) });
  const beacon = outside.landmarks.find((lm) => lm.key === 'beacon');
  const original = localStorage.getItem(key);
  const other = (data) => {
    localStorage.setItem(key, JSON.stringify(data));
    window.dispatchEvent(new StorageEvent('storage', { key }));
  };
  const world = () => ({
    shards: echoShards.collectedCount, beam: beacon.obj.isHeld(), monolith: frontier.awakened,
    observatory: frontier.observatoryAwake, wreck: biomes._wreckLooted, vespera: space.vespera.synced,
    halcyon: space.halcyon.synced, lap: circuit.bestSec, aurora: finale.active,
    dawn: starship.harmonicDawn, music: sound.finaleActive,
  });
  const matches = (want) => Object.entries(want).every(([k, v]) => world()[k] === v);
  const fresh = { expedition: 'other-tab-fresh' };
  const done = {
    expedition: 'other-tab-done',
    echoShards: echoShards.shards.map((s) => s.id),
    milestones: [beacon.milestone],
    logs: ['relay', 'monolith', 'observatory', 'vespera', 'halcyon'],
    wreckSalvaged: true, finaleCompleted: true, roverBestSec: 60,
  };
  const off = { shards: 0, beam: false, monolith: false, observatory: false, wreck: false, vespera: false, halcyon: false, lap: null, aurora: false, dawn: false, music: false };
  const on = { shards: 5, beam: true, monolith: true, observatory: true, wreck: true, vespera: true, halcyon: true, lap: 60, aurora: true, dawn: true, music: true };
  other(fresh);
  check('starts from an empty save', matches(off), JSON.stringify(world()));
  other(done);
  check('discoveries appear without a reload', matches(on), JSON.stringify(world()));
  check('discoveries replay no shockwave', !frontier.waveRing.visible);
  // A later save from that tab, as while it mines, restarts nothing.
  finale.progress = 0.5;
  sound._musicNextAt = 1234;
  other({ ...done, pack: { quartz: 1 } });
  check('saves do not restart the aurora, music or beams', codex.pack.quartz === 1 && matches(on)
    && finale.progress === 0.5 && sound._musicNextAt === 1234, JSON.stringify(world()));
  other(fresh);
  check('new expedition clears the world', matches(off), JSON.stringify(world()));
  if (original === null) localStorage.removeItem(key);
  else localStorage.setItem(key, original);
  window.dispatchEvent(new StorageEvent('storage', { key }));
  return results;
}

// Run in the page. Stands on a mesa summit and deploys a jump-pad through the Field Pack.
async function deployOnSummit() {
  const { groundHeight } = await import('/src/outside.js');
  const l = window.__lilac;
  const [baseBuild] = await Promise.all([l.ensureBaseBuild(), l.kitHud.preload()]);
  const { controls, outside, pack, ui, THREE } = l;
  const mesa = outside.blockers.find((b) => b.mesa && outside.mesaTop(b.x, b.z) > groundHeight(b.x, b.z) + 6);
  const top = outside.mesaTop(mesa.x, mesa.z);
  const tick = (n) => { for (let i = 0; i < n; i++) l.tickWorld(1 / 30); };
  l.intro.finish(true);
  controls.teleport(new THREE.Vector3(mesa.x, top, mesa.z), 0, 0);
  l.camera.position.set(mesa.x, top + 1.7, mesa.z);
  tick(5);
  pack.add('ferrite', 20);
  pack.add('sungold', 10);
  ui.togglePack(true);
  document.querySelector('[data-pack-tab="tech"]').click();
  document.querySelector('[data-deploy="jumppad"]').click();
  const pad = baseBuild.items.at(-1);
  if (pad?.kind !== 'jumppad') return { deployed: false, zone: controls.zone };
  let peak = controls.pos.y;
  for (let i = 0; i < 20; i++) { tick(1); peak = Math.max(peak, controls.pos.y); }
  return { deployed: true, x: pad.pos.x, z: pad.pos.z, y: pad.pos.y, top: outside.mesaTop(pad.pos.x, pad.pos.z), rise: peak - top };
}

export async function runLifecycle(cdp, baseUrl, { loadMs = 120000, pageErrors = null, shard = 'all' } = {}) {
  if (shard !== 'all' && shard !== 'core' && shard !== 'recovery') {
    throw new Error(`lifecycle: unknown shard "${shard}" (expected "all", "core", or "recovery")`);
  }
  const runCore = shard === 'all' || shard === 'core';
  const runRecovery = shard === 'all' || shard === 'recovery';
  const checks = [];
  const check = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail: ok ? '' : String(detail) });
  const ev = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  };
  const waitFor = (expression, label, ms = 20000) => waitForCondition(() => ev(expression), label, ms);
  const waitForFrames = (count = 2) => ev(`new Promise((resolve) => {
    let left = ${count};
    const step = () => (--left <= 0 ? resolve(true) : requestAnimationFrame(step));
    requestAnimationFrame(step);
  })`);
  const boot = async (url = baseUrl) => {
    const nav = await cdp.send('Page.navigate', { url });
    if (nav.errorText) throw new Error(`lifecycle navigation failed: ${nav.errorText}`);
    await waitFor('Boolean(window.__lilac?.menu?.titleOpen)', 'Title screen', loadMs);
  };
  const press = (code) => ev(`window.dispatchEvent(new KeyboardEvent('keydown', { code: ${JSON.stringify(code)}, bubbles: true, cancelable: true }))`);
  const click = (id) => ev(`document.getElementById(${JSON.stringify(id)}).click()`);
  const isVisibleExpr = (elExpr) => `(() => {
    const e = ${elExpr};
    if (!e || e.hidden) return false;
    const style = getComputedStyle(e);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rects = e.getClientRects();
    if (!rects.length) return false;
    const rect = e.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  })()`;
  const visible = (id) => ev(isVisibleExpr(`document.getElementById(${JSON.stringify(id)})`));
  const text = (id) => ev(`document.getElementById(${JSON.stringify(id)}).textContent`);
  const store = (key) => ev(`localStorage.getItem(${JSON.stringify(key)})`);
  // Trusted key presses through CDP, so the browser's own Tab handling and focus-visible apply.
  const VK = { Tab: [9, 'Tab'], Enter: [13, 'Enter'], Escape: [27, 'Escape'], ArrowLeft: [37, 'ArrowLeft'], ArrowUp: [38, 'ArrowUp'], ArrowRight: [39, 'ArrowRight'], ArrowDown: [40, 'ArrowDown'], Home: [36, 'Home'], End: [35, 'End'], PageDown: [34, 'PageDown'], PageUp: [33, 'PageUp'], KeyI: [73, 'i'], KeyK: [75, 'k'], KeyH: [72, 'h'], KeyN: [78, 'n'], KeyY: [89, 'y'], Digit1: [49, '1'], Digit2: [50, '2'], Digit3: [51, '3'], Digit4: [52, '4'], Slash: [191, '/'] };
  const key = async (code, { shift = false } = {}) => {
    const [vk, name] = VK[code];
    const base = { key: name, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: shift ? 8 : 0 };
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  };
  // Enter with its character, which is what makes the browser press a focused button.
  const activate = async () => {
    const base = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', ...base });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  };
  const focused = () => ev('document.activeElement?.id || document.activeElement?.tagName');
  const focusIn = (id) => ev(`document.getElementById(${JSON.stringify(id)}).contains(document.activeElement)`);
  // Tab from the overlay's last tabbable element (as focusTrap.js sees them) wraps to the first,
  // and Shift+Tab from the first wraps back to the last.
  const wraps = async (id) => {
    const n = await ev(`import('/src/focusTrap.js').then((m) => {
      const f = m.focusableIn(document.getElementById(${JSON.stringify(id)}));
      window.__ends = [f[0], f[f.length - 1]];
      f[f.length - 1]?.focus();
      return f.length;
    })`);
    const at = (i) => ev(`(() => { const a = document.activeElement; return { ok: a === window.__ends[${i}], el: a?.id || a?.tagName }; })()`);
    await key('Tab');
    const fwd = await at(0);
    await key('Tab', { shift: true });
    const back = await at(1);
    return { ok: n > 1 && fwd.ok && back.ok, detail: `${n} tabbable: Tab -> ${fwd.el}, Shift+Tab -> ${back.el}` };
  };


  // Standalone lifecycle shards start on about:blank. A prior shard may also
  // have resumed gameplay. Reach the app Title before seeding fixtures so the
  // previous scene's pagehide autosave cannot overwrite their raw records.
  const appOrigin = new URL(baseUrl).origin;
  const ensureTitle = async () => {
    const currentOrigin = await ev('location.origin').catch(() => '');
    if (currentOrigin !== appOrigin || !await ev('Boolean(window.__lilac?.menu?.titleOpen)')) await boot();
  };

  if (runCore) {
  await ensureTitle();
  await ev('localStorage.clear(), sessionStorage.clear(), true');

  // 1. Cold Title boot
  await boot();
  check('lifecycle: cold boot shows Title', await visible('titleScreen'));
  check('lifecycle: Continue hidden on empty storage', !(await visible('titleContinue')));
  check('lifecycle: New reads "Begin expedition"', (await text('titleNew')) === 'Begin expedition', await text('titleNew'));
  check('lifecycle: Title opens with focus on its first action', (await focused()) === 'titleNew', await focused());
  // The title opens before the first frame, so no expedition tick logs the bay.
  check('lifecycle: cold Title boot writes no codex', (await store(CODEX_KEY)) === null, await store(CODEX_KEY));
  check('lifecycle: cold Title boot writes no settings', (await store(SETTINGS_KEY)) === null);
  await click('titleHow');
  check('lifecycle: Controls overlay opens', await ev(`document.getElementById('titleScreen').classList.contains('show-controls')`));
  await click('titleClose');
  check('lifecycle: Close hides Controls', !(await ev(`document.getElementById('titleScreen').classList.contains('show-controls')`)));
  await click('titleHow');
  await ev(`document.getElementById('titleClose').dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', bubbles: true }))`);
  check('lifecycle: Escape hides Controls', !(await ev(`document.getElementById('titleScreen').classList.contains('show-controls')`)));

  // Short-landscape Title Controls: focus lands on #titleControls, keyboard scrolls the inner table, Tab reaches Close, Escape closes.
  try {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 667, height: 375, deviceScaleFactor: 1, mobile: false });
    await waitFor(`innerWidth === 667 && innerHeight === 375`, 'Title Controls viewport to resize to 667×375');
    await waitForFrames();
    await click('titleHow');
    const titleTable = `document.getElementById('titleControls')`;
    check('lifecycle: Title Controls focuses #titleControls at top on short landscape',
      await ev(`document.getElementById('titleScreen').classList.contains('show-controls')
        && document.getElementById('titleScreen').scrollTop === 0
        && ${titleTable}.scrollTop === 0
        && ${titleTable}.scrollHeight > ${titleTable}.clientHeight`) && (await focused()) === 'titleControls',
      await focused());
    for (const code of ['ArrowDown', 'PageDown']) {
      const before = await ev(`(() => {
        const region = ${titleTable}, other = document.getElementById('titleScreen');
        const state = { top: region.scrollTop, other: other.scrollTop,
          max: region.scrollHeight - region.clientHeight, height: region.clientHeight };
        window.__titleKeyScroll = null;
        region.addEventListener('keydown', (e) => {
          window.__titleKeyScroll = { key: e.key, trusted: e.isTrusted, prevented: e.defaultPrevented,
            top: region.scrollTop, other: other.scrollTop, focus: document.activeElement?.id };
        }, { once: true });
        return state;
      })()`);
      await key(code);
      const after = await ev('window.__titleKeyScroll');
      const step = code === 'ArrowDown' ? 40 : Math.max(1, before.height - 40);
      const expected = Math.min(before.max, before.top + step);
      check(`lifecycle: ${code} scrolls #titleControls with focus preserved at 667×375`,
        before.top === 0 && expected > 0 && after?.key === code && after.trusted && after.prevented
          && after.top === expected && after.other === before.other && after.focus === 'titleControls'
          && (await focused()) === 'titleControls',
        JSON.stringify({ before, after, expected }));
      await ev(`${titleTable}.scrollTop = 0`);
      await waitFor(`${titleTable}.scrollTop === 0`, `reset #titleControls before next key at 667×375`);
      await waitForFrames();
    }
    await key('Tab');
    check('lifecycle: Tab reaches #titleClose from #titleControls at 667×375', (await focused()) === 'titleClose', await focused());
    await key('Escape');
    check('lifecycle: Escape closes Title Controls and returns focus to #titleHow at 667×375',
      !(await ev(`document.getElementById('titleScreen').classList.contains('show-controls')`)) && (await focused()) === 'titleHow',
      await focused());
  } finally {
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    await waitForFrames();
  }

  // Focus management on the Title (issue #165): focus starts inside, Tab wraps, arrows reach the GitHub link.
  check('lifecycle: Title keeps focus after its Controls overlay closes', await focusIn('titleScreen'), await focused());
  let wrap = await wraps('titleScreen');
  check('lifecycle: Tab wraps inside the Title', wrap.ok, wrap.detail);
  await ev(`document.getElementById('titleFullscreen').focus()`);
  await key('ArrowDown');
  const toLink = await focused();
  await key('ArrowDown');
  const pastLink = await focused();
  check('lifecycle: ArrowDown reaches the GitHub link and wraps', toLink === 'titleGithub' && pastLink === 'titleNew', `${toLink}, ${pastLink}`);
  await key('ArrowUp');
  check('lifecycle: ArrowUp returns to the GitHub link', (await focused()) === 'titleGithub', await focused());

  // A trusted key has unlocked Web Audio. Verify actual MP3 decoding,
  // including the last footstep in the reel and each loop's guard samples.
  const audio = await ev(`(async () => {
    const { ctx } = window.__lilac.sound;
    const files = { glass: 63, orbit: 63, plains: 59, kite: 60.1, meadow: 17.1, hull: 14.1, slip: 4.6, foley: 17.95 };
    for (const [name, seconds] of Object.entries(files)) {
      const r = await fetch('./src/sound/' + name + '.mp3');
      const b = await ctx.decodeAudioData(await r.arrayBuffer());
      if (!r.ok || b.duration < seconds || !b.getChannelData(0).some(x => Math.abs(x) > .01)) return name;
    }
    return 'ok';
  })()`);
  check('lifecycle: all soundtrack and foley files decode', audio === 'ok', audio);

  // Each route starts in a fresh pod. Advance the normal simulation past the
  // point where a stranded opening would try to move the missing seat.
  for (const mode of ['walk', 'cinematic', 'gaze']) {
    const combat = mode === 'walk';
    const route = combat ? 'Combat start' : mode === 'cinematic' ? 'Cinematic drift' : 'Window gaze';
    if (combat) {
      const lazyBase = await ev(`!window.__lilac.baseBuild`);
      check('lifecycle: cold Title leaves BaseBuilder unloaded', lazyBase);
      await ev(`localStorage.setItem(${JSON.stringify(BASE_KEY)}, ${JSON.stringify(JSON.stringify([{ kind: 'beacon', x: 10, z: 12 }]))})`);
    }
    await click('titleNew');
    await waitFor('window.__lilac.intro.running && !window.__lilac.fading', 'the opening before ' + route, loadMs);
    if (combat) {
      await waitFor('Boolean(window.__lilac.baseBuild)', 'background BaseBuilder prefetch', loadMs);
      const resetBase = await ev(`({
        saved: localStorage.getItem(${JSON.stringify(BASE_KEY)}),
        loaded: Boolean(window.__lilac.baseBuild),
        items: window.__lilac.baseBuild?.items.length ?? null,
      })`);
      check('lifecycle: New clears base tech written after lazy Title boot',
        resetBase.saved === null && resetBase.loaded && resetBase.items === 0,
        JSON.stringify(resetBase));
    }
    if (combat) {
      await press('Escape');
      await waitFor('window.__lilac.menu.pauseOpen', 'Pause during the opening');
      await click('pauseTitle');
      await waitFor('window.__lilac.menu.titleOpen', 'Title during the opening');
      check('lifecycle: fresh Last Light offers Combat start', (await text('titleOperation')).includes('Combat start'));
      await click('titleOperation');
      await waitFor('!window.__lilac.menu.titleOpen && Boolean(window.__lilac.gear)', 'Combat start exterior load', loadMs);
      check('lifecycle: Combat start spawns beside the blaster locker', await ev(`(() => {
        const { gear, controls } = window.__lilac;
        const locker = gear.caches.find(c => c.gear === 'blaster');
        return Math.hypot(controls.pos.x - locker.x, controls.pos.z - locker.z) < 4;
      })()`));
    } else {
      await press('KeyI');
      await waitFor("!document.getElementById('panel').hidden", 'Command Hub during the opening');
      await click('hubTabWorld');
      await ev(`(() => {
        const select = document.getElementById('mode');
        select.value = ${JSON.stringify(mode)};
        select.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await click('panelClose');
    }
    check(`lifecycle: ${route} immediately ends the opening`,
      await ev(`!window.__lilac.intro.running && window.__lilac.controls.mode === ${JSON.stringify(mode)}`)
      && !(await visible('wake')) && !(await visible('coach')) && !(await visible('skipIntro')));
    const frame = await ev(`(() => {
      const { renderer, controls, tickWorld } = window.__lilac;
      if (controls.frozen) throw new Error('Opening exit left the world frozen');
      for (let i = 0; i < 1200; i++) tickWorld(0.05);
      return renderer.info.render.frame;
    })()`);
    await waitFor(`window.__lilac.renderer.info.render.frame > ${frame}`, 'a rendered frame after 60 simulation seconds on ' + route);
    // Leaving an active expedition can flush its Codex and autosave its pose
    // on pagehide. Enter Title first, then clear the disposable profile's data.
    await waitFor('!window.__lilac.fading', 'the expedition to settle after ' + route, loadMs);
    await ev('window.__lilac.openTitle()');
    await waitFor('window.__lilac.menu.titleOpen', 'Title before clearing ' + route, loadMs);
    const previousOrigin = await ev('performance.timeOrigin');
    await ev(`localStorage.clear(); sessionStorage.clear();
      window.dispatchEvent(new Event('pagehide')); true`);
    await boot();
    await waitFor(`performance.timeOrigin !== ${previousOrigin} && Boolean(window.__lilac?.menu?.titleOpen)`,
      'fresh Title document after ' + route, loadMs);
    const clean = !(await visible('titleContinue')) && (await text('titleNew')) === 'Begin expedition'
      && (await store(SAVE_KEY)) === null && (await store(CODEX_KEY)) === null;
    check(`lifecycle: ${route} leaves a fresh Title with no recreated save`, clean);
    if (!clean) throw new Error(`lifecycle: ${route} recreated a save before the next Begin expedition`);
  }

  // 2. Begin, change settings, save position, reload
  await click('titleNew');
  await waitFor(`!window.__lilac.menu.titleOpen`, 'Title to close');
  check('lifecycle: Begin closes Title', !(await visible('titleScreen')));

  // A new expedition wakes up in the cryo vault. Enter skips to the bay.
  await waitFor(`window.__lilac.intro.running`, 'the opening');
  check('lifecycle: a new expedition wakes in the cryo vault', await ev(`window.__lilac.controls.mode === 'sit' && window.__lilac.controls.pos.y < -7`) && await visible('skipIntro'));
  await waitFor(`window.__lilac.intro.running && !window.__lilac.fading`, 'the opening to be ready for input');
  await ev(`document.getElementById('scene').focus()`);
  await key('Enter');
  await waitFor(`!window.__lilac.intro.running && !window.__lilac.fading`, 'the opening to be skipped', 60000);
  check('lifecycle: Enter skips the opening', await ev(`window.__lilac.controls.mode === 'walk' && window.__lilac.controls.pos.y === 0 && window.__lilac.vault.power`) && !(await visible('skipIntro')));

  const selectMode = `(value) => {
    const select = document.getElementById('mode');
    select.value = value;
    select.dispatchEvent(new Event('input', { bubbles: true }));
  }`;
  const walkMode = `window.__lilac.controls.mode === 'walk' &&
    window.__lilac.settings.mode === 'walk' && document.getElementById('mode').value === 'walk'`;
  const arrival = `window.__lilac.controls.pos.distanceTo(window.__lilac.starship.arrival.pos) < 0.5`;

  for (const [mode, destination] of [['gaze', 'enterPod'], ['cinematic', 'pauseBay']]) {
    await click('hubBtn');
    await click('hubTabWorld');
    // Start transit and attempt a second mode change in the same browser turn.
    const transitRes = await ev(`(() => {
      const setMode = ${selectMode};
      const { controls, settings, ui } = window.__lilac;
      controls.keys.add('KeyW');
      controls.triggerMouse = true;
      controls.triggerTouch = true;
      controls.touchClimb = true;
      controls.touchDrift = true;
      controls.drag = { id: 1, x: 0, y: 0 };
      controls.joy = { id: 2, x: 0, y: 0, dx: 0.5, dy: 0.5 };
      let releasedTouch = false;
      const origRelease = ui.releaseHeldTouch.bind(ui);
      ui.releaseHeldTouch = () => { releasedTouch = true; origRelease(); };
      try {
        setMode('${mode}');
        document.getElementById('transitShip').click();
        setMode('walk');
      } finally {
        ui.releaseHeldTouch = origRelease;
      }
      const { fading } = window.__lilac;
      return {
        modeRestored: fading && controls.mode === '${mode}' && settings.mode === '${mode}'
          && document.getElementById('mode').value === '${mode}',
        inputsCleared: controls.keys.size === 0 && !controls.triggerMouse && !controls.triggerTouch
          && !controls.touchClimb && !controls.touchDrift && controls.drag === null && controls.joy === null
          && releasedTouch,
      };
    })()`);
    check(`lifecycle: a view change during transit restores ${mode}`, transitRes.modeRestored);
    check(`lifecycle: realm fade clears held mouse, drag, joystick, and touch inputs (${mode})`, transitRes.inputsCleared);
    await waitFor('!window.__lilac.fading', 'transit to the Shearwater');
    check(`lifecycle: transit from ${mode} arrives in the concourse on foot`, await ev(`${walkMode} && ${arrival}`));

    await press('KeyO');
    check('lifecycle: O enters the outside view aboard the Shearwater', await ev(`window.__lilac.controls.mode === 'outside'`));
    if (destination === 'enterPod') {
      await ev(`window.__lilac.ui.togglePhotoMode(true)`);
      await press('Escape');
      const afterFirstEsc = await ev(`({ mode: window.__lilac.controls.mode, photo: window.__lilac.ui.photoMode })`);
      check('lifecycle: Escape in Outside view exits Photo Mode before leaving Outside view',
        afterFirstEsc.mode === 'outside' && !afterFirstEsc.photo, JSON.stringify(afterFirstEsc));
      await press('Escape');
      const afterSecondEsc = await ev(`({ mode: window.__lilac.controls.mode, photo: window.__lilac.ui.photoMode })`);
      check('lifecycle: second Escape leaves Outside view for walk mode',
        afterSecondEsc.mode === 'walk' && !afterSecondEsc.photo, JSON.stringify(afterSecondEsc));
      await press('KeyO');
      await click('hubBtn');
      await click('hubTabWorld');
    } else {
      await click('pauseBtn');
    }
    await click(destination);
    await waitFor('!window.__lilac.fading', 'return to the surface');
    const target = destination === 'enterPod'
      ? `import('/src/annex.js').then(({ POD }) => ({ x: POD.cx + 3.2, y: 0, z: POD.cz }))`
      : 'window.__lilac.controls.start.pos';
    check(`lifecycle: outside view travel via ${destination} arrives on foot`, await ev(`(async () =>
      ${walkMode} && window.__lilac.controls.pos.distanceTo(await (${target})) < 0.5)()`));

    const stayed = await ev(`(() => {
      const { controls } = window.__lilac;
      const before = controls.pos.clone();
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyO', bubbles: true, cancelable: true }));
      return controls.mode === 'walk' && controls.pos.equals(before);
    })()`);
    check(`lifecycle: O leaves the player at the destination after ${destination}`, stayed);
  }

  // The pause menu's Settings button is labelled Command Hub and opens the Settings tab.
  const openPauseSettings = async () => {
    await press('Escape');
    await waitFor(`window.__lilac.menu.pauseOpen`, 'Pause menu for Settings');
    await click('pauseSettings');
    // Both overlays are position: fixed, so visible() (offsetParent) cannot see them.
    return ev(`document.getElementById('pauseMenu').hidden && !document.getElementById('panel').hidden
      && document.getElementById('fov').offsetParent !== null
      && document.getElementById('hubTabSettings').getAttribute('aria-selected') === 'true'`);
  };
  check('lifecycle: Pause menu Command Hub opens Settings on first use', await openPauseSettings());
  await click('hubTabWorld');
  check('lifecycle: World & Travel is selected before reopening Settings from Command Hub',
    await ev(`document.getElementById('hubTabWorld').getAttribute('aria-selected') === 'true'`));
  await click('panelClose');
  check('lifecycle: Pause menu Command Hub opens Settings after World & Travel', await openPauseSettings());
  await click('panelClose');

  // Modal focus in the world (issue #165): entry, wrap, and restoration on close.
  const readCodexState = () => ev(`(() => {
    const modal = document.getElementById('codexModal');
    const body = document.getElementById('codexBody');
    const active = document.activeElement;
    const selectedTab = document.querySelector('#codexModal [role="tab"][aria-selected="true"]');
    return {
      modalVisible: ${isVisibleExpr('modal')},
      activeElement: active?.id || active?.tagName || null,
      focusVisible: Boolean(body) && active === body && body.matches(':focus-visible'),
      scrollTop: body ? body.scrollTop : 0,
      scrollHeight: body ? body.scrollHeight : 0,
      clientHeight: body ? body.clientHeight : 0,
      overflow: Boolean(body) && body.scrollHeight > body.clientHeight,
      activeTab: selectedTab?.dataset?.tab || selectedTab?.id || window.__lilac?.ui?.codexTab || null,
    };
  })()`);
  await ev(`document.getElementById('scene').focus()`);
  await key('KeyK');
  await waitFor(isVisibleExpr("document.getElementById('codexModal')"), 'Codex via K');
  check('lifecycle: Codex opened by K keeps its initial focus', await focused() === 'codexClose', await focused());
  await key('Tab');
  const codexTabFocus = await focused();
  await key('Tab');
  let codexBefore = await readCodexState();
  const readyDeadline = Date.now() + 5000;
  let codexReady = codexBefore.modalVisible && codexBefore.activeElement === 'codexBody' && codexBefore.overflow;
  while (!codexReady && Date.now() < readyDeadline) {
    await sleep(50);
    codexBefore = await readCodexState();
    codexReady = codexBefore.modalVisible && codexBefore.activeElement === 'codexBody' && codexBefore.overflow;
  }
  if (codexReady) {
    await waitForFrames(2);
    codexBefore = await readCodexState();
    codexReady = codexBefore.modalVisible && codexBefore.activeElement === 'codexBody' && codexBefore.overflow;
  }
  const codexBodyFocus = codexBefore.activeElement;
  // Observe real, trusted input at the window (after the target handler), not
  // an animated compositor scroll that may wait behind WebGL frames.
  await ev(`(() => {
    window.__codexPagesCleanup?.();
    window.__codexPages = [];
    const capturePage = (e) => {
      if (e.target.id !== 'codexBody' || !['PageDown', 'PageUp'].includes(e.key)) return;
      window.__codexPages.push({ key: e.key, trusted: e.isTrusted, top: e.target.scrollTop });
    };
    window.addEventListener('keydown', capturePage);
    window.__codexPagesCleanup = () => {
      window.removeEventListener('keydown', capturePage);
      delete window.__codexPagesCleanup;
    };
  })()`);
  await key('PageDown');
  const codexAfterDown = await readCodexState();
  const codexScrollDetail = JSON.stringify({
    codexTabFocus,
    codexBodyFocus,
    ready: codexReady,
    before: codexBefore.scrollTop,
    activeElement: codexAfterDown.activeElement,
    focusVisible: codexBefore.focusVisible,
    scrollTop: codexAfterDown.scrollTop,
    scrollHeight: codexAfterDown.scrollHeight,
    clientHeight: codexAfterDown.clientHeight,
    activeTab: codexAfterDown.activeTab,
  });
  check(
    'lifecycle: Tab reaches the Codex and PageDown scrolls it',
    codexTabFocus === 'codexTabMissions'
      && codexBodyFocus === 'codexBody'
      && codexBefore.focusVisible
      && codexBefore.overflow
      && codexAfterDown.scrollTop > codexBefore.scrollTop,
    codexScrollDetail,
  );
  await key('PageUp');
  const codexAfterUp = await readCodexState();
  const pages = await ev(`(() => {
    const recorded = Array.isArray(window.__codexPages) ? [...window.__codexPages] : [];
    window.__codexPagesCleanup?.();
    return recorded;
  })()`);
  check(
    'lifecycle: trusted Codex PageDown and PageUp scroll immediately in both directions',
    pages.length === 2 && pages.every((p) => p.trusted) && pages[0].key === 'PageDown' && pages[0].top > codexBefore.scrollTop
      && pages[1].key === 'PageUp' && pages[1].top < pages[0].top && codexAfterUp.scrollTop === codexBefore.scrollTop
      && codexAfterUp.activeElement === 'codexBody',
    JSON.stringify({
      pages,
      before: codexBefore.scrollTop,
      after: codexAfterUp.scrollTop,
      activeElement: codexAfterUp.activeElement,
      focusVisible: codexAfterUp.focusVisible,
      scrollTop: codexAfterUp.scrollTop,
      scrollHeight: codexAfterUp.scrollHeight,
      clientHeight: codexAfterUp.clientHeight,
      activeTab: codexAfterUp.activeTab,
    }),
  );
  wrap = await wraps('codexModal');
  check('lifecycle: Tab wraps inside the Codex', wrap.ok && await visible('codexModal'), wrap.detail);
  await key('Escape');
  check('lifecycle: closing the Codex returns focus to the world', !(await visible('codexModal')) && (await focused()) === 'scene', await focused());
  for (const [btn, modal] of [['packBtn', 'packModal'], ['mapBtn', 'mapModal'], ['codexBtn', 'codexModal']]) {
    // The last input was a key, so this focus counts as keyboard focus (:focus-visible).
    await ev(`document.getElementById(${JSON.stringify(btn)}).focus()`);
    const at = await ev(`document.activeElement.matches(':focus-visible') && document.activeElement.id`);
    await click(btn);
    check(`lifecycle: ${modal} takes focus when opened`, await focusIn(modal), await focused());
    wrap = await wraps(modal);
    check(`lifecycle: Tab wraps inside ${modal}`, wrap.ok, wrap.detail);
    await key('Escape');
    check(`lifecycle: closing ${modal} returns focus to ${btn}`, !(await visible(modal)) && at === btn && (await focused()) === btn, `${at} -> ${await focused()}`);
  }
  // Help and Synth modals via keyboard shortcuts (? and H)
  for (const [code, modal] of [['Slash', 'helpModal'], ['KeyH', 'synthModal']]) {
    await ev(`document.getElementById('scene').focus()`);
    await key(code);
    await waitFor(`!document.getElementById(${JSON.stringify(modal)}).hidden`, `${modal} via ${code}`);
    check(`lifecycle: ${modal} takes focus when opened`, await focusIn(modal), await focused());
    wrap = await wraps(modal);
    check(`lifecycle: Tab wraps inside ${modal}`, wrap.ok, wrap.detail);
    if (modal === 'helpModal') {
      // Survey progress (such as a first zone visit) re-renders Help while it is open.
      const kept = await ev(`(() => {
        const { codex, ui } = window.__lilac;
        const last = () => [...document.querySelectorAll('#helpBody button')].at(-1);
        const button = last();
        button.focus();
        codex.onChange();
        const same = document.activeElement === button;
        ui._helpHtml = null; // stands in for changed content, which does rebuild the body
        codex.onChange();
        return { same, rebuilt: !button.isConnected, moved: document.activeElement === last() };
      })()`);
      check('lifecycle: Help keeps focus when survey progress re-renders it', kept.same && kept.rebuilt && kept.moved, JSON.stringify(kept));
    }
    await key('Escape');
    check(`lifecycle: closing ${modal} returns focus to the world`, !(await visible(modal)) && (await focused()) === 'scene', await focused());
  }

  // Command Hub 4-tab layout (1-4 keys), 11 canonical travel destinations, and dual-mode #mapModal.
  await ev(`document.getElementById('scene').focus()`);
  await key('KeyI');
  await waitFor(`!document.getElementById('panel').hidden`, 'Command Hub via I');
  const hubState = await ev(`(() => {
    const tabs = [...document.querySelectorAll('#panel .hub-tab')].map((t) => t.dataset.hubTab);
    const travels = [...document.querySelectorAll('#hubTravelList [data-travel-dest]')].map((b) => b.dataset.travelDest);
    return {
      tabs,
      travelsCount: travels.length,
      noGalaxyTab: !document.getElementById('hubTabGalaxy'),
      noControlsTab: !document.getElementById('hubTabControls'),
      noDupTools: !document.getElementById('openPackPanel') && !document.getElementById('flyShip') && !document.getElementById('boardShip'),
    };
  })()`);
  check(
    'lifecycle: Command Hub exposes 4 focused tabs and 11 canonical fast-travel destinations',
    JSON.stringify(hubState.tabs) === '["skills","starship","world","settings"]'
      && hubState.travelsCount === 11
      && hubState.noGalaxyTab
      && hubState.noControlsTab
      && hubState.noDupTools,
    JSON.stringify(hubState),
  );
  await key('Digit1');
  const tab1 = await ev(`window.__lilac.ui.hubTab`);
  await key('Digit3');
  const tab3 = await ev(`window.__lilac.ui.hubTab`);
  await key('Digit4');
  const tab4 = await ev(`window.__lilac.ui.hubTab`);
  check(
    'lifecycle: Command Hub number keys 1-4 select its 4 tabs cleanly',
    tab1 === 'skills' && tab3 === 'world' && tab4 === 'settings',
    JSON.stringify({ tab1, tab3, tab4 }),
  );
  await key('Escape');
  check('lifecycle: closing Command Hub returns focus to the world', !(await visible('panel')) && (await focused()) === 'scene', await focused());

  // Dual-mode #mapModal: N opens Surface, Y opens Galaxy, header tablist switches cleanly with Arrow/Home/End.
  await key('KeyN');
  await waitFor(`!document.getElementById('mapModal').hidden`, 'Map modal via N');
  const mapSurfaceInit = await ev(`({
    mode: window.__lilac.ui.mapMode,
    surfaceHidden: document.getElementById('mapPaneSurface').hidden,
    galaxyHidden: document.getElementById('mapPaneGalaxy').hidden,
    surfaceSelected: document.getElementById('mapTabSurface').getAttribute('aria-selected'),
    galaxySelected: document.getElementById('mapTabGalaxy').getAttribute('aria-selected'),
  })`);
  check(
    'lifecycle: N opens #mapModal in Serath Surface mode',
    mapSurfaceInit.mode === 'surface' && !mapSurfaceInit.surfaceHidden && mapSurfaceInit.galaxyHidden
      && mapSurfaceInit.surfaceSelected === 'true' && mapSurfaceInit.galaxySelected === 'false',
    JSON.stringify(mapSurfaceInit),
  );
  await ev(`document.getElementById('mapTabSurface').focus()`);
  await key('ArrowRight');
  const mapAfterRight = await ev(`({
    mode: window.__lilac.ui.mapMode,
    active: document.activeElement?.id,
    surfaceHidden: document.getElementById('mapPaneSurface').hidden,
    galaxyHidden: document.getElementById('mapPaneGalaxy').hidden,
    galaxySelected: document.getElementById('mapTabGalaxy').getAttribute('aria-selected'),
  })`);
  check(
    'lifecycle: #mapModal tablist switches to System & Galaxy with ArrowRight',
    mapAfterRight.mode === 'galaxy' && mapAfterRight.active === 'mapTabGalaxy'
      && mapAfterRight.surfaceHidden && !mapAfterRight.galaxyHidden && mapAfterRight.galaxySelected === 'true',
    JSON.stringify(mapAfterRight),
  );
  await key('Escape');
  check('lifecycle: closing #mapModal returns focus to the world', !(await visible('mapModal')) && (await focused()) === 'scene', await focused());
  await key('KeyY');
  await waitFor(`!document.getElementById('mapModal').hidden`, 'Map modal via Y');
  const mapViaY = await ev(`({ mode: window.__lilac.ui.mapMode, galaxyHidden: document.getElementById('mapPaneGalaxy').hidden })`);
  check('lifecycle: Y opens #mapModal directly in System & Galaxy mode', mapViaY.mode === 'galaxy' && !mapViaY.galaxyHidden, JSON.stringify(mapViaY));
  await key('KeyY');
  check('lifecycle: pressing Y again closes #mapModal', !(await visible('mapModal')) && (await focused()) === 'scene', await focused());

  // Real Chromium controller Galaxy map right-stick scrolling at normal desktop and short (844x390) viewports.
  try {
    for (const [width, height, expectOwner] of [
      [1280, 720, 'pane'],
      [1024, 768, 'pane'],
      [844, 390, 'root'],
    ]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await waitFor(`innerWidth === ${width} && innerHeight === ${height}`, `Galaxy map scroll viewport ${width}x${height}`);
      await waitForFrames();
      await ev(`window.__lilac.ui.openMap('galaxy')`);
      await waitFor(`!document.getElementById('mapModal').hidden && !document.getElementById('mapPaneGalaxy').hidden`, `Galaxy map open at ${width}x${height}`);
      await waitForFrames();
      const scrollRes = await ev(`(() => {
        const modal = document.getElementById('mapModal');
        const pane = document.getElementById('mapPaneGalaxy');
        const gp = window.__lilac.gamepad;
        modal.scrollTop = 0;
        pane.scrollTop = 0;
        for (let i = 0; i < 10; i++) gp._modal(() => false, 0, 0, 1, 1 / 30);
        return {
          paneScrollTop: pane.scrollTop,
          paneOverflow: pane.scrollHeight - pane.clientHeight,
          rootScrollTop: modal.scrollTop,
          rootOverflow: modal.scrollHeight - modal.clientHeight,
        };
      })()`);
      const ok = expectOwner === 'pane'
        ? scrollRes.paneOverflow > 0 && scrollRes.paneScrollTop > 0
        : scrollRes.rootOverflow > 0 && scrollRes.rootScrollTop > 0;
      check(
        `lifecycle: controller right stick scrolls Galaxy map at ${width}×${height}`,
        ok,
        JSON.stringify({ expectOwner, ...scrollRes }),
      );
      await ev(`window.__lilac.ui.toggleMap(false)`);
    }
  } finally {
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    await waitForFrames();
  }

  // Real Chromium behavioral Xbox controller route: Menu -> Command Hub -> Pause & Title Menu -> Pause Maps & Controls.
  const xboxRoute = await ev(`(() => {
    const gp = window.__lilac.gamepad;
    const origGetGamepads = navigator.getGamepads?.bind(navigator);
    const state = {
      buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0 })),
      axes: [0, 0, 0, 0],
    };
    const fakePad = {
      index: 0,
      id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 02ea)',
      connected: true,
      mapping: 'standard',
      get axes() { return state.axes; },
      get buttons() { return state.buttons; },
    };
    const hold = (...ns) => { state.buttons = Array.from({ length: 18 }, (_, i) => ({ pressed: ns.includes(i), value: 0 })); };
    const step = (dt = 1 / 30) => gp.update(dt);
    const tapBtn = (n) => { hold(n); step(); hold(); step(); };
    Object.defineProperty(navigator, 'getGamepads', { value: () => [fakePad], configurable: true });
    try {
      tapBtn(9); // Xbox Menu -> Command Hub
      const hubOpened = !document.getElementById('panel').hidden;
      document.getElementById('hubPauseMenuBtn').focus();
      tapBtn(0); // Xbox A -> Pause Menu
      const pauseOpened = window.__lilac.menu.pauseOpen && document.getElementById('panel').hidden;
      document.getElementById('pauseMap').focus();
      tapBtn(0); // Xbox A -> Dual-mode #mapModal
      const mapOpened = !document.getElementById('mapModal').hidden && !window.__lilac.menu.pauseOpen;
      tapBtn(1); // Xbox B -> close #mapModal
      const mapClosed = document.getElementById('mapModal').hidden;
      // Second pass: Hub -> Pause -> Controls drawer -> B back to Pause -> B resume
      tapBtn(9);
      document.getElementById('hubPauseMenuBtn').focus();
      tapBtn(0);
      const controlsBtn = document.getElementById('pauseControlsBtn');
      const controlsVisible = controlsBtn && getComputedStyle(controlsBtn).display !== 'none';
      if (controlsVisible) {
        controlsBtn.focus();
        tapBtn(0);
      }
      const controlsOpened = !controlsVisible || document.getElementById('pauseMenu').classList.contains('show-controls');
      if (controlsVisible) tapBtn(1); // B closes Controls drawer back to Pause
      const controlsBackedOut = !document.getElementById('pauseMenu').classList.contains('show-controls') && window.__lilac.menu.pauseOpen;
      tapBtn(1); // B resumes gameplay
      const resumed = !window.__lilac.menu.pauseOpen;
      return { profile: gp.profile, hubOpened, pauseOpened, mapOpened, mapClosed, controlsOpened, controlsBackedOut, resumed };
    } finally {
      hold();
      step();
      if (origGetGamepads) Object.defineProperty(navigator, 'getGamepads', { value: origGetGamepads, configurable: true });
      else delete navigator.getGamepads;
      gp._disconnect();
    }
  })()`);
  check(
    'lifecycle: Xbox controller navigates Hub -> Pause -> Maps & Controls end-to-end',
    xboxRoute.profile === 'xbox' && xboxRoute.hubOpened && xboxRoute.pauseOpened && xboxRoute.mapOpened
      && xboxRoute.mapClosed && xboxRoute.controlsOpened && xboxRoute.controlsBackedOut && xboxRoute.resumed,
    JSON.stringify(xboxRoute),
  );

  // Command Hub tab steppers under horizontal overflow: trusted Enter/Space smooth-scrolling
  // to both limits must keep focus inside #panel, preserve Tab/Shift+Tab wrap, and restore focus on close.
  const spaceActivate = async () => {
    const base = { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 };
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', text: ' ', ...base });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  };
  const stepHubTabsToLimit = async (btnId, pressFn, dir) => {
    await ev(`document.getElementById(${JSON.stringify(btnId)}).focus()`);
    for (let i = 0; i < 8; i++) {
      if (await ev(`document.getElementById(${JSON.stringify(btnId)}).hidden`)) break;
      const before = await ev(`document.querySelector('#panel .hub-tabs').scrollLeft`);
      await ev(`(() => {
        window.__hubScrollDone = false;
        const t = document.querySelector('#panel .hub-tabs');
        t.addEventListener('scrollend', () => { window.__hubScrollDone = true; }, { once: true });
      })()`);
      await pressFn();
      await waitFor(`(() => {
        const b = document.getElementById(${JSON.stringify(btnId)});
        const t = document.querySelector('#panel .hub-tabs');
        const moved = ${dir > 0 ? `t.scrollLeft > ${before} + 2` : `t.scrollLeft < ${before} - 2`};
        return b.hidden || (window.__hubScrollDone && moved);
      })()`, `${btnId} smooth scroll step`, 12000);
    }
  };
  try {
    for (const [width, height, tab, expectedSteppers] of [
      [360, 640, 'skills', ['hubTabNext']],
      [390, 844, 'skills', ['hubTabNext']],
      [420, 800, 'skills', ['hubTabNext']],
      [1024, 768, 'skills', ['hubTabNext']],
      [420, 800, 'settings', ['hubTabPrev']],
      [360, 640, 'world', ['hubTabPrev', 'hubTabNext']],
    ]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await waitFor(`innerWidth === ${width} && innerHeight === ${height}`, `Hub viewport to resize to ${width}×${height}`);
      await ev(`window.__lilac.ui.openHub(${JSON.stringify(tab)})`);
      await ev(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);
      const layout = await ev(`(() => {
        const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
        const inside = (box, boundary) => box.width > 0 && box.height > 0
          && box.left >= boundary.left - 1 && box.right <= boundary.right + 1
          && box.top >= boundary.top - 1 && box.bottom <= boundary.bottom + 1;
        const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        const wrap = rect('.hub-tabs-wrap');
        const shell = rect('.hub-shell');
        const viewport = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
        const close = rect('#panelClose');
        const steppers = [...document.querySelectorAll('.hub-tabs-wrap .hub-tab-step:not([hidden])')].map((button) => {
          const box = button.getBoundingClientRect();
          return { id: button.id, visible: [wrap, shell, viewport].every((bounds) => inside(box, bounds)) && !overlaps(box, close) };
        });
        return { steppers, activeVisible: inside(rect('.hub-tab.active'), rect('.hub-tabs')) };
      })()`);
      check(`lifecycle: Hub steppers and active ${tab} tab fit at ${width}×${height}`,
        layout.activeVisible && layout.steppers.every(({ visible }) => visible)
          && layout.steppers.map(({ id }) => id).join() === expectedSteppers.join(),
        JSON.stringify(layout));
      await ev(`window.__lilac.ui.togglePanel(false)`);
    }

    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 420, height: 800, deviceScaleFactor: 1, mobile: false });
    await ev(`document.getElementById('scene').focus();
      window.__lilac.ui.openHub('skills');`);
    await waitFor(`!document.getElementById('panel').hidden`, 'Command Hub at narrow viewport');
    await waitFor(`(() => { const t = document.querySelector('#panel .hub-tabs'); return t && t.scrollWidth > t.clientWidth + 4 && !document.getElementById('hubTabNext').hidden; })()`, 'Command Hub tab overflow and next stepper');
    const focusedVisibleInViewport = () => ev(`(() => {
      const a = document.activeElement;
      if (!a || a === document.body) return { ok: false, reason: 'body' };
      const r = a.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const intersectsViewport = r.width > 0 && r.height > 0 && r.right > 0 && r.left < vw && r.bottom > 0 && r.top < vh;
      const tabs = document.querySelector('#panel .hub-tabs');
      let intersectsTabs = true;
      if (tabs && tabs.contains(a)) {
        const tr = tabs.getBoundingClientRect();
        intersectsTabs = r.left >= tr.left - 1 && r.right <= tr.right + 1;
      }
      return {
        ok: intersectsViewport && intersectsTabs,
        id: a.id || a.tagName,
        rect: { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) },
        viewport: { vw, vh },
        scrollLeft: tabs ? Math.round(tabs.scrollLeft) : null,
        maxScroll: tabs ? Math.round(tabs.scrollWidth - tabs.clientWidth) : null,
        intersectsViewport,
        intersectsTabs,
      };
    })()`);
    const wrapsPanel = async () => {
      const n = await ev(`import('/src/focusTrap.js').then((m) => {
        const f = m.focusableIn(document.getElementById('panel'));
        window.__ends = [f[0], f[f.length - 1]];
        f[f.length - 1]?.focus();
        return f.length;
      })`);
      const at = (i) => ev(`(() => { const a = document.activeElement; return { ok: a === window.__ends[${i}], el: a?.id || a?.tagName }; })()`);
      await key('Tab');
      const fwd = await at(0);
      // Focusing an off-screen selected tab scrolls .hub-tabs and can reveal #hubTabPrev
      // ahead of it in document order; settle scroll listeners and re-anchor Shift+Tab on f[0].
      await ev(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);
      await ev(`import('/src/focusTrap.js').then((m) => {
        const f = m.focusableIn(document.getElementById('panel'));
        window.__ends[1] = f[f.length - 1];
        f[0]?.focus({ preventScroll: true });
      })`);
      await key('Tab', { shift: true });
      const back = await at(1);
      return { ok: n > 1 && fwd.ok && back.ok, detail: `${n} tabbable: Tab -> ${fwd.el}, Shift+Tab -> ${back.el}` };
    };
    await stepHubTabsToLimit('hubTabNext', activate, 1);
    await waitFor(`document.getElementById('hubTabNext').hidden && !document.getElementById('hubTabPrev').hidden`, 'hubTabNext hidden at right overflow limit', 8000);
    const rightFocusIn = await focusIn('panel');
    const rightFocused = await focused();
    const rightVis = await focusedVisibleInViewport();
    const rightWrap = await wrapsPanel();
    check(
      'lifecycle: stepping hubTabNext to right limit with Enter keeps visible focus in Hub and preserves Tab wrap',
      rightFocusIn && rightFocused !== 'BODY' && rightFocused !== 'hubTabNext' && rightVis.ok && rightVis.scrollLeft >= rightVis.maxScroll - 2 && rightWrap.ok,
      JSON.stringify({ rightFocusIn, rightFocused, rightVis, rightWrap }),
    );

    await stepHubTabsToLimit('hubTabPrev', spaceActivate, -1);
    await waitFor(`document.getElementById('hubTabPrev').hidden && !document.getElementById('hubTabNext').hidden`, 'hubTabPrev hidden at left overflow limit', 8000);
    const leftFocusIn = await focusIn('panel');
    const leftFocused = await focused();
    const leftVis = await focusedVisibleInViewport();
    const leftWrap = await wrapsPanel();
    check(
      'lifecycle: stepping hubTabPrev to left limit with Space keeps visible focus in Hub and preserves Tab wrap',
      leftFocusIn && leftFocused !== 'BODY' && leftFocused !== 'hubTabPrev' && leftVis.ok && leftVis.scrollLeft <= 2 && leftWrap.ok,
      JSON.stringify({ leftFocusIn, leftFocused, leftVis, leftWrap }),
    );

    await key('Escape');
    check(
      'lifecycle: closing Command Hub after stepper overflow restores focus to the world',
      !(await visible('panel')) && (await focused()) === 'scene',
      await focused(),
    );
  } finally {
    await cdp.send('Emulation.clearDeviceMetricsOverride');
  }
  for (const [openOther, closeBtn] of [[() => click('codexBtn'), 'codexClose'], [() => ev(`window.__lilac.ui.toggleHelp(true)`), 'helpClose']]) {
    await ev(`window.__lilac.ui.toggleSynth(true)`);
    await click('synthCalibrateBtn');
    const playing = await ev(`window.__lilac.synth.mode === 'playing' && window.__lilac.synth._timers.length > 0`);
    await openOther();
    const stopped = await ev(`window.__lilac.synth.mode === 'free' && window.__lilac.synth._timers.length === 0`);
    check(`lifecycle: opening ${closeBtn} cancels synth calibration`, playing && stopped);
    await click(closeBtn);
  }
  const chord = await ev(`(async () => {
    window.__lilac.ui.toggleSynth(true);
    const synth = window.__lilac.synth;
    const press = synth.pressPad;
    let presses = 0;
    synth.pressPad = () => { presses++; };
    try {
      document.getElementById('synthChordBtn').click();
      document.getElementById('synthClose').click();
      await new Promise(r => setTimeout(r, 300));
      const afterClose = presses;
      window.__lilac.ui.toggleSynth(true);
      document.getElementById('synthCalibrateBtn').click();
      synth.mode = 'listening';
      document.getElementById('synthChordBtn').click();
      await new Promise(r => setTimeout(r, 300));
      return { afterClose, duringCalibration: presses - afterClose };
    } finally {
      synth.pressPad = press;
      document.getElementById('synthClose').click();
    }
  })()`);
  check('lifecycle: closing Synth cancels all preview chord notes', chord.afterClose === 0, chord.afterClose);
  check('lifecycle: preview chord is ignored during calibration', chord.duringCalibration === 0, chord.duringCalibration);
  // Panels that redraw with innerHTML keep keyboard focus (issue #349).
  await ev(`window.__lilac.ui.openHub('skills')`);
  const skill = await ev(`(() => {
    const b = document.querySelector('#skillTreeGrid .skill-node.available');
    b?.focus();
    window.__pressed = b;
    return b?.dataset.skillId;
  })()`);
  await activate();
  const unlocked = await ev(`(() => { const a = document.activeElement; return { id: a?.dataset.skillId, rebuilt: !window.__pressed.isConnected, on: window.__lilac.codex.skills.has(a?.dataset.skillId) }; })()`);
  check('lifecycle: a skill unlock keeps focus on its node', skill && unlocked.id === skill && unlocked.rebuilt && unlocked.on, JSON.stringify({ skill, ...unlocked }));
  await ev(`document.getElementById('respecSkillsBtn').focus()`);
  await activate();
  const respec = await ev(`(() => { const a = document.activeElement; return { disabled: document.getElementById('respecSkillsBtn').disabled, inside: document.getElementById('panel').contains(a) && !a.matches(':disabled'), el: a?.id || a?.tagName }; })()`);
  check('lifecycle: respec moves focus to another Hub control when its button disables', respec.disabled && respec.inside, JSON.stringify(respec));
  await ev(`window.__lilac.ui.togglePanel(false)`);
  await ev(`document.getElementById('scene').focus()`);
  await ev(`window.__lilac.codex.onChange()`);
  check('lifecycle: a redraw leaves focus outside the panel alone', (await focused()) === 'scene', await focused());

  await ev(`window.__lilac.ui.toggleCodex(true)`);
  await ev(`window.__lilac.ui.setCodexTab('zones')`);
  const wp = await ev(`(() => {
    const b = document.querySelector('#codexBody [data-wp]');
    b?.focus();
    window.__pressed = b;
    return b?.dataset.wp;
  })()`);
  await activate();
  const pinned = await ev(`({ wp: document.activeElement?.dataset.wp, rebuilt: !window.__pressed.isConnected, pinned: window.__lilac.codex.pinnedWaypoint })`);
  check('lifecycle: pinning a Codex waypoint keeps focus on it', wp && pinned.wp === wp && pinned.pinned === wp && pinned.rebuilt, JSON.stringify({ expected: wp, ...pinned }));
  await activate(); // unpin
  await ev(`window.__lilac.ui.setCodexTab('missions')`);
  await ev(`window.__lilac.ui.toggleCodex(false)`);

  await ev(`document.getElementById('mapBtn').click()`);
  await waitFor(`Boolean(document.querySelector('#mapSongs [data-track]'))`, 'the song tracker', loadMs);
  await ev(`document.getElementById('trailToggle').focus()`);
  await activate();
  check('lifecycle: starting the Survey Trail keeps keyboard focus and previews three signals',
    (await focused()) === 'trailToggle' && await ev(`window.__lilac.codex.pinnedWaypoint?.startsWith('trail:') && window.__lilac.worldMap.trailLabels.length === 3`));
  const song = await ev(`(() => { const b = document.querySelector('#mapSongs [data-track]'); b.focus(); window.__pressed = b; return b.dataset.track; })()`);
  await activate();
  check('lifecycle: a song pin takes over from the trail', await ev(`window.__lilac.codex.pinnedWaypoint`) === song
    && await ev(`window.__lilac.worldMap.trailLabels.length === 0`));
  const tracked = await ev(`({ id: document.activeElement?.dataset.track, rebuilt: !window.__pressed.isConnected })`);
  check('lifecycle: tracking a song on the survey map keeps focus on it', tracked.id === song && tracked.rebuilt, JSON.stringify({ expected: song, ...tracked }));
  await activate(); // untrack
  await key('Escape');

  await ev(`document.getElementById('scene').focus()`);
  await ev(`(() => { const f = document.getElementById('fov'); f.value = '85'; f.dispatchEvent(new Event('input', { bubbles: true }));
    const music = document.getElementById('musicLevel'); music.value = '0.42'; music.dispatchEvent(new Event('input', { bubbles: true }));
    const m = document.getElementById('muted'); m.checked = true; m.dispatchEvent(new Event('input', { bubbles: true })); m.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const saved = JSON.parse((await store(SETTINGS_KEY)) || 'null');
  check('lifecycle: settings persisted', saved && saved.fov === 85 && saved.muted === true, JSON.stringify(saved));
  await waitFor(`window.__lilac.controls.grounded && window.__lilac.controls.mode === 'walk'`, 'player grounded');
  await press('Escape');
  await waitFor(`window.__lilac.menu.pauseOpen`, 'Pause menu');
  check('lifecycle: Escape opens Pause and saves position', (await store(SAVE_KEY)) !== null);
  await boot();

  // 3. Reload: Continue, restored settings
  check('lifecycle: Continue visible after reload', await visible('titleContinue'));
  const status = await text('titleStatus');
  check('lifecycle: Title status summarises progress', /Chapter \d+ ·/.test(status), status);
  const ui = await ev(`({ fov: window.__lilac.settings.fov, muted: window.__lilac.settings.muted, fovInput: document.getElementById('fov').value, mutedInput: document.getElementById('muted').checked })`);
  check('lifecycle: settings restored into state and controls', ui.fov === 85 && ui.muted === true && ui.fovInput === '85' && ui.mutedInput === true, JSON.stringify(ui));
  check('lifecycle: mix and title mute restored', await ev(`window.__lilac.sound.levels.musicLevel === .42
    && document.getElementById('musicLevel-out').value === '42%'
    && document.getElementById('titleSound').getAttribute('aria-pressed') === 'false'`));
  await click('titleContinue');
  await waitFor(`!window.__lilac.menu.titleOpen`, 'Title to close after Continue');
  check('lifecycle: Continue enters the world, past the opening', !(await visible('titleScreen')) && !(await ev('window.__lilac.intro.running')));

  // Pause menu: open, resume, return to Title, two-click erase guard
  await waitFor(`window.__lilac.controls.grounded`, 'player grounded after Continue');
  checks.push(...await ev(`(${playActions.toString()})()`));
  // playActions restores the WebGL context and starts a fresh shader warmup queue;
  // let it finish before timed keyboard-scroll checks on a cold SwiftShader profile.
  await waitFor('!window.__lilac.warmup || window.__lilac.warmup.done', 'post-restore shader warmup', loadMs);
  await press('Escape');
  await waitFor(`window.__lilac.menu.pauseOpen`, 'Pause menu after Continue');
  check('lifecycle: Pause menu visible', await visible('pauseMenu'));
  check('lifecycle: Pause menu takes focus', (await focused()) === 'pauseResume', await focused());
  await key('ArrowDown');
  const pauseAfterDown = await focused();
  await key('ArrowUp');
  const pauseAfterUp = await focused();
  check('lifecycle: Arrow keys navigate Pause menu buttons',
    pauseAfterDown !== 'pauseResume' && Boolean(pauseAfterDown) && await focusIn('pauseMenu') && pauseAfterUp === 'pauseResume',
    `${pauseAfterDown} -> ${pauseAfterUp}`);
  try {
    for (const { width, height, drawer, scroller } of [
      { width: 520, height: 700, drawer: true, scroller: 'pauseControls' },
      { width: 1280, height: 800, drawer: false, scroller: 'pauseControls' },
      { width: 640, height: 400, drawer: true, scroller: 'pauseMenu' },
    ]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      const viewport = `${width}×${height}`;
      await waitFor(`innerWidth === ${width} && innerHeight === ${height}`, `Pause viewport to resize to ${viewport}`);
      await waitForFrames();
      const table = `document.getElementById('pauseControls')`;
      if (drawer) await click('pauseControlsBtn');
      else await ev(`${table}.scrollTop = 0; ${table}.focus({ preventScroll: true })`);
      const scrollRegion = `document.getElementById('${scroller}')`;
      const tableScrolls = scroller === 'pauseControls';
      check(`lifecycle: Pause Controls starts at the top with focus at ${viewport}`,
        await ev(`document.getElementById('pauseMenu').classList.contains('show-controls') === ${drawer}
          && document.getElementById('pauseMenu').scrollTop === 0
          && ${table}.scrollTop === 0`) && (await focused()) === 'pauseControls',
        await focused());
      check(`lifecycle: Pause Controls uses the expected scroll container at ${viewport}`,
        await ev(`getComputedStyle(${table}).overflowY === '${tableScrolls ? 'auto' : 'visible'}'
          && getComputedStyle(${table}).overscrollBehaviorY === '${tableScrolls ? 'contain' : 'auto'}'`));
      for (const code of ['ArrowDown', 'PageDown']) {
        // Record the actual trusted key after Menu's handler runs. The intended
        // direct scroll must reach its bounded destination on that same event,
        // not depend on compositor animation or a delayed scrollend event.
        const otherRegion = tableScrolls ? "document.getElementById('pauseMenu')" : table;
        const before = await ev(`(() => {
          const region = ${scrollRegion}, other = ${otherRegion};
          const state = { top: region.scrollTop, other: other.scrollTop,
            max: region.scrollHeight - region.clientHeight, height: region.clientHeight };
          window.__pauseKeyScroll = null;
          ${table}.addEventListener('keydown', (e) => {
            window.__pauseKeyScroll = { key: e.key, trusted: e.isTrusted, prevented: e.defaultPrevented,
              top: region.scrollTop, other: other.scrollTop, focus: document.activeElement?.id };
          }, { once: true });
          return state;
        })()`);
        await key(code);
        const after = await ev('window.__pauseKeyScroll');
        const step = code === 'ArrowDown' ? 40 : Math.max(1, before.height - 40);
        const expected = Math.min(before.max, before.top + step);
        check(`lifecycle: ${code} scrolls ${scroller} with Pause Controls focused at ${viewport}`,
          before.top === 0 && expected > 0 && after?.key === code && after.trusted && after.prevented
            && after.top === expected && after.other === before.other && after.focus === 'pauseControls'
            && (await focused()) === 'pauseControls',
          JSON.stringify({ before, after, expected }));
        await ev(`${scrollRegion}.scrollTop = 0`);
        await waitFor(`${scrollRegion}.scrollTop === 0`, `reset ${scroller} before next key at ${viewport}`);
        await waitForFrames();
      }
      if (drawer) {
        await key('Tab');
        check(`lifecycle: Pause Controls Back is reachable by Tab at ${viewport}`, (await focused()) === 'pauseControlsBack', await focused());
        await key('Escape');
        check(`lifecycle: Escape closes Pause Controls before unpausing at ${viewport}`,
          await ev(`window.__lilac.menu.pauseOpen && !document.getElementById('pauseMenu').classList.contains('show-controls')`)
            && (await focused()) === 'pauseControlsBtn',
          await focused());
      }
    }
  } finally {
    await cdp.send('Emulation.clearDeviceMetricsOverride');
  }
  wrap = await wraps('pauseMenu');
  check('lifecycle: Tab wraps inside the Pause menu', wrap.ok, wrap.detail);
  await key('Escape');
  check('lifecycle: Escape closes Pause and returns focus to the world', !(await visible('pauseMenu')) && (await focused()) === 'scene', await focused());

  // Photo Mode: keyboard activation keeps button focus, pointer click blurs, and capture errors show in #photoStatus while keeping #toast hidden.
  await ev(`window.__lilac.ui.togglePhotoMode(true)`);
  await ev(`document.getElementById('photoFilterBtn').focus()`);
  await activate();
  const filterAfterKey = await ev(`({
    active: document.activeElement?.id,
    label: document.getElementById('photoFilterBtn')?.textContent,
  })`);
  const filterAfterPointer = await ev(`(() => {
    const btn = document.getElementById('photoFilterBtn');
    btn.focus();
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    return document.activeElement?.id || document.activeElement?.tagName;
  })()`);
  check('lifecycle: Photo Mode filter button keeps keyboard focus and blurs on pointer click',
    filterAfterKey.active === 'photoFilterBtn' && filterAfterKey.label !== 'FILTER: STANDARD' && filterAfterPointer !== 'photoFilterBtn',
    JSON.stringify({ filterAfterKey, filterAfterPointer }));
  await ev(`(() => {
    const canvas = document.getElementById('scene');
    window.__origToDataURL = canvas.toDataURL;
    canvas.toDataURL = () => { throw new Error('simulated export failure'); };
    window.__lilac.ui.clearToasts();
    window.__lilac.ui.clearPhotoStatus();
    document.getElementById('photoCaptureBtn').focus();
  })()`);
  await activate();
  const captureFailure = await ev(`(() => {
    const canvas = document.getElementById('scene');
    const toast = document.getElementById('toast');
    const status = document.getElementById('photoStatus');
    const res = {
      activeAfterKey: document.activeElement?.id,
      throwShown: !status.hidden,
      throwError: status.classList.contains('is-error'),
      throwText: status.textContent,
      throwToastHidden: toast.hidden,
    };
    canvas.toDataURL = () => 'data:text/plain;base64,';
    window.__lilac.ui.clearPhotoStatus();
    const btn = document.getElementById('photoCaptureBtn');
    btn.focus();
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    res.activeAfterPointer = document.activeElement?.id || document.activeElement?.tagName;
    res.invalidShown = !status.hidden;
    res.invalidError = status.classList.contains('is-error');
    res.invalidText = status.textContent;
    res.invalidToastHidden = toast.hidden;
    canvas.toDataURL = window.__origToDataURL;
    delete window.__origToDataURL;
    window.__lilac.ui.clearPhotoStatus();
    window.__lilac.ui.clearToasts();
    window.__lilac.ui.togglePhotoMode(false);
    return res;
  })()`);
  check('lifecycle: Photo Mode capture button keeps keyboard focus, blurs on pointer click, and shows #photoStatus errors on failure',
    captureFailure.activeAfterKey === 'photoCaptureBtn'
      && captureFailure.activeAfterPointer !== 'photoCaptureBtn'
      && captureFailure.throwShown && captureFailure.throwError && captureFailure.throwText === 'CAPTURE FAILED' && captureFailure.throwToastHidden
      && captureFailure.invalidShown && captureFailure.invalidError && captureFailure.invalidText === 'CAPTURE FAILED' && captureFailure.invalidToastHidden,
    JSON.stringify(captureFailure));

  // Photo Mode exit: adjusting #photoSun then pressing Escape releases focus to #scene and restores movement keys.
  await ev(`(() => {
    window.__lilac.ui.togglePhotoMode(true);
    const sun = document.getElementById('photoSun');
    sun.focus();
    sun.value = '0.85';
    sun.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await key('Escape');
  const afterSunExit = await ev(`(() => {
    const strip = document.getElementById('photoCapture');
    const target = document.activeElement || window;
    target.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', key: 'w', bubbles: true, cancelable: true }));
    const wDown = window.__lilac.controls.keys.has('KeyW');
    target.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', key: 'w', bubbles: true, cancelable: true }));
    return {
      photoMode: window.__lilac.ui.photoMode,
      active: document.activeElement?.id,
      ariaHidden: strip?.getAttribute('aria-hidden'),
      visibility: strip ? getComputedStyle(strip).visibility : '',
      wDown,
    };
  })()`);
  check('lifecycle: exiting Photo Mode via Escape from #photoSun restores focus to #scene and movement keys',
    !afterSunExit.photoMode && afterSunExit.active === 'scene'
      && afterSunExit.ariaHidden === 'true' && afterSunExit.visibility === 'hidden' && afterSunExit.wDown,
    JSON.stringify(afterSunExit));

  // Photo Mode exit: clicking #photoExitBtn blurs it, focuses #scene, and lets Space queue a jump.
  const afterBtnExit = await ev(`(() => {
    window.__lilac.ui.togglePhotoMode(true);
    const btn = document.getElementById('photoExitBtn');
    btn.focus();
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    window.__lilac.controls.jumpQueued = false;
    const target = document.activeElement || window;
    target.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true, cancelable: true }));
    const jumped = window.__lilac.controls.jumpQueued;
    target.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', key: ' ', bubbles: true, cancelable: true }));
    window.__lilac.controls.jumpQueued = false;
    return {
      photoMode: window.__lilac.ui.photoMode,
      active: document.activeElement?.id,
      jumped,
    };
  })()`);
  check('lifecycle: clicking #photoExitBtn releases focus to #scene and lets Space jump',
    !afterBtnExit.photoMode && afterBtnExit.active === 'scene' && afterBtnExit.jumped,
    JSON.stringify(afterBtnExit));
  await press('Escape');
  await waitFor(`window.__lilac.menu.pauseOpen`, 'Pause menu to reopen');
  await click('pauseResume');
  check('lifecycle: Resume closes Pause', !(await visible('pauseMenu')));
  await press('Escape');
  await waitFor(`window.__lilac.menu.pauseOpen`, 'Pause menu again');
  await click('pauseTitle');
  await waitFor(`window.__lilac.menu.titleOpen`, 'Title from Pause');
  await click('titleNew');
  check('lifecycle: first New click asks for confirmation', (await text('titleNew')) === 'Erase progress and start over?' && await ev(`document.getElementById('titleNew').classList.contains('danger')`), await text('titleNew'));
  check('lifecycle: confirmation keeps progress and Title', (await store(SAVE_KEY)) !== null && await visible('titleScreen'));

  // The opening plays again over a saved expedition, and quitting it half way costs nothing.
  const kept = () => ev(`[window.__lilac.codex.summary().score, localStorage.getItem('${SAVE_KEY}')]`);
  const before = await kept();
  await click('titleReplay');
  await waitFor(`window.__lilac.intro.running && !window.__lilac.menu.titleOpen`, 'the opening to play again');
  const inVault = await ev('window.__lilac.controls.pos.y < -7'), replayed = await kept();
  // The score may rise: an opening skipped before its first frame leaves the vault to be logged now.
  check('lifecycle: Replay intro wakes in the vault with all progress kept', inVault && replayed[0] >= before[0] && replayed[1] === before[1], `${JSON.stringify(before)} -> ${JSON.stringify(replayed)}`);
  await ev('window.__lilac.openTitle()');
  await click('titleContinue');
  await waitFor(`!window.__lilac.menu.titleOpen`, 'Title to close on a replayed opening');
  const back = await ev(`(() => { const s = JSON.parse(localStorage.getItem('${SAVE_KEY}')), { pos } = window.__lilac.controls; return Math.hypot(s.x - pos.x, s.y - pos.y, s.z - pos.z); })()`);
  check('lifecycle: Continue leaves a replayed opening for the saved spot', !(await ev('window.__lilac.intro.running')) && back < 0.5, `${back} m off`);
  await ev('window.__lilac.openTitle()');

  // Seed both persisted data and the open picker state before the erase.
  await ev(`(() => {
    const sky = window.__lilac.skyRun;
    sky.best[0] = { time: 40, samples: [] };
    sky.filters.tier = '0';
    localStorage.setItem('${SKY_RECORD}', JSON.stringify(sky.best[0]));
    localStorage.setItem('${SKY_HISTORICAL_RECORD}', '{}');
    localStorage.setItem('${SKY_FILTERS}', JSON.stringify(sky.filters));
  })()`);

  // 4. Reset all
  await click('titleContinue');
  await waitFor(`!window.__lilac.menu.titleOpen`, 'Title to close before reset');
  await ev(`window.__lilac.ui.togglePanel(true)`);
  // Reset all is ignored while a screen fade is running (slow CI), so retry until it lands.
  // The button is a two-click confirmation: the first click only arms it.
  await click('resetAll');
  const armed = await ev(`document.getElementById('resetAll').classList.contains('danger')`);
  check('lifecycle: Reset all asks for confirmation first', armed && (await ev('window.__lilac.settings.fov')) === 85);
  const finishReset = async () => {
    for (let i = 0; i < 100 && (await ev('window.__lilac.settings.fov')) !== 70; i++) {
      await click('resetAll');
      await sleep(200);
    }
  };
  await finishReset();
  const after = await ev(`({ settings: JSON.stringify(window.__lilac.settings) })`);
  const defaults = await ev(`import('/src/bootUi.js').then((m) => JSON.stringify(m.DEFAULTS))`);
  const live = JSON.parse(after.settings);
  const want = JSON.parse(defaults);
  check('lifecycle: Reset all restores DEFAULTS', Object.keys(want).every((k) => live[k] === want[k]), after.settings);
  const keys = { settings: await store(SETTINGS_KEY), save: await store(SAVE_KEY), codex: await store(CODEX_KEY),
    skyRecord: await store(SKY_RECORD), skyHistoricalRecord: await store(SKY_HISTORICAL_RECORD), skyFilters: await store(SKY_FILTERS) };
  check('lifecycle: Reset all clears persisted storage',
    keys.settings === null && keys.save === null && pristineCodex(keys.codex)
    && keys.skyRecord === null && keys.skyHistoricalRecord === null && keys.skyFilters === null, JSON.stringify(keys));
  check('lifecycle: Reset all clears the live Sky Run records and filters', await ev(`(() => {
    const sky = window.__lilac.skyRun;
    return sky.best.every(b => b === null) && Object.values(sky.filters).every(v => v === 'all');
  })()`));
  check('lifecycle: Reset all starts the story over', await ev('window.__lilac.intro.running && window.__lilac.controls.pos.y < -7') && !(await visible('panel')));
  // Resetting settings mid-intro (while walking in the cryo vault) must restore defaults without calling intro.finish().
  await ev(`(() => {
    const l = window.__lilac;
    l.intro._open();
    for (let i = 0; i < 40 && l.intro.stage !== 'breaker'; i++) l.intro.update(0.1, i * 0.1);
    l.ui.openHub('settings');
    const fov = document.getElementById('fov');
    fov.value = '88';
    fov.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await click('resetSettings');
  const midIntro = await ev(`(() => {
    const l = window.__lilac;
    return {
      fov: l.settings.fov,
      running: l.intro.running,
      stage: l.intro.stage,
      mode: l.controls.mode,
      y: l.controls.pos.y,
    };
  })()`);
  check(
    'lifecycle: Reset settings mid-intro restores defaults without finishing the intro',
    midIntro.fov === 70 && midIntro.running && midIntro.stage === 'breaker' && midIntro.mode === 'walk' && midIntro.y < -7,
    JSON.stringify(midIntro),
  );
  await boot();
  // Leaving the world saves the player's position (pagehide), so Continue may legitimately
  // reappear after the reload; what must be gone is the survey progress.
  const fresh = await ev(`window.__lilac.codex.summary().score`);
  check('lifecycle: reload after Reset all starts with no survey progress', fresh <= 1, fresh);

  await cdp.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  });
  try {
    await ev(`localStorage.setItem('${SETTINGS_KEY}', JSON.stringify({ fov: 85, headBob: true }))`);
    await boot();
    await click('titleContinue');
    await waitFor('!window.__lilac.menu.titleOpen', 'Title to close before reduced-motion reset');
    await ev('window.__lilac.ui.togglePanel(true)');
    await click('resetAll');
    await finishReset();
    const bobOff = () => ev('window.__lilac.settings.headBob === false && window.__lilac.controls.headBob === false');
    check('lifecycle: Reset all turns camera bob off under reduced motion', await bobOff());
    await ev(`(() => {
      const music = document.getElementById('musicLevel');
      music.value = '0.42';
      music.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    const reducedSettings = JSON.parse(await store(SETTINGS_KEY));
    await boot();
    check('lifecycle: camera bob stays off after saving another setting and reloading',
      reducedSettings?.musicLevel === 0.42 && reducedSettings.headBob === false && await bobOff(),
      JSON.stringify(reducedSettings));
  } finally {
    await cdp.send('Emulation.setEmulatedMedia', { features: [] });
  }
  }

  if (runRecovery) {
  await ensureTitle();

  // 5. Corrupt Codex + valid surviving position and deployed-base saves:
  //    quarantine must gate ordinary start actions in both UI and handlers so
  //    surviving saves are never deleted until the user chooses Recovery Reset.
  const corruptCodex = '{corrupt-codex-json';
  const survivingPos = JSON.stringify({ x: 1.5, y: 0, z: 3.5, yaw: 0.4, pitch: -0.1 });
  const survivingBase = JSON.stringify([{ id: 'b-corrupt-1', kind: 'beacon', x: 12, y: 0, z: -8, rotY: 0.5 }]);
  await ev(`(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem(${JSON.stringify(CODEX_KEY)}, ${JSON.stringify(corruptCodex)});
    localStorage.setItem(${JSON.stringify(SAVE_KEY)}, ${JSON.stringify(survivingPos)});
    localStorage.setItem(${JSON.stringify(BASE_KEY)}, ${JSON.stringify(survivingBase)});
  })()`);
  await boot();
  const corruptBoot = await ev(`({
    status: window.__lilac.storage.status,
    writeLocked: window.__lilac.storage.writeLocked,
    badgeText: document.getElementById('titleStorageBadge')?.textContent,
    badgeState: document.getElementById('titleStorageBadge')?.dataset.status,
    bannerHidden: document.getElementById('titleRecoveryBanner')?.hidden,
    focusedId: document.activeElement?.id,
    continueDisabled: document.getElementById('titleContinue')?.disabled,
    newDisabled: document.getElementById('titleNew')?.disabled,
    opDisabled: document.getElementById('titleOperation')?.disabled,
    replayDisabled: document.getElementById('titleReplay')?.disabled,
    backup: localStorage.getItem(${JSON.stringify(CODEX_BACKUP_KEY)}),
    baseLoaded: Boolean(window.__lilac.baseBuild),
    base: localStorage.getItem(${JSON.stringify(BASE_KEY)}),
  })`);
  check('lifecycle: corrupt Codex with surviving saves shows recovery banner and disables ordinary starts',
    corruptBoot.status === 'corrupt'
    && corruptBoot.writeLocked
    && corruptBoot.badgeText === 'SAVE CORRUPT'
    && corruptBoot.badgeState === 'corrupt'
    && corruptBoot.bannerHidden === false
    && corruptBoot.focusedId === 'titleRecoveryCopy'
    && corruptBoot.continueDisabled && corruptBoot.newDisabled && corruptBoot.opDisabled && corruptBoot.replayDisabled
    && corruptBoot.backup === corruptCodex
    && !corruptBoot.baseLoaded && corruptBoot.base === survivingBase,
    JSON.stringify(corruptBoot));

  // Attempt both normal UI click and direct/bypassed handler invocations while quarantined.
  const afterGatedAttempts = await ev(`(() => {
    const newBtn = document.getElementById('titleNew');
    newBtn.click();
    newBtn.disabled = false;
    newBtn.click();
    newBtn.click();
    newBtn.disabled = true;
    window.__lilac.menu.handlers.onStart('new');
    window.__lilac.menu.handlers.onStart('continue');
    window.__lilac.menu.handlers.onStart('replay');
    window.__lilac.menu.handlers.onOperation();
    window.__lilac.resetExpedition();
    return {
      titleOpen: window.__lilac.menu.titleOpen,
      writeLocked: window.__lilac.storage.writeLocked,
      codex: localStorage.getItem(${JSON.stringify(CODEX_KEY)}),
      backup: localStorage.getItem(${JSON.stringify(CODEX_BACKUP_KEY)}),
      pos: localStorage.getItem(${JSON.stringify(SAVE_KEY)}),
      base: localStorage.getItem(${JSON.stringify(BASE_KEY)}),
      baseLoaded: Boolean(window.__lilac.baseBuild),
    };
  })()`);
  check('lifecycle: ordinary start/reset actions while quarantined preserve surviving position and base saves',
    afterGatedAttempts.titleOpen
    && afterGatedAttempts.writeLocked
    && afterGatedAttempts.codex === corruptCodex
    && afterGatedAttempts.backup === corruptCodex
    && afterGatedAttempts.pos === survivingPos
    && afterGatedAttempts.base === survivingBase
    && !afterGatedAttempts.baseLoaded,
    JSON.stringify(afterGatedAttempts));

  // Explicit Recovery Reset clears corrupt Codex + backup + surviving saves and re-enables starts.
  await click('titleRecoveryReset');
  const afterRecoveryResetPrompt = await ev(`({
    codex: localStorage.getItem(${JSON.stringify(CODEX_KEY)}),
    backup: localStorage.getItem(${JSON.stringify(CODEX_BACKUP_KEY)}),
    pos: localStorage.getItem(${JSON.stringify(SAVE_KEY)}),
    base: localStorage.getItem(${JSON.stringify(BASE_KEY)}),
    label: document.getElementById('titleRecoveryReset')?.textContent,
  })`);
  check('lifecycle: Recovery Reset first press asks without changing saved data',
    afterRecoveryResetPrompt.codex === corruptCodex
    && afterRecoveryResetPrompt.backup === corruptCodex
    && afterRecoveryResetPrompt.pos === survivingPos
    && afterRecoveryResetPrompt.base === survivingBase
    && afterRecoveryResetPrompt.label === 'Erase damaged save and start over?',
    JSON.stringify(afterRecoveryResetPrompt));
  await ev(`document.getElementById('titleRecoveryCopy').focus()`);
  const afterRecoveryResetBlur = await ev(`({
    codex: localStorage.getItem(${JSON.stringify(CODEX_KEY)}),
    label: document.getElementById('titleRecoveryReset')?.textContent,
  })`);
  check('lifecycle: Recovery Reset blur cancels confirmation without clearing save',
    afterRecoveryResetBlur.codex === corruptCodex
    && afterRecoveryResetBlur.label === 'Clear & start fresh',
    JSON.stringify(afterRecoveryResetBlur));
  await click('titleRecoveryReset');
  await click('titleRecoveryReset');
  const afterRecoveryReset = await ev(`({
    status: window.__lilac.storage.status,
    writeLocked: window.__lilac.storage.writeLocked,
    badgeText: document.getElementById('titleStorageBadge')?.textContent,
    bannerHidden: document.getElementById('titleRecoveryBanner')?.hidden,
    newDisabled: document.getElementById('titleNew')?.disabled,
    opDisabled: document.getElementById('titleOperation')?.disabled,
    focusedId: document.activeElement?.id,
    codex: localStorage.getItem(${JSON.stringify(CODEX_KEY)}),
    backup: localStorage.getItem(${JSON.stringify(CODEX_BACKUP_KEY)}),
    pos: localStorage.getItem(${JSON.stringify(SAVE_KEY)}),
    base: localStorage.getItem(${JSON.stringify(BASE_KEY)}),
    baseLoaded: Boolean(window.__lilac.baseBuild),
  })`);
  check('lifecycle: explicit Recovery Reset clears quarantined and surviving saves and re-enables starts',
    afterRecoveryReset.status === 'ok'
    && !afterRecoveryReset.writeLocked
    && afterRecoveryReset.badgeText === 'LOCAL SAVE'
    && afterRecoveryReset.bannerHidden === true
    && afterRecoveryReset.newDisabled === false
    && afterRecoveryReset.opDisabled === false
    && afterRecoveryReset.focusedId === 'titleNew'
    && pristineCodex(afterRecoveryReset.codex)
    && afterRecoveryReset.backup === null
    && afterRecoveryReset.pos === null
    && afterRecoveryReset.base === null
    && !afterRecoveryReset.baseLoaded,
    JSON.stringify(afterRecoveryReset));

  // The title has not mounted the builder; verify the actual builder is empty
  // once ordinary gameplay is allowed again, not just that its save is absent.
  await click('titleNew');
  await waitFor('!window.__lilac.menu.titleOpen', 'new expedition after Recovery Reset', loadMs);
  await ev('window.__lilac.ensureBaseBuild().then(() => true)');
  const recoveredBase = await ev(`({
    items: window.__lilac.baseBuild.items.length,
    raw: localStorage.getItem(${JSON.stringify(BASE_KEY)}),
  })`);
  check('lifecycle: after Recovery Reset, legitimate launch mounts an empty base',
    recoveredBase.items === 0 && recoveredBase.raw === null, JSON.stringify(recoveredBase));

  // 5b. Paste-restoring specialized valid backups ({pack:{quartz:2}} and {roosts:[0]})
  //     with no SAVE_KEY position enables and focuses Continue expedition and resumes
  //     with the recovered progress intact; fresh-bay {zones:['bay']} with no SAVE_KEY
  //     remains unresumable (Continue hidden, New focused).
  for (const spec of [
    { label: 'pack quartz', payload: JSON.stringify({ pack: { quartz: 2 } }), checkExpr: 'window.__lilac.codex.pack.quartz === 2' },
    { label: 'roosts', payload: JSON.stringify({ roosts: [0] }), checkExpr: 'window.__lilac.codex.roosts.has(0)' },
  ]) {
    await ev(`(() => {
      if (!window.__lilac.menu.titleOpen) window.__lilac.openTitle();
      localStorage.clear();
      sessionStorage.clear();
      localStorage.setItem(${JSON.stringify(CODEX_KEY)}, ${JSON.stringify(corruptCodex)});
    })()`);
    await boot();
    const afterPaste = await ev(`(() => {
      document.getElementById('titleRecoveryPasteToggle').click();
      const input = document.getElementById('titleRecoveryPasteInput');
      input.value = ${JSON.stringify(spec.payload)};
      document.getElementById('titleRecoveryRestore').click();
      return {
        writeLocked: window.__lilac.storage.writeLocked,
        bannerHidden: document.getElementById('titleRecoveryBanner')?.hidden,
        continueHidden: document.getElementById('titleContinue')?.hidden,
        continueDisabled: document.getElementById('titleContinue')?.disabled,
        focusedId: document.activeElement?.id,
        backup: localStorage.getItem(${JSON.stringify(CODEX_BACKUP_KEY)}),
        pos: localStorage.getItem(${JSON.stringify(SAVE_KEY)}),
        preserved: ${spec.checkExpr},
      };
    })()`);
    check(`lifecycle: paste-restoring ${spec.label} without position enables and focuses Continue`,
      !afterPaste.writeLocked
      && afterPaste.bannerHidden === true
      && afterPaste.continueHidden === false
      && afterPaste.continueDisabled === false
      && afterPaste.focusedId === 'titleContinue'
      && afterPaste.backup === null
      && afterPaste.pos === null
      && afterPaste.preserved === true,
      JSON.stringify(afterPaste));
    await click('titleContinue');
    await waitFor('!window.__lilac.menu.titleOpen && !window.__lilac.fading', `Continue resume after ${spec.label} restore`);
    const afterResume = await ev(`({ titleOpen: window.__lilac.menu.titleOpen, preserved: ${spec.checkExpr} })`);
    check(`lifecycle: Continue resumes ${spec.label} backup with recovered progress intact`,
      afterResume.titleOpen === false && afterResume.preserved === true,
      JSON.stringify(afterResume));
  }

  for (const opening of [
    { label: 'fresh-bay', zone: 'bay' },
    { label: 'vault-only', zone: 'cryo' },
  ]) {
    await ev(`(() => {
      if (!window.__lilac.menu.titleOpen) window.__lilac.openTitle();
      localStorage.clear();
      sessionStorage.clear();
      localStorage.setItem(${JSON.stringify(CODEX_KEY)}, JSON.stringify({ zones: [${JSON.stringify(opening.zone)}] }));
    })()`);
    await boot();
    const openingTitle = await ev(`({
      continueHidden: document.getElementById('titleContinue')?.hidden,
      newDisabled: document.getElementById('titleNew')?.disabled,
      focusedId: document.activeElement?.id,
      opText: document.getElementById('titleOperation')?.textContent || '',
      hasProgress: window.__lilac.codex.hasProgress(),
      pos: localStorage.getItem(${JSON.stringify(SAVE_KEY)}),
    })`);
    check(`lifecycle: ${opening.label} {zones:[${opening.zone}]} without saved position keeps Continue hidden and focuses New`,
      openingTitle.continueHidden === true
      && openingTitle.newDisabled === false
      && openingTitle.focusedId === 'titleNew'
      && openingTitle.opText.includes('Combat start')
      && openingTitle.hasProgress === false
      && openingTitle.pos === null,
      JSON.stringify(openingTitle));
  }

  await ev('localStorage.clear(); sessionStorage.clear();');
  await boot();

  await ev('window.__lilac.ensureAllSubsystems?.()');
  checks.push(...await ev(`(${flyFrontier.toString()})()`));
  checks.push(...await ev(`(${syncAcrossTabs.toString()})(${JSON.stringify(CODEX_KEY)})`));

  // Tech deployed on a mesa summit sits on the rock, launches, and stays there after a reload (#404).
  // A fresh boot: the phases above can leave the player flying in space.
  await boot();
  await click(await visible('titleContinue') ? 'titleContinue' : 'titleNew');
  await waitFor('!window.__lilac.menu.titleOpen && !window.__lilac.fading', 'play to start');
  const summit = await ev(`(${deployOnSummit.toString()})()`);
  check('lifecycle: a jump-pad deployed on a mesa summit sits on it and launches',
    summit.deployed && Math.abs(summit.y - summit.top) < 0.01 && summit.rise > 5, JSON.stringify(summit));
  const summitRaw = await store(BASE_KEY);
  await boot();
  const summitTitle = await ev(`({ loaded: Boolean(window.__lilac.baseBuild), raw: localStorage.getItem(${JSON.stringify(BASE_KEY)}) })`);
  check('lifecycle: summit reload leaves saved tech unmoved on the Title',
    !summitTitle.loaded && summitTitle.raw === summitRaw && JSON.parse(summitTitle.raw)?.some(item => item.kind === 'jumppad'), JSON.stringify(summitTitle));
  await click('titleContinue');
  await waitFor('!window.__lilac.menu.titleOpen && Boolean(window.__lilac.baseBuild)', 'restored summit base', loadMs);
  const reloadedPad = await ev(`(() => {
    const pad = window.__lilac.baseBuild.items.find((o) => o.kind === 'jumppad');
    return pad && { y: pad.pos.y, top: window.__lilac.outside.mesaTop(pad.pos.x, pad.pos.z) };
  })()`);
  check('lifecycle: after a reload the jump-pad is still on the summit',
    reloadedPad && Math.abs(reloadedPad.y - reloadedPad.top) < 0.01, JSON.stringify(reloadedPad));

  // 6. Cold-reload Continue from valid saved positions in Shearwater and the cryo vault:
  //    must load the target realm before validating/restoring rather than resetting to the bay.
  const shearwaterSpot = { x: 0, y: 3000, z: 0, yaw: 0.7, pitch: -0.1 };
  await ev(`(() => {
    window.__lilac.openTitle();
    localStorage.setItem(${JSON.stringify(SAVE_KEY)}, ${JSON.stringify(JSON.stringify(shearwaterSpot))});
  })()`);
  await boot();
  const coldShearwaterBefore = await ev('!window.__lilac.starship');
  await click('titleContinue');
  await waitFor('!window.__lilac.menu.titleOpen && !window.__lilac.fading && window.__lilac.controls.zone === "concourse"', 'cold Continue into Shearwater', loadMs);
  const coldShearwater = await ev(`(() => {
    const { controls, starship } = window.__lilac;
    return {
      loaded: Boolean(starship),
      x: controls.pos.x, y: controls.pos.y, z: controls.pos.z,
      zone: controls.zone,
    };
  })()`);
  check('lifecycle: cold Continue from Shearwater loads orbital realm and preserves saved position',
    coldShearwaterBefore
    && coldShearwater.loaded
    && Math.hypot(coldShearwater.x - shearwaterSpot.x, coldShearwater.y - shearwaterSpot.y, coldShearwater.z - shearwaterSpot.z) < 0.5
    && coldShearwater.zone === 'concourse',
    JSON.stringify({ coldShearwaterBefore, coldShearwater }));

  // Gear mounts with the exterior, which nothing aboard has loaded yet. The pack, the
  // workbench and the suit's walking pace must work without it.
  const coldKit = await ev(`(async () => {
    const { pack, codex, controls, ui, gear } = window.__lilac;
    codex.edit(() => {
      codex.gear.add('multitool');
      codex.upgrades.delete('lens');
      codex.skills.add('sur_servos');
      Object.assign(codex.pack, { ferrite: 100, quartz: 100 });
    });
    ui.handlers.onRefreshHub();
    ui.togglePack(true);
    for (let i = 0; i < 100 && !document.querySelector('[data-pack-tab="bench"]'); i++) await new Promise((r) => setTimeout(r, 100));
    const click = (selector) => document.querySelector(selector).click();
    click('[data-pack-tab="bench"]');
    click('[data-build="lens"]');
    const lens = document.querySelector('[data-build="lens"]').textContent;
    click('[data-pack-tab="refine"]');
    click('[data-refine="ferrite"]');
    const cost = document.querySelector('[data-refine="ferrite"]').closest('.kit-recipe').querySelector('.kit-costs b').textContent;
    ui.togglePack(false);
    return { gear: Boolean(gear), built: pack.built('lens'), lens, quartz: pack.count('quartz'), cost, pace: controls.paceMul };
  })()`);
  check('lifecycle: Field Pack builds, refines and redraws, and Strider Servos apply, before the exterior loads',
    !coldKit.gear && coldKit.built && coldKit.lens === 'Installed' && coldKit.quartz === 40 && coldKit.cost === '40/20' && coldKit.pace === 1.15,
    JSON.stringify(coldKit));

  const vaultSpot = { x: 2.2, y: -8.2, z: 5.0, yaw: -0.5, pitch: 0.05 };
  await ev(`(() => {
    window.__lilac.openTitle();
    localStorage.setItem(${JSON.stringify(SAVE_KEY)}, ${JSON.stringify(JSON.stringify(vaultSpot))});
  })()`);
  await boot();
  const coldVaultBefore = await ev('!window.__lilac.vault');
  await click('titleContinue');
  await waitFor('!window.__lilac.menu.titleOpen && !window.__lilac.fading && window.__lilac.controls.zone === "cryo"', 'cold Continue into cryo vault', loadMs);
  const coldVault = await ev(`(() => {
    const { controls, vault } = window.__lilac;
    return {
      loaded: Boolean(vault),
      x: controls.pos.x, y: controls.pos.y, z: controls.pos.z,
      zone: controls.zone,
    };
  })()`);
  check('lifecycle: cold Continue from cryo vault loads vault realm and preserves saved position',
    coldVaultBefore
    && coldVault.loaded
    && Math.hypot(coldVault.x - vaultSpot.x, coldVault.y - vaultSpot.y, coldVault.z - vaultSpot.z) < 0.5
    && coldVault.zone === 'cryo',
    JSON.stringify({ coldVaultBefore, coldVault }));

  // 6b. Real title=0 (not debug) must retain its save while a realm module is
  // held across autosave time and pagehide; a failed fetch stays recoverable by
  // reload without overwriting the original location. This is a fresh browser
  // document and the fixture owns all of its localStorage.
  const titleSkipped = new URL(baseUrl);
  titleSkipped.searchParams.delete('debug');
  titleSkipped.searchParams.set('title', '0');
  titleSkipped.searchParams.set('nosw', '1');
  const savedShearwater = JSON.stringify(shearwaterSpot);
  const title0Errors = pageErrors?.length ?? 0;
  let title0Intercept = false;
  let heldRequest = null;
  cdp.on('Fetch.requestPaused', (e) => {
    if (!title0Intercept) return;
    if (!heldRequest && /\/src\/starship\.js(\?|$)/.test(e.request.url)) heldRequest = e.requestId;
    else cdp.send('Fetch.continueRequest', { requestId: e.requestId }).catch(() => {});
  });
  const openTitle0 = async () => {
    const previousOrigin = await ev('performance.timeOrigin');
    heldRequest = null;
    title0Intercept = true;
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*src/starship.js*', requestStage: 'Request' }] });
    const nav = await cdp.send('Page.navigate', { url: titleSkipped.href });
    if (nav.errorText) throw new Error(`title=0 navigation failed: ${nav.errorText}`);
    await waitForTitle0Barrier(() => heldRequest,
      () => ev(`performance.timeOrigin !== ${previousOrigin} && document.getElementById('loadingText')?.textContent.includes('Restoring saved location')`), loadMs);
  };
  const trySaveDuringBoot = async () => ev(`(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', key: 'w', bubbles: true, cancelable: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyI', key: 'i', bubbles: true, cancelable: true }));
    window.dispatchEvent(new Event('pagehide'));
    return { pos: localStorage.getItem(${JSON.stringify(SAVE_KEY)}), loading: !document.getElementById('loading')?.hidden && !document.getElementById('loading')?.classList.contains('done'), panelHidden: document.getElementById('panel')?.hidden };
  })()`);
  const releaseHeld = async (fail = false) => {
    const requestId = heldRequest;
    heldRequest = null;
    title0Intercept = false;
    if (fail) await cdp.send('Fetch.failRequest', { requestId, errorReason: 'ConnectionReset' });
    else await cdp.send('Fetch.continueRequest', { requestId });
    await cdp.send('Fetch.disable');
  };
  const waitForTitle0Ready = () => waitFor(`(() => { const l = document.getElementById('loading'); return (!l || l.classList.contains('done')) && document.getElementById('fault').hidden; })()`, 'title=0 restored and ready', loadMs);
  const savedAfterPagehide = async () => ev(`(() => { window.dispatchEvent(new Event('pagehide')); return JSON.parse(localStorage.getItem(${JSON.stringify(SAVE_KEY)})); })()`);
  const matchesShearwater = (p) => p && Math.hypot(p.x - shearwaterSpot.x, p.y - shearwaterSpot.y, p.z - shearwaterSpot.z) < 0.5 && Math.abs(p.yaw - shearwaterSpot.yaw) < 0.01;
  try {
    await ev(`(() => {
      window.__lilac.openTitle();
      localStorage.setItem(${JSON.stringify(SAVE_KEY)}, ${JSON.stringify(savedShearwater)});
      const cfg = JSON.parse(localStorage.getItem(${JSON.stringify(SETTINGS_KEY)}) || '{}');
      localStorage.setItem(${JSON.stringify(SETTINGS_KEY)}, JSON.stringify({ ...cfg, mode: 'walk' }));
    })()`);
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await openTitle0();
    await sleep(3600);
    const pending = await trySaveDuringBoot();
    check('lifecycle: title=0 delayed realm gates movement, UI and pagehide/autosave without replacing saved coordinates',
      pending.pos === savedShearwater && pending.loading && pending.panelHidden, JSON.stringify(pending));
    await releaseHeld();
    await waitForTitle0Ready();
    const arrived = await savedAfterPagehide();
    check('lifecycle: title=0 completes delayed realm restore at saved coordinates', matchesShearwater(arrived), JSON.stringify(arrived));

    await openTitle0();
    const beforeFailedBoot = await store(SAVE_KEY);
    await releaseHeld(true);
    await waitFor(`!document.getElementById('fault').hidden && /saved location was not replaced/.test(document.getElementById('faultMessage').textContent)`, 'title=0 failed realm recovery', loadMs);
    await sleep(3600);
    const failed = await trySaveDuringBoot();
    check('lifecycle: title=0 failed realm leaves original saved location and offers reload without autosaving the bay',
      failed.pos === beforeFailedBoot && matchesShearwater(JSON.parse(failed.pos)), JSON.stringify(failed));

    // A fresh module map after a real reload can retry the same URL. This does
    // not depend on clearing a failed dynamic-import promise in the old page.
    const failedOrigin = await ev('performance.timeOrigin');
    await cdp.send('Page.reload', { ignoreCache: true });
    await waitFor(`performance.timeOrigin !== ${failedOrigin}`, 'title=0 fresh retry document', loadMs);
    await waitForTitle0Ready();
    const recovered = await savedAfterPagehide();
    check('lifecycle: title=0 reload after realm fetch failure restores the surviving saved location', matchesShearwater(recovered), JSON.stringify(recovered));
  } finally {
    title0Intercept = false;
    if (heldRequest) await cdp.send('Fetch.continueRequest', { requestId: heldRequest }).catch(() => {});
    await cdp.send('Fetch.disable').catch(() => {});
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: false }).catch(() => {});
    if (pageErrors) {
      for (let i = pageErrors.length - 1; i >= title0Errors; i--) {
        if (/starship\.js/.test(pageErrors[i]) && /ERR_CONNECTION_RESET|ConnectionReset/.test(pageErrors[i])) pageErrors.splice(i, 1);
      }
    }
  }
  await boot();

  // 7. Transient optional-module fetch failure during transit:
  //    keep current location, unwind fade, surface failure, and succeed on retry.
  await ev(`(() => {
    window.__lilac.openTitle();
    localStorage.removeItem(${JSON.stringify(SAVE_KEY)});
  })()`);
  await boot();
  await click(await visible('titleContinue') ? 'titleContinue' : 'titleNew');
  await waitFor('!window.__lilac.menu.titleOpen && !window.__lilac.fading', 'play before transient import test');
  await ev(`window.__lilac.intro.finish(true)`);
  const bayBeforeFail = await ev(`(() => {
    const { pos, zone } = window.__lilac.controls;
    return { x: pos.x, y: pos.y, z: pos.z, zone, starship: Boolean(window.__lilac.starship) };
  })()`);

  const errorsBeforeTransient = pageErrors?.length ?? 0;
  let interceptTransient = true;
  let failedStarshipHits = 0;
  let allowedStarshipHits = 0;
  cdp.on('Fetch.requestPaused', (params) => {
    if (!interceptTransient) return;
    if (/\/src\/starship\.js(\?|$)/.test(params.request.url) && failedStarshipHits === 0) {
      failedStarshipHits++;
      cdp.send('Fetch.failRequest', { requestId: params.requestId, errorReason: 'ConnectionReset' }).catch(() => {});
    } else {
      if (/\/src\/starship\.js(\?|$)/.test(params.request.url)) allowedStarshipHits++;
      cdp.send('Fetch.continueRequest', { requestId: params.requestId }).catch(() => {});
    }
  });
  try {
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*src/starship.js*', requestStage: 'Request' }] });
    await ev(`window.__lilac.goTo('starship')`);
    // Wait for the failed import to unwind the fade and unfreeze controls.
    await waitFor('!window.__lilac.fading && !window.__lilac.controls.frozen', 'fade to unwind after rejected import');
    const afterFail = await ev(`(() => {
      const { controls, starship, post, ui } = window.__lilac;
      return {
        x: controls.pos.x, y: controls.pos.y, z: controls.pos.z,
        zone: controls.zone,
        starship: Boolean(starship),
        uFade: post.uniforms.uFade.value,
        flash: ui.hintEl?.textContent || ui.statusEl?.textContent || '',
        faultHidden: Boolean(document.getElementById('fault')?.hidden),
      };
    })()`);
    check('lifecycle: rejected optional-module import keeps location, unwinds fade, and surfaces failure',
      !bayBeforeFail.starship
      && failedStarshipHits === 1
      && !afterFail.starship
      && Math.hypot(afterFail.x - bayBeforeFail.x, afterFail.y - bayBeforeFail.y, afterFail.z - bayBeforeFail.z) < 0.5
      && afterFail.y < 100
      && afterFail.uFade === 0
      && /failed|try again/i.test(afterFail.flash)
      && afterFail.faultHidden,
      JSON.stringify({ bayBeforeFail, failedStarshipHits, afterFail }));

    // Let the destination finish loading, then drive the fade in simulation steps.
    await ev(`window.__lilac.goTo('starship')`);
    await waitFor('Boolean(window.__lilac.starship)', 'Shearwater assets after retry', loadMs);
    const afterRetry = await ev(`(() => {
      const l = window.__lilac;
      for (let i = 0; i < 120 && l.fading; i++) l.tickWorld(1 / 30);
      return {
        y: l.controls.pos.y,
        zone: l.controls.zone,
        starship: Boolean(l.starship),
        fading: l.fading,
        faultHidden: Boolean(document.getElementById('fault')?.hidden),
      };
    })()`);
    check('lifecycle: retrying transit after transient import failure succeeds',
      allowedStarshipHits >= 1
      && afterRetry.starship
      && !afterRetry.fading
      && afterRetry.y > 2000
      && afterRetry.zone === 'concourse'
      && afterRetry.faultHidden,
      JSON.stringify({ allowedStarshipHits, afterRetry }));
  } finally {
    interceptTransient = false;
    await cdp.send('Fetch.disable').catch(() => {});
    if (pageErrors) {
      for (let i = pageErrors.length - 1; i >= errorsBeforeTransient; i--) {
        if (/starship\.js/.test(pageErrors[i])) pageErrors.splice(i, 1);
      }
    }
  }

  // 8. Fresh expedition on initial load resets a saved cinematic/gaze mode to walk and persists it (issue #513).
  await ev(`(() => {
    localStorage.removeItem(${JSON.stringify(SAVE_KEY)});
    localStorage.removeItem(${JSON.stringify(CODEX_KEY)});
    localStorage.removeItem(${JSON.stringify(CODEX_BACKUP_KEY)});
    localStorage.setItem(${JSON.stringify(SETTINGS_KEY)}, JSON.stringify({ mode: 'cinematic' }));
  })()`);
  const withoutOpening = new URL(baseUrl);
  withoutOpening.searchParams.set('intro', '0');
  await boot(withoutOpening.href);
  await click('titleNew');
  await waitFor('!window.__lilac.menu.titleOpen', 'New expedition after saved cinematic mode', loadMs);
  const freshModeState = await ev(`(() => ({
    controlMode: window.__lilac.controls.mode,
    settingMode: window.__lilac.settings.mode,
    uiMode: document.getElementById('mode')?.value ?? null,
    storedMode: JSON.parse(localStorage.getItem(${JSON.stringify(SETTINGS_KEY)}) || '{}').mode ?? null,
  }))()`);
  check(
    'lifecycle: New expedition on initial load starts in walk mode and persists walk even when cinematic was saved',
    freshModeState.controlMode === 'walk'
      && freshModeState.settingMode === 'walk'
      && freshModeState.uiMode === 'walk'
      && freshModeState.storedMode === 'walk',
    JSON.stringify(freshModeState),
  );
  }

  return checks;
}
