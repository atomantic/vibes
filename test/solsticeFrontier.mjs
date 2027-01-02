// Pure-Node unit tests for Solstice Frontier expansion:
// - Deep-Space onBeaconClaim forwarding fix & Derelict Freighter Exposed Reactor Core
// - Living Base Architecture (Auto-Sliding Doorway, BFS Power Relay Mast, Resource Silo, Harmonic Warp Gate)
// - Physical 3D Field Dispatch Props (Survey Mule convoy, destructible Jammer Pylons, Cryo-Core, Erratic Relic)
// - Operation Tactical Mutators (6 stackable directives, live multipliers, payout scaling, Codex persistence)
// - Harmonic Aspect Relics & 2pc/3pc Set Bonuses + Loadout Preset integration
// - Bonded Meadow Glimmer Companion + 12th Kestrel Trophy Relic (Glimmer Crest)
import assert from 'node:assert/strict';
import { registerThreeLoader, mockLocalStorage } from './helpers.mjs';

registerThreeLoader();
mockLocalStorage();

const THREE = await import('three');
const { DeepSpace } = await import('../src/deepSpace.js');
const { FREIGHTER_CORE_REWARD, ANOMALY_BEACON_REWARD } = await import('../src/deepSpaceAnomalies.js');
const { SpaceMiner } = await import('../src/spaceMining.js');
const { BaseBuilder, TECH_RECIPES, SILO_CAP, POWER_RANGE } = await import('../src/baseBuild.js');
const { BuildMode, BUILD_ORDER } = await import('../src/buildMode.js');
const { DispatchWorldProps } = await import('../src/dispatchProps.js');
const { FieldDispatchSystem } = await import('../src/dispatches.js');
const {
  MUTATORS, MUTATOR_IDS, MUTATOR_BY_ID, normalizeMutators,
  mutatorRewardBonus, computeMutatorEffects, gradeOperation, OperationRunner, readOperations,
} = await import('../src/operations.js');
const {
  RELIC_SLOTS, RELIC_SETS, ASPECT_RELICS, RELIC_IDS, RELIC_BY_ID,
  readRelics, relicOwned, relicEquipped, equippedRelicIds,
  computeRelicMods, craftRelicBlocked, craftRelic, grantRelic, equipRelic,
} = await import('../src/relics.js');
const { saveLoadout, applyLoadout, loadoutSummary } = await import('../src/loadouts.js');
const { GlimmerCompanion, COMPANION_VARIANTS, readCompanion, LUCK_DURATION } = await import('../src/companions.js');
const { TrophyPedestal, TROPHY_SPECS } = await import('../src/trophies.js');
const { Codex, validateCodexBackup } = await import('../src/codex.js');
const { Pack } = await import('../src/inventory.js');
const { SYSTEM_BY_ID } = await import('../src/worldData.js');

