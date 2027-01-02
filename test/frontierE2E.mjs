// Run inside the lifecycle browser after Reset all. Local storage here is the
// disposable test profile. Exercise the live input router, menus, world and
// persistence together, including a trip out of the Serath scene and back.
export function flyFrontier() {
  const a = window.__lilac;
  const { gamepad, controls, codex, ui, wardens, spaceMiner, spaceCombat, shuttle, deepSpace } = a;
  const results = [];
  const check = (name, ok, detail = '') => results.push({ name: 'Frontier: ' + name, ok: Boolean(ok), detail: ok ? '' : String(detail) });
  const byId = (id) => document.getElementById(id);
  const step = (frames) => { for (let i = 0; i < frames; i++) a.tickWorld(1 / 60); };
  const pad = {
    id: 'DualSense Wireless Controller (Vendor: 054c Product: 0ce6)',
    connected: true, index: 0, mapping: 'standard', axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0 })),
  };
  const button = (i, pressed) => {
    pad.buttons[i] = { pressed, value: Number(pressed) };
    gamepad.update(1 / 60);
  };
  const tap = (i) => { button(i, true); button(i, false); };
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
  try {
    // A pagehide may have saved just the starting position during reset.
    localStorage.removeItem('solistation-save-v1');
    gamepad.update(1 / 60);
    byId('titleOperation').click();
    step(10);
    check('Last Light opens in reach of the blaster locker', a.interactables.active?.id === 'cache-blaster' && codex.dispatches.has('tracking'), a.interactables.active?.id);
    tap(2);
    step(6);
    check('DualSense Square recovers the first signal', gamepad.profile === 'playstation' && gamepad.active && codex.gear.has('blaster') && a.gear.tool === 'blaster');
    button(6, true);
    tap(15);
    const rack = document.querySelector('.frame-rack:not([hidden])');
    check('L2 + right equips Finch and opens the two-frame field rack',
      codex.armory.equipped === 'finch' && rack?.querySelectorAll('button:not([hidden])').length === 2
      && rack.querySelector('[aria-pressed="true"]')?.textContent.includes('Finch') && !ui.hasOpenModal());
    tap(14);
    button(6, false);
    check('L2 + left refits Rook without opening the map', a.gear.frame.id === 'rook' && !ui.hasOpenModal());
    tap(12);
    const packTabState = () => {
      const active = document.activeElement;
      const selected = document.querySelector('#packBody [data-pack-tab][aria-selected="true"]');
      const cargoTab = document.getElementById('packTab-cargo');
      return {
        activeId: active?.id || null,
        activeSelected: active?.getAttribute?.('aria-selected') ?? null,
        activeTabIndex: active?.tabIndex ?? null,
        selectedId: selected?.id || null,
        cargoSelected: cargoTab?.getAttribute('aria-selected') ?? null,
        cargoTabIndex: cargoTab?.tabIndex ?? null,
      };
    };
    const packBefore = packTabState();
    tap(5);
    const packAfterR1 = packTabState();
    tap(0);
    const packAfterConfirm = packTabState();
    tap(4);
    const packAfterL1 = packTabState();
    tap(4);
    const packAfterL1Wrap = packTabState();
    tap(5);
    const packAfterR1Wrap = packTabState();
    tap(5);
    check(
      'D-pad opens pack and R1 reaches the armory',
      !ui.packModal.hidden && document.querySelector('#packBody [data-frame-id="finch"]'),
    );
    check(
      'Field Pack R1/L1 bumpers move focus to the newly selected tab and Cross stays on Armory',
      packBefore.activeId === 'packTab-cargo'
        && packBefore.selectedId === 'packTab-cargo'
        && packAfterR1.selectedId === 'packTab-armory'
        && packAfterR1.activeId === 'packTab-armory'
        && packAfterR1.activeSelected === 'true'
        && packAfterR1.activeTabIndex === 0
        && packAfterR1.cargoSelected === 'false'
        && packAfterR1.cargoTabIndex === -1
        && packAfterConfirm.selectedId === 'packTab-armory'
        && packAfterConfirm.activeId === 'packTab-armory'
        && packAfterL1.selectedId === 'packTab-cargo'
        && packAfterL1.activeId === 'packTab-cargo'
        && packAfterL1Wrap.selectedId === 'packTab-tech'
        && packAfterL1Wrap.activeId === 'packTab-tech'
        && packAfterR1Wrap.selectedId === 'packTab-cargo'
        && packAfterR1Wrap.activeId === 'packTab-cargo',
      JSON.stringify({ packBefore, packAfterR1, packAfterConfirm, packAfterL1, packAfterL1Wrap, packAfterR1Wrap }),
    );
    tap(1);
    check('Circle releases the pack without firing or pausing', ui.packModal.hidden && !controls.frozen && !controls.keys.has('KeyX'));

    // The campaign run tests shots on moving sentries. Here resolve one site
    // through the damage callbacks, then salvage through the actual wreck.
    for (const w of wardens.members) if (w.site === wardens.sites[0]) wardens.damage(w, w.hp);
    const start = a.biomes.wreck.localToWorld(new a.THREE.Vector3(4.5, 0, 14));
    start.y = controls.floorAt(start.x, start.z);
    controls.teleport(start, a.biomes.wreck.rotation.y, -0.3);
    pad.axes[1] = -1;
    gamepad.update(1 / 60);
    step(96);
    pad.axes[1] = 0;
    gamepad.update(1 / 60);
    step(12);
    check('DualSense stick reaches the recorder from outside the crash site', a.interactables.active?.id === 'wreckSalvage'
      && controls.canStandAt(...controls.pos.toArray()) && controls.pos.distanceTo(a.biomes.wreckSalvagePos) < 4);
    tap(2);
    check('vault and Albatross advance the same operation', codex.milestones.has('vaultbreaker') && codex.wreckSalvaged, a.interactables.active?.id);

    // 3D Build Mode from the pack: every step on the controller, then scrap the
    // piece again so the rest of the run starts from an empty base.
    const { buildMode, baseBuild } = a;
    a.pack.add('ferrite', 40);
    tap(12);
    document.querySelector('#packBody [data-pack-tab="tech"]').click();
    document.querySelector('#packBody [data-open-build]').click();
    step(4);
    const shown = (cls) => [...document.querySelectorAll(`#buildHud .build-btn:not([hidden]) ${cls}`)]
      .filter((el) => getComputedStyle(el).display !== 'none').map((el) => el.textContent).join(' ');
    check('the build bar shows DualSense buttons instead of keys', buildMode.active && !byId('buildHud').hidden
      && shown('.pad-only') === 'L1 R1 △ R2 ○' && shown('.keys-only') === '', `${shown('.pad-only')} | ${shown('.keys-only')}`);
    const built = baseBuild.items.length, first = buildMode.kind, yaw = buildMode.yaw;
    tap(5);
    const second = buildMode.kind;
    tap(4);
    tap(3);
    check('R1 and L1 cycle pieces and Triangle rotates', second !== first && buildMode.kind === first && buildMode.yaw !== yaw, `${first} ${second} ${buildMode.kind}`);
    tap(7);
    step(4);
    check('R2 places the piece and the bar offers to scrap it', baseBuild.items.length === built + 1
      && shown('#buildScrapGlyph') === '□' && /^SCRAP ./.test(byId('buildScrapLabel').textContent), `${baseBuild.items.length} ${byId('buildScrapBtn').textContent}`);
    tap(2);
    check('Square scraps the aimed piece', baseBuild.items.length === built, baseBuild.items.length);
    tap(1);
    step(2);
    check('Circle leaves Build Mode without pausing', !buildMode.active && byId('buildHud').hidden && !controls.frozen
      && !byId('hint').textContent.includes('Build Mode'), byId('hint').textContent);

    // Phase Frontier Surface E2E: Action Skills (Chrono Overdrive), Split-Polarity Phase Rift
    // 5-shard harmonization, uPhase shader, 7th Kestrel Trophy Relic & Frontier Bounties UI
    const ask = a.actionSkills;
    const rifts = a.phaseRifts;
    const bb = a.bountyBoard;
    codex.setActionSkill('sandevistan');
    ask?.select('sandevistan');
    ask?.addCharge(100);
    const chronoRes = a.triggerActionSkill?.();
    step(2);
    const chronoActive = Boolean(ask?.chronoActive && controls.chronoSpeedMul > 1);
    ask?.reset();
    const riftRun = rifts?.startTrial('rift-solar');
    const phaseBefore = a.post.uniforms.uPhase.value;
    step(10);
    const phaseDuring = a.post.uniforms.uPhase.value;
    if (riftRun) {
      for (const sh of riftRun.shards) {
        controls.pos.copy(sh.pos);
        step(2);
      }
    }
    const riftDone = Boolean(codex.phaseRifts.has('rift-solar') && codex.milestones.has('phaseRift'));
    const relicLit = a.trophies?.slots?.some((s) => s.id === 'phaseRift' && s.unlocked);
    const firstBounty = bb?.activeContracts?.[0];
    const bountyCompleted = firstBounty ? bb.record(firstBounty.event, firstBounty.goal).length === 1 : false;
    ui.setCodexTab('missions');
    ui.toggleCodex(true);
    const bountyCards = document.querySelectorAll('#codexBody .bounty-card').length;
    ui.toggleCodex(false);
    check(
      'Phase Frontier wires Action Skills, Phase Rift 5-shard harmonization, 7th Trophy Relic, Frontier Bounties UI & uPhase shader',
      Boolean(chronoRes) && chronoActive
        && riftDone && Boolean(relicLit)
        && phaseDuring > phaseBefore + 0.1
        && bountyCompleted && bountyCards === 3,
      JSON.stringify({ chronoRes, chronoActive, riftDone, relicLit, phaseBefore, phaseDuring, bountyCompleted, bountyCards }),
    );
    codex.setActionSkill('supernova');
    ask?.select('supernova');

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyY', bubbles: true, cancelable: true }));
    check('Y opens the Galaxy map', !ui.mapModal.hidden && ui.mapMode === 'galaxy');
    tap(2); // First Choir, default Vespera Prime
    tap(7);
    tap(6);
    check('triggers select a star and focus its jump action', document.activeElement?.id === 'galWarpBtn' && a.galaxyMap.selectedId === 'vespera-prime');
    tap(0);
    step(260);
    check('Cross enters a physically separate field', deepSpace.active && !a.space.group.visible && spaceMiner.space === deepSpace
      && shuttle.asteroids === deepSpace.solids && !a.life.orbitalGates.group.visible && byId('zoneTag').textContent === 'VESPERA PRIME');
    button(7, true);
    step(75);
    button(7, false);
    check('R2 mines the first local sample', a.fieldSurvey.sampled && !a.fieldSurvey.logged && a.pack.count('beryl') > 0);
    if (deepSpace.active) {
      shuttle.group.position.copy(deepSpace.target.pos);
      shuttle.group.position.z += 60;
      step(4);
      check('flying to the Empty Arch logs a discovery', a.fieldSurvey.logged && deepSpace.surveyed && codex.fieldSurveys.size === 1);
    }
    tap(17);
    tap(2); // Serath orrery
    tap(7); // next from Prism Belt is KSO-R4
    tap(0);
    step(230);
    check('return jump restores the home belt and relay interaction', !deepSpace.active && spaceMiner.space === a.space && spaceMiner.combat === spaceCombat
      && a.space.group.visible && a.interactables.active?.id === 'derelictRelay', a.interactables.active?.id);
    tap(2);
    check('Square links instead of swapping the ship weapon', codex.milestones.has('relay') && spaceMiner.weapon === 'beam');

    tap(17);
    document.querySelector('[data-gal-id="bellwether"]').click();
    tap(0);
    step(205);
    check('the flagship protects its core with three relays', spaceCombat.flagship.engaged && spaceCombat.flagship.remaining === 3 && spaceMiner.target?.raider?.isRelay);
    button(7, true);
    for (let i = 0; i < 1200 && spaceCombat.flagship.alive; i++) step(1);
    button(7, false);
    check('breaking the core recovers the last transmission', !spaceCombat.flagship.alive && codex.dispatches.has('bellwether'));
    byId('mcReceiver').click();
    const dial = document.querySelector('[data-dial]');
    check('all five transmissions enable the three dials', dial && document.querySelectorAll('[data-dial]').length === 3);
    if (dial) {
      dial.focus();
      for (let i = 0; i < 9; i++) tap(0);
      check('matched traces advance focus to a link', document.activeElement.dataset.link === 'ground-link');
      tap(0);
      check('ground link lights the roost', a.biomes.groundLink && codex.dispatches.has('last-light'));
      ui.openReceiver();
      document.querySelector('[data-link="orbit-link"]')?.click();
      const save = JSON.parse(localStorage.getItem('solistation-codex-v1'));
      check('rerouting saves only the new perk and retains the survey', !a.biomes.groundLink && save.dispatches.includes('orbit-link')
        && !save.dispatches.includes('ground-link') && save.fieldSurveys.includes('vespera-prime'));
      tap(12);
      document.querySelector('#packBody [data-pack-tab="armory"]')?.click();
      document.querySelector('#packBody [data-frame-id="afterglow"]')?.click();
      document.querySelector('#packBody [data-equip="afterglow"]')?.click();
      check('the Afterglow bow can be equipped from the pack', codex.armory.equipped === 'afterglow');
      tap(1);
    }

    // Starship Tech Bay UI: craft & auto-fit Aegis Reactive Core and verify live shield boost
    a.pack.add('quartz', 80);
    a.pack.add('beryl', 80);
    a.pack.add('ferrite', 80);
    a.pack.add('sungold', 80);
    a.pack.add('core', 6);
    ui.togglePanel(true);
    ui.setHubTab('starship');
    const shieldBefore = spaceCombat.maxShield;
    const modCards = document.querySelectorAll('#shipModsGrid .ship-mod-card').length;
    document.querySelector('#shipModsGrid [data-ship-mod-craft="aegis_core"]')?.click();
    check(
      'Starship Tech Bay crafts and auto-fits Aegis Reactive Core with live shield boost',
      modCards === 10
        && codex.shipArmory.mods.includes('aegis_core')
        && codex.shipArmory.equipped.includes('aegis_core')
        && spaceCombat.maxShield > shieldBefore
        && byId('shipModsCount')?.textContent === '1 / 2 FITTED',
      JSON.stringify({ modCards, shipArmory: codex.shipArmory, shieldBefore, maxShield: spaceCombat.maxShield }),
    );
    // Stellar Vanguard, Prism Horizon & Aether Chrome Cyberware Bay UI: craft & auto-install across Neural, Legs, Tactical Optics & Cyber-Arms
    ui.setHubTab('skills');
    byId('pilotCyberSwitch')?.click();
    const cwCards = document.querySelectorAll('#pilotCyberware .cw-card').length;
    document.querySelector('#pilotCyberware [data-cyber-craft="fortified_ankles"]')?.click();
    document.querySelector('#pilotCyberware [data-cyber-craft="ram_overclock"]')?.click();
    document.querySelector('#pilotCyberware [data-cyber-craft="kiroshi_oracle"]')?.click();
    document.querySelector('#pilotCyberware [data-cyber-craft="mantis_blades"]')?.click();
    const cyberOk = cwCards === 10
      && codex.cyberware.equipped.legs === 'fortified_ankles'
      && codex.cyberware.equipped.neural === 'ram_overclock'
      && codex.cyberware.equipped.optics === 'kiroshi_oracle'
      && codex.cyberware.equipped.arms === 'mantis_blades'
      && controls.cyberDoubleJump === true
      && a.breachDeck.maxRam === 140
      && a.visorScanner.skillSpeedMul >= 1.4;
    byId('pilotCyberSwitch')?.click();
    ui.togglePanel(false);
    check(
      'Stellar Vanguard & Aether Chrome Cyberware Bay crafts & installs implants across 5 slots (Double-Jump, 140 RAM, Mantis Blades)',
      cyberOk,
      JSON.stringify({ cwCards, cyberware: codex.cyberware, dblJump: controls.cyberDoubleJump, maxRam: a.breachDeck.maxRam }),
    );

    // High-conflict Deep Space sector: Galactic Signals, Slipstream Rings, and Shielded Sector Frigate
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyY', bubbles: true, cancelable: true }));
    a.galaxyMap.setView('galaxy');
    a.galaxyMap.setFilter('all');
    ui.renderGalaxyInspector(a.galaxyMap);
    const sigCount = a.galaxyMap.getActiveSignals().size;
    a.galaxyMap.select('cinder-verge');
    ui.renderGalaxyInspector(a.galaxyMap);
    byId('galWarpBtn')?.click();
    step(260);
    const frigate = deepSpace.combat?.units?.find((u) => u.kind === 'frigate');
    check(
      'Cinder Verge mounts active Sector Frigate, Slipstream Rings, and deep-space combat routing',
      sigCount === 2
        && deepSpace.active
        && deepSpace.rings.length === 2
        && spaceMiner.combat === deepSpace.combat
        && Boolean(frigate && frigate.shield > 0 && frigate.shieldMesh?.visible),
      JSON.stringify({ sigCount, active: deepSpace.active, rings: deepSpace.rings?.length, frigate: frigate ? { hp: frigate.hp, shield: frigate.shield } : null }),
    );
    // Engage the live Sector Frigate to verify the Unified 3-Realm Boss Bar & live Starship EMP Nova
    let frigateBossShown = false;
    let frigateBossCleared = false;
    let frigateBossTitle = '';
    let empFired = false;
    if (frigate && deepSpace.combat) {
      a.shuttle.group.position.copy(frigate.pos).add(new a.THREE.Vector3(0, 0, 95));
      step(4);
      frigateBossTitle = byId('bossBar')?.querySelector('.boss-head span')?.textContent || '';
      const hpTxt = byId('bossBar')?.querySelector('.boss-hp')?.textContent || '';
      frigateBossShown = !byId('bossBar').hidden
        && frigateBossTitle === 'SECTOR FRIGATE · SHIELDS UP'
        && hpTxt.includes('SHIELD') && hpTxt.includes('HULL');
      const shieldPreEmp = frigate.shield;
      empFired = Boolean(a.triggerShipEmp?.()) && frigate.shield < shieldPreEmp && !spaceMiner.empReady;
    }
    if (deepSpace.combat) {
      for (const u of deepSpace.combat.units) deepSpace.combat.hitRaider(u, 100);
      step(3);
      frigateBossCleared = Boolean(byId('bossBar')?.hidden);
      codex.flush();
      const saveAfterClear = JSON.parse(localStorage.getItem('solistation-codex-v1'));
      check(
        'clearing a hostile deep-space sector persists clearedSectors and shipArmory in Codex',
        codex.clearedSectors.has('cinder-verge')
          && Array.isArray(saveAfterClear?.clearedSectors) && saveAfterClear.clearedSectors.includes('cinder-verge')
          && Array.isArray(saveAfterClear?.shipArmory?.mods) && saveAfterClear.shipArmory.mods.includes('aegis_core'),
        JSON.stringify({ clearedSectors: [...codex.clearedSectors], saved: saveAfterClear?.clearedSectors }),
      );
    }

    // Sovereign Frontier HUD & Combat wiring: Overclock shader, Directional Hurt Arcs, Grenade HUD, Visor Bracket & Speeder Vent
    const ocBefore = a.post.uniforms.uOverclock.value;
    a.gear._overclockT = 3.5;
    a.gear._overclockMax = 3.5;
    step(12);
    const ocAfter = a.post.uniforms.uOverclock.value;
    a.gear._overclockT = 0;
    const hurtArcs = document.querySelectorAll('#hurtRing .hurt-arc');
    a.gear.hud.hurtFrom(a.camera.position.clone().add(new a.THREE.Vector3(10, 0, 0)), a.camera);
    const anyArcLit = [...hurtArcs].some((el) => el.classList.contains('on'));
    ui.setVisorBracket({
      x: 420, y: 260, title: 'ARCHON SOVEREIGN', kind: 'CONSTRUCT · APEX BOSS',
      tactical: 'AEGIS SHIELDS · BREAK W/ LANCE OR IBIS', dist: 24, progress: 1,
      scanned: true, isHostile: true, tagged: true, hp: 480, maxHp: 600,
    });
    const bracketShown = !byId('visorBracket').hidden
      && byId('visorBracketTitle')?.textContent === 'ARCHON SOVEREIGN'
      && byId('visorBracket').classList.contains('tagged');
    ui.setVisorBracket(null);
    a.speeder.cannonHeat = 0.8;
    const vented = a.speeder.ventCannons();
    check(
      'Sovereign Frontier HUD wires Overclock shader, directional hurt arcs, Visor 2.0 bracket, grenade pill, and Speeder vent',
      ocAfter > ocBefore + 0.2
        && hurtArcs.length === 3
        && anyArcLit
        && Boolean(byId('grenadePill'))
        && bracketShown
        && byId('visorBracket').hidden
        && vented
        && a.speeder.cannonOverclock === 4.0,
      JSON.stringify({ ocBefore, ocAfter, hurtArcs: hurtArcs.length, anyArcLit, bracketShown, vented }),
    );
    a.speeder.reset();

    // Neural Resonance E2E: Visor Breach Deck, PIP-1 Field Wingman persistence,
    // 5th Photo Mode filter (MOEBIUS INK), and Unified 3-Realm Boss Bar
    const bd = a.breachDeck;
    const wm = a.wingman;
    const ramBefore = bd?.ram ?? 0;
    const proto0 = bd?.selected?.id;
    bd?.cycle(1);
    const proto1 = bd?.selected?.id;
    bd?.select('short_circuit');
    ui.setVisorBracket({
      x: 420, y: 260, title: 'ARCHON SOVEREIGN', kind: 'CONSTRUCT · APEX BOSS',
      tactical: 'AEGIS SHIELDS · BREAK W/ LANCE OR IBIS', dist: 24, progress: 1,
      scanned: true, isHostile: true, tagged: true, hp: 480, maxHp: 600,
      breach: { ram: 100, maxRam: 100, name: 'SHORT CIRCUIT', cost: 35, ready: true, canCycle: true },
    });
    const breachShown = !byId('visorBracketBreach').hidden
      && byId('visorBracketBreach').textContent.includes('SHORT CIRCUIT');
    ui.setVisorBracket(null);
    codex.setWingmanMode('aegis');
    wm?.setMode('aegis');
    codex.flush();
    const saveWing = JSON.parse(localStorage.getItem('solistation-codex-v1'));
    // Cycle Photo Mode filter 4 times from 0 -> 4 (MOEBIUS INK) and wrap to 0
    const filterBtn = byId('photoFilterBtn');
    const seenFilters = [];
    for (let i = 0; i < 5; i++) {
      filterBtn.click();
      seenFilters.push(filterBtn.textContent);
    }
    // Unified Boss Bar verified live against Cinder Verge Sector Frigate engagement & clear
    const unifiedBossOk = frigateBossShown && frigateBossCleared;
    check(
      'Neural Resonance wires Breach Deck, PIP-1 Wingman persistence, 5th Moebius Photo Filter, and Unified Boss Bar',
      ramBefore > 0
        && proto0 === 'short_circuit' && proto1 === 'optic_reboot'
        && breachShown
        && wm?.mode === 'aegis' && saveWing?.wingmanMode === 'aegis'
        && seenFilters.includes('FILTER: MOEBIUS INK') && ui.photoFilter === 0
        && unifiedBossOk,
      JSON.stringify({ ramBefore, proto0, proto1, breachShown, wmMode: wm?.mode, saveWing: saveWing?.wingmanMode, seenFilters, unifiedBossOk, frigateBossShown, frigateBossCleared, frigateBossTitle }),
    );
    codex.setWingmanMode('overwatch');
    wm?.setMode('overwatch');

    check('Starship Harmonic EMP Nova strips live Sector Frigate shields in Cinder Verge deep space', empFired);

    // Stellar Vanguard Deep-Space Anomaly (Cinder Verge Derelict Freighter) + 8th Trophy Relic + uSingularity shader + Mythic Frames
    const anomalyObj = deepSpace.anomaly;
    const hadAnomalyPods = Boolean(anomalyObj?.active && anomalyObj.kind === 'freighter' && anomalyObj.pods.length === 3);
    if (anomalyObj?.pods?.length) {
      for (const pod of anomalyObj.pods) {
        if (pod.alive) spaceMiner._hitFreighterPod(anomalyObj, pod, 10);
      }
    }
    const anomalyLogged = codex.anomalies.has('cinder-verge');
    const astralRelicLit = Boolean(a.trophies?.slots?.some((s) => s.id === 'anomaly' && s.unlocked));
    const hasSingularityUniform = 'uSingularity' in a.post.uniforms;
    tap(12);
    document.querySelector('#packBody [data-pack-tab="armory"]')?.click();
    const mythicSolaris = Boolean(document.querySelector('#packBody [data-frame-id="solaris"]'));
    const mythicTempest = Boolean(document.querySelector('#packBody [data-frame-id="tempest"]'));
    const ordnanceBayShown = Boolean(document.querySelector('#packBody .kit-ordnance') && document.querySelector('#packBody [data-craft-ordnance="stasis"]'));
    a.pack.add('beryl', 40);
    a.pack.add('quartz', 40);
    a.pack.add('core', 2);
    document.querySelector('#packBody [data-pack-tab="armory"]')?.click();
    document.querySelector('#packBody [data-craft-ordnance="stasis"]')?.click();
    const stasisEquipped = codex.ordnance?.equipped === 'stasis';
    tap(1);
    check(
      'Stellar Vanguard wires Deep-Space Derelict Freighter anomaly, 8th Astral Spire Relic, Mythic Solaris/Tempest frames & uSingularity shader',
      hadAnomalyPods && anomalyLogged && astralRelicLit && hasSingularityUniform && mythicSolaris && mythicTempest,
      JSON.stringify({ hadAnomalyPods, anomalyLogged, astralRelicLit, hasSingularityUniform, mythicSolaris, mythicTempest }),
    );

    // Prism Horizon live E2E: Deep-Space Solar Slipstream Boost Rings, Tactical Ordnance Bay,
    // Serath Harmonic Sky-Rail network & 9th Rail Crest Trophy Relic
    const hadSlipRings = Boolean(anomalyObj?.slipstreamRings?.length === 3);
    if (hadSlipRings) {
      for (const ring of anomalyObj.slipstreamRings) {
        shuttle.group.position.copy(ring.pos);
        step(2);
      }
    }
    const slipChainDone = Boolean(anomalyObj?.slipstreamCompleted);
    const rails = a.skyRails;
    const hadRails = Boolean(rails?.lines?.length === 3 && rails?.terminals?.length === 6);
    if (hadRails) {
      codex.recordSkyRail('rail-grove');
      a.trophies?.sync(codex);
    }
    const railRelicLit = Boolean(a.trophies?.slots?.some((s) => s.id === 'skyRail' && s.unlocked));
    check(
      'Prism Horizon wires Tactical Ordnance Armory Bay, Solar Slipstream Ring chains, Serath Sky-Rail Network & 9th Rail Crest Relic',
      ordnanceBayShown && stasisEquipped && hadSlipRings && slipChainDone && hadRails && railRelicLit,
      JSON.stringify({ ordnanceBayShown, stasisEquipped, hadSlipRings, slipChainDone, hadRails, railRelicLit }),
    );

    // Aether Chrome live E2E: Floating Aether Sky-Islands + 10th Aether Crown Relic,
    // Mythic Glacier/Eclipse Armory cards, Exocraft Tech Bay crafting & PIP-1 Harmonic Echo Twin
    const islands = a.skyIslands;
    const hadIslands = Boolean(islands?.islands?.length === 3 && islands?.obstacles?.length === 3);
    if (hadIslands) {
      islands.claim('aether-solar');
      codex.recordSkyIsland('aether-solar');
      a.trophies?.sync(codex);
    }
    const aetherRelicLit = Boolean(a.trophies?.slots?.some((s) => s.id === 'skyIsland' && s.unlocked));
    a.pack.add('ferrite', 40);
    a.pack.add('beryl', 40);
    tap(12);
    document.querySelector('#packBody [data-pack-tab="armory"]')?.click();
    const mythicGlacier = Boolean(document.querySelector('#packBody [data-frame-id="glacier"]'));
    const mythicEclipse = Boolean(document.querySelector('#packBody [data-frame-id="eclipse"]'));
    document.querySelector('#packBody [data-pack-tab="tech"]')?.click();
    const exocraftBayShown = Boolean(document.querySelector('#packBody .kit-exocraft'));
    document.querySelector('#packBody [data-craft-exocraft="repulsor_overdrive"]')?.click();
    const exocraftCrafted = Boolean(codex.exocraftMods?.equipped?.includes('repulsor_overdrive'));
    const echoBtn = document.querySelector('#packBody [data-wingman-mode="echo"]');
    echoBtn?.click();
    const echoWired = codex.wingmanMode === 'echo';
    tap(1);
    codex.setWingmanMode('overwatch');
    wm?.setMode('overwatch');
    check(
      'Aether Chrome wires Floating Sky-Islands, 10th Aether Crown Relic, Mythic Glacier/Eclipse, Exocraft Tech Bay & PIP-1 Echo',
      hadIslands && aetherRelicLit && mythicGlacier && mythicEclipse && exocraftBayShown && exocraftCrafted && echoWired,
      JSON.stringify({ hadIslands, aetherRelicLit, mythicGlacier, mythicEclipse, exocraftBayShown, exocraftCrafted, echoWired }),
    );

    // Harmonic Overdrive live E2E: First Choir Resonance Vault Sanctuaries + 11th Choir Key Relic,
    // Exo-Suit Loadout Presets & Foundry Trait in Armory DOM, 5 Netrunner Breach Protocols & Anomaly Harmonic Beacon
    const vaults = a.choirVaults;
    const hadVaults = Boolean(vaults?.vaults?.length === 3 && vaults?.obstacles?.length === 12);
    if (hadVaults) {
      vaults.unseal('vault-embers');
      codex.recordChoirVault('vault-embers');
      a.trophies?.sync(codex);
    }
    const choirRelicLit = Boolean(a.trophies?.slots?.some((s) => s.id === 'choirVault' && s.unlocked));
    const breachDeckObj = a.breachDeck;
    const breachHijackOk = Boolean(breachDeckObj?.select?.('neural_hijack') && breachDeckObj.selected?.id === 'neural_hijack');
    const breachPingOk = Boolean(breachDeckObj?.select?.('choir_ping') && breachDeckObj.selected?.id === 'choir_ping');
    breachDeckObj?.select?.('short_circuit');
    const hadAnomalyBeacon = Boolean(anomalyObj?.beacon);
    if (hadAnomalyBeacon && !anomalyObj.beaconClaimed) {
      anomalyObj.update(0.1, 4.0, anomalyObj.beacon.pos.clone());
    }
    const beaconClaimed = Boolean(anomalyObj?.beaconClaimed);
    tap(12);
    document.querySelector('#packBody [data-pack-tab="armory"]')?.click();
    const foundryTraitShown = Boolean(document.querySelector('#packBody .kit-foundry-trait'));
    const loadoutBayShown = Boolean(document.querySelector('#packBody .kit-loadouts'));
    document.querySelector('#packBody [data-save-loadout="slot1"]')?.click();
    const loadoutSaved = Boolean(codex.loadouts?.slot1?.frame);
    document.querySelector('#packBody [data-apply-loadout="slot2"]')?.click();
    const loadoutSwapped = codex.actionSkill === 'singularity' && codex.wingmanMode === 'echo';
    document.querySelector('#packBody [data-apply-loadout="slot1"]')?.click();
    tap(1);
    check(
      'Harmonic Overdrive wires Choir Vaults, 11th Choir Key Relic, Loadout Presets, Foundry Traits, 5 Breach Protocols & Harmonic Beacon',
      hadVaults && choirRelicLit && breachHijackOk && breachPingOk && hadAnomalyBeacon && beaconClaimed && foundryTraitShown && loadoutBayShown && loadoutSaved && loadoutSwapped,
      JSON.stringify({ hadVaults, choirRelicLit, breachHijackOk, breachPingOk, hadAnomalyBeacon, beaconClaimed, foundryTraitShown, loadoutBayShown, loadoutSaved, loadoutSwapped }),
    );

    // Solstice Frontier live E2E: Pilot Relics & Set Synergy Bay, Meadow Glimmer Companion + 12th Glimmer Crest Relic,
    // Operation Tactical Mutators UI, 3D Field Dispatch Props, and 16-recipe Base Tech (Relay/Silo/Door/Warp Gate)
    const hadDispatchProps = Boolean(a.dispatchProps && a.dispatchProps.jammers?.length === 2);
    const hadCompanion = Boolean(a.glimmerCompanion);
    a.pack.add('sungold', 40);
    a.pack.add('ferrite', 40);
    a.pack.add('core', 3);
    ui.togglePanel(true);
    ui.setHubTab?.('skills');
    byId('pilotRelicSwitch')?.click();
    const relicCards = document.querySelectorAll('#pilotRelics [data-relic-craft], #pilotRelics [data-relic-equip]').length;
    document.querySelector('#pilotRelics [data-relic-craft="solaris_core"]')?.click();
    const relicForged = Boolean(codex.relics?.owned?.includes('solaris_core'));
    document.querySelector('#pilotRelics [data-companion-toggle]')?.click();
    const companionBonded = Boolean(codex.companion?.bonded && a.glimmerCompanion?.active);
    a.trophies?.sync(codex);
    const glimmerRelicLit = Boolean(a.trophies?.slots?.some((s) => s.id === 'glimmerBond' && s.unlocked));
    document.querySelector('#pilotRelics [data-companion-pet]')?.click();
    const companionPetted = Boolean(codex.companion?.pets >= 1 && a.glimmerCompanion?.hasLuck);
    byId('pilotRelicSwitch')?.click();
    ui.setHubTab?.('world');
    const mutBtns = document.querySelectorAll('#opsMutatorBar [data-op-mutator]');
    const hadMutators = mutBtns.length === 6;
    mutBtns[0]?.click();
    mutBtns[1]?.click();
    const mutSelected = ui.opsMutators?.length === 2;
    mutBtns[0]?.click();
    mutBtns[1]?.click();
    ui.togglePanel(false);
    check(
      'Solstice Frontier wires Relics & Set Synergy Bay, Glimmer Companion + 12th Trophy, 6 Op Mutators & 3D Dispatch Props',
      hadDispatchProps && hadCompanion && relicCards === 9 && relicForged && companionBonded && glimmerRelicLit && companionPetted && hadMutators && mutSelected,
      JSON.stringify({ hadDispatchProps, hadCompanion, relicCards, relicForged, companionBonded, glimmerRelicLit, companionPetted, hadMutators, mutSelected }),
    );

    // Apex Eclipse live E2E: 5-Tier Wanted Heat HUD, 16m Roaming Siege Colossus + 13th Titan Crest Relic,
    // Deep-Space Dreadnought in Cinder Verge + 14th Dreadnought Core Relic, Contraband Protocols Bay,
    // Procedural Weapon Anointment Forge, Orbital Trade Exchange & Post-Processing Crit/Impact Uniforms
    const hadColossus = Boolean(a.colossus && a.colossus.vents?.length === 2);
    const hadWanted = Boolean(a.wanted);
    if (a.wanted) {
      a.wanted.addHeat(40, { source: 'e2e', minTier: 2 });
    }
    const wantedHudVisible = Boolean(byId('wantedHud') && !byId('wantedHud').hidden);
    a.wanted?.purgeNetwork?.({ reason: 'e2e' });
    const wantedPurged = Boolean(byId('wantedHud')?.hidden && codex.wantedPurges >= 1);
    const hadDreadnought = Boolean(deepSpace?.dreadnought?.active && deepSpace.dreadnought.subsystems?.length === 5);
    if (hadDreadnought) {
      for (const s of deepSpace.dreadnought.subsystems) {
        if (s.kind === 'shieldGen' && s.alive) deepSpace.dreadnought.hitSubsystem(s, 50);
      }
      if (deepSpace.dreadnought.citadel.exposed) deepSpace.dreadnought.hitSubsystem(deepSpace.dreadnought.citadel, 200);
    }
    const dreadDown = Boolean(codex.dreadnoughts?.has('cinder-verge'));
    const dreadRelicLit = Boolean(a.trophies?.slots?.some((s) => s.id === 'dreadnought' && s.unlocked));
    if (hadColossus) {
      a.colossus.damage(200, { part: 'vent', ventIdx: 0 });
      a.colossus.damage(200, { part: 'vent', ventIdx: 1 });
      a.colossus.damage(1200, { part: 'core' });
    }
    const colossusDown = Boolean(codex.colossusKills >= 1);
    const titanRelicLit = Boolean(a.trophies?.slots?.some((s) => s.id === 'colossus' && s.unlocked));
    a.pack.add('sungold', 50);
    a.pack.add('beryl', 40);
    a.pack.add('ferrite', 40);
    a.pack.add('core', 4);
    ui.togglePanel(true);
    ui.setHubTab?.('skills');
    byId('pilotRelicSwitch')?.click();
    const cbCards = document.querySelectorAll('#pilotRelics .cb-card').length;
    document.querySelector('#pilotRelics [data-contraband-craft="blackwall_daemon"]')?.click();
    const cbEquipped = codex.contraband?.equippedProtocol === 'blackwall_daemon';
    byId('pilotRelicSwitch')?.click();
    ui.togglePanel(false);
    tap(12);
    document.querySelector('#packBody [data-pack-tab="armory"]')?.click();
    document.querySelector('#packBody [data-forge-anointment]')?.click();
    const anointmentForged = Boolean(codex.contraband?.forgeCount >= 1);
    document.querySelector('#packBody [data-pack-tab="refine"]')?.click();
    const tradeBtns = document.querySelectorAll('#packBody [data-orbital-trade]').length;
    document.querySelector('#packBody [data-orbital-trade="sell_ferrite"]')?.click();
    const tradeDone = Boolean(codex.contraband?.trades >= 1);
    tap(1);
    const hasApexUniforms = 'uCritPulse' in a.post.uniforms && 'uImpactPulse' in a.post.uniforms;
    check(
      'Apex Eclipse wires Wanted HUD, Siege Colossus + Titan Crest, Dreadnought + Core Relic, Contraband Bay, Anointment Forge & Orbital Trade',
      hadColossus && hadWanted && wantedHudVisible && wantedPurged && hadDreadnought && dreadDown && dreadRelicLit && colossusDown && titanRelicLit && cbCards === 6 && cbEquipped && anointmentForged && tradeBtns === 6 && tradeDone && hasApexUniforms,
      JSON.stringify({ hadColossus, hadWanted, wantedHudVisible, wantedPurged, hadDreadnought, dreadDown, dreadRelicLit, colossusDown, titanRelicLit, cbCards, cbEquipped, anointmentForged, tradeBtns, tradeDone, hasApexUniforms }),
    );

    // Crucible & Fleet E2E checks: Combat Style HUD + Second Wind, Crucible Wave/Augment/Trophy,
    // Apex Mastery token spend, Shearwater Fleet Command + Trophy, Tactical Quick-Wheel & Post FX.
    const hadFlow = Boolean(a.combatFlow);
    a.combatFlow?.addAction('execution', { isKill: true });
    a.combatFlow?.addAction('parry');
    a.combatFlow?.addAction('reaction');
    a.combatFlow?.addAction('airKill', { isKill: true });
    a.combatFlow?.enterLastStand();
    ui.setStyleRank?.(a.combatFlow?.snapshot());
    ui.setLastStand?.(a.combatFlow?.snapshot());
    const styleHudVisible = Boolean(byId('styleRankHud') && !byId('styleRankHud').hidden);
    const lastStandVisible = Boolean(byId('lastStandHud') && !byId('lastStandHud').hidden);
    const sw = a.combatFlow?.trySecondWind('e2e');
    if (sw) a.gear?.applySecondWind?.(sw);
    ui.setLastStand?.(a.combatFlow?.snapshot());
    const secondWindOk = Boolean(sw && codex.secondWinds >= 1 && byId('lastStandHud')?.hidden);

    const hadArena = Boolean(a.crucibleArena && a.crucibleArena.launchPads?.length === 2);
    const hadRunner = Boolean(a.crucibleRunner);
    if (hadRunner) {
      const s1 = a.crucibleRunner.start({ seed: 9 });
      for (let i = 0; i < s1.raiders; i++) a.crucibleRunner.recordKill(1);
    }
    const draftCards = document.querySelectorAll('#crucibleDraft [data-crucible-augment]').length;
    document.querySelector('#crucibleDraft [data-crucible-augment]')?.click();
    if (hadRunner) {
      const w2 = a.crucibleRunner.remaining;
      for (let i = 0; i < w2; i++) a.crucibleRunner.recordKill(1);
      document.querySelector('#crucibleDraft [data-crucible-augment]')?.click();
      const w3 = a.crucibleRunner.remaining;
      for (let i = 0; i < w3; i++) a.crucibleRunner.recordKill(1);
      document.querySelector('#crucibleDraft [data-crucible-extract]')?.click();
    }
    const crucibleRelicLit = Boolean(codex.crucible?.bestWave >= 3 && a.trophies?.slots?.some((s) => s.id === 'crucible' && s.unlocked));

    a.pack.add('sungold', 120);
    a.pack.add('beryl', 80);
    a.pack.add('ferrite', 80);
    a.pack.add('quartz', 80);
    a.pack.add('core', 3);
    codex.mastery.xp = Math.max(codex.mastery.xp || 0, 800);
    ui.togglePanel(true);
    ui.setHubTab?.('skills');
    byId('pilotMasterySwitch')?.click();
    const masteryCards = document.querySelectorAll('#pilotMastery .mastery-card').length;
    document.querySelector('#pilotMastery [data-mastery-spend="weapon"]')?.click();
    const masterySpent = (codex.mastery?.stats?.weapon || 0) >= 1;
    byId('pilotFleetSwitch')?.click();
    const fleetCards = document.querySelectorAll('#pilotFleet .fleet-card').length;
    document.querySelector('#pilotFleet [data-fleet-recruit="meridian"]')?.click();
    const frigateRecruited = Boolean(codex.fleet?.owned?.includes('meridian'));
    document.querySelector('#pilotFleet [data-fleet-dispatch="meridian"]')?.click();
    const exp = codex.fleet?.active?.find((e) => e.frigateId === 'meridian');
    if (exp) exp.elapsed = exp.duration;
    codex.fleet.completedCount = Math.max(codex.fleet.completedCount || 0, 2);
    byId('pilotFleetSwitch')?.click();
    byId('pilotFleetSwitch')?.click();
    document.querySelector('#pilotFleet [data-fleet-claim="meridian"]')?.click();
    const fleetRelicLit = Boolean(codex.fleet?.completedCount >= 3 && a.trophies?.slots?.some((s) => s.id === 'fleet' && s.unlocked));
    byId('pilotFleetSwitch')?.click();
    ui.togglePanel(false);

    a.quickWheel?.show();
    const wheelSlices = document.querySelectorAll('#quickWheel [data-wheel-slice]').length;
    const wheelOpened = Boolean(a.quickWheel?.open && !byId('quickWheel')?.hidden);
    a.quickWheel?.close();
    const wheelClosed = Boolean(!a.quickWheel?.open && byId('quickWheel')?.hidden);
    const hasCrucibleUniforms = 'uLastStand' in a.post.uniforms && 'uRain' in a.post.uniforms;

    check(
      'Crucible & Fleet wires Style/Second Wind HUD, Crucible Arena + Draft + Crown Relic, Apex Mastery, Fleet Command + Astrolabe Relic, Tactical Quick-Wheel & Post FX',
      hadFlow && styleHudVisible && lastStandVisible && secondWindOk && hadArena && hadRunner && draftCards === 3 && crucibleRelicLit && masteryCards === 6 && masterySpent && fleetCards === 4 && frigateRecruited && fleetRelicLit && wheelSlices === 8 && wheelOpened && wheelClosed && hasCrucibleUniforms,
      JSON.stringify({ hadFlow, styleHudVisible, lastStandVisible, secondWindOk, hadArena, hadRunner, draftCards, crucibleRelicLit, masteryCards, masterySpent, fleetCards, frigateRecruited, fleetRelicLit, wheelSlices, wheelOpened, wheelClosed, hasCrucibleUniforms }),
    );

    // Astral Vanguard E2E checks: Split-Reality Dual-Polarity Shifter + live platform collision toggle + HUD + Equinox Prism trophy,
    // Armored Sentinel Cargo Convoy Heist + 5-pillar Lootsplosion + Convoy Crest trophy, Live 3D Capital Fleet Formation & Broadside Support, & Adaptive DynamicScore.
    const hadPhase = Boolean(a.phaseShift && a.phaseShift.sanctums?.length === 3);
    const hadConvoy = Boolean(a.convoy && a.convoy.locks?.length === 3);
    const hadLoot = Boolean(a.lootBeams);
    const hadFleet3D = Boolean(a.fleetFormation && a.fleetFormation.ships?.size === 4);
    const hadScore = Boolean(a.dynamicScore);

    const ps0 = a.phaseShift?.sanctums?.[0];
    const solarPlat = ps0?.platforms?.find((p) => p.polarity === 'solar');
    const voidPlat = ps0?.platforms?.find((p) => p.polarity === 'void');
    const phaseStartOk = Boolean(solarPlat?.obstacle?.active && !voidPlat?.obstacle?.active);
    const shifted = a.phaseShift?.toggle();
    ui.setPhaseShift?.({ visible: true, polarity: shifted?.polarity, claimed: a.phaseShift?.claimedCount || 0 });
    const phaseSwapOk = Boolean(shifted?.polarity === 'void' && !solarPlat?.obstacle?.active && voidPlat?.obstacle?.active);
    const phaseHudVisible = Boolean(byId('phaseShiftHud') && !byId('phaseShiftHud').hidden && byId('phaseShiftTitle')?.textContent === 'VOID ASTRAL');
    ui.setPhaseShift?.(null);
    const claimedSanctum = a.phaseShift?.claim('sanctum-solar');
    if (claimedSanctum) {
      codex.recordPhaseSanctum('sanctum-solar');
      a.trophies?.sync(codex);
    }
    const sanctumRelicLit = Boolean(codex.phaseSanctums?.has('sanctum-solar') && a.trophies?.slots?.some((s) => s.id === 'sanctum' && s.unlocked));

    let convoyLootCount = 0;
    if (hadConvoy) {
      a.convoy.breach();
      for (const lock of a.convoy.locks) {
        a.convoy.damage({ kind: 'lock', target: lock, crit: true }, 240);
      }
      convoyLootCount = a.lootBeams?.activeCount || 0;
    }
    const convoyRelicLit = Boolean(codex.convoyBreaches >= 1 && a.trophies?.slots?.some((s) => s.id === 'convoy' && s.unlocked));
    const fleetSupportOk = Boolean(a.fleetFormation?.deploySupport(new a.THREE.Vector3(0, 1100, 0), codex.fleet));
    a.fleetFormation?.recallSupport();
    a.phaseShift?.toggle('solar', { force: true });

    check(
      'Astral Vanguard wires Dual-Polarity Shifter + live collision swap + Equinox Prism, Armored Convoy + Lootsplosion + Convoy Crest, 3D Capital Fleet Support & Dynamic Score',
      hadPhase && hadConvoy && hadLoot && hadFleet3D && hadScore && phaseStartOk && phaseSwapOk && phaseHudVisible && sanctumRelicLit && convoyLootCount >= 5 && convoyRelicLit && fleetSupportOk,
      JSON.stringify({ hadPhase, hadConvoy, hadLoot, hadFleet3D, hadScore, phaseStartOk, phaseSwapOk, phaseHudVisible, sanctumRelicLit, convoyLootCount, convoyRelicLit, fleetSupportOk }),
    );

    check('side expeditions leave the campaign on chapter one', a.missions.evaluate().active.num === 1);
  } finally {
    delete navigator.getGamepads;
    gamepad.update(1 / 60);
  }
  return results;
}
