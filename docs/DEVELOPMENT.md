# Development

Vibes (formerly SoliStation) is plain ES modules and three.js with no build step and no
dependencies. Edit a file, reload the page.

## Running locally

```bash
npm run dev          # http://localhost:5173 (set PORT to change it)
```

The page must be served over HTTP, not opened from `file://`, because it uses
ES modules. `npm run dev` serves it with no packages to download.
To run it under [PM2](https://pm2.keymetrics.io/), `pm2 start
ecosystem.config.cjs` serves it on port 5573.

three.js 0.170 is vendored in `vendor/three/` and resolved through an import
map in `index.html`, so nothing is fetched from a CDN. Once the page has loaded
over HTTPS or from localhost, `sw.js` (a network-first service worker) keeps a
copy of every file so the game works offline and can be installed as an app.

## Checks and tests

```bash
npm run hooks:install # enable local .githooks/ (zero dependencies)
npm run check         # JS syntax/imports/exports, JSON/HTML, CSS, Python, shell, .github YAML/workflows, formatting & deploy marker
npm run verify:site   # build _site/, verify referenced assets & stamped sw.js (no Chrome)
npm test              # unit tests (Node + Python) + full playthrough in headless Chrome
npm run test:unit     # Node + Python unit tests only (no Chrome)
npm run test:e2e      # all eight headless Chrome suites, no unit tests
npm run test:headed   # the playthrough in a visible window
```

### Git hooks

Run `npm run hooks:install` once after cloning (or `npm install`, which invokes
the `prepare` script) to point Git's `core.hooksPath` at `.githooks/` via
`scripts/install-hooks.mjs`. The installer uses only Node built-ins, exits
cleanly in CI or outside a git working tree, and preserves any existing
different `core.hooksPath` or active executable hooks in Git's default hooks
directory unless you opt in with `npm run hooks:install -- --force`.

- **`.githooks/pre-commit`**: validates staged index blobs for all non-binary
  text files (outside skipped directories) against `.editorconfig` from the git
  index, syntax-checks staged `.js`, `.mjs`, `.cjs`, `.json`, `.webmanifest`,
  `.css`, `.py`, `.yml`, and `.yaml` files using the shared single-file
  validators in `scripts/check.mjs` (`node --check`, `JSON.parse`, static CSS
  checks, `python3 -m py_compile`, and zero-dependency YAML/workflow checks
  including SHA pinning, inline `bash -n`, and `ci.yml` `paths-ignore` parity),
  checks staged `*.sh` and `.githooks/*` shell scripts with `sh -n`, and
  enforces executable mode (`100755`) on `.githooks/*` on POSIX platforms
  (matching `npm run check`), so formatting, syntax, workflow, and hook
  permission errors are caught before a commit is created.
- **`.githooks/pre-push`**: keeps local pushes aligned with GitHub Actions CI
  (`.github/workflows/ci.yml`). Pushes to `main` verify Chrome/Chromium is
  available (failing with a reminder to set `CHROME_PATH` if missing) and run
  `npm run check`, `npm run verify:site`, and `npm test -- --suite all`. Pushes to non-`main`
  branches run `npm run check` and `npm run verify:site` (no Chrome required) to
  stay fast while catching syntax and GitHub Pages packaging errors.

`npm test` runs `scripts/test.mjs` in two phases. First, it automatically
discovers every `*.mjs` file and Python `test_*.py` suite directly in
`test/` and runs those unit tests in parallel in isolated child processes (defaulting to up to 4 workers;
override with `TEST_CONCURRENCY`). Adding a new unit test file under `test/` is
picked up automatically without editing `package.json`. Shared non-test helper
modules are excluded from unit discovery so they are never executed or counted
as passing tests: place helpers under a subdirectory such as `test/helpers/` or
use the `*.helper.mjs`, `*-loader.mjs`, or `*E2E.mjs` suffix conventions
(`test/speedrun.mjs`, `test/helpers.mjs`, and `test/three-loader.mjs` are also
explicitly excluded).

After the unit tests finish, `scripts/test.mjs` runs the headless-Chrome
playthrough — `test/speedrun.mjs` driving `src/speedrun.js` — even if a unit
test failed, so all failures surface in one run (use `npm run test:unit` or
`npm test -- --unit` to skip the browser phase, or `npm run test:e2e` to run
only the browser phase). It needs a local Chrome or Chromium; set `CHROME_PATH`
if it is somewhere unusual. After the expedition it reuses the same Chrome for
`test/skyRunE2E.mjs`, which loads `#/sky` and checks the picker, filters, hash
routes, every twist's scenery kit and HUD gauge, and the finish, personal-best
and ghost lifecycle, stepping the simulation rather than waiting on the clock.

Once that pass has continued an expedition it runs `test/actionsE2E.mjs`,
which checks that `main.js` connects the player to the modules: mouse capture
and pausing, the arcade reward, F beside the shuttle, crash pods, a deploy and
a restored graphics context.

The lifecycle pass also runs `test/frontierE2E.mjs` with a synthetic
standard-mapping DualSense. It starts Last Light, checks the pack, flies
to the Empty Arch, returns to KSO-R4, destroys the flagship, tunes both
links and equips Afterglow. The main campaign run tests aiming against
moving Wardens. The lifecycle test uses the damage callbacks for that step.

Then `test/touchE2E.mjs` reloads the game as a phone held sideways and drives
it with real CDP touch input: the stick, look, tap and on-screen buttons. It
draws frames only when asked (`window.__frame()`), because a software-rendered
frame takes seconds; call `frame()` before reading anything the render loop
draws, such as markers or the ACTION button.

Test runs are muted. Add `--audio` to hear one, for example
`node test/speedrun.mjs --headed --audio`. The full playthrough also fails if
any geometry clips within 0.5 m in front of a screen.

GitHub Actions runs parallel CI jobs on every pull request and on pushes to
`main` that change files outside the `paths-ignore` list in
[the workflow](../.github/workflows/ci.yml) (docs, media and issue templates
are skipped): `unit` (`npm run check`, `npm run verify:site`, and
`npm run test:unit`) and a seven-shard `e2e-shards` matrix (`fail-fast: false`)
sharded across `speedrun-world`, `speedrun-surface`, `speedrun-campaign`,
`lifecycle-core`, `lifecycle-recovery`, `touch`, and
`skyrun-fault` (`skyrun,startup-fault`). The stable `e2e` aggregate fails
if any shard fails, skips or cancels. On pushes to `main`, `deploy` waits for
`unit`, all shards and the aggregate to pass. The `check-deploy-freshness` job
then skips the deploy if `main` has already moved on to a newer commit that
changes anything outside `paths-ignore`; that commit's own run deploys instead.
Locally, run all eight browser suites with `npm run test:e2e`, or isolate one
or more suites with `npm run test:e2e -- --suite <name>` (accepting `all` or
comma-separated `speedrun-world`, `speedrun-surface`, `speedrun-campaign`,
`lifecycle-core`, `lifecycle-recovery`, `touch`, `skyrun`, `startup-fault`,
plus `speedrun` as a convenience alias for `speedrun-world,speedrun-surface,speedrun-campaign`
and `lifecycle` as a convenience alias for `lifecycle-core,lifecycle-recovery`,
with `E2E_SUITE` env fallback). `speedrun-world`
verifies the real post-speedrun reload persistence in the same Chrome profile
without synthetic storage seeding. On slow, software-rendered machines raise the
runner's time budgets:

| Variable | Default | Bounds |
| --- | --- | --- |
| `SPEEDRUN_START_MS` | 30000 | Chrome starting its DevTools endpoint |
| `SPEEDRUN_LOAD_MS` | 120000 | the scene loading |
| `SPEEDRUN_TIMEOUT_MS` | 180000 | the in-world run |
| `SPEEDRUN_DIAGNOSTICS_DIR` | _(unset)_ | directory for `failure.png` and `diagnostics.json` on E2E failure or timeout |
| `SPEEDRUN_FAILURE_SCREENSHOT_MS` | 15000 | bounded timeout for best-effort failure screenshot capture |

Set `SPEEDRUN_NO_SANDBOX=1` to launch Chrome with `--no-sandbox` (containers; it is implied in CI and as root). `node test/speedrun.mjs --watch` shows the run in a visible window, and `--screenshots <dir>` saves the six verification screenshots on a passing run. Set `SPEEDRUN_DIAGNOSTICS_DIR=<dir>` to capture `failure.png` and `diagnostics.json` whenever a check fails, a page/HTTP error occurs, or the run times out (CI sets this automatically and uploads the directory on failure, while also emitting `::error::` annotations and a Markdown summary to `$GITHUB_STEP_SUMMARY`).

```bash
SPEEDRUN_START_MS=60000 SPEEDRUN_LOAD_MS=180000 SPEEDRUN_TIMEOUT_MS=600000 npm test
```

## Diagnostics

URL parameters that help when testing or debugging:

| Parameter | Effect |
| --- | --- |
| `?debug=1` | exposes runtime handles on `window.__lilac` (including `capturePhoto()`, which returns a PNG data URL); skips the title screen and service worker; never writes the saved position |
| `?title=1` / `?title=0` | forces the title screen on or off (`?title=0` still restores the saved position) |
| `?autoquality=0` | turns off automatic render-scale step-down |
| `?renderscale=0.5` | renders fewer pixels |
| `?nosw=1` | skips the service worker |
| `?intro=0` | starts a new expedition in the bay, without the cryo vault opening |
| `?speedrun=1` | runs the automated playthrough in the page with a live checklist |
| `?stocktoon=1` | uses unmodified three.js toon shading |
| `?nomsaa=1` | turns off multisampling |
| `?depth=24` | adds a stencil buffer |
| `?near=0.5` | overrides the camera near plane |

Sky Run routes live in the hash, so static hosting needs no rewrite rules:
`#/sky` is the course picker and `#/sky/<slug>` flies a course
(`courseSlug` and `parseSkyRoute` in `src/flight.js`). Routes apply only when
the title screen is in use, so `?debug=1` and `?speedrun=1` ignore them.

## Project layout

```
index.html        page shell, import map, HUD, panel & codex markup
styles.css        UI, compass, reticle, codex & photo-mode styling
serve.js          zero-dependency static dev server
src/main.js       bootstraps renderer, title-first Sky Run path, deferred expedition build, loop & interactions
src/bootUi.js     lightweight settings, loading-overlay and fault-overlay helpers for title-first boot
src/expeditionModules.js  deferred dynamic-import bundle of expedition-only world, HUD and gameplay modules
src/worldData.js  lightweight world constants and zone tables, so boot avoids heavy modules
src/warmup.js     frame-budgeted warmup queue for shaders and distant sky textures
src/actionLock.js  keyed lock that ignores a repeated async action until the first one settles
src/optionalView.js  load-once wrapper and fallback status for optional UI modules
src/positionRestore.js  locks input and saving until a saved position is restored
src/stagedMount.js  shared scene snapshotting, GPU disposal, and atomic rollback for staged world mounts
src/glbLoader.js  loads the committed glTF models in src/assets/
src/assets/       Blender-built exosuit and ship models used by the game
scripts/build_exosuit_glb.py  builds src/assets/exosuit.glb in Blender
scripts/build_ships_glb.py    builds the three ship models in src/assets/
src/builder.js    toon material factory (halftone shader) and geometry merger
src/lightPool.js  fixed-size point-light pool, so the number of visible lights never changes
src/materials.js  violet & starship toon/emissive palette
src/textures.js   procedural canvas textures: speckle, decals, emblem, motes, cloud wisps
src/screens.js    throttled live canvas displays, nameplates & deck directories
src/codex.js      Field Survey Codex, original lore, milestones & persistence
src/notifications.js  prioritized, game-clock HUD notices and hint timing
src/storage.js    browser storage checks, write warnings and Codex backup
src/interact.js   gaze targeting, survey beam timing and scan returns selected in codex.js
src/life.js       autonomous drones (PIP-1, TERN-2, VESK-4, GULL-3), 4-mode holo, mining rig, cosmic sky (ring, moon, Indigo Giant, the Umbral Moon orbiting it, Lantern Dwarf, Frostmere, Saltmere, Dunemere, Riftmere, Tidemere, the Shardmere, the Ringmere, the Vigil sweeping its beacon light, the Stormmere with its storm-eye spot, the Phasemere sliding its terminator across the eastern sky, the Halomere's bands sweeping around its ring, the Armillary's three rings sweeping around its amber heart, the Aurora veiling the high sky, Ember Comet, clouds, meteors), gates, Serath wind drift (steady wash + the Gale Horn's swell, which the Windharp's reeds bow with)
src/greebles.js   wall dressing generator: plates, screens, pipes, vents, pads
src/props.js      reusable furniture, grow racks, crate racks, EVA suits, scrubbers, in-station Sky Run arcade cabinets
src/room.js       observation bay, mood lighting, hallway door, airlock & ramp
src/slidingDoor.js  station and Shearwater automatic door movement and collision
src/hallway.js    west corridor and archway into the observation pod
src/annex.js      round observation pod: wraparound windows, holo table, pad
src/vault.js      the cryo vault under the bay, its pods, breaker and light, and the lift
src/frost.js      cryo glass, ice crystals, wipe tracks, thaw and condensation
src/surveyGlove.js  Berth 05 glove, finger poses and sleeve following the curved lid
src/crew.js       the four sleepers: figures, poses, and the crew once they are up
src/intro.js      the opening, stage by stage: waking, wiping, the breaker, the ride up
src/dawn.js       the finale, seen from outside the ship
src/story.js      every line PIP-1 and the crew say (text only)
src/comms.js      captions and chapter cards, on the game clock
src/companion.js  PIP-1 as company: what it says next, and showing the way on the first day
src/guide.js      where the goal marker points: the router over doors, stairs, lift and pads, and the way round a hull (pure)
src/ship.js       Ibis-7 shuttle: hollow hull, live cockpit, wings, spotlight
src/ships.js      starship fleet catalog, class ratings, livery themes & gameplay modifiers
src/shipHull.js   baked rigid shuttle airframe surface columns for walking under and landing on wings
src/player.js     articulated Exo-Suit surveyor rig, 1st-person hands, backpack & color presets
src/pilot.js      branching skill inspector, Exo-Suit Cyberware Bay, pilot statistics and level-up feedback with pilot.css
src/skills.js     3-branch Exo-Suit skill tree, Pilot XP, levels, ranks & live gameplay modifiers
src/cyberware.js  Cyberpunk-inspired 5-slot Exo-Suit Cyberware Implant Bay (Neural, Subdermal, Legs, Tactical Optics & Cyber-Arms)
src/relics.js     Borderlands 4-inspired 9 Exo-Suit Harmonic Aspect Relics across 3 slots (Core, Conduit, Crown) with 2pc/3pc Set Bonuses
src/contraband.js  Procedural Weapon Anointment Forge, 6 Black-Market Contraband Overclocks & System-Driven Orbital Trade Exchange
src/combatFlow.js  Borderlands 4 / DMC-inspired Combat Style Rank Engine (D–SSS) & Second Wind / Last Stand state machine
src/crucible.js   First-Choir Crucible endless roguelike wave gauntlet state machine with 12 stackable mid-run Augments
src/crucibleProps.js  3D sunken circular First-Choir Crucible Arena in Serath's Southern Basin (0 dynamic lights, launch pads, wave halo)
src/lootBeams.js  Borderlands 4-inspired 3D Lootsplosion rarity light pillars, parabolic fountain physics & magnetic collector
src/convoy.js     Armored Sentinel Cargo Convoy Heist (3-vehicle hovering convoy, 3 destructible Cargo Locks & escorts)
src/phaseShift.js Split-Fiction real-time Solar/Void Polarity Shifter, Phase Parry & 3 vertical dual-reality Phase Sanctuaries
src/mastery.js    Borderlands Guardian Rank-inspired infinite post-cap Apex Mastery stats & 3 Capstone Perks
src/fleetCommand.js  No Man's Sky-inspired Shearwater Capital Fleet Command with 4 recruitable Escort Frigates & deep-space expeditions
src/fleetProps.js Live 3D Capital Fleet Formation flanking Shearwater & Tactical Frigate Broadside/Repair Warp-In support
src/dynamicScore.js  Adaptive layered procedural Web Audio combat & polarity synth score engine
src/quickWheel.js  Cyberpunk 2077-inspired 8-slice Tactical Quick-Wheel with live slow-mo switching
src/loadouts.js   Borderlands 4 / Cyberpunk-inspired 3-slot Exo-Suit Loadout Presets (atomic snapshot/swap for Frame, Mod, Ordnance, Action Skill, PIP-1 & Cyberware)
src/exocraftMods.js  No Man's Sky-inspired craftable Exocraft Tech Module Bay for Rover & Zephyr-9 Hover Speeder
src/ordnance.js   Borderlands 4-inspired rechargeable Tactical Ordnance Arsenal (Frag, Solar MIRV, Cryo Stasis Dome & Void Seeker Swarm)
src/visorScan.js  Analysis Visor biometric discovery scanner for fauna, Wardens & biome wonders
src/breach.js     Kiroshi Visor Quickhack / Harmonic Breach Cyberdeck and Suit RAM protocols
src/wingman.js    PIP-1 active field wingman drone (Overwatch, Aegis Pulse, Tractor Harvest & Harmonic Echo protocols)
src/actionSkills.js  selectable Exo-Suit Action Skills (Solar Supernova, Chrono Overdrive & Choir Singularity Well)
src/phaseRifts.js  Split-Fiction Harmonic Phase Rift Portals and 5-shard Split-Polarity Cascade Trials on Serath
src/skyRails.js   Serath Harmonic Sky-Rail Network (3 rideable energy zip-rails with Overdrive, reversal, combat & launch combos)
src/skyIslands.js  Floating Harmonic Aether Sky-Islands on Serath (3 floating crystal monoliths, Ascension Updraft Columns & summit beacons)
src/choirVaults.js  First Choir Resonance Vault Sanctuaries on Serath (3 elemental 3-pylon sanctuaries, Choir Key relic & Overcharge Shrines)
src/bounties.js   dynamic Frontier Bounties & rotating cross-realm Contract Board with streak multipliers
src/dispatches.js live spatial Field Dispatch radio contract state machine (Escort, Cryo-Core Courier, Erratic Relic Triage)
src/dispatchProps.js  pooled 3D world props for active Field Dispatches (hovering Survey Mule convoy, destructible Jammer Pylons, Cryo-Core beacon & Erratic Choir Relic)
src/companions.js No Man's Sky-inspired bonded Meadow Glimmer companion on Serath with terrain following, harmonic treasure sense, patrol alerts & Harmonic Luck petting
src/baseBuild.js  deployable frontier base tech, modular structures, power conduits & auto-pulse turrets
src/buildMode.js  live 3D holographic base building mode with edge/grid snapping and dismantling
src/worldEvents.js dynamic frontier world events (Volatile Geode drops & Crash-Pod salvage)
src/groundVehicle.js  shared ground-vehicle chase camera, dust pool, obstacle glancing, and FX builders
src/rover.js      six-wheel surface rover with spinning wheels & headlights
src/speeder.js    Zephyr-9 hover speeder bike with banking, carve-drift, twin pulse cannons & digistruct summon
src/vehicles.js   rover driving, shuttle flight, orbital docking autopilot
src/outside.js    terrain, mesas, road, mining camp, crystals, the Choir Spire, the Piezo Cavity, the Meridian Lens, the Windvane, the Sundial, the Stillwater Lagoon shore cup, the Driftstones, the Dusk Gate, the Wayside Shelter, the Dry Well, the Pale Crag, the Amber Cairn, the Gale Horn, the Windharp, the Hollow Spire, the Dust Bell, the Hearth, the Sunstalk, the Survey Kite, the Starwell, the Hourglass, the Sage Tree, the Glowcap Ring, the Moth Roost, the Compass, the Orrery, the Lantern Post, the Chime Tree, the Fossil Ribcage, twilight sky rig
src/field.js      terrain and meadow rasters, seeded crystal geometry and dichroic material
src/fieldCore.js  terrain height and field-baking math without three.js, shared by the page and the worker
src/fieldWorker.js  Web Worker that runs the field bake during boot
src/obstacleIndex.js  spatial index for nearby collision obstacles
src/flora.js      instanced meadow grass and lantern stalks, wind, trails and the glow a radar pulse sends through them
src/sunShadow.js  one sun shadow map that follows the camera
src/fauna.js      instanced Striders, Skyrays and Glimmers, song responses and the SONGS table
src/wildlifeHull.js  posed triangle contacts for Striders, Skyrays and the Leviathan
src/biomes.js     Serath scenery, reactive spores and the Warm Wings nursery
src/staticHull.js  shared triangle contacts for the Albatross and mushrooms, baked before merging
src/fungal.js     closed mushroom surfaces baked from the close-detail mesh
src/surfaceFlight.js  swept shuttle hull sections for manual flight near the wreck, mushrooms and wildlife
src/leviathan.js  the sky whale: skinned body on a flight path, calling, circling and the ride
src/skySong.js    the music of a ride, scheduled note by note
src/kestrel.js    outpost signage and furnishings, cryo details and the survey table
src/horizon.js    Varrel, rings and moons in the Serath sky
src/lastLight.js  operation evidence, receiver state, reversible links and save validation
src/receiver.js   flight recorder, five transmissions and phase dials, styled by receiver.css
src/inventory.js  pack transactions, field reserves, refinery recipes and upgrades
src/packView.js   equipment, cargo, crafting and deployment with packArt.js and pack.css
src/packArt.js    Field Pack item and equipment illustrations
src/frameRack.js  illustrated field selector for recovered blaster frames with swap.css
src/armory.js     weapon stats and unlocks, with models in frameModels.js and lockerModels.js
src/frameModels.js  eight blaster frames, mining beam, hook, animated actions and gauges
src/lockerModels.js  locker equipment and gear display models
src/gearSites.js  where lockers, salvage pods and Warden vaults stand
src/gear.js       lockers and the held tools: mining beam, blaster (+ Charged Plasma Lance alt-fire), grappling hook, suit shield
src/cover.js      shared projectile and sight tests against outdoor collision profiles
src/weaponFx.js   batched muzzle, projectile, impact and lance effects
src/wardenImpact.js  directional armor feedback and detachable wing effects
src/exoFx.js      3D exo-suit mobility VFX: dash sparks, slide dust wake, jetpack plumes, ground-slam shockwave rings
src/geysers.js    Prism Thermal Geyser updraft vents, the floating Obsidian Monolith anomaly, and the Sunken Observatory astrolabe on Serath's frontier
src/weather.js    dynamic Serath planetary weather (Ion Squalls, Crystal Storms, 3D lightning, ion-rain streaks & supercharged jetpack/mining bonuses)
src/deposits.js   mineable crystals, boulders and lodes, shrunk inside the merged geometry
src/wardens.js    the sentries (and Sovereign Vault Warden Overlord boss) that guard the vaults
src/colossus.js   16-meter articulated roaming First-Choir Siege Colossus World Boss on Serath with destructible leg vents, kneel core & 3 raid attacks
src/wanted.js     Cyberpunk 2077 / NMS-inspired 5-tier dynamic Sentinel Threat / Wanted Heat & Apex Purger escalation engine
src/encounters.js pooled frontier raids, charged attacks, cover, core interrupts and temporary overflow for raid rewards
src/tactics.js    pure tactical squad coordinator: cover scoring/reservation, suppress/flank roles and attacker budget
src/patrols.js    roaming aerial Sentinel Patrol drones on Serath with Catmull-Rom circuits, searchlight cones and stealth/breach counterplay
src/operations.js  pure 3-stage Frontier Combat Operations state machine, difficulty tiers, checkpoints, medals and persistence
src/operationProps.js  pooled 3D holographic perimeter rings and destructible emplacements for active Combat Operations
src/raidModels.js painted chassis, moving legs and ground warnings for the three raider types
src/wardenFields.js   vault mechanisms and Sovereign shockwave
src/kitHud.js     toolbelt, shield, pickup ticker, damage and heat
src/worldMap.js   the survey map and its song tracker
src/minimap.js    live rotating corner tactical minimap with shared relief, threat radar and smoothed route line
src/labelSolver.js  places labels clear of each other on the survey and galaxy maps
src/landmarks.js  one table per surface landmark: milestone, prompt, cue, flashes, shimmer, update args and hum (main.js wires them all from it)
src/space.js      asteroid belt (with crystalline ore asteroids), interactive derelict relay, visitable Vespera Shard moonlet & Cryo-Comet Halcyon, stars, Serath orbit
src/spaceMining.js Ibis-7 twin pulse cannon, asteroid & Raider target lock, fracture shards & Field Pack harvesting
src/spaceCombat.js Rogue Sentinel Raider squadrons, Ibis-7 Deflector Shield, barrel-roll evade & orbital salvage
src/spaceUtil.js  shared space collision tests and instanced effects
src/shipDetail.js class-specific hull, engine and instrument details
src/bellwether.js flagship, relay shields and railgun, with moths in lanternMoths.js
src/galaxyMap.js  Serath orrery, star systems and routes
src/deepSpace.js  disposable survey fields, relics, asteroids and mines
src/deepSpaceAnomalies.js  procedural Derelict Orbital Freighters, Astral Choir Jellyfish & Singularity Wormhole Gates in deep space
src/dreadnought.js  deep-space Pirate Dreadnought & Galactic Core Singularity Sovereign capital boss with trench shield generators, warp engines & reactor citadel
src/sectorCombat.js  deep-space interceptors, rail-drones and Shielded Sector Frigates
src/orbitalSky.js procedural planetary vistas for survey flights
src/fieldSurvey.js local sample, relic approach and one-time cargo claim
src/trophies.js   evolving 3D Expedition Trophy & Relic Pedestal in Kestrel Observation Bay
src/starship.js   two-deck Shearwater: hull, 20 zones, stairwell, core, flight deck
src/post.js       normal/depth pass plus ink, masked bloom, vignette, exposure, grain, speed-lines, visor optics, flash, damage fringe & Photo Mode filters
src/controls.js   walking, Echo Dash and parkour, seated view, vehicle modes, storey-aware collision
src/controlsRegistry.js  control labels, menu names and input-aware hint strings
src/ui.js         panel, reticle, compass, zone banner, codex modal, touch HUD
src/audio.js      Web Audio mixer, room reverb, generated beds, footsteps, synth pad and cue routing
src/soundscape.js demand loading, scene transitions, music levels, looping beds and foley playback
src/sound/        optional music, environmental loops and a mono effects reel
src/cues.js       one-shot sound cues: the CUES map from every play() name to its handler, plus the shared tone()/automate() helpers
src/ambientVoices.js declarative tables (SKY_SHIMMER_DEFS, LANDMARK_HUM_DEFS) for every sky-body shimmer and landmark hum, plus the factory that builds a voice only while it is audible
src/lanternMoths.js  moths that gather around the Bellwether's lanterns
src/menu.js       title screen and pause menu
src/touchText.js  rewords keyboard prompts for on-screen buttons on touch, and for controller buttons
src/focusTrap.js  focus entry, Tab wrapping, canonical focusable selector, tablist binding and focus return for modal overlays
src/overlayRegistry.js  declarative overlay registry for modal focus, Escape handling, close glyphs and gamepad traversal
src/skyRun.js     course picker cards and filters, input, race camera and ghost
src/flight.js     courses, twists, difficulty and fixed-step time trial simulation
src/canvasFilter.js  CSS colour filters for canvases, with a pixel fallback for Safari
src/kite.js       procedural racer geometry
src/sky.js        seeded sky painting shared by title and arcade
src/raceway.js    per-twist scenery kits, gates, guide diamonds and wind streaks
src/flightScore.js  procedural fallback for the arcade score
src/gamepad.js    PS5 DualSense / Xbox / Nintendo controller input, native glyphs, ADS zoom, dual-rumble haptics, and Borderlands/NMS bindings
src/focusNav.js   focus stepping, directional moves and slider/dropdown edits for pad menus
src/eva.js        spacewalk: hull ray collision, tether, exterior sensor nodes
src/missions.js   Operation Harmonic Dawn campaign chapters and ranks
src/toys.js       grav-orbs, rover circuit, crystal synth, aurora finale
src/circuitMedal.js  Rover Circuit medal thresholds and lookup (pure, shared by codex/HUD/toys)
src/speedrun.js   in-page automated playthrough used by the test runner
src/util.js       seeded RNG and value noise
src/offline.js    registers sw.js and sends it the loaded files, again when a new worker takes over
sw.js             network-first service worker for offline play (revalidates every file)
vendor/three/     bundled three.js 0.170 (MIT)
```

## Models

The committed models in `src/assets/` are built with Blender 5.x. Blender is
needed only when changing a model; the game loads the committed `.glb` files
directly. Commit each model's source script and generated `.glb` together.

`scripts/build_exosuit_glb.py` writes `src/assets/exosuit.glb`:

```bash
blender -b --factory-startup -P scripts/build_exosuit_glb.py
```

`scripts/build_ships_glb.py` writes `src/assets/ship_fighter.glb`,
`src/assets/ship_explorer.glb` and `src/assets/ship_hauler.glb`:

```bash
blender -b --factory-startup -P scripts/build_ships_glb.py
```

## Sound

The optional recordings in `src/sound/` were generated for Vibes with
OpenAI Sound. The eight MP3s total about 3.4 MiB. The game needs no external
audio service or build step. The Pages job already copies the entire `src/`
directory. The service worker caches recordings as they are requested.
The procedural cues, synth pad and FlightScore cover uncached areas offline.

`Soundscape` keeps compressed themes for repeat visits and releases the
previous decoded track after its fade. Only a frame update can start a
recording. Completed downloads never trigger late effects. The outpost,
plains and orbital themes finish naturally. The race, motor, hull and meadow
loops have 100 ms of wrapped audio at each end outside the loop points.
`SHOTS` and `BOOTS` index the mono foley reel in seconds. Keep those timings
in sync with any edits. The Chrome lifecycle test decodes all eight files.

## Conventions

- Generate geometry, textures, lighting and audio in code. Keep the optional
  Sound recordings and Blender-built models in `src/assets/` as the exceptions,
  and avoid other binary game assets.
- Keep it dependency-free: no bundler, no npm runtime packages.
- Switch a light off with intensity, not visibility: a change in the number of
  visible lights rebuilds every lit shader in one frame.
- New interactables should be reachable by the speedrun in `src/speedrun.js`
  so `npm test` keeps covering the whole world.
- A new campaign task needs a line in `NEXT` (`src/story.js`) for PIP-1, and an
  entry in `NEEDS` (`src/guide.js`) or a case in `goalsFor()` (`src/main.js`) so
  the goal marker can lead there. A new door or way through needs an entry in
  `buildRouter()`. Lines people say never name a key or a button.
- A world object that keeps its own copy of something saved in the Codex gets
  a line in `syncWorldFromCodex()` (`src/main.js`), which restores a saved
  expedition and follows another tab's saves. Its setter switches it off as
  well as on, without a fanfare. An interaction records in the Codex before it
  changes the object, because recording can adopt another tab's save.
- A new surface landmark gets one row in `LANDMARK_EXCLUSIONS` in
  `src/outside.js`. Every placement pass (mesas, crystals, boulders, plains
  sage) then keeps clear of it, and the speedrun checks that no mesa buries it.
  It also gets one row in `SURFACE_LANDMARKS` in `src/speedrun.js`, which drives
  its wiring, hum, visit and New-Expedition reset checks. Name each resting
  value in the row's `rest`, so a renamed field fails the run.
- CI renders on a software GPU about ten times slower than a laptop, so never
  bound a test wait by wall-clock time; bound it by simulation steps instead.
- Every layer-0 mesh is drawn twice a frame (the normal/depth pass and the lit
  pass), so keep draw calls down. `Builder.finish()` merges per material and
  frustum culls by default. A surface landmark in `src/outside.js` calls
  `setLandmarkLayers(group)` (every mesh on layer 0, so glass keeps its
  outline) and registers `landmarkParts.push([group, movingParts])`.
  Once the surface is built, its static ink and its static opaque meshes that
  share a material are merged (translucent parts keep their own depth sort).
  List every part that an update moves, scales or hides in `movingParts`, or
  it is frozen into the merge. Objects handed out by the `buildOutside()`
  return value are never merged away.