// --- 1. Deep-Space onBeaconClaim bugfix & Derelict Freighter Exposed Reactor Core ---
{
  const scene = new THREE.Scene();
  const ds = new DeepSpace(scene);
  const sys = SYSTEM_BY_ID['aurelia-drift']; // freighter system
  ds.enter(sys);
  assert.ok(ds.anomaly?.active && ds.anomaly.kind === 'freighter', 'aurelia-drift spawns freighter anomaly');
  assert.ok(ds.anomaly.core && !ds.anomaly.core.exposed && ds.anomaly.core.alive, 'freighter reactor core starts sealed');
  assert.equal(ds.anomaly.hitCore(5), false, 'sealed reactor core cannot be damaged before pods crack');

  // Verify DeepSpace.update forwards onBeaconClaim properly (fixes dropped callback bug)
  let beaconClaimInfo = null;
  ds.update(0.1, 1.0, ds.anomaly.beacon.pos.clone(), ds.anomaly.beacon.pos.clone(), {
    onBeaconClaim: (_b, info) => { beaconClaimInfo = info; },
  });
  assert.ok(beaconClaimInfo, 'DeepSpace.update forwards onBeaconClaim to DeepSpaceAnomaly');
  assert.deepEqual(beaconClaimInfo.reward, ANOMALY_BEACON_REWARD);
  assert.equal(ds.anomaly.beaconClaimed, true);

  // Shatter all 3 freighter cargo pods -> Reactor Core exposes!
  for (const pod of ds.anomaly.pods) ds.anomaly.hitPod(pod, 10);
  assert.equal(ds.anomaly.remainingPods, 0);
  assert.equal(ds.anomaly.core.exposed, true, 'shattering all 3 pods exposes freighter reactor core');

  // Raycast hit & shatter via SpaceMining
  const corePos = ds.anomaly.core.pos;
  const origin = corePos.clone().add(new THREE.Vector3(0, 0, 25));
  const dir = corePos.clone().sub(origin).normalize();
  const hit = ds.anomaly.rayHitCore(origin, dir, 50);
  assert.ok(hit && hit.core === ds.anomaly.core, 'rayHitCore locks onto exposed freighter core');

  const codex = new Codex({ persist: false, listen: false });
  const pack = new Pack(codex);
  let coreEvent = null;
  const miner = new SpaceMiner(scene, {
    space: ds,
    pack,
    onEvent: (ev, data) => { if (ev === 'freighterCoreCrack') coreEvent = data; },
  });
  assert.equal(miner._hitFreighterCore(ds.anomaly, 5), true, 'SpaceMining cracks exposed freighter core');
  assert.equal(ds.anomaly.core.alive, false);
  assert.equal(ds.anomaly.core.cracked, true);
  assert.ok(coreEvent, 'freighterCoreCrack event fired');
  assert.equal(pack.count('sungold'), FREIGHTER_CORE_REWARD.sungold);
  assert.equal(pack.count('core'), FREIGHTER_CORE_REWARD.core);
  assert.equal(pack.count('beryl'), FREIGHTER_CORE_REWARD.beryl);

  // Update expands & finishes core detonation blast ring cleanly
  ds.update(0.5, 2.0, origin, origin);
  ds.update(0.8, 2.8, origin, origin);
  assert.equal(ds.anomaly.core.blastAge, -1, 'core blast animation completes cleanly');
  ds.leave();
}

