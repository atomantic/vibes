// Run inside the lifecycle browser, on an expedition that has just been continued. Drives the
// code in main.js that connects the player to the modules: mouse capture and pausing, the HUD
// pause button, the arcade, F beside the shuttle, a crash pod, a field-tech deploy and a lost
// graphics context. (Skill unlocks are covered by the Hub focus checks in lifecycleE2E.mjs.)
export async function playActions() {
  const a = window.__lilac;
  const { THREE, controls, ui, menu, ship, pack, interactables, renderer } = a;
  const results = [];
  const check = (name, ok, detail = '') => results.push({ name: 'actions: ' + name, ok: Boolean(ok), detail: ok ? '' : String(detail) });
  const byId = (id) => document.getElementById(id);
  const canvas = byId('scene');
  const step = (frames) => { for (let i = 0; i < frames; i++) a.tickWorld(1 / 60); };
  const sleep = (ms = 30) => new Promise((r) => setTimeout(r, ms));
  const key = (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true }));
  const press = (code) => { key('keydown', code); key('keyup', code); };
  // Yaw 0 looks toward -z.
  const facing = (from, to) => Math.atan2(from.x - to.x, from.z - to.z);
  const home = { pos: controls.pos.clone(), yaw: controls.yaw, pitch: controls.pitch };

  // Headless Chrome has no pointer lock. Like the browser, report each change in a later task.
  let locked = null;
  const setLock = (el) => {
    if (locked === el) return;
    locked = el;
    setTimeout(() => document.dispatchEvent(new Event('pointerlockchange')), 0);
  };
  Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => locked });
  Object.defineProperty(document, 'exitPointerLock', { configurable: true, value: () => setLock(null) });
  Object.defineProperty(canvas, 'requestPointerLock', { configurable: true, value: () => setLock(canvas) });
  try {
    const capture = async () => { canvas.click(); await sleep(); };
    await capture();
    const held = locked === canvas && !menu.pauseOpen;
    document.exitPointerLock(); // the browser swallows Esc and only drops the capture
    await sleep();
    check('losing the captured mouse while walking opens Pause', held && menu.pauseOpen, JSON.stringify({ held, paused: menu.pauseOpen }));
    byId('pauseResume').click();
    await sleep();
    check('Resume captures the mouse again', !menu.pauseOpen && locked === canvas, JSON.stringify({ paused: menu.pauseOpen, locked: Boolean(locked) }));
    if (menu.pauseOpen) press('Escape'); // a failed check above must not strand the ones below
    await sleep();

    for (const [code, modal, close] of [['KeyK', 'codexModal', 'codexClose'], ['KeyN', 'mapModal', 'mapClose'], ['KeyB', 'packModal', 'packClose']]) {
      await capture();
      const before = locked === canvas;
      press(code);
      await sleep();
      check(`${modal} releases the mouse without opening Pause`, before && !byId(modal).hidden && locked === null && !menu.pauseOpen,
        JSON.stringify({ before, open: !byId(modal).hidden, locked: Boolean(locked), paused: menu.pauseOpen }));
      byId(close).click();
      await sleep();
    }

    byId('pauseBtn').click();
    await sleep();
    check('the HUD pause button opens Pause', menu.pauseOpen);
    if (menu.pauseOpen) press('Escape'); // closes without asking for the mouse back
    await sleep();
  } finally {
    delete document.pointerLockElement;
    delete document.exitPointerLock;
    delete canvas.requestPointerLock;
  }

  // Arcade: walk up to the bay cabinet, press E, fly the first course home.
  const cabinet = interactables.items.find((i) => i.id === 'bayArcade').pos;
  controls.teleport(new THREE.Vector3(cabinet.x, 0, cabinet.z - 2.2), Math.PI, -0.15);
  step(20);
  press('KeyE');
  const sr = a.skyRun;
  const quartz = pack.count('quartz');
  const inCabinet = Boolean(sr?.inStation);
  if (inCabinet) {
    sr.start(0);
    for (let i = 0; i < 60 * 300 && sr.mode === 'race'; i++) sr.fly(1 / 60);
  }
  check('a finished arcade run adds its reward to the pack', inCabinet && sr.mode === 'finish' && pack.count('quartz') > quartz,
    JSON.stringify({ inCabinet, mode: sr?.mode, before: quartz, after: pack.count('quartz') }));
  if (sr?.inStation) byId('exitRun').click();
  step(2);

  // A spot outdoors, about 11 m from the hull's centre; anything much closer is already the cabin.
  const inCabin = () => {
    const v = ship.group.worldToLocal(controls.pos.clone());
    return v.x > -8.2 && v.x < 8.7 && Math.abs(v.z) < 2.65 && Math.abs(v.y - 0.4) < 1.8;
  };
  const standNear = (centre, radius, clear = () => true) => {
    for (let i = 0; i < 24; i++) {
      const at = new THREE.Vector3(centre.x + Math.cos(i * Math.PI / 12) * radius, centre.y, centre.z + Math.sin(i * Math.PI / 12) * radius);
      at.y = controls.floorAt(at.x, at.z, { near: centre.y });
      if (at.y !== null && controls.canStandAt(at.x, at.y, at.z) && clear(at)) return at;
    }
    return null;
  };
  const beside = standNear(ship.group.position, 11);
  if (beside) controls.teleport(beside, facing(beside, ship.group.position), 0);
  step(10);
  const outside = Boolean(beside) && !inCabin();
  press('KeyF');
  step(10);
  check('F outside the shuttle boards it', outside && inCabin() && controls.mode === 'walk',
    JSON.stringify({ outside, inCabin: inCabin(), mode: controls.mode, at: controls.pos.toArray() }));
  if (controls.mode !== 'walk') controls.setMode('walk');

  // Crash pod: drop one nearby and walk into it.
  if (beside) controls.teleport(beside, 0, 0);
  await a.ensureExterior();
  const { worldEvents } = a;
  step(10);
  const salvage = () => ['quartz', 'sungold', 'core'].map((id) => pack.count(id));
  const carried = salvage();
  const pod = worldEvents.spawn('pod', controls.pos, { dist: 30 });
  const clearRun = (from) => [0.25, 0.5].every((t) => {
    const p = from.clone().lerp(pod.pos, t);
    const y = controls.floorAt(p.x, p.z, { near: from.y });
    return y !== null && controls.canStandAt(p.x, y, p.z);
  });
  const approach = standNear(pod.pos, 8, clearRun);
  if (approach) {
    controls.teleport(approach, facing(approach, pod.pos), 0);
    key('keydown', 'KeyW');
    for (let i = 0; i < 300 && worldEvents.active === pod; i++) step(1);
    key('keyup', 'KeyW');
  }
  const gained = salvage().map((n, i) => n - carried[i]);
  check('walking up to a crash pod adds its salvage to the pack', approach && worldEvents.active !== pod && gained.every((n) => n > 0),
    JSON.stringify({ approach: Boolean(approach), claimed: worldEvents.active !== pod, gained }));

  // Deploy from the Field Pack, outside on Serath (clear of the loaded shuttle hull).
  const deploySpot = standNear(ship.group.position, 18, (at) => controls.free(at.x, at.z - 4.2, 2)) || beside;
  if (deploySpot) controls.teleport(deploySpot, 0, 0);
  step(10);
  const [baseBuild] = await Promise.all([a.ensureBaseBuild(), a.kitHud.preload()]);
  pack.add('ferrite', 40);
  const ferrite = pack.count('ferrite');
  const devices = baseBuild.items.length;
  byId('packBtn').click();
  document.querySelector('#packBody [data-pack-tab="tech"]')?.click();
  document.querySelector('#packBody [data-deploy="beacon"]')?.click();
  check('a deploy button places its device and spends its cost',
    baseBuild.items.length === devices + 1 && baseBuild.items.at(-1).kind === 'beacon' && pack.count('ferrite') === ferrite - 15,
    JSON.stringify({ zone: controls.zone, devices: [devices, baseBuild.items.length], ferrite: [ferrite, pack.count('ferrite')] }));
  if (!ui.packModal.hidden) byId('packClose').click();

  controls.teleport(home.pos, home.yaw, home.pitch);
  step(10);
  canvas.focus();

  // Lose the graphics context and give it back. Only real frames show the main loop is alive.
  const lose = renderer.getContext().getExtension('WEBGL_lose_context');
  const event = (type) => new Promise((resolve) => {
    canvas.addEventListener(type, () => setTimeout(resolve, 0), { once: true });
    setTimeout(resolve, 10000);
  });
  const oldWarmup = a.warmup;
  const lost = event('webglcontextlost');
  lose?.loseContext();
  if (lose) await lost;
  const down = !byId('fault').hidden;
  check('graphics loss invalidates warmed realms and cancels old queue',
    Boolean(oldWarmup?.cancelled) && a.compiledRealms.size === 0,
    JSON.stringify({ cancelled: oldWarmup?.cancelled, compiled: [...a.compiledRealms] }));
  const restored = event('webglcontextrestored');
  lose?.restoreContext();
  if (lose) await restored;
  check('restored graphics context starts a fresh warmup queue',
    Boolean(a.warmup && a.warmup !== oldWarmup && !a.warmup.cancelled),
    JSON.stringify({ fresh: a.warmup !== oldWarmup, cancelled: a.warmup?.cancelled }));
  const frame = renderer.info.render.frame;
  for (let i = 0; i < 200 && renderer.info.render.frame < frame + 5; i++) await sleep(50);
  check('the main loop runs again after a lost graphics context is restored', down && byId('fault').hidden && renderer.info.render.frame >= frame + 5,
    JSON.stringify({ extension: Boolean(lose), down, faultHidden: byId('fault').hidden, frames: renderer.info.render.frame - frame }));
  return results;
}
