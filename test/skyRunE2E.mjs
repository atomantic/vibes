// Sky Run browser checks, run by test/speedrun.mjs inside its headless Chrome.
// Covers the runtime the pure-simulation test (test/flight.mjs) cannot reach:
// the course picker, #/sky routing, every twist's scenery kit and HUD gauge,
// and the finish -> personal-best -> ghost lifecycle. Time is bounded by
// simulation steps (skyRun.fly), never by wall-clock waits.
import { COURSES, TWISTS, courseSlug } from '../src/flight.js';

// Twist key -> the label its HUD gauge shows in the shared #twistGauge slot,
// for the twists that have a gauge.
const GAUGES = { gale: 'WIND', reversal: 'REVERSED', downdraft: 'SINKING', prismLock: 'KEYSTONE', phaseShift: 'PHASE' };
for (const k of ['thermal', 'drain', 'heat', 'crescendo', 'swell', 'gyre', 'stall', 'snag', 'knot', 'spark', 'dive', 'weight', 'latch', 'beat', 'spring', 'siphon', 'bloom', 'ledger', 'slipstream', 'polarity', 'gravity', 'prism', 'aether', 'resonance', 'aperture', 'carve', 'overburn']) GAUGES[k] = k.toUpperCase();

// One representative course per twist: the first course that carries it.
const twistCourses = Object.keys(TWISTS).map((twist) => ({
  twist,
  index: COURSES.findIndex((c) => (c.twist ?? 'classic') === twist),
  kit: TWISTS[twist].kit,
}));