// --- 2. Living Frontier Base Tech: Door, Multi-Hop Relay, Resource Silo & Warp Gate ---
{
  assert.equal(Object.keys(TECH_RECIPES).length, 18, '18 base recipes defined');
  assert.equal(BUILD_ORDER.length, 18, 'BuildMode exposes all 18 base recipes');
  for (const kind of ['door', 'relay', 'silo', 'teleporter']) {
    assert.ok(TECH_RECIPES[kind], `TECH_RECIPES.${kind} exists`);
    assert.ok(BUILD_ORDER.includes(kind), `BUILD_ORDER includes ${kind}`);
  }

  const scene = new THREE.Scene();
  const base = new BaseBuilder(scene, { persist: false, ground: () => 0 });
  const bm = new BuildMode(scene, base, { ground: () => 0 });

  // Multi-hop BFS power chain: Reactor (0,0) -> Relay1 (24,0) -> Relay2 (48,0) -> Silo (70,0) & Miner (72,0) & Warp Gate (68,4)
  const reactor = base.deploy('reactor', new THREE.Vector3(0, 0, 0));
  const relay1 = base.deploy('relay', new THREE.Vector3(24, 0, 0));
  const relay2 = base.deploy('relay', new THREE.Vector3(48, 0, 0));
  const silo = base.deploy('silo', new THREE.Vector3(70, 0, 0));
  const miner = base.deploy('miner', new THREE.Vector3(72, 0, 0));
  const gate = base.deploy('teleporter', new THREE.Vector3(68, 0, 4));
  const door = base.deploy('door', new THREE.Vector3(10, 0, 10));

  assert.ok(reactor.pos.distanceTo(miner.pos) > POWER_RANGE * 2, 'miner is beyond direct reactor range');
  base.update(0.1, 1.0, { controls: { mode: 'walk', pos: new THREE.Vector3(0, 0, 0) } });
  assert.equal(relay1.powered, true, 'first relay receives power from reactor');
  assert.equal(relay2.powered, true, 'second relay chains power via multi-hop BFS');
  assert.equal(silo.powered, true, 'distant silo powered through 2 relays');
  assert.equal(miner.powered, true, 'distant miner powered through 2 relays');
  assert.equal(gate.powered, true, 'distant warp gate powered through 2 relays');
  assert.equal(miner.gridId, silo.gridId, 'miner and silo share the same power grid id');

  // Automated miner -> linked Resource Silo piping when player is far away
  miner.timer = 17.95;
  let siloFillData = null;
  base.update(0.2, 2.0, {
    controls: { mode: 'walk', pos: new THREE.Vector3(-40, 0, -40) },
    onSiloFill: (added) => { siloFillData = added; },
  });
  assert.ok(siloFillData && siloFillData.quartz > 0 && siloFillData.sungold > 0, 'remote miner auto-pipes harvest into linked Resource Silo');
  assert.equal(silo.stored.quartz, siloFillData.quartz);
  assert.equal(silo.stored.sungold, siloFillData.sungold);
  assert.ok(silo.stored.quartz <= SILO_CAP.quartz && silo.stored.sungold <= SILO_CAP.sungold);
  assert.equal(base.nearestSilo(new THREE.Vector3(70, 0, 1)), silo, 'nearestSilo locates non-empty silo');

  const codex = new Codex({ persist: false, listen: false });
  const pack = new Pack(codex);
  const collected = base.collectSilos(pack);
  assert.equal(collected.quartz, siloFillData.quartz);
  assert.equal(collected.sungold, siloFillData.sungold);
  assert.equal(silo.stored.quartz, 0, 'silo emptied after collectSilos');
  assert.equal(pack.count('quartz'), siloFillData.quartz);

  // Auto-sliding Doorway Bulkhead opens on approach & clears center span
  assert.deepEqual(door.obstacle.span(0), { y0: 0, y1: 3.25 }, 'closed door blocks center opening');
  let slideEvent = null;
  for (let i = 0; i < 6; i++) {
    base.update(0.1, 3 + i * 0.1, {
      controls: { mode: 'walk', pos: new THREE.Vector3(10, 0, 11.5) },
      onDoorSlide: (_d, open) => { slideEvent = open; },
    });
  }
  assert.equal(slideEvent, true, 'door slides open on player approach');
  assert.ok(door.doorOpen > 0.55);
  assert.deepEqual(door.obstacle.span(0), { y0: 2.52, y1: 3.25 }, 'open door clears walkable center span');
  assert.deepEqual(door.obstacle.span(1.4), { y0: 0, y1: 3.25 }, 'side jambs remain solid while door is open');

  // Harmonic Warp Gate appears in Fast-Travel targets and nearestTeleporter
  assert.equal(base.nearestTeleporter(new THREE.Vector3(68, 0, 5)), gate);
  assert.ok(base.getFastTravelTargets().some((t) => t.kind === 'teleporter' && t.name === 'Harmonic Warp Gate'));

  // BuildMode power preview detects links to powered Relay Masts
  bm.active = true;
  bm.kind = 'turret';
  bm.targetPos.set(54, 0, 0);
  bm._updatePowerPreview();
  assert.ok(bm.powerLinks >= 1, 'BuildMode power preview links consumers to powered Relay Masts');
  bm.dispose();
  base.dispose();
}

