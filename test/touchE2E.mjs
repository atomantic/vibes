// Touch play on a phone held sideways: stick, look, tap and the on-screen buttons, driven
// with real CDP touch input. Run by test/speedrun.mjs inside its headless Chrome.
const WIDTH = 844, HEIGHT = 390;
const DT = 1 / 30;
const TAP_SETTLE_MS = 400;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function runTouch(cdp, baseUrl, { loadMs = 120000 } = {}) {
  const checks = [];
  let T = Date.now();
  const check = (name, ok, detail = '') => (console.log('t', Date.now() - T, name), T = Date.now(), checks.push({ name: `touch: ${name}`, ok: Boolean(ok), detail: ok ? '' : String(detail) }));
  const ev = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  };
  // Runs `body` in the page with the debug hooks as `a`.
  const game = (body) => ev(`(() => { const a = window.__lilac; ${body} })()`);
  // Runs one real frame: what follows the render (markers, the ACTION button) is drawn there.
  const frame = () => game(`window.__frame();`);
  const tick = (steps) => game(`for (let i = 0; i < ${steps}; i++) a.tickWorld(${DT});`);
  // Steps the world until `condition` holds, bounded by simulation steps, not by the clock.
  const until = (condition, steps = 90) => game(`const ok = () => Boolean(${condition});
    for (let i = 0; i < ${steps} && !ok(); i++) a.tickWorld(${DT});
    return ok();`);

  // --- fingers. Every start and move names the fingers that changed; an end names the ones lifted.
  const fingers = new Map();
  const touch = (type, points, extra = {}) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points, ...extra });
  const press = async (id, x, y) => {
    fingers.set(id, { id, x, y });
    await touch('touchStart', [...fingers.values()]);
  };
  const drag = async (id, x, y, steps = 4) => {
    const from = { ...fingers.get(id) };
    for (let i = 1; i <= steps; i++) {
      fingers.set(id, { id, x: from.x + (x - from.x) * i / steps, y: from.y + (y - from.y) * i / steps });
      await touch('touchMove', [...fingers.values()]);
    }
  };
  let lifted = 0; // when a finger last left the screen
  const lift = async (id) => {
    const point = fingers.get(id);
    fingers.delete(id);
    await touch('touchEnd', fingers.size ? [point] : []);
    lifted = Date.now();
  };
  // Explicit timestamps keep a tap a tap however slowly the software renderer answers.
  // Chrome on the CI runner sometimes raises no click for a tap that lands within
  // milliseconds of the last finger lifting, faster than a hand can, so let that settle.
  const tap = async ({ x, y }) => {
    await sleep(lifted + TAP_SETTLE_MS - Date.now());
    const timestamp = Date.now() / 1000;
    await touch('touchStart', [{ id: 9, x, y }], { timestamp });
    await touch('touchEnd', [], { timestamp: timestamp + 0.06 });
    lifted = Date.now();
  };
  // The middle of a button found by id and current label, once it is the thing under a finger there.
  const button = async (id, labels) => {
    const spot = await game(`const b = document.getElementById(${JSON.stringify(id)});
      if (!b || b.hidden || !${JSON.stringify(labels)}.includes(b.textContent.trim())) return null;
      const r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      return b.contains(document.elementFromPoint(x, y)) ? { x, y } : null;`);
    if (!spot) {
      const seen = await game(`const b = document.getElementById(${JSON.stringify(id)}); return { hidden: b?.hidden, label: b?.textContent.trim() };`);
      throw new Error(`no ${labels.join('/')} button at #${id}: ${JSON.stringify(seen)}`);
    }
    return spot;
  };
  const player = () => game(`const c = a.controls; return { x: c.pos.x, y: c.pos.y, z: c.pos.z, yaw: c.yaw, pitch: c.pitch, mode: c.mode };`);
  const gap = (p, q) => Math.hypot(q.x - p.x, q.z - p.z);
  const turned = (p, q) => Math.abs(Math.atan2(Math.sin(q.yaw - p.yaw), Math.cos(q.yaw - p.yaw)));
  // Stands the player `back` metres short of a spot on the ground, looking at it.
  const standBefore = (spot, back, pitch) => game(`const s = ${spot}, c = a.controls;
    const x = s.x, z = s.z + ${back};
    c.teleport(new a.THREE.Vector3(x, c.floorAt(x, z, { vehicle: true, near: s.y }) ?? s.y, z), 0, ${pitch});`);

  let script = null;
  try {
    // A software-rendered frame takes seconds, so once loaded the page draws only when asked.
    ({ identifier: script } = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `{
      const raf = window.requestAnimationFrame.bind(window), held = [];
      // Holds as soon as the loading screen is done, before the world queues another frame.
      const loaded = () => Boolean(window.__lilac) && (document.getElementById('loading')?.classList.contains('done') ?? true);
      window.requestAnimationFrame = (cb) => loaded() ? held.push(cb) : raf(cb);
      window.__frame = () => { for (const cb of held.splice(0)) cb(performance.now()); };
      // Until the frame asked for during loading has run, __frame has no game loop to run.
      window.__holdsLoop = () => held.some((cb) => cb.name === 'loop');
    }` }));
    // The page reads `pointer: coarse` as it loads, so the device comes first.
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: true });
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await ev('if (location.protocol.startsWith("http")) localStorage.clear()');
    const nav = await cdp.send('Page.navigate', { url: baseUrl });
    if (nav.errorText) throw new Error(`touch navigation failed: ${nav.errorText}`);
    const start = Date.now();
    while (!(await ev('Boolean(window.__lilac?.controls) && (document.getElementById("loading")?.classList.contains("done") ?? true) && window.__holdsLoop()').catch(() => false))) {
      if (Date.now() - start > loadMs) throw new Error('touch: the page did not load');
      await sleep(100);
    }
    check('the page plays as a touch device', await game('return a.controls.isTouch && !a.ui.hasOpenModal();'));

    await ev(`document.getElementById('pauseBtn').click();`);
    check('Pause menu exposes five canonical Expedition launchers on touch', await ev(`(() => {
      const ids = ['pauseMap', 'pausePack', 'pauseCodex', 'pauseSettings', 'pauseSynth'];
      return ids.every((id) => Boolean(document.getElementById(id)))
        && !document.getElementById('pauseSkills')
        && !document.getElementById('pauseGalaxy');
    })()`));
    for (const [width, height, mobile] of [
      [360, 640, true], [390, 844, true], [WIDTH, HEIGHT, true],
      [1024, 768, false], [1280, 720, false],
    ]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: mobile, maxTouchPoints: 5 });
      const layout = await ev(`(() => {
        const ctl = document.getElementById('pauseControls');
        const btn = document.getElementById('pauseControlsBtn');
        if (btn && getComputedStyle(btn).display !== 'none') btn.click();
        const rows = ctl ? ctl.querySelectorAll('tbody tr').length : 0;
        const overflow = ctl ? ctl.scrollWidth - ctl.clientWidth : 0;
        const back = document.getElementById('pauseControlsBack');
        if (back && document.getElementById('pauseMenu').classList.contains('show-controls')) back.click();
        return { rows, overflow };
      })()`);
      check(`Pause Controls fits at ${width}×${height}`, layout.rows > 0 && layout.overflow <= 2, JSON.stringify(layout));
    }
    await ev("document.getElementById('pauseResume').click()");
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: true });
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });

    // A touch player in the starting Bay must be able to reach free play before
    // the contextual calibration mission or the physical Survey Lab is available.
    const synthAccess = await game(`
      document.getElementById('pauseBtn').click();
      document.getElementById('pauseSynth').click();
      const opened = !a.ui.synthModal.hidden && !a.menu.pauseOpen;
      const freePlay = Boolean(document.getElementById('synthCalibrateBtn')) && a.controls.zone !== 'surveyLab';
      document.getElementById('synthClose').click();
      // Universal access must not depend on the current mission or calibration.
      const original = a.codex.synthCalibrated;
      a.codex.synthCalibrated = true;
      document.getElementById('pauseBtn').click();
      document.getElementById('pauseSynth').click();
      const reopened = !a.ui.synthModal.hidden;
      document.getElementById('synthClose').click();
      a.codex.synthCalibrated = original;
      return {opened, freePlay, reopened};`);
    check('Pause opens the Crystal Synth anywhere on touch, before and after calibration',
      synthAccess.opened && synthAccess.freePlay && synthAccess.reopened, JSON.stringify(synthAccess));

    // The Xbox-accessible Hub footer remains the route to Pause and Maps.
    const hubRoute = await game(`
      a.ui.openHub('settings');
      document.getElementById('hubPauseMenuBtn').click();
      const pause = a.menu.pauseOpen;
      document.getElementById('pauseMap').click();
      const map = !a.ui.mapModal.hidden && a.ui.mapMode === 'surface';
      a.ui.setMapMode('galaxy', {focusContent:true});
      return {pause,map};`);
    check('Hub footer leads to Pause and the canonical Maps modal', hubRoute.pause && hubRoute.map, JSON.stringify(hubRoute));
    await ev('window.__lilac.ensureGalaxyMap().then(() => true)');
    for (const [width,height] of [[844,390],[1024,600],[1280,720]]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {width,height,deviceScaleFactor:1,mobile:false});
      const scroll = await game(`
        a.ui.handlers.onGalaxyOpen();
        const root=a.ui.mapModal, pane=document.getElementById('mapPaneGalaxy');
        root.scrollTop=0; pane.scrollTop=0;
        const paneOwns=pane.scrollHeight>pane.clientHeight, rootOwns=root.scrollHeight>root.clientHeight;
        for(let i=0;i<10;i++) a.gamepad._modal(()=>false,0,0,1,1/30);
        return {paneOwns,rootOwns,paneTop:pane.scrollTop,rootTop:root.scrollTop};`);
      check(`right stick scrolls the visible Galaxy scroll owner at ${width}×${height}`,
        (scroll.paneOwns && scroll.paneTop>0) || (scroll.rootOwns && scroll.rootTop>0), JSON.stringify(scroll));
    }
    await game('a.ui.toggleMap(false);');
    await cdp.send('Emulation.setDeviceMetricsOverride', {width:WIDTH,height:HEIGHT,deviceScaleFactor:1,mobile:true});
    await cdp.send('Emulation.setTouchEmulationEnabled', {enabled:true,maxTouchPoints:5});

    // The blaster locker stands in open ground: room to walk, and a thing to use.
    await ev('window.__lilac.ensureExterior().then(() => true)');
    const locker = `a.gear.caches.find((c) => c.id === 'blaster')`;
    await standBefore(locker, 14, 0);
    await tick(20);

    // --- the stick
    const before = await player();
    await press(1, 150, 270);
    await drag(1, 150, 222);
    await tick(30);
    const walking = await player();
    const ahead = -(walking.x - before.x) * Math.sin(before.yaw) - (walking.z - before.z) * Math.cos(before.yaw);
    check('pushing the stick forward walks forward', ahead > 1, `${ahead.toFixed(2)} m ahead`);

    // --- the right thumb, while the left holds the stick
    await press(2, 600, 150);
    await drag(2, 660, 150);
    await tick(10);
    const looked = await player();
    check('a right-thumb drag turns the view', turned(walking, looked) > 0.15, `${turned(walking, looked).toFixed(3)} rad`);
    check('the stick keeps walking through the look', gap(walking, looked) > 0.3, `${gap(walking, looked).toFixed(2)} m`);
    await lift(2);
    await lift(1);
    await tick(45);
    const stopped = await player();
    await tick(30);
    const drift = gap(stopped, await player());
    check('releasing the stick stops the player', drift < 0.05, `${drift.toFixed(3)} m`);

    // --- a tap on a marker turns to it
    await standBefore(locker, 14, 0);
    await tick(20);
    // The marker must be in view and well to one side, so the turn can be measured.
    const marker = await game(`const c = a.controls, home = c.yaw;
      for (const off of [0, 0.6, -0.6, 1.2, -1.2, 1.8, -1.8, 2.4, -2.4, Math.PI]) {
        // The guide is worked out here: a frame only does it after enough time on the clock.
        c.yaw = home + off; a.tickWorld(${DT}); a.updateGoal(); window.__frame();
        for (const el of document.querySelectorAll('.nav-marker:not([hidden]):not(.edge)')) {
          const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
          if (Math.abs(x - innerWidth / 2) > 130 && document.elementFromPoint(x, y) === a.renderer.domElement) return { x, y };
        }
      }
      c.yaw = home; a.tickWorld(${DT}); window.__frame();
      return { none: { modal: a.ui.hasOpenModal(), photo: a.ui.photoMode, mode: c.mode, size: [innerWidth, innerHeight],
        markers: [...document.querySelectorAll('.nav-marker')].map((el) => {
          const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);
          return [el.textContent, el.hidden, el.className, Math.round(x), Math.round(y), hit?.id || hit?.className || hit?.tagName];
        }) } };`);
    if (marker.none) throw new Error(`no marker in view to tap: ${JSON.stringify(marker.none)}`);
    const unturned = await player();
    await tap(marker);
    const facing = await until('a.controls.facing === null', 0) === false;
    await tick(45);
    const faced = await player();
    check('a tap on a visible marker turns the view towards it', facing && turned(unturned, faced) > 0.15,
      `facing ${facing}, turned ${turned(unturned, faced).toFixed(3)} rad`);

    // --- a tap on a thing in reach uses it
    await standBefore(locker, 2.6, -0.3);
    await tick(20);
    const thing = await game(`const c = ${locker};
      const v = new a.THREE.Vector3(c.x, c.y + c.h / 2, c.z).project(a.camera);
      return { x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight, open: c.isOpen };`);
    await tap(thing);
    check('a tap on a thing in reach interacts with it', !thing.open && await until(`${locker}.isOpen`, 15), JSON.stringify(thing));

    // --- JUMP
    await tick(30);
    const jump = await button('jumpBtn', ['JUMP']);
    const grounded = await player();
    await press(1, jump.x, jump.y);
    const airborne = await until(`!a.controls.grounded && a.controls.pos.y > ${grounded.y + 0.2}`, 20);
    await lift(1);
    check('JUMP leaves the ground', airborne, JSON.stringify(await player()));
    await until('a.controls.grounded', 120);
    const safePose = await player();

    // --- Power Slide latch, Slide-Jump, and second-tap cancel via #slamBtn
    await standBefore(locker, 16, 0);
    await tick(10);
    await frame();
    const slamBtn = await button('slamBtn', ['SLIDE']);
    await press(1, 150, 270);
    await drag(1, 150, 190);
    await tick(15);
    await press(2, slamBtn.x, slamBtn.y);
    await lift(2);
    await tick(8);
    const slidingState = await game(`return { sliding: a.controls.sliding, latched: a.controls.touchSlideActive, eyeOffset: a.controls.eyeOffset };`);
    check('tapping SLIDE latches Power Slide across frames', slidingState.sliding && slidingState.latched && slidingState.eyeOffset < -0.2, JSON.stringify(slidingState));
    await press(2, jump.x, jump.y);
    await lift(2);
    await tick(2);
    const slideJumpState = await game(`return { grounded: a.controls.grounded, vy: a.controls.vy, sliding: a.controls.sliding, latched: a.controls.touchSlideActive };`);
    check('tapping JUMP during latched slide executes Slide-Jump', !slideJumpState.grounded && slideJumpState.vy > 4.5 && !slideJumpState.sliding && !slideJumpState.latched, JSON.stringify(slideJumpState));
    await lift(1);
    await until('a.controls.grounded', 120);

    // Second tap on SLIDE cancels an active latched slide
    await standBefore(locker, 16, 0);
    await tick(10);
    await press(1, 150, 270);
    await drag(1, 150, 190);
    await tick(15);
    await press(2, slamBtn.x, slamBtn.y);
    await lift(2);
    await tick(4);
    const startedCancel = await game(`return a.controls.sliding && a.controls.touchSlideActive;`);
    await press(2, slamBtn.x, slamBtn.y);
    await lift(2);
    await tick(2);
    const cancelled = await game(`return !a.controls.sliding && !a.controls.touchSlideActive;`);
    await lift(1);
    check('second tap on SLIDE cancels latched Power Slide', startedCancel && cancelled, JSON.stringify({ startedCancel, cancelled }));

    // Synthetic click (detail: 0) activates touch tap buttons (assistive technology)
    await standBefore(locker, 16, 0);
    await tick(10);
    await press(1, 150, 270);
    await drag(1, 150, 190);
    await tick(15);
    await game(`document.getElementById('slamBtn').dispatchEvent(new MouseEvent('click', { detail: 0 }));`);
    await tick(4);
    const a11ySlide = await game(`return a.controls.sliding && a.controls.touchSlideActive;`);
    await game(`document.getElementById('slamBtn').dispatchEvent(new MouseEvent('click', { detail: 0 }));`);
    await lift(1);
    await tick(10);
    check('assistive click (detail: 0) activates #slamBtn', a11ySlide, JSON.stringify({ a11ySlide }));

    // Short keyboard KeyC tap (keydown + keyup between frames) must not latch a touch slide
    await standBefore(locker, 16, 0);
    await tick(10);
    await press(1, 150, 270);
    await drag(1, 150, 190);
    await tick(15);
    await game(`
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyC', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyC', bubbles: true }));
    `);
    await tick(4);
    const keyTapState = await game(`return { sliding: a.controls.sliding, latched: a.controls.touchSlideActive };`);
    await lift(1);
    check('between-frames KeyC keydown+keyup does not latch touch slide', !keyTapState.sliding && !keyTapState.latched, JSON.stringify(keyTapState));

    // Restore original pre-movement safe pose and input state before FIRE/map/trail checks
    while (fingers.size) await lift([...fingers.keys()].at(-1));
    await game(`const c = a.controls;
      c.resetInput();
      a.ui.releaseHeldTouch();
      c.teleport(new a.THREE.Vector3(${safePose.x}, ${safePose.y}, ${safePose.z}), ${safePose.yaw}, ${safePose.pitch});
      c.facing = null;`);
    await tick(5);
    await frame();

    // --- FIRE / MINE, holding the blaster the locker gave
    // Handed over here if that tap failed, so the checks below still speak for themselves.
    await game(`if (!${locker}.isOpen) a.gear.openCache('blaster');`);
    const hasFire = await until(`!document.getElementById('fireBtn').hidden`, 30);
    check('a held tool brings up the fire button', hasFire);
    const fire = await button('fireBtn', ['FIRE', 'MINE']);
    const aimed = await player();
    await press(2, fire.x, fire.y);
    check('holding FIRE sets the trigger', await until('a.controls.trigger', 5));
    await drag(2, fire.x - 70, fire.y - 20);
    await tick(5);
    const dragged = await player();
    check('dragging the fire button aims', turned(aimed, dragged) > 0.15, `${turned(aimed, dragged).toFixed(3)} rad`);
    check('the trigger stays set through the drag', await game('return a.controls.triggerTouch;'));
    await lift(2);
    check('lifting the thumb releases the trigger', await game('return !a.controls.triggerTouch;'));

    // --- opening the map with both thumbs down
    await press(1, 150, 270);
    await drag(1, 150, 222);
    await press(2, fire.x, fire.y);
    await tick(5);
    const held = await game('return Boolean(a.controls.joy) && a.controls.triggerTouch;');
    // A third finger raises no click, so the map opens as a click would.
    await game(`document.getElementById('mapBtn').click();`);
    const released = await game(`return { map: !document.getElementById('mapModal').hidden, joy: Boolean(a.controls.joy), trigger: a.controls.triggerTouch };`);
    check('opening the map releases the stick and FIRE', held && released.map && !released.joy && !released.trigger,
      JSON.stringify({ held, ...released }));
    await lift(2);
    await lift(1);
    await game('return a.ensureWorldMap().then(() => true);');
    const trailStart = await button('trailToggle', ['Start trail']);
    await game(`const b = document.getElementById('trailToggle');
      const diag = { pointerdown: 0, pointerup: 0, click: 0, trustedClick: 0 };
      const onDown = () => { diag.pointerdown++; };
      const onUp = () => { diag.pointerup++; };
      const onClick = (e) => { diag.click++; if (e.isTrusted) diag.trustedClick++; };
      b.addEventListener('pointerdown', onDown, { passive: true });
      b.addEventListener('pointerup', onUp, { passive: true });
      b.addEventListener('click', onClick, { passive: true });
      window.__trailDiag = { diag, cleanup: () => {
        b.removeEventListener('pointerdown', onDown);
        b.removeEventListener('pointerup', onUp);
        b.removeEventListener('click', onClick);
      } };`);
    await tap(trailStart);
    const trailStartState = await game(`a.updateGoal();
      const b = document.getElementById('trailToggle');
      const hit = document.elementFromPoint(${trailStart.x}, ${trailStart.y});
      const events = window.__trailDiag?.diag;
      window.__trailDiag?.cleanup?.();
      delete window.__trailDiag;
      return {
        ok: a.pinned?.name === 'SURVEY TRAIL' && a.pinned.id === a.codex.pinnedWaypoint,
        events,
        tap: ${JSON.stringify(trailStart)},
        hit: hit?.id || hit?.className || hit?.tagName || null,
        button: { hidden: b?.hidden, label: b?.textContent.trim() },
        trailPin: a.worldMap?.trailPin ?? null,
        pinnedWaypoint: a.codex.pinnedWaypoint,
        pinned: a.pinned ? { id: a.pinned.id, name: a.pinned.name } : null,
        mapOpen: !document.getElementById('mapModal').hidden,
        input: { joy: Boolean(a.controls.joy), triggerTouch: a.controls.triggerTouch, taps: a.controls.taps.size, sliding: a.controls.sliding, touchSlideActive: a.controls.touchSlideActive },
      };`);
    check('starting a survey trail pins a signal', trailStartState.ok, JSON.stringify(trailStartState));
    await tap(await button('trailToggle', ['Stop trail']));
    check('stopping the trail clears the pin', await game('return a.codex.pinnedWaypoint === null;'));
    await game(`a.ui.toggleMap(false);`);
    await tick(10);

    // --- ACTION into the rover, EXIT (the jump button's label there) out again
    // Beside the rover, where getting out of it would put the player.
    await game(`const at = a.rover.exitSpot();
      at.y = a.controls.floorAt(at.x, at.z, { vehicle: true, near: a.rover.group.position.y }) ?? a.rover.group.position.y;
      a.controls.teleport(at, 0, -0.2);`);
    await tick(5);
    await frame();
    const offered = await until(`document.getElementById('actionBtn').textContent === 'ENTER' && !document.getElementById('actionBtn').hidden`, 30);
    check('ACTION offers the rover', offered && await game('return a.controls.pos.y > a.rover.group.position.y - 1;'), JSON.stringify(await player()));
    await tap(await button('actionBtn', ['ENTER']));
    check('ACTION enters the rover', await until(`a.controls.mode === 'drive'`, 15), JSON.stringify(await player()));
    await tick(10);
    await tap(await button('jumpBtn', ['EXIT']));
    check('EXIT leaves the rover', await until(`a.controls.mode === 'walk'`, 15), JSON.stringify(await player()));

    // --- Active Build HUD + Scrap coarse-pointer viewport hitbox checks (short landscape & portrait)
    await game(`
      const hud = document.getElementById('buildHud');
      const scrapBtn = document.getElementById('buildScrapBtn');
      const scrapLabel = document.getElementById('buildScrapLabel');
      window.__buildHudPrev = {
        hudHidden: hud.hidden,
        scrapHidden: scrapBtn.hidden,
        scrapText: scrapLabel.textContent,
      };
      hud.hidden = false;
      scrapBtn.hidden = false;
      scrapLabel.textContent = 'SCRAP HEX-PLATE DECK';
    `);
    try {
      for (const [width, height] of [
        [844, 390], [667, 375], [568, 320],
        [390, 430], [360, 640], [390, 844],
      ]) {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
        await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
        await frame();
        const layout = await game(`
          const rectOf = (el) => {
            if (!el || el.hidden) return null;
            const r = el.getBoundingClientRect();
            if (r.width <= 0 || r.height <= 0) return null;
            return { left: +r.left.toFixed(1), top: +r.top.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1), width: +r.width.toFixed(1), height: +r.height.toFixed(1) };
          };
          const overlaps = (x, y) => Boolean(x && y && x.left < y.right && x.right > y.left && x.top < y.bottom && x.bottom > y.top);
          const cx = innerWidth / 2, cy = innerHeight / 2;
          const centerHit = document.elementFromPoint(cx, cy);
          const buildHud = rectOf(document.getElementById('buildHud'));
          const touchCluster = rectOf(document.getElementById('touchCluster'));
          const touchUtility = rectOf(document.getElementById('touchUtility'));
          const toolbelt = rectOf(document.getElementById('toolbelt'));
          const shield = rectOf(document.getElementById('shield'));
          const reticle = rectOf(document.getElementById('reticle'));
          const checkButtons = (selector) => [...document.querySelectorAll(selector)].map((b) => {
            const r = b.getBoundingClientRect();
            const bx = r.left + r.width / 2, by = r.top + r.height / 2;
            const hit = document.elementFromPoint(bx, by);
            return {
              id: b.id,
              w: +r.width.toFixed(1),
              h: +r.height.toFixed(1),
              inViewport: r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5,
              hittable: Boolean(hit && b.contains(hit)),
            };
          });
          const buildBtns = checkButtons('#buildHud .build-btn:not([hidden])');
          const clusterBtns = checkButtons('#touchCluster .touch-btn:not([hidden])');
          return {
            coarse: matchMedia('(pointer: coarse)').matches,
            centerUnobstructed: centerHit === a.renderer.domElement,
            centerHit: centerHit?.id || centerHit?.className || centerHit?.tagName || null,
            buildHud,
            touchCluster,
            touchUtility,
            toolbelt,
            shield,
            reticle,
            overlaps: {
              buildHud_vs_reticle: overlaps(buildHud, reticle),
              buildHud_vs_touchCluster: overlaps(buildHud, touchCluster),
              buildHud_vs_touchUtility: overlaps(buildHud, touchUtility),
              buildHud_vs_toolbelt: overlaps(buildHud, toolbelt),
              buildHud_vs_shield: overlaps(buildHud, shield),
              toolbelt_vs_shield: overlaps(toolbelt, shield),
              toolbelt_vs_touchCluster: overlaps(toolbelt, touchCluster),
            },
            buildBtns,
            clusterBtns,
            targetsOk: buildBtns.length === 6 && clusterBtns.length > 0
              && [...buildBtns, ...clusterBtns].every((b) => b.w >= 44 && b.h >= 44 && b.inViewport && b.hittable),
          };
        `);
        const noOverlap = !Object.values(layout.overlaps).some(Boolean);
        check(`Build HUD + touch hitboxes clear reticle and controls at ${width}×${height}`,
          layout.coarse && layout.centerUnobstructed && noOverlap && layout.targetsOk,
          JSON.stringify(layout));
        if (width <= height && height <= 660) {
          const restored = await game(`
            const hud = document.getElementById('buildHud');
            const belt = document.getElementById('toolbelt');
            const shield = document.getElementById('shield');
            const top = shield.getBoundingClientRect().top;
            hud.hidden = true;
            try {
              return belt.offsetWidth > 0 && shield.offsetWidth > 0 && shield.getBoundingClientRect().top === top;
            } finally {
              hud.hidden = false;
            }
          `);
          check(`Leaving Build restores the belt without shifting the shield at ${width}×${height}`,
            !layout.toolbelt && restored);
        }
      }
    } finally {
      await game(`
        const prev = window.__buildHudPrev;
        if (prev) {
          document.getElementById('buildHud').hidden = prev.hudHidden;
          document.getElementById('buildScrapBtn').hidden = prev.scrapHidden;
          document.getElementById('buildScrapLabel').textContent = prev.scrapText;
          delete window.__buildHudPrev;
        }
      `).catch(() => {});
    }

    // --- Overflowing #touchUtility real CDP touch swipe at 568×320 (exo + blaster + visor/vent/scan)
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 568, height: 320, deviceScaleFactor: 1, mobile: true });
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await game(`
      const h = a.ui.handlers;
      window.__utilSwipePrev = {
        onGrenade: h.onGrenade,
        onCycleFrame: h.onCycleFrame,
        onVent: h.onVent,
        onScanPulse: h.onScanPulse,
      };
      window.__utilSwipeCounts = { frag: 0, frame: 0, vent: 0, scan: 0 };
      h.onGrenade = () => { window.__utilSwipeCounts.frag++; };
      h.onCycleFrame = () => { window.__utilSwipeCounts.frame++; };
      h.onVent = () => { window.__utilSwipeCounts.vent++; };
      h.onScanPulse = () => { window.__utilSwipeCounts.scan++; };
      a.ui.setMode('walk');
      a.ui.setTouchContext({ exo: true, airborne: false, canVent: true, visorReady: true, visorOn: false, tool: 'blaster' });
      const strip = document.getElementById('touchUtility');
      strip.scrollLeft = 0;
    `);
    try {
      const beforeSwipe = await game(`
        const strip = document.getElementById('touchUtility');
        const sr = strip.getBoundingClientRect();
        const frag = document.getElementById('fragBtn');
        const fr = frag.getBoundingClientRect();
        return {
          clientWidth: strip.clientWidth,
          scrollWidth: strip.scrollWidth,
          scrollLeft: strip.scrollLeft,
          touchAction: getComputedStyle(frag).touchAction,
          frag: { x: fr.left + fr.width / 2, y: fr.top + fr.height / 2, inStrip: fr.left >= sr.left && fr.right <= sr.right + 0.5 },
        };
      `);
      check('568×320 exo+blaster utility strip overflows horizontally with pan-x',
        beforeSwipe.scrollWidth > beforeSwipe.clientWidth && beforeSwipe.touchAction === 'pan-x' && beforeSwipe.frag.inStrip,
        JSON.stringify(beforeSwipe));

      // Genuine CDP touch swipe starting directly on FRAG pill
      await press(3, beforeSwipe.frag.x, beforeSwipe.frag.y);
      await drag(3, Math.max(12, beforeSwipe.frag.x - 160), beforeSwipe.frag.y, 10);
      await lift(3);
      await sleep(120);

      const afterSwipe = await game(`
        const strip = document.getElementById('touchUtility');
        const sr = strip.getBoundingClientRect();
        const probe = (id) => {
          const b = document.getElementById(id);
          const r = b.getBoundingClientRect();
          const x = r.left + r.width / 2, y = r.top + r.height / 2;
          const hit = document.elementFromPoint(x, y);
          return {
            x, y,
            inStrip: r.left >= sr.left - 0.5 && r.right <= sr.right + 0.5,
            hittable: Boolean(hit && b.contains(hit)),
            hitId: hit?.id || hit?.tagName || null,
          };
        };
        return {
          scrollLeft: strip.scrollLeft,
          maxScroll: strip.scrollWidth - strip.clientWidth,
          counts: { ...window.__utilSwipeCounts },
          vent: probe('ventBtn'),
          scan: probe('scanBtn'),
        };
      `);
      check('real touch swipe on FRAG scrolls #touchUtility without firing FRAG/FRAME and exposes VENT/PING',
        afterSwipe.scrollLeft > 0
        && afterSwipe.counts.frag === 0
        && afterSwipe.counts.frame === 0
        && afterSwipe.vent.inStrip && afterSwipe.vent.hittable
        && afterSwipe.scan.inStrip && afterSwipe.scan.hittable,
        JSON.stringify(afterSwipe));

      // Tap revealed VENT and PING pills to confirm post-swipe activation
      await tap({ x: afterSwipe.vent.x, y: afterSwipe.vent.y });
      await tap({ x: afterSwipe.scan.x, y: afterSwipe.scan.y });
      const postTapCounts = await game(`return { ...window.__utilSwipeCounts };`);
      check('revealed VENT and PING activate on tap after horizontal swipe',
        postTapCounts.vent === 1 && postTapCounts.scan === 1 && postTapCounts.frag === 0 && postTapCounts.frame === 0,
        JSON.stringify(postTapCounts));
    } finally {
      await game(`
        const prev = window.__utilSwipePrev;
        if (prev) {
          Object.assign(a.ui.handlers, prev);
          delete window.__utilSwipePrev;
          delete window.__utilSwipeCounts;
        }
        const strip = document.getElementById('touchUtility');
        if (strip) strip.scrollLeft = 0;
      `).catch(() => {});
    }
  } catch (err) {
    check('completed', false, err?.message || String(err));
  } finally {
    if (script) await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: script }).catch(() => {});
    if (fingers.size) await touch('touchCancel', []).catch(() => {});
    await ev('localStorage.clear()').catch(() => {});
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false }).catch(() => {});
    await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
  }
  return checks;
}