export async function runSkyRunE2E({ cdp, baseUrl, pageErrors }) {
  const checks = [];
  const check = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail });
  const ev = async (expression) => {
    const res = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    return res.result?.value;
  };
  const errorsBefore = pageErrors.length;
  const t0 = Date.now();

  // A fresh load with the title forced open, so the arcade is constructed the way a player reaches it.
  const open = async (hash, query) => {
    const nav = await cdp.send('Page.navigate', { url: `${baseUrl}/?debug=1&title=1&autoquality=0&nomsaa=1&renderscale=0.5${query ?? ''}${hash}` });
    if (nav.errorText) throw new Error(`Sky Run navigation failed: ${nav.errorText}`);
    const start = Date.now();
    while (Date.now() - start < 120000) {
      if (await ev('Boolean(window.__lilac?.skyRun)').catch(() => false)) return;
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error('Sky Run did not construct within 120s');
  };

  // 1. Picker and course cards (lazy viewport previews).
  await open('#/sky');
  const picker = await ev(`(async () => {
    const sr = window.__lilac.skyRun;
    const panel = sr.panel;
    const cards = [...document.querySelectorAll('#courses .course-card')];
    const isPainted = (c) => {
      const cv = c.querySelector('canvas'), d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
      const seen = new Set();
      for (let i = 0; i < d.length && seen.size < 8; i += 4 * 97) seen.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
      return seen.size >= 8;
    };
    const nextFrames = async (n = 3) => {
      for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r));
    };
    await nextFrames(4);
    const panelRect = panel.getBoundingClientRect();
    const inViewCards = cards.filter((c) => {
      const r = c.getBoundingClientRect();
      return r.bottom > panelRect.top && r.top < panelRect.bottom;
    });
    const inViewPainted = inViewCards.filter(isPainted).length;
    const paintedOnOpen = cards.filter(isPainted).length;
    // Scroll down through the grid so remaining cards enter the viewport and paint.
    const maxScroll = Math.max(0, panel.scrollHeight - panel.clientHeight);
    const step = Math.max(200, Math.floor(panel.clientHeight * 0.8));
    for (let y = 0; y <= maxScroll + step; y += step) {
      panel.scrollTop = Math.min(y, maxScroll);
      await nextFrames(3);
    }
    panel.scrollTop = 0;
    await nextFrames(2);
    const paintedAfterScroll = cards.filter(isPainted).length;
    return {
      mode: sr.mode, hash: location.hash, flightHidden: document.getElementById('flight').hidden,
      cards: cards.length, visible: cards.filter((c) => !c.hidden).length,
      inViewCount: inViewCards.length, inViewPainted, paintedOnOpen, paintedAfterScroll,
    };
  })()`);
  check('Sky Run: #/sky opens the picker', picker.mode === 'select' && !picker.flightHidden && picker.hash === '#/sky', `mode=${picker.mode}`);
  check(`Sky Run: ${COURSES.length} course cards render`, picker.cards === COURSES.length && picker.visible === COURSES.length, `${picker.cards} cards`);
  check('Sky Run: visible card previews paint lazily on open while off-screen cards defer',
    picker.inViewCount > 0 && picker.inViewPainted === picker.inViewCount && picker.paintedOnOpen < COURSES.length,
    `inView=${picker.inViewPainted}/${picker.inViewCount}, open=${picker.paintedOnOpen}/${COURSES.length}`);
  check('Sky Run: scrolling paints every remaining card preview', picker.paintedAfterScroll === COURSES.length, `${picker.paintedAfterScroll}/${COURSES.length}`);

  // The picker covers the title screen, so trusted Tab presses wrap inside it (issue #165).
  const tab = async (shift) => {
    const base = { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9, modifiers: shift ? 8 : 0 };
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    return ev(`(() => { const a = document.activeElement; return { inFlight: document.getElementById('flight').contains(a), el: a.id || a.className }; })()`);
  };
  const [firstEl, lastEl] = await ev(`import('/src/focusTrap.js').then((m) => {
    const f = m.focusableIn(document.getElementById('flight'));
    f[f.length - 1].focus();
    return [f[0], f[f.length - 1]].map((e) => e.id || e.className);
  })`);
  const fwd = await tab(false);
  const back = await tab(true);
  check('Sky Run: Tab wraps inside the picker without reaching the title or world',
    fwd.inFlight && back.inFlight && fwd.el === firstEl && back.el === lastEl, `${firstEl}..${lastEl}: ${fwd.el}, ${back.el}`);

  // 2. Filters apply, persist, and clear.
  const filters = await ev(`(() => {
    const sr = window.__lilac.skyRun;
    const shown = () => sr.cards.filter((c) => !c.card.hidden).length;
    const chip = (label, value) => [...document.querySelectorAll('#filters .chip[data-value]')]
      .find((b) => b.parentElement.classList.contains('filter-row') && b.parentElement.getAttribute('aria-label') === label && b.dataset.value === value);
    const hasDrawer = Boolean(document.getElementById('styleDrawer'));
    const styleChips = [...document.querySelectorAll('#filters .filter-row[aria-label="Style"] .chip[data-value]')].map((b) => b.dataset.value);
    const medalChip = chip('Progress', 'medal');
    const goldChip = chip('Progress', 'gold');
    const zeroDisabled = medalChip.disabled && medalChip.getAttribute('aria-disabled') === 'true'
      && goldChip.disabled && goldChip.getAttribute('aria-disabled') === 'true';
    medalChip.click();
    const afterZeroClick = shown();
    const noMatchAfterZeroClick = !document.getElementById('noMatch').hidden;

    chip('Difficulty', '0').click();
    const tier = shown(), tierExpect = sr.cards.filter((c) => c.tier === 0).length;
    const status = () => document.getElementById('filterStatus').textContent;
    const tierStatus = status(), chipText = chip('Difficulty', '0').textContent;

    // Defensive #noMatch fallback when an active filter has zero matches (e.g. progress cleared).
    sr.filters.progress = 'medal';
    sr.applyFilters();
    const none = shown(), noMatch = !document.getElementById('noMatch').hidden, noneStatus = status();

    const semantics = [...document.querySelectorAll('#courses > li')].length === sr.cards.length
      && sr.cards.every((c) => c.item.parentElement.id === 'courses' && c.card.parentElement === c.item && !c.card.hasAttribute('role'));
    document.getElementById('clearFilters').click();
    const cleared = shown(), storedAfterClear = localStorage.getItem('solistation-kite-filters');

    chip('Style', 'specialty').click();
    const specialty = shown(), specialtyStatus = status();
    const specialtyBadges = [...document.querySelectorAll('#courses .course-card:not([hidden]) .cc-twist')];
    const badgeColors = new Set(specialtyBadges.map((el) => getComputedStyle(el).backgroundColor));
    document.getElementById('clearFilters').click();

    chip('Style', 'gale').click();
    const style = shown(), styleExpect = sr.cards.filter((c) => c.twist === 'gale').length;
    const stored = JSON.parse(localStorage.getItem('solistation-kite-filters') || 'null');
    document.getElementById('clearFilters').click();
    return {
      hasDrawer, styleChips, zeroDisabled, afterZeroClick, noMatchAfterZeroClick,
      tierStatus, chipText, noneStatus, semantics, tier, tierExpect, none, noMatch,
      cleared, storedAfterClear, specialty, specialtyStatus, badgeColorCount: badgeColors.size,
      style, styleExpect, stored, total: sr.cards.length,
    };
  })()`);
  check('Sky Run: Style row renders 7 inline chips with no drawer',
    !filters.hasDrawer && JSON.stringify(filters.styleChips) === JSON.stringify(['all', 'classic', 'gale', 'drift', 'blackout', 'fumes', 'specialty']),
    `drawer=${filters.hasDrawer}, chips=${filters.styleChips.join(',')}`);
  check('Sky Run: zero-count chips are disabled and cannot click into empty state',
    filters.zeroDisabled && filters.afterZeroClick === filters.total && !filters.noMatchAfterZeroClick,
    `disabled=${filters.zeroDisabled}, shown=${filters.afterZeroClick}/${filters.total}`);
  check('Sky Run: difficulty chip filters cards', filters.tier === filters.tierExpect && filters.tier > 0 && filters.tier < filters.total, `${filters.tier}/${filters.total}`);
  check('Sky Run: filter status announces the count', filters.tierStatus === `Showing ${filters.tier} of ${filters.total} courses` && filters.noneStatus === 'No courses match these filters', `${filters.tierStatus} / ${filters.noneStatus}`);
  check('Sky Run: chip label and count are separated', /\S \d+$/.test(filters.chipText), filters.chipText);
  check('Sky Run: course cards are buttons inside list items', filters.semantics);
  check('Sky Run: empty result shows the defensive no-match notice', filters.none === 0 && filters.noMatch);
  check('Sky Run: Clear filters restores every card and storage', filters.cleared === filters.total && filters.storedAfterClear === null);
  const specialtyCount = Object.values(TWISTS).filter((t) => Boolean(t.group)).length;
  check(`Sky Run: Specialty chip filters all ${specialtyCount} single-course twists with distinct group badge colors`,
    filters.specialty === specialtyCount && filters.specialtyStatus === `Showing ${specialtyCount} of ${filters.total} courses` && filters.badgeColorCount === 4,
    `specialty=${filters.specialty}, status=${filters.specialtyStatus}, badgeColors=${filters.badgeColorCount}`);
  check('Sky Run: style filter persists solistation-kite-filters', filters.style === filters.styleExpect && filters.stored?.twist === 'gale', `${filters.style} gale courses`);

  // 3. Hash routing: direct launch and fallbacks, on the same page like a player pasting links.
  const route = (hash) => ev(`(async () => {
    location.hash = ${JSON.stringify(hash)};
    await new Promise((r) => setTimeout(r, 60));
    const sr = window.__lilac.skyRun;
    return { mode: sr.mode, index: sr.index, hash: location.hash };
  })()`);
  const slug = courseSlug(COURSES[0]);
  const direct = await route(`#/sky/${slug}`);
  check('Sky Run: #/sky/<slug> launches the course', direct.mode === 'race' && direct.index === 0, `${direct.hash} -> ${direct.mode}`);
  await route('#/sky');
  for (const bad of ['#/sky/%', '#/sky/no-such-course']) {
    const r = await route(bad);
    check(`Sky Run: ${bad} falls back to the picker`, r.mode === 'select' && r.hash === '#/sky', `${r.hash} -> ${r.mode}`);
  }

  // 4. Every twist: build the course, fly a few steps, render, and check the HUD gauge.
  const twistRes = await ev(`(() => {
    const sr = window.__lilac.skyRun;
    const GAUGES = ${JSON.stringify(GAUGES)};
    const el = document.getElementById('twistGauge');
    const out = [];
    for (const { twist, index, kit } of ${JSON.stringify(twistCourses)}) {
      const r = { twist, kit, error: null };
      try {
        sr.start(index);
        // Reversal's gauge must stay hidden through the countdown: the controls are not flipped yet.
        r.countdownHidden = twist !== 'reversal' || el.hidden;
        for (let i = 0; i < 12; i++) sr.fly(1 / 60);
        sr.render(1 / 60);
        r.mode = sr.mode;
        r.blocks = sr.track.root.children.length ? sr.track.blocks.length : 0;
        r.label = el.querySelector('small').textContent;
        r.value = el.querySelector('b').textContent;
        // Reversal's gauge shows only while the controls are flipped, which flight toggles each step.
        r.shown = twist === 'reversal' ? el.hidden === !sr.run.inverted : !el.hidden === Boolean(GAUGES[twist]);
        r.expected = GAUGES[twist] ?? null;
      } catch (e) { r.error = String(e?.stack || e); }
      out.push(r);
    }
    sr.show('select');
    return out;
  })()`);
  const gaugeOk = (r) => !r.expected || (r.label === r.expected && (r.twist === 'reversal' || r.value !== ''));
  const bad = twistRes.filter((r) => r.error || r.mode !== 'race' || r.blocks !== 3 || !r.shown || !r.countdownHidden || !gaugeOk(r));
  check(`Sky Run: all ${twistCourses.length} twists build, fly and render`, bad.length === 0,
    bad.length ? bad.map((r) => `${r.twist}: ${r.error?.split('\n')[0] ?? `mode=${r.mode} blocks=${r.blocks} gauge=${r.label}/${r.value} shown=${r.shown} countdownHidden=${r.countdownHidden}`}`).join('; ') : `${twistRes.length} scenery kits, ${Object.keys(GAUGES).length} gauges`);

  // 5. Full lifecycle on course 0: countdown, pause/resume, finish, PB, ghost.
  const life = await ev(`(() => {
    const sr = window.__lilac.skyRun;
    const key = (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true }));
    localStorage.removeItem('solistation-kite-v1-0');
    sr.best[0] = null;
    sr.start(0);
    const out = { countdown: sr.countdown };
    let steps = 0;
    while (sr.countdown > 0 && steps++ < 400) sr.fly(1 / 60);
    out.countdownSteps = steps;
    for (let i = 0; i < 30; i++) sr.fly(1 / 60);
    const before = sr.run.elapsed;
    key('keydown', 'Escape'); key('keyup', 'Escape');
    out.paused = sr.mode === 'paused';
    out.resumeShown = !document.getElementById('resumeRun').hidden;
    sr.fly(1 / 60);
    out.frozen = sr.run.elapsed === before;
    document.getElementById('resumeRun').click();
    out.resumed = sr.mode === 'race';
    steps = 0;
    while (sr.mode === 'race' && steps++ < 60 * 300) sr.fly(1 / 60);
    out.finishSteps = steps;
    out.mode = sr.mode;
    out.summary = document.getElementById('summary').textContent;
    out.title = document.getElementById('raceTitle').textContent;
    out.nextHidden = document.getElementById('nextCourse').hidden;
    out.nextText = document.getElementById('nextCourse').textContent;
    out.panelShown = !sr.panel.hidden && !document.getElementById('medalReport').hidden;
    out.stored = localStorage.getItem('solistation-kite-v1-0');
    out.time = sr.run.time;
    // KeyR restarts from finish mode, and KeyR restarts from paused mode.
    key('keydown', 'KeyR'); key('keyup', 'KeyR');
    out.restartFromFinish = sr.mode === 'race' && sr.index === 0;
    key('keydown', 'Escape'); key('keyup', 'Escape');
    key('keydown', 'KeyR'); key('keyup', 'KeyR');
    out.restartFromPaused = sr.mode === 'race' && sr.index === 0;
    // Return to finish, then verify Change course focuses the next course card, and KeyN launches it.
    sr.show('finish');
    document.getElementById('routes').click();
    out.pickerFocusNext = sr.mode === 'select' && document.activeElement === sr.cards[1].card;
    sr.start(0);
    sr.show('finish');
    key('keydown', 'KeyN'); key('keyup', 'KeyN');
    out.nextFromKeyN = sr.mode === 'race' && sr.index === 1;
    // Replay with the line held right so the pilot leaves the best run's path and the ghost shows.
    sr.start(0);
    out.ghostLoaded = Array.isArray(sr.best[0]?.samples) && sr.best[0].samples.length > 1;
    while (sr.countdown > 0) sr.fly(1 / 60);
    key('keydown', 'ArrowRight');
    for (let i = 0; i < 90; i++) sr.fly(1 / 60);
    out.ghostVisible = sr.ghost.visible;
    key('keyup', 'ArrowRight');
    sr.show('select');
    return out;
  })()`);
  let pb = null;
  try { pb = JSON.parse(life.stored); } catch { /* reported below */ }
  check('Sky Run: countdown elapses before the clock runs', life.countdown > 0 && life.countdownSteps > 1, `${life.countdownSteps} steps`);
  check('Sky Run: Escape pauses and Resume continues', life.paused && life.resumeShown && life.frozen && life.resumed);
  check('Sky Run: flight reaches the finish report',
    life.mode === 'finish' && life.panelShown && /^(New Personal Best|Gold Earned|Silver Earned|Bronze Earned|Course Complete)$/.test(life.title) && /gates cleared/.test(life.summary),
    `${life.finishSteps} steps, title=${life.title}, ${life.summary}`);
  check('Sky Run: finish screen offers next course, KeyR restarts, KeyN advances, and picker focuses next card',
    !life.nextHidden && life.nextText.includes(`Next course: ${COURSES[1].name}`) && life.restartFromFinish && life.restartFromPaused && life.pickerFocusNext && life.nextFromKeyN,
    JSON.stringify({ nextHidden: life.nextHidden, nextText: life.nextText, restartFromFinish: life.restartFromFinish, restartFromPaused: life.restartFromPaused, pickerFocusNext: life.pickerFocusNext, nextFromKeyN: life.nextFromKeyN }));
  check('Sky Run: personal best persists to solistation-kite-v1-0',
    pb && Number.isFinite(pb.time) && pb.time > 0 && Array.isArray(pb.samples) && pb.samples.length > 1 && Math.abs(pb.time - life.time) < 1e-9,
    pb ? `${pb.time.toFixed(2)}s, ${pb.samples.length} samples` : 'missing');
  check('Sky Run: replay activates the ghost from the saved best', life.ghostLoaded && life.ghostVisible);

  // 6. Race keydown guards: pass through Tab, F5, modifier shortcuts, and ignore keys when #fault is visible.
  const keyGuards = await ev(`(() => {
    const sr = window.__lilac.skyRun;
    const fire = (init) => {
      const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    sr.start(0);
    while (sr.countdown > 0) sr.fly(1 / 60);
    for (let i = 0; i < 10; i++) sr.fly(1 / 60);
    const elapsedBefore = sr.run.elapsed;
    const tabPrevented = fire({ code: 'Tab', key: 'Tab' });
    const f5Prevented = fire({ code: 'F5', key: 'F5' });
    const ctrlRPrevented = fire({ code: 'KeyR', key: 'r', ctrlKey: true });
    const metaRPrevented = fire({ code: 'KeyR', key: 'r', metaKey: true });
    const notRestarted = sr.countdown <= 0 && sr.run.elapsed === elapsedBefore && sr.mode === 'race';
    const nonRaceNotRecorded = !sr.keys.has('Tab') && !sr.keys.has('F5') && !sr.keys.has('KeyR');
    const spacePrevented = fire({ code: 'Space', key: ' ' });
    const spaceRecorded = sr.keys.has('Space');
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', bubbles: true }));
    const fault = document.getElementById('fault');
    let faultIgnored = false;
    if (fault) {
      fault.hidden = false;
      try {
        const escPrevented = fire({ code: 'Escape', key: 'Escape' });
        const rightPrevented = fire({ code: 'ArrowRight', key: 'ArrowRight' });
        faultIgnored = !escPrevented && !rightPrevented && sr.mode === 'race' && !sr.keys.has('ArrowRight');
      } finally {
        fault.hidden = true;
      }
    }
    sr.show('select');
    return { tabPrevented, f5Prevented, ctrlRPrevented, metaRPrevented, notRestarted, nonRaceNotRecorded, spacePrevented, spaceRecorded, faultIgnored };
  })()`);
  check('Sky Run: race passes through Tab, F5, and Ctrl/Meta+R without restarting',
    !keyGuards.tabPrevented && !keyGuards.f5Prevented && !keyGuards.ctrlRPrevented && !keyGuards.metaRPrevented
      && keyGuards.notRestarted && keyGuards.nonRaceNotRecorded,
    JSON.stringify(keyGuards));
  check('Sky Run: race still captures active control keys and ignores keys while #fault is shown',
    keyGuards.spacePrevented && keyGuards.spaceRecorded && keyGuards.faultIgnored,
    JSON.stringify(keyGuards));

  // 7. Station-mode explicit focus, shared back-navigation (finish -> select -> title), and #burn pointer CSS.
  const navAndBurnDesktop = await ev(`(() => {
    const sr = window.__lilac.skyRun;
    const key = (code) => window.dispatchEvent(new KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true }));
    let stationExits = 0;
    sr.openFromStation({ locationName: 'Kestrel Bay', onExit: () => { stationExits++; } });
    const selectFocusIsCard = document.activeElement?.classList?.contains('course-card');

    // Start course 0 in station mode, check desktop #burn display:none, pause -> #resumeRun focused -> gamepad A resumes.
    sr.start(0);
    const burnDisplayDesktop = getComputedStyle(document.getElementById('burn')).display;
    while (sr.countdown > 0) sr.fly(1 / 60);
    key('Escape');
    const pauseFocusId = document.activeElement?.id;
    sr.gamepad(0, 0, false, (b) => b === 0, 0);
    const resumedByPadA = sr.mode === 'race' && stationExits === 0;

    // Finish course 0 -> #retry focused -> gamepad A restarts instead of exiting cabinet.
    let steps = 0;
    while (sr.mode === 'race' && steps++ < 60 * 300) sr.fly(1 / 60);
    const finishFocusId = document.activeElement?.id;
    sr.gamepad(0, 0, false, (b) => b === 0, 0);
    const restartedByPadA = sr.mode === 'race' && stationExits === 0;

    // Finish again -> Escape goes to select (not title).
    steps = 0;
    while (sr.mode === 'race' && steps++ < 60 * 300) sr.fly(1 / 60);
    key('Escape');
    const finishEscToSelect = sr.mode === 'select' && stationExits === 0;

    // Escape on select exits to title and calls onExit.
    key('Escape');
    const selectEscToTitle = sr.mode === 'title' && stationExits === 1;

    return {
      selectFocusIsCard,
      burnDisplayDesktop, pauseFocusId, resumedByPadA, finishFocusId,
      restartedByPadA, finishEscToSelect, selectEscToTitle,
    };
  })()`);
  check('Sky Run: station pause focuses #resumeRun and finish focuses #retry (not #arcadeStepAway)',
    navAndBurnDesktop.selectFocusIsCard && navAndBurnDesktop.pauseFocusId === 'resumeRun'
      && navAndBurnDesktop.resumedByPadA && navAndBurnDesktop.finishFocusId === 'retry'
      && navAndBurnDesktop.restartedByPadA,
    JSON.stringify(navAndBurnDesktop));
  check('Sky Run: Escape steps finish -> select -> title cleanly',
    navAndBurnDesktop.finishEscToSelect && navAndBurnDesktop.selectEscToTitle,
    JSON.stringify(navAndBurnDesktop));
  check('Sky Run: desktop fine-pointer viewport hides #burn',
    navAndBurnDesktop.burnDisplayDesktop === 'none',
    `display=${navAndBurnDesktop.burnDisplayDesktop}`);

  // Emulate a coarse-pointer touch viewport and verify #burn renders at 76x76px and activates boost on pointer hold.
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 1, mobile: true });
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const burnCoarse = await ev(`(() => {
    const sr = window.__lilac.skyRun;
    sr.start(0);
    while (sr.countdown > 0) sr.fly(1 / 60);
    const burn = document.getElementById('burn');
    const style = getComputedStyle(burn);
    const rect = burn.getBoundingClientRect();
    const flight = document.getElementById('flight');
    const origCapture = flight.setPointerCapture.bind(flight);
    flight.setPointerCapture = () => {};
    burn.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 7, bubbles: true }));
    const burnActive = sr.burn === 7;
    flight.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: 7, bubbles: true }));
    const burnReleased = sr.burn === null;
    flight.setPointerCapture = origCapture;
    sr.show('select');
    return { display: style.display, width: Math.round(rect.width), height: Math.round(rect.height), burnActive, burnReleased };
  })()`);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await cdp.send('Emulation.clearDeviceMetricsOverride');
  check('Sky Run: coarse-pointer viewport shows 76x76px #burn and activates boost on pointer hold',
    burnCoarse.display !== 'none' && burnCoarse.width === 76 && burnCoarse.height === 76
      && burnCoarse.burnActive && burnCoarse.burnReleased,
    JSON.stringify(burnCoarse));

  // 8. Twist tip lower HUD pill timing, Pause rule display, and picker rule strip.
  const twistRules = await ev(`(() => {
    const sr = window.__lilac.skyRun;
    const tipEl = document.getElementById('twistTip');
    const reportEl = document.getElementById('reportTwist');
    const pickerRuleEl = document.getElementById('pickerRule');
    const slipIdx = sr.cards.findIndex((c) => c.twist === 'slipstream');
    const classicIdx = sr.cards.findIndex((c) => c.twist === 'classic');

    // Picker: focusing a non-classic card shows its full blurb in #pickerRule.
    sr.show('select');
    sr.cards[slipIdx].card.focus();
    const cardRuleText = pickerRuleEl.textContent;
    const cardRuleVisible = !pickerRuleEl.hidden;

    // Picker: choosing a Style filter updates #pickerRule even without card focus.
    const galeChip = document.querySelector('#filters [aria-label="Style"] .chip[data-value="gale"]');
    galeChip.click();
    const filterRuleText = pickerRuleEl.textContent;
    document.getElementById('clearFilters').click();

    // Classic course leaves #twistTip empty and hides #reportTwist on Pause.
    sr.start(classicIdx);
    const classicTip = tipEl.textContent;
    sr.pause();
    const classicReportHidden = reportEl.hidden;

    // Non-classic course shows twist.tip during countdown, clears after 0.5s, and shows full blurb on Pause.
    sr.start(slipIdx);
    const launchTip = tipEl.textContent;
    while (sr.countdown > 0) sr.fly(1 / 60);
    for (let i = 0; i < 18; i++) sr.fly(1 / 60); // ~0.3s elapsed
    const tipAt03 = tipEl.textContent;
    for (let i = 0; i < 20; i++) sr.fly(1 / 60); // >0.5s elapsed
    const tipAfter05 = tipEl.textContent;
    sr.pause();
    const pauseReportVisible = !reportEl.hidden;
    const pauseReportText = reportEl.textContent;
    sr.show('select');
    return {
      cardRuleVisible, cardRuleText, filterRuleText,
      classicTip, classicReportHidden,
      launchTip, tipAt03, tipAfter05,
      pauseReportVisible, pauseReportText,
    };
  })()`);
  check('Sky Run: picker rule strip displays full blurb on card focus and Style filter',
    twistRules.cardRuleVisible
      && twistRules.cardRuleText.includes(TWISTS.slipstream.name)
      && twistRules.cardRuleText.includes(TWISTS.slipstream.blurb)
      && twistRules.filterRuleText.includes(TWISTS.gale.blurb),
    JSON.stringify({ card: twistRules.cardRuleText.slice(0, 60), filter: twistRules.filterRuleText.slice(0, 60) }));
  check('Sky Run: #twistTip shows concise tip at launch, clears after 0.5s, and stays empty on Classic',
    twistRules.classicTip === ''
      && twistRules.launchTip === TWISTS.slipstream.tip
      && twistRules.tipAt03 === TWISTS.slipstream.tip
      && twistRules.tipAfter05 === '',
    JSON.stringify({ classicTip: twistRules.classicTip, launchTip: twistRules.launchTip, tipAfter05: twistRules.tipAfter05 }));
  check('Sky Run: Pause report displays active twist badge and full blurb for non-classic courses',
    twistRules.classicReportHidden
      && twistRules.pauseReportVisible
      && twistRules.pauseReportText.includes(TWISTS.slipstream.name)
      && twistRules.pauseReportText.includes(TWISTS.slipstream.blurb),
    twistRules.pauseReportText.slice(0, 80));

  // 9. Reverse keyboard/gamepad navigation keeps every focused course card clear of sticky #pickerRule.
  const reverseNavReports = [];
  for (const vp of [
    { name: '390x844', width: 390, height: 844 },
    { name: '844x390', width: 844, height: 390 },
    { name: '568x320', width: 568, height: 320 },
  ]) {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: vp.width, height: vp.height, deviceScaleFactor: 2, mobile: true,
    });
    const res = await ev(`(() => {
      const sr = window.__lilac.skyRun;
      const panel = sr.panel;
      const ruleEl = document.getElementById('pickerRule');
      sr.show('select');
      if (!document.getElementById('clearFilters').hidden) document.getElementById('clearFilters').click();
      const total = sr.cards.length;
      const measure = (label) => {
        const el = document.activeElement;
        const c = el.getBoundingClientRect();
        const r = ruleEl.getBoundingClientRect();
        const p = panel.getBoundingClientRect();
        const overlapY = ruleEl.hidden ? 0 : Math.max(0, Math.min(c.bottom, r.bottom) - Math.max(c.top, r.top));
        const occludedPct = c.height > 0 ? (overlapY / c.height) * 100 : 0;
        const clippedTop = c.top < p.top - 1;
        return { label, occludedPct, clippedTop, cardTop: Math.round(c.top), ruleBottom: Math.round(r.bottom) };
      };
      // Walk all 65 cards in reverse via focusStep(-1).
      sr.cards[total - 1].card.focus();
      let stepVisited = 1;
      let worst = measure(sr.cards[total - 1].course.name);
      let occludedCount = worst.occludedPct > 0 ? 1 : 0;
      let clippedCount = worst.clippedTop ? 1 : 0;
      for (let idx = total - 2; idx >= 0; idx--) {
        sr.focusStep(-1);
        const m = measure(sr.cards[idx].course.name);
        if (document.activeElement === sr.cards[idx].card) stepVisited++;
        if (m.occludedPct > 0) occludedCount++;
        if (m.clippedTop) clippedCount++;
        if (m.occludedPct > worst.occludedPct) worst = m;
      }
      // Walk up every column from the bottom using ArrowUp keydown events.
      const upSeen = new Set();
      for (const startIdx of [total - 1, total - 2, total - 3]) {
        sr.cards[startIdx].card.focus();
        upSeen.add(sr.cards[startIdx].card);
        for (let i = 0; i < total; i++) {
          window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowUp', bubbles: true }));
          const active = document.activeElement;
          if (!active?.classList?.contains('course-card')) break;
          upSeen.add(active);
          const m = measure('up:' + active.textContent.slice(0, 24));
          if (m.occludedPct > 0) occludedCount++;
          if (m.clippedTop) clippedCount++;
          if (m.occludedPct > worst.occludedPct) worst = m;
        }
      }
      return { total, stepVisited, upVisited: upSeen.size, occludedCount, clippedCount, worst };
    })()`);
    // Also verify native browser Shift+Tab reverse focus at each viewport.
    await ev(`(() => {
      const sr = window.__lilac.skyRun;
      sr.cards[sr.cards.length - 1].card.focus();
    })()`);
    let shiftTabVisited = 0;
    let shiftTabOccluded = 0;
    for (let i = 0; i < 16; i++) {
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 });
      const st = await ev(`(() => {
        const el = document.activeElement;
        const ruleEl = document.getElementById('pickerRule');
        if (!el?.classList?.contains('course-card')) return { isCard: false, ov: 0 };
        if (ruleEl.hidden) return { isCard: true, ov: 0 };
        const c = el.getBoundingClientRect();
        const r = ruleEl.getBoundingClientRect();
        return { isCard: true, ov: Math.max(0, Math.min(c.bottom, r.bottom) - Math.max(c.top, r.top)) };
      })()`);
      if (st.isCard) shiftTabVisited++;
      if (st.ov > 0) shiftTabOccluded++;
    }
    reverseNavReports.push({ vp: vp.name, ...res, shiftTabVisited, shiftTabOccluded });
  }
  await cdp.send('Emulation.clearDeviceMetricsOverride');
  for (const r of reverseNavReports) {
    check(`Sky Run: reverse keyboard navigation at ${r.vp} keeps all focused cards clear of sticky #pickerRule`,
      r.stepVisited === r.total && r.upVisited === r.total && r.shiftTabVisited === 16
        && r.occludedCount === 0 && r.clippedCount === 0 && r.shiftTabOccluded === 0,
      JSON.stringify(r));
  }

  check('Sky Run: no page errors while exercising the arcade', pageErrors.length === errorsBefore, pageErrors.slice(errorsBefore).join(' | '));
  return { checks, elapsedMs: Date.now() - t0 };
}