// --- 3. Physical 3D Field Dispatch Props (Escort, Jammer Pylons, Courier, Triage) ---
{
  const scene = new THREE.Scene();
  const sys = new FieldDispatchSystem({ offerInterval: 10, offerTtl: 30 });
  let destroyedHazard = null;
  const props = new DispatchWorldProps(scene, {
    ground: () => -2,
    onJammerDestroyed: (_slot, info) => {
      destroyedHazard = info;
      sys.clearHazardNear(info.pos, 48);
    },
  });

  // Escort archetype + destructible Jammer Pylon
  const job = sys.requestDispatch({ archetype: 'escort', anchor: { x: 0, z: 0 } });
  assert.ok(job && sys.acceptOffer());
  props.update(0.1, 1.0, { visible: true, job: sys.active, playerPos: new THREE.Vector3(0, -2, 0) });
  assert.equal(props.convoy.visible, true, 'escort convoy 3D mesh visible');
  // Activate first hazard
  sys.active.hazards[0].active = true;
  props.update(0.1, 1.2, { visible: true, job: sys.active, playerPos: new THREE.Vector3(0, -2, 0) });
  assert.equal(props.activeJammers.length, 1, 'active escort hazard spawns 3D Jammer Pylon');
  const jammer = props.activeJammers[0];
  const rayOrigin = jammer.pos.clone().add(new THREE.Vector3(0, 2.85, 10));
  const rayDir = new THREE.Vector3(0, 0, -1);
  const hit = props.hit(rayOrigin, rayDir, 25);
  assert.ok(hit && hit.target === jammer && hit.crit === true, 'raycast hits Jammer Pylon crystal weakpoint');
  const dmgRes = props.damageJammer(jammer, 120);
  assert.equal(dmgRes.destroyed, true, 'shattering Jammer Pylon clears hazard');
  assert.ok(destroyedHazard && sys.active.hazards[0].cleared, 'onJammerDestroyed clears escort hazard state');
  sys.reset();

  // Courier archetype pickup -> deliver transition
  sys.requestDispatch({ archetype: 'courier', anchor: { x: 0, z: 0 } });
  sys.acceptOffer();
  props.update(0.1, 2.0, { visible: true, job: sys.active, playerPos: new THREE.Vector3(0, -2, 0) });
  assert.equal(props.courierBeacon.visible, true);
  assert.equal(props.canister.visible, true, 'Cryo-Core canister visible during pickup phase');
  sys.active.phase = 'deliver';
  props.update(0.1, 2.2, { visible: true, job: sys.active, playerPos: new THREE.Vector3(0, -2, 0) });
  assert.equal(props.canister.visible, false, 'canister hides once carried; drop beacon remains lit');
  sys.reset();

  // Triage archetype Erratic Relic + channeling tether
  sys.requestDispatch({ archetype: 'triage', anchor: { x: 0, z: 0 } });
  sys.acceptOffer();
  sys.active.phase = 'choice';
  sys.chooseTriage('stabilize');
  props.update(0.1, 3.0, { visible: true, job: sys.active, playerPos: new THREE.Vector3(5, -2, 5) });
  assert.equal(props.relic.visible, true, 'Triage Erratic Relic visible');
  assert.equal(props.channelLine.visible, true, 'harmonic siphon tether renders while channeling');
  props.dispose();
}

// --- 4. Operation Tactical Mutators ---
{
  assert.equal(MUTATORS.length, 6, '6 tactical mutators defined');
  assert.equal(MUTATOR_IDS.length, 6);
  for (const id of MUTATOR_IDS) assert.ok(MUTATOR_BY_ID[id], `MUTATOR_BY_ID.${id}`);
  assert.deepEqual(normalizeMutators(['low_gravity', 'bogus', 'low_gravity', 'storm_lock']), ['low_gravity', 'storm_lock']);

  const b0 = mutatorRewardBonus([]);
  const b2 = mutatorRewardBonus(['low_gravity', 'alchemy_surge']);
  const b6 = mutatorRewardBonus(MUTATOR_IDS);
  assert.equal(b0.rewardMul, 1.0);
  assert.equal(b0.bonusCores, 0);
  assert.equal(b2.rewardMul, 1.5);
  assert.equal(b2.bonusCores, 1);
  assert.equal(b6.rewardMul, 2.5);
  assert.equal(b6.bonusCores, 3);

  const eff = computeMutatorEffects(['alchemy_surge', 'low_gravity', 'storm_lock', 'volatile_foes', 'glass_vanguard', 'neural_overdrive']);
  assert.equal(eff.reactionDmgMul, 1.75);
  assert.equal(eff.gravityMul, 0.62);
  assert.equal(eff.forceStorm, true);
  assert.equal(eff.volatileBurst, 42);
  assert.equal(eff.outgoingMul, 1.45);
  assert.equal(eff.incomingMul, 1.45);
  assert.equal(eff.ramRegenMul, 2.0);

  const gBase = gradeOperation({ opId: 'dawnbreak', difficulty: 'veteran', elapsedSec: 120, downs: 0, mutators: [] });
  const gMut = gradeOperation({ opId: 'dawnbreak', difficulty: 'veteran', elapsedSec: 120, downs: 0, mutators: ['low_gravity', 'alchemy_surge'] });
  assert.ok(gMut.rewards.sungold > gBase.rewards.sungold, 'mutators amplify Sungold payout');
  assert.ok(gMut.rewards.core === gBase.rewards.core + 1, '2 mutators add +1 bonus Warden Core');
  assert.ok(gMut.rewards.xp > gBase.rewards.xp, 'mutators amplify Pilot XP');

  const runner = new OperationRunner();
  const started = runner.start('dawnbreak', 'apex', ['low_gravity', 'storm_lock']);
  assert.deepEqual(started.mutators, ['low_gravity', 'storm_lock']);
  assert.equal(runner.mutatorEffects.forceStorm, true);
  assert.ok(runner.getHudState({ hostilesRemaining: 2 }).label.includes('+2M'), 'HUD label reflects active mutator count');

  const codex = new Codex({ persist: false, listen: false });
  codex.recordOperationClear('dawnbreak', 'apex', 'gold', 110, ['low_gravity', 'storm_lock', 'volatile_foes']);
  const sanitized = readOperations(codex.operations);
  assert.equal(sanitized.dawnbreak.bestMutators, 3, 'bestMutators persists cleanly in readOperations');
}

// --- 5. Harmonic Aspect Relics, 2pc/3pc Set Bonuses & Loadout Presets ---
{
  assert.equal(RELIC_SLOTS.length, 3);
  assert.equal(Object.keys(RELIC_SETS).length, 3);
  assert.equal(ASPECT_RELICS.length, 9);
  assert.equal(RELIC_IDS.length, 9);

  const codex = new Codex({ persist: false, listen: false });
  const pack = new Pack(codex);
  assert.ok(craftRelicBlocked(pack, 'solaris_core'), 'cannot forge relic without materials');
  pack.add('sungold', 80);
  pack.add('ferrite', 80);
  pack.add('beryl', 80);
  pack.add('quartz', 80);
  pack.add('core', 6);

  assert.equal(craftRelic(pack, 'solaris_core'), true);
  assert.equal(relicOwned(codex, 'solaris_core'), true);
  assert.equal(relicEquipped(codex, 'solaris_core'), true);
  assert.equal(craftRelic(pack, 'solaris_conduit'), true);
  let rm = computeRelicMods(codex);
  assert.equal(rm.setCounts.solaris, 2);
  assert.ok(rm.weaponDmgMul > 1.25, 'Solaris 2pc stacks +15% weapon dmg atop Helios Heart +12%');
  assert.equal(rm.solarisNovaOn4thCrit, false);

  assert.equal(craftRelic(pack, 'solaris_crown'), true);
  rm = computeRelicMods(codex);
  assert.equal(rm.setCounts.solaris, 3);
  assert.equal(rm.solarisNovaOn4thCrit, true, 'Solaris 3pc unlocks 4th-Crit Solar Nova');
  assert.equal(rm.shieldBonus, 20);
  assert.equal(equippedRelicIds(codex).length, 3);

  // Grant Choir 3pc & test swap + Loadout snapshot/restore
  for (const id of ['choir_core', 'choir_conduit', 'choir_crown']) assert.equal(grantRelic(codex, id), true);
  assert.equal(saveLoadout(pack, 'slot1', { name: 'SOLARIS MAX' }), true);
  for (const id of ['choir_core', 'choir_conduit', 'choir_crown']) assert.equal(equipRelic(pack, id), true);
  const rmChoir = computeRelicMods(codex);
  assert.equal(rmChoir.setCounts.choir, 3);
  assert.equal(rmChoir.choirReactionRefund, true, 'Choir 3pc enables reaction RAM + Action Skill refund');
  assert.equal(rmChoir.ramMaxBonus, 25);

  // Re-apply slot1 loadout -> restores Solaris 3pc relics atomically
  const swapped = applyLoadout(pack, 'slot1');
  assert.equal(swapped.ok, true);
  assert.equal(computeRelicMods(codex).setCounts.solaris, 3, 'Loadout swap restores saved Relics');
  assert.equal(loadoutSummary(codex, 'slot1').relicCount, 3);

  // Backup validation accepts valid relics and rejects malformed relics
  const validBk = validateCodexBackup({ relics: { owned: ['solaris_core'], equipped: { core: 'solaris_core', conduit: null, crown: null } } });
  assert.equal(validBk.ok, true);
  assert.equal(validBk.hasProgress, true);
  const badBk = validateCodexBackup({ relics: { owned: [123], equipped: { badSlot: 'solaris_core' } } });
  assert.equal(badBk.ok, false);
  assert.deepEqual(readRelics({ owned: ['solaris_core', 'invalid'], equipped: { core: 'solaris_core', conduit: 'solaris_core' } }), {
    owned: ['solaris_core'],
    equipped: { core: 'solaris_core', conduit: null, crown: null },
  });
}

// --- 6. Bonded Meadow Glimmer Companion & 12th Kestrel Trophy Relic ---
{
  assert.equal(COMPANION_VARIANTS.length, 3);
  assert.equal(TROPHY_SPECS.length, 18, '18 Kestrel Expedition Relics including Glimmer Crest, Titan Crest, Dreadnought Core, Crucible Crown, Admiral Astrolabe, Convoy Crest & Equinox Prism');
  assert.ok(TROPHY_SPECS.some((s) => s.id === 'glimmerBond' && s.name === 'Glimmer Crest'));

  const codex = new Codex({ persist: false, listen: false });
  const res = codex.bondCompanion('cyan');
  assert.equal(res.first, true);
  assert.equal(codex.companion.bonded, true);
  assert.equal(codex.companion.summoned, true);
  assert.equal(codex.companion.variant, 'cyan');
  assert.equal(codex.milestones.has('glimmerBond'), true);
  assert.equal(codex.hasProgress(), true);

  // Verify 12th Trophy lights up when companion bonded
  const trophyScene = new THREE.Scene();
  const pedestal = new TrophyPedestal(trophyScene);
  pedestal.sync(codex);
  const glimmerSlot = pedestal.slots.find((s) => s.id === 'glimmerBond');
  assert.ok(glimmerSlot && glimmerSlot.unlocked, 'Glimmer Crest trophy lights up on Kestrel Pedestal');
  for (const s of pedestal.slots) {
    assert.ok(Math.abs(s.lx) <= 1.2, `trophy slot ${s.id} stays cleanly inside 2.65 m plinth (${s.lx})`);
  }

  // Simulate companion terrain following, deposit sensing, patrol alert & Harmonic Luck petting
  const scene = new THREE.Scene();
  let senseFound = null;
  let threatWarn = null;
  const comp = new GlimmerCompanion(scene, {
    ground: () => -1.5,
    onSenseFind: (f) => { senseFound = f; },
    onThreatWarn: (w) => { threatWarn = w; },
  });
  comp.setState({ active: true, variant: 'violet', snapNear: new THREE.Vector3(0, -1.5, 0) });
  assert.equal(comp.active, true);
  assert.equal(comp.variant, 'violet');

  const deposits = [{ x: 14, z: 4, item: 'sungold', left: 3 }];
  const patrols = { drones: [{ alive: true, dead: false, pos: new THREE.Vector3(20, 6, 0) }] };
  for (let i = 0; i < 60; i++) {
    comp.update(0.1, i * 0.1, {
      visible: true,
      playerPos: new THREE.Vector3(8, -1.5, 0),
      playerYaw: 0,
      deposits,
      patrols,
    });
  }
  assert.ok(comp.pos.x > 4, 'Glimmer companion trots along terrain toward moving player');
  assert.ok(senseFound && senseFound.label === 'Sungold Lode', 'Glimmer senses nearby Sungold deposit');
  assert.ok(threatWarn && threatWarn.dist <= 40, 'Glimmer chirps early warning for nearby Sentinel Patrol');

  assert.equal(comp.hasLuck, false);
  assert.equal(comp.pet(), true);
  assert.equal(comp.hasLuck, true);
  assert.equal(comp.luckTimer, LUCK_DURATION);
  assert.equal(comp.yieldMul, 1.25);
  assert.equal(comp.shieldRegenMul, 1.15);
  assert.equal(codex.recordCompanionPet(), 1);
  comp.dispose();

  // Companion Codex backup validation
  assert.equal(validateCodexBackup({ companion: { bonded: true, summoned: true, variant: 'violet', pets: 2 } }).ok, true);
  assert.equal(validateCodexBackup({ companion: { bonded: 'yes', variant: 'neon' } }).ok, false);
  assert.deepEqual(readCompanion({ bonded: true, variant: 'invalid', pets: -5 }), {
    bonded: true, summoned: true, variant: 'amber', pets: 0,
  });
}

console.log('solsticeFrontier: deep-space core/beacon, 16-tech bases, 3D dispatches, op mutators, relics/sets & glimmer companion passed');
